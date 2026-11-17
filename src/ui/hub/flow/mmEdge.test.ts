import { describe, expect, it } from 'vitest';
import type { FlowSymbolView } from '../../../shared/flow-types';
import { mmEdgeItems, markoutSummary, pushSkew, skewOf, sparkPoints } from './mmEdge';

const NOW = 10_000_000;
const view = (o: Record<string, unknown> = {}): FlowSymbolView => ({
  price: 100, priceAt: NOW, spark: Array.from({ length: 60 }, () => 100), depth: null, depthAt: NOW,
  large: { threshold: 1, sample: 0, m5: {}, m15: {}, recent: [] },
  fundingView: { rate: null, premium: null, side: null, stalled: false, priceChg1h: null }, oi: { value: null, change1h: null, change24h: null }, ...o,
} as unknown as FlowSymbolView);
const trade = (agoMs: number, side: 'buy' | 'sell', price = 100) => ({ at: NOW - agoMs, price, quote: 1e6, side, nearHigh: false, nearLow: false });

describe('mmEdge', () => {
  it('조용한 테이프면 항목 없음', () => { expect(mmEdgeItems(view(), NOW)).toEqual([]); });
  it('spark 점은 마지막이 현재가 시각', () => { const p = sparkPoints(view(), NOW); expect(p[59]!.t).toBe(NOW); expect(p[0]!.t).toBe(NOW - 59 * 60_000); });
  it('큰 체결이 방금이면 집계 중, 5분 지나 방향 이어지면 정보 있는 체결', () => {
    const fresh = view({ large: { recent: [trade(10_000, 'buy')] } });
    expect(mmEdgeItems(fresh, NOW)[0]!.text).toContain('집계 중');
    const spark = Array.from({ length: 60 }, (_, i) => 100 + (i >= 40 ? 0.5 : 0)); // 20분 전부터 100.5
    const old = view({ spark, large: { recent: [trade(15 * 60_000, 'buy', 100)] } });
    const m = markoutSummary(old, NOW)!;
    expect(m).toMatchObject({ total: 1, informed: 1, pending: 0 });
    expect(mmEdgeItems(old, NOW)[0]!.text).toContain('이어짐 1');
    expect(mmEdgeItems(old, NOW)[0]!.text).not.toContain('추정'); // said once on the panel (「추정치 포함」), not per row
  });
  it('호가 쏠림은 15% 이상일 때만, 변화율은 기록이 있을 때만', () => {
    const band = (bid: number, ask: number) => [{ pct: 0.01, bid, ask, bidQty: 0, askQty: 0, truncated: false }];
    expect(skewOf(view({ depth: band(100, 100) }))).toBe(0);
    expect(mmEdgeItems(view({ depth: band(100, 100) }), NOW)).toEqual([]);
    const v = view({ depth: band(300, 100) });
    expect(skewOf(v)).toBeCloseTo(0.5);
    const solo = mmEdgeItems(v, NOW)[0]!;
    expect(solo.text).toContain('아래 호가가 두꺼움'); expect(solo.text).not.toContain('두꺼워지는 중');
    const hist = [{ t: NOW - 240_000, skew: 0.1 }, { t: NOW, skew: 0.5 }];
    expect(mmEdgeItems(v, NOW, hist)[0]!.text).toContain('아래 두꺼워지는 중');
  });
  it('쏠림 기록은 10분 넘으면 버리고 같은 시각은 한 번만', () => {
    const v = view({ depth: [{ pct: 0.01, bid: 3, ask: 1, bidQty: 0, askQty: 0, truncated: false }] });
    const h1 = pushSkew([{ t: NOW - 11 * 60_000, skew: 0 }], v, NOW);
    expect(h1).toHaveLength(1);
    expect(pushSkew(h1, v, NOW)).toHaveLength(1);
  });
  it('펀딩: 롱 쏠림이면 아래쪽 압력, 중립이면 숨김', () => {
    const hot = mmEdgeItems(view({ fundingView: { rate: 0.0008, premium: 0.001, side: 'long', stalled: false, priceChg1h: 0 } }), NOW)[0]!;
    expect(hot.text).toContain('아래쪽(하락) 압력');
    expect(mmEdgeItems(view({ fundingView: { rate: 0.0001, premium: 0, side: null, stalled: false, priceChg1h: 0 } }), NOW)).toEqual([]);
  });
  it('변수명이 화면 문구에 없다', () => {
    const t = mmEdgeItems(view({ large: { recent: [trade(1000, 'sell')] }, fundingView: { rate: 0.001, premium: 0, side: 'long', stalled: false, priceChg1h: 0 } }), NOW).map((i) => i.label + i.text).join('');
    expect(t).not.toMatch(/markout|skew|funding|retPct|informed/i);
  });
});
