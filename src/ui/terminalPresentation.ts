import type { ChatItem } from './state';
import { parseUserText } from './injected';
import { ownerText, sessionName } from '../shared/devtext';

export type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>;
export type ReplyStatus = 'SUCCESS' | 'PARTIAL' | 'BLOCKED';
/** What the owner reads for each status: short Korean, a badge rather than a headline. */
export const REPLY_STATUS_KO: Record<ReplyStatus, string> = { SUCCESS: '완료', PARTIAL: '일부 완료', BLOCKED: '막힘' };

/** Leading uppercase report markers, including the owner's bare-marker Korean report convention. */
export function replyStatus(text: string): { status: ReplyStatus | null; text: string } {
  const match = /^(?:\*\*(SUCCESS|PARTIAL|BLOCKED)(?:[.:：])?\*\*(?=\s|[.:：—–]|$)[.:：]?|(?:(SUCCESS|PARTIAL|BLOCKED)(?:[.:：]|\s+[—–])(?=\s|$))|(?:(SUCCESS|PARTIAL|BLOCKED)(?=\s+[가-힣]|\s*$)))(?:[ \t]*[—–][ \t]+|[ \t]*\n|[ \t]*)/.exec(text);
  return match ? { status: (match[1] ?? match[2] ?? match[3]) as ReplyStatus, text: text.slice(match[0].length) } : { status: null, text };
}

/**
 * The report's "남긴 프로세스: 없음" says nothing to read: it is cut from the answer (a line of its own, or one sentence of a
 * line). Any other value is a process still running, so it comes back as `left` and the chat shows it as one warn line.
 */
