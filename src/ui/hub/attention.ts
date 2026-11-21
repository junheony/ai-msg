/**
 * 확인 필요 (owner, 2026-11-21 "ㄱㄱㄱ"): the one screen of what only the owner can move now. Four kinds of row, each
 * read from a feed the server already sends — nothing counted here is guessed:
 *   ask    — a terminal session waits on a permission card or a question (the socket's permission/question requests)
 *   stuck  — the self-improvement loop stopped a chain (같은 실패 두 번 · 검증 미달 3회), or a run stopped blocked
 *   owner  — an open request only the owner can decide (실거래 · 키 · 로그인 · 삭제 · 배포 · 머지), one rule with 한눈에
 *   repeat — an alert that keeps coming back, folded to one line with how many times
 * Left out on purpose (owner rule: 의도된 정지·한도 소진은 병목이 아님): a mode the owner paused, a run or stall that
 * stopped on a used-up limit, a row muted or tidied on the 개요, a request put aside, already passed or carried by an
 * agent, and a row only waiting on an open decision (it is the decision that is listed). The headline count is the
 * length of the list built here.
 */
import { ownerDecisionsOf } from './glance';
import { alertText, leaksOf, modeLabel, type DecideHeld, type Leak } from './briefing';
import { isHidden } from './controls/CardButtons';
import { ownerText, sessionName } from '../../shared/devtext';
import type { OwnerShare } from '../../shared/owner-share';
import type { HubGame, HubMode } from '../../shared/hub-types';
import type { ControlsState, RunItem } from './controls/types';

/** The hash the 개요 reads to bring one request card into view (HubOverview's deep link from a 확인 필요 row). */
export const DECIDE_HASH = '#decide=';

export type AttnKind = 'ask' | 'stuck' | 'owner' | 'repeat';
/** Where a row's press goes: the session, the terminal (a card of a chat with no id yet), a report, the card on the 개요, or a tab. */
export type AttnGo =
  | { to: 'session'; sessionId: string }
  | { to: 'terminal' }
  | { to: 'report'; runId: string }
  | { to: 'card'; approvalId: string }
  | { to: 'mode'; mode: string };

export interface AttnRow {
  key: string;
  kind: AttnKind;
  /** Who it is about: a session, a tab, a chain. */
  who: string;
  text: string;
  sub: string | null;
  /** Since when it stands, when the record knows. */
  since: string | null;
  /** How many it stands for: cards in a session, chains stopped for one reason, times an alert came back. */
  count: number;
  go: AttnGo;
  share?: OwnerShare;
}

/** A permission card or question from a terminal session, as the app holds it (state.pending / state.questions). */
export interface TerminalWait { requestId: string; sessionId: string | null; kind: 'permission' | 'question'; /** The session's own name; null = not known yet. */ title: string | null }

export interface AttnInput {
  ctl: ControlsState | null;
  runs: RunItem[] | null;
  modes: HubMode[];
  game: HubGame | null;
  waits: readonly TerminalWait[];
  held: DecideHeld;
  now: number;
}

export interface Attention {
  rows: AttnRow[];
  /** Per kind, the rows above (the section heads read these, the headline reads rows.length). */
  byKind: Record<AttnKind, AttnRow[]>;
  /** Left out because the owner paused them: shown as one quiet line, never as rows. */
  pausedNames: string[];
  /** Whether the approval feed was read (false = the server's controls were not reachable). */
  ctlRead: boolean;
}

// the owner's own decisions first, right under the headline; then what a terminal waits on, then what stopped
export const ATTN_ORDER: readonly AttnKind[] = ['owner', 'ask', 'stuck', 'repeat'];
export const ATTN_TITLE: Record<AttnKind, string> = {
  ask: '터미널에서 답을 기다려요',
  owner: '직접 정하셔야 해요',
  stuck: '루프가 멈췄어요',
  repeat: '같은 알림이 반복돼요',
};

/** An alert must come back this many times this week to be a 반복 row (the same bar as 시간이 새는 곳). */
export const REPEAT_MIN = 3;
/** A stop for a used-up limit or quota: waits for the reset, not for the owner. */
export const LIMIT_RE = /한도|limit|quota|rate[\s_-]?limit|usage cap/i;

const UNNAMED = '이름 없는 대화';
const sessionWho = (title: string | null): string => {
  const t = title ? ownerText(sessionName(title)).trim() : '';
  return t || UNNAMED;
};

