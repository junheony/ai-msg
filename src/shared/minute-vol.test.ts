import { describe, expect, it } from 'vitest';
import { detectLast, hitAt, scoreSignal, signalIndexes, type MvBar, type MvRule } from './minute-vol';

const R: MvRule = { mult: 8, minQuote: 1000, consec: 1, minRet: 0.01, baseBars: 10, cooldownBars: 5 };
const flat = (n: number, q = 100): MvBar[] => Array.from({ length: n }, (_, i) => [i * 60_000, 1, 1.001, 0.999, 1, q] as MvBar);
describe('minute volume surge', () => {
  it('fires on a rising bar with ≥ mult × median quote volume', () => {
    const b = [...flat(20), [20 * 60_000, 1, 1.05, 1, 1.04, 2000] as MvBar];
    expect(detectLast(b, R)).toEqual({ x: 20 });
  });
  it('ignores a falling bar, a thin bar and a bar below the multiple', () => {
    expect(detectLast([...flat(20), [0, 1, 1, 0.9, 0.95, 5000] as MvBar], R)).toBeNull();
    expect(detectLast([...flat(20), [0, 1, 1.05, 1, 1.04, 700] as MvBar], R)).toBeNull();
    expect(detectLast([...flat(20), [0, 1, 1.05, 1, 1.04, 790] as MvBar], { ...R, minQuote: 10 })).toBeNull();
  });
  it('needs enough history and uses only earlier bars as the baseline', () => {
    expect(detectLast([...flat(3), [0, 1, 1.05, 1, 1.04, 2000] as MvBar], R)).toBeNull();
  });
  it('consec=2 needs both bars to qualify', () => {
    const s = [1, 1.05, 1, 1.04, 2000] as const;
    const two = [...flat(20), [0, ...s] as MvBar, [1, ...s] as MvBar];
    expect(hitAt(two, two.length - 1, { ...R, consec: 2 })).not.toBeNull();
    expect(hitAt([...flat(20), [0, ...s] as MvBar, [1, 1, 1, 1, 1, 100] as MvBar], 21, { ...R, consec: 2 })).toBeNull();
  });
  it('applies the per-symbol cooldown in the backtest walk', () => {
    const s = [1, 1.05, 1, 1.04, 2000] as const;
    const b = [...flat(20), [0, ...s] as MvBar, [1, ...s] as MvBar, ...flat(10)];
    expect(signalIndexes(b, { ...R, mult: 5 })).toEqual([20]);
  });
  it('scores from the bar after the signal, not the signal bar itself', () => {
    const b: MvBar[] = [...flat(3), [3, 1, 1.05, 1, 1.04, 9] as MvBar, [4, 1.04, 1.05, 1.03, 1.04, 9] as MvBar, [5, 1.04, 1.10, 1.04, 1.09, 9] as MvBar, [6, 1.09, 1.09, 1.0, 1.0, 9] as MvBar];
    const r = scoreSignal(b, 3, 2, 0.05)!;
    expect(r.hit).toBe(true);
    expect(r.maxRet).toBeCloseTo(1.10 / 1.04 - 1, 6);
    expect(scoreSignal(b, 3, 3, 0.05)).toBeNull();
  });
});
