import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMITS, PRE_ENTRY_CHECKLIST, averagingDownNote, isAveragingDown, looksLikeRevenge, missingChecks, recoveryNeeded, restNote, ruleCompliance,
  sizeFromRisk, stopMovedAgainst,
} from './disciplineGuards';

describe('recoveryNeeded', () => {
  it('matches the education table: -10%→11.1%, -30%→42.9%, -50%→100%, -70%→233%', () => {
    expect(recoveryNeeded(0.1)).toBeCloseTo(0.1111, 3);
    expect(recoveryNeeded(0.3)).toBeCloseTo(0.4286, 3);
    expect(recoveryNeeded(0.5)).toBeCloseTo(1, 5);
    expect(recoveryNeeded(0.7)).toBeCloseTo(2.3333, 3);
    expect(recoveryNeeded(0)).toBeNull();
    expect(recoveryNeeded(1)).toBeNull();
  });
});

describe('sizeFromRisk', () => {
  it('account 10,000,000 · 1% · entry 10,000 · stop 9,500 → 200 units', () => {
    const r = sizeFromRisk({ equity: 10_000_000, riskPct: 1, entry: 10_000, stop: 9_500 })!;
    expect(r.riskUsd).toBe(100_000);
    expect(r.qty).toBe(200);
    expect(r.effectiveLeverage).toBeCloseTo(0.2, 5);
  });
  it('a 5× farther stop means 1/5 of the size for the same loss', () => {
    const a = sizeFromRisk({ equity: 1000, riskPct: 1, entry: 100, stop: 97 })!;
    const b = sizeFromRisk({ equity: 1000, riskPct: 1, entry: 100, stop: 85 })!;
    expect(a.notional / b.notional).toBeCloseTo(5, 5);
    expect(a.qty * a.stopDistance).toBeCloseTo(b.qty * b.stopDistance, 8);
  });
  it('rejects a zero stop distance or non-positive inputs', () => {
    expect(sizeFromRisk({ equity: 1000, riskPct: 1, entry: 100, stop: 100 })).toBeNull();
    expect(sizeFromRisk({ equity: 0, riskPct: 1, entry: 100, stop: 90 })).toBeNull();
  });
});

describe('물타기 / 손절 이동', () => {
  const longLoss = { side: 'LONG' as const, avgEntry: 100, mark: 95, qty: 2 };
  it('adding the same side while losing is 물타기; opposite side or profit is not', () => {
    expect(isAveragingDown(longLoss, { side: 'LONG', qty: 1 })).toBe(true);
    expect(isAveragingDown(longLoss, { side: 'SHORT', qty: 1 })).toBe(false);
    expect(isAveragingDown({ ...longLoss, mark: 105 }, { side: 'LONG', qty: 1 })).toBe(false);
    expect(isAveragingDown({ side: 'SHORT', avgEntry: 100, mark: 104, qty: 1 }, { side: 'SHORT', qty: 1 })).toBe(true);
    expect(isAveragingDown(null, { side: 'LONG', qty: 1 })).toBe(false);
  });
  it('note names the loss and only quotes history when given', () => {
    expect(averagingDownNote(longLoss).text).toContain('5.0%');
    expect(averagingDownNote(longLoss).text).not.toContain('지난 기록');
    expect(averagingDownNote(longLoss, { violations: 14, total: 15 }).text).toContain('15건 중 14건');
  });
  it('stop moves toward the loss side are flagged for both directions', () => {
    expect(stopMovedAgainst('LONG', 95, 90)).toBe(true);
    expect(stopMovedAgainst('LONG', 95, 97)).toBe(false);
    expect(stopMovedAgainst('SHORT', 105, 110)).toBe(true);
    expect(stopMovedAgainst('SHORT', 105, 103)).toBe(false);
  });
});

describe('revenge / rest', () => {
  const prev = { closedAt: 1_000_000, pnl: -50, qty: 1 };
  it('quick or bigger re-entry after a loss is suspect; after a win it is not', () => {
    expect(looksLikeRevenge(prev, { at: 1_000_000 + 60_000, qty: 1 }, 600_000)).toBe(true);
    expect(looksLikeRevenge(prev, { at: 1_000_000 + 3_600_000, qty: 2 }, 600_000)).toBe(true);
    expect(looksLikeRevenge(prev, { at: 1_000_000 + 3_600_000, qty: 1 }, 600_000)).toBe(false);
    expect(looksLikeRevenge({ ...prev, pnl: 20 }, { at: 1_000_001, qty: 5 }, 600_000)).toBe(false);
    expect(looksLikeRevenge(null, { at: 1, qty: 1 }, 1)).toBe(false);
  });
  it('owner-approved defaults: 1% per trade, 3% daily loss ends the day, 3-loss streak ends the day', () => {
    expect(DEFAULT_LIMITS).toEqual({ maxRiskPerTradePct: 1, dailyLossLimitPct: 3, consecutiveLossStop: 3 });
  });
  it('rest note by daily loss, then by streak; none otherwise (defaults are owner-approved limits)', () => {
    const lim = { dailyLossLimitPct: DEFAULT_LIMITS.dailyLossLimitPct, consecutiveLossStop: DEFAULT_LIMITS.consecutiveLossStop };
    expect(restNote(-35, 1000, 0, lim)?.id).toBe('daily_loss');
    expect(restNote(-5, 1000, 3, lim)?.id).toBe('streak');
    expect(restNote(-5, 1000, 1, lim)).toBeNull();
    expect(restNote(40, 1000, 0, lim)).toBeNull();
    expect(restNote(-35, 1000, 0)?.id).toBe('daily_loss');
    expect(restNote(-5, 1000, 3)?.id).toBe('streak');
  });
});

describe('checklist / journal', () => {
  it('anything unanswered blocks; all true passes', () => {
    expect(missingChecks({})).toHaveLength(PRE_ENTRY_CHECKLIST.length);
    const all = Object.fromEntries(PRE_ENTRY_CHECKLIST.map((q) => [q.id, true]));
    expect(missingChecks(all)).toEqual([]);
    expect(missingChecks({ ...all, stop: false })).toHaveLength(1);
  });
  it('rule compliance = followed / total, null without samples', () => {
    expect(ruleCompliance([])).toBeNull();
    expect(ruleCompliance([{ followedRules: true }, { followedRules: false }, { followedRules: true }, { followedRules: true }])).toEqual({ followed: 3, total: 4, rate: 0.75 });
  });
});
