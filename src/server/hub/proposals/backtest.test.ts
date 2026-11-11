import { describe, expect, it } from 'vitest';
import type { Bar5 } from '../../../shared/proposal-types';
import { fundingSumOf, rateBefore, runBacktest, type SymData } from './backtest';
import { BAR_MS } from './rules';
import { mkBars, T0, TEST_PARAMS } from './testkit';

/** A long noisy-but-structured series so the loose test rules fire several times; deterministic. */
const longSeries = (n: number): number[] => { const c: number[] = []; for (let i = 0; i < n; i++) c.push(100 + 2 * Math.sin(i / 3) + 0.8 * Math.sin(i / 11) + i * 0.002); return c; };
const data = (bars: Bar5[]): SymData[] => [{ sym: 'T', bars, funding: [{ t: T0 + 100 * BAR_MS, rate: 0.0001 }] }];
const all = { from: 0, to: Number.MAX_SAFE_INTEGER };

describe('runBacktest', () => {
  const bars = mkBars(longSeries(600));
  const full = runBacktest(data(bars), TEST_PARAMS, all);
  it('produces scored trades with R net of costs', () => {
    expect(full.generated).toBeGreaterThan(5); expect(full.trades.length).toBeGreaterThan(0);
    for (const p of full.trades) { expect(p.result).not.toBeNull(); expect(p.result!.r).toBeLessThan(p.result!.grossR + 1e-9); }
  });
  it('no look-ahead: cutting the future off leaves every earlier proposal unchanged', () => {
    const cut = 400, part = runBacktest(data(bars.slice(0, cut)), TEST_PARAMS, all);
    const key = (p: { id: string; entry: number; sl: number; t1: number; t2: number }) => `${p.id}|${p.entry}|${p.sl}|${p.t1}|${p.t2}`;
    const before = new Set([...full.trades].filter((p) => p.signalClose <= T0 + (cut - 60) * BAR_MS).map(key));
    const fromPart = new Set(part.trades.map(key));
    for (const k of before) expect(fromPart.has(k)).toBe(true);
  });
  it('the range limits which bars may create a proposal', () => {
    const mid = runBacktest(data(bars), TEST_PARAMS, { from: T0 + 200 * BAR_MS, to: T0 + 300 * BAR_MS });
    for (const p of [...mid.trades]) { expect(p.signalClose).toBeGreaterThanOrEqual(T0 + 200 * BAR_MS); expect(p.signalClose).toBeLessThan(T0 + 300 * BAR_MS); }
  });
  it('one open proposal per direction and the cooldown after it closes', () => {
    const byDir = (d: 'LONG' | 'SHORT') => full.trades.filter((p) => p.dir === d).sort((a, b) => a.signalClose - b.signalClose);
    for (const d of ['LONG', 'SHORT'] as const) {
      const l = byDir(d);
      for (let i = 1; i < l.length; i++) expect(l[i]!.signalClose - l[i - 1]!.result!.closedAt).toBeGreaterThanOrEqual(TEST_PARAMS.cooldownBars * BAR_MS - 1);
    }
  });
  it('is deterministic', () => { expect(JSON.stringify(runBacktest(data(bars), TEST_PARAMS, all))).toBe(JSON.stringify(full)); });
  it('the version given is stamped on every proposal', () => { for (const p of runBacktest(data(bars), TEST_PARAMS, all, 7).trades) expect(p.ver).toBe(7); });
});

describe('funding helpers', () => {
  const ev = [{ t: 100, rate: 0.001 }, { t: 200, rate: 0.002 }, { t: 300, rate: -0.001 }];
  it('sums the events in (from, to]', () => { const s = fundingSumOf(ev); expect(s(0, 100)).toBeCloseTo(0.001, 12); expect(s(100, 300)).toBeCloseTo(0.001, 12); expect(s(300, 400)).toBe(0); expect(s(0, 1000)).toBeCloseTo(0.002, 12); });
  it('rateBefore is the latest event at or before t, else 0', () => { expect(rateBefore(ev, 50)).toBe(0); expect(rateBefore(ev, 250)).toBe(0.002); expect(rateBefore(ev, 300)).toBe(-0.001); });
});
