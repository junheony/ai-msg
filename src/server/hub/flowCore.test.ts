import { describe, expect, it } from 'vitest';
import { Book, BUCKET_MS, changeOver, crossingKind, DEFAULT_FLOW_CONFIG, depthBands, FlowAgg, flowAlertStep, FlowConfigError, heatChips, levelCrossings, parseFlowConfig, Spark, WINDOW_MS } from './flowCore';

const T0 = 1_800_000_000_000 - (1_800_000_000_000 % 60_000); // a minute boundary

describe('FlowAgg', () => {
  it('sums taker buys and sells per window; buyerMaker means the aggressor sold', () => {
    const a = new FlowAgg();
    a.addTrade(T0 + 1_000, 100, false);
    a.addTrade(T0 + 2_000, 40, true);
    a.addTrade(T0 + 3_000, 0, true); // empty trade ignored
    const w = a.window(T0 + 5_000, WINDOW_MS.m1);
    expect(w).toEqual({ buy: 100, sell: 40, net: 60 });
  });
  it('windows are 1m / 5m / 1h wide and drop what is older', () => {
    const a = new FlowAgg();
    a.addTrade(T0, 10, false);                 // 4 min before `now`
    a.addTrade(T0 + 4 * 60_000 + 5_000, 7, false);
    const now = T0 + 4 * 60_000 + 6_000;
    expect(a.window(now, WINDOW_MS.m1).buy).toBe(7);
    expect(a.window(now, WINDOW_MS.m5).buy).toBe(17);
    expect(a.window(T0 + 61 * 60_000, WINDOW_MS.h1).buy).toBe(7);
  });
  it('klines fill what the stream has not seen, and a bucket is never counted from both sources', () => {
    const a = new FlowAgg();
    const asOf = T0 + 60_000;
    a.setKline(T0, 1000, 700, asOf); // 700 buy / 300 sell over the minute
    expect(a.window(asOf - 1, WINDOW_MS.m1)).toMatchObject({ buy: 700, sell: 300 });
    // live trades that overlap the same minute do not add on top: the larger source wins per minute
    a.addTrade(T0 + 1_000, 50, false);
    expect(a.window(asOf - 1, WINDOW_MS.m1).buy).toBe(700);
    // a minute the live stream saw more of than the kline takes the live values only
    a.addTrade(T0 + 2_000, 1500, false);
    expect(a.window(asOf - 1, WINDOW_MS.m1)).toMatchObject({ buy: 1550, sell: 0 });
  });
  it('D2: one big trade in the first 10 s of a minute is counted once, not once live and again in the kline spread', () => {
    const a = new FlowAgg();
    const asOf = T0 + 60_000;
    a.addTrade(T0 + 1_000, 600_000, false);
    a.setKline(T0, 600_000, 600_000, asOf);
    expect(a.window(asOf - 1, WINDOW_MS.m1)).toMatchObject({ buy: 600_000, sell: 0, net: 600_000 });
    expect(a.window(asOf - 1, WINDOW_MS.m5).buy).toBe(600_000);
  });
  it('a still-open minute is spread only over the part elapsed', () => {
    const a = new FlowAgg();
    a.setKline(T0, 300, 300, T0 + 30_000); // 3 buckets elapsed
    expect(a.window(T0 + 29_999, WINDOW_MS.m1).buy).toBeCloseTo(300, 9);
  });
  it('prune keeps the last hour and a bit', () => {
    const a = new FlowAgg();
    a.addTrade(T0, 5, false);
    a.prune(T0 + 3 * 3600_000);
    expect(a.window(T0 + 3600_000, WINDOW_MS.h1).buy).toBe(0);
    expect(a.liveSince).toBe(T0);
  });
});

describe('Spark', () => {
  it('one point per minute, carrying the last close through quiet minutes', () => {
    const s = new Spark();
    s.set(T0, 1); s.set(T0 + 60_000, 2); s.tick(T0 + 4 * 60_000 + 10, 5);
    expect(s.points(T0 + 4 * 60_000 + 20, 5)).toEqual([1, 2, 2, 2, 5]);
  });
  it('is empty before any price', () => { expect(new Spark().points(T0)).toEqual([]); });
});

