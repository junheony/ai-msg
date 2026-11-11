import { describe, it, expect } from 'vitest';
import { depthSlippage, totalCost, conservativeSlipBps, btcRegime, splitByRegime, regimeVerdict, promotionGate, bootstrapCI, mulberry32, meanTTestP, normalUpperTail } from './quant-hygiene';

/** 평균·표준편차를 정확히 맞춘 결정적 표본. */
function sample(n: number, mean: number, sd: number, seed: number): number[] {
  const r = mulberry32(seed);
  const xs = Array.from({ length: n }, () => { const u = r() || 1e-9, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); });
  const m = xs.reduce((a, b) => a + b, 0) / n, s = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  return xs.map(x => mean + (x - m) / s * sd);
}
const okSplit = { verdict: { consistent: true, reason: 'ok' } };

describe('depthSlippage', () => {
  const asks: [number, number][] = [[100.1, 1000], [100.2, 1000], [100.5, 1000]];
  it('첫 레벨 안에서 체결', () => {
    const r = depthSlippage(asks, 'buy', 500, 100);
    expect(r.slipBps).toBeCloseTo(10, 6); expect(r.shortfall).toBe(false); expect(r.estimated).toBe(false);
  });
  it('여러 레벨 걸치면 평균가', () => {
    const r = depthSlippage(asks, 'buy', 2000, 100);
    expect(r.filledUsd).toBe(2000); expect(r.slipBps).toBeGreaterThan(10); expect(r.slipBps).toBeLessThan(20);
  });
  it('매도는 bids 를 높은 가격부터', () => {
    const r = depthSlippage([[99.5, 1000], [99.9, 1000]], 'sell', 500, 100);
    expect(r.slipBps).toBeCloseTo(10, 6);
  });
  it('깊이 부족이면 shortfall + 최악×1.5 추정', () => {
    const r = depthSlippage(asks, 'buy', 5000, 100);
    expect(r.shortfall).toBe(true); expect(r.estimated).toBe(true); expect(r.filledUsd).toBe(3000);
    expect(r.slipBps).toBeCloseTo(50 * 1.5, 6);
  });
  it('호가 없음 → 보수적 추정', () => {
    const r = depthSlippage([], 'buy', 1e4, 100);
    expect(r.estimated).toBe(true); expect(r.slipBps).toBe(conservativeSlipBps(1e4).slipBps);
  });
  it('비용 합산·보수 슬립', () => {
    expect(totalCost(5, 3, 4)).toBe(17);
    expect(conservativeSlipBps(1e4)).toEqual({ slipBps: 15, estimated: true });
    expect(conservativeSlipBps(1e6, 1e8).slipBps).toBeCloseTo(25);
    expect(conservativeSlipBps(1e12, 1e6).slipBps).toBe(200);
  });
});

describe('btcRegime', () => {
  it('추세', () => expect(btcRegime(Array.from({ length: 30 }, (_, i) => 100 * 1.005 ** i))).toBe('trend'));
  it('횡보(지그재그)', () => expect(btcRegime(Array.from({ length: 30 }, (_, i) => 100 + (i % 2 ? 2 : -2)))).toBe('range'));
  it('완만한 일방향(5% 미만)은 횡보', () => expect(btcRegime(Array.from({ length: 30 }, (_, i) => 100 * 1.001 ** i))).toBe('range'));
  it('21개 미만 unknown', () => expect(btcRegime(Array(20).fill(100))).toBe('unknown'));
});

