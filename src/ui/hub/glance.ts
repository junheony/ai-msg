/**
 * 한눈에 (owner 2026-11-15 04:33 "좀 모아서 줘봐 msg 메인에 줘봐 그리고 바로바로 눌러서 시킬 수 있게"): the top of the
 * 개요 in four answers — what only the owner can decide, what finished in the last 24 hours, what is moving or stuck, and
 * how the merge loop is doing. Every number on screen is the length of a list built here, so a headline never disagrees
 * with the rows under it.
 */
import { OWNER_SHARES, type OwnerShare } from '../../shared/owner-share';
import { decideBucketOf } from '../../shared/decide-rule';
import { canNextOf, decideOf, endOf, isLive, modeLabel, runMode, runText, srcOf, type Decide, type DecideHeld } from './briefing';
import { sayOrNull } from '../../shared/human-text';
import { hubModeOf, hubModeOfRun } from '../../shared/run-hub-mode';
import type { HubModeId } from '../../shared/hub-types';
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

/** A card that does not wait for the owner (자동 승인 or an agent carries on), with one line on where it stands. */
export interface AutoRow extends Decide { line: string }

/** Who records an automatic approval — the server's AUTO_BY (controls/approvals.ts), kept as a literal so the UI bundle does not pull server code. */
export const AUTO_BY = 'msg-auto';

const SHARE_WHY: Record<OwnerShare, string> = {
  실거래: '실제 돈이 움직여서',
  키: '열쇠(키)를 직접 다뤄야 해서',
  로그인: '계정 로그인은 직접 하셔야 해서',
  삭제: '지우면 되돌리기 어려워서',
  배포: '실제 서버에 올라가서',
  머지: '자동 합치기가 멈추고 확인을 기다려서',
};
/** Why only the owner (the kind), then why it is still open — this card's own fact from the server (stillReasons). */
const whyStill = (share: OwnerShare, a: ApprovalItem): string => `${SHARE_WHY[share]} 직접 정하셔야 해요. ${a.still ? `${a.still}.` : '아직 아무도 이어받지 않았어요.'}`;

/**
 * 오너 결정 필요: open requests that are a login, real trading, a key, a delete, a deploy or a held merge. Everything else
 * an agent carries on with (`auto`, shown as a number); `locked` ones are decided in their own chat, `held` the owner put
 * aside on this screen.
 */
export function ownerDecisionsOf(ctl: ControlsState | null, held: DecideHeld): { items: OwnerDecide[]; held: ApprovalItem[]; locked: ApprovalItem[]; auto: AutoRow[]; agents: AutoRow[]; past: PastDecide[] } | null {
  if (!ctl) return null;
  const pending = [...ctl.approvals.pending].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // 보류 is kept on the server (approvals-held.json) so Telegram reads it too; this browser's own list only fills the gap
  // until the next refresh
  const heldAll: Readonly<Record<string, unknown>> = { ...held, ...(ctl.approvals.held ?? {}) };
  const items: OwnerDecide[] = [], heldOut: ApprovalItem[] = [], locked: ApprovalItem[] = [], auto: AutoRow[] = [], agents: AutoRow[] = [], past: PastDecide[] = [];
  // one rule with the Telegram mirror (shared/decide-rule.ts): what is listed here is what 6344 shows
  for (const a of pending) {
    const b = decideBucketOf(a, heldAll);
    if (b.bucket === 'locked') { locked.push(a); continue; }
    if (b.bucket === 'auto' || !b.share) {
      // 자동 처리 is only what MSG does by itself: a 자동 승인 card, or a merge msg-autopilot is shipping (its 보류 mark
      // waits on someone, so it is not). The rest of the bucket is another agent's, listed apart so neither reads as the other.
      const ap = a.autopilot && !/보류/.test(a.autopilot) ? a.autopilot.replace(/^msg-autopilot:\s*/, '') : null;
      if (a.autoOk) auto.push({ ...decideOf(a), line: `자동 승인 대기 · ${a.autoOk}` });
      else if (ap) auto.push({ ...decideOf(a), line: ap });
      else agents.push({ ...decideOf(a), line: '에이전트가 이어서 해요' });
      continue;
    }
    // 지난 일: the owner's sessions already moved past it (server approvals-settled.ts) — the card is kept, only not asked here
    if (b.bucket === 'past') { past.push({ ...decideOf(a), reason: a.settled!.reason }); continue; }
    if (b.bucket === 'held') { heldOut.push(a); continue; }
    items.push({ ...decideOf(a), share: b.share, branch: b.branch, weighty: decideOf(a).weighty || b.share !== '로그인', why: whyStill(b.share, a) });
  }
  // ALL-TABS 개요 P0-1: the weightiest kind first (실거래 before a merge), newest first within a kind — the pinned card is
  // the one the headline points at
  items.sort((x, y) => OWNER_SHARES.indexOf(x.share) - OWNER_SHARES.indexOf(y.share));
  // 자동 승인으로 끝낸 일 (last 24h) are listed once, under 자동 처리(24시간) N건 (shared/health-view.ts autoDoneOf) — not in 지난 일
  return { items, held: heldOut, locked, auto, agents, past };
}

