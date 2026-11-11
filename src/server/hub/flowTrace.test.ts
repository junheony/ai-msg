import { describe, expect, it } from 'vitest';
import {
  buildLevels, classifyOiPrice, clusterLevels, detectWalls, flowWeakness, fundingCrowding, LargeTrades, oiPriceRows, profitZone, rTargets, spotCandidates, spotFlag, swingPoints, volumeNodes, WallTracker, type Candle,
} from './flowTrace';

const T = 1_700_000_000_000, MIN = 60_000;
const w = (buy: number, sell: number) => ({ buy, sell, net: buy - sell });

describe('classifyOiPrice', () => {
  it('maps the four price × OI quadrants', () => {
    expect(classifyOiPrice(0.01, -0.02)).toBe('short-cover');
    expect(classifyOiPrice(0.01, 0.02)).toBe('new-long');
    expect(classifyOiPrice(-0.01, 0.02)).toBe('new-short');
    expect(classifyOiPrice(-0.01, -0.02)).toBe('long-liq');
  });
  it('calls a move inside the dead band flat, and a missing side null', () => {
    expect(classifyOiPrice(0.0001, 0.05)).toBe('flat');
    expect(classifyOiPrice(0.02, 0.0005)).toBe('flat');
    expect(classifyOiPrice(null, 0.1)).toBeNull();
    expect(classifyOiPrice(0.1, null)).toBeNull();
  });
});

describe('oiPriceRows', () => {
  const hist = [{ t: T - 70 * MIN, v: 100 }, { t: T - 60 * MIN, v: 100 }, { t: T - 20 * MIN, v: 110 }, { t: T - 15 * MIN, v: 112 }, { t: T - 5 * MIN, v: 108 }];
  const priceAt = (t: number) => (t <= T - 60 * MIN ? 1 : t <= T - 15 * MIN ? 1.1 : 1.2);
  it('measures OI and price over the same span from the newest reference at or before the window', () => {
    const rows = oiPriceRows(hist, 105, 1.3, priceAt, T);
    const by = Object.fromEntries(rows.map((r) => [r.window, r]));
    expect(by['5m']!.oi).toBeCloseTo(105 / 108 - 1);
    expect(by['5m']!.price).toBeCloseTo(1.3 / 1.2 - 1);
    expect(by['5m']!.kind).toBe('short-cover');
    expect(by['15m']!.spanMin).toBe(15); expect(by['15m']!.oi).toBeCloseTo(105 / 112 - 1);
    expect(by['1h']!.spanMin).toBe(60);
    expect(by['1h']!.oi).toBeCloseTo(0.05); expect(by['1h']!.price).toBeCloseTo(0.3); expect(by['1h']!.kind).toBe('new-long');
  });
  it('is null where the history does not reach back or OI is unknown', () => {
    expect(oiPriceRows([{ t: T - 2 * MIN, v: 100 }], 105, 1.3, priceAt, T).every((r) => r.kind === null && r.oi === null)).toBe(true);
    expect(oiPriceRows(hist, null, 1.3, priceAt, T).every((r) => r.kind === null)).toBe(true);
    expect(oiPriceRows([], 105, 1.3, priceAt, T)[0]!.spanMin).toBeNull();
  });
});

describe('spotFlag', () => {
  it('is n/a with no spot market', () => { expect(spotFlag(w(100, 10), null)).toBe('n/a'); });
  it('spot-led: spot buys as hard or harder, or futures sit still', () => {
    expect(spotFlag(w(100, 90), w(300, 100))).toBe('spot-led');
    expect(spotFlag(w(100, 95), w(80, 20))).toBe('spot-led');
  });
  it('futures-only: futures move while spot is flat or opposite', () => {
    expect(spotFlag(w(300, 100), w(100, 98))).toBe('futures-only');
    expect(spotFlag(w(300, 100), w(10, 100))).toBe('futures-only');
  });
  it('both: same direction, futures stronger; quiet: neither moves', () => {
    expect(spotFlag(w(400, 100), w(130, 100))).toBe('both');
    expect(spotFlag(w(100, 95), w(100, 99))).toBe('quiet');
  });
  it('tries the unprefixed spot name for 1000× futures', () => {
    expect(spotCandidates('1000PEPEUSDT')).toEqual(['1000PEPEUSDT', 'PEPEUSDT']);
    expect(spotCandidates('ARIAUSDT')).toEqual(['ARIAUSDT']);
  });
});

