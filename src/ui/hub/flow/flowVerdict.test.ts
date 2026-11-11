import { describe, expect, it } from 'vitest';
import type { FlowSymbolView } from '../../../shared/flow-types';
import { buildVerdict, edgeItems, freshKeys, nearestLevel } from './flowVerdict';

const T = 1_700_000_000_000;
const win = (buy: number, sell: number) => ({ buy, sell, net: buy - sell });
const zeroL = { buy: 0, sell: 0, buyCount: 0, sellCount: 0, sellNearHigh: 0, buyNearLow: 0 };
const step = (key: 'p2' | 'p5' | 'level', price: number, dist: number, cost: number, m5: number | null) => ({ key, label: key === 'level' ? `저항 ${price}` : `${dist * 100}%`, price, dist, cost, truncated: false, minutes: { m5, m15: null } });
/** A quiet tape: nothing in it differs from normal. */
const quiet = (over: Partial<FlowSymbolView> = {}): FlowSymbolView => ({
  symbol: 'ARIAUSDT', cfg: { symbol: 'ARIAUSDT', up: [], down: [], flowThreshold: 1_000_000 }, price: 0.256, priceAt: T, mark: 0.256,
  windows: { m1: win(1, 1), m5: win(100_000, 100_000), h1: win(1, 1) }, liveSince: T, oi: { value: 1, change1h: 0, change24h: 0 }, funding: { rate: 0, nextAt: null },
  depth: null, depthAt: null, spark: [], heat: [], events: [], feed: 'ws', feedNote: null,
  oiPrice: [{ window: '5m', spanMin: 5, price: 0, oi: 0, kind: 'flat' }, { window: '15m', spanMin: 15, price: 0, oi: 0, kind: 'flat' }, { window: '1h', spanMin: 60, price: 0, oi: 0, kind: 'flat' }],
  spotFlow: { state: 'none', spotSymbol: null, fut: { m5: win(1, 1), m15: win(1, 1) }, spot: null, flag: 'n/a', alpha: 'n/a' },
  walls: [], wallEvents: [], large: { threshold: 20_000, sample: 10, m5: zeroL, m15: zeroL, recent: [] },
  fundingView: { rate: 0, premium: 0, side: null, stalled: false, priceChg1h: 0 },
  targets: { candles: [], levels: [], plan: null, weakness: { dir: 'long', score: 0, active: false, signals: [] }, zone: null, asOf: T },
  driver: { label: '추정', sweep: null, liq: null, distribution: { score: 10, level: 'low', parts: { largeSell: 0, oiDrop: 0 } } },
  ...over,
});
const bearish = (): FlowSymbolView => quiet({
  windows: { m1: win(1, 1), m5: win(200_000, 800_000), h1: win(1, 1) },
  oiPrice: [{ window: '5m', spanMin: 5, price: -0.01, oi: 0.02, kind: 'new-short' }, { window: '15m', spanMin: 15, price: -0.02, oi: 0.03, kind: 'new-short' }, { window: '1h', spanMin: 60, price: null, oi: null, kind: null }],
  walls: [{ side: 'ask', price: 0.256, notional: 19_500, dist: 0.0, ageMs: 1, refills: 0, state: 'steady' }, { side: 'bid', price: 0.25, notional: 80_000, dist: -0.023, ageMs: 1, refills: 0, state: 'steady' }],
  driver: {
    label: '추정', liq: null, distribution: { score: 20, level: 'low', parts: { largeSell: 0, oiDrop: 0 } },
    sweep: { up: { side: 'buy', pace: { m5: 0, m15: 0 }, steps: [step('level', 0.2605, 0.0176, 120_000, null)] }, down: { side: 'sell', pace: { m5: 120_000, m15: 0 }, steps: [step('level', 0.25, -0.023, 60_000, 0.5)] } },
  },
});

