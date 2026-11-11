import { describe, expect, it } from 'vitest';
import { DRIVER_LABEL, type FlowTargetLevel } from '../../shared/flow-types';
import { buildDriver, distributionLevel, distributionScore, largeSellScore, liqClusters, liqPrice, minutesToSweep, oiDropScore, pacePerMin, sweepCost, sweepView } from './flowDriver';
import type { Candle } from './flowTrace';

const asks = new Map<number, number>([[100.5, 1000], [101, 2000], [102, 3000], [103, 4000], [106, 5000]]); // notional: 100.5k, 202k, 306k, 412k, 530k
const bids = new Map<number, number>([[99.5, 1000], [99, 2000], [98, 3000], [97, 4000]]);
const w = (buy: number, sell: number) => ({ buy, sell, net: buy - sell });

describe('sweepCost', () => {
  it('sums the asks up to the target, inclusive, and marks a full book as exact', () => {
    const r = sweepCost(asks, 'ask', 102);
    expect(r.cost).toBeCloseTo(100_500 + 202_000 + 306_000);
    expect(r.truncated).toBe(false);
  });
  it('sums the bids down to the target', () => {
    expect(sweepCost(bids, 'bid', 98).cost).toBeCloseTo(99_500 + 198_000 + 294_000);
  });
  it('is a floor when the book ends before the target', () => {
    const r = sweepCost(asks, 'ask', 110);
    expect(r.truncated).toBe(true);
    expect(r.cost).toBeCloseTo(100_500 + 202_000 + 306_000 + 412_000 + 530_000);
    expect(sweepCost(bids, 'bid', 90).truncated).toBe(true);
    expect(sweepCost(new Map(), 'ask', 100).truncated).toBe(true);
  });
});

describe('minutes to sweep', () => {
  it('divides the cost by the taker pace in that direction', () => {
    expect(minutesToSweep(600_000, 200_000)).toBe(3);
    expect(minutesToSweep(50_000, 200_000)).toBeCloseTo(0.25);
  });
  it('is null when nobody is pushing that way or there is no cost', () => {
    expect(minutesToSweep(600_000, 0)).toBeNull();
    expect(minutesToSweep(null, 100)).toBeNull();
  });
  it('pace is the net per minute in the asked direction, 0 against it', () => {
    expect(pacePerMin(1_000_000, 5, 'buy')).toBe(200_000);
    expect(pacePerMin(-1_500_000, 15, 'sell')).toBe(100_000);
    expect(pacePerMin(-1_000_000, 5, 'buy')).toBe(0);
    expect(pacePerMin(1_000_000, 5, 'sell')).toBe(0);
  });
});

describe('sweepView', () => {
  const levels: FlowTargetLevel[] = [
    { id: 'u1', price: 105, lo: 104.5, hi: 105.5, kind: 'swing', side: 'up', label: '이전 고점' },
    { id: 'u2', price: 120, lo: 119, hi: 121, kind: 'swing', side: 'up', label: '먼 고점' },
    { id: 'd1', price: 96, lo: 95.5, hi: 96.5, kind: 'hvn', side: 'down', label: '매물대' },
  ];
  const v = sweepView({ price: 100, bids, asks, levels, m5: w(1_000_000, 0), m15: w(1_500_000, 0) })!;
  it('has +2%, the next resistance and +5% for buying, ordered by distance', () => {
    expect(v.up.steps.map((s) => s.key)).toEqual(['p2', 'level', 'p5']);
    expect(v.up.steps[0]!.cost).toBeCloseTo(100_500 + 202_000 + 306_000);
    expect(v.up.steps[1]!.label).toBe('저항 104.50');
    expect(v.up.steps[1]!.cost).toBeCloseTo(100_500 + 202_000 + 306_000 + 412_000);
    expect(v.up.steps[2]!.truncated).toBe(false);
    expect(v.up.steps[2]!.cost).toBeCloseTo(100_500 + 202_000 + 306_000 + 412_000); // the 106 ask is past +5%
  });
  it('converts to minutes at the 5분 and 15분 pace; the other way has no pace', () => {
    expect(v.up.pace).toEqual({ m5: 200_000, m15: 100_000 });
    expect(v.up.steps[0]!.minutes.m5).toBeCloseTo(608_500 / 200_000);
    expect(v.up.steps[0]!.minutes.m15).toBeCloseTo(608_500 / 100_000);
    expect(v.down.pace).toEqual({ m5: 0, m15: 0 });
    expect(v.down.steps.every((s) => s.minutes.m5 === null && s.minutes.m15 === null)).toBe(true);
  });
  it('mirrors for selling: -2%, the support band edge, -5%', () => {
    expect(v.down.steps.map((s) => s.key)).toEqual(['p2', 'level', 'p5']);
    expect(v.down.steps[1]!.label).toBe('지지 96.50');
    expect(v.down.steps[0]!.dist).toBeCloseTo(-0.02);
    expect(v.down.steps[2]!.truncated).toBe(true);
  });
  it('skips the level step when there is none that way, and is null without a book or price', () => {
    expect(sweepView({ price: 100, bids, asks, levels: [], m5: null, m15: null })!.up.steps.map((s) => s.key)).toEqual(['p2', 'p5']);
    expect(sweepView({ price: 100, bids: new Map(), asks, levels: [], m5: null, m15: null })).toBeNull();
    expect(sweepView({ price: 0, bids, asks, levels: [], m5: null, m15: null })).toBeNull();
  });
});

