/**
 * Point-in-time feature snapshot from the lab's chart feed (docs/trading-loop-spec.md §1). Pure.
 *
 * Leakage rule: `cutoff` is the decision instant; every bar with open time + bar length > cutoff is dropped before
 * anything is computed, and the forming bar is never used (quality would be `forming-bar`, which the evaluation refuses).
 */
import type { FcvBar, FcvZone } from '../../ui/hub/entry/entryModel';
import { FEATURE_SPEC, type FeatureSnapshot, type FeatureValue, type VpDistances, missing } from './types';

export interface SnapshotInput {
  /** Decision instant (ms). */ atMs: number;
  /** Bar length (ms) of `bars`. */ barMs: number;
  /** Chart bars as the lab serves them ([t, o, h, l, c, v], t = open time ms), oldest first. */ bars: readonly FcvBar[];
  /** Lab volume-profile rows for the same window; `near` and `poc` as the lab marks them. */ zones: readonly FcvZone[];
  va: { vah: number; val: number } | null;
  vwma100: number | null; ma200d: number | null;
  oiChangePct24h?: number | null; fdvUsd?: number | null; liquidityUsd?: number | null; crimeObs24h?: number | null; onchainFlowUsd24h?: number | null;
  /** ISO time the OI / smallcap / crime inputs were final (their own freshness), null = unknown. */ contextAsOf?: string | null;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const fv = (value: number | null, asOf: string | null, quality: FeatureValue['quality'] = 'closed-bar'): FeatureValue => (value === null || !Number.isFinite(value) ? missing() : { value, quality, asOf });

/** Bars fully closed at or before `atMs` (open + len ≤ at). */
export function closedBefore(bars: readonly FcvBar[], atMs: number, barMs: number): FcvBar[] {
  return bars.filter((b) => b[0] + barMs <= atMs);
}

/** Wilder-free simple ATR over the last `len` closed bars (mean true range). */
export function atrOf(bars: readonly FcvBar[], len = FEATURE_SPEC.atrLen): number | null {
  if (bars.length < len + 1) return null;
  let s = 0;
  for (let i = bars.length - len; i < bars.length; i++) {
    const [, , h, l] = bars[i]!; const pc = bars[i - 1]![4];
    s += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return s / len;
}

/** z-score of the last closed bar's volume against the previous `lookback` bars. */
export function volumeZ(bars: readonly FcvBar[], lookback = FEATURE_SPEC.volumeZLookback): number | null {
  if (bars.length < lookback + 1) return null;
  const win = bars.slice(-lookback - 1, -1).map((b) => b[5]);
  const mean = win.reduce((a, b) => a + b, 0) / win.length;
  const sd = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / win.length);
  if (!(sd > 0)) return null;
  return (bars[bars.length - 1]![5] - mean) / sd;
}

/** Signed distance (level − price) / atr; null when either is unknown. */
export const atrDistance = (level: number | null | undefined, price: number, atr: number | null): number | null => (level === null || level === undefined || atr === null || !(atr > 0) ? null : (level - price) / atr);

/** VP geometry: POC/VAH/VAL plus nearest HVN (share ≥ hvnShare) and LVN (lowest-share row) above and below the price. */
export function vpDistances(zones: readonly FcvZone[], va: { vah: number; val: number } | null, price: number, atr: number | null, asOf: string | null): VpDistances {
  const mids = zones.map((z) => ({ mid: (z.bot + z.top) / 2, share: z.share, poc: z.poc }));
  const poc = mids.find((z) => z.poc)?.mid ?? null;
  const above = mids.filter((z) => z.mid > price).sort((a, b) => a.mid - b.mid);
  const below = mids.filter((z) => z.mid < price).sort((a, b) => b.mid - a.mid);
  const hvn = (rows: typeof mids) => rows.find((z) => z.share >= FEATURE_SPEC.hvnShare)?.mid ?? null;
  const lvn = (rows: typeof mids) => (rows.length ? rows.reduce((m, z) => (z.share < m.share ? z : m)).mid : null);
  const d = (lvl: number | null) => fv(atrDistance(lvl, price, atr), asOf);
  return { poc: d(poc), vah: d(va?.vah ?? null), val: d(va?.val ?? null), hvnAbove: d(hvn(above)), hvnBelow: d(hvn(below)), lvnAbove: d(lvn(above)), lvnBelow: d(lvn(below)) };
}

export function snapshotAt(i: SnapshotInput): FeatureSnapshot {
  const bars = closedBefore(i.bars, i.atMs, i.barMs);
  const last = bars[bars.length - 1] ?? null;
  const asOf = last ? iso(last[0] + i.barMs) : null;
  const price = last ? last[4] : null;
  const atr = atrOf(bars);
  const ctx = i.contextAsOf ?? null;
  const ctxQ: FeatureValue['quality'] = ctx === null ? 'snapshot-stale' : 'closed-bar';
  return {
    spec: FEATURE_SPEC.version, cutoff: iso(i.atMs),
    price: fv(price, asOf), atr: fv(atr, asOf),
    oiChangePct24h: fv(i.oiChangePct24h ?? null, ctx, ctxQ), volumeZ: fv(volumeZ(bars), asOf),
    fdvUsd: fv(i.fdvUsd ?? null, ctx, ctxQ), liquidityUsd: fv(i.liquidityUsd ?? null, ctx, ctxQ),
    vp: price === null ? vpDistances([], null, 0, null, null) : vpDistances(i.zones, i.va, price, atr, asOf),
    vwma100: fv(price === null ? null : atrDistance(i.vwma100, price, atr), asOf), ma200d: fv(price === null ? null : atrDistance(i.ma200d, price, atr), asOf),
    crimeObs24h: fv(i.crimeObs24h ?? null, ctx, ctxQ), onchainFlowUsd24h: fv(i.onchainFlowUsd24h ?? null, ctx, ctxQ),
  };
}