export function leftoverProcesses(text: string): { text: string; left: string | null } {
  if (!text.includes('남긴 프로세스')) return { text, left: null };
  let left: string | null = null;
  const NONE = /^(?:없음|없습니다|없어요|0개?|none)\.?$/i;
  const out = text.split('\n').flatMap((line) => {
    const m = /^(\s*(?:[-*+]\s+)?)(?:\*\*)?남긴 프로세스(?:\*\*)?\s*[:：]\s*(?:\*\*)?(.*?)(?:\*\*)?\s*$/.exec(line);
    if (m) {
      const v = m[2]!.replace(/`/g, '').trim();
      if (!NONE.test(v)) left = v;
      return [];
    }
    // mid-line: "… 유지). 남긴 프로세스: 없음. 커밋: …"
    return [line.replace(/(^|[.。]\s*|\s)남긴 프로세스\s*[:：]\s*(?:없음|없습니다|없어요|0개?)\s*[.。]?\s*/g, (_, lead: string) => (lead.trim() ? `${lead.trimEnd()} ` : lead))];
  });
  return { text: out.join('\n').replace(/[ \t]+$/gm, '').trim(), left };
}

/** Korean report leads a preview drops: "완료 ·", "일부만 끝남 —", then a short "(일부만 확인):" aside. */
const PREVIEW_LEAD = /^(?:(?:완료|일부 완료|일부만 끝남|일부만 끝났어요|일부만 끝났습니다|막힘|실패|결론|요약)\s*[·:：—–-]\s*)+(?:\([^()\n]{1,16}\)\s*[:：]?\s*)?/;

/** Presentation only; the original title remains available to search, rename and open callbacks. */
export function sessionDisplayTitle(title: string): string {
  const jobTitle = automatedJobTitle(title);
  if (jobTitle) return jobTitle;
  // Prompt-derived titles stop at 80 characters. A final word at that boundary may be half a word;
  // keep the preceding phrase and indicate the omitted tail. Ordinary sentence endings remain intact.
  const bounded = title.length === 80 && /[A-Za-z]/.test(title)
    ? title.replace(/\([^)]*$/, '').replace(/\s+[A-Za-z]+$/, '').trimEnd()
    : title;
  // Harness wrappers carry no task identity. Strip only their exact lead, before sanitizing paths or filenames.
  const task = bounded.replace(/^\s*Read and carry it out completely(?:[.!:]|\s*[—–-])?\s*/i, '');
  const line = sessionName(task || bounded).split('\n').find((part) => part.trim())?.trim() ?? '';
  const heading = cleanSessionHeading(line);
  return bounded !== title ? `${heading}…` : heading;
}

/** Exact harness command: extract only a known task family and a calendar date, never expose its path or job id. */
function automatedJobTitle(title: string): string | null {
  const command = /^Read\s+\S*\/jobs\/(\d{4})(\d{2})(\d{2})-([^/\s]+)\/BRIEF\.md\s+(.+?)\.?$/i.exec(title.trim());
  if (!command) return null;
  const tail = command[5]!.toLowerCase();
  const expected = 'and carry it out completely';
  if (tail !== expected && !(title.length === 80 && expected.startsWith(tail))) return null;
  const month = Number(command[2]), day = Number(command[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '자동 작업';
  const quant = /^quant(?:-g\d+)+(?:-(\d+))?$/i.exec(command[4]!);
  const task = quant ? 'QUANT 작업' : '자동 작업';
  return `${task} · ${month}월 ${day}일${quant?.[1] ? ` · ${Number(quant[1])}차` : ''}`;
}

function cleanSessionHeading(text: string): string {
  const clean = text.replace(/\*\*|__/g, '').replace(/^[#✦✧\s]+/, '').trim();
  return clean.replace(/^작업\s*지시\s*[—–:：-]\s*/, '').trim() || clean;
}

/** Compare the whole preview so a useful following sentence is never mistaken for a repeated heading. */
export function previewRepeatsTitle(preview: string | undefined, title: string): boolean {
  const normalize = (value: string) => cleanSessionHeading(sessionName(value)).normalize('NFKC').replace(/\s+/g, ' ').trim();
  const text = normalize(preview ?? '');
  if (!text) return false;
  const heading = normalize(sessionDisplayTitle(title));
  if ([title, heading].some((candidate) => normalize(candidate) === text)) return true;
  // Prompt-derived titles stop at 80 characters, while the preview may contain more of the same instruction heading.
  const instruction = /^[#✦✧\s*]*작업\s*지시\s*[—–:：-]/.test(preview ?? '');
  if (instruction && title.trim().length === 80 && heading.length >= 24 && text.startsWith(heading.replace(/(?:…|\.{3})$/, ''))) return true;
  // Transcript previews explicitly end in … when cut; a longer custom title can contain that whole fragment.
  const fragment = /(?:…|\.{3})$/.test(text) ? text.replace(/(?:…|\.{3})$/, '').trimEnd() : '';
  return fragment.length >= 24 && heading.startsWith(fragment);
}

/** Drop only document-absence boilerplate; real results and blockers after it remain readable. */
function usefulPreview(text: string): string {
  const parts = text
    .replace(/\((?:단[,，]?\s*)?문서(?:는|가|도)?\s*(?:없|누락)[^()]*\)\s*[,，:：]?\s*/g, '')
    .split(/\n+|(?<=[.!?。])\s+/)
    .map((part) => part.trim().replace(/^\((?:일부만? 확인|일부 확인)\)\s*[:：]?\s*/, ''));
  const useful: string[] = [];
  let documentAside = false;
  for (const part of parts) {
    // The server may cut a preview before the closing parenthesis. Skip its document-only continuation as well.
    if (/^\(?(?:단[,，]?\s*)?문서(?:는|가|도)?\s*(?:없|누락)/.test(part)) {
      documentAside = part.startsWith('(') || documentAside;
      continue;
    }
    if (documentAside && /^문서(?:는|가|도)?\s/.test(part)) continue;
    documentAside = false;
    useful.push(part);
  }
  return useful.join(' ').replace(/\s+/g, ' ').trim();
}

/** Display text only: retain the useful words of links/emphasis, never raw markdown chrome. */
export function sessionPreview(text: string | undefined): { status: ReplyStatus | null; text: string } {
  const parsed = replyStatus(text?.trim() ?? '');
  return {
    status: parsed.status,
    // 개발자 글자 (2026-11-15): paths, ids, names and status codes in a reply's first line are said or dropped (ownerText)
    text: usefulPreview(ownerText(parsed.text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
      // a table is no sentence: its rows ("| 계정 | 주간 사용 |") leave the one-line preview (R2)
      .replace(/(^|\n)[ \t]*\|[^\n]*/g, '$1')
      // inline code keeps its words (ownerText says "a.md 는" as "문서는"); a blank left "는 없어서" behind (P0-6)
      .replace(/`([^`\n]*)`/g, '$1')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(^|\n)\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/g, '$1')
      .replace(/\*\*|__|~~/g, '')
      .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?]|$)/g, '$1$2')
      .replace(/[ \t]+/g, ' ').trim()).replace(PREVIEW_LEAD, '')),
  };
}