const HOUR = 3_600_000, T0 = 1_700_000_000_000;
const candle = (i: number, o: number, c: number, h = Math.max(o, c), l = Math.min(o, c)): Candle => ({ t: T0 + i * HOUR, o, h, l, c, q: 0 });
/** 5-minute OI samples valued like Binance does: coins × the price at that moment (the hour's open; the last boundary at the last close). */
const histOf = (cs: Candle[], coins: number[]) => [...cs.map((c, i) => ({ t: c.t, v: coins[i]! * c.o })), { t: cs[cs.length - 1]!.t + HOUR, v: coins[cs.length]! * cs[cs.length - 1]!.c }];

describe('liqClusters (추정)', () => {
  it('liquidation price: long below, short above, tighter with less leverage margin', () => {
    expect(liqPrice(100, 10, 'long')).toBeCloseTo(90.5);
    expect(liqPrice(100, 10, 'short')).toBeCloseTo(109.5);
    expect(liqPrice(100, 25, 'long')).toBeCloseTo(96.5);
  });
  it('puts new longs below and new shorts above, from the coins of OI that grew in each hour', () => {
    // hour 2 is an up candle (100 → 102) and OI grows 10 → 20 coins: long liquidations below, short above, skewed long
    const cs = [candle(0, 100, 100), candle(1, 100, 100), candle(2, 100, 102), candle(3, 102, 102), candle(4, 102, 102)];
    const r = liqClusters(histOf(cs, [10, 10, 10, 20, 20, 20]), cs, 102)!;
    expect(r).not.toBeNull();
    expect(r.longs.length).toBeGreaterThan(0); expect(r.shorts.length).toBeGreaterThan(0);
    expect(r.longs.every((c) => c.dist < 0 && c.side === 'long')).toBe(true);
    expect(r.shorts.every((c) => c.dist > 0 && c.side === 'short')).toBe(true);
    const sum = (l: { notional: number }[]) => l.reduce((a, c) => a + c.notional, 0);
    expect(sum(r.longs)).toBeGreaterThan(sum(r.shorts));
    expect(r.basis).toContain('OI');
  });
  it('drops a tranche whose liquidation price was already traded through', () => {
    // 10 new coins near 100.7 in hour 1; a later hour trades down to 89, through the 10x / 25x / 50x long liquidation prices
    const crash = [candle(0, 100, 100), candle(1, 100, 101), candle(2, 101, 95, 101, 89), candle(3, 95, 100), candle(4, 100, 100)];
    const calm = [candle(0, 100, 100), candle(1, 100, 101), candle(2, 101, 100, 101, 99.5), candle(3, 100, 100), candle(4, 100, 100)];
    const coins = [10, 10, 20, 20, 20, 20];
    const after = liqClusters(histOf(crash, coins), crash, 100)!;
    const before = liqClusters(histOf(calm, coins), calm, 100)!;
    expect(after.longs.filter((c) => c.price > 89)).toHaveLength(0);
    expect(before.longs.filter((c) => c.price > 89).length).toBeGreaterThan(0);
  });
  it('ignores OI that only moved with price (coins flat) and is null without history', () => {
    const cs = [candle(0, 100, 100), candle(1, 100, 110), candle(2, 110, 110), candle(3, 110, 110)];
    expect(liqClusters(histOf(cs, [10, 10, 10, 10, 10]), cs, 110)).toBeNull();
    expect(liqClusters([], cs, 110)).toBeNull();
    expect(liqClusters(histOf(cs.slice(0, 2), [1, 2, 3]), cs.slice(0, 2), 110)).toBeNull();
  });
});

