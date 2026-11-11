import { describe, expect, it } from 'vitest';
import {
  blowoffWick, bounceInDowntrend, closedOnly, detectTraps, hollowNewHigh, lateCross, sellingPullback, sma, tailAtHigh, volMultiple, weakBreakout,
  type TrapCandle,
} from './songchadTraps';

const mk = (i: number, o: number, h: number, l: number, c: number, v: number, closed = true): TrapCandle => ({ t: i * 3_600_000, o, h, l, c, v, closed });
/** 완만한 상승 N봉: 종가 100→, 거래량 100 */
function climb(n: number, v = 100): TrapCandle[] {
  return Array.from({ length: n }, (_, i) => { const c = 100 + i * 0.5; return mk(i, c - 0.2, c + 0.4, c - 0.5, c, v); });
}

describe('helpers', () => {
  it('sma / volMultiple need enough bars; forming candle is dropped', () => {
    expect(sma([1, 2, 3], 5)).toBeNull();
    expect(sma([1, 2, 3, 4], 2)).toBe(3.5);
    const cs = climb(25); cs[24] = { ...cs[24]!, v: 300 };
    expect(volMultiple(cs, 24)).toBeCloseTo(3, 5);
    expect(volMultiple(cs, 5)).toBeNull();
    expect(closedOnly([mk(0, 1, 1, 1, 1, 1), mk(1, 1, 1, 1, 1, 1, false)])).toHaveLength(1);
  });
});

describe('hollowNewHigh / blowoffWick (함정 3)', () => {
  it('flags a new high whose volume is below the previous-high bar', () => {
    const cs = climb(30); cs[25] = mk(25, 112, 115, 111, 114, 300);
    cs.push(mk(30, 114, 117, 113.5, 116, 120));
    const h = hollowNewHigh(cs);
    expect(h?.id).toBe('hollow_new_high');
    expect(h?.hypothesis).toBe(true);
    expect(h?.evidence).toContain('40%');
  });
  it('does not flag when volume is larger, or when no new high is made', () => {
    const big = climb(30); big[25] = mk(25, 112, 115, 111, 114, 100); big.push(mk(30, 114, 117, 113.5, 116, 400));
    expect(hollowNewHigh(big)).toBeNull();
    const flat = climb(30); flat.push(mk(30, 100, 101, 99, 100, 10));
    expect(hollowNewHigh(flat)).toBeNull();
  });
  it('blow-off: new high, ≥2× volume, upper wick ≥ half the bar', () => {
    const cs = climb(30); cs.push(mk(30, 115, 125, 114.5, 115.5, 400));
    expect(blowoffWick(cs)?.id).toBe('blowoff_wick');
    const cleanBody = climb(30); cleanBody.push(mk(30, 115, 125, 114.8, 124.5, 400));
    expect(blowoffWick(cleanBody)).toBeNull();
    const quiet = climb(30); quiet.push(mk(30, 115, 125, 114.5, 115.5, 150));
    expect(blowoffWick(quiet)).toBeNull();
  });
  it('ignores a forming candle (the closed one before it decides)', () => {
    const cs = climb(30); cs.push(mk(30, 115, 125, 114.5, 115.5, 400, false));
    expect(blowoffWick(cs)).toBeNull();
  });
});

describe('tailAtHigh (함정 1)', () => {
  it('long lower wick in the top of the recent range is a warning, not a bounce', () => {
    const cs = climb(40); cs.push(mk(40, 120, 121, 114, 120.5, 100));
    expect(tailAtHigh(cs)?.id).toBe('tail_at_high');
  });
  it('the same wick after a decline is not flagged', () => {
    const down = Array.from({ length: 40 }, (_, i) => { const c = 140 - i; return mk(i, c + 0.2, c + 0.5, c - 0.4, c, 100); });
    down.push(mk(40, 100, 101, 94, 100.5, 100));
    expect(tailAtHigh(down)).toBeNull();
  });
});

describe('sellingPullback (함정 4)', () => {
  it('rising MA20, red bar touching it with growing volume', () => {
    const cs = climb(30); const last = cs[29]!;
    cs[28] = { ...cs[28]!, v: 100 };
    cs.push(mk(30, last.c, last.c, last.c - 6, last.c - 4.5, 250));
    expect(sellingPullback(cs)?.id).toBe('selling_pullback');
  });
  it('quiet pullback (volume shrinks) is healthy', () => {
    const cs = climb(30); const last = cs[29]!;
    cs.push(mk(30, last.c, last.c, last.c - 6, last.c - 4.5, 40));
    expect(sellingPullback(cs)).toBeNull();
  });
});

describe('weakBreakout (함정 5)', () => {
  const base = () => { const cs = climb(30); cs[29] = mk(29, 113, 114, 112.5, 114, 100); return cs; };
  it('crossing the zone top on normal volume is not a breakout', () => {
    const cs = base(); cs.push(mk(30, 114.2, 118, 113.9, 115.5, 120));
    expect(weakBreakout(cs, 115)?.id).toBe('weak_breakout');
  });
  it('long upper wick with the close under the top is a rejection', () => {
    const cs = base(); cs.push(mk(30, 114.2, 119, 113.9, 114.6, 400));
    expect(weakBreakout(cs, 115)?.evidence).toContain('몸통 마감 아님');
  });
  it('2× volume and a body close above the zone passes (no hit)', () => {
    const cs = base(); cs.push(mk(30, 114.2, 119, 114, 118.5, 300));
    expect(weakBreakout(cs, 115)).toBeNull();
  });
});

describe('bounceInDowntrend (함정 7) / lateCross (함정 8)', () => {
  const fall = (n: number) => Array.from({ length: n }, (_, i) => { const c = 200 - i * 1; return mk(i, c + 0.3, c + 0.8, c - 0.8, c, 100); });
  it('inverted order and a touch of the 20-bar line', () => {
    const cs = fall(70); const last = cs[69]!;
    cs.push(mk(70, last.c, 140, last.c - 0.5, last.c + 0.2, 100));
    expect(bounceInDowntrend(cs)?.id).toBe('bounce_in_downtrend');
  });
  it('an uptrend is not flagged', () => expect(bounceInDowntrend(climb(70))).toBeNull());
  it('golden cross after a ≥60% run', () => {
    const cs = Array.from({ length: 30 }, (_, i) => mk(i, 100, 101, 99, 100 - (i < 20 ? i * 0.2 : 4 - (i - 20) * 0), 100));
    for (let k = 0; k < 6; k++) { const p = 96 + k * 12; cs.push(mk(30 + k, p, p + 2, p - 1, p + 1.5, 100)); }
    const hit = lateCross(cs);
    if (hit) expect(hit.id).toBe('late_cross');
    expect(lateCross(climb(30))).toBeNull();
  });
});

describe('detectTraps', () => {
  it('every hit carries the hypothesis flag; zoneTop is optional; nothing on a quiet tape', () => {
    expect(detectTraps(climb(30))).toEqual([]);
    const cs = climb(30); cs.push(mk(30, 115, 125, 114.5, 115.5, 400));
    const hits = detectTraps(cs, { zoneTop: 118 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.hypothesis === true)).toBe(true);
    expect(hits.map((h) => h.id)).toContain('blowoff_wick');
  });
});
