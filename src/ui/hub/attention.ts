/**
 * 확인 필요 (owner, 2026-11-21 "ㄱㄱㄱ"): the one screen of what only the owner can move now. Four kinds of row, each
 * read from a feed the server already sends — nothing counted here is guessed:
 *   ask    — a terminal session waits on a permission card or a question (the socket's permission/question requests)
 *   stuck  — the self-improvement loop stopped a chain (같은 실패 두 번 · 검증 미달 3회), or a run stopped blocked
 *   owner  — an open request only the owner can decide (실거래 · 키 · 로그인 · 삭제 · 배포 · 머지), one rule with 한눈에
 *   halt   — a tab that went down with no stop from the owner (예상 못 한 정지; a tab the owner paused is not one)
 *   repeat — an alert that keeps coming back, folded to one line with how many times
 * Every row says in plain words why it waits or is stuck (`status`, `sub`); where the record gives no reason, it says
 * 확인 안 됨 rather than a guess.
 * Left out on purpose (owner rule: 의도된 정지·한도 소진은 병목이 아님): a mode the owner paused, a run or stall that
 * stopped on a used-up limit, a row muted or tidied on the 개요, a request put aside, already passed or carried by an
 * agent, and a row only waiting on an open decision (it is the decision that is listed). What was left out is counted
 * apart, never mixed: 일부러 멈춘 곳 · 한도 · 무시함 (알림 끄기·치우기 — the thing still stands) · 취소함 (a run stopped on
 * purpose — nothing stands). The headline count, the section counts and the rail badge are all the length of the list
 * built here (one call, one set).
 */
import { ownerDecisionsOf } from './glance';
import { alertText, BLOCKED_FRESH_MS, endOf, humanAttnWho, leaksOf, modeLabel, type DecideHeld, type Leak } from './briefing';
import { isHidden } from './controls/CardButtons';
import { ownerText, sessionName } from '../../shared/devtext';
import type { OwnerShare } from '../../shared/owner-share';
import type { HubGame, HubMode } from '../../shared/hub-types';
import type { ControlsState, RunItem } from './controls/types';

/** The hash the 개요 reads to bring one request card into view (HubOverview's deep link from a 확인 필요 row). */
export const DECIDE_HASH = '#decide=';

export type AttnKind = 'ask' | 'stuck' | 'owner' | 'halt' | 'repeat';
/** Where a row stands, as one word on it: waits on the owner, stuck, stopped without a stop order, keeps coming back, or not verified. */
export type AttnStatus = 'waiting' | 'blocked' | 'halted' | 'repeating' | 'unverified';
export const ATTN_STATUS_WORD: Record<AttnStatus, string> = { waiting: '답을 기다림', blocked: '막힘', halted: '예상 못 한 정지', repeating: '되풀이', unverified: '확인 안 됨' };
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
  status: AttnStatus;
  /** Who it is about: a session, a tab, a chain. */
  who: string;
  text: string;
  /** Why it waits or is stuck, in plain words (확인 안 됨 … when the record does not say). */
  sub: string | null;
  /** Since when it stands, when the record knows. */
  since: string | null;
  /** How many it stands for: cards in a session, chains stopped for one reason, times an alert came back. */
  count: number;
  go: AttnGo;
  share?: OwnerShare;
  /** The chat a stopped run belongs to, when known (one thing, one row: see attentionOf). */
  sessionId?: string | null;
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

/** What was left out, each reason counted on its own (never one mixed number). */
export interface AttnLeft {
  /** Tabs the owner paused (정지 파일, 오너 보류): names. */
  paused: string[];
  /** Stopped on a used-up limit: it opens again at the reset. */
  limit: number;
  /** 무시함: the owner muted or tidied it on the 개요 — the thing still stands, it is only not shown. */
  ignored: number;
  /** 취소함: a run stopped on purpose (취소 · 중단 in its status) — nothing stands any more. */
  cancelled: number;
}