describe('Book + depthBands', () => {
  const snap = { lastUpdateId: 100, bids: [['0.99', '10'], ['0.98', '20'], ['0.90', '5']] as [string, string][], asks: [['1.01', '10'], ['1.02', '20'], ['1.10', '5']] as [string, string][] };
  it('sums resting notional and coins inside ±1/2/5 % of the price', () => {
    const b = new Book(); b.applySnapshot(snap);
    const [p1, p2, p5] = depthBands(b, 1);
    expect(p1).toMatchObject({ pct: 0.01, bidQty: 10, askQty: 10 });
    expect(p1!.bid).toBeCloseTo(9.9, 9); expect(p1!.ask).toBeCloseTo(10.1, 9);
    expect(p2).toMatchObject({ bidQty: 30, askQty: 30 });
    expect(p5).toMatchObject({ bidQty: 30, askQty: 30 }); // 0.90 / 1.10 are 10 % away
  });
  it('flags a band as truncated when the book ends inside it', () => {
    const b = new Book();
    b.applySnapshot({ lastUpdateId: 1, bids: [['0.995', '10'], ['0.985', '10']], asks: [['1.005', '10'], ['1.04', '10']] });
    expect(depthBands(b, 1).map((x) => x.truncated)).toEqual([false, true, true]); // bids end at 0.985: that is past ±1 % but inside ±2 % and ±5 %
  });
  it('is not truncated when the book reaches past the band', () => {
    const b = new Book(); b.applySnapshot(snap);
    const [, , p5] = depthBands(b, 1);
    expect(p5!.truncated).toBe(false); // 0.90 ≤ 0.95 and 1.10 ≥ 1.05
  });
  it('syncs diffs like Binance documents: drop old, first spans the snapshot, then pu chains', () => {
    const b = new Book(); b.applySnapshot(snap);
    expect(b.applyDiff({ U: 50, u: 99, pu: 49, b: [['0.5', '1']], a: [] })).toBe('stale');
    expect(b.bids.has(0.5)).toBe(false);
    expect(b.applyDiff({ U: 99, u: 105, pu: 90, b: [['0.99', '0'], ['0.97', '4']], a: [['1.01', '12']] })).toBe('ok');
    expect(b.bids.has(0.99)).toBe(false); expect(b.bids.get(0.97)).toBe(4); expect(b.asks.get(1.01)).toBe(12);
    expect(b.applyDiff({ U: 106, u: 110, pu: 105, b: [], a: [['1.02', '0']] })).toBe('ok');
    expect(b.asks.has(1.02)).toBe(false);
    expect(b.applyDiff({ U: 120, u: 125, pu: 111, b: [], a: [] })).toBe('gap'); // pu does not chain
    expect(b.synced).toBe(false);
  });
  it('a first diff that starts after the snapshot is a gap (snapshot too old)', () => {
    const b = new Book(); b.applySnapshot(snap);
    expect(b.applyDiff({ U: 150, u: 160, pu: 149, b: [], a: [] })).toBe('gap');
  });
  it('ignores diffs before any snapshot', () => {
    expect(new Book().applyDiff({ U: 1, u: 2, pu: 0, b: [], a: [] })).toBe('stale');
  });
});

describe('levelCrossings', () => {
  const L = [0.27, 0.29, 0.3];
  it('upward crossings are 돌파, downward are 이탈, in travel order', () => {
    expect(levelCrossings(0.28, 0.301, L)).toEqual([{ level: 0.29, dir: 'up' }, { level: 0.3, dir: 'up' }]);
    expect(levelCrossings(0.301, 0.28, L)).toEqual([{ level: 0.3, dir: 'down' }, { level: 0.29, dir: 'down' }]);
    expect(crossingKind('up')).toBe('breakout'); expect(crossingKind('down')).toBe('breakdown');
  });
  it('touching from below counts as a break up, sitting on a level then dropping is a break down, no move is nothing', () => {
    expect(levelCrossings(0.289, 0.29, L)).toEqual([{ level: 0.29, dir: 'up' }]);
    expect(levelCrossings(0.29, 0.2899, L)).toEqual([{ level: 0.29, dir: 'down' }]);
    expect(levelCrossings(0.29, 0.29, L)).toEqual([]);
    expect(levelCrossings(0.28, 0.285, L)).toEqual([]);
  });
});

describe('flowAlertStep', () => {
  const fresh = { over: 0 as const, firedAt: 0 };
  it('fires once on entering the zone, not on every tick', () => {
    const a = flowAlertStep(fresh, 1_200_000, 1_000_000, 1000);
    expect(a.fire).toBe('flow-buy');
    expect(flowAlertStep(a.state, 1_500_000, 1_000_000, 2000).fire).toBeNull();
  });
  it('is symmetric for sells and fires at once when the side flips', () => {
    const a = flowAlertStep(fresh, -1_000_000, 1_000_000, 1000);
    expect(a.fire).toBe('flow-sell');
    expect(flowAlertStep(a.state, 1_000_000, 1_000_000, 2000).fire).toBe('flow-buy');
  });
  it('re-arms below 80 % of the threshold, and waits the cooldown to repeat on the same side', () => {
    let s = flowAlertStep(fresh, 2_000_000, 1_000_000, 1000).state;
    s = flowAlertStep(s, 900_000, 1_000_000, 2000).state; // between 80 % and 100 %: still armed-off
    expect(s.over).toBe(1);
    s = flowAlertStep(s, 100_000, 1_000_000, 3000).state;
    expect(s.over).toBe(0);
    expect(flowAlertStep(s, 1_100_000, 1_000_000, 4000).fire).toBeNull();              // inside the 5 min cooldown
    expect(flowAlertStep(s, 1_100_000, 1_000_000, 1000 + 5 * 60_000).fire).toBe('flow-buy');
  });
  it('a zero threshold turns the alert off', () => { expect(flowAlertStep(fresh, 9e9, 0, 1).fire).toBeNull(); });
});