describe('buildVerdict', () => {
  it('bear: wall that must hold → retouch of the support, with the OI reason, badge and action', () => {
    const v = buildVerdict(bearish());
    expect(v.bias).toBe('bear'); expect(v.badge).toBe('숏 우세'); expect(v.tone).toBe('neg');
    expect(v.sentence).toBe('0.2560 매도벽 20K 못 뚫으면 0.2500 재터치 · 숏 밀어내림');
    expect(v.action).toBe('0.2605 위 안착 전엔 롱 보류 · 숏은 거부 확인 후');
    expect(v.support).toMatchObject({ price: 0.25, cost: 60_000, minutes: 0.5 });
    expect(v.resistance).toMatchObject({ price: 0.2605, cost: 120_000, minutes: null });
  });
  it('bull: a bid wall that holds → retouch of the resistance', () => {
    const b = bearish();
    const v = buildVerdict({ ...b, windows: { m1: win(1, 1), m5: win(900_000, 100_000), h1: win(1, 1) }, oiPrice: [{ window: '5m', spanMin: 5, price: 0.01, oi: 0.02, kind: 'new-long' }, { window: '15m', spanMin: 15, price: 0.02, oi: 0.03, kind: 'new-long' }, { window: '1h', spanMin: 60, price: null, oi: null, kind: null }] });
    expect(v.bias).toBe('bull'); expect(v.badge).toBe('롱 우세'); expect(v.tone).toBe('pos');
    expect(v.sentence).toBe('0.2500 매수벽 80K 지키면 0.2605 재터치 · 신규 롱이 밀어올림');
    expect(v.action).toContain('스윕 $120.0K 감안');
  });
  it('mixed signals → 중립, range between support and resistance, wait', () => {
    const v = buildVerdict({ ...bearish(), walls: [], windows: { m1: win(1, 1), m5: win(100_000, 100_000), h1: win(1, 1) }, oiPrice: [{ window: '15m', spanMin: 15, price: 0, oi: 0, kind: 'flat' }] });
    expect(v.bias).toBe('neutral'); expect(v.badge).toBe('중립'); expect(v.tone).toBe('');
    expect(v.sentence).toBe('0.2500–0.2605 사이 횡보'); expect(v.action).toBe('신호 엇갈림 · 관망');
  });
  it('a high distribution score tips a flat tape bearish and is named in the action', () => {
    const q = quiet({ driver: { label: '추정', sweep: null, liq: null, distribution: { score: 80, level: 'high', parts: { largeSell: 1, oiDrop: 1 } } } });
    const v = buildVerdict(q);
    expect(v.bias).toBe('bear'); expect(v.action).toContain('분산 주의');
  });
  it('without a book or any reading it says it is still gathering', () => {
    const v = buildVerdict(quiet({ windows: null, oiPrice: [] }));
    expect(v).toMatchObject({ bias: 'unknown', badge: '모으는 중', sentence: '데이터를 모으는 중', action: '판단 보류', resistance: null, support: null });
  });
  it('nearestLevel: engine level first, then the nearest wall, then the ±2 % step', () => {
    expect(nearestLevel(bearish(), 'up')?.kind).toBe('level');
    expect(nearestLevel(quiet({ walls: [{ side: 'ask', price: 0.27, notional: 1, dist: 0.05, ageMs: 1, refills: 0, state: 'new' }] }), 'up')).toMatchObject({ kind: 'wall', cost: null });
    const q = quiet({ driver: { ...quiet().driver, sweep: { up: { side: 'buy', pace: { m5: 0, m15: 0 }, steps: [step('p2', 0.261, 0.02, 5, null)] }, down: { side: 'sell', pace: { m5: 0, m15: 0 }, steps: [] } } } });
    expect(nearestLevel(q, 'up')).toMatchObject({ kind: 'pct', price: 0.261 });
    expect(nearestLevel(q, 'down')).toBeNull();
  });
});

describe('edgeItems', () => {
  it('a quiet tape has no edge at all (no plain values, no empty states)', () => {
    expect(edgeItems(quiet(), T)).toEqual([]);
  });
  it('lists only what differs: recent wall pull/refill, OI reading, big sells near the high, distribution, weakening', () => {
    const v = quiet({
      wallEvents: [
        { at: T - 60_000, kind: 'pull', side: 'bid', price: 0.25, notional: 300_000, spoof: true, refills: 0 },
        { at: T - 120_000, kind: 'refill', side: 'ask', price: 0.26, notional: 200_000, spoof: false, refills: 2 },
        { at: T - 30_000, kind: 'appear', side: 'ask', price: 0.27, notional: 100_000, spoof: false, refills: 0 },
        { at: T - 3_600_000, kind: 'pull', side: 'bid', price: 0.24, notional: 100_000, spoof: false, refills: 0 },
      ],
      oiPrice: [{ window: '15m', spanMin: 15, price: -0.01, oi: -0.02, kind: 'long-liq' }],
      large: { threshold: 20_000, sample: 10, m5: zeroL, m15: { ...zeroL, sellNearHigh: 500_000 }, recent: [] },
      driver: { ...quiet().driver, distribution: { score: 72, level: 'high', parts: { largeSell: 0.9, oiDrop: 0.5 } } },
      targets: { ...quiet().targets, weakness: { dir: 'long', score: 2, active: true, signals: [] }, zone: { lo: 0.289, hi: 0.292 } },
    });
    const items = edgeItems(v, T);
    expect(items.map((i) => i.label)).toEqual(['벽 취소', '벽 재충전', 'OI 15m', '큰 체결', '분산 점수', '플로우 약화']);
    expect(items[0]!.text).toContain('스푸핑 의심');
    expect(items[2]!.text).toContain('롱 청산');
    expect(items[3]!.text).toBe('고점 부근 큰 매도 $500.0K (15분)');
    expect(items[4]!.text).toBe('72 · 높음');
    expect(items[5]!.text).toContain('0.2890–0.2920');
  });
  it('freshKeys: first look highlights nothing; later only new keys or changed states', () => {
    const a = [{ key: 'oi', sig: 'new-long', tone: '' as const, label: 'OI', text: '' }, { key: 'dist', sig: 'watch', tone: '' as const, label: '', text: '' }];
    expect([...freshKeys(a, null)]).toEqual([]);
    const prev = new Map(a.map((i) => [i.key, i.sig] as [string, string]));
    expect([...freshKeys(a, prev)]).toEqual([]);
    const b = [{ ...a[0]!, sig: 'new-short' }, a[1]!, { key: 'weak', sig: '2', tone: '' as const, label: '', text: '' }];
    expect([...freshKeys(b, prev)].sort()).toEqual(['oi', 'weak']);
  });
});