export interface Attention {
  rows: AttnRow[];
  /** Per kind, the rows above (the section heads read these, the headline and the rail badge read rows.length). */
  byKind: Record<AttnKind, AttnRow[]>;
  /** Left out because the owner paused them: shown as one quiet line, never as rows. */
  pausedNames: string[];
  left: AttnLeft;
  /** Whether the approval feed was read (false = the server's controls were not reachable). */
  ctlRead: boolean;
}

// the owner's own decisions first, right under the headline; then what a terminal waits on, then what stopped
export const ATTN_ORDER: readonly AttnKind[] = ['owner', 'ask', 'halt', 'stuck', 'repeat'];
export const ATTN_TITLE: Record<AttnKind, string> = {
  ask: '터미널에서 답을 기다려요',
  owner: '직접 정하셔야 해요',
  halt: '예상 못 하게 멈췄어요',
  stuck: '루프가 멈췄어요',
  repeat: '같은 알림이 반복돼요',
};

/** An alert must come back this many times this week to be a 반복 row (the same bar as 시간이 새는 곳). */
export const REPEAT_MIN = 3;
/** A stop for a used-up limit or quota: waits for the reset, not for the owner. */
export const LIMIT_RE = /한도|limit|quota|rate[\s_-]?limit|usage cap/i;
/** A run stopped on purpose (the owner or its caller cancelled it): 취소함, not 막힘. */
export const CANCEL_RE = /취소|중단함|cancel(?:l?ed)?|abort(?:ed)?\b|stopped by (?:owner|user)/i;
const UNVERIFIED_WHY = '막힌 이유는 확인 안 됨 — 보고서에 이유가 없어요';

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
    key: `ask:${k}`, kind: 'ask' as const, status: 'waiting' as const, who: sessionWho(g.title),
    text: g.perm && g.ask ? `승인 ${g.perm}건, 질문 ${g.ask}건에 답을 기다려요` : g.perm ? (g.perm > 1 ? `승인 ${g.perm}건을 기다려요` : '승인을 기다려요') : (g.ask > 1 ? `질문 ${g.ask}건에 답을 기다려요` : '질문에 답을 기다려요'),
    sub: '답을 받을 때까지 이 대화는 멈춰 있어요', since: null, count: g.perm + g.ask,
    go: g.sessionId ? { to: 'session' as const, sessionId: g.sessionId } : { to: 'terminal' as const },
  }));
}

function ownerRows(ctl: ControlsState | null, held: DecideHeld, now: number, left: AttnLeft): AttnRow[] {
  const d = ownerDecisionsOf(ctl, held);
  if (!d) return [];
  const shown = d.items.filter((x) => !isHidden(ctl, `a:${x.item.id}`, now));
  left.ignored += d.items.length - shown.length;
  return shown.map((x) => {
    const why = ownerText(x.why).trim();
    return {
      key: `owner:${x.item.id}`, kind: 'owner' as const, status: 'waiting' as const, who: `${x.share}${x.who && x.who !== '요청' ? ` · ${x.who}` : ''}`,
      text: ownerText(x.text), sub: why || `${x.share} 일이라 직접 정하셔야 해요`, since: x.item.createdAt, count: 1, go: { to: 'card' as const, approvalId: x.item.id }, share: x.share,
    };
  });
}

