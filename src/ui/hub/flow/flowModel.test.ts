import { describe, expect, it } from 'vitest';
import { buyShare, dedupRepeats, eventKey, depthScale, eventText, evictCandidate, fundingNote, searchUniverse, isFlowHash, levelRows, levelsText, parseAmount, parseLevels, pct, price, sparkPath, tone, until, usd, usdt, qty } from './flowModel';
import type { FlowEvent } from '../../../shared/flow-types';

describe('flowModel', () => {
  it('formats USDT amounts', () => {
    expect(usdt(1_234_567)).toBe('1.23M');
    expect(usdt(-1_234_567)).toBe('-1.23M');
    expect(usdt(1_500_000, true)).toBe('+1.50M');
    expect(usdt(45_600)).toBe('46K');
    expect(usdt(789)).toBe('789');
    expect(usdt(null)).toBe('—');
    expect(usd(20_500)).toBe('$20.5K'); expect(usd(1_234_567)).toBe('$1.23M'); expect(usd(825)).toBe('$825'); expect(usd(null)).toBe('—');
    expect(qty(825, 0.2908)).toBe('2.8K'); expect(qty(5, 0)).toBe('—');
  });
  it('formats prices and percentages', () => {
    expect(price(77257.6)).toBe('77,257.6');
    expect(price(0.2843)).toBe('0.2843');
    expect(price(0.00001234)).toBe('0.000012');
    expect(pct(0.0123)).toBe('+1.2%');
    expect(pct(-0.0005, 4)).toBe('-0.0500%');
    expect(pct(null)).toBe('—');
    expect(tone(-1)).toBe('neg'); expect(tone(0)).toBe(''); expect(tone(2)).toBe('pos');
  });
  it('counts down to funding', () => {
    expect(until(1_000 + 72 * 60_000, 1_000)).toBe('1시간 12분 뒤');
    expect(until(1_000 + 5 * 60_000, 1_000)).toBe('5분 뒤');
    expect(until(null, 0)).toBe('—');
  });
  it('buy share and hash', () => {
    expect(buyShare(3, 1)).toBe(0.75); expect(buyShare(0, 0)).toBe(0.5);
    expect(isFlowHash('#flow')).toBe(true); expect(isFlowHash('#entry')).toBe(false);
  });
  it('event text', () => {
    expect(eventText({ at: 0, kind: 'breakout', symbol: 'X', level: 0.29, price: 0.2912, net: null })).toBe('0.2900 돌파 · 현재 0.2912');
    expect(eventText({ at: 0, kind: 'flow-buy', symbol: 'X', level: 1e6, price: 1, net: 1_230_000 })).toBe('5분 순매수 +1.23M · 기준 1.00M');
  });
  it('levels: sorted high to low with distance', () => {
    const r = levelRows({ up: [0.3, 0.29], down: [0.27] }, 0.28);
    expect(r.map((x) => x.price)).toEqual([0.3, 0.29, 0.27]);
    expect(r[0]!.dist).toBeCloseTo(0.0714, 3);
    expect(r[2]!.dist!).toBeLessThan(0);
    expect(levelRows({ up: [1], down: [] }, null)[0]!.dist).toBeNull();
  });
  it('parses level and amount text', () => {
    expect(parseLevels('0.3, 0.29 0.3125;0.29')).toEqual([0.29, 0.3, 0.3125]);
    expect(parseLevels('')).toEqual([]);
    expect(parseLevels('0.3, abc')).toBeNull();
    expect(parseLevels('-1')).toBeNull();
    expect(parseAmount('1,000,000')).toBe(1_000_000); expect(parseAmount('1m')).toBe(1_000_000); expect(parseAmount('500K')).toBe(500_000);
    expect(parseAmount('x')).toBeNull(); expect(parseAmount('-5')).toBeNull();
    expect(levelsText([0.29, 0.3])).toBe('0.29, 0.3');
  });
  it('spark path and depth scale', () => {
    expect(sparkPath([1], 100, 20).d).toBe('');
    const s = sparkPath([1, 2, 3], 100, 20);
    expect(s.d.startsWith('M2.0 18.0')).toBe(true);
    expect(s.last).toEqual([98, 2]);
    const b = (bid: number, ask: number) => ({ pct: 0.01, bid, ask, bidQty: 0, askQty: 0, truncated: false });
    expect(depthScale([b(5, 9), b(20, 1)])).toBe(20);
    expect(depthScale([])).toBe(1);
  });
});

describe('flow v2 helpers', () => {
  it('searchUniverse ranks prefix matches first and caps the list', () => {
    const u = ['BTCUSDT', 'WBTCUSDT', 'BTCDOMUSDT', 'ETHUSDT'].map((symbol) => ({ symbol }));
    expect(searchUniverse(u, 'btc')).toEqual(['BTCDOMUSDT', 'BTCUSDT', 'WBTCUSDT']);
    expect(searchUniverse(u, '')).toEqual([]);
    expect(searchUniverse(u, 'usdt', 2)).toHaveLength(2);
  });
  it('evictCandidate drops the least recently viewed, never the current one', () => {
    expect(evictCandidate(['A', 'B', 'C'], ['B', 'A'], 'A')).toBe('C');
    expect(evictCandidate(['A', 'B', 'C'], ['C', 'B', 'A'], 'A')).toBe('C');
    expect(evictCandidate(['A'], [], 'A')).toBeNull();
  });
  it('fundingNote joins crowding facts and mentions the stall only when crowded', () => {
    expect(fundingNote({ rate: 0.0004, premium: 0.0004, side: 'long', stalled: true, priceChg1h: 0.001 })).toContain('가격 정체');
    expect(fundingNote({ rate: 0, premium: null, side: null, stalled: true, priceChg1h: 0 })).toBe('');
  });
});

describe('dedupRepeats / eventKey', () => {
  const ev = (at: number, level: number, px: number): FlowEvent => ({ at, kind: 'breakdown', symbol: 'ARIAUSDT', level, price: px, net: null });
  it('same level repeated → one row with the count, newest first; another level stays separate', () => {
    const list = [ev(5, 0.27, 0.2699), ev(4, 0.27, 0.2695), ev(3, 0.255, 0.254), ev(2, 0.27, 0.2698)].map((e) => ({ e, label: e.kind, key: eventKey(e) }));
    const r = dedupRepeats(list);
    expect(r.map((x) => [x.e.at, x.count])).toEqual([[5, 3], [3, 1]]);
  });
});
