import { describe, expect, it } from 'vitest';
import { generate } from './rules';
import { aggregate, structureLevels, swings, volumeNodes } from './structure';
import { breakoutSeries, mkBars, TEST_PARAMS } from './testkit';

describe('structure levels', () => {
  it('swings: a confirmed high / low needs k lower / higher bars on each side', () => {
    const bars = mkBars([10, 11, 12, 15, 12, 11, 10, 8, 5, 8, 10, 11], { wick: 0 });
    const s = swings(bars, 0, bars.length - 1, 2);
    expect(s.highs).toContain(15); expect(s.lows).toContain(5);
  });
  it('the last k bars are not a swing yet', () => {
    const bars = mkBars([10, 11, 12, 13, 14, 20], { wick: 0 });
    expect(swings(bars, 0, 5, 2).highs).toHaveLength(0);
  });
  it('1h bars are whole 12-bar groups ending at the signal bar', () => {
    const bars = mkBars(Array.from({ length: 30 }, (_, i) => 100 + i));
    const h = aggregate(bars, 29, 12);
    expect(h).toHaveLength(2); expect(h[1]!.c).toBe(129);
  });
  it('volume node sits where most of the money traded', () => {
    const closes = [...Array(40).fill(100), 110, 120, 110, 100];
    const bars = mkBars(closes, { wick: 0.2 });
    const n = volumeNodes(bars, 0, bars.length - 1);
    expect(n.some((p) => Math.abs(p - 100) < 1.5)).toBe(true);
  });
  it('each level carries a readable Korean source, never a variable name', () => {
    const bars = mkBars(breakoutSeries());
    for (const l of structureLevels(bars, 59, { hi: 102, lo: 98, hours: 3 })) expect(l.src).toMatch(/^(1h|5m) 스윙 (저점|고점)$|^3시간 박스 (상단|하단)$|^거래량 매물대$/);
  });
});

describe('generate picks stop and targets from structure', () => {
  const bars = mkBars(breakoutSeries());
  it('every draft names where its stop and targets came from', () => {
    const g = generate({ sym: 'X', bars, i: 59, oiChg: 0.01 }, TEST_PARAMS);
    expect(g.drafts.length).toBeGreaterThan(0);
    for (const d of g.drafts) { expect(d.src.sl).toBeTruthy(); expect(d.src.t1).toBeTruthy(); expect(d.src.t2).toBeTruthy(); }
  });
  it('a stop placed at a swing low sits beyond it, so it is not a flat percent of the entry', () => {
    // a range with a clear swing low ~4 % under the breakout level; the 2 % floor would otherwise decide the stop
    const c: number[] = [];
    for (let i = 0; i < 60; i++) c.push(100 + 2 * Math.sin(i / 3));
    c[56] = 101.6; c[57] = 101.7; c[58] = 101.6; c[59] = 101.7;
    const b = mkBars(c);
    const g = generate({ sym: 'X', bars: b, i: 59, oiChg: 0.01 }, { ...TEST_PARAMS, slMinPct: 0.02, slMaxPct: 0.06 });
    const d = g.drafts.find((x) => x.dir === 'LONG')!;
    expect(d.src.sl).toMatch(/스윙 저점|박스 하단|매물대/);
    expect(Math.abs(d.riskPct - 0.02)).toBeGreaterThan(1e-4);
    expect(d.riskPct).toBeLessThanOrEqual(0.06 + 1e-9);
  });
  it('with no structure behind the floor the stop stays at the floor and says so', () => {
    const line = mkBars(Array.from({ length: 60 }, (_, i) => 100 + i * 0.02), { wick: 0.01, buy: 0.7 });
    for (const d of generate({ sym: 'X', bars: line, i: 59, oiChg: 0.01 }, { ...TEST_PARAMS, minRangeAtr: 0 }).drafts) {
      if (!/스윙|박스|매물대|스윕/.test(d.src.sl)) expect(d.src.sl).toMatch(/최소 손절폭|변동폭/);
    }
  });
});