describe('distribution score (추정)', () => {
  it('large-sell part: near-high sells as a share of all large flow, full at 50 %', () => {
    expect(largeSellScore({ buy: 500_000, sell: 500_000, sellNearHigh: 500_000 })).toBe(1);
    expect(largeSellScore({ buy: 750_000, sell: 250_000, sellNearHigh: 250_000 })).toBeCloseTo(0.5);
    expect(largeSellScore({ buy: 1_000_000, sell: 0, sellNearHigh: 0 })).toBe(0);
  });
  it('is unreadable while the large flow is too thin or absent', () => {
    expect(largeSellScore({ buy: 10_000, sell: 10_000, sellNearHigh: 10_000 })).toBeNull();
    expect(largeSellScore(null)).toBeNull();
  });
  it('OI part: the fall from the ~6 h peak, full at 5 %', () => {
    const h = Array.from({ length: 72 }, (_, i) => ({ t: i, v: i === 10 ? 100 : 98 }));
    expect(oiDropScore(h, 97.5)).toBeCloseTo(0.5);
    expect(oiDropScore(h, 90)).toBe(1);
    expect(oiDropScore(h, 100)).toBe(0);
    expect(oiDropScore(h.slice(0, 3), 90)).toBeNull(); expect(oiDropScore(h, null)).toBeNull();
  });
  it('weighs the two halves equally and rounds to 0–100', () => {
    const h = Array.from({ length: 72 }, (_, i) => ({ t: i, v: i === 10 ? 100 : 100 }));
    const d = distributionScore({ buy: 500_000, sell: 500_000, sellNearHigh: 500_000 }, h, 97.5);
    expect(d.parts.largeSell).toBe(1); expect(d.parts.oiDrop).toBeCloseTo(0.5);
    expect(d.score).toBe(75); expect(d.level).toBe('high');
  });
  it('counts a missing half as zero, and is unknown when both are missing', () => {
    expect(distributionScore({ buy: 500_000, sell: 500_000, sellNearHigh: 500_000 }, [], null).score).toBe(50);
    const none = distributionScore(null, [], null);
    expect(none.score).toBeNull(); expect(none.level).toBe('unknown');
  });
  it('levels: <30 낮음 · 30–59 주의 · ≥60 높음', () => {
    expect(distributionLevel(29)).toBe('low'); expect(distributionLevel(30)).toBe('watch'); expect(distributionLevel(59)).toBe('watch'); expect(distributionLevel(60)).toBe('high'); expect(distributionLevel(null)).toBe('unknown');
  });
});

describe('buildDriver', () => {
  it('always carries the 추정 label, and degrades per part when inputs are missing', () => {
    const d = buildDriver({ price: null, bids: new Map(), asks: new Map(), levels: [], m5: null, m15: null, hist: [], hourly: [], oiNow: null, large15: null });
    expect(d.label).toBe(DRIVER_LABEL); expect(d.label).toBe('추정');
    expect(d.sweep).toBeNull(); expect(d.liq).toBeNull(); expect(d.distribution.level).toBe('unknown');
    const ok = buildDriver({ price: 100, bids, asks, levels: [], m5: w(1, 0), m15: w(1, 0), hist: [], hourly: [], oiNow: null, large15: null });
    expect(ok.sweep).not.toBeNull(); expect(ok.label).toBe('추정');
  });
});