export interface TgSyncLine {
  /** 텔레와 같음 same/total — total is the 정하실 일 list above (the same set, never a second count). */
  same: number; total: number;
  /** Why the rest differ, one line per reason with how many (no card is listed again under the list). */
  reasons: { why: string; n: number }[];
  /** Cards sent before the mirror (message number unknown) that left 정하실 일: their Telegram card cannot show the result. */
  oldUnknown: number;
  state: 'ok' | 'off' | 'failed';
}

/** The sync line under 정하실 일 (pure). Null = the mirror is not running (nothing to say). */
export function tgSyncOf(ctl: ControlsState | null, items: readonly OwnerDecide[]): TgSyncLine | null {
  const v = ctl?.glance?.tgSync;
  if (!v) return null;
  const total = items.length;
  if (v.failed) return { same: 0, total, reasons: [{ why: '이번에는 텔레와 비교하지 못했어요. 잠시 뒤 다시 확인해요', n: total }], oldUnknown: v.oldUnknown, state: 'failed' };
  if (!v.on) return { same: 0, total, reasons: total ? [{ why: '텔레그램 보내기가 꺼져 있어요', n: total }] : [], oldUnknown: 0, state: 'off' };
  const sameIds = new Set(v.sameIds ?? []);
  const why = new Map(v.issues.map((i) => [i.id, i.why]));
  const reasons = new Map<string, number>();
  let same = 0;
  for (const d of items) {
    if (sameIds.has(d.item.id)) { same++; continue; }
    const w = why.get(d.item.id) ?? '방금 바뀐 일이라 텔레는 다음 확인 때 맞춰요';
    reasons.set(w, (reasons.get(w) ?? 0) + 1);
  }
  // a card that left 정하실 일 but whose Telegram message does not say so yet
  const ids = new Set(items.map((d) => d.item.id));
  for (const i of v.issues) if (!ids.has(i.id) && !sameIds.has(i.id)) reasons.set(i.why, (reasons.get(i.why) ?? 0) + 1);
  return { same, total, reasons: [...reasons].map(([w, n]) => ({ why: w, n })), oldUnknown: v.oldUnknown, state: 'ok' };
}

export interface ResultRow { key: string; runId: string; text: string; sub: string | null; at: string; canNext: boolean; partial: boolean }
/**
 * `bot`: the hub bot of the group's label (its glyph). `exact`: that same bot only when every row says it by its own `mode`
 * id — a row placed here by its job name ("msg-quant-…") makes it null, and a null `exact` shows no level (XP 레벨).
 */
export interface ResultGroup { who: string; mode: string | null; bot: HubModeId | null; exact: HubModeId | null; rows: ResultRow[] }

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
    const own = hubModeOf(r.mode);
    const g = groups.get(who) ?? { who, mode, bot: hubModeOf(mode), exact: own, rows: [] };
    if (g.exact !== own || g.exact !== g.bot) g.exact = null;
    groups.set(who, g);
    g.rows.push({ key: r.id, runId: r.id, text, sub: sayOrNull(r.humanSummary), at: new Date(endOf(r)).toISOString(), canNext: canNextOf(r), partial: r.statusKind === 'partial' });
  }
  return [...groups.values()];
}

/**
 * 진행 줄 칩 (X 팁 2026-11-17, https://x.com/MartAIclaw/status/2121603202525331835 "parallel agent work becomes a workflow
 * when the blocks, changes and approvals show"): one word per row from the run's own facts — never guessed, null when none.
 */
export type FlowChip = '승인 기다림' | '막힘' | '방금 바뀜';
/** 방금 바뀜: run.log / PROGRESS.md moved this recently. */
export const JUST_MOVED_MS = 5 * 60_000;

/** msg-autopilot files a job's owner question under `msg-autopilot:owner:jobs:<job folder>`. */
const AUTOPILOT_JOB_KEY = /^msg-autopilot:owner:jobs:(.+)$/;
/**
 * The job folder a card waits on: `msg-approve` run inside a job files the folder's name as `from`; msg-autopilot's owner
 * question names it in its key. Null = the card names no job (msg-autopilot's own card without one).
 */
export function cardJobOf(a: Pick<ApprovalItem, 'from' | 'key'>): string | null {
  const auto = a.key ? AUTOPILOT_JOB_KEY.exec(a.key)?.[1] : undefined;
  if (auto) return auto;
  return a.from && a.from !== 'msg-autopilot' ? a.from : null;
}

/**
 * 내 답 기다리는 중 (X 팁 2026-11-19, https://x.com/hsianghui/status/2122738986988773761 AG-UI "human-in-the-loop pause"):
 * the open card a job stopped for — named by the card itself (`cardJobOf`, exact), the longest-waiting one when several.
 */
export interface FlowWait { cardId: string; since: string }

