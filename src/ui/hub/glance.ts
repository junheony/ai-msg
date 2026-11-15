/**
 * 한눈에 (owner 2026-11-15 04:33 "좀 모아서 줘봐 msg 메인에 줘봐 그리고 바로바로 눌러서 시킬 수 있게"): the top of the
 * 개요 in four answers — what only the owner can decide, what finished in the last 24 hours, what is moving or stuck, and
 * how the merge loop is doing. Every number on screen is the length of a list built here, so a headline never disagrees
 * with the rows under it.
 */
import { heldMergeBranch, OWNER_SHARES, ownerShareOf, type OwnerShare } from '../../shared/owner-share';
import { canNextOf, decideOf, endOf, isLive, modeLabel, runMode, runText, srcOf, type Decide, type DecideHeld } from './briefing';
import { sayOrNull } from '../../shared/human-text';
import type { ApprovalItem, ControlsState, GlanceLoop, RunItem } from './controls/types';

export const GLANCE_DAY_MS = 86_400_000;
/** No change for longer than this: 멈춤 (the owner's 30 minutes). */
export const STALL_MS = 30 * 60_000;
/** Owner decisions shown before the fold. */
export const GLANCE_DECIDE_MAX = 4;
/** 지난 일 rows shown before 나머지 N건 (folded by default). */
export const GLANCE_PAST_SHOWN = 3;

export interface OwnerDecide extends Decide {
  share: OwnerShare;
  /** msg-autopilot's held branch: 「머지 승인」 releases it for the next tick. */
  branch: string | null;
  /** One line: why this is still the owner's (no later work carried it, and what only the owner can do). */
  why: string;
}

/** A 정하실 일 the owner's sessions already moved past, with the one-line reason. */
export interface PastDecide extends Decide { reason: string }

const SHARE_WHY: Record<OwnerShare, string> = {
  실거래: '실제 돈이 움직여서',
  키: '열쇠(키)를 직접 다뤄야 해서',
  로그인: '계정 로그인은 직접 하셔야 해서',
  삭제: '지우면 되돌리기 어려워서',
  배포: '실제 서버에 올라가서',
  머지: '자동 합치기가 멈추고 확인을 기다려서',
};
/** Every item left in 정하실 일 passed the server's checks: no later work, no newer ask, under two days. */
const whyStill = (share: OwnerShare): string => `${SHARE_WHY[share]} 직접 정하셔야 해요. 그 뒤로 이어서 한 작업이 없어요.`;

const ownerOf = (a: ApprovalItem): { share: OwnerShare; branch: string | null } | null => {
  const share = ownerShareOf(a);
  if (!share) return null;
  const branch = a.from === 'msg-autopilot' ? heldMergeBranch(a) : null;
  // a merge is the owner's only when the autopilot holds it for them; another agent's merge ask is shipped after review
  if (share === '머지' && !branch) return null;
  return { share, branch };
};

/**
 * 오너 결정 필요: open requests that are a login, real trading, a key, a delete, a deploy or a held merge. Everything else
 * an agent carries on with (`auto`, shown as a number); `locked` ones are decided in their own chat, `held` the owner put
 * aside on this screen.
 */
export function ownerDecisionsOf(ctl: ControlsState | null, held: DecideHeld): { items: OwnerDecide[]; held: ApprovalItem[]; locked: ApprovalItem[]; auto: ApprovalItem[]; past: PastDecide[] } | null {
  if (!ctl) return null;
  const pending = [...ctl.approvals.pending].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const items: OwnerDecide[] = [], heldOut: ApprovalItem[] = [], locked: ApprovalItem[] = [], auto: ApprovalItem[] = [], past: PastDecide[] = [];
  for (const a of pending) {
    if (a.locked) { locked.push(a); continue; }
    const own = a.autopilot ? null : ownerOf(a);
    if (!own) { auto.push(a); continue; }
    // 지난 일: the owner's sessions already moved past it (server approvals-settled.ts) — the card is kept, only not asked here
    if (a.settled) { past.push({ ...decideOf(a), reason: a.settled.reason }); continue; }
    if (held[a.id]) { heldOut.push(a); continue; }
    items.push({ ...decideOf(a), ...own, weighty: decideOf(a).weighty || own.share !== '로그인', why: whyStill(own.share) });
  }
  // ALL-TABS 개요 P0-1: the weightiest kind first (실거래 before a merge), newest first within a kind — the pinned card is
  // the one the headline points at
  items.sort((x, y) => OWNER_SHARES.indexOf(x.share) - OWNER_SHARES.indexOf(y.share));
  return { items, held: heldOut, locked, auto, past };
}

export interface ResultRow { key: string; runId: string; text: string; sub: string | null; at: string; canNext: boolean; partial: boolean }
export interface ResultGroup { who: string; mode: string | null; rows: ResultRow[] }

