import { describe, expect, it } from 'vitest';
import { baselines, correlation, groupExposure, groupUsedFor, limitStates, returnsOf, sizePosition, sleeveOf } from './risk-sizing';

describe('슬리브·크기 공식', () => {
  it('슬리브 = 총 자산의 40%', () => { expect(sleeveOf(45_000)).toBe(18_000); expect(sleeveOf(null)).toBeNull(); expect(sleeveOf(0)).toBeNull(); });
  it('notional = 슬리브×위험%/손절거리', () => {
    const r = sizePosition({ side: 'long', entry: 100, stop: 95, sleeve: 18_000, riskPct: 0.01, leverage: 5 });
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.riskUsd).toBeCloseTo(180); expect(r.notional).toBeCloseTo(3600); expect(r.contracts).toBeCloseTo(36); expect(r.margin).toBeCloseTo(720); expect(r.stopDistPct).toBeCloseTo(5); }
  });
  it('숏은 손절이 위', () => {
    const r = sizePosition({ side: 'short', entry: 100, stop: 110, sleeve: 10_000, riskPct: 0.005 });
    expect(r.ok && Math.round(r.notional)).toBe(500);
  });
  it('위험%는 0.5–1% 로 잘린다', () => {
    const lo = sizePosition({ side: 'long', entry: 10, stop: 9, sleeve: 10_000, riskPct: 0.0001 });
    const hi = sizePosition({ side: 'long', entry: 10, stop: 9, sleeve: 10_000, riskPct: 0.5 });
    expect(lo.ok && lo.riskUsd).toBeCloseTo(50); expect(hi.ok && hi.riskUsd).toBeCloseTo(100);
  });
  it('손절 없음·반대쪽·자산 없음은 크기를 주지 않고 이유를 말한다', () => {
    expect(sizePosition({ side: 'long', entry: 10, stop: null, sleeve: 1000 })).toMatchObject({ ok: false, reason: expect.stringContaining('손절') });
    expect(sizePosition({ side: 'long', entry: 10, stop: 11, sleeve: 1000 }).ok).toBe(false);
    expect(sizePosition({ side: 'long', entry: 10, stop: 9, sleeve: null }).ok).toBe(false);
  });
  it('한도 도달(배수 0)이면 크기 0, 배수 0.5 면 위험금액 절반', () => {
    expect(sizePosition({ side: 'long', entry: 10, stop: 9, sleeve: 1000, sleeveMultiplier: 0 }).ok).toBe(false);
    const full = sizePosition({ side: 'long', entry: 10, stop: 9, sleeve: 1000, riskPct: 0.01 });
    const half = sizePosition({ side: 'long', entry: 10, stop: 9, sleeve: 1000, riskPct: 0.01, sleeveMultiplier: 0.5 });
    expect(full.ok && half.ok && half.notional).toBeCloseTo((full.ok ? full.notional : 0) / 2);
  });
  it('묶음 상한이 신규 크기를 깎고 꽉 차면 0', () => {
    const r = sizePosition({ side: 'long', entry: 1, stop: 0.99, sleeve: 10_000, riskPct: 0.01, groupUsedNotional: 2400 });
    expect(r.ok && r.capped).toBe('group'); expect(r.ok && r.notional).toBeCloseTo(100);
    expect(sizePosition({ side: 'long', entry: 1, stop: 0.99, sleeve: 10_000, groupUsedNotional: 2500 }).ok).toBe(false);
  });
  it('계약 단위로 내림', () => {
    const r = sizePosition({ side: 'long', entry: 100, stop: 95, sleeve: 18_000, riskPct: 0.01, qtyStep: 10 });
    expect(r.ok && r.contracts).toBe(30);
  });
});

