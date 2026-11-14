/**
 * Pins the rule the 2026-11-15 audit found broken (23 limit fills on prices from before their card): a fill, a stop and a
 * target are judged only on data from after the card was made. Each scenario is run, then every price from before
 * `createdAt` is scrambled — wicks through the entry, the stop and the target — and the result must not move. The candle
 * in progress at `createdAt` keeps only its close (it closes after the card exists); its open, high and low are scrambled.
 * The same scramble under the old rules does move a result, so the check can catch a lookback.
 */
import { describe, expect, it } from 'vitest';
import type { FrozenSetup } from '../../shared/entry-plan';
import type { CardInput } from '../../shared/paperbook';
import { evaluateCard, M5_MS, RULES_OLD, type M5 } from './cardEval';
import { advanceSetup, FOUR_H_MS, type Bar } from './entryPlan';

const S = Date.UTC(2026, 10, 14, 0); // the signal bar's close (a 4H boundary)
const CREATED = S + 32 * 60_000 + 30_000; // mid-candle, 32.5 min into the bar in progress
const NOW = S + 40 * FOUR_H_MS;

/** A seeded generator, so a failure reproduces. */
function rng(seed: number) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; }; }

/** Wild prices for everything before the card: each candle spans from 0.5× to 1.5× of `px`, in random order. */
function scramble<T extends M5 | Bar>(bars: readonly T[], createdAt: number, span: number, px: number, seed: number): T[] {
  const r = rng(seed);
  return bars.map((b) => {
    const [open, , , , close] = b;
    if (open >= createdAt) return b;
    const a = px * (0.5 + r()), z = px * (0.5 + r()), lo = Math.min(a, z, px * 0.5), hi = Math.max(a, z, px * 1.5);
    // wholly before the card: every field is free; the candle in progress keeps its close (it closes after the card)
    const c = open + span <= createdAt ? lo + (hi - lo) * r() : close;
    return [open, lo + (hi - lo) * r(), Math.max(hi, c), Math.min(lo, c), c] as T;
  });
}

const m5 = (n: number, f: (i: number, open: number) => [number, number, number, number]): M5[] =>
  Array.from({ length: n }, (_, i) => { const o = S + i * M5_MS; return [o, ...f(i, o)] as M5; });
const at = (ms: number) => Math.floor((ms - S) / M5_MS);