/** A book of `n` levels around 100 (bids below, asks above), 1 USDT-lot of ~10k each. */
const mkBook = (extra: Record<number, number> = {}, side: 'bid' | 'ask' = 'bid') => {
  const m = new Map<number, number>();
  for (let i = 1; i <= 20; i++) m.set(side === 'bid' ? 100 - i * 0.1 : 100 + i * 0.1, 100);
  for (const [p, q] of Object.entries(extra)) m.set(Number(p), q);
  return m;
};
describe('detectWalls', () => {
  it('finds levels far above the median and ignores an ordinary book', () => {
    expect(detectWalls(mkBook(), 'bid', 100)).toEqual([]);
    const ws = detectWalls(mkBook({ 98.5: 5000 }), 'bid', 100);
    expect(ws.map((x) => x.price)).toEqual([98.5]);
  });
  it('needs enough levels to call anything a wall, and ignores levels past 5 %', () => {
    expect(detectWalls(new Map([[99, 9999], [98, 1]]), 'bid', 100)).toEqual([]);
    expect(detectWalls(mkBook({ 90: 99999 }), 'bid', 100)).toEqual([]);
  });
  it('keeps a tracked wall through a size wobble down to 60 % of the bar', () => {
    const b = mkBook({ 98.5: 5000 });
    const bar = detectWalls(b, 'bid', 100)[0]!.notional;
    b.set(98.5, 5000 * 0.12);
    expect(detectWalls(b, 'bid', 100)).toEqual([]);
    expect(detectWalls(b, 'bid', 100, new Set([98.5])).length).toBe(1);
    expect(bar).toBeGreaterThan(0);
  });
});

describe('WallTracker', () => {
  const bidsWith = (q: number) => mkBook(q ? { 98.5: q } : {});
  const asks = mkBook({}, 'ask');
  it('records walls silently on the first update, then reports a new one', () => {
    const t = new WallTracker();
    t.update(bidsWith(5000), asks, 100, T);
    expect(t.events).toEqual([]);
    expect(t.walls(100, T)[0]!.price).toBe(98.5);
    const u = new WallTracker();
    u.update(bidsWith(0), asks, 100, T);
    u.update(bidsWith(5000), asks, 100, T + 1000);
    expect(u.events[0]).toMatchObject({ kind: 'appear', side: 'bid', price: 98.5 });
  });
  it('a wall gone within 90 s with the price still away is a spoof-suspect pull', () => {
    const t = new WallTracker();
    t.update(bidsWith(0), asks, 100, T);
    t.update(bidsWith(5000), asks, 100, T + 1000);
    t.update(bidsWith(0), asks, 100.2, T + 40_000);
    expect(t.events[0]).toMatchObject({ kind: 'pull', spoof: true, price: 98.5 });
    expect(t.walls(100.2, T + 40_000)).toEqual([]);
  });
  it('a long-standing wall that goes while the price is still away is a pull but not a spoof flag', () => {
    const t = new WallTracker();
    t.update(bidsWith(5000), asks, 100, T);
    t.update(bidsWith(0), asks, 100, T + 5 * MIN);
    expect(t.events[0]).toMatchObject({ kind: 'pull', spoof: false });
  });
  it('a wall gone after the price reached it was eaten by real trades', () => {
    const t = new WallTracker();
    t.update(bidsWith(5000), asks, 100, T);
    t.update(bidsWith(0), asks, 98.5, T + 30_000);
    expect(t.events[0]).toMatchObject({ kind: 'eaten', spoof: false });
  });
  it('the same price filling again within 2 min is a refill (counted), later it is a fresh wall', () => {
    const t = new WallTracker();
    t.update(bidsWith(5000), asks, 100, T);
    t.update(bidsWith(0), asks, 100, T + 30_000);
    t.update(bidsWith(5000), asks, 100, T + 60_000);
    expect(t.events[0]).toMatchObject({ kind: 'refill', refills: 1, price: 98.5 });
    expect(t.walls(100, T + 60_000)[0]).toMatchObject({ state: 'refilled', refills: 1 });
    t.update(bidsWith(0), asks, 100, T + 90_000);
    t.update(bidsWith(5000), asks, 100, T + 90_000 + 5 * MIN);
    expect(t.events[0]).toMatchObject({ kind: 'appear' });
  });
  it('says nothing about a wall that fell outside the book it holds', () => {
    const t = new WallTracker();
    t.update(bidsWith(5000), asks, 100, T);
    const shallow = new Map<number, number>(); for (let i = 1; i <= 12; i++) shallow.set(99 - i * 0.01, 100);
    t.update(shallow, asks, 100, T + 10_000);
    expect(t.events).toEqual([]);
  });
});

