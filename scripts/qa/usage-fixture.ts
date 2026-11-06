/** BRIEF7c visual fixture. Synthetic display data; never evidence of live quota. */
import type { AccountUsage, UsageSnapshot } from '../../src/shared/usage-types';

export const usageFixtureClock = '2026-11-01T17:00:00.000Z'; // Nov 2, 02:00 KST
const window = (usedPct: number, resetsAt: string) => ({ usedPct, resetsAt });
const account = (remaining: number, resetsAt: string): AccountUsage => ({
  status: 'ok', fetchedAt: usageFixtureClock,
  fiveHour: window(0, '2026-11-01T20:00:00.000Z'),
  weekly: window(100 - remaining, resetsAt),
  fable: window(100, resetsAt),
});
export const usageFixture: UsageSnapshot = {
  generatedAt: usageFixtureClock, deckReachable: true, usageMode: 'cli',
  accounts: {
    a: account(37, '2026-11-03T15:00:00.000Z'),
    b: account(46, '2026-11-06T15:00:00.000Z'),
    c: account(38, '2026-11-03T15:00:00.000Z'),
  },
  gpt: { status: 'ok', fetchedAt: usageFixtureClock, fiveHour: window(0, '2026-11-01T20:00:00.000Z'), weekly: window(100, '2026-11-04T03:10:00.000Z'), fable: null },
  geminiSeats: {
    g1: { status: 'down', fetchedAt: usageFixtureClock, loggedIn: false, buckets: [] },
    g2: { status: 'down', fetchedAt: usageFixtureClock, loggedIn: false, buckets: [] },
  },
  grokSeats: {
    x1: {
      status: 'ok', lastTurnAt: usageFixtureClock, lastError: null, cooldownUntil: null,
      today: { inputTokens: 1200, outputTokens: 800, turns: 2, day: '2026-11-02' },
      billing: { usedPct: 29, windowStart: '2026-10-29T15:00:00.000Z', windowEnd: '2026-11-05T15:00:00.000Z', tier: 'SuperGrok', fetchedAt: usageFixtureClock, periodType: 'WEEKLY' },
    },
  },
};

/**
 * BRIEF22 visual fixture: the shape of the owner's popover screenshot (shots-polish/brief22/owner-limits.png) — A and C
 * nearly full (A read 3 hours ago), B low with its Fable window spent, GPT at 55% with no 5h value, both Gemini seats
 * logged out, Grok spent, Grok 2 at 29%. Synthetic display data for before/after shots only; never evidence of live quota.
 */
export const usageFixture22Clock = usageFixtureClock;
const at22 = (h: number) => new Date(Date.parse(usageFixture22Clock) + h * 3_600_000).toISOString();
export const usageFixture22: UsageSnapshot = {
  generatedAt: usageFixture22Clock, deckReachable: true, usageMode: 'cli',
  accounts: {
    a: { status: 'stale', fetchedAt: at22(-3), fiveHour: null, weekly: window(2, at22(4 * 24 + 5)), fable: window(2, at22(4 * 24 + 5)) },
    b: { status: 'ok', fetchedAt: usageFixture22Clock, fiveHour: null, weekly: window(76, at22(44 + 0.3)), fable: window(100, at22(44 + 0.3)) },
    c: { status: 'ok', fetchedAt: usageFixture22Clock, fiveHour: null, weekly: window(2, at22(6 * 24 + 3)), fable: window(3, at22(6 * 24 + 3)) },
  },
  gpt: { status: 'ok', fetchedAt: usageFixture22Clock, fiveHour: null, weekly: window(45, at22(2 * 24 + 6)), fable: null },
  geminiSeats: {
    g1: { status: 'down', fetchedAt: usageFixture22Clock, loggedIn: false, buckets: [] },
    g2: { status: 'down', fetchedAt: usageFixture22Clock, loggedIn: false, buckets: [] },
  },
  grokSeats: {
    x1: {
      status: 'ok', lastTurnAt: usageFixture22Clock, lastError: null, cooldownUntil: null,
      today: { inputTokens: 0, outputTokens: 0, turns: 0, day: '2026-11-02' },
      billing: { usedPct: 100, windowStart: at22(-5 * 24 + 19), windowEnd: at22(43 + 0.3), tier: 'SuperGrok', fetchedAt: usageFixture22Clock, periodType: 'WEEKLY' },
    },
    x2: {
      status: 'ok', lastTurnAt: usageFixture22Clock, lastError: null, cooldownUntil: null,
      today: { inputTokens: 0, outputTokens: 0, turns: 0, day: '2026-11-02' },
      billing: { usedPct: 71, windowStart: at22(-4 * 24), windowEnd: at22(3 * 24 + 2), tier: 'SuperGrok', fetchedAt: usageFixture22Clock, periodType: 'WEEKLY' },
    },
  },
};
