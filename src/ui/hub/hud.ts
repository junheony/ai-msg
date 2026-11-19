/**
 * 개요 HUD (designer 03, 2026-11-16; owner 00:21 "텍스트가 너무 많아, agentic 느낌이나 … 게이미피케이션이 하나도 없잖아"):
 * the pure parts — the nine bot rings, the quest set, XP and levels, the live feed. Every figure is the length or the sum
 * of a list built in glance.ts, so a ring, a tile or a bar never says more than the rows behind it.
 */
import { HUB_MODE_IDS, type HubMode, type HubModeId } from '../../shared/hub-types';
import type { OwnerShare } from '../../shared/owner-share';
import { buttonsOf } from '../../shared/decide-rule';
import type { FlowRow, FlowWait, OwnerDecide, ResultGroup, ResultRow } from './glance';
import type { HubIconName } from './modes';

/* ───────── 봇 레일 ───────── */

/** down > wait (a decision of this bot waits) > work (a run of this bot moves) > warn > ok > hold (paused / idle). */
export type RingState = 'down' | 'wait' | 'work' | 'warn' | 'ok' | 'hold';

export const BOT_LOOK: Readonly<Record<HubModeId, { label: string; icon: HubIconName; open: string }>> = {
  msg: { label: '터미널', icon: 'terminal', open: 'msg' },
  nexus: { label: 'NEXUS', icon: 'nodes', open: 'nexus' },
  trading: { label: '트레이딩', icon: 'candles', open: 'trading' },
  video: { label: '영상', icon: 'clapper', open: 'video' },
  game: { label: '게임', icon: 'gamepad', open: 'game' },
  ops: { label: 'OPS', icon: 'wrench', open: 'ops' },
  updown: { label: 'UPDOWN', icon: 'updown', open: 'updown' },
  quant: { label: 'QUANT', icon: 'bars', open: 'quant' },
  yapping: { label: 'X·텔레', icon: 'growth', open: 'x' },
};

export interface BotView { id: HubModeId; state: RingState; work: number; wait: number }

export function ringStateOf(m: Pick<HubMode, 'state' | 'paused'> | undefined, work: number, wait: number): RingState {
  if (m?.state === 'down') return 'down';
  if (wait > 0) return 'wait';
  if (work > 0) return 'work';
  if (m?.state === 'warn') return 'warn';
  if (m?.state === 'ok' && !m.paused) return 'ok';
  return 'hold';
}

/**
 * One avatar per hub bot (HUB_MODE_IDS order). `work` counts this bot's moving runs (FlowRow.mode — an unmapped run such
 * as 그록봇's spins nothing), `wait` its open owner decisions (ApprovalItem.mode).
 */
export function botsOf(modes: readonly HubMode[], moving: readonly (Pick<FlowRow, 'mode'> & { live?: boolean })[], items: readonly Pick<OwnerDecide, 'item'>[]): BotView[] {
  return HUB_MODE_IDS.map((id) => {
    // a ring spins for a worker alive now; "last moved N min ago" with no live worker is not running (owner 2026-11-16, OPS)
    const work = moving.filter((r) => r.mode === id && r.live !== false).length;
    const wait = items.filter((d) => d.item.mode === id || (id === 'yapping' && (d.item.mode === 'x' || d.item.mode === 'telegram'))).length;
    return { id, state: ringStateOf(modes.find((m) => m.id === id), work, wait), work, wait };
  });
}

/* ───────── 지금 일하는 봇 (메뉴 중복 제거, 2026-11-16) ───────── */

/** The rail is no menu any more (tabs live in the sidebar / tab bar): only the bots at work or needing a look, at most four. */
export const LIVE_SHOWN = 4;
/** A bot counts as working when it is down, waits on the owner, has a moving run, or warns; ok / held bots rest. */
const LIVE_ORDER: Readonly<Record<RingState, number>> = { down: 0, wait: 1, work: 2, warn: 3, ok: 9, hold: 9 };
export const isLive = (s: RingState): boolean => LIVE_ORDER[s] < 9;

/** `ask`: its run stopped for the owner's answer on this card (glance.ts flowOf → wait) — the cell says so and opens it. */
export interface LiveBot extends BotView { line: string; runId: string | null; ask?: FlowWait | null }

/**
 * The working bots, worst first (장애 → 정하실 일 → 작업 중 → 주의, hub order inside each), and how many rest. `line` is what
 * it is doing, from real rows only: the newest moving run's text, 결정 기다림, the first alert — never made up.
 */
export function liveBotsOf(bots: readonly BotView[], modes: readonly Pick<HubMode, 'id' | 'alerts'>[], moving: readonly (Pick<FlowRow, 'mode' | 'text' | 'movedAt' | 'runId'> & Pick<Partial<FlowRow>, 'wait'>)[], say: (t: string, id: HubModeId) => string | null = (t) => t): { live: LiveBot[]; idle: number } {
  const live = bots.filter((b) => isLive(b.state)).map((b): LiveBot => {
    // a run stopped for the owner's answer goes first: that pause is what the cell must show (AG-UI human-in-the-loop)
    const run = moving.filter((r) => r.mode === b.id).sort((x, y) => Number(!!y.wait) - Number(!!x.wait) || (y.movedAt ?? '').localeCompare(x.movedAt ?? ''))[0];
    const alert = modes.find((m) => m.id === b.id)?.alerts?.[0]?.text;
    // a waiting bot says so in two words: the 정하실 일 count is the headline's, not repeated here
    const line = run && b.state !== 'down' ? run.text
      : b.state === 'wait' ? '결정 기다림'
        : (alert && say(alert, b.id)) || (b.state === 'down' ? '멈춰 있어요' : '살펴볼 게 있어요');
    return { ...b, line, runId: run?.runId ?? null, ask: run && b.state !== 'down' ? run.wait ?? null : null };
  });
  live.sort((a, b) => LIVE_ORDER[a.state] - LIVE_ORDER[b.state] || HUB_MODE_IDS.indexOf(a.id) - HUB_MODE_IDS.indexOf(b.id));
  return { live, idle: bots.length - live.length };
}