describe('splitByRegime / regimeVerdict', () => {
  const regimeAt = (t: number) => (t < 100 ? 'trend' : 'range');
  const mk = (a: number, b: number) => [...Array.from({ length: 20 }, (_, i) => ({ t: i, r: a })), ...Array.from({ length: 20 }, (_, i) => ({ t: 100 + i, r: b }))];
  it('양쪽 플러스면 일관', () => {
    const s = splitByRegime(mk(0.3, 0.2), regimeAt);
    expect(s.trend).toMatchObject({ n: 20, hitRate: 1 }); expect(s.verdict.consistent).toBe(true);
  });
  it('한 국면만 플러스면 전체 평균이 좋아도 불일치', () => {
    const s = splitByRegime(mk(1.0, -0.1), regimeAt);
    expect((s.trend.sumR + s.range.sumR) / 40).toBeGreaterThan(0);
    expect(s.verdict.consistent).toBe(false); expect(s.verdict.reason).toContain('횡보');
  });
  it('한 국면 표본 부족도 불일치', () => {
    expect(regimeVerdict({ trend: { n: 50, meanR: 1, hitRate: 1, sumR: 50 }, range: { n: 3, meanR: 1, hitRate: 1, sumR: 3 } }).consistent).toBe(false);
  });
});

describe('promotionGate', () => {
  const good = sample(200, 0.4, 1, 1);
  it('좋은 후보는 승격', () => {
    const r = promotionGate({ trades: good, regimeSplit: okSplit, triedRules: 5, oosN: 60, costIncluded: true });
    expect(r).toEqual({ promote: true, reasons: [] });
  });
  it('표본 부족', () => {
    const r = promotionGate({ trades: sample(20, 0.5, 1, 2), regimeSplit: okSplit, triedRules: 1, oosN: 20, costIncluded: true });
    expect(r.promote).toBe(false); expect(r.reasons.join()).toContain('표본 부족');
  });
  it('OOS 없음', () => {
    const r = promotionGate({ trades: good, regimeSplit: okSplit, triedRules: 1, oosN: 5, costIncluded: true });
    expect(r.promote).toBe(false); expect(r.reasons.join()).toContain('표본 밖');
  });
  it('총수익은 +인데 순수익 −면 거절', () => {
    const net = good.map(x => x - 0.6);
    const r = promotionGate({ trades: net, regimeSplit: okSplit, triedRules: 1, oosN: 60, costIncluded: true });
    expect(r.promote).toBe(false);
  });
  it('비용 미반영 거절', () => {
    expect(promotionGate({ trades: good, regimeSplit: okSplit, triedRules: 1, oosN: 60, costIncluded: false }).promote).toBe(false);
  });
  it('한 국면만 통하면 거절', () => {
    const r = promotionGate({ trades: good, regimeSplit: { verdict: { consistent: false, reason: '횡보장에서 손실' } }, triedRules: 1, oosN: 60, costIncluded: true });
    expect(r.promote).toBe(false); expect(r.reasons.join()).toContain('국면');
  });
  it('경계선 엣지: 규칙 1개면 통과, 20개 시험했으면 거절', () => {
    const marg = sample(100, 0.2, 1, 3);
    expect(meanTTestP(marg).p).toBeLessThan(0.05); expect(meanTTestP(marg).p).toBeGreaterThan(0.05 / 20);
    expect(promotionGate({ trades: marg, regimeSplit: okSplit, triedRules: 1, oosN: 30, costIncluded: true }).promote).toBe(true);
    const r = promotionGate({ trades: marg, regimeSplit: okSplit, triedRules: 20, oosN: 30, costIncluded: true });
    expect(r.promote).toBe(false); expect(r.reasons.join()).toContain('시험한 규칙 20개');
  });
});

describe('통계 도구', () => {
  it('정규 꼬리·부트스트랩 결정성', () => {
    expect(normalUpperTail(0)).toBeCloseTo(0.5, 6); expect(normalUpperTail(1.645)).toBeCloseTo(0.05, 3);
    const xs = sample(100, 0.3, 1, 9);
    expect(bootstrapCI(xs)).toEqual(bootstrapCI(xs));
    const ci = bootstrapCI(xs); expect(ci.lo).toBeLessThan(0.3); expect(ci.hi).toBeGreaterThan(0.3);
  });
});
