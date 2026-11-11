import { describe, expect, it } from 'vitest';
import { generate, conditionText, efficiency, atr14, netRTo, DEFAULT_PARAMS } from './rules';
import { breakoutSeries, mkBars, TEST_PARAMS } from './testkit';

describe('generate', () => {
  const bars = mkBars(breakoutSeries());
  it('breakout under the range top: a long that waits for a 5m close above it', () => {
    const g = generate({ sym: 'X', bars, i: 59, oiChg: 0.01 }, TEST_PARAMS);
    const d = g.drafts.find((x) => x.dir === 'LONG')!;
    expect(d.trigger).toBe('close_reclaim');
    expect(d.entry).toBe(d.level);
    expect(d.sl).toBeLessThan(d.entry);
    expect(d.t1).toBeGreaterThan(d.entry);
    expect(d.t2).toBeGreaterThan(d.t1);
    expect(d.condition).toContain('5m 종가 >');
    expect(d.netR1).toBeGreaterThanOrEqual(TEST_PARAMS.minNetR1);
  });
  it('stop is at least 0.8 % of the entry and at most 2.5 %', () => {
    for (const d of generate({ sym: 'X', bars, i: 59, oiChg: 0.01 }, TEST_PARAMS).drafts) {
      expect(d.riskPct).toBeGreaterThanOrEqual(0.008 - 1e-9);
      expect(d.riskPct).toBeLessThanOrEqual(0.025 + 1e-9);
    }
  });
  it('a stop wider than the cap is skipped, not clipped', () => {
    const wide = mkBars(breakoutSeries(), { wick: 2.5 });
    expect(generate({ sym: 'X', bars: wide, i: 59, oiChg: 0.01 }, { ...TEST_PARAMS, slMaxPct: 0.012 }).drafts).toHaveLength(0);
  });
  it('a breakout without the OI figure asks for it instead of guessing', () => {
    const g = generate({ sym: 'X', bars, i: 59, oiChg: null }, TEST_PARAMS);
    expect(g.wantsOi).toBe(true);
    expect(g.drafts.find((d) => d.kind === 'breakout')).toBeUndefined();
  });
  it('falling OI blocks the breakout', () => {
    const g = generate({ sym: 'X', bars, i: 59, oiChg: -0.02 }, TEST_PARAMS);
    expect(g.drafts.find((d) => d.kind === 'breakout' && d.dir === 'LONG')).toBeUndefined();
  });
  it('flow against the side (sellers) gives no long breakout', () => {
    const sellers = mkBars(breakoutSeries(), { buy: 0.3 });
    expect(generate({ sym: 'X', bars: sellers, i: 59, oiChg: 0.01 }, TEST_PARAMS).drafts.find((d) => d.dir === 'LONG' && d.kind === 'breakout')).toBeUndefined();
  });
  it('chop filter: a straight line passes, noise fails', () => {
    const line = mkBars(Array.from({ length: 60 }, (_, i) => 100 + i * 0.1));
    expect(efficiency(line, 59)).toBeGreaterThan(0.95);
    const noise = mkBars(Array.from({ length: 60 }, (_, i) => 100 + (i % 2 ? 0.5 : -0.5)));
    expect(efficiency(noise, 59)).toBeLessThan(0.1);
    expect(generate({ sym: 'X', bars: noise, i: 59, oiChg: 0.01 }, { ...TEST_PARAMS, chopMin: 0.3 }).skip).toBe('chop');
  });
  it('no flow on the bars → nothing emitted', () => {
    const none = bars.map((b) => ({ ...b, buy: null, sell: null }));
    expect(generate({ sym: 'X', bars: none, i: 59, oiChg: 0.01 }, TEST_PARAMS).skip).toBe('flow');
  });
  it('warm-up guard', () => { expect(generate({ sym: 'X', bars, i: 10, oiChg: 0 }, TEST_PARAMS).skip).toBe('warmup'); });
});

describe('helpers', () => {
  it('ATR of constant 1-wide bars with wick 0.3 is 1.1-ish and positive', () => { expect(atr14(mkBars(Array(30).fill(100)), 29)).toBeCloseTo(0.6, 5); });
  it('net R is below gross R by the cost model', () => { expect(netRTo('LONG', 100, 99, 101.3)).toBeLessThan(1.3); expect(netRTo('SHORT', 100, 101, 98.7)).toBeLessThan(1.3); });
  it('call text carries trigger, stop and both targets', () => {
    const t = conditionText({ dir: 'SHORT', trigger: 'reject', level: 0.27, sl: 0.277, t1: 0.26, t2: 0.255 });
    expect(t).toContain('0.2700'); expect(t).toContain('숏'); expect(t).toContain('손절 0.2770'); expect(t).toContain('T2 0.2550');
  });
});
