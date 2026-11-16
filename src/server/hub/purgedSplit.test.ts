import { describe, expect, it } from 'vitest';
import { H4_MS, purgedSplit } from './purgedSplit';

const H = 3_600_000;
const SINCE = Date.UTC(2026, 10, 15, 15); // 2026-11-16 00:00 KST, inside the 12–16 UTC block
const TEST_FROM = Date.UTC(2026, 10, 15, 16);
type T = { id: string; at: number; label: number | null };
const split = (xs: T[], since = SINCE, embargoMs = 4 * H) => purgedSplit(xs, (x) => x.at, (x) => x.label, { since, embargoMs });
const ids = (xs: T[]) => xs.map((x) => x.id).sort();

describe('전진 판정 · 학습 라벨 누수 막기 (purgedSplit)', () => {
  it('the test starts at the first whole 4H block at/after the registration; the straddling block is gap / embargo, never split', () => {
    const s = split([
      { id: 'train', at: SINCE - 8 * H, label: SINCE - 7 * H },
      { id: 'emb', at: SINCE - 2 * H, label: SINCE - H }, // 13:00, in the 12–16 block and the 4H embargo
      { id: 'gap', at: SINCE + 30 * 60_000, label: null }, // 15:30, after the registration but in the straddling block
      { id: 'test', at: TEST_FROM, label: null },
    ]);
    expect(s.testFrom).toBe(TEST_FROM);
    expect(ids(s.train)).toEqual(['train']); expect(ids(s.embargoed)).toEqual(['emb']); expect(ids(s.gap)).toEqual(['gap']); expect(ids(s.test)).toEqual(['test']);
  });
  it('a label at exactly the test start is known; one a moment later purges the trade — and its whole 4H block', () => {
    const b = Date.UTC(2026, 10, 15, 0); // the 00–04 UTC block, well before the embargo
    const known = split([{ id: 'a', at: b, label: TEST_FROM }, { id: 'b', at: b + H, label: b + 2 * H }]);
    expect(ids(known.train)).toEqual(['a', 'b']); expect(known.purged).toEqual([]);
    const late = split([{ id: 'a', at: b, label: TEST_FROM + 1 }, { id: 'b', at: b + H, label: b + 2 * H }, { id: 'c', at: b + 4 * H, label: b + 5 * H }]);
    expect(ids(late.purged)).toEqual(['a', 'b']); // b closed long before, but shares a's block
    expect(ids(late.train)).toEqual(['c']);
  });
  it('a trade still open when the test starts (no label) purges its block', () => {
    const b = Date.UTC(2026, 10, 14, 20);
    const s = split([{ id: 'open', at: b + H, label: null }, { id: 'done', at: b + 2 * H, label: b + 3 * H }]);
    expect(ids(s.purged)).toEqual(['done', 'open']); expect(s.train).toEqual([]);
  });
  it('the embargo is whole blocks before the test start: 4H ⇒ the 12–16 block; 8H ⇒ also the 08–12 block', () => {
    const at = Date.UTC(2026, 10, 15, 9);
    expect(ids(split([{ id: 'x', at, label: at + H }]).train)).toEqual(['x']);
    expect(ids(split([{ id: 'x', at, label: at + H }], SINCE, 8 * H).embargoed)).toEqual(['x']);
  });
  it('a registration on a block boundary has no gap', () => {
    const s = split([{ id: 'x', at: TEST_FROM - 1, label: TEST_FROM - 1 }, { id: 'y', at: TEST_FROM, label: null }], TEST_FROM);
    expect(s.testFrom).toBe(TEST_FROM); expect(s.gap).toEqual([]); expect(ids(s.embargoed)).toEqual(['x']); expect(ids(s.test)).toEqual(['y']);
  });
  it('every 4H block lands in exactly one part, every item once', () => {
    let seed = 7; const r = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const xs: T[] = Array.from({ length: 500 }, (_, i) => { const at = SINCE - 72 * H + Math.floor(r() * 120 * H); return { id: `i${i}`, at, label: r() < 0.2 ? null : at + Math.floor(r() * 30 * H) }; });
    const s = split(xs);
    const parts = { train: s.train, purged: s.purged, embargoed: s.embargoed, gap: s.gap, test: s.test };
    expect(Object.values(parts).reduce((n, p) => n + p.length, 0)).toBe(xs.length);
    const owner = new Map<number, Set<string>>();
    for (const [k, p] of Object.entries(parts)) for (const x of p) { const b = Math.floor(x.at / H4_MS); owner.set(b, (owner.get(b) ?? new Set()).add(k === 'gap' || k === 'embargoed' ? 'straddle' : k)); }
    for (const [, ks] of owner) expect(ks.size).toBe(1);
    for (const x of s.train) expect(x.label !== null && x.label <= s.testFrom).toBe(true);
  });
});
