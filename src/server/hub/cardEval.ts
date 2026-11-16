/**
 * 타점 카드 재판정 (모의장부 v2) — one frozen card run through public 5m candles under the corrected rules, pure. The 4H
 * engine (entryPlan.ts advanceSetup) judges a fill on whole 4H bars and books a close-type card at the zone price; here:
 *   - a limit (zone_touch) fills only on a 5m candle that OPENED at/after the card was made — never on prices from before it;
 *     a candle that opens past the limit fills at its open (the limit would have filled there);
 *   - a close-type card (close_reclaim / close_rejection) fills at the close of the 4H bar that confirmed it, and its
 *     net R is taken from that price — under 2 it is 'dropped' (not traded);
 *   - after the fill, the stop is checked before the target in every candle (conservative), the fill candle of a limit can
 *     stop it but not reach the target, and a trade still open at the hold limit closes at that candle's close;
 *   - realized R = price move − fee + slippage on both legs − funding paid (+ received), in R of the fill-to-stop distance.
 * Public data only. No order, no key: nothing here can send anything anywhere.
 *
 * `rules` turns single corrections back off for the 보정 전후 성적표 (scorecard.ts) — never for the book itself:
 * `backfill` lets a limit fill on candles from before the card (the old 4H engine's first bar), `closeAtZone` books a
 * close-type fill at the frozen zone price, `gate` picks the fills the net R ≥ 2 check applies to. `retest` (종가형 비교,
 * 2026-11-15 v3) does not buy the confirming 4H close: it places a limit at the zone price for the next 4H bar only (no fill
 * by then = no_fill); the fill candle may stop it like any limit. `nextOpen` (측정 줄, 2026-11-16) keeps ① but books the
 * fill at the open of the first 5m candle after the confirming close — the first price one could really buy at once the
 * close is known; the gate is read from that price and that candle may stop it but not reach the target (as a limit fill).
 *
 * `markPx` / `markAt` (2026-11-16, 검열 편향): a trade still open at the data's end carries the last candle's close, so the
 * scorecard can count it at that price next to the closed ones. Read by nothing in the book.
 */
import type { FrozenDir } from '../../shared/entry-plan';
import { COST_V2, MIN_NET_R_V2, netRv2, type CardEval, type CardInput } from '../../shared/paperbook';
import { FOUR_H_MS, TRIGGERED_MAX_BARS } from './entryPlan';

export const M5_MS = 5 * 60_000;
/** `[openMs, open, high, low, close]`, closed 5m candles only, oldest first. */
export type M5 = [number, number, number, number, number];
/** One funding settlement: time (ms) and rate (0.0001 = 0.01%; > 0 = longs pay shorts). */
export interface Funding { t: number; rate: number }

/** The hold limit the 4H engine uses: TRIGGERED_MAX_BARS 4H bars after the signal bar. */
export const holdEnd = (c: Pick<CardInput, 'signalBarClose'>): number => c.signalBarClose + TRIGGERED_MAX_BARS * FOUR_H_MS;
/** The last moment this card can still change (a fill by the expiry, then the hold limit). */
export const cardHorizon = holdEnd;

/** `gate`: which fills the net R ≥ 2 check applies to — every fill, close-type fills only, or none. */
export interface EvalRules { backfill: boolean; closeAtZone: boolean; gate: 'all' | 'close' | 'none'; retest?: boolean; nextOpen?: boolean }
/** The corrected rules (the book's). */
export const RULES_V2: EvalRules = { backfill: false, closeAtZone: false, gate: 'all' };
/** The rules the 4H engine used before 2026-11-15 (the gate ran once, at the freeze, on the zone price). */
export const RULES_OLD: EvalRules = { backfill: true, closeAtZone: true, gate: 'none' };
/** The old rules with only the close-type fix: the trigger bar's close, and the gate re-applied to it. */
export const RULES_CLOSE_FIX: EvalRules = { backfill: true, closeAtZone: false, gate: 'close' };
/** The book's rules, but a confirmed close-type card re-enters with a limit at the zone on the next 4H bar (종가형 비교 (b)). */
export const RULES_RETEST: EvalRules = { ...RULES_V2, retest: true };
/** The book's rules, but a confirmed close-type card fills at the open of the first 5m candle after that close (측정 줄 ①′). */
export const RULES_NEXT_OPEN: EvalRules = { ...RULES_V2, nextOpen: true };

const sign = (dir: FrozenDir): 1 | -1 => (dir === 'LONG' ? 1 : -1);
const hitStop = (dir: FrozenDir, h: number, l: number, sl: number): boolean => (dir === 'LONG' ? l <= sl : h >= sl);
const hitLevel = (dir: FrozenDir, h: number, l: number, lv: number): boolean => (dir === 'LONG' ? h >= lv : l <= lv);

/** Realized R of a closed trade (see the file note); funding is charged on the fill notional for every settlement in (fillAt, exitAt]. */
export function realized(dir: FrozenDir, fillPx: number, sl: number, exitPx: number, fillAt: number, exitAt: number, funding: readonly Funding[], cost = COST_V2): { realizedR: number; costR: number; fundingR: number } {
  const risk = Math.abs(fillPx - sl);
  const move = (sign(dir) * (exitPx - fillPx)) / risk;
  const costR = ((fillPx + exitPx) * (cost.fee + cost.slip)) / risk;
  // a long pays a positive rate, a short receives it
  const fundingR = -sign(dir) * funding.filter((f) => f.t > fillAt && f.t <= exitAt).reduce((s, f) => s + f.rate, 0) * fillPx / risk;
  return { realizedR: move - costR + fundingR, costR, fundingR };
}