export const hasActivity = (it: AssistantItem) => !!it.thinking || it.toolCalls.length > 0;
const activityOnly = (it: ChatItem): it is AssistantItem => it.kind === 'assistant' && hasActivity(it)
  && !it.text && !it.error && !it.badge && !it.notes.length && !it.attempts.length;
const sameRun = (a: AssistantItem, b: AssistantItem) => a.turnId === b.turnId && a.model === b.model;
/**
 * `wait`: this row stands for a stretch of idle wakes folded into one "대기 중" line — the wake rows (system) and the
 * filler replies ("Waiting for the next event.", "No response requested.", an empty answer), in order. `item` is the
 * stretch's first filler reply.
 */
export type PresentedItem = { item: ChatItem; steps: AssistantItem[]; quietModel: boolean; statusOverride?: ReplyStatus; wait?: ChatItem[] };

/** A reply that only says it is waiting: one short English or Korean line the agent writes before it ends the turn to wait. */
const FILLER_RE = /^(?:(?:still |now )?waiting\b[^\n]{0,160}|turn ended\b[^\n]{0,160}|ending (?:the |this |my )?turn\b[^\n]{0,160}|no response (?:requested|needed)\.?|nothing (?:else )?to do[^\n]{0,120}|(?:계속 )?(?:대기|기다리는) 중(?:입니다|이에요)?\.?|다음 [^\n]{1,30}(?:을|를) 기다립니다\.?)$/i;

/** Only a waiting line ("Waiting for the next event.", "No response requested."…). */
export const isFillerText = (text: string) => FILLER_RE.test(text.trim());

/** An answer row with nothing but a waiting line (or nothing at all): no tool calls, notes, retries or error. */
export function isFiller(it: ChatItem): it is AssistantItem {
  if (it.kind !== 'assistant' || it.error || it.notes.length || it.attempts.length || it.toolCalls.length || it.interrupted) return false;
  const t = it.text.trim();
  // An empty row still streaming is the reply about to start (its cursor shows the agent is on it); one with thinking
  // keeps its 작업 과정 chip.
  return t ? FILLER_RE.test(t) : !it.streaming && !it.thinking;
}

/** A row the harness wrote, not the owner: a wake (task done, monitor event, hook, schedule) or an injected-only user turn. */
export function isWake(it: ChatItem): boolean {
  if (it.kind === 'system') return true;
  if (it.kind !== 'user' || it.attachments?.length) return false;
  const parsed = parseUserText(it.text);
  return parsed.notices.length > 0 && !parsed.text;
}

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
  foldWaits(out);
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

/**
 * Idle wakes fold into one "대기 중" row: a filler reply takes the wake rows right before it (when they follow a reply,
 * i.e. sit inside a reply run) and joins the "대기 중" row just before those. Nothing is dropped: the row lists them all.
 */
