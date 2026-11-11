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

/** 5-minute bars (3 h back from `T`) that zig-zag through `turns`, `per` bars between turns: high/low are the bar's own open/close. */
const zig = (turns: number[], per: number, end = T): FlowSymbolView['targets']['candles'] => {
  const closes: number[] = [];
  for (let i = 1; i < turns.length; i++) for (let j = 1; j <= per; j++) closes.push(turns[i - 1]! + ((turns[i]! - turns[i - 1]!) * j) / per);
  const t0 = end - (closes.length - 1) * 300_000;
  return closes.map((c, i) => { const o = i === 0 ? turns[0]! : closes[i - 1]!; return [t0 + i * 300_000, o, Math.max(o, c), Math.min(o, c), c]; });
};
/** ARIA's last 3 h: low 0.255, high 0.28, price kept turning at 0.27, last hour tight around 0.27. */
const ARIA_TURNS = [0.262, 0.255, 0.27, 0.262, 0.27, 0.26, 0.28, 0.27, 0.2706, 0.2694, 0.2704, 0.2696, 0.2705];
const aria = (price: number | null, over: Partial<FlowSymbolView['targets']> = {}): FlowSymbolView => {
  const q = quiet();
  return { ...q, price, targets: { ...q.targets, candles5: zig(ARIA_TURNS, 3), ...over } };
};

describe('buildVerdict — 근처 1–3시간 박스만', () => {
  it('ARIA: 박스 0.255~0.28 · 중립 · 0.27 지키는지 확인 (문장 형식 고정)', () => {
    const v = buildVerdict(aria(0.2705));
    expect(v.sentence).toBe('박스권 0.255~0.28 · 중립 · 0.27 지키는지 확인');
    expect(v.badge).toBe('중립'); expect(v.tone).toBe('');
    expect(v.box).toMatchObject({ lo: 0.255, hi: 0.28, pivot: 0.27 });
    expect(v.resistance).toMatchObject({ side: 'up', price: 0.28 }); expect(v.support).toMatchObject({ side: 'down', price: 0.255 });
  });
  it('far swings, volume nodes and sweep levels never reach the sentence (0.1783 / 0.3543)', () => {
    const b = bearish();
    const far: FlowSymbolView['targets']['candles'] = [[T - 70 * 3_600_000, 0.3, 0.3543, 0.29, 0.3], [T - 60 * 3_600_000, 0.29, 0.3, 0.1783, 0.2]];
    const v = buildVerdict({ ...aria(0.2705, { candles: far, levels: [{ id: 'hvn', kind: 'hvn', side: 'down', lo: 0.1783, hi: 0.18, price: 0.1783, label: '매물대' } as never] }), driver: b.driver, walls: b.walls });
    expect(v.sentence).toBe('박스권 0.255~0.28 · 중립 · 0.27 지키는지 확인');
    expect(`${v.sentence} ${v.action}`).not.toMatch(/0\.1783|0\.3543|0\.2605/);
    expect(v.resistance?.price).toBe(0.28);
  });
  it('a swing older than 3 h is ignored: only the last 3 h of 5-minute bars count', () => {
    const old = zig([0.2, 0.35, 0.2], 4, T - 4 * 3_600_000);
    const v = buildVerdict(aria(0.2705, { candles5: [...old, ...zig(ARIA_TURNS, 3)] }));
    expect(v.sentence).toBe('박스권 0.255~0.28 · 중립 · 0.27 지키는지 확인');
  });
  it('the newest low (no bars after it yet, so not a swing) still bounds the box', () => {
    const v = buildVerdict(aria(0.2515, { candles5: zig([...ARIA_TURNS, 0.2508], 3) }));
    expect(v.box?.lo).toBe(0.2508); expect(v.sentence).toMatch(/^박스권 0\.2508~0\.2705 · 하단 부근/);
  });
  it('price near the top / under the pivot / outside the box changes the stance and the verb', () => {
    expect(buildVerdict(aria(0.2795)).sentence).toBe('박스권 0.255~0.28 · 상단 부근 · 0.27 지키는지 확인');
    expect(buildVerdict(aria(0.2795)).action).toContain('0.28 거부 확인 후 숏');
    expect(buildVerdict(aria(0.2565)).sentence).toBe('박스권 0.255~0.28 · 하단 부근 · 0.27 회복하는지 확인');
    expect(buildVerdict(aria(0.285)).badge).toBe('상단 돌파'); expect(buildVerdict(aria(0.285)).tone).toBe('pos');
    expect(buildVerdict(aria(0.25)).badge).toBe('하단 이탈'); expect(buildVerdict(aria(0.25)).tone).toBe('neg');
  });
  it('without 5 m bars it falls back to 15 m; with too few bars it says it is still gathering', () => {
    const m15 = zig(ARIA_TURNS, 1).map((c, i, a) => [T - (a.length - 1 - i) * 900_000, c[1], c[2], c[3], c[4]] as FlowSymbolView['targets']['candles'][number]);
    expect(buildVerdict(aria(0.2705, { candles5: undefined, candles15: m15 })).sentence).toMatch(/^박스권 0\.\d+~0\.\d+ · /);
    expect(buildVerdict(aria(0.2705, { candles5: undefined }))).toMatchObject({ badge: '모으는 중', sentence: '데이터를 모으는 중', action: '판단 보류', resistance: null, support: null, box: null });
  });
  it('a raised distribution score is named in the action', () => {
    const q = aria(0.2705);
    expect(buildVerdict({ ...q, driver: { ...q.driver, distribution: { score: 80, level: 'high', parts: { largeSell: 1, oiDrop: 1 } } } }).action).toContain('분산 주의');
  });
});

describe('edge + level helpers', () => {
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