describe('LargeTrades', () => {
  const fill = (lt: LargeTrades, n: number, big: { q: number; m: boolean; p?: number }[] = []) => {
    for (let i = 0; i < n; i++) lt.add(T - 20 * MIN + i * 1000, 10, 100 + (i % 10), i % 2 === 0);
    for (const [i, b] of big.entries()) lt.add(T - 60_000 + i * 1000, b.p ?? 10, b.q, b.m);
  };
  it('has no threshold until the symbol has enough of its own trades', () => {
    const lt = new LargeTrades(); fill(lt, 50);
    expect(lt.summary(T, 11, 9)).toMatchObject({ threshold: null, sample: 50 });
  });
  it('sets the cut at the symbol\'s own top percentile, but never below the $20,000 floor', () => {
    const small = new LargeTrades(), big = new LargeTrades();
    fill(small, 300); for (let i = 0; i < 300; i++) big.add(T - 20 * MIN + i * 1000, 10, 1_000_000 + i * 1000, i % 2 === 0);
    expect(small.threshold(T).value!).toBe(20_000);
    expect(big.threshold(T).value!).toBeGreaterThan(1_000_000);
  });
  it('sums large buys and sells per window and breaks out sells near the high', () => {
    const lt = new LargeTrades(); fill(lt, 300, [{ q: 25_000, m: false, p: 10 }, { q: 28_000, m: true, p: 10.9 }, { q: 27_000, m: true, p: 9 }]);
    const s = lt.summary(T, 11, 8.5);
    expect(s.threshold).not.toBeNull();
    expect(s.m5.buy).toBe(25_000); expect(s.m5.sell).toBe(55_000);
    expect(s.m5.sellNearHigh).toBe(28_000); expect(s.m5.buyCount).toBe(1); expect(s.m5.sellCount).toBe(2);
    expect(s.recent[0]).toMatchObject({ side: 'sell', quote: 27_000, nearHigh: false });
    expect(s.recent.find((r) => r.quote === 28_000)!.nearHigh).toBe(true);
  });
  it('never calls a print under the $20,000 floor large, even when it is the tape\'s top 1 %', () => {
    const lt = new LargeTrades(); fill(lt, 300, [{ q: 1700, m: false }, { q: 19_999, m: true }, { q: 20_000, m: true }]);
    expect(lt.threshold(T).value).toBe(20_000);
    const s = lt.summary(T, 11, 9);
    expect(s.m5.buyCount).toBe(0); expect(s.m5.sell).toBe(20_000); expect(s.recent).toHaveLength(1);
  });
  it('uses the tape\'s own top 1 % once that is above the floor', () => {
    const lt = new LargeTrades(); for (let i = 0; i < 300; i++) lt.add(T - 20 * MIN + i * 1000, 10, 100_000 + i * 100, i % 2 === 0);
    expect(lt.threshold(T).value!).toBeGreaterThan(120_000);
  });
  it('sums same-millisecond same-taker-side aggTrades before comparing, but not opposite sides or other ms', () => {
    const lt = new LargeTrades(); fill(lt, 300);
    const t = T - 30_000;
    lt.add(t, 0.29, 9000, false); lt.add(t, 0.29, 7000, false); lt.add(t, 0.29, 5000, true); lt.add(t + 1, 0.29, 9000, false);
    const s = lt.summary(T, 11, 9);
    expect(s.m5.buy).toBe(0); expect(s.m5.buyCount).toBe(0);
    const u = new LargeTrades(); fill(u, 300);
    u.add(t, 0.29, 9000, false); u.add(t, 0.29, 5000, true); u.add(t, 0.29, 7000, false); u.add(t, 0.29, 6000, false); // 22,000 buy in one ms → large
    const s2 = u.summary(T, 11, 9);
    expect(s2.m5.buy).toBe(22_000); expect(s2.m5.buyCount).toBe(1); expect(s2.m5.sellCount).toBe(0);
  });
  it('keeps a window boundary: a large trade 10 minutes ago is in the 15m sum only', () => {
    const lt = new LargeTrades(); fill(lt, 300); lt.add(T - 10 * MIN, 10, 29_000, false);
    const s = lt.summary(T, 11, 8); expect(s.m5.buy).toBe(0); expect(s.m15.buy).toBe(29_000);
  });
});