function stuckRows(input: AttnInput, paused: ReadonlySet<string>, left: AttnLeft): AttnRow[] {
  const { ctl, modes, game, now } = input;
  // a stall the loop logged for a used-up limit is not the owner's (it opens again at the reset)
  const stalled = ctl?.loop?.stalled ?? [];
  const limitStalls = stalled.filter((s) => LIMIT_RE.test(s.reason));
  left.limit += limitStalls.length;
  const loop = ctl?.loop ? { ...ctl.loop, stalled: stalled.filter((s) => !LIMIT_RE.test(s.reason)) } : ctl?.loop;
  const live = ctl ? { ...ctl, loop } : null;
  // a run stopped on purpose is 취소함, counted apart and never a 막힘 row
  const cancelled = new Set((input.runs ?? []).filter((r) => r.statusKind === 'blocked' && CANCEL_RE.test(`${r.status ?? ''} ${r.reason ?? ''}`)).map((r) => r.id));
  const runs = input.runs ? input.runs.filter((r) => !cancelled.has(r.id)) : input.runs;
  // a stopped run leaksOf would have looked at (ended, recent, not redone since, not in a paused tab), counted under
  // its own reason: 한도 (leaksOf drops it) or 취소함 (dropped above)
  const all0 = input.runs ?? [];
  const counts = (r: RunItem) => r.statusKind === 'blocked' && !r.alive && !r.working && !r.autopilot?.hide && now - endOf(r) <= BLOCKED_FRESH_MS
    && !(r.mode && paused.has(r.mode)) && !all0.some((x) => x !== r && x.title === r.title && x.mode === r.mode && endOf(x) > endOf(r));
  left.limit += all0.filter((r) => counts(r) && !cancelled.has(r.id) && (r.limitHit || /limit|한도/i.test(r.status ?? ''))).length;
  left.cancelled += all0.filter((r) => counts(r) && cancelled.has(r.id)).length;
  const all = leaksOf(modes, game, live, runs, now).filter((l) => (l.kind === 'blocked' || l.kind === 'stall') && !(l.mode && paused.has(l.mode)));
  const leaks = all.filter((l) => !isHidden(ctl, l.key, now));
  left.ignored += all.length - leaks.length;
  const byId = new Map((runs ?? []).map((r) => [r.id, r]));
  return leaks.map((l: Leak) => {
    const first = l.group?.find((x) => x.runId)?.runId ?? l.runId ?? null;
    const go: AttnGo = first ? { to: 'report', runId: first } : l.mode ? { to: 'mode', mode: l.mode } : { to: 'mode', mode: 'home' };
    const names = l.group ? l.group.map((x) => sessionName(x.name)).join(', ') : null;
    // verified = the record says why: a blocked run's reason or summary, a stall's cause
    const r = l.kind === 'blocked' && l.runId ? byId.get(l.runId) : undefined;
    const known = l.kind === 'blocked' ? !!(r?.reason?.trim() || r?.humanSummary?.trim()) : !!l.sub;
    const why = known && l.sub ? ownerText(l.sub) : UNVERIFIED_WHY;
    return {
      key: `stuck:${l.key}`, kind: 'stuck' as const, status: known ? 'blocked' as const : 'unverified' as const, who: humanAttnWho(ownerText(l.who), l.src ? ownerText(l.src) : null, ownerText(l.text), l.mode) || '자가 개선 루프', text: ownerText(l.text),
      sub: names ? `${why} · ${ownerText(names)}` : why,
      since: l.since, count: l.group?.length ?? 1, go, sessionId: r?.sessionId ?? null,
    };
  });
}

/**
 * 예상 못 한 정지: a tab whose reading is 장애 (down) with no stop from the owner. A tab the owner paused (정지 파일, 오너
 * 보류, a service switched off cleanly) carries `paused` and is never one of these — it is counted apart, by name.
 */
function haltRows(input: AttnInput, left: AttnLeft): AttnRow[] {
  const { ctl, modes, now } = input;
  const out: AttnRow[] = [];
  for (const m of modes) {
    if (m.paused || m.state !== 'down') continue;
    const top = m.alerts.find((a) => a.level === 'bad') ?? m.alerts.find((a) => a.level === 'warn') ?? null;
    if (top && LIMIT_RE.test(top.text)) { left.limit++; continue; }
    if (isHidden(ctl, `alert:${m.id}`, now)) { left.ignored++; continue; }
    const why = top ? ownerText(alertText(top.text, m.name)).trim() : '';
    out.push({
      key: `halt:${m.id}`, kind: 'halt', status: why ? 'halted' : 'unverified', who: ownerText(m.name) || modeLabel(m.id),
      text: '멈추라는 지시 없이 멈췄어요', sub: why ? `이유: ${why}` : '왜 멈췄는지 확인 안 됨 — 상태 기록에 이유가 없어요',
      since: m.lastActivity, count: 1, go: { to: 'mode', mode: m.id },
    });
  }
  return out;
}

