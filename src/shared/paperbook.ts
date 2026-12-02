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
/**
 * 동시 보유 한도 (2026-11-30 제안, 트레이딩룸 진단). The day stop only blocks entries AFTER losses are booked: on 11/18 and
 * 11/21 the live book opened 35 and 33 trades within minutes after 00:00 KST (a third of the book at risk at once) before
 * any exit, so −3% a day never bounded the loss (live −43%, max DD −46%). With `from` set, an entry filled at/after it is
 * skipped ('max_open') while `maxOpen` book trades are open. `from: null` = off: the book is exactly as before, and trades
 * before `from` are never re-cut. Turning it on (setting `from`) is an owner decision; it does not give the cards an edge.
 */
export const BOOK_CAP: { readonly maxOpen: number; readonly from: number | null } = { maxOpen: 5, from: Date.parse("2026-12-02T02:25:00+09:00") };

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
  /** The finder's warn at the freeze said '추세 역행' (the card points against the 4H EMA50 trend). Absent on cards stored before 2026-11-15 v4 whose freeze record is gone. */
  against?: boolean;
}

export interface CardEval {
  id: string; outcome: CardOutcome; /** No later candle can change it. */ final: boolean;
  fillAt: number | null; fillPx: number | null; /** Net R to the 1차 target from the fill (COST_V2), the gate the book applies. */ netR: number | null;
  exitAt: number | null; exitPx: number | null;
  /** Realized, in R of the fill-to-stop distance: price move, fee + slippage both legs, funding paid/received. Null until closed. */
  realizedR: number | null; costR: number | null; fundingR: number | null;
  /** Last 5m candle open this was computed through. */ through: number;
  /** Filled on a candle that opened before the card existed (only under the old rules, scorecard.ts). */ beforeCard?: true;
  /** Still open: the last candle's close and when it closed (the scorecard's 미확정 포함 count; the book never reads it). */ markPx?: number; markAt?: number;
}

/** Shown on a 타점 card: the re-check, read only (never written back into entry-frozen.json). */
export interface FrozenAudit { outcome: CardOutcome; fillPx: number | null; netR: number | null; pass: boolean | null; /** One of the 23 limit fills from before the card existed (2026-11-15 audit). */ backfill: boolean }

/** `manual` = the owner's 신규 진입 중단 file (halt.json in the book's folder) was on when the fill came in or was learned. */
export type HaltReason = 'day_loss' | 'loss_streak' | 'manual' | 'max_open';
/** One stretch the owner's halt file was on, as the book saw it at its ticks (`to` null = still on). */
export interface HaltWindow { from: number; to: number | null }
/** The owner's 신규 진입 중단 switch as the book read it on its last tick. Set by a file only: the hub never writes it. */
export interface ManualHalt { on: boolean; /** When the book first saw it on (this stretch). */ since: number | null; /** The file's own `note`, or why it counts as on. */ note: string | null }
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
 * nextOpen (측정 줄, 2026-11-16) = (a) bought at the open of the first 5m candle after the confirming close instead.
 * btcDownShort (기록 전용, 2026-11-18, BTC_DOWN_SHORT_REG) = v2 with a SHORT taken only while BTC is in a 4h downtrend; always
 * the LAST row, so every row before it is as it was.
 */
