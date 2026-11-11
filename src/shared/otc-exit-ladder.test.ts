import { describe, expect, it } from 'vitest';
import * as mod from './otc-exit-ladder';
import { NO_ORDER_NOTE, buildExitLadder, defaultRoundStep } from './otc-exit-ladder';

const base = { symbol: 'ARIA', price: 0.123, recentHigh: 0.16, recentLow: 0.1 };
// 0.123 위 호가: 벽은 0.135 ($50k, 현재가 +9.8%)
const book: [number, number][] = [[0.124, 5000], [0.125, 10000], [0.135, 50000], [0.15, 20000], [0.2, 900000]];

describe('buildExitLadder', () => {
  const plan = buildExitLadder({ ...base, holdingQty: 100000, bookAsks: book });
  it('4단계: 라운드 → 벽 → 고점 → 연장, 오름차순', () => {
    expect(plan.steps.map((s) => s.basis)).toEqual(['round_level', 'liquidity_wall', 'recent_high', 'extension']);
    expect(plan.steps.map((s) => s.targetPx)).toEqual([0.13, 0.135, 0.16, 0.184].map((x, i) => (i === 3 ? plan.steps[3]!.targetPx : x)));
    expect(plan.steps[3]!.targetPx).toBeCloseTo(0.184, 10);
    expect(plan.steps.map((s) => s.n)).toEqual([1, 2, 3, 4]);
  });
  it('수량·금액·제안 라벨', () => {
    expect(plan.steps.every((s) => s.label === '제안' && s.qty === 25000)).toBe(true);
    expect(plan.steps[0]!.usd).toBeCloseTo(3250, 6);
    expect(plan.steps[0]!.pctFromPrice).toBeCloseTo(5.69, 2);
    expect(plan.steps[0]!.basisLabel).toContain('추정(정책 기본안)');
  });
  it('소화 비용: 책을 걸어 계산, 부족하면 null', () => {
    // 1단계 $3,250 은 0.124 레벨($5,000) 안에서 소화 → +8bp
    expect(plan.steps[0]!.scrapeCostBps).toBe(Math.round((0.124 - 0.123) / 0.123 * 1e4));
    // 4단계 $4,600 (0.184 이하 호가 합 $85,000 이상) — 소화 가능
    expect(plan.steps[3]!.scrapeCostBps).not.toBeNull();
  });
  it('합계·가중평균', () => {
    const usd = plan.steps.reduce((s, x) => s + (x.usd as number), 0);
    expect(plan.totalUsd).toBeCloseTo(usd, 6);
    expect(plan.totalQty).toBe(100000);
    expect(plan.weightedAvgPx).toBeCloseTo(usd / 100000, 10);
  });
  it('유동성: +2% 이내 호가 / 보유금액', () => {
    expect(plan.liquidity.depthUsd).toBe(15000); // 0.124, 0.125 (<= 0.12546)
    expect(plan.liquidity.holdingUsd).toBeCloseTo(12300, 6);
    expect(plan.liquidity.sellableFraction).toBe(1);
    const big = buildExitLadder({ ...base, holdingQty: 1_000_000, bookAsks: book });
    expect(big.liquidity.sellableFraction).toBeCloseTo(15000 / 123000, 10);
    expect(big.liquidity.label).toContain('12%');
  });
  it('보유 수량 모름: 수량·금액 null, 비용 null, 안내', () => {
    const p = buildExitLadder({ ...base, holdingQty: null, bookAsks: book });
    expect(p.steps.length).toBe(4);
    expect(p.steps.every((s) => s.qty === null && s.usd === null && s.scrapeCostBps === null)).toBe(true);
    expect(p.totalUsd).toBeNull();
    expect(p.weightedAvgPx).toBeNull();
    expect(p.holdingNote).toContain('미확인');
    expect(p.liquidity.sellableFraction).toBeNull();
  });
  it('호가 없음: 비용 null + 안내, 벽 단계 없음', () => {
    const p = buildExitLadder({ ...base, holdingQty: 1000, bookAsks: null });
    expect(p.steps.every((s) => s.scrapeCostBps === null)).toBe(true);
    expect(p.steps.some((s) => s.basis === 'liquidity_wall')).toBe(false);
    expect(p.bookNote).toContain('호가 데이터 없음');
    expect(p.liquidity.depthUsd).toBeNull();
  });
  it('중복 제거: 벽이 고점과 겹치면 하나만, 비율은 총합 유지', () => {
    const p = buildExitLadder({ ...base, price: 0.15, recentHigh: 0.16, holdingQty: 1000, bookAsks: [[0.16, 99999]] });
    const prices = p.steps.map((s) => s.targetPx);
    expect(new Set(prices).size).toBe(prices.length);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(p.steps.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(100, 6);
  });
  it('고점이 현재가 이하면 단계 없음', () => {
    expect(buildExitLadder({ ...base, price: 0.2, holdingQty: 10 }).steps).toEqual([]);
  });
  it('확정 라벨 / 사용자 비율', () => {
    const p = buildExitLadder({ ...base, holdingQty: 1000, bookAsks: book, proposedQtyPct: [50, 30, 10, 10], confirmed: true });
    expect(p.steps[0]!.qty).toBe(500);
    expect(p.steps[0]!.label).toBe('확정');
  });
  it('roundStep / defaultRoundStep', () => {
    expect(defaultRoundStep(0.123)).toBeCloseTo(0.01, 12);
    const p = buildExitLadder({ ...base, holdingQty: 1, roundStep: 0.005 });
    expect(p.steps[0]!.targetPx).toBeCloseTo(0.125, 10);
  });
});

describe('안전', () => {
  it('주문 안내 문구 상수와 plan 에 포함', () => {
    expect(NO_ORDER_NOTE).toBe('실제 매도 주문은 나가지 않습니다 · 계획 카드');
    expect(buildExitLadder({ ...base, holdingQty: 1 }).noOrderNote).toBe(NO_ORDER_NOTE);
  });
  it('place/sell/order 이름의 export 없음', () => {
    expect(Object.entries(mod).filter(([k, v]) => typeof v === 'function' && /place|sell|order/i.test(k)).map(([k]) => k)).toEqual([]);
  });
});
