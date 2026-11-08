import { describe, expect, it } from 'vitest';
import { COACH_TF_MS, MIN_CLOSED, SR_STALE_KO, levelsFrom, loadLevels, srAgeMs } from './coachLevels';
import { CANDLE_STALE_BARS, SR_FRESH_MS } from '../../shared/binance-coach-types';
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
  const last = cs[cs.length - 2]!.c;
  const zones = [{ id: 'a', symbol: 'X', side: 'support' as const, low: last * 0.9, high: last * 0.91, mid: last * 0.905, score: null, tier: 5, tfHits: {}, timeframe: '4h', createdAt: null, expiresAt: null, invalidateBelow: null, invalidateAbove: null, notes: [] }];
  it('a FRESH SR snapshot (≤ 24 h) adds labelled action levels on the correct side, with the snapshot date', () => {
    const fresh = new Date(BN_NOW - 6 * 3_600_000).toISOString(); // 2026-11-07T21:00Z = 11-08 06:00 KST
    const l = levelsFrom(cs, 'binance', BN_NOW, { zones, snapshotAt: fresh });
    expect(l.srStale).toBe(false);
    expect(l.srReference).toEqual([]);
    const srLevel = l.supports.find((s) => s.source === 'sr_snapshot');
    expect(srLevel).toBeTruthy();
    expect(srLevel!.basis).toContain('트레이딩룸 SR 구간 지지 tier 5 (11-08 스냅샷)');
    expect(l.srZones).toEqual([{ side: 'support', low: zones[0]!.low, high: zones[0]!.high, tier: 5 }]);
    expect(l.resistances.some((r) => r.source === 'sr_snapshot')).toBe(false);
  });
  it('an SR snapshot older than 24 h is reference only: labelled 오래된 과거 레벨 (참고만, 계산 제외) with its date, absent from supports / resistances', () => {
    const l = levelsFrom(cs, 'binance', BN_NOW, { zones, snapshotAt: '2026-10-31T09:00:00.000Z' }); // ~190 h old
    expect(l.status).toBe('ok');
    expect(l.srStale).toBe(true);
    expect(l.supports.some((s) => s.source === 'sr_snapshot')).toBe(false);
    expect(l.resistances.some((s) => s.source === 'sr_snapshot')).toBe(false);
    expect(l.srReference).toHaveLength(1);
    expect(l.srReference[0]!.basis).toBe(`${SR_STALE_KO} · 트레이딩룸 SR 지지 tier 5 · 10-31 스냅샷`);
    expect(l.srZones).toHaveLength(1); // the raw zones are still reported for display
    // the boundary: exactly 24 h is still fresh, a millisecond more is stale; an undated snapshot is stale
    expect(levelsFrom(cs, 'binance', BN_NOW, { zones, snapshotAt: new Date(BN_NOW - SR_FRESH_MS).toISOString() }).srStale).toBe(false);
    expect(levelsFrom(cs, 'binance', BN_NOW, { zones, snapshotAt: new Date(BN_NOW - SR_FRESH_MS - 1).toISOString() }).srStale).toBe(true);
    expect(levelsFrom(cs, 'binance', BN_NOW, { zones, snapshotAt: null }).srStale).toBe(true);
    expect(srAgeMs('garbage', BN_NOW)).toBe(Infinity);
  });
  it('stale candles (last completed bar more than 2 bars old) → unavailable, candlesStale, no ATR / levels, SR reference still shown', () => {
    const later = BN_NOW + (CANDLE_STALE_BARS + 1) * COACH_TF_MS + 1; // the series stops 3+ bars before "now"
    const l = levelsFrom(cs, 'binance', later, { zones, snapshotAt: '2026-10-31T09:00:00.000Z' });
    expect(l.status).toBe('unavailable');
    expect(l.candlesStale).toBe(true);
    expect(l.reason).toContain('봉 넘게 지남');
    expect(l.reason).toContain('무효화·목표·사이징을 계산하지 않음');
    expect(l.atr).toBeNull();
    expect(l.support).toBeNull();
    expect(l.supports).toEqual([]);
    expect(l.lastClosedAt).toBe(new Date(cs[cs.length - 1]!.t).toISOString()); // the forming candle has closed by then
    expect(l.closedCandles).toBe(220);
    expect(l.srStale).toBe(true);
    expect(l.srReference).toHaveLength(1);
    // exactly 2 bars after the last close is still fine
    const edge = cs[cs.length - 1]!.t + COACH_TF_MS + CANDLE_STALE_BARS * COACH_TF_MS;
    expect(levelsFrom(cs, 'binance', edge, null).status).toBe('ok');
    expect(levelsFrom(cs, 'binance', edge + 1, null).candlesStale).toBe(true);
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