export type ScoreRowKey = 'before' | 'noFlag' | 'closeFix' | 'v2' | 'nextOpen' | 'retest' | 'zoneOnly' | 'withTrend' | 'btcDownShort';
export interface ScoreRow {
  key: ScoreRowKey; /** Closed trades (one card = one trade). */ n: number; wins: number; winRate: number | null;
  /** Mean price move in R, before costs and funding. */ avgR: number | null;
  /** Expected value a trade: mean realized R after fee + slippage (both legs) and funding. */ evR: number | null;
  /** Mean fee + slippage and mean funding, in R (realized = move − cost + funding). */ costR: number | null; fundingR: number | null;
  /** Filled but under the net R gate. */ dropped: number; /** The same fill a second time (one zone frozen twice). */ dup: number;
  /** Still in the trade at the data's end (not counted). */ open: number; /** Of `n`, filled on a candle from before the card. */ beforeCard: number;
  /** Cards of the set this row still waits for (② before every close card has its re-entry result): the row is empty till 0. */ pending?: number;
  /** withTrend: cards of the set whose trend flag is unknown (stored before the flag existed) — left out of the row. btcDownShort: filled SHORT cards whose BTC 4h trend is unknown at the fill (too few / missing bars) — left out. */ unknown?: number;
}
/** 미확정 포함 (검열 편향, 2026-11-16): closed trades plus the ones still open at their last price. */
export interface OpenCount {
  /** closed + open (the trades in `evR`). */ n: number; closed: number; open: number; /** Open, no price yet (not in `evR`). */ unmarked: number;
  evR: number | null; /** Cards the rule set has not run yet: the count waits (empty) till 0. */ pending?: number;
}
/** The KST day the scorecard also shows without (2026-11-14 carried the sample: 11-14 빼면 v2 −0.31R → +0.07R). */
export const EXCLUDED_DAY = '2026-11-14';
/** One close-type rule counted three ways (scorecard.ts compareRow): as its row, with the open trades, without EXCLUDED_DAY's fills. */
export interface CompareRow { key: 'v2' | 'nextOpen'; day: string; final: ScoreRow; withOpen: OpenCount; noDay: ScoreRow }
/**
 * 선별 후보 '추세 역행 뺌' — registered 2026-11-15 (paperbook-edge-up job) BEFORE its forward sample exists. It was named
 * after looking at all 231 trades (+1.27R over 87), so its "out of sample" +0.80R (52 trades, blocks 2–4, against −0.31R) is
 * not independent; the 6 days were all a BTC downtrend, so "with the trend" was nearly "short", and no corrected bound cleared 0.
 * The book does NOT trade by it; this check only counts the cards made after `since`.
 * `ready` (교차 리뷰 2026-11-16, Fable·astra both: 30 trades are not 30 independent looks): ≥ 30 closed with-trend trades,
 * ≥ 10 of them LONG, from ≥ 20 different 4H blocks and ≥ 5 KST days. A with-trend LONG is not an up-trend sample (an alt can
 * rise against a falling BTC), so the offline judge also reports BTC's 4H trend per trade and says "downtrend only" when it
 * never left down. Judge ONCE when `ready` (no daily re-testing): adopt only if the 4H-block bootstrap 5% lower bound of
 * (withTrend EV − v2 EV) and of withTrend EV, both from the same resampled blocks, are > 0.
 * 학습 라벨 누수 막기 (2026-11-16, 트레이딩룸 결정 — hub/purgedSplit.ts): the test is whole 4H blocks (UTC-aligned, by card
 * time) from the first one that starts at/after `since` (`testFrom` = 2026-11-15 16:00 UTC = 11-16 01:00 KST); the block
 * that straddles `since` is never split — its later cards are `gap`, its earlier ones embargoed. What may be learned from
 * (the rule's own naming, any re-selection the judge does) is only the trades before `since` whose result was known when
 * the test started (closed at/before `testFrom`); a 4H block with any trade still open then is purged whole, and the
 * `embargoMs` before `testFrom` is not learned from. The judge also reports the test with the trades still open at their
 * last price (`withOpen`) next to the finished ones — a rule that only looks good on what has finished is not adopted.
 */
export const WITH_TREND_REG = { since: Date.UTC(2026, 10, 15, 15, 0), minTrades: 30, minLongs: 10, minBlocks: 20, minDays: 5, embargoMs: 4 * 3_600_000 } as const;
export interface WithTrendCheck {
  since: number; /** The test's first 4H block (purgedSplit). */ testFrom?: number; /** Cards between `since` and `testFrom`: neither learned from nor judged. */ gap?: number;
  v2: ScoreRow; withTrend: ScoreRow; longs: number; /** Different 4H blocks (by card time) of the with-trend trades. */ blocks: number; /** Different KST days of them. */ days: number; ready: boolean;
  /** The test with the trades still open at their last price (검열 편향). */ withOpen?: { v2: OpenCount; withTrend: OpenCount };
  /** What the rule was named on, label-safe: before `since`, results known at `testFrom`; `purged` / `embargoed` trades left out. */ learn?: ScoreRow & { purged: number; embargoed: number };
  /** The split rule's version (scorecard.ts FORWARD_RULE). */ rule?: string;
  /** The same two rows as counted before 2026-11-16 (from `since` itself, the straddling block's later cards in): shown next to the new cut. */ asBefore?: { v2: ScoreRow; withTrend: ScoreRow };
}
/**
 * 기록 전용 변형 '숏은 BTC 4h 하락 중일 때만' (btcDownShort) — registered 2026-11-18 by the owner's approval (13:39 KST),
 * counted from `since` = 2026-11-18 05:00 UTC (14:00 KST). SHADOW ONLY: the book, its mirror (live.json) and every screen
 * default trade and show v2 as before; this only counts. Same cards and rules as v2, except a SHORT card is taken only when
 * BTC was in a 4h downtrend at the moment v2 decides it — the fill, where v2's net R ≥ 2 gate runs (hub/btcTrend.ts
 * btcDown4h has the definition); LONG cards are unchanged. A short whose trend is unknown is left out and counted.
 * The −1% 24h threshold was chosen on the same days that motivated it (in-sample, ~/jobs/v2-forward-cause-20261118), so
 * judge only after BTC's 4h regime (down ↔ not down) has changed at least `minRegimeChanges` times since `since`.
 */
