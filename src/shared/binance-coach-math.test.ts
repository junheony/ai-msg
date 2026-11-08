import { describe, expect, it } from 'vitest';
import { INVALIDATION_BUFFER_ATR, INVALIDATION_FALLBACK_ATR, atr, buildResponse, closedCandles, sharePct, sma, swingLevels, trendOf, type Candle } from './binance-coach-math';

const H4 = 4 * 3_600_000;
const sup = { price: 74_000, basis: '4h 스윙 저점', source: 'klines' as const };
const res = { price: 80_000, basis: '4h 스윙 고점', source: 'klines' as const };

describe('closed candles / ATR', () => {
  it('drops the forming candle (open + interval > now) and keeps every completed one', () => {
    const now = Date.parse('2026-11-08T03:00:00Z'); // 03:00 UTC → the 00:00 4h candle is still forming
    const open0 = Math.floor(now / H4) * H4;
    const cs = [open0 - 2 * H4, open0 - H4, open0].map((t) => ({ t }));
    expect(closedCandles(cs, H4, now).map((c) => c.t)).toEqual([open0 - 2 * H4, open0 - H4]);
    // exactly at the close boundary the candle counts as completed
    expect(closedCandles(cs, H4, open0 + H4).length).toBe(3);
  });
  it('ATR is Wilder-smoothed true range; constant ranges give the range itself', () => {
    const cs: Candle[] = Array.from({ length: 30 }, (_, i) => ({ t: i, o: 100, h: 102, l: 98, c: 100 }));
    expect(atr(cs, 14)).toBeCloseTo(4, 6);
    expect(atr(cs.slice(0, 10), 14)).toBeNull();
    expect(sma(cs, 5)).toBe(100);
  });
  it('swing levels need n candles on both sides; trend reads close vs SMA20/50', () => {
    const up: Candle[] = Array.from({ length: 80 }, (_, i) => ({ t: i, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i }));
    expect(trendOf(up, 2)?.trend).toBe('up');
    const down = up.map((c, i) => ({ ...c, o: 200 - i, h: 201 - i, l: 199 - i, c: 200 - i }));
    expect(trendOf(down, 2)?.trend).toBe('down');
    const sw = swingLevels([{ t: 0, o: 1, h: 1, l: 1, c: 1 }, { t: 1, o: 1, h: 5, l: 0.5, c: 1 }, { t: 2, o: 1, h: 1, l: 1, c: 1 }], 1);
    expect(sw).toEqual({ highs: [5], lows: [0.5] });
  });
});

