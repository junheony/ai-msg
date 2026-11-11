import { describe, it, expect } from 'vitest';
import { markout, classifyFlow, flowLabel, wallLifetimes, fakeWallFilter, depthImbalance, imbalanceVelocity, tiltLabel, fundingPressure } from './mm-micro';

const buy = { t: 0, side: 'buy' as const, usd: 1e5, px: 100 };
describe('markout', () => {
  const prices = [{ t: 0, px: 100 }, { t: 59_000, px: 100.2 }, { t: 61_000, px: 90 }, { t: 299_000, px: 100.3 }];
  it('1m/5m 마지막 가격 사용', () => {
    const [a, b] = markout(buy, prices, 400_000);
    expect(a!.state).toBe('done'); expect(a!.retPct).toBeCloseTo(0.2, 6);
    expect(b!.retPct).toBeCloseTo(0.3, 6);
  });
  it('매도는 부호 반전', () => {
    const [a] = markout({ ...buy, side: 'sell' }, prices, 400_000);
    expect(a!.retPct).toBeCloseTo(-0.2, 6); expect(a!.rawPct).toBeCloseTo(0.2, 6);
  });
  it('아직 안 지난 창은 pending', () => {
    const [a, b] = markout(buy, prices, 120_000);
    expect(a!.state).toBe('done'); expect(b!.state).toBe('pending'); expect(b!.retPct).toBeNull();
    expect(classifyFlow([a!, b!])).toBe('pending'); expect(flowLabel('pending')).toBe('집계 중');
  });
});
describe('classifyFlow', () => {
  const mk = (r1: number, r5: number) => [60_000, 300_000].map((w, i) => ({ windowMs: w, state: 'done' as const, retPct: i ? r5 : r1, rawPct: i ? r5 : r1 }));
  it('informed', () => expect(classifyFlow(mk(0.2, 0.3))).toBe('informed'));
  it('liquidation: 되돌림', () => expect(classifyFlow(mk(0.4, 0.1))).toBe('liquidation'));
  it('liquidation: 플래그', () => expect(classifyFlow(mk(0, 0), true)).toBe('liquidation'));
  it('noise', () => { expect(classifyFlow(mk(0.02, 0.01))).toBe('noise'); expect(classifyFlow(mk(-0.3, -0.3))).toBe('noise'); });
});

const snap = (t: number, mid: number, bids: [number, number][], asks: [number, number][] = []) => ({ t, mid, bids, asks });
describe('wallLifetimes', () => {
  it('유지된 벽은 수명 계산, 사라지지 않음', () => {
    const w = wallLifetimes([snap(0, 100, [[95, 1e6]]), snap(60_000, 100, [[95, 8e5]]), snap(120_000, 100, [[95, 9e5]])], 5e5);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ side: 'bid', px: 95, lifeS: 120, peakUsd: 1e6, vanished: false, pulledOnApproach: false });
    expect(fakeWallFilter(w[0]!).fake).toBe(false);
  });
  it('접근 중 빠지면 pulledOnApproach, 가짜', () => {
    const w = wallLifetimes([snap(0, 97, [[95, 1e6]]), snap(60_000, 95.2, [[95, 1e6]]), snap(120_000, 95.3, [[95, 1e5]])], 5e5);
    expect(w[0]!.vanished).toBe(true); expect(w[0]!.pulledOnApproach).toBe(true);
    expect(w[0]!.lifeS).toBe(60);
    expect(fakeWallFilter(w[0]!)).toEqual({ fake: true, reason: '가격이 다가오자 빠진 벽' });
  });
  it('멀리서 사라지면 접근 아님, 가격이 뚫었으면 접근 아님', () => {
    const far = wallLifetimes([snap(0, 100, [[95, 1e6]]), snap(60_000, 100, [])], 5e5);
    expect(far[0]!.pulledOnApproach).toBe(false); expect(far[0]!.vanished).toBe(true);
    const thru = wallLifetimes([snap(0, 95.1, [[95, 1e6]]), snap(60_000, 94.9, [[95, 1e6]]), snap(120_000, 94.8, [])], 5e5);
    expect(thru[0]!.pulledOnApproach).toBe(false);
  });
  it('30초 미만 후 사라지면 가짜', () => {
    const w = wallLifetimes([snap(0, 100, [[95, 1e6]]), snap(10_000, 100, [[95, 1e6]]), snap(20_000, 100, [])], 5e5);
    expect(w[0]!.lifeS).toBe(10); expect(fakeWallFilter(w[0]!).fake).toBe(true);
  });
  it('매도 벽: 위에서 접근 후 철회', () => {
    const w = wallLifetimes([snap(0, 99, [], [[101, 1e6]]), snap(30_000, 100.8, [], [[101, 1e6]]), snap(60_000, 100.8, [], [])], 5e5);
    expect(w[0]).toMatchObject({ side: 'ask', pulledOnApproach: true });
  });
});