describe('손실 한도 상태', () => {
  const v = (eq: number, d = 1000, w = 1000, p = 1000) => limitStates({ equityNow: eq, dayStart: d, weekStart: w, peak: p });
  it('정상', () => { const l = v(1000); expect(l.worst).toBe('ok'); expect(l.sleeveMultiplier).toBe(1); expect(l.banner).toBeNull(); });
  it('일 −3% 의 80% 에서 접근, 100% 에서 도달 → 크기 0', () => {
    expect(v(976).rows[0]!.state).toBe('near');
    const hit = v(970);
    expect(hit.rows[0]!.state).toBe('hit'); expect(hit.halted).toBe(true); expect(hit.sleeveMultiplier).toBe(0); expect(hit.banner).toContain('주문은 나가지 않음');
  });
  it('주 −8%', () => { expect(limitStates({ equityNow: 919, dayStart: 919, weekStart: 1000, peak: 1000 }).halted).toBe(true); });
  it('고점 대비 −20% 면 슬리브 절반 (크기 0 은 아님)', () => {
    const l = limitStates({ equityNow: 800, dayStart: 800, weekStart: 800, peak: 1000 });
    expect(l.rows[2]!.state).toBe('hit'); expect(l.halted).toBe(false); expect(l.sleeveMultiplier).toBe(0.5);
  });
  it('시계열이 없으면 비활성(off) — 0% 로 채우지 않는다', () => {
    const l = limitStates({ equityNow: 1000, dayStart: null, weekStart: null, peak: null });
    expect(l.rows.every((r) => r.state === 'off' && r.value === null)).toBe(true); expect(l.sleeveMultiplier).toBe(1);
  });
  it('이익은 소진율 0', () => { expect(v(1100).rows[0]!.used).toBe(0); });
});

describe('자산 시계열 기준값', () => {
  const H = 3_600_000;
  it('구간 시작 직전 점을 쓰고 고점은 최대', () => {
    const b = baselines([{ t: 0, equity: 900 }, { t: 5 * H, equity: 1000 }, { t: 9 * H, equity: 950 }], 6 * H, 0);
    expect(b.dayStart).toBe(1000); expect(b.weekStart).toBe(900); expect(b.peak).toBe(1000); expect(b.since).toBe(0);
  });
  it('구간 시작 이전 기록이 없으면 데이터 시작 이후 첫 점', () => {
    expect(baselines([{ t: 10 * H, equity: 800 }], 6 * H, 0).dayStart).toBe(800);
  });
  it('빈 시계열', () => { expect(baselines([], 0, 0)).toEqual({ dayStart: null, weekStart: null, peak: null, since: null }); });
});

describe('상관 합산', () => {
  it('피어슨', () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8, 9], b = a.map((x) => x * 2 + 1), c = [...a].reverse();
    expect(correlation(a, b)).toBeCloseTo(1); expect(correlation(a, c)).toBeCloseTo(-1); expect(correlation([1, 2], [1, 2])).toBeNull();
  });
  it('코어 3종은 실측 없으면 한 묶음(추정), 다른 심볼은 따로', () => {
    const g = groupExposure([{ symbol: 'ARIA', notional: 100 }, { symbol: 'YGG', notional: 200 }, { symbol: 'ELSA', notional: 50 }, { symbol: 'AKE', notional: 70 }], { sleeve: 1000 });
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ members: ['ARIA', 'ELSA', 'YGG'], notional: 350, measured: false, capUsd: 250 });
    expect(g[0]!.used).toBeCloseTo(1.4); expect(g[1]!.members).toEqual(['AKE']);
  });
  it('실측 상관이 높으면 코어가 아니어도 한 묶음(실측)', () => {
    const base = returnsOf([1, 1.1, 1.05, 1.2, 1.1, 1.3, 1.25, 1.4, 1.3, 1.5]);
    const g = groupExposure([{ symbol: 'AAA', notional: 100 }, { symbol: 'BBB', notional: 100 }], { sleeve: 4000, returns: { AAA: base, BBB: base.map((x) => x * 1.5) } });
    expect(g).toHaveLength(1); expect(g[0]!.measured).toBe(true);
  });
  it('코어끼리 실측 상관이 낮으면 나눈다', () => {
    const r1 = [0.01, -0.02, 0.03, -0.01, 0.02, -0.03, 0.01, 0.02, -0.02, 0.01], r2 = [0.02, 0.01, -0.03, 0.02, -0.01, 0.01, -0.02, 0.03, 0.01, -0.02];
    const g = groupExposure([{ symbol: 'ARIA', notional: 1 }, { symbol: 'YGG', notional: 1 }], { sleeve: 100, returns: { ARIA: r1, YGG: r2 } });
    expect(g).toHaveLength(2);
  });
  it('묶음 사용량 조회 (USDT 접미사 허용)', () => {
    const g = groupExposure([{ symbol: 'ARIA', notional: 120 }, { symbol: 'YGG', notional: 80 }], { sleeve: 1000 });
    expect(groupUsedFor('YGGUSDT', g)).toBe(200); expect(groupUsedFor('XYZ', g)).toBe(0);
  });
});
