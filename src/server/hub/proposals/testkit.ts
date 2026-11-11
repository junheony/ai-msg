import type { Bar5, Proposal, RuleParams } from '../../../shared/proposal-types';
import { BAR_MS, DEFAULT_PARAMS, generate } from './rules';
import { freeze } from './lifecycle';

export const T0 = 1_800_000_000_000 - (1_800_000_000_000 % BAR_MS);
/** Bars from closes: the open is the previous close, wicks ±wick; flow share `buy` of `vol` per bar. */
export function mkBars(closes: readonly number[], o: { wick?: number; buy?: number; vol?: number; oi?: (i: number) => number | null; t0?: number } = {}): Bar5[] {
  const wick = o.wick ?? 0.3, buy = o.buy ?? 0.6, vol = o.vol ?? 100_000, t0 = o.t0 ?? T0;
  return closes.map((c, i) => {
    const op = i === 0 ? c : closes[i - 1]!;
    return { t: t0 + i * BAR_MS, o: op, h: Math.max(op, c) + wick, l: Math.min(op, c) - wick, c, buy: vol * buy, sell: vol * (1 - buy), oi: o.oi ? o.oi(i) : null };
  });
}
/** Loose rules for tests: no chop / range gating, so a short hand-made series is enough. */
export const TEST_PARAMS: RuleParams = { ...DEFAULT_PARAMS, chopMin: 0, minRangeAtr: 0.3, flowMin: 0.54 };

/** Range ~98..102 with the last close just under the top: a breakout setup for a long. */
export function breakoutSeries(): number[] {
  const c: number[] = [];
  for (let i = 0; i < 60; i++) c.push(100 + 2 * Math.sin(i / 3));
  c[56] = 101.6; c[57] = 101.7; c[58] = 101.6; c[59] = 101.7;
  return c;
}
export function aProposal(over: Partial<Proposal> = {}): Proposal {
  const bars = mkBars(breakoutSeries());
  const g = generate({ sym: 'ARIA', bars, i: 59, oiChg: 0.01 }, TEST_PARAMS);
  const d = g.drafts.find((x) => x.dir === 'LONG');
  if (!d) throw new Error('no long draft in the test series');
  return { ...freeze(d, { sym: 'ARIA', ver: 1, params: TEST_PARAMS, now: bars[59]!.t + BAR_MS, signalClose: bars[59]!.t + BAR_MS, fundingRate: 0 }), ...over };
}