export const BTC_DOWN_SHORT_REG = { since: Date.UTC(2026, 10, 18, 5, 0), registeredKst: '2026-11-18 13:39', minRegimeChanges: 2 } as const;
export interface BtcDownShortCheck {
  /** Where the check starts: the reader's since_ms when it has one (it wins over BTC_DOWN_SHORT_REG.since), else the constant. */ since: number;
  /** The same two rows over the finished cards made at/after `since` only. */ v2: ScoreRow; btcDownShort: ScoreRow;
  /** Of those cards, filled SHORTs: taken (BTC down at the fill), left out (not down), unknown. */ shorts: { taken: number; skipped: number; unknown: number };
  /** BTC's down ↔ not-down flips over the closed 4h bars since `since` (null = no BTC bars). */ regimeChanges: number | null;
  /** The last closed 4h bar read and whether it was down (null = unknown). */ lastBarClose: number | null; downNow: boolean | null;
  /** `regimeChanges` ≥ minRegimeChanges: the row may be judged (once). */ ready: boolean;
  /** The BTC 4h reader's since_ms (btc-4h-since.json: the first 4h close after it was first on; null = no reader): only bars closed at/after it are judged. */ sinceMs?: number | null;
}

/**
 * 목표가 도달 시간 (측정 줄, 2026-11-16 — hub/hitTime.ts): from a trade's fill minute on public 1m candles, the minutes to the
 * first touch of 1R, 2R, the final target (t1) and the stop. Watched up to the book's own exit (or now); in one 1m candle that
 * touches both a target and the stop the stop is first, and the path ends at the first of t1 / stop. Not read by any rule.
 */
export type HitLevel = 'r1' | 'r2' | 't1' | 'sl';
export const HIT_LEVELS: readonly HitLevel[] = ['r1', 'r2', 't1', 'sl'];
/** 'N시간 안에 도달률' windows (hours). */
export const HIT_WITHIN_H: readonly number[] = [1, 4, 12, 24];
/** One level over a set: `hit` of `n` trades touched it; minutes median / p75 over those that did. */
export interface HitLevelStat { n: number; hit: number; median: number | null; p75: number | null }
/** Of the trades that could be watched `hours` (or ended sooner), `hit` touched the level within it. */
export interface HitWithin { hours: number; n: number; hit: number; rate: number | null; /** Measured but left out: still watched less than `hours`, or a gap before it. */ left: number }
export interface HitSegment {
  /** Trades of the set (the same ones as the matching scorecard count). */ n: number;
  /** Of `n`, with their 1m path read (closed: to the exit; open: so far). */ measured: number;
  levels: Record<HitLevel, HitLevelStat>; within: Record<HitLevel, HitWithin[]>;
  /** Of `measured`: final target first, stop first, neither yet (or the path ended without either). */ targetFirst: number; stopFirst: number; neither: number;
  /** Of `measured`, how each path ended: t1, stop, the book's exit (hold limit), a missing 1m candle, still watched. */ ends: Record<'target' | 'stop' | 'exit' | 'gap' | 'open', number>;
}
/** One rule set's trades (as in `compare`) three ways: finished only, with the open ones, without EXCLUDED_DAY's fills. */
export interface HitTimeRow { key: 'v2' | 'nextOpen'; day: string; final: HitSegment; withOpen: HitSegment; noDay: HitSegment; /** As CompareRow: cards the rule set still owes — the row waits. */ pending?: number }

export interface Scorecard {
  /** Cards behind the book. */ total: number; /** Cards every rule set has finished: every row is over these. */ scored: number; /** Of `scored`, marked 소급 의심. */ flagged: number; rows: ScoreRow[];
  /** The pre-registered forward check of the withTrend row (cards made after its registration only). */ withTrendCheck?: WithTrendCheck;
  /** ① and ①′ (next 5m open) counted with the open trades and without EXCLUDED_DAY (2026-11-16). */ compare?: CompareRow[];
  /** 목표가 도달 시간 측정 줄 over the same trades as `compare` (2026-11-16); absent when no 1m reader runs. */ hitTime?: HitTimeRow[];
  /** The record-only btcDownShort row's forward check (2026-11-18, BTC_DOWN_SHORT_REG). Last key, so the ones before it are as they were. */ btcDownShortCheck?: BtcDownShortCheck;
  /** The v2 row split at BOOK_CAP.from when the cap is on, else the live book start (2026-12-02): cards made after the cut vs older cards run back (the v2 row mixes both). Last key. */
  liveSplit?: { startedAt: number; live: ScoreRow; replay: ScoreRow };
}

/** `GET /api/hub/entry/paper`. `live` = cards created after the book started; `replay` = older cards run back (never mixed). */
export interface PaperbookResponse {
  paper_only: true; startedAt: number; updatedAt: number | null; rules: typeof BOOK_RULES; cost: typeof COST_V2;
  live: BookView; replay: BookView; lastError: string | null;
  /** 신규 진입 중단 (halt.json): new fills skipped while on, open trades still run to SL / T1 / timeout. Absent from an older server. */ halt?: ManualHalt;
  /** 보정 전후 성적표 over live + replay cards (absent from a server before 2026-11-15 follow-up). */ scorecard?: Scorecard;
}
