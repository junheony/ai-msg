import { describe, expect, it } from 'vitest';
import { FAMILY_ATTEMPT_MS, setNetDefaults } from './netDefaults';

const fake = (start: number) => { let v = start; return { getDefaultAutoSelectFamilyAttemptTimeout: () => v, setDefaultAutoSelectFamilyAttemptTimeout: (x: number) => { v = x; } }; };

describe('net defaults', () => {
  it('raises Node\'s 250 ms per-family attempt to 2 s (Telegram over IPv4 takes ≈230 ms here)', () => {
    expect(setNetDefaults(fake(250))).toBe(FAMILY_ATTEMPT_MS);
  });
  it('keeps a higher value set from NODE_OPTIONS', () => {
    expect(setNetDefaults(fake(5000))).toBe(5000);
  });
});