describe('fundingCrowding', () => {
  it('flags high funding with a stalled price (the ARIA +0.044 % pattern)', () => {
    expect(fundingCrowding(0.00044, 0.2999, 0.2995, 0.002)).toMatchObject({ side: 'long', stalled: true });
    expect(fundingCrowding(0.00044, 0.3, 0.2995, 0.04).stalled).toBe(false);
    expect(fundingCrowding(0.00044, 0.3, 0.2995, -0.01).stalled).toBe(true);
  });
  it('is not crowded at normal funding, and mirrors for shorts', () => {
    expect(fundingCrowding(0.0001, 1, 1, 0)).toMatchObject({ side: null, stalled: false });
    expect(fundingCrowding(-0.0005, 1, 1, 0.001)).toMatchObject({ side: 'short', stalled: true });
    expect(fundingCrowding(-0.0005, 1, 1, -0.03).stalled).toBe(false);
  });
  it('computes the premium and tolerates missing data', () => {
    expect(fundingCrowding(0.0004, 1.002, 1, 0).premium).toBeCloseTo(0.002);
    expect(fundingCrowding(null, null, null, null)).toEqual({ rate: null, premium: null, side: null, stalled: false, priceChg1h: null });
  });
});

const candle = (i: number, h: number, l: number, q = 1000): Candle => ({ t: T + i * 3_600_000, o: (h + l) / 2, h, l, c: (h + l) / 2, q });
describe('targets', () => {
  it('finds swing highs and lows as pivots', () => {
    const cs = [1, 2, 3, 5, 3, 2, 1, 2, 3, 4, 3, 2].map((h, i) => candle(i, h, h - 1));
    const sw = swingPoints(cs, 2);
    expect(sw.highs).toEqual([5, 4]); expect(sw.lows).toContain(0);
  });
  it('clusters nearby levels', () => {
    expect(clusterLevels([100, 100.2, 105, 110, 110.3]).length).toBe(3);
  });
  it('puts high-volume nodes where the volume is, in every price range', () => {
    const cs: Candle[] = [];
    for (let i = 0; i < 60; i++) cs.push(candle(i, 101 + (i % 3) * 0.2, 99, 100_000)); // heavy near 100
    for (let i = 60; i < 100; i++) cs.push(candle(i, 150 - (i % 5), 120 + (i % 7), 1_000));
    const nodes = volumeNodes(cs);
    expect(nodes.length).toBeGreaterThan(0);
    expect(Math.abs(nodes[0]!.price - 100)).toBeLessThan(4);
    expect(volumeNodes(cs.slice(0, 3))).toEqual([]);
    // a small cap priced at 0.0001 works the same
    const tiny = cs.map((c) => ({ ...c, o: c.o / 1e6, h: c.h / 1e6, l: c.l / 1e6, c: c.c / 1e6 }));
    expect(Math.abs(volumeNodes(tiny)[0]!.price * 1e6 - 100)).toBeLessThan(4);
  });
  it('computes 1.5R / 2R / 3R for a long and a short, and nothing for a zero-risk or missing plan', () => {
    const l = rTargets(100, 90)!;
    expect(l.dir).toBe('long'); expect(l.r.map((x) => x.price)).toEqual([115, 120, 130]);
    const s = rTargets(100, 110)!;
    expect(s.dir).toBe('short'); expect(s.r.map((x) => x.price)).toEqual([85, 80, 70]);
    expect(rTargets(100, 100)).toBeNull(); expect(rTargets(undefined, 90)).toBeNull(); expect(rTargets(100, undefined)).toBeNull();
  });
  it('builds levels on both sides of the price, including R levels for a plan', () => {
    const hourly = [1, 2, 3, 4, 5, 4, 3, 2, 3, 4, 3, 2, 1, 2, 3, 4, 3, 2, 1, 2, 3, 2, 1].map((h, i) => candle(i, 100 + h, 98 + h));
    const lv = buildLevels({ price: 102, hourly, daily: [], entry: 102, stop: 100 });
    expect(lv.some((l) => l.kind === 'swing' && l.side === 'up')).toBe(true);
    expect(lv.some((l) => l.kind === 'swing' && l.side === 'down')).toBe(true);
    expect(lv.filter((l) => l.kind === 'r').map((l) => l.label)).toEqual(['3R', '2R', '1.5R']);
    expect(buildLevels({ price: null, hourly, daily: [] })).toEqual([]);
  });
});