describe('depthImbalance', () => {
  const bids: [number, number][] = [[99.5, 300], [99, 100], [90, 9999]];
  const asks: [number, number][] = [[100.5, 100], [101.5, 5000]];
  it('밴드 안만 합산', () => {
    const r = depthImbalance(bids, asks, 100, 1);
    expect(r.bidUsd).toBe(400); expect(r.askUsd).toBe(100);
    expect(r.ratio).toBeCloseTo(0.8); expect(r.skew).toBeCloseTo(0.6);
  });
  it('빈 호가는 중립', () => expect(depthImbalance([], [], 100)).toMatchObject({ ratio: 0.5, skew: 0 }));
  it('속도: 분당 변화, 점 부족 null', () => {
    const s = [{ t: 0, skew: 0 }, { t: 60_000, skew: 0.2 }, { t: 120_000, skew: 0.4 }];
    expect(imbalanceVelocity(s, 120_000)).toBeCloseTo(0.2);
    expect(imbalanceVelocity(s, 30_000)).toBeNull();
    expect(imbalanceVelocity([], 1000)).toBeNull();
  });
  it('기울기 라벨은 |skew|<0.15 숨김', () => {
    expect(tiltLabel(0.1)).toBeNull(); expect(tiltLabel(-0.14)).toBeNull();
    expect(tiltLabel(0.3)).toBe('아래 호가가 두꺼움'); expect(tiltLabel(-0.3)).toBe('위 호가가 두꺼움');
  });
});

describe('fundingPressure', () => {
  it('중립은 라벨 null', () => expect(fundingPressure({ fundingRate: 0.0001 })).toEqual({ dir: 'neutral', opposing: null, strength: 0, label: null }));
  it('롱 쏠림 → 하락 압력', () => {
    const r = fundingPressure({ fundingRate: 0.0005 });
    expect(r).toMatchObject({ dir: 'long_crowded', opposing: 'down', label: '롱 쏠림 — 아래쪽(하락) 압력' });
  });
  it('숏 쏠림 → 숏 스퀴즈', () => {
    const r = fundingPressure({ fundingRate: -0.0005 });
    expect(r).toMatchObject({ dir: 'short_crowded', opposing: 'up', label: '숏 쏠림 — 위쪽(숏 스퀴즈) 압력' });
  });
  it('0.1% 포화, 프리미엄 동의 시 더 강함, 반대면 그대로', () => {
    expect(fundingPressure({ fundingRate: 0.002 }).strength).toBe(1);
    const base = fundingPressure({ fundingRate: 0.0005 }).strength;
    expect(fundingPressure({ fundingRate: 0.0005, premiumPct: 0.1 }).strength).toBeGreaterThan(base);
    expect(fundingPressure({ fundingRate: 0.0005, premiumPct: -0.1 }).strength).toBe(base);
    expect(fundingPressure({ fundingRate: 0.0003 }).strength).toBeGreaterThan(0);
  });
});
