import { describe, expect, it } from 'vitest';
import { ACHIEVEMENT_IDS, achievementVisible, achievementsOf, dayBefore, fastDecisionRun, freezeCandidate, healthScore, kstDay, opsHealthOf, stageOfScore, streakOf, trailingOkCount } from './hub-game';
import type { HubGameDay } from './hub-types';

const day = (d: string, down = false, maxAttention = 1): HubGameDay => ({ day: d, down, minScore: down ? 40 : 90, maxAttention });

describe('건강 점수', () => {
  it('is the rounded mean of ok 100 / idle 80 / unknown 70 / warn 50 / down 0', () => {
    expect(healthScore(['ok', 'ok', 'ok', 'ok', 'ok', 'idle', 'warn', 'warn', 'warn'])).toBe(81);
    expect(healthScore(['ok', 'down'])).toBe(50);
    expect(healthScore(['unknown'])).toBe(70);
    expect(healthScore([])).toBeNull();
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

describe('streak 얼림', () => {
  const run = (from: string, n: number): HubGameDay[] => Array.from({ length: n }, (_, i) => day(dayBefore(from, -i)));
  it('a 장애 day is never frozen: freezing a recorded day changes nothing, and a down yesterday is not a candidate', () => {
    const days = [...run('2026-11-01', 3), day('2026-11-04', true), day('2026-11-05')];
    expect(freezeCandidate(days, '2026-11-05', null)).toBeNull();
    const s = streakOf(days, '2026-11-05', '2026-11-04');
    expect(s.streak).toBe(1);
    expect(s.last7.find((d) => d.day === '2026-11-04')!.state).toBe('down');
  });
  it('only a day with no record is frozen, once per 30 days', () => {
    const days = [...run('2026-11-01', 3), day('2026-11-05')];
    expect(freezeCandidate(days, '2026-11-05', null)).toBe('2026-11-04');
    expect(freezeCandidate(days, '2026-11-05', '2026-10-20')).toBeNull();
    expect(freezeCandidate(days, '2026-11-05', '2026-10-04')).toBe('2026-11-04');
  });
  it('a frozen day is not counted but the run continues over it', () => {
    const days = [...run('2026-11-01', 3), day('2026-11-05')];
    const s = streakOf(days, '2026-11-05', '2026-11-04');
    expect(s.streak).toBe(4);
    expect(s.last14.at(-2)).toEqual({ day: '2026-11-04', state: 'frozen' });
    expect(streakOf(days, '2026-11-05', null).streak).toBe(1);
  });
  it('the best run is kept after a break and also spans a frozen day', () => {
    const days = [...run('2026-10-01', 5), day('2026-10-07', true), ...run('2026-10-08', 2), ...run('2026-10-11', 3)];
    const s = streakOf(days, '2026-10-13', '2026-10-10');
    expect(s.best).toBe(5);
    expect(s.streak).toBe(5);
  });
});

describe('운영 건강', () => {
  const week = Array.from({ length: 7 }, (_, i) => ({ day: dayBefore('2026-11-10', i), down: false, minScore: 100, maxAttention: 0 }));
  it('is 0.4·건강 + 0.3·완료율 + 0.3·결정률, staged from 7 recorded days', () => {
    const o = opsHealthOf({ days: week, today: '2026-11-10', doneRatePct: 90, decideRatePct: 80 });
    expect(o).toMatchObject({ score: Math.round(40 + 27 + 24), stage: 4, note: null });
    expect(stageOfScore(59)).toBe(1); expect(stageOfScore(60)).toBe(2); expect(stageOfScore(95)).toBe(5);
  });
  it('has no stage under 7 days and no score when a part cannot be read', () => {
    expect(opsHealthOf({ days: week.slice(0, 3), today: '2026-11-10', doneRatePct: 90, decideRatePct: 80 })).toMatchObject({ stage: null, note: '7일 중 3일 기록 — 단계는 7일 뒤부터' });
    expect(opsHealthOf({ days: week, today: '2026-11-10', doneRatePct: null, decideRatePct: 80 })).toMatchObject({ score: null, stage: null });
  });
});

describe('업적 6·7·12와 잠금', () => {
  const base = { days: [day('2026-11-04', false, 1)], today: '2026-11-04', streak: 1, best: 1, resolvedToday: 0, limits: [] };
  it('10 decisions in a row within 12h earn #6; one late decision breaks the run', () => {
    expect(fastDecisionRun([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((h) => h * 3_600_000))).toBe(10);
    expect(fastDecisionRun([1, 2, 13, 4, 5].map((h) => h * 3_600_000))).toBe(2);
    const by = (w: number[] | null, q: boolean | null) => Object.fromEntries(achievementsOf({ ...base, decisionWaitsMs: w, quantProfitWeek: q }).map((x) => [x.id, x]));
    expect(by(Array(10).fill(3_600_000), true).fast10!.earned).toBe(true);
    expect(by(null, null).fast10).toMatchObject({ earned: false, detail: '결정 기록을 못 읽음' });
    expect(by([], false).quantWeek).toMatchObject({ earned: false, detail: '아직 흑자 주 없음' });
    expect(by([], true).quantWeek!.earned).toBe(true);
  });
  it('#12 needs a 7일 완료율 ≥ 95% over ≥ 50 ended runs; slots 8–11 are listed locked and never earned', () => {
    const pick = (dw: { ratePct: number | null; finished: number } | null) => achievementsOf({ ...base, doneWeek: dw }).find((x) => x.id === 'done95')!;
    expect(pick({ ratePct: 96, finished: 60 }).earned).toBe(true);
    expect(pick({ ratePct: 99, finished: 20 })).toMatchObject({ earned: false });
    expect(pick({ ratePct: 80, finished: 60 }).earned).toBe(false);
    for (const x of achievementsOf({ ...base, best: 99, streak: 99 }).filter((a) => ['udWinWeek', 'printer7', 'longform7', 'blogCadence'].includes(a.id))) expect(x).toMatchObject({ earned: false, locked: 'p2' });
  });
});

describe('업적', () => {
  const base = { days: [day('2026-11-03', false, 0), day('2026-11-04', false, 2)], today: '2026-11-04', streak: 2, best: 2, resolvedToday: 1 };
  it('locks what the record cannot show and earns what it can', () => {
    const a = achievementsOf({ ...base, limits: [{ id: 'a', label: 'Claude A', weekly: 40, resetsAt: null }, { id: 'c', label: 'Claude C', weekly: 88, resetsAt: null }] });
    const by = Object.fromEntries(a.map((x) => [x.id, x]));
    expect(a.map((x) => x.id)).toEqual([...ACHIEVEMENT_IDS]);
    expect(a).toHaveLength(12);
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

describe('표시할 업적', () => {
  const base = { days: [day('2026-11-03', false, 0), day('2026-11-04', false, 2)], today: '2026-11-04', streak: 6, best: 6, resolvedToday: 1, limits: [] as const };
  it('P2와 못 읽는 잠긴 업적은 숨기고, 진행 중인 것만 분모와 함께 보여 준다', () => {
    const items = achievementsOf({ ...base });
    const shown = items.filter(achievementVisible);
    expect(shown.some((a) => a.locked === 'p2')).toBe(false);
    expect(shown.find((a) => a.id === 'streak7')).toMatchObject({ earned: false, detail: '6 / 7일' });
    expect(shown.find((a) => a.id === 'udWinWeek')).toBeUndefined();
    const unread = { ...items.find((a) => a.id === 'fast10')!, earned: false, locked: undefined, detail: '결정 기록을 못 읽음' };
    expect(achievementVisible(unread)).toBe(false);
    const ready = { ...unread, detail: '준비 중' };
    expect(achievementVisible(ready)).toBe(false);
    const none = { ...unread, detail: '피드 없음' };
    expect(achievementVisible(none)).toBe(false);
  });
  it('7일 무장애를 획득하면 목록에 남긴다 (UI에서 한 번만 크게 그린다)', () => {
    const items = achievementsOf({ ...base, streak: 9, best: 9 });
    expect(achievementVisible(items.find((a) => a.id === 'streak7')!)).toBe(true);
    expect(items.find((a) => a.id === 'streak7')!.earned).toBe(true);
  });
});

describe('무장애 칸과 연속일', () => {
  it('last14의 끝에서 센 ok 칸이 14일 안에서는 streak와 같다 (얼린 날은 세지 않고 끊지 않는다)', () => {
    const days = [...Array.from({ length: 3 }, (_, i) => day(`2026-11-0${i + 1}`)), day('2026-11-05')];
    const frozen = streakOf(days, '2026-11-05', '2026-11-04');
    expect(frozen.streak).toBe(4);
    expect(trailingOkCount(frozen.last14)).toBe(frozen.streak);
    const gap = streakOf(days, '2026-11-05', null);
    expect(gap.streak).toBe(1);
    expect(trailingOkCount(gap.last14)).toBe(gap.streak);
    const long = streakOf(Array.from({ length: 20 }, (_, i) => day(dayBefore('2026-12-08', 19 - i))), '2026-12-08', null);
    expect(long.streak).toBe(20);
    expect(trailingOkCount(long.last14)).toBe(14);
  });
});