describe('a fill, stop and target use only data from after the card (5m re-check, the book\'s rules)', () => {
  const base: CardInput = { id: 'c', key: 'k', sym: 'X', dir: 'LONG', triggerType: 'zone_touch', createdAt: CREATED, signalBarClose: S, expiresAt: S + 6 * FOUR_H_MS, entry: 100, sl: 95, t1: 115 };
  const flatAt = (px: number, set: Record<number, [number, number, number, number]>) => m5(40 * 48, (i) => set[i] ?? [px, px, px, px]);
  const after = at(CREATED) + 3; // a candle opened after the card
  const scenarios: { name: string; c: CardInput; bars: M5[]; want: string }[] = [
    { name: 'limit long → target', c: base, bars: flatAt(105, { [after]: [105, 105, 99.5, 101], [after + 20]: [110, 116, 109, 114] }), want: 'target' },
    { name: 'limit long → stop', c: base, bars: flatAt(105, { [after]: [105, 105, 99.5, 101], [after + 20]: [99, 99, 94, 96] }), want: 'stop' },
    { name: 'limit short → target', c: { ...base, dir: 'SHORT', entry: 100, sl: 105, t1: 85 }, bars: flatAt(95, { [after]: [95, 100.5, 95, 99], [after + 9]: [90, 91, 84, 86] }), want: 'target' },
    { name: 'limit long → no fill (only the time before the card touched)', c: base, bars: flatAt(105, {}), want: 'no_fill' },
    { name: 'close reclaim → target', c: { ...base, triggerType: 'close_reclaim', t1: 130 }, bars: flatAt(99, { 47: [99, 101, 99, 101], 60: [101, 131, 100, 129] }), want: 'target' },
    { name: 'close rejection short → stop', c: { ...base, dir: 'SHORT', triggerType: 'close_rejection', entry: 100, sl: 105, t1: 70 }, bars: flatAt(101, { 47: [101, 101, 99, 99], 70: [99, 106, 98, 104] }), want: 'stop' },
  ];
  for (const s of scenarios) {
    it(`${s.name}: unchanged when every price before the card is scrambled`, () => {
      const want = evaluateCard(s.c, s.bars, NOW);
      expect(want.outcome).toBe(s.want);
      if (want.fillAt !== null) expect(want.fillAt).toBeGreaterThanOrEqual(s.c.createdAt);
      if (want.exitAt !== null && want.fillAt !== null) expect(want.exitAt).toBeGreaterThan(want.fillAt);
      for (let seed = 1; seed <= 60; seed++) expect(evaluateCard(s.c, scramble(s.bars, s.c.createdAt, M5_MS, 100, seed), NOW)).toEqual(want);
    });
  }
  it('the scramble is able to catch a lookback: under the old rules (fills on earlier candles) results do move', () => {
    const s = scenarios[3]!;
    const moved = Array.from({ length: 60 }, (_, i) => evaluateCard(s.c, scramble(s.bars, s.c.createdAt, M5_MS, 100, i + 1), NOW, [], RULES_OLD));
    expect(moved.some((e) => e.outcome !== 'no_fill')).toBe(true);
    expect(moved.filter((e) => e.fillAt !== null).every((e) => e.beforeCard)).toBe(true);
  });
  it('random walks: no fill is ever stamped before the card, no exit before the fill', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = rng(seed);
      let p = 100;
      const bars = m5(40 * 48, () => { const o = p; p *= 1 + (r() - 0.5) * 0.02; const h = Math.max(o, p) * (1 + r() * 0.01), l = Math.min(o, p) * (1 - r() * 0.01); return [o, h, l, p]; });
      for (const triggerType of ['zone_touch', 'close_reclaim'] as const) {
        const e = evaluateCard({ ...base, triggerType, entry: 99, sl: 96, t1: 108 }, bars, NOW);
        if (e.fillAt !== null) expect(e.fillAt).toBeGreaterThanOrEqual(CREATED);
        if (e.exitAt !== null && e.fillAt !== null) expect(e.exitAt).toBeGreaterThan(e.fillAt);
      }
    }
  });
});

describe('the same for the 4H engine (entry-frozen.json\'s own status)', () => {
  const frozen = (over: Partial<FrozenSetup>): FrozenSetup => ({
    key: 'X:LONG:S100', sym: 'XUSDT', dir: 'LONG', zoneId: 'z', tf: '4h', createdAt: CREATED, signalBarClose: S, triggerType: 'zone_touch', triggerPrice: 100,
    expiryBars: 6, expiresAt: S + 6 * FOUR_H_MS, invalidation: { side: 'close_below', level: 95 }, entry: 100, sl: 95, t1: 115, t2: null, R1: 3, R2: null, warn: [], atr: 1,
    status: 'pending', statusAt: CREATED, t1Hit: false, checkedTo: S, ...over,
  });
  const bars = (set: Record<number, [number, number, number, number]>, px: number): Bar[] => Array.from({ length: 12 }, (_, i) => [S + i * FOUR_H_MS, ...(set[i] ?? [px, px, px, px])] as Bar);
  const cases: { name: string; f: Partial<FrozenSetup>; b: Bar[]; want: string }[] = [
    { name: 'limit → target', f: {}, b: bars({ 1: [105, 105, 99, 102], 2: [102, 116, 101, 114] }, 105), want: 'target' },
    { name: 'limit → stop', f: {}, b: bars({ 1: [105, 105, 99, 102], 3: [100, 100, 94, 96] }, 105), want: 'stopped' },
    { name: 'limit → expired (only the bar in progress at the freeze touched)', f: {}, b: bars({}, 105), want: 'expired' },
    { name: 'close reclaim → target', f: { triggerType: 'close_reclaim', t1: 130 }, b: bars({ 0: [99, 101, 99, 101], 2: [101, 131, 100, 129] }, 99.5), want: 'target' },
  ];
  for (const k of cases) {
    it(`${k.name}: unchanged when the bar in progress at the freeze is scrambled (its close kept)`, () => {
      const want = advanceSetup(frozen(k.f), k.b, NOW);
      expect(want.status).toBe(k.want);
      for (let seed = 1; seed <= 60; seed++) expect(advanceSetup(frozen(k.f), scramble(k.b, CREATED, FOUR_H_MS, 100, seed), NOW)).toEqual(want);
    });
  }
});
