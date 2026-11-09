import type { ChatItem } from './state';

export type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>;
export type ReplyStatus = 'SUCCESS' | 'PARTIAL' | 'BLOCKED';
/** What the owner reads for each status: short Korean, a badge rather than a headline. */
export const REPLY_STATUS_KO: Record<ReplyStatus, string> = { SUCCESS: '완료', PARTIAL: '일부 완료', BLOCKED: '막힘' };

/** Leading uppercase report markers, including the owner's bare-marker Korean report convention. */
export function replyStatus(text: string): { status: ReplyStatus | null; text: string } {
  const match = /^(?:\*\*(SUCCESS|PARTIAL|BLOCKED)(?:[.:：])?\*\*(?=\s|[.:：—–]|$)[.:：]?|(?:(SUCCESS|PARTIAL|BLOCKED)(?:[.:：]|\s+[—–])(?=\s|$))|(?:(SUCCESS|PARTIAL|BLOCKED)(?=\s+[가-힣]|\s*$)))(?:[ \t]*[—–][ \t]+|[ \t]*\n|[ \t]*)/.exec(text);
  return match ? { status: (match[1] ?? match[2] ?? match[3]) as ReplyStatus, text: text.slice(match[0].length) } : { status: null, text };
}

/** Display text only: retain the useful words of links/emphasis, never raw markdown chrome. */
export function sessionPreview(text: string | undefined): { status: ReplyStatus | null; text: string } {
  const parsed = replyStatus(text?.trim() ?? '');
  return {
    status: parsed.status,
    text: parsed.text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
      .replace(/`[^`\n]*`/g, ' ')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(^|\n)\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/g, '$1')
      .replace(/\*\*|__|~~/g, '')
      .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?]|$)/g, '$1$2')
      .replace(/\s+/g, ' ').trim(),
  };
}

export const hasActivity = (it: AssistantItem) => !!it.thinking || it.toolCalls.length > 0;
const activityOnly = (it: ChatItem): it is AssistantItem => it.kind === 'assistant' && hasActivity(it)
  && !it.text && !it.error && !it.badge && !it.notes.length && !it.attempts.length;
const sameRun = (a: AssistantItem, b: AssistantItem) => a.turnId === b.turnId && a.model === b.model;
export type PresentedItem = { item: ChatItem; steps: AssistantItem[]; quietModel: boolean; statusOverride?: ReplyStatus };

/** Lossless display grouping: keep each original record, its thinking, tools and provenance in order. */
export function presentTranscript(items: ChatItem[], busy = false, activeTurnId: string | null = null): PresentedItem[] {
  const out: PresentedItem[] = [];
  for (const item of items) {
    const prev = out.at(-1);
    if (item.kind === 'assistant' && !item.error && !item.notes.length && !item.attempts.length
      && prev && activityOnly(prev.item) && sameRun(prev.item, item)) {
      prev.steps.push(...(hasActivity(item) ? [item] : []));
      prev.item = item;
    } else {
      out.push({ item, steps: item.kind === 'assistant' && hasActivity(item) ? [item] : [], quietModel: false });
    }
  }
  // An error belongs to the whole turn, even when commentary or model changes split its visible groups.
  // History has null IDs: user boundaries separate those turns. Explicit ID changes also start a fresh turn.
  let run: AssistantItem[] = [];
  const partial = new Set<AssistantItem>();
  const finish = (complete = true) => {
    if (complete && run.length && !run.some((it) => it.streaming) && run.some((it) => it.toolCalls.some((call) => call.isError))) {
      const final = run.at(-1)!;
      for (const it of run) if (it === final || replyStatus(it.text).status === 'SUCCESS') partial.add(it);
    }
    run = [];
  };
  for (const item of items) {
    if (item.kind === 'user') {
      // Steering is a user bubble within the same explicit turn; only ID-less history splits here.
      if (run.at(-1)?.turnId == null) finish();
      continue;
    }
    if (item.kind !== 'assistant') continue;
    if (run.length && run.at(-1)!.turnId !== item.turnId) finish();
    run.push(item);
  }
  finish(!busy || (activeTurnId !== null && run.at(-1)?.turnId !== activeTurnId));
  for (const row of out) if (row.item.kind === 'assistant' && partial.has(row.item) && replyStatus(row.item.text).status !== 'BLOCKED') row.statusOverride = 'PARTIAL';
  // Earlier badges retain their source/usage popovers on hover and keyboard focus. A changed model stays visible.
  for (let i = 0; i < out.length - 1; i++) {
    const a = out[i]!.item;
    const b = out[i + 1]!.item;
    out[i]!.quietModel = a.kind === 'assistant' && b.kind === 'assistant' && sameRun(a, b) && !a.error;
  }
  return out;
}

/** An answer's state: its lead marker, the turn's error-aware override unless the reply itself says BLOCKED. */
export function answerStatus(text: string, statusOverride?: ReplyStatus): ReplyStatus | null {
  const parsed = replyStatus(text).status;
  return parsed === 'BLOCKED' ? 'BLOCKED' : statusOverride ?? parsed;
}

/**
 * Where an assistant row sits in its reply run — the assistant rows between two other rows, drawn as one card. The
 * first carries the head: the model, the reply's time (the run's last known call, else when the owner sent) and the
 * state of the run's last answer. `ms`: how long this row's steps took (from the owner's message or the row before it
 * to this row's last call), null when either end is unknown.
 */
export type ReplyRun = { lead: boolean; end: boolean; at: number | null; model: string | null; status: ReplyStatus | null; ms: number | null };

export function replyRuns(rows: readonly Pick<PresentedItem, 'item' | 'statusOverride'>[]): (ReplyRun | undefined)[] {
  const out: (ReplyRun | undefined)[] = rows.map(() => undefined);
  let sentAt: number | null = null;
  for (let i = 0; i < rows.length;) {
    const it = rows[i]!.item;
    if (it.kind !== 'assistant') { if (it.kind === 'user') sentAt = it.at ?? null; i++; continue; }
    let j = i;
    while (j < rows.length && rows[j]!.item.kind === 'assistant') j++;
    const run = rows.slice(i, j).map((r) => ({ it: r.item as AssistantItem, override: r.statusOverride }));
    const lastAt = run.reduce<number | null>((t, r) => r.it.ctx?.at ?? t, null);
    const final = run.at(-1)!;
    const head = {
      at: lastAt ?? sentAt,
      model: run.map((r) => r.it.model ?? r.it.badge?.model).find(Boolean) ?? null,
      status: final.it.streaming ? null : answerStatus(final.it.text, final.override),
    };
    let from = sentAt;
    run.forEach((r, k) => {
      const to = r.it.ctx?.at ?? null;
      const ms = from !== null && to !== null && to > from ? to - from : null;
      out[i + k] = { lead: k === 0, end: k === run.length - 1, ...(k === 0 ? head : { at: null, model: head.model, status: null }), ms };
      if (to !== null) from = to;
    });
    i = j;
  }
  return out;
}