describe('flowWeakness', () => {
  const calm = { net5: 500_000, net1h: 6_000_000, oi15: 0.01, large15: { buy: 100, sell: 0, sellNearHigh: 0, buyNearLow: 0 } };
  it('is quiet while the flow holds', () => {
    expect(flowWeakness('long', calm)).toMatchObject({ score: 0, active: false });
  });
  it('one signal is not enough; two make a partial-profit call', () => {
    expect(flowWeakness('long', { ...calm, net5: 10_000 })).toMatchObject({ score: 1, active: false });
    const two = flowWeakness('long', { ...calm, net5: 10_000, oi15: -0.01 });
    expect(two).toMatchObject({ score: 2, active: true });
    expect(two.signals.filter((s) => s.on).map((s) => s.key)).toEqual(['net', 'oi']);
  });
  it('counts large sells near the high once they are half the large buys', () => {
    const x = flowWeakness('long', { ...calm, oi15: -0.01, large15: { buy: 1000, sell: 600, sellNearHigh: 600, buyNearLow: 0 } });
    expect(x.signals.find((s) => s.key === 'large')!.on).toBe(true);
    expect(x.active).toBe(true);
    expect(flowWeakness('long', { ...calm, large15: { buy: 1000, sell: 100, sellNearHigh: 100, buyNearLow: 0 } }).signals.find((s) => s.key === 'large')!.on).toBe(false);
  });
  it('mirrors for a short and treats missing OI / large data as off', () => {
    const s = flowWeakness('short', { net5: -10_000, net1h: -6_000_000, oi15: -0.01, large15: null });
    expect(s).toMatchObject({ score: 2, active: true });
    expect(flowWeakness('long', { net5: 1, net1h: -5, oi15: null, large15: null }).signals.map((g) => g.on)).toEqual([false, false, false]);
    expect(flowWeakness('long', { net5: -1, net1h: -5, oi15: null, large15: null }).signals.map((g) => g.on)).toEqual([true, false, false]);
  });
  it('suggests the zone from the price to the nearest level ahead only while active', () => {
    const lv = [{ id: 'a', price: 110, lo: 109, hi: 111, kind: 'swing' as const, side: 'up' as const, label: '이전 고점' }, { id: 'b', price: 105, lo: 104, hi: 106, kind: 'hvn' as const, side: 'up' as const, label: '' }];
    expect(profitZone('long', 100, lv, true)).toEqual({ lo: 100, hi: 105 });
    expect(profitZone('long', 100, lv, false)).toBeNull();
    expect(profitZone('long', 100, [], true)).toEqual({ lo: 100, hi: 101 });
    expect(profitZone('short', 100, [{ ...lv[0]!, price: 95 }], true)).toEqual({ lo: 95, hi: 100 });
  });
});