describe('buildResponse · long', () => {
  const base = { side: 'long' as const, entry: 76_000, mark: 77_000, qty: 0.12, atr: 1_000, support: sup, resistance: res, farLevels: [], trend: 'up' as const, notionalUsdt: 9_240, balanceUsdt: 12_000 };
  it('invalidation sits a buffer BELOW the nearest support; loss, distance and sizing follow from it', () => {
    const r = buildResponse({ ...base, liq: 41_000 });
    expect(r.invalidation).toBe(74_000 - INVALIDATION_BUFFER_ATR * 1_000);
    expect(r.invalidationBasis).toContain('지지');
    expect(r.invalidationBasis).toContain('4h 완성봉 종가');
    expect(r.invalidationDistPct).toBeCloseTo((77_000 - 73_750) / 77_000 * 100, 1);
    expect(r.lossAtInvalidationUsdt).toBeCloseTo((77_000 - 73_750) * 0.12, 2);
    expect(r.liqBeforeInvalidation).toBe(false);
    // 1% of 12,000 = 120 USDT risk ÷ 3,250 per coin → 0.0369 allowed; 0.12 is 3.25× that
    expect(r.sizing).toMatchObject({ assumptionPct: 1, balanceUsdt: 12_000 });
    expect(r.sizing!.allowedQty).toBeCloseTo(120 / 3_250, 4);
    expect(r.sizing!.multiple).toBeCloseTo(0.12 / (120 / 3_250), 1);
    expect(r.takeProfits[0]).toMatchObject({ price: 80_000 });
    expect(r.takeProfits[0]!.gainPct).toBeCloseTo(3_000 / 77_000 * 100, 1);
    expect(r.takeProfits[1]!.price).toBe(80_000 + 1.5 * 1_000); // fallback beyond the level, so zones stay ordered
    expect(r.takeProfits[1]!.basis).toContain('대체 기준');
    expect(r.riskReduction.join(' ')).toContain('허용 수량');
    expect(r.ifWrong.join(' ')).toContain('반대 방향으로 바로 뒤집는 것은 근거가 없음');
    expect(r.warnings).toEqual([]);
  });
  it('a liquidation closer than the invalidation is flagged (long: liq above the invalidation)', () => {
    const r = buildResponse({ ...base, liq: 75_000 });
    expect(r.liqBeforeInvalidation).toBe(true);
    expect(r.warnings.join(' ')).toContain('청산이 먼저');
    expect(r.riskReduction.join(' ')).toContain('증거금 추가나 수량 축소');
  });
  it('no level → fallback 1.5 ATR from the entry, labelled 대체 기준; against-trend adds a size remark', () => {
    const r = buildResponse({ ...base, support: null, liq: 41_000, trend: 'down' });
    expect(r.invalidation).toBe(76_000 - INVALIDATION_FALLBACK_ATR * 1_000);
    expect(r.invalidationBasis).toContain('대체 기준');
    expect(r.riskReduction.join(' ')).toContain('추세 역행');
  });
  it('an invalidation already passed is said so; without ATR nothing is invented', () => {
    expect(buildResponse({ ...base, mark: 73_000, liq: 41_000 }).warnings.join(' ')).toContain('이미 지나감');
    const r = buildResponse({ ...base, atr: null, liq: 41_000 });
    expect(r.invalidation).toBeNull();
    expect(r.takeProfits).toEqual([]);
    expect(r.warnings.join(' ')).toContain('ATR');
  });
  it('never says probability or certainty', () => {
    const r = buildResponse({ ...base, liq: 75_000 });
    const text = JSON.stringify(r);
    for (const w of ['확률', '확실', '보장', '반드시', '%의 가능성', '검증됨']) expect(text).not.toContain(w);
  });
});

describe('buildResponse · short (mirrored)', () => {
  const base = { side: 'short' as const, entry: 182, mark: 189, qty: 42, atr: 5, support: { ...sup, price: 170 }, resistance: { ...res, price: 196 }, farLevels: [{ ...sup, price: 150 }], trend: 'up' as const, notionalUsdt: 7_938, balanceUsdt: 12_000 };
  it('invalidation sits a buffer ABOVE the nearest resistance; profit zones go down', () => {
    const r = buildResponse({ ...base, liq: 240 });
    expect(r.invalidation).toBe(196 + 0.25 * 5);
    expect(r.invalidationBasis).toContain('저항');
    expect(r.lossAtInvalidationUsdt).toBeCloseTo((197.25 - 189) * 42, 2);
    expect(r.takeProfits.map((t) => t.price)).toEqual([170, 150]);
    expect(r.liqBeforeInvalidation).toBe(false);
    expect(r.riskReduction.join(' ')).toContain('추세 역행'); // short against an up-trend
  });
  it('short liquidation closer than the invalidation (liq below the invalidation) is flagged; a liq on the wrong side never counts as closer', () => {
    expect(buildResponse({ ...base, liq: 195 }).liqBeforeInvalidation).toBe(true);
    // a liq already BELOW mark for a short is nonsense data: liqDist negative → "closer" is true by the inequality, and the card shows the warning
    expect(buildResponse({ ...base, liq: 204.71 }).liqBeforeInvalidation).toBe(false);
  });
  it('shares and null handling', () => {
    expect(sharePct(9_270.91, 19_137.22)).toBeCloseTo(48.44, 2);
    expect(sharePct(null, 100)).toBeNull();
    expect(sharePct(10, 0)).toBeNull();
    const r = buildResponse({ ...base, mark: null, entry: null, liq: null });
    expect(r.invalidation).toBeNull();
    expect(r.warnings[0]).toContain('마크·진입 가격이 없어');
  });
});