function askRows(waits: readonly TerminalWait[]): AttnRow[] {
  const by = new Map<string, { sessionId: string | null; title: string | null; perm: number; ask: number }>();
  for (const w of waits) {
    const k = w.sessionId ?? `new:${w.requestId}`;
    const g = by.get(k) ?? { sessionId: w.sessionId, title: w.title, perm: 0, ask: 0 };
    by.set(k, g);
    if (w.kind === 'permission') g.perm++; else g.ask++;
    g.title ??= w.title;
  }
  return [...by.entries()].map(([k, g]) => ({
    key: `ask:${k}`, kind: 'ask' as const, who: sessionWho(g.title),
    text: g.perm && g.ask ? `승인 ${g.perm}건, 질문 ${g.ask}건에 답을 기다려요` : g.perm ? (g.perm > 1 ? `승인 ${g.perm}건을 기다려요` : '승인을 기다려요') : (g.ask > 1 ? `질문 ${g.ask}건에 답을 기다려요` : '질문에 답을 기다려요'),
    sub: null, since: null, count: g.perm + g.ask,
    go: g.sessionId ? { to: 'session' as const, sessionId: g.sessionId } : { to: 'terminal' as const },
  }));
}

function ownerRows(ctl: ControlsState | null, held: DecideHeld, now: number): AttnRow[] {
  const d = ownerDecisionsOf(ctl, held);
  if (!d) return [];
  return d.items.filter((x) => !isHidden(ctl, `a:${x.item.id}`, now)).map((x) => ({
    key: `owner:${x.item.id}`, kind: 'owner' as const, who: `${x.share}${x.who && x.who !== '요청' ? ` · ${x.who}` : ''}`,
    text: ownerText(x.text), sub: ownerText(x.why), since: x.item.createdAt, count: 1, go: { to: 'card' as const, approvalId: x.item.id }, share: x.share,
  }));
}

function stuckRows(input: AttnInput, paused: ReadonlySet<string>): AttnRow[] {
  const { ctl, runs, modes, game, now } = input;
  // a stall the loop logged for a used-up limit is not the owner's (it opens again at the reset)
  const loop = ctl?.loop ? { ...ctl.loop, stalled: (ctl.loop.stalled ?? []).filter((s) => !LIMIT_RE.test(s.reason)) } : ctl?.loop;
  const live = ctl ? { ...ctl, loop } : null;
  const leaks = leaksOf(modes, game, live, runs, now).filter((l) => (l.kind === 'blocked' || l.kind === 'stall') && !isHidden(ctl, l.key, now) && !(l.mode && paused.has(l.mode)));
  return leaks.map((l: Leak) => {
    const first = l.group?.find((x) => x.runId)?.runId ?? l.runId ?? null;
    const go: AttnGo = first ? { to: 'report', runId: first } : l.mode ? { to: 'mode', mode: l.mode } : { to: 'mode', mode: 'home' };
    const names = l.group ? l.group.map((x) => sessionName(x.name)).join(', ') : null;
    return {
      key: `stuck:${l.key}`, kind: 'stuck' as const, who: ownerText(l.src ?? l.who) || '자가 개선 루프', text: ownerText(l.text),
      sub: names ? `${l.sub ? `${ownerText(l.sub)} · ` : ''}${ownerText(names)}` : l.sub ? ownerText(l.sub) : null,
      since: l.since, count: l.group?.length ?? 1, go,
    };
  });
}

function repeatRows(input: AttnInput, paused: ReadonlySet<string>): AttnRow[] {
  const { ctl, game, now } = input;
  const by = new Map<string, { mode: string; who: string; text: string; count: number; lastAt: string }>();
  for (const f of game?.flaps ?? []) {
    if (paused.has(f.mode) || isHidden(ctl, `flap:${f.mode}`, now)) continue;
    const text = alertText(f.text, f.modeName).replace(/\s*·.*$/, '');
    const k = `${f.mode}\n${text}`;
    const g = by.get(k) ?? { mode: f.mode, who: f.modeName, text, count: 0, lastAt: f.lastAt };
    by.set(k, g);
    g.count += f.count;
    if (f.lastAt > g.lastAt) g.lastAt = f.lastAt;
  }
  return [...by.values()].filter((g) => g.count >= REPEAT_MIN).sort((a, b) => b.count - a.count).map((g) => ({
    key: `repeat:${g.mode}:${g.text}`, kind: 'repeat' as const, who: ownerText(g.who) || modeLabel(g.mode), text: `${ownerText(g.text)} 알림`,
    sub: '떴다가 몇 분 만에 사라지기를 되풀이해요', since: g.lastAt, count: g.count, go: { to: 'mode' as const, mode: g.mode },
  }));
}

export function attentionOf(input: AttnInput): Attention {
  const pausedModes = input.modes.filter((m) => m.paused);
  const paused = new Set<string>(pausedModes.map((m) => m.id));
  const byKind: Record<AttnKind, AttnRow[]> = {
    ask: askRows(input.waits),
    owner: ownerRows(input.ctl, input.held, input.now),
    stuck: stuckRows(input, paused),
    repeat: repeatRows(input, paused),
  };
  return { rows: ATTN_ORDER.flatMap((k) => byKind[k]), byKind, pausedNames: pausedModes.map((m) => m.name), ctlRead: !!input.ctl };
}

/** The page's one sentence: how many, and the first kind that has any. */
export function attentionHeadline(a: Attention): string {
  const n = a.rows.length;
  if (!n) return '지금 정할 일 없음';
  return `지금 확인하실 일 ${n}건`;
}
