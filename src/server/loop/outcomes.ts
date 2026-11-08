/**
 * Forward outcomes for a decision event over closed bars strictly after the decision (docs/trading-loop-spec.md §1).
 * Pure. Costs: taker fee on entry and exit, slippage on entry, funding per 8 h on bars held. R = |entry − stop|.
 */
import type { FcvBar } from '../../ui/hub/entry/entryModel';
import { type CostModel, FEATURE_SPEC, type HorizonOutcome, type Side } from './types';

export interface OutcomeInput { side: Side; entry: number; stop: number | null; atMs: number; barMs: number; bars: readonly FcvBar[]; cost?: CostModel; horizons?: readonly number[] }

/** Bars whose open time is at or after the decision instant (the decision bar itself is excluded when it was forming). */
export const barsAfter = (bars: readonly FcvBar[], atMs: number): FcvBar[] => bars.filter((b) => b[0] >= atMs);

export function forwardOutcomes(i: OutcomeInput): HorizonOutcome[] {
  const cost = i.cost ?? FEATURE_SPEC.cost;
  const horizons = i.horizons ?? FEATURE_SPEC.horizonsBars;
  const fwd = barsAfter(i.bars, i.atMs);
  const risk = i.stop === null ? null : Math.abs(i.entry - i.stop);
  const sgn = i.side === 'long' ? 1 : -1;
  const feeIn = i.entry * (cost.takerFeeBps + cost.slippageBps) / 10_000;
  return horizons.map((h) => {
    const seen = fwd.slice(0, h);
    if (risk === null || !(risk > 0) || seen.length === 0) return { horizonBars: h, netR: null, maeR: null, mfeR: null, barsSeen: seen.length, stopped: false };
    let mae = 0, mfe = 0, stopped = false, exitPx = i.entry, held = 0;
    for (const b of seen) {
      held++;
      const [, , hi, lo, close] = b;
      const worst = sgn > 0 ? lo : hi, best = sgn > 0 ? hi : lo;
      mae = Math.min(mae, sgn * (worst - i.entry)); mfe = Math.max(mfe, sgn * (best - i.entry));
      if (sgn * (worst - i.stop!) <= 0) { stopped = true; exitPx = i.stop!; break; }
      exitPx = close;
    }
    const feeOut = exitPx * cost.takerFeeBps / 10_000;
    const funding = i.entry * cost.fundingBps8h / 10_000 * (held * i.barMs) / (8 * 3_600_000);
    const gross = sgn * (exitPx - i.entry);
    return { horizonBars: h, netR: (gross - feeIn - feeOut - funding) / risk, maeR: mae / risk, mfeR: mfe / risk, barsSeen: seen.length, stopped };
  });
}