/* ───────── 퀘스트 ───────── */

/** 나머지: the decisions after the pinned one, one tile per kind, weightiest kind first (the list is already sorted). */
export function questRestOf(items: readonly OwnerDecide[]): { share: OwnerShare; n: number }[] {
  const out: { share: OwnerShare; n: number }[] = [];
  for (const d of items.slice(1)) {
    const t = out.find((x) => x.share === d.share);
    if (t) t.n++; else out.push({ share: d.share, n: 1 });
  }
  return out;
}

/** DATA-NEEDS §3: how bad a wrong press is and whether it can be undone, per kind. */
export const UNDO: Readonly<Record<OwnerShare, { risk: 'high' | 'mid' | 'low'; undo: string }>> = {
  실거래: { risk: 'high', undo: '되돌리기 없음' },
  키: { risk: 'high', undo: '되돌리기 없음' },
  삭제: { risk: 'high', undo: '되돌리기 없음' },
  배포: { risk: 'mid', undo: '이전 버전으로 되돌림' },
  머지: { risk: 'mid', undo: '되돌림 커밋' },
  로그인: { risk: 'low', undo: '되돌릴 것 없음' },
};
export const RISK_WORD = { high: '높음', mid: '보통', low: '낮음' } as const;

/** The pinned card's main button: `open` (buttonsOf, the Telegram rule) is 열어서 정하기 with the approve locked away. */
export const primaryOf = (d: Pick<OwnerDecide, 'item' | 'share'>): 'open' | 'decide' => buttonsOf(d.item, d.share);

/** 「삭제는 터미널에서만」: the topic particle after the kind. */
export const topicOf = (w: string): string => {
  const c = w.charCodeAt(w.length - 1) - 0xac00;
  return c >= 0 && c <= 11171 && c % 28 !== 0 ? `${w}은` : `${w}는`;
};

/* ───────── XP · 레벨 ───────── */

/** XP is for finished work only: one run closed DONE = 10 XP. A partial (or failed) run is 0, a run counts once. */
export const XP_PER_DONE = 10;
export const xpOf = (rows: readonly Pick<ResultRow, 'runId' | 'partial'>[]): number => new Set(rows.filter((r) => !r.partial).map((r) => r.runId)).size * XP_PER_DONE;
/** Level n → n+1 takes 50·n XP (50 = Lv 2, 150 = Lv 3, 500 = Lv 5): a square-root curve, so 1,000 finished runs is Lv 20, not 100. */
export const levelOf = (xp: number): number => Math.floor((Math.sqrt(1 + (8 * Math.max(0, xp)) / 50) - 1) / 2) + 1;
/** XP still missing for the next level. */
export const xpToNext = (xp: number): number => { const l = levelOf(xp); return 25 * l * (l + 1) - xp; };

export interface XpRow { key: string; who: string; bot: HubModeId | null; n: number; xp: number; level: number | null; toNext: number | null; done: number | null }

/**
 * 24시간 XP: one bar per result group (its finished rows × 10). The level comes from the server's running total
 * (`modes[].doneTotal`) and only for a hub bot that has one — nothing is guessed from the 24-hour window.
 */
export function xpRowsOf(groups: readonly ResultGroup[], doneTotal: (id: HubModeId) => number | undefined): XpRow[] {
  return groups.map((g) => {
    // exact id only (P1-3): a level next to a name it does not belong to is worse than none
    const total = g.exact ? doneTotal(g.exact) : undefined;
    const lifetime = total === undefined ? null : total * XP_PER_DONE;
    return { key: g.who, who: g.who, bot: g.bot, n: g.rows.length, xp: xpOf(g.rows), level: lifetime === null ? null : levelOf(lifetime), toNext: lifetime === null ? null : xpToNext(lifetime), done: total ?? null };
  }).sort((a, b) => b.xp - a.xp || b.n - a.n);
}

/* ───────── 라이브 피드 ───────── */

export interface TickRow { key: string; who: string; bot: HubModeId | null; what: string; at: string; verb: '끝냄' | '하는 중' | '멈춤' }
export const TICK_ROWS = 4;

/** The newest things the bots did: finished, moving and stalled runs, one line each, newest first. */
export function tickerOf(groups: readonly ResultGroup[], flow: { moving: readonly FlowRow[]; stalled: readonly FlowRow[] }, max = TICK_ROWS): TickRow[] {
  const rows: TickRow[] = [];
  for (const g of groups) for (const r of g.rows) rows.push({ key: `d:${r.runId}`, who: g.who, bot: g.bot, what: r.text, at: r.at, verb: '끝냄' });
  for (const r of flow.moving) if (r.movedAt) rows.push({ key: `m:${r.runId}`, who: r.who, bot: r.look, what: r.text, at: r.movedAt, verb: '하는 중' });
  for (const r of flow.stalled) if (r.movedAt) rows.push({ key: `s:${r.runId}`, who: r.who, bot: r.look, what: r.text, at: r.movedAt, verb: '멈춤' });
  return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, max);
}
