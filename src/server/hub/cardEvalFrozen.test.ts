import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { CardInput } from '../../shared/paperbook';
import { evaluateCard, M5_MS, RULES_CLOSE_FIX, RULES_OLD, RULES_RETEST, RULES_V2, type EvalRules, type M5 } from './cardEval';
import { FOUR_H_MS } from './entryPlan';

/**
 * 장부 v2 결과 불변 (2026-11-16 측정 보강): the book's rules and the scorecard's older rule sets give exactly what they gave
 * before the measurement rows were added — 400 seeded cards through seeded 5m walks, hashed. A change here is a change of
 * the book's entry, exit or fill rules, which needs the owner's approval, not a new hash.
 */
const S = Date.UTC(2026, 10, 10, 0);
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function fixture(seed: number): { c: CardInput; m5: M5[] } {
  const r = rng(seed);
  const dir = r() < 0.5 ? 'LONG' : 'SHORT';
  const triggerType = (['zone_touch', 'close_reclaim', 'close_rejection'] as const)[Math.floor(r() * 3)]!;
  const px = 100, sgn = dir === 'LONG' ? 1 : -1;
  const entry = px - sgn * (1 + r() * 3), sl = entry - sgn * (2 + r() * 3), t1 = entry + sgn * (8 + r() * 10);
  const signalBarClose = S + Math.floor(r() * 12) * FOUR_H_MS;
  const createdAt = signalBarClose + Math.floor(r() * 40) * 60_000;
  const c: CardInput = { id: `f${seed}`, key: `k${seed}`, sym: 'X', dir, triggerType, createdAt, signalBarClose, expiresAt: signalBarClose + 6 * FOUR_H_MS, entry, sl, t1 };
  const m5: M5[] = [];
  const n = Math.floor(r() * 48 * 34), vol = r() < 0.3 ? 0.0003 : 0.02;
  let p = vol < 0.001 ? entry : px; // a quiet walk from the entry: fills, then runs to the hold limit
  for (let i = 0; i < n; i++) {
    const o = p, cl = o * (1 + (r() - 0.5) * vol + (r() < 0.01 ? (r() - 0.5) * 0.15 : 0));
    m5.push([signalBarClose + i * M5_MS, o, Math.max(o, cl) * (1 + r() * vol * 0.2), Math.min(o, cl) * (1 - r() * vol * 0.2), cl]);
    p = cl;
  }
  return { c, m5 };
}
const run = (rules: EvalRules) => Array.from({ length: 400 }, (_, i) => { const { c, m5 } = fixture(i + 1); return evaluateCard(c, m5, S + 60 * FOUR_H_MS, [{ t: S + 30 * 3_600_000, rate: 0.0001 }], rules); });
// the open trade's last price (markPx / markAt, 2026-11-16) is a reading, not a rule: left out of the hash
const digest = (rules: EvalRules) => createHash('sha256').update(JSON.stringify(run(rules).map(({ markPx: _p, markAt: _a, ...e }) => e))).digest('hex').slice(0, 16);

describe('장부 v2 결과 불변', () => {
  it('the fixture reaches every outcome', () => {
    const seen = new Set(run(RULES_V2).map((e) => e.outcome));
    for (const o of ['waiting', 'no_fill', 'invalidated', 'dropped', 'open', 'stop', 'target', 'timeout'] as const) expect(seen, o).toContain(o);
  });
  it('the book rules and the older rule sets give the same results as before the measurement rows', () => {
    expect({ v2: digest(RULES_V2), old: digest(RULES_OLD), closeFix: digest(RULES_CLOSE_FIX), retest: digest(RULES_RETEST) }).toMatchInlineSnapshot(`
      {
        "closeFix": "dd969db92d986136",
        "old": "ebc8d215c8e9861f",
        "retest": "20b31bdc8e894844",
        "v2": "ea04530fb21dd675",
      }
    `);
  });
});
