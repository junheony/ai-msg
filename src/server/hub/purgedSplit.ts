/**
 * 전진 판정의 학습·시험 나누기 (2026-11-16, 학습 라벨 누수 막기 — astra 교차 리뷰). Pure. The rule, fixed here and in the
 * registration (shared/paperbook.ts WITH_TREND_REG):
 *   - the unit is the 4H block of the card's time (UTC-aligned, as the forward check counts blocks); a block is never split:
 *     it is wholly train, embargo, gap or test;
 *   - the test starts at the first block that begins at/after the registration (`testFrom`); a block that straddles the
 *     registration is `gap` (its later cards) / `embargoed` (its earlier ones) — neither learns nor is judged;
 *   - embargo: the `embargoMs` before `testFrom` (whole blocks) is not learned from either;
 *   - purge: a train block is used only when every trade in it had its label (closed, `labelAt ≤ testFrom`) by the time the
 *     test starts; one still open then (or never labelled) purges the whole block. A label at exactly `testFrom` counts as known.
 */
export const H4_MS = 4 * 3_600_000;

export interface SplitRule { since: number; embargoMs: number; blockMs?: number }
export interface Split<T> { testFrom: number; train: T[]; purged: T[]; embargoed: T[]; gap: T[]; test: T[] }

/** `at` = the card's time (its block), `labelAt` = when its result became known (null = not yet). */
export function purgedSplit<T>(items: readonly T[], at: (x: T) => number, labelAt: (x: T) => number | null, rule: SplitRule): Split<T> {
  const B = rule.blockMs ?? H4_MS;
  const testFrom = Math.ceil(rule.since / B) * B;
  const embargoFrom = testFrom - Math.ceil(rule.embargoMs / B) * B;
  const out: Split<T> = { testFrom, train: [], purged: [], embargoed: [], gap: [], test: [] };
  const blocks = new Map<number, T[]>();
  for (const x of items) {
    const t = at(x);
    if (t >= testFrom) out.test.push(x);
    else if (t >= rule.since) out.gap.push(x);
    else if (t >= embargoFrom) out.embargoed.push(x);
    else { const b = Math.floor(t / B); const xs = blocks.get(b) ?? []; xs.push(x); blocks.set(b, xs); }
  }
  for (const xs of blocks.values()) {
    const known = xs.every((x) => { const l = labelAt(x); return l !== null && l <= testFrom; });
    (known ? out.train : out.purged).push(...xs);
  }
  return out;
}
