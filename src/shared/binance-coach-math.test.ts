import { describe, expect, it } from 'vitest';
import { INVALIDATION_BUFFER_ATR, INVALIDATION_CROSSED_KO, INVALIDATION_FALLBACK_ATR, atr, buildResponse, closedCandles, sharePct, sma, swingLevels, trendOf, type Candle } from './binance-coach-math';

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
  const base = { side: 'long' as const, entry: 76_000, mark: 77_000, qty: 0.12, atr: 1_000, support: sup, resistance: res, farLevels: [], trend: 'up' as const, notionalUsdt: 9_240, equityUsdt: 12_000, equityBasis: '선물 증거금 잔고 (지갑 + 미실현, USDT)', equityReason: null };
  it('invalidation sits a buffer BELOW the nearest support; loss, distance and sizing follow from it', () => {
    const r = buildResponse({ ...base, liq: 41_000 });
    expect(r.invalidation).toBe(74_000 - INVALIDATION_BUFFER_ATR * 1_000);
    expect(r.invalidationBasis).toContain('지지');
    expect(r.invalidationBasis).toContain('4h 완성봉 종가');
    expect(r.invalidationDistPct).toBeCloseTo((77_000 - 73_750) / 77_000 * 100, 1);
    expect(r.lossAtInvalidationUsdt).toBeCloseTo((77_000 - 73_750) * 0.12, 2);
    expect(r.liqBeforeInvalidation).toBe(false);
    expect(r.state).toBe('planned');
    expect(r.invalidation!).toBeLessThan(77_000); // long: the line is below the mark
    // 1% of 12,000 = 120 USDT risk ÷ 3,250 per coin (MARK 77,000 → 73,750, not entry 76,000 → 73,750 = 2,250) → 0.0369 allowed; 0.12 is 3.25× that
    expect(r.sizing).toMatchObject({ assumptionPct: 1, balanceUsdt: 12_000, riskUsdt: 120, perUnitUsdt: 3_250, balanceBasis: '선물 증거금 잔고 (지갑 + 미실현, USDT)' });
    expect(r.sizingReason).toBeNull();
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
  it('mark already below the invalidation → a present state (이미 무효화 선을 넘음), no plan: no targets, no sizing, no distance', () => {
    const r = buildResponse({ ...base, mark: 73_000, liq: 41_000 });
    expect(r.state).toBe('crossed');
    expect(r.invalidation).toBe(73_750); // the line is still reported, so the card can show where it was
    expect(r.warnings[0]).toContain(INVALIDATION_CROSSED_KO);
    expect(r.warnings[0]).toContain('지금 상태');
    expect(r.invalidationDistPct).toBeNull();
    expect(r.invalidationDistAtr).toBeNull();
    expect(r.lossAtInvalidationUsdt).toBeNull();
    expect(r.takeProfits).toEqual([]);
    expect(r.sizing).toBeNull();
    expect(r.sizingReason).toContain(INVALIDATION_CROSSED_KO);
    expect(r.liqBeforeInvalidation).toBeNull();
    expect(JSON.stringify(r)).not.toContain('밑돌면 이 포지션의 근거는 끝난 것으로 보고'); // no future-tense plan
    expect(r.ifWrong.join(' ')).toContain('틀린 뒤');
    // exactly ON the line counts as crossed too (long: mark ≤ line)
    expect(buildResponse({ ...base, mark: 73_750, liq: 41_000 }).state).toBe('crossed');
  });
  it('the entry ± 1.5 ATR fallback can be crossed as well (no level, mark already 2 ATR under the entry)', () => {
    const r = buildResponse({ ...base, support: null, entry: 76_000, mark: 74_000, liq: 41_000 });
    expect(r.invalidation).toBe(76_000 - INVALIDATION_FALLBACK_ATR * 1_000); // 74,500 > mark 74,000
    expect(r.state).toBe('crossed');
    expect(r.invalidationBasis).toContain('대체 기준');
    expect(r.takeProfits).toEqual([]);
    expect(r.sizing).toBeNull();
  });
  it('without ATR nothing is invented: state none, sizing omitted with a reason', () => {
    const r = buildResponse({ ...base, atr: null, liq: 41_000 });
    expect(r.state).toBe('none');
    expect(r.invalidation).toBeNull();
    expect(r.takeProfits).toEqual([]);
    expect(r.sizing).toBeNull();
    expect(r.sizingReason).toContain('무효화 선이 없어');
    expect(r.warnings.join(' ')).toContain('ATR');
  });
  it('sizing needs a real reported USDT equity and a USDT-quoted contract; otherwise the line is omitted with the reason', () => {
    const noEq = buildResponse({ ...base, liq: 41_000, equityUsdt: null, equityBasis: null, equityReason: '계정 정보가 오래된 라운드 값 · 현재 자산을 모르므로 사이징 생략' });
    expect(noEq.sizing).toBeNull();
    expect(noEq.sizingReason).toContain('오래된 라운드');
    expect(noEq.invalidation).toBe(73_750); // the rest of the response is unaffected
    expect(noEq.takeProfits.length).toBe(2);
    const zero = buildResponse({ ...base, liq: 41_000, equityUsdt: 0, equityBasis: null, equityReason: null });
    expect(zero.sizing).toBeNull();
    expect(zero.sizingReason).toContain('선물 자산 값이 없음');
    const coinM = buildResponse({ ...base, liq: 41_000, notionalUsdt: null });
    expect(coinM.sizing).toBeNull();
    expect(coinM.sizingReason).toContain('USDT 마켓이 아니라');
    expect(coinM.lossAtInvalidationUsdt).toBeNull();
  });
  it('long ordering: invalidation below mark; liq below the line → not first, liq between line and mark → first', () => {
    const far = buildResponse({ ...base, liq: 70_000 });
    expect(far.invalidation! < far.invalidation! + 1 && far.invalidation! < 77_000).toBe(true);
    expect(70_000 < far.invalidation!).toBe(true);
    expect(far.liqBeforeInvalidation).toBe(false);
    const between = buildResponse({ ...base, liq: 74_500 });
    expect(74_500 > between.invalidation! && 74_500 < 77_000).toBe(true);
    expect(between.liqBeforeInvalidation).toBe(true);
  });
  it('never says probability or certainty', () => {
    const r = buildResponse({ ...base, liq: 75_000 });
    const text = JSON.stringify(r);
    for (const w of ['확률', '확실', '보장', '반드시', '%의 가능성', '검증됨']) expect(text).not.toContain(w);
  });
});