/** 최근 24시간 결과: finished runs (a DONE or PARTIAL report), one line each, grouped by tab, newest group first. */
export function resultsOf(runs: RunItem[] | null, now: number): ResultGroup[] {
  const groups = new Map<string, ResultGroup>();
  const seen = new Set<string>();
  const done = (runs ?? []).filter((r) => !isLive(r) && !r.working && (r.statusKind === 'done' || r.statusKind === 'partial'))
    .filter((r) => { const t = endOf(r); return now - t < GLANCE_DAY_MS && t <= now + 60_000; })
    .sort((a, b) => endOf(b) - endOf(a));
  for (const r of done) {
    const text = runText(r);
    const mode = runMode(r);
    // the same job finished twice (a rerun): the newer one stands for both
    if (seen.has(`${mode}|${text}`)) continue;
    seen.add(`${mode}|${text}`);
    const who = whoOf(r);
    const g = groups.get(who) ?? { who, mode, rows: [] };
    groups.set(who, g);
    g.rows.push({ key: r.id, runId: r.id, text, sub: sayOrNull(r.humanSummary), at: new Date(endOf(r)).toISOString(), canNext: canNextOf(r), partial: r.statusKind === 'partial' });
  }
  return [...groups.values()];
}

export interface FlowRow { key: string; runId: string; who: string; text: string; movedAt: string | null; stalled: boolean; act: 'rerun' | 'stop' | null; pids: number[] }

/** The area a run reads under: its tab, else the bot that ran it, else just 작업 (never 기타). */
const whoOf = (r: RunItem): string => modeLabel(runMode(r)) || srcOf(r) || '작업';

const movedOf = (r: RunItem): number => { const t = Date.parse(r.movedAt ?? r.updatedAt ?? ''); return Number.isFinite(t) ? t : 0; };

/**
 * 진행 중 / 멈춤. Moving: a live worker, or no final STATUS with the log still moving. 멈춤: no change for STALL_MS —
 * a live PID whose log stopped (stop it first), or a job of the last day that died without a report (run it again).
 */
export function flowOf(runs: RunItem[] | null, now: number): { moving: FlowRow[]; stalled: FlowRow[] } {
  const moving: FlowRow[] = [], stalled: FlowRow[] = [];
  const rs = runs ?? [];
  for (const r of rs) {
    const moved = movedOf(r);
    const quiet = now - moved > STALL_MS;
    const row = (st: boolean, act: FlowRow['act']): FlowRow => ({
      key: r.id, runId: r.id, who: whoOf(r), text: runText(r), movedAt: moved ? new Date(moved).toISOString() : null, stalled: st, act: r.locked ? null : act,
      pids: r.pids.filter((p) => p.alive && p.stoppable !== false).map((p) => p.pid),
    });
    if ((isLive(r) || r.working) && !quiet && r.stalled !== 'quiet') { moving.push(row(false, null)); continue; }
    if (r.stalled === 'quiet') { stalled.push(row(true, 'stop')); continue; }
    // died without a final word: launched from MSG, no report, within the last day
    const dead = r.root === 'jobs' && r.statusKind === 'none' && !r.alive && r.launchedByMsg && quiet && now - moved < GLANCE_DAY_MS;
    // a later run of the same job replaced it
    if (dead && !rs.some((x) => x !== r && x.title === r.title && movedOf(x) > moved)) stalled.push(row(true, 'rerun'));
  }
  moving.sort((a, b) => (b.movedAt ?? '').localeCompare(a.movedAt ?? ''));
  stalled.sort((a, b) => (b.movedAt ?? '').localeCompare(a.movedAt ?? ''));
  return { moving, stalled };
}

/** The weightiest kind among the owner's decisions and how many of them there are (the list is sorted weightiest first). */
export function firstShareOf(items: readonly OwnerDecide[]): { share: OwnerShare; n: number } | null {
  const share = items[0]?.share;
  return share ? { share, n: items.filter((d) => d.share === share).length } : null;
}

/** The sentence on top: the owner's count first (it is what they came for) and where to start, then what is stuck. */
export function glanceHeadline(o: { decide: number | null; stalled: number; results: number; moving: number; first?: { share: OwnerShare; n: number } | null }): string {
  // nothing read (a guest, an older server): say so, never "nothing to decide"
  if (o.decide === null) return '정하실 일과 작업 기록은 이 화면에서 읽지 못했어요';
  if (o.decide) {
    const f = o.first;
    if (!f) return `정하실 일 ${o.decide}건이 기다려요`;
    return f.n >= o.decide ? `정하실 일 ${o.decide}건 — ${o.decide > 1 ? '모두 ' : ''}${f.share} 요청이에요` : `정하실 일 ${o.decide}건 — ${f.share} ${f.n}건부터 보세요`;
  }
  if (o.stalled) return `정하실 일은 없고, 멈춘 작업 ${o.stalled}건만 다시 시키면 돼요`;
  if (o.moving) return `정하실 일은 없어요. 에이전트가 ${o.moving}건을 하고 있어요`;
  return o.results ? `정하실 일은 없어요. 오늘 ${o.results}건이 끝났어요` : '정하실 일도, 멈춘 작업도 없어요';
}

/** 루프 건강, in numbers that are the lengths of the server's lists. */
export function loopHealthOf(loop: GlanceLoop | null | undefined): { merged: number; blocked: number; held: number; released: number } | null {
  return loop ? { merged: loop.merged.length, blocked: loop.blocked.length, held: loop.held.length, released: loop.released.length } : null;
}
