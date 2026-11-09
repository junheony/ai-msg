/**
 * Live fills → decision events (docs/trading-loop-spec.md §1). Pure: takes the read-only client's normalised fills
 * (`BinanceFill`, no ids, newest first) and replays them per symbol into position steps. Nothing here talks to Binance.
 *
 * Limits of the current source (noted in the spec): `BinanceFill` has no trade/order id, so the dedupe key is
 * (symbol, time, side, price, qty); fills are only fetched for symbols with an open position and at most 20 per symbol,
 * so history before the open position is unknown — the first fill of a symbol is labelled `entry` only when the replay
 * starts from a known flat state (`startQty` 0), otherwise `manual-reason-unknown`.
 */
import type { BinanceFill } from '../../shared/binance-types';
import { type ActionLabel, type DecisionEvent, LOOP_SCHEMA, type Side, bookOf } from './types';

export interface ReplayOptions {
  /** Position (signed, + long) per symbol before the oldest fill; absent = unknown → first step is `manual-reason-unknown`. */
  startQty?: Record<string, number>;
  /** The event source label. */ source?: string;
}

export const fillKey = (f: BinanceFill): string => `${f.symbol}|${f.at ?? ''}|${f.side}|${f.price ?? ''}|${f.qty ?? ''}`;

/** Drop exact duplicates (the client has no trade id) and sort oldest first. */
export function dedupeFills(fills: readonly BinanceFill[]): BinanceFill[] {
  const seen = new Set<string>();
  const out: BinanceFill[] = [];
  for (const f of fills) { const k = fillKey(f); if (seen.has(k)) continue; seen.add(k); out.push(f); }
  return out.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
}

const EPS = 1e-9;

/** The position step a fill produces, given the signed position before it. */
export function labelStep(before: number, after: number, known: boolean): ActionLabel {
  if (!known) return 'manual-reason-unknown';
  if (Math.abs(before) < EPS) return 'entry';
  if (Math.abs(after) < EPS) return 'exit';
  if (Math.sign(before) !== Math.sign(after)) return 'flip';
  return Math.abs(after) > Math.abs(before) ? 'add' : 'reduce';
}

export function fillsToEvents(fills: readonly BinanceFill[], o: ReplayOptions = {}): DecisionEvent[] {
  const source = o.source ?? 'binance-usdm-fills';
  const pos: Record<string, number> = { ...(o.startQty ?? {}) };
  const known: Record<string, boolean> = {};
  for (const s of Object.keys(pos)) known[s] = true;
  const out: DecisionEvent[] = [];
  for (const f of dedupeFills(fills)) {
    if (f.price === null || f.qty === null || !f.at) continue;
    const before = pos[f.symbol] ?? 0;
    const signed = f.side === 'BUY' ? f.qty : f.side === 'SELL' ? -f.qty : 0;
    if (signed === 0) continue;
    const after = before + signed;
    const isKnown = known[f.symbol] === true;
    const action = labelStep(before, after, isKnown);
    // After the first fill the replay state is known relative to that fill: later steps are labelled, the first is not.
    pos[f.symbol] = after; known[f.symbol] = true;
    // The side of the position the step acts on: after the step when one remains, else the one just closed (an exit keeps its side).
    const side: Side = (Math.abs(after) > EPS ? after : Math.abs(before) > EPS ? before : signed) > 0 ? 'long' : 'short';
    out.push({
      schema: LOOP_SCHEMA, id: `live:${fillKey(f)}`, origin: 'live', source, symbol: f.symbol, book: bookOf(f.symbol), side, action,
      at: f.at, price: f.price, qtyAfter: isKnown ? after : null, stop: null, target1: null, target2: null, riskPct: null,
      feePaid: f.fee, features: null, outcomes: [], note: null,
      extra: { realizedPnl: f.realizedPnl, maker: f.maker, feeAsset: f.feeAsset, fillSide: f.side, fillQty: f.qty },
    });
  }
  return out;
}
