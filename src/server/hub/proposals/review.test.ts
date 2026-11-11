import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from './rules';
import { decidePromotion, neighbors, REVIEW } from './review';

/** Deterministic pseudo-noise around a mean (no Math.random): n values, sd ≈ 1. */
const series = (n: number, mean: number, seed = 1): number[] => {
  let s = seed; const out: number[] = [];
  for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; out.push(mean + ((s / 0x7fffffff) - 0.5) * 3.46); }
  return out;
};
const o = { k: 3, alpha: 0.05, minOosN: 150, recentPromotion: false };
const cur = { is: series(400, -0.2, 1), oos: series(400, -0.2, 2) };

describe('decidePromotion', () => {
  it('a clearly better candidate (IS and OOS) is adopted', () => {
    const v = decidePromotion(cur, { is: series(400, 0.1, 3), oos: series(400, 0.1, 4) }, o);
    expect(v.adopt).toBe(true); expect(v.decision).toBe('adopt'); expect(v.diffLo!).toBeGreaterThan(0);
  });
  it('a worse candidate is rejected', () => {
    const v = decidePromotion(cur, { is: series(400, -0.5, 5), oos: series(400, -0.5, 6) }, o);
    expect(v.adopt).toBe(false); expect(v.decision).toBe('reject'); expect(v.reason).toContain('현행보다');
  });
  it('better on OOS only (IS not better) is rejected as a likely fluke', () => {
    const v = decidePromotion(cur, { is: series(400, -0.4, 7), oos: series(400, 0.1, 8) }, o);
    expect(v.adopt).toBe(false); expect(v.reason).toContain('IS');
  });
  it('too few OOS trades is rejected whatever the mean', () => {
    const v = decidePromotion(cur, { is: series(400, 0.5, 9), oos: series(80, 0.5, 10) }, o);
    expect(v.adopt).toBe(false); expect(v.reason).toContain('표본 부족');
  });
  it('a thin current baseline holds the comparison', () => {
    const v = decidePromotion({ is: cur.is, oos: series(50, -0.2, 11) }, { is: series(400, 0.5, 12), oos: series(400, 0.5, 13) }, o);
    expect(v.adopt).toBe(false); expect(v.decision).toBe('hold');
  });
  it('a small edge that does not clear the multiple-comparison CI is rejected', () => {
    const v = decidePromotion({ is: series(200, -0.2, 14), oos: series(200, -0.2, 15) }, { is: series(200, -0.18, 16), oos: series(200, -0.17, 17) }, o);
    expect(v.adopt).toBe(false); expect(v.reason).toMatch(/통계적으로 불충분|낫지 않음|낮거나/);
  });
  it('a stricter α (more candidates) is no easier to pass than a looser one', () => {
    const c = { is: series(300, -0.05, 18), oos: series(300, -0.08, 19) };
    const base = { is: series(300, -0.2, 20), oos: series(300, -0.2, 21) };
    const a = decidePromotion(base, c, { ...o, k: 1 }), b = decidePromotion(base, c, { ...o, k: 20 });
    if (b.adopt) expect(a.adopt).toBe(true);
    if (a.diffLo !== null && b.diffLo !== null) expect(b.diffLo).toBeLessThanOrEqual(a.diffLo);
  });
  it('a recent promotion holds a winner instead of adopting it', () => {
    const v = decidePromotion(cur, { is: series(400, 0.1, 3), oos: series(400, 0.1, 4) }, { ...o, recentPromotion: true });
    expect(v.adopt).toBe(false); expect(v.decision).toBe('hold');
  });
  it('the absolute pass flag is separate: better than current but still negative → adopt with pass=false', () => {
    const v = decidePromotion(cur, { is: series(400, -0.05, 22), oos: series(400, -0.05, 23) }, o);
    if (v.adopt) expect(v.pass).toBe(false);
  });
  it('guard constants are the documented ones', () => { expect(REVIEW).toMatchObject({ minOosN: 150, topK: 3, alpha: 0.05, minDaysBetween: 3 }); });
});

describe('neighbors', () => {
  const ns = neighbors(DEFAULT_PARAMS);
  it('each candidate differs from the current and never leaves the guard rails', () => {
    expect(ns.length).toBeGreaterThan(8);
    for (const c of ns) {
      expect(JSON.stringify(c.params)).not.toBe(JSON.stringify(DEFAULT_PARAMS));
      expect(c.params.slMinPct).toBeGreaterThanOrEqual(0.008); expect(c.params.slMinPct).toBeLessThanOrEqual(0.03);
      expect(c.params.slMaxPct).toBeGreaterThan(c.params.slMinPct);
      expect(c.params.t1R).toBeGreaterThanOrEqual(1.2); expect(c.params.t2R).toBeGreaterThan(c.params.t1R);
      expect(c.params.flowMin).toBeGreaterThanOrEqual(0.5);
    }
  });
  it('labels are unique so the trial log is unambiguous', () => { expect(new Set(ns.map((c) => c.label)).size).toBe(ns.length); });
});
