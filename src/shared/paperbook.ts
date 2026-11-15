/**
 * 모의장부 v2 (타점 카드 전용) — the shapes the server's card re-check + paper book (hub/cardEval.ts, hub/paperbook.ts) and
 * the Trading room's 성과 카드 share. PAPER ONLY: there is no order path anywhere in this book, only arithmetic on public
 * candles. The old books (연구소 페이퍼, 실시간 제안) are separate and untouched.
 */
import type { FrozenDir, FrozenTrigger } from './entry-plan';

/** Taker fee and slippage, each on BOTH the entry and the exit (the 타점 card's ENTRY_COST charges no exit slippage). */
export const COST_V2 = { fee: 0.0005, slip: 0.0003 } as const;
export const MIN_NET_R_V2 = 2;
/** Book rules (owner 2026-11-15 04:06): 1% risk a trade, the KST day stops at −3% or after 3 losses in a row. */
export const BOOK_RULES = { startEquity: 10_000, riskPct: 0.01, dayLossPct: 0.03, lossStreak: 3 } as const;

/** Net R to `target` from an actual fill: gross minus fee + slippage on both legs, over the fill-to-stop distance. */
export function netRv2(dir: FrozenDir, fill: number, sl: number, target: number, cost: { fee: number; slip: number } = COST_V2): number | null {
  const risk = dir === 'LONG' ? fill - sl : sl - fill;
  if (!(risk > 0) || !Number.isFinite(target)) return null;
  const gross = (dir === 'LONG' ? target - fill : fill - target) / risk;
  return gross - ((fill + target) * (cost.fee + cost.slip)) / risk;
}

/**
 * What became of one card under the corrected rules:
 * waiting — not filled yet · no_fill — window ended without a fill · invalidated — a 4H close past the stop before a fill ·
 * dropped — filled, but the net R from the real fill is under 2 (not traded) · open — in the trade ·
 * stop / target / timeout — closed (timeout = still open after the hold limit, closed at that bar's close).
 */
export type CardOutcome = 'waiting' | 'no_fill' | 'invalidated' | 'dropped' | 'open' | 'stop' | 'target' | 'timeout';
export const CLOSED_OUTCOMES: readonly CardOutcome[] = ['stop', 'target', 'timeout'];

/** The frozen card the book reads (a copy of entry-frozen.json's fields; that file is never written by the book). */
export interface CardInput {
  id: string; key: string; sym: string; dir: FrozenDir; triggerType: FrozenTrigger;
  createdAt: number; signalBarClose: number; expiresAt: number; entry: number; sl: number; t1: number;
}

export interface CardEval {
  id: string; outcome: CardOutcome; /** No later candle can change it. */ final: boolean;
  fillAt: number | null; fillPx: number | null; /** Net R to the 1차 target from the fill (COST_V2), the gate the book applies. */ netR: number | null;
  exitAt: number | null; exitPx: number | null;
  /** Realized, in R of the fill-to-stop distance: price move, fee + slippage both legs, funding paid/received. Null until closed. */
  realizedR: number | null; costR: number | null; fundingR: number | null;
  /** Last 5m candle open this was computed through. */ through: number;
  /** Filled on a candle that opened before the card existed (only under the old rules, scorecard.ts). */ beforeCard?: true;
}

/** Shown on a 타점 card: the re-check, read only (never written back into entry-frozen.json). */
export interface FrozenAudit { outcome: CardOutcome; fillPx: number | null; netR: number | null; pass: boolean | null; /** One of the 23 limit fills from before the card existed (2026-11-15 audit). */ backfill: boolean }

export type HaltReason = 'day_loss' | 'loss_streak';
export interface BookTrade {
  id: string; sym: string; dir: FrozenDir; fillAt: number; fillPx: number; sl: number; t1: number; netR: number;
  /** Paper money put at risk (1% of the book when it entered). */ riskUsd: number;
  status: 'open' | 'closed' | 'skipped'; skipReason?: HaltReason;
  exitAt: number | null; exitPx: number | null; outcome: CardOutcome; realizedR: number | null; pnlUsd: number | null;
}
export interface BookHalt { day: string; at: number; reason: HaltReason }
export interface BookScore {
  closed: number; wins: number; losses: number; winRate: number | null; avgR: number | null;
  pnlUsd: number; pnlPct: number; maxDdUsd: number; maxDdPct: number; open: number; skipped: number; halts: number;
}
export interface BookView {
  startEquity: number; equity: number; score: BookScore; halts: BookHalt[];
  /** Newest first. */ trades: BookTrade[];
  today: { day: string; pnlUsd: number; streak: number; halted: HaltReason | null };
  /** Cards behind this book: how many there are and how far the re-check got (`waiting` = checked, no fill yet; total − evaluated = not checked yet). */
  cards: { total: number; evaluated: number; waiting: number; dropped: number; noFill: number; invalidated: number; /** Filled while the book already held the same coin and direction (the 타점 store can freeze one zone twice): not traded. */ dup: number };
}

/**
 * 보정 전후 성적표 rows (hub/scorecard.ts): before = old rules · noFlag = without the 23 소급 의심 · closeFix = + close-type at
 * the trigger close · v2 = the book's rules. 종가형 진입 비교 (2026-11-15 v3), same cards: v2 is (a) 확정 종가 진입 ·
 * retest = (b) a limit at the zone on the next 4H bar · zoneOnly = (c) close-type cards off (limit cards only).
 */
export type ScoreRowKey = 'before' | 'noFlag' | 'closeFix' | 'v2' | 'retest' | 'zoneOnly';
export interface ScoreRow {
  key: ScoreRowKey; /** Closed trades (one card = one trade). */ n: number; wins: number; winRate: number | null;
  /** Mean price move in R, before costs and funding. */ avgR: number | null;
  /** Expected value a trade: mean realized R after fee + slippage (both legs) and funding. */ evR: number | null;
  /** Mean fee + slippage and mean funding, in R (realized = move − cost + funding). */ costR: number | null; fundingR: number | null;
  /** Filled but under the net R gate. */ dropped: number; /** The same fill a second time (one zone frozen twice). */ dup: number;
  /** Still in the trade at the data's end (not counted). */ open: number; /** Of `n`, filled on a candle from before the card. */ beforeCard: number;
  /** Cards of the set this row still waits for (② before every close card has its re-entry result): the row is empty till 0. */ pending?: number;
}
export interface Scorecard { /** Cards behind the book. */ total: number; /** Cards every rule set has finished: every row is over these. */ scored: number; /** Of `scored`, marked 소급 의심. */ flagged: number; rows: ScoreRow[] }

/** `GET /api/hub/entry/paper`. `live` = cards created after the book started; `replay` = older cards run back (never mixed). */
export interface PaperbookResponse {
  paper_only: true; startedAt: number; updatedAt: number | null; rules: typeof BOOK_RULES; cost: typeof COST_V2;
  live: BookView; replay: BookView; lastError: string | null;
  /** 보정 전후 성적표 over live + replay cards (absent from a server before 2026-11-15 follow-up). */ scorecard?: Scorecard;
}
