import { describe, expect, it } from 'vitest';
import { COACH_TF_MS, MIN_CLOSED, levelsFrom, loadLevels } from './coachLevels';
import { fakeCandles, synthCandles } from '../../test/coachFixture';
import { BN_NOW } from '../../test/binanceFixture';

describe('coachLevels (4h, completed candles only)', () => {
  const cs = synthCandles({ seed: 11, n: 220, price: 100, drift: 0.0005, vol: 0.011 });
  it('ignores the forming candle: lastClosedAt is the candle before it, count is n − 1', () => {
    const l = levelsFrom(cs, 'binance', BN_NOW, null);
    expect(l.status).toBe('ok');
    expect(l.closedCandles).toBe(219);
    const forming = cs[cs.length - 1]!;
    expect(forming.t + COACH_TF_MS).toBeGreaterThan(BN_NOW);
    expect(l.lastClosedAt).toBe(new Date(cs[cs.length - 2]!.t).toISOString());
    expect(l.lastClose).toBe(cs[cs.length - 2]!.c);
    expect(l.timeframe).toBe('4h');
    expect(l.validation).toBe('미검증');
    expect(l.atr).toBeGreaterThan(0);
    expect(l.atrPct).toBeGreaterThan(0);
    expect(l.trend).toBe('up');
    expect(l.support && l.support.price < l.lastClose!).toBe(true);
    expect(l.resistance === null || l.resistance.price > l.lastClose!).toBe(true);
    expect(l.support!.basis).toContain('4h 스윙 저점');
  });
  it('a series where the latest candle is already closed uses it (boundary = closed)', () => {
    const l = levelsFrom(cs, 'binance', cs[cs.length - 1]!.t + COACH_TF_MS, null);
    expect(l.closedCandles).toBe(220);
  });
  it('too few completed candles → 확인 불가 with the count', () => {
    const l = levelsFrom(cs.slice(-(MIN_CLOSED)), 'binance', BN_NOW, null);
    expect(l.status).toBe('unavailable');
    expect(l.reason).toContain(`완성봉 ${MIN_CLOSED - 1}개`);
  });
  it('SR snapshot zones become extra labelled levels on the correct side, with the snapshot date', () => {
    const last = cs[cs.length - 2]!.c;
    const zones = [{ id: 'a', symbol: 'X', side: 'support' as const, low: last * 0.9, high: last * 0.91, mid: last * 0.905, score: null, tier: 5, tfHits: {}, timeframe: '4h', createdAt: null, expiresAt: null, invalidateBelow: null, invalidateAbove: null, notes: [] }];
    const l = levelsFrom(cs, 'binance', BN_NOW, { zones, snapshotAt: '2026-10-31T09:00:00.000Z' });
    const srLevel = l.supports.find((s) => s.source === 'sr_snapshot');
    expect(srLevel).toBeTruthy();
    expect(srLevel!.basis).toContain('트레이딩룸 SR 구간 지지 tier 5 (10-31 스냅샷)');
    expect(l.srZones).toEqual([{ side: 'support', low: zones[0]!.low, high: zones[0]!.high, tier: 5 }]);
    expect(l.resistances.some((r) => r.source === 'sr_snapshot')).toBe(false);
  });
  it('loadLevels asks for 4h futures candles and turns a source failure into 확인 불가', async () => {
    const f = fakeCandles({ BTCUSDT: cs }, 'bybit');
    const ok = await loadLevels(f.src, 'BTCUSDT', BN_NOW, null);
    expect(f.calls[0]!.params).toEqual({ market: 'futures', symbol: 'BTCUSDT', interval: '4h', limit: '220' });
    expect(ok.candleSource).toBe('bybit');
    const bad = await loadLevels(f.src, 'NOPEUSDT', BN_NOW, null);
    expect(bad.status).toBe('unavailable');
    expect(bad.reason).toContain('공개 캔들 조회 실패');
    const badSym = await loadLevels(f.src, 'BTCUSD_PERP', BN_NOW, null);
    expect(badSym.reason).toContain('심볼 형식');
  });
});
