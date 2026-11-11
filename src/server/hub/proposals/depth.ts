/** 호가 벽 · 스윕 비용 — pure, from one depth snapshot. Shown with a fresh proposal as context; it never gates one (the backtest has no wall history). */
import type { PropDir } from '../../../shared/proposal-types';
import { fmtPx } from './rules';

export type Level = [price: number, qty: number];
const usd = (v: number): string => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`);

/** USD it takes to buy (asks) or sell (bids) through to `price`, starting at the best level. */
export function sweepCost(levels: readonly Level[], price: number, side: 'ask' | 'bid'): number {
  let sum = 0;
  for (const [p, q] of levels) { if (side === 'ask' ? p > price : p < price) break; sum += p * q; }
  return sum;
}
export function biggest(levels: readonly Level[], lo: number, hi: number): { price: number; usd: number } | null {
  let best: { price: number; usd: number } | null = null;
  for (const [p, q] of levels) if (p >= lo && p <= hi && (!best || p * q > best.usd)) best = { price: p, usd: p * q };
  return best;
}
/** One line: the wall behind the entry (protecting the stop), the wall in front of T1, and what the sweep to T1 costs. */
export function depthNote(dir: PropDir, p: { entry: number; sl: number; t1: number }, bids: readonly Level[], asks: readonly Level[]): string | null {
  if (!bids.length || !asks.length) return null;
  const long = dir === 'LONG';
  const behind = long ? biggest(bids, p.sl, p.entry) : biggest(asks, p.entry, p.sl);
  const front = long ? biggest(asks, p.entry, p.t1) : biggest(bids, p.t1, p.entry);
  const sweep = long ? sweepCost(asks, p.t1, 'ask') : sweepCost(bids, p.t1, 'bid');
  const parts = [
    behind ? `${long ? '매수벽' : '매도벽'} ${usd(behind.usd)}@${fmtPx(behind.price)}` : null,
    front ? `${long ? '매도벽' : '매수벽'} ${usd(front.usd)}@${fmtPx(front.price)}` : null,
    sweep > 0 ? `T1까지 스윕 ${usd(sweep)}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