describe('heatChips / changeOver', () => {
  it('names OI jumps, high funding and a thin book in plain numbers, and stays quiet otherwise', () => {
    expect(heatChips({ oi1h: 0.08, oi24h: 0.1, funding: 0.0007, depth1: { bid: 50_000, ask: 900_000 } }).map((c) => c.key)).toEqual(['oi', 'funding', 'depth']);
    expect(heatChips({ oi1h: 0.01, oi24h: 0.02, funding: 0.0001, depth1: { bid: 500_000, ask: 600_000 } })).toEqual([]);
    expect(heatChips({ oi1h: null, oi24h: null, funding: null, depth1: null })).toEqual([]);
    expect(heatChips({ oi1h: 0.08, oi24h: null, funding: null, depth1: null })[0]!.label).toBe('OI 1시간 +8.0%');
  });
  it('OI change against an hour / day ago, null when the history does not reach', () => {
    const h = [{ t: 0, v: 100 }, { t: 3600_000, v: 110 }, { t: 7200_000, v: 120 }];
    expect(changeOver(h, 132, 7200_000, 3600_000)).toBeCloseTo(0.2, 9);
    expect(changeOver(h, 132, 7200_000, 24 * 3600_000)).toBeNull();
    expect(changeOver([], 1, 1, 1)).toBeNull();
  });
});

describe('parseFlowConfig', () => {
  it('the default is ARIAUSDT with the owner’s levels and a 1,000,000 flow threshold', () => {
    const s = DEFAULT_FLOW_CONFIG.symbols[0]!;
    expect(s).toEqual({ symbol: 'ARIAUSDT', up: [0.29, 0.3, 0.3125, 0.33], down: [0.27, 0.255, 0.245], flowThreshold: 1_000_000 });
    expect(parseFlowConfig(DEFAULT_FLOW_CONFIG).symbols[0]!.down).toEqual([0.245, 0.255, 0.27]); // stored sorted
  });
  it('upper-cases, adds USDT to a bare coin, de-duplicates and accepts numeric strings', () => {
    const c = parseFlowConfig({ symbols: [{ symbol: 'aria', up: ['0.3'], down: [], flowThreshold: '500000' }, { symbol: 'ARIAUSDT', up: [], down: [], flowThreshold: 1 }, { symbol: 'btcusdt', flowThreshold: 0 }] });
    expect(c.symbols.map((s) => s.symbol)).toEqual(['ARIAUSDT', 'BTCUSDT']);
    expect(c.symbols[0]).toMatchObject({ up: [0.3], flowThreshold: 500000 });
    expect(c.symbols[1]).toMatchObject({ up: [], down: [] });
  });
  it.each([
    [{}], [{ symbols: [] }], [{ symbols: [{ symbol: 'A/B', flowThreshold: 1 }] }], [{ symbols: [{ symbol: 'X', flowThreshold: 1 }] }],
    [{ symbols: [{ symbol: 'ARIAUSDT', up: [-1], flowThreshold: 1 }] }], [{ symbols: [{ symbol: 'ARIAUSDT', up: ['x'], flowThreshold: 1 }] }],
    [{ symbols: [{ symbol: 'ARIAUSDT', flowThreshold: -5 }] }], [{ symbols: [{ symbol: 'ARIAUSDT', flowThreshold: 'a' }] }],
    [{ symbols: [{ symbol: 'ARIAUSDT', up: Array.from({ length: 13 }, (_, i) => i + 1), flowThreshold: 1 }] }],
    [{ symbols: Array.from({ length: 7 }, (_, i) => ({ symbol: `C${i}USDT`, flowThreshold: 1 })) }],
  ])('rejects %j', (body) => { expect(() => parseFlowConfig(body)).toThrow(FlowConfigError); });
});

it('bucket size is 10 s', () => { expect(BUCKET_MS).toBe(10_000); });

describe('Spark.at', () => {
  it('returns the close of the minute, carries a quiet minute, and null before data', () => {
    const s = new Spark();
    s.set(T0, 5); s.set(T0 + 3 * 60_000, 7);
    expect(s.at(T0 + 30_000)).toBe(5);
    expect(s.at(T0 + 2 * 60_000 + 10)).toBe(5);
    expect(s.at(T0 + 3 * 60_000)).toBe(7);
    expect(s.at(T0 - 60_000)).toBeNull();
    expect(s.at(T0 + 40 * 60_000)).toBeNull(); // too long without a close to guess
  });
  it('keeps over two hours of closes for the 1h OI-vs-price window', () => {
    const s = new Spark();
    for (let i = 0; i < 125; i++) s.set(T0 + i * 60_000, i);
    s.points(T0 + 124 * 60_000);
    expect(s.at(T0 + 64 * 60_000)).toBe(64);
  });
});
