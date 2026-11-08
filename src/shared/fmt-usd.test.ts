import { describe, expect, it } from 'vitest';
import { fmtUsdCompact } from './fmt-usd';

describe('fmtUsdCompact', () => {
  it('units: K / M / B / T with the spec examples', () => {
    expect(fmtUsdCompact(950_000)).toBe('$950K');
    expect(fmtUsdCompact(250_000_000)).toBe('$250M');
    expect(fmtUsdCompact(1_200_000_000)).toBe('$1.2B');
    expect(fmtUsdCompact(1_500_000_000_000)).toBe('$1.5T');
    expect(fmtUsdCompact(9_687_304)).toBe('$9.7M');
    expect(fmtUsdCompact(6_695_673)).toBe('$6.7M');
    expect(fmtUsdCompact(38_300_000)).toBe('$38M');
    expect(fmtUsdCompact(1_617_000_000_000)).toBe('$1.6T');
  });
  it('boundaries and rounding: unit edges, roll-over at 999.5+, trailing .0 dropped, plain dollars under 1000', () => {
    expect(fmtUsdCompact(999)).toBe('$999');
    expect(fmtUsdCompact(999.4)).toBe('$999');
    expect(fmtUsdCompact(1_000)).toBe('$1K');
    expect(fmtUsdCompact(1_049)).toBe('$1K');
    expect(fmtUsdCompact(1_050)).toBe('$1.1K');
    expect(fmtUsdCompact(9_949)).toBe('$9.9K');
    expect(fmtUsdCompact(9_950)).toBe('$10K');
    expect(fmtUsdCompact(999_499)).toBe('$999K');
    expect(fmtUsdCompact(999_500)).toBe('$1M');
    expect(fmtUsdCompact(999_999_999)).toBe('$1B');
    expect(fmtUsdCompact(1_000_000_000)).toBe('$1B');
    expect(fmtUsdCompact(1_040_000_000)).toBe('$1B');
    expect(fmtUsdCompact(1_050_000_000)).toBe('$1.1B');
    expect(fmtUsdCompact(123_456_789_012_345)).toBe('$123T');
    expect(fmtUsdCompact(9_999_000_000_000_000)).toBe('$9999T');
  });
  it('null / undefined / NaN / Infinity → —, real 0 → $0, negatives keep the sign', () => {
    expect(fmtUsdCompact(null)).toBe('—');
    expect(fmtUsdCompact(undefined)).toBe('—');
    expect(fmtUsdCompact(Number.NaN)).toBe('—');
    expect(fmtUsdCompact(Number.POSITIVE_INFINITY)).toBe('—');
    expect(fmtUsdCompact(0)).toBe('$0');
    expect(fmtUsdCompact(0.4)).toBe('$0');
    expect(fmtUsdCompact(-1_200_000)).toBe('-$1.2M');
    expect(fmtUsdCompact(-12)).toBe('-$12');
  });
});