describe('buildResponse · short (mirrored)', () => {
  const base = { side: 'short' as const, entry: 182, mark: 189, qty: 42, atr: 5, support: { ...sup, price: 170 }, resistance: { ...res, price: 196 }, farLevels: [{ ...sup, price: 150 }], trend: 'up' as const, notionalUsdt: 7_938, equityUsdt: 12_000, equityBasis: '선물 증거금 잔고 (지갑 + 미실현, USDT)', equityReason: null };
  it('invalidation sits a buffer ABOVE the nearest resistance; profit zones go down', () => {
    const r = buildResponse({ ...base, liq: 240 });
    expect(r.invalidation).toBe(196 + 0.25 * 5);
    expect(r.invalidationBasis).toContain('저항');
    expect(r.lossAtInvalidationUsdt).toBeCloseTo((197.25 - 189) * 42, 2);
    expect(r.takeProfits.map((t) => t.price)).toEqual([170, 150]);
    expect(r.liqBeforeInvalidation).toBe(false);
    expect(r.riskReduction.join(' ')).toContain('추세 역행'); // short against an up-trend
  });
  it('short ordering: invalidation ABOVE mark; liq above the line → not first, liq between mark and line → first', () => {
    const r = buildResponse({ ...base, liq: 204.71 });
    expect(r.state).toBe('planned');
    expect(r.invalidation!).toBeGreaterThan(189);
    expect(204.71 > r.invalidation!).toBe(true);
    expect(r.liqBeforeInvalidation).toBe(false);
    const between = buildResponse({ ...base, liq: 195 });
    expect(195 > 189 && 195 < between.invalidation!).toBe(true);
    expect(between.liqBeforeInvalidation).toBe(true);
    // the sizing per-unit is the MARK → line distance (189 → 197.25 = 8.25), never the entry → line distance (182 → 197.25)
    expect(r.sizing!.perUnitUsdt).toBeCloseTo(8.25, 6);
    expect(r.sizing!.allowedQty).toBeCloseTo(120 / 8.25, 2);
  });
  it('short with the mark already ABOVE the invalidation → crossed (mirrored), incl. the fallback', () => {
    const r = buildResponse({ ...base, mark: 198, liq: 240 });
    expect(r.state).toBe('crossed');
    expect(r.warnings[0]).toContain(INVALIDATION_CROSSED_KO);
    expect(r.takeProfits).toEqual([]);
    expect(r.sizing).toBeNull();
    const fb = buildResponse({ ...base, resistance: null, entry: 182, mark: 190, liq: 240 }); // fallback 182 + 7.5 = 189.5 < mark 190
    expect(fb.invalidation).toBe(189.5);
    expect(fb.state).toBe('crossed');
    // and a short whose mark is still below the fallback line is planned
    expect(buildResponse({ ...base, resistance: null, entry: 182, mark: 189, liq: 240 }).state).toBe('planned');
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