function repeatRows(input: AttnInput, paused: ReadonlySet<string>, left: AttnLeft): AttnRow[] {
  const { ctl, game, now } = input;
  const by = new Map<string, { mode: string; who: string; text: string; count: number; lastAt: string }>();
  const ignored = new Set<string>();
  for (const f of game?.flaps ?? []) {
    if (paused.has(f.mode)) continue;
    if (isHidden(ctl, `flap:${f.mode}`, now)) { if (f.count >= REPEAT_MIN) ignored.add(f.mode); continue; }
    const text = alertText(f.text, f.modeName).replace(/\s*·.*$/, '');
    const k = `${f.mode}\n${text}`;
    const g = by.get(k) ?? { mode: f.mode, who: f.modeName, text, count: 0, lastAt: f.lastAt };
    by.set(k, g);
    g.count += f.count;
    if (f.lastAt > g.lastAt) g.lastAt = f.lastAt;
  }
  left.ignored += ignored.size;
  return [...by.values()].filter((g) => g.count >= REPEAT_MIN).sort((a, b) => b.count - a.count).map((g) => ({
    key: `repeat:${g.mode}:${g.text}`, kind: 'repeat' as const, status: 'repeating' as const, who: ownerText(g.who) || modeLabel(g.mode), text: `${ownerText(g.text)} 알림`,
    sub: '떴다가 몇 분 만에 사라지기를 되풀이해요', since: g.lastAt, count: g.count, go: { to: 'mode' as const, mode: g.mode },
  }));
}

export function attentionOf(input: AttnInput): Attention {
  const pausedModes = input.modes.filter((m) => m.paused);
  const paused = new Set<string>(pausedModes.map((m) => m.id));
  const left: AttnLeft = { paused: pausedModes.map((m) => m.name), limit: 0, ignored: 0, cancelled: 0 };
  const ask = askRows(input.waits);
  // one thing, one row: a stopped run whose chat is waiting on the owner in the terminal is that 터미널 row (answering
  // there is what moves it), not a second 막힘 row
  const asking = new Set(input.waits.map((w) => w.sessionId).filter((x): x is string => !!x));
  const stuck = stuckRows(input, paused, left).filter((r) => !(r.sessionId && asking.has(r.sessionId)));
  const byKind: Record<AttnKind, AttnRow[]> = {
    ask,
    owner: ownerRows(input.ctl, input.held, input.now, left),
    halt: haltRows(input, left),
    stuck,
    repeat: repeatRows(input, paused, left),
  };
  return { rows: ATTN_ORDER.flatMap((k) => byKind[k]), byKind, pausedNames: left.paused, left, ctlRead: !!input.ctl };
}

/** The quiet line under the list: each reason something was left out, with its own count (nothing when none was). */
export function leftLine(l: AttnLeft): string | null {
  const parts = [
    l.paused.length ? `일부러 멈춘 ${l.paused.length}곳(${l.paused.join(', ')})` : null,
    l.limit ? `한도가 다 찬 일 ${l.limit}건` : null,
    l.ignored ? `무시함 ${l.ignored}건(알림 끄기·치우기)` : null,
    l.cancelled ? `취소함 ${l.cancelled}건(일부러 멈춘 작업)` : null,
  ].filter((x): x is string => !!x);
  return parts.length ? `${parts.join(', ')}은 빼고 셌어요.` : null;
}

/** The page's one sentence: how many, and the first kind that has any. */
export function attentionHeadline(a: Attention): string {
  const n = a.rows.length;
  if (!n) return '지금 정할 일 없음';
  return `지금 확인하실 일 ${n}건`;
}
