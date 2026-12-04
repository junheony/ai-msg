import { describe, expect, it } from 'vitest';
import { FUNDING_MAX_STALE_MS, OI_MAX_STALE_MS, OI_PERIOD_MS, oiSnapshot } from './oiSnapshot';

const NOW = 1_800_000_000_000 - (1_800_000_000_000 % OI_PERIOD_MS) + 60_000;
/** n 5m samples, the newest stamped `lag` ms before NOW; value v(i) with i = 0 for the oldest. */
const hist = (n: number, v: (i: number) => number, lag = 60_000) => Array.from({ length: n }, (_, i) => ({ symbol: 'XUSDT', sumOpenInterest: '1', sumOpenInterestValue: String(v(i)), timestamp: NOW - lag - (n - 1 - i) * OI_PERIOD_MS }));
const F = { funding: 0.0001, fundingAt: NOW - 30_000 };

describe('oiSnapshot', () => {
  it('records the newest value and the 1h/4h/24h changes against the sample that long before it', () => {
    const r = oiSnapshot(hist(300, (i) => 1_000_000 + i * 1000), { now: NOW, ...F });
    const last = 1_000_000 + 299 * 1000;
    expect(r.value).toBe(last); expect(r.asOf).toBe(NOW - 60_000); expect(r.at).toBe(NOW);
    expect(r.chg1h).toBeCloseTo(last / (1_000_000 + (299 - 12) * 1000) - 1, 12);
    expect(r.chg4h).toBeCloseTo(last / (1_000_000 + (299 - 48) * 1000) - 1, 12);
    expect(r.chg24h).toBeCloseTo(last / (1_000_000 + (299 - 288) * 1000) - 1, 12);
    expect(r.funding).toBe(0.0001); expect(r.why).toEqual({});
  });
  it('has no lookahead: a sample stamped after now is ignored, even when it is the newest', () => {
    const rows = [...hist(300, (i) => 1_000_000 + i), { sumOpenInterestValue: '9999999999', timestamp: NOW + 1 }, { sumOpenInterestValue: '8888888888', timestamp: NOW + OI_PERIOD_MS }];
    const r = oiSnapshot(rows, { now: NOW, ...F });
    expect(r.value).toBe(1_000_299); expect(r.asOf).toBe(NOW - 60_000);
    expect(oiSnapshot(rows, { now: NOW, ...F }).chg1h).toBeCloseTo(1_000_299 / 1_000_287 - 1, 12);
  });
  it('only future samples = nothing known (null with a reason), not the future value', () => {
    const r = oiSnapshot([{ sumOpenInterestValue: '5', timestamp: NOW + 1 }], { now: NOW, ...F });
    expect(r.value).toBeNull(); expect(r.asOf).toBeNull(); expect(r.chg1h).toBeNull(); expect(r.why.value).toMatch(/표본 없음/);
  });
  it('a window the history does not reach back to is null with a reason; the other windows stay', () => {
    const r = oiSnapshot(hist(60, (i) => 1_000_000 + i * 10), { now: NOW, ...F }); // ~5h
    expect(r.chg1h).not.toBeNull(); expect(r.chg4h).not.toBeNull();
    expect(r.chg24h).toBeNull(); expect(r.why.chg24h).toMatch(/24h/);
    expect(r.value).not.toBeNull();
  });
  it('a gap in the history (reference sample far before the target) is null, not a stretched change', () => {
    const rows = hist(300, (i) => 1_000_000 + i).filter((_, i) => i < 200 || i > 290); // hole around the 1h/4h marks
    const r = oiSnapshot(rows, { now: NOW, ...F });
    expect(r.chg1h).toBeNull(); expect(r.why.chg1h).toMatch(/어긋남/);
  });
  it('a stale newest sample reports the OI unknown but keeps asOf', () => {
    const r = oiSnapshot(hist(300, () => 1_000_000, OI_MAX_STALE_MS + 60_000), { now: NOW, ...F });
    expect(r.value).toBeNull(); expect(r.chg1h).toBeNull(); expect(r.asOf).toBe(NOW - OI_MAX_STALE_MS - 60_000); expect(r.why.value).toMatch(/전/);
  });
  it('a failed fetch is null everywhere with the error, never a 0', () => {
    const r = oiSnapshot(null, { now: NOW, ...F, error: 'HTTP 418 banned' });
    expect([r.value, r.chg1h, r.chg4h, r.chg24h]).toEqual([null, null, null, null]);
    expect(r.why.value).toContain('HTTP 418'); expect(r.why.chg24h).toContain('HTTP 418');
    expect(r.funding).toBe(0.0001); // funding is independent of the OI call
  });
  it('junk rows (zero, NaN, missing) are skipped', () => {
    const r = oiSnapshot([{ sumOpenInterestValue: '0', timestamp: NOW - 1000 }, { sumOpenInterestValue: 'x', timestamp: NOW - 2000 }, {}, null], { now: NOW, ...F });
    expect(r.value).toBeNull();
  });
  it('funding: missing, non-finite or stale is null with a reason', () => {
    expect(oiSnapshot([], { now: NOW, funding: null, fundingAt: null }).funding).toBeNull();
    expect(oiSnapshot([], { now: NOW, funding: null, fundingAt: null }).why.funding).toMatch(/없음/);
    expect(oiSnapshot([], { now: NOW, funding: Number.NaN, fundingAt: NOW }).funding).toBeNull();
    const old = oiSnapshot([], { now: NOW, funding: 0.0002, fundingAt: NOW - FUNDING_MAX_STALE_MS - 1 });
    expect(old.funding).toBeNull(); expect(old.why.funding).toMatch(/지남/);
    expect(oiSnapshot([], { now: NOW, funding: -0.0003, fundingAt: NOW }).funding).toBe(-0.0003); // negative funding is a value, and 0 is a value
    expect(oiSnapshot([], { now: NOW, funding: 0, fundingAt: NOW }).funding).toBe(0);
  });
});
