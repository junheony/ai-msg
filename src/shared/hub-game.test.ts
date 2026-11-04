import { describe, expect, it } from 'vitest';
import { achievementsOf, dayBefore, healthScore, kstDay, modeHp, streakOf } from './hub-game';
import type { HubGameDay } from './hub-types';

const day = (d: string, down = false, maxAttention = 1): HubGameDay => ({ day: d, down, minScore: down ? 40 : 90, maxAttention });

describe('건강 점수 · HP', () => {
  it('is the rounded mean of ok 100 / idle 80 / unknown 70 / warn 50 / down 0', () => {
    expect(healthScore(['ok', 'ok', 'ok', 'ok', 'ok', 'idle', 'warn', 'warn', 'warn'])).toBe(81);
    expect(healthScore(['ok', 'down'])).toBe(50);
    expect(healthScore(['unknown'])).toBe(70);
    expect(healthScore([])).toBeNull();
    expect([modeHp('ok'), modeHp('idle'), modeHp('unknown'), modeHp('warn'), modeHp('down')]).toEqual([100, 80, 70, 50, 0]);
  });
});

describe('KST days', () => {
  it('rolls over at 00:00 KST (15:00 UTC)', () => {
    expect(kstDay(Date.parse('2026-11-03T14:59:00Z'))).toBe('2026-11-03');
    expect(kstDay(Date.parse('2026-11-03T15:00:00Z'))).toBe('2026-11-04');
    expect(dayBefore('2026-03-01')).toBe('2026-02-28');
  });
});

describe('streak', () => {
  it('first recorded day: 1 when clean, 0 with a 장애 — nothing is back-filled', () => {
    expect(streakOf([day('2026-11-04')], '2026-11-04')).toMatchObject({ streak: 1, best: 1 });
    expect(streakOf([day('2026-11-04', true)], '2026-11-04')).toMatchObject({ streak: 0, best: 0 });
    expect(streakOf([], '2026-11-04').streak).toBe(0);
  });

  it('counts back to the last 장애, a missing day ends the run, best is the longest run anywhere', () => {
    const days = ['2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23'].map((d) => day(d))
      .concat([day('2026-10-24', true), day('2026-10-25'), /* 26 missing */ day('2026-10-27'), day('2026-10-28')]);
    const s = streakOf(days, '2026-10-28');
    expect(s.streak).toBe(2);
    expect(s.best).toBe(4);
    expect(s.last7.map((d) => d.state)).toEqual(['ok', 'ok', 'down', 'ok', 'none', 'ok', 'ok']);
    expect(s.last7[6]!.day).toBe('2026-10-28');
  });
});

describe('업적', () => {
  const base = { days: [day('2026-11-03', false, 0), day('2026-11-04', false, 2)], today: '2026-11-04', streak: 2, best: 2, resolvedToday: 1 };
  it('locks what the record cannot show and earns what it can', () => {
    const a = achievementsOf({ ...base, limits: [{ id: 'a', label: 'Claude A', weekly: 40, resetsAt: null }, { id: 'c', label: 'Claude C', weekly: 88, resetsAt: null }] });
    const by = Object.fromEntries(a.map((x) => [x.id, x]));
    expect(a.map((x) => x.id)).toEqual(['streak7', 'streak30', 'quietDay', 'resolved3', 'limits80']);
    expect(by.streak7).toMatchObject({ earned: false, detail: '2 / 7일' });
    expect(by.streak7!.progress).toBeCloseTo(2 / 7);
    expect(by.quietDay).toMatchObject({ earned: true });
    expect(by.resolved3).toMatchObject({ earned: false, detail: '1 / 3건' });
    expect(by.limits80).toMatchObject({ earned: false, detail: 'Claude C 88%', progress: 0.5 });
  });

  it('today alone never counts as a quiet day; no weekly % at all keeps 한도 locked', () => {
    const a = achievementsOf({ ...base, days: [day('2026-11-04', false, 0)], best: 9, streak: 9, resolvedToday: 3, limits: [{ id: 'g', label: 'GPT', weekly: null, resetsAt: null }] });
    const by = Object.fromEntries(a.map((x) => [x.id, x]));
    expect(by.quietDay!.earned).toBe(false);
    expect(by.streak7).toMatchObject({ earned: true, progress: 1, detail: '최장 9일' });
    expect(by.resolved3!.earned).toBe(true);
    expect(by.limits80).toMatchObject({ earned: false, detail: '한도 정보 없음' });
    expect(achievementsOf({ ...base, limits: [{ id: 'a', label: 'A', weekly: 79.9, resetsAt: null }] }).find((x) => x.id === 'limits80')!.earned).toBe(true);
  });
});
