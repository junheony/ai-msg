import { describe, expect, it } from 'vitest';
import { SPARK_GAP_MS, sparkGaps, sparkScale, sparkSegments } from './spark-segments';

const H = 3_600_000;
const p = (h: number, v = 100) => ({ t: h * H, v });

describe('sparkSegments', () => {
  it('keeps one solid run while every step is 12h or less', () => {
    const s = sparkSegments([p(0), p(6), p(18)]);
    expect(s.map((x) => x.kind)).toEqual(['solid']);
    expect(s[0]!.pts).toHaveLength(3);
  });

  it('bridges a gap over 12h with a dashed segment from the last real point to the next one', () => {
    const s = sparkSegments([p(0, 1), p(1, 2), p(30, 3), p(31, 4), p(80, 5)]);
    expect(s.map((x) => x.kind)).toEqual(['solid', 'gap', 'solid', 'gap', 'solid']);
    expect(s[1]!.pts).toEqual([p(1, 2), p(30, 3)]);
    expect(sparkGaps(s)).toEqual([[1 * H, 30 * H], [31 * H, 80 * H]]);
  });

  it('never invents points: every drawn point is an input point', () => {
    const input = [p(0, 1), p(20, 2), p(21, 3)];
    const drawn = sparkSegments(input).flatMap((x) => x.pts);
    for (const d of drawn) expect(input).toContainEqual(d);
  });

  it('sorts by time and drops non-finite values', () => {
    const s = sparkSegments([p(2), { t: NaN, v: 1 }, p(1), { t: 5 * H, v: Infinity }]);
    expect(s[0]!.pts.map((x) => x.t)).toEqual([H, 2 * H]);
  });

  it('exactly 12h is not a gap', () => {
    expect(sparkSegments([p(0), { t: SPARK_GAP_MS, v: 1 }]).map((x) => x.kind)).toEqual(['solid']);
  });

  it('empty in, empty out', () => { expect(sparkSegments([])).toEqual([]); });
});

describe('sparkScale', () => {
  it('maps first/last time to the padded edges and hi value to the top', () => {
    const f = sparkScale([p(0, 10), p(10, 20)], 160, 40, 4);
    expect(f(p(0, 10))).toEqual([2, 36]);
    expect(f(p(10, 20))).toEqual([158, 4]);
  });
});