/**
 * Run one card through `m5` (candles from at least the 4H bar in progress at its creation) up to `now`. `funding` is only
 * read once the trade has closed. A card whose candles do not yet cover its horizon stays non-final.
 */
export function evaluateCard(c: CardInput, m5: readonly M5[], now: number, funding: readonly Funding[] = [], rules: EvalRules = RULES_V2): CardEval {
  const out: CardEval = { id: c.id, outcome: 'waiting', final: false, fillAt: null, fillPx: null, netR: null, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: 0 };
  const end = holdEnd(c);
  let fillOpen = -1; // open of the candle the limit filled in (it may stop but not reach the target)
  let armedUntil = -1; // rules.retest: the re-entry limit is live on candles opened before this
  let nextAt = -1; // rules.nextOpen: the confirming close; the first candle opened at/after it fills at its open
  let last: M5 | null = null;
  const close = (at: number, px: number, outcome: CardEval['outcome']) => {
    out.exitAt = at; out.exitPx = px; out.outcome = outcome;
    Object.assign(out, realized(c.dir, out.fillPx!, c.sl, px, out.fillAt!, at, funding));
    out.final = true;
  };
  const fill = (at: number, px: number): boolean => {
    out.fillAt = at; out.fillPx = px; out.netR = netRv2(c.dir, px, c.sl, c.t1);
    if (at < c.createdAt) out.beforeCard = true; // only possible with rules.backfill
    if (out.netR === null) { out.outcome = 'dropped'; out.final = true; return false; } // filled at/past the stop: no trade
    const gated = rules.gate === 'all' || (rules.gate === 'close' && c.triggerType !== 'zone_touch');
    if (gated && out.netR < MIN_NET_R_V2) { out.outcome = 'dropped'; out.final = true; return false; }
    out.outcome = 'open';
    return true;
  };
  for (const [open, o, h, l, cl] of m5) {
    if (open < c.signalBarClose) continue;
    const closeAt = open + M5_MS;
    out.through = open;
    const fourHClose = closeAt % FOUR_H_MS === 0;
    last = [open, o, h, l, cl];
    if (out.outcome === 'waiting' && nextAt > 0) {
      if (!fill(open, o)) return out;
      fillOpen = open;
      if (hitStop(c.dir, h, l, c.sl)) { close(closeAt, c.sl, 'stop'); return out; }
      if (closeAt >= end) { close(closeAt, cl, 'timeout'); return out; }
      continue;
    }
    if (out.outcome === 'waiting') {
      if (armedUntil > 0) {
        if (open >= armedUntil) { out.outcome = 'no_fill'; out.final = true; return out; }
        if (c.dir === 'LONG' ? l <= c.entry : h >= c.entry) {
          const px = c.dir === 'LONG' ? Math.min(o, c.entry) : Math.max(o, c.entry);
          if (!fill(open, px)) return out;
          fillOpen = open;
          if (hitStop(c.dir, h, l, c.sl)) { close(closeAt, c.sl, 'stop'); return out; }
        }
      } else if (open >= c.expiresAt) { out.outcome = 'no_fill'; out.final = true; return out; }
      if (c.triggerType === 'zone_touch') {
        // only candles that opened after the card existed; the open itself fills when it is already past the limit
        if ((rules.backfill || open >= c.createdAt) && (c.dir === 'LONG' ? l <= c.entry : h >= c.entry)) {
          const px = c.dir === 'LONG' ? Math.min(o, c.entry) : Math.max(o, c.entry);
          if (!fill(open, px)) return out;
          fillOpen = open;
          if (hitStop(c.dir, h, l, c.sl)) { close(closeAt, c.sl, 'stop'); return out; }
        }
      }
      if (out.outcome === 'waiting' && fourHClose && closeAt > c.createdAt) {
        // the 4H engine's order: a close past the stop kills the card before a close-type trigger is read
        if (c.dir === 'LONG' ? cl < c.sl : cl > c.sl) { out.outcome = 'invalidated'; out.exitAt = closeAt; out.final = true; return out; }
        if (c.triggerType !== 'zone_touch' && armedUntil < 0 && (c.dir === 'LONG' ? cl > c.entry : cl < c.entry)) {
          if (rules.retest) { armedUntil = Math.min(closeAt + FOUR_H_MS, end); continue; }
          if (rules.nextOpen) { nextAt = closeAt; continue; }
          if (!fill(closeAt, rules.closeAtZone ? c.entry : cl)) return out;
          continue; // a close fill starts on the next candle
        }
      }
      continue;
    }
    if (out.outcome === 'open' && open !== fillOpen) {
      if (hitStop(c.dir, h, l, c.sl)) { close(closeAt, c.sl, 'stop'); return out; }
      if (hitLevel(c.dir, h, l, c.t1)) { close(closeAt, c.t1, 'target'); return out; }
    }
    if (out.outcome === 'open' && closeAt >= end) { close(closeAt, cl, 'timeout'); return out; }
  }
  // no more candles: final only when the data reached past the point where nothing can change
  const until = Math.max(c.expiresAt, armedUntil);
  if (out.outcome === 'waiting' && now >= until && out.through + M5_MS >= until) { out.outcome = 'no_fill'; out.final = true; }
  if (out.outcome === 'open' && last && last[0] + M5_MS > out.fillAt!) { out.markAt = last[0] + M5_MS; out.markPx = last[4]; }
  return out;
}

/** The candle range still needed for a card: from the 4H bar in progress at its creation to its horizon (or now). */
export function m5Window(c: Pick<CardInput, 'signalBarClose'>, now: number): { from: number; to: number } {
  return { from: c.signalBarClose, to: Math.min(now, cardHorizon(c)) };
}