/** 「내 답 기다리는 중 · 12분째」: how long the card has waited, in the coarsest whole unit (분 · 시간 · 일). */
export function waitWordOf(w: FlowWait, now: number): string {
  const min = Math.max(0, Math.floor((now - Date.parse(w.since)) / 60_000));
  if (!Number.isFinite(min)) return '내 답 기다리는 중';
  const n = min < 60 ? `${min}분째` : min < 1440 ? `${Math.floor(min / 60)}시간째` : `${Math.floor(min / 1440)}일째`;
  return `내 답 기다리는 중 · ${n}`;
}

/** `mode`: the hub bot the run belongs to (shared/run-hub-mode.ts) — its ring spins while this row moves; null = no bot. */
/** `look`: the bot of the `who` label (its glyph), so a picture never names another bot than the words do. */
export interface FlowRow { key: string; runId: string; who: string; mode: HubModeId | null; look: HubModeId | null; text: string; movedAt: string | null; stalled: boolean; act: 'rerun' | 'stop' | null; pids: number[]; /** a worker is alive right now (not just a log that moved lately): only this spins a bot ring */ live: boolean; chip?: FlowChip | null; /** set with chip 승인 기다림 */ wait?: FlowWait | null }

/** The area a run reads under: its tab, else the bot that ran it, else just 작업 (never 기타). */
const whoOf = (r: RunItem): string => modeLabel(runMode(r)) || srcOf(r) || '작업';

const movedOf = (r: RunItem): number => { const t = Date.parse(r.movedAt ?? r.updatedAt ?? ''); return Number.isFinite(t) ? t : 0; };

/**
 * 진행 중 / 멈춤. Moving: a live worker, or no final STATUS with the log still moving. 멈춤: no change for STALL_MS —
 * a live PID whose log stopped (stop it first), or a job of the last day that died without a report (run it again).
 * `asks`: the open 정하실 일 cards (and 보류) — a row whose job one of them names reads 「승인 기다림」.
 */
export function flowOf(runs: RunItem[] | null, now: number, asks: readonly (Pick<ApprovalItem, 'from' | 'key'> & Partial<Pick<ApprovalItem, 'id' | 'createdAt'>>)[] = []): { moving: FlowRow[]; stalled: FlowRow[] } {
  const moving: FlowRow[] = [], stalled: FlowRow[] = [];
  const rs = runs ?? [];
  // the run ids the owner's cards name: a card from job folder `x` is run `jobs:x`, exactly — and the card it waits on
  const waiting = new Map<string, FlowWait | null>();
  for (const a of asks) {
    const j = cardJobOf(a);
    if (!j) continue;
    const prev = waiting.get(`jobs:${j}`);
    const w = a.id && a.createdAt && Number.isFinite(Date.parse(a.createdAt)) ? { cardId: a.id, since: a.createdAt } : null;
    if (!waiting.has(`jobs:${j}`) || (w && (!prev || w.since < prev.since))) waiting.set(`jobs:${j}`, w ?? prev ?? null);
  }
  for (const r of rs) {
    const moved = movedOf(r);
    const quiet = now - moved > STALL_MS;
    // the first that holds: it went quiet after its log hit the usage limit; an owner card names this job (the folder name,
    // exactly); its log just moved
    const chipOf = (st: boolean): FlowChip | null =>
      st && r.limitHit ? '막힘'
        : waiting.has(r.id) ? '승인 기다림'
          : moved && now - moved >= 0 && now - moved < JUST_MOVED_MS ? '방금 바뀜'
            : null;
    const row = (st: boolean, act: FlowRow['act']): FlowRow => ({
      key: r.id, runId: r.id, who: whoOf(r), mode: hubModeOfRun(r), look: hubModeOf(runMode(r)), text: runText(r), movedAt: moved ? new Date(moved).toISOString() : null, stalled: st, act: r.locked ? null : act,
      pids: r.pids.filter((p) => p.alive && p.stoppable !== false).map((p) => p.pid), live: isLive(r), chip: chipOf(st),
      wait: chipOf(st) === '승인 기다림' ? waiting.get(r.id) ?? null : null,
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
    return f.n >= o.decide ? `정하실 일 ${o.decide}건, ${o.decide > 1 ? '모두 ' : ''}${f.share} 요청이에요` : `정하실 일 ${o.decide}건, ${f.share} ${f.n}건부터 보세요`;
  }
  if (o.stalled) return `정하실 일은 없고, 멈춘 작업 ${o.stalled}건만 다시 시키면 돼요`;
  if (o.moving) return `정하실 일은 없어요. 에이전트가 ${o.moving}건을 하고 있어요`;
  return o.results ? `정하실 일은 없어요. 오늘 ${o.results}건이 끝났어요` : '정하실 일도, 멈춘 작업도 없어요';
}

/** 루프 건강, in numbers that are the lengths of the server's lists. */
export function loopHealthOf(loop: GlanceLoop | null | undefined): { merged: number; blocked: number; held: number; released: number } | null {
  return loop ? { merged: loop.merged.length, blocked: loop.blocked.length, held: loop.held.length, released: loop.released.length } : null;
}
