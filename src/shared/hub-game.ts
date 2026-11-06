/**
 * 개요 게이미피케이션: the pure parts (scores, streak, 업적) both the server's history recorder and the UI use.
 * Nothing here is invented: a day that was not recorded is 'none' and breaks the streak; an 업적 without data stays locked.
 */
import type { HubAchievement, HubGameDay, HubGameLimit, HubState } from './hub-types';

/** 건강 점수 per state: 정상 100 · 대기 80 · 미확인 70 · 주의 50 · 장애 0. */
export const STATE_SCORE: Record<HubState, number> = { ok: 100, idle: 80, unknown: 70, warn: 50, down: 0 };

/** 건강 점수: the rounded mean of every mode's score; null with no modes. Not drawn: the history keeps each day's lowest. */
export function healthScore(states: readonly HubState[]): number | null {
  if (!states.length) return null;
  return Math.round(states.reduce((s, st) => s + STATE_SCORE[st], 0) / states.length);
}

const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;

/** `YYYY-MM-DD` of the Korean calendar day that holds `ms`. */
export const kstDay = (ms: number): string => new Date(ms + KST_MS).toISOString().slice(0, 10);
/** The KST day `n` days before `day`. */
export const dayBefore = (day: string, n = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);

/**
 * Streak: consecutive recorded days ending today with no 장애. Today counts while it has none; a 장애 today makes it 0;
 * a day missing from the record (server off) ends the run. `best` is the longest such run anywhere in the record.
 */
export function streakOf(days: readonly HubGameDay[], today: string): { streak: number; best: number; last7: { day: string; state: 'ok' | 'down' | 'none' }[] } {
  const by = new Map(days.map((d) => [d.day, d]));
  let streak = 0;
  for (let d = today; by.has(d) && !by.get(d)!.down; d = dayBefore(d)) streak++;
  let best = 0, run = 0, prev: string | null = null;
  for (const d of [...days].sort((a, b) => a.day.localeCompare(b.day))) {
    run = d.down ? 0 : prev !== null && dayBefore(d.day) === prev ? run + 1 : 1;
    prev = d.day;
    best = Math.max(best, run);
  }
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const day = dayBefore(today, 6 - i);
    const rec = by.get(day);
    return { day, state: rec ? (rec.down ? 'down' as const : 'ok' as const) : 'none' as const };
  });
  return { streak, best: Math.max(best, streak), last7 };
}

/** Weekly limits at or over this are 위험 (the gauge's tick). */
export const LIMIT_TICK = 80;

/** The same 주의 across passes: its numbers ("2일째", "40분 전") change while it stays one problem. */
export const alertKey = (mode: string, text: string): string => `${mode}\u0000${text.replace(/\d+(?:[.,]\d+)*/g, '#')}`;

/**
 * The five 업적, from the record and the current limits only:
 * 7일 무장애 · 30일 무장애 (best run) · 주의 0인 하루 (a finished recorded day with no warn/bad 주의) ·
 * 오늘 해결 3건 · 주간 한도 전부 80% 미만 (every seat that reports a weekly %; locked when none does).
 */
export function achievementsOf(o: { days: readonly HubGameDay[]; today: string; streak: number; best: number; resolvedToday: number; limits: readonly HubGameLimit[] }): HubAchievement[] {
  const run = (n: number, id: 'streak7' | 'streak30', label: string): HubAchievement => ({
    id, label, earned: o.best >= n, progress: Math.min(1, (o.best >= n ? n : o.streak) / n), detail: o.best >= n ? `최장 ${o.best}일` : `${o.streak} / ${n}일`,
  });
  const quiet = o.days.filter((d) => d.day < o.today && d.maxAttention === 0);
  const todayRec = o.days.find((d) => d.day === o.today);
  const weekly = o.limits.filter((l): l is HubGameLimit & { weekly: number } => l.weekly !== null);
  const over = weekly.filter((l) => l.weekly >= LIMIT_TICK).sort((a, b) => b.weekly - a.weekly);
  return [
    run(7, 'streak7', '7일 무장애'),
    run(30, 'streak30', '30일 무장애'),
    {
      id: 'quietDay', label: '주의 0인 하루', earned: quiet.length > 0, progress: quiet.length > 0 ? 1 : 0,
      detail: quiet.length ? `${quiet.length}일 달성` : todayRec ? `오늘 최대 주의 ${todayRec.maxAttention}건` : '기록 없음',
    },
    { id: 'resolved3', label: '오늘 해결 3건', earned: o.resolvedToday >= 3, progress: Math.min(1, o.resolvedToday / 3), detail: `${Math.min(o.resolvedToday, 99)} / 3건` },
    {
      id: 'limits80', label: '한도 80% 미만', earned: weekly.length > 0 && over.length === 0, progress: weekly.length ? (weekly.length - over.length) / weekly.length : 0,
      detail: !weekly.length ? '한도 정보 없음' : over.length ? `${over[0]!.label} ${Math.round(over[0]!.weekly)}%` : `${weekly.length}곳 모두 80% 미만`,
    },
  ];
}
