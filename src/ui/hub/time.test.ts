import { describe, expect, it } from 'vitest';
import { hhmmss } from './time';

describe('hhmmss', () => {
  it('is KST whatever the browser time zone', () => {
    expect(hhmmss(Date.UTC(2026, 10, 1, 3, 0, 5))).toBe('12:00:05');
    expect(hhmmss(Date.UTC(2026, 10, 1, 15, 0, 0))).toBe('00:00:00');
  });
});