function foldWaits(out: PresentedItem[]): void {
  let w = 0;
  for (let r = 0; r < out.length; r++) {
    const row = out[r]!;
    if (!isFiller(row.item) || row.steps.some((st) => st.toolCalls.length > 0)) { out[w++] = row; continue; }
    let s = w;
    while (s > 0 && isWake(out[s - 1]!.item)) s--;
    const before = out[s - 1];
    // Wakes right after the owner's message (or at the top) stay where they are: they open the run, not continue it.
    const inRun = !!before && before.item.kind === 'assistant';
    const wakes = inRun ? out.slice(s, w).map((p) => p.item) : [];
    if (inRun && before.wait) {
      before.wait = [...before.wait, ...wakes, row.item];
      w = s;
    } else {
      if (inRun) w = s;
      out[w++] = { ...row, wait: [...wakes, row.item] };
    }
  }
  out.length = w;
}

/** An answer's state: its lead marker, the turn's error-aware override unless the reply itself says BLOCKED. */
export function answerStatus(text: string, statusOverride?: ReplyStatus): ReplyStatus | null {
  const parsed = replyStatus(text).status;
  return parsed === 'BLOCKED' ? 'BLOCKED' : statusOverride ?? parsed;
}

/**
 * Where a row sits in its reply run — the replies between two of the owner's messages, and the wakes (task done,
 * monitor event, hook…) between and after them, drawn as one card. A wake inside the run is a thin divider, not a new
 * card. The first row carries the head: the model, the reply's time (the run's last known call, else when the owner
 * sent) and the run's state — its last answer's, none while a row still streams (`live`). `ms`: how long this row's
 * steps took (from the owner's message, the wake or the row before it to this row's last call), null when either end
 * is unknown. A wake row's `at` is when it arrived.
 */
export type ReplyRun = { lead: boolean; end: boolean; at: number | null; model: string | null; status: ReplyStatus | null; ms: number | null; live?: boolean };

export function replyRuns(rows: readonly Pick<PresentedItem, 'item' | 'statusOverride' | 'wait'>[]): (ReplyRun | undefined)[] {
  const out: (ReplyRun | undefined)[] = rows.map(() => undefined);
  let sentAt: number | null = null;
  for (let i = 0; i < rows.length;) {
    const it = rows[i]!.item;
    if (it.kind !== 'assistant') { if (it.kind === 'user' && !isWake(it)) sentAt = it.at ?? null; i++; continue; }
    let j = i;
    while (j < rows.length && (rows[j]!.item.kind === 'assistant' || isWake(rows[j]!.item))) j++;
    const run = rows.slice(i, j);
    const replies = run.filter((r): r is typeof r & { item: AssistantItem } => r.item.kind === 'assistant');
    const lastAt = replies.reduce<number | null>((t, r) => r.item.ctx?.at ?? t, null);
    const live = replies.some((r) => r.item.streaming || !!r.wait?.some((w) => w.kind === 'assistant' && w.streaming));
    // The run's state is its last real answer's: a folded "대기 중" row says nothing about how the work stands.
    const final = replies.filter((r) => !r.wait).at(-1);
    const head = {
      at: lastAt ?? sentAt,
      model: replies.map((r) => r.item.model ?? r.item.badge?.model).find(Boolean) ?? null,
      status: live || !final ? null : answerStatus(final.item.text, final.statusOverride),
    };
    let from = sentAt;
    run.forEach((r, k) => {
      const end = k === run.length - 1;
      if (r.item.kind !== 'assistant') {
        const at = r.item.at ?? null;
        out[i + k] = { lead: false, end, at, model: head.model, status: null, ms: null };
        if (at !== null) from = at;
        return;
      }
      const to = r.item.ctx?.at ?? null;
      const ms = from !== null && to !== null && to > from ? to - from : null;
      out[i + k] = { lead: k === 0, end, ...(k === 0 ? { ...head, ...(live ? { live } : {}) } : { at: null, model: head.model, status: null }), ms };
      if (to !== null) from = to;
    });
    i = j;
  }
  return out;
}
