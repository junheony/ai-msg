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

/** 무장애 칸: 'frozen' is the one auto-frozen unrecorded day (얼림) — it keeps the run going and is not counted. */
export type StreakCell = 'ok' | 'down' | 'none' | 'frozen';
/** 얼림 can be used once per this many days. */
export const FREEZE_GAP_DAYS = 30;

const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/**
 * The day to freeze now, or null: yesterday when it has no record (never a 장애 day: a recorded day is not freezable),
 * the day before it was recorded (there is a run to keep) and no 얼림 was used in the last 30 days.
 */
export function freezeCandidate(days: readonly HubGameDay[], today: string, freezeUsedAt: string | null): string | null {
  const by = new Map(days.map((d) => [d.day, d]));
  const y = dayBefore(today);
  if (by.has(y) || !by.has(today)) return null;
  const before = by.get(dayBefore(y));
  if (!before || before.down) return null;
  if (freezeUsedAt && daysBetween(freezeUsedAt, y) < FREEZE_GAP_DAYS) return null;
  return y;
}

/**
 * Streak: consecutive recorded days ending today with no 장애. Today counts while it has none; a 장애 today makes it 0;
 * a day missing from the record (server off) ends the run — unless it is `freezeUsedAt` (얼림): that day is not counted
 * and the run continues over it. A 장애 day is never frozen. `best` is the longest such run anywhere in the record.
 */
export function streakOf(days: readonly HubGameDay[], today: string, freezeUsedAt: string | null = null): {
  streak: number; best: number; last7: { day: string; state: StreakCell }[]; last14: { day: string; state: StreakCell }[]; freezeUsedAt: string | null;
} {
  const by = new Map(days.map((d) => [d.day, d]));
  const isFrozen = (d: string): boolean => !by.has(d) && d === freezeUsedAt;
  let streak = 0;
  for (let d = today; ; d = dayBefore(d)) {
    const rec = by.get(d);
    if (rec) { if (rec.down) break; streak++; } else if (!isFrozen(d)) break;
  }
  let best = 0, run = 0;
  const first = days.reduce<string | null>((m, d) => (m === null || d.day < m ? d.day : m), null);
  if (first !== null) {
    for (let d = first; d <= today; d = dayBefore(d, -1)) {
      const rec = by.get(d);
      if (rec) { run = rec.down ? 0 : run + 1; best = Math.max(best, run); } else if (!isFrozen(d)) run = 0;
    }
  }
  const cell = (day: string): { day: string; state: StreakCell } => {
    const rec = by.get(day);
    return { day, state: rec ? (rec.down ? 'down' : 'ok') : isFrozen(day) ? 'frozen' : 'none' };
  };
  const lastN = (n: number) => Array.from({ length: n }, (_, i) => cell(dayBefore(today, n - 1 - i)));
  return { streak, best: Math.max(best, streak), last7: lastN(7), last14: lastN(14), freezeUsedAt };
}

/** Count of ok days from today backward in a cell strip, stopping at down or a gap. Frozen days continue the run but do not add. */
export function trailingOkCount(cells: readonly { state: string }[]): number {
  let n = 0;
  for (let i = cells.length - 1; i >= 0; i--) {
    const s = cells[i]!.state;
    if (s === 'down' || s === 'none') break;
    if (s === 'ok') n++;
  }
  return n;
}

/** Weekly limits at or over this are 위험 (the gauge's tick). */
export const LIMIT_TICK = 80;

/** The same 주의 across passes: its numbers ("2일째", "40분 전") change while it stays one problem. */
export const alertKey = (mode: string, text: string): string => `${mode}\u0000${text.replace(/\d+(?:[.,]\d+)*/g, '#')}`;

/** What the 업적 and the 운영 건강 need beyond the history: all optional, a missing input leaves its 업적 locked. */
export interface AchievementInput {
  days: readonly HubGameDay[]; today: string; streak: number; best: number; resolvedToday: number; limits: readonly HubGameLimit[];
  /** Newest first, msg-auto already excluded: how long each owner decision waited. null = not reported. */
  decisionWaitsMs?: readonly number[] | null;
  /** Whether a past ISO week of QUANT's 7일 순익 was above 0 (any week seen in the record); null = never read. */
  quantProfitWeek?: boolean | null;
  doneByDay?: Readonly<Record<string, number>>;
  /** 7일 작업 완료율 (%) and how many runs ended in it (done+failed+stopped); null rate = failures not readable. */
  doneWeek?: { ratePct: number | null; finished: number } | null;
}

export const DECIDE_WITHIN_MS = 12 * 3_600_000;
export const DONE_WEEK_MIN_FINISHED = 50;

/** The longest run of consecutive (newest-first) decisions that were each made within 12h — the 업적 asks for 10. */
export function fastDecisionRun(waitsMs: readonly number[]): number {
  let best = 0, run = 0;
  for (const w of waitsMs) { run = w <= DECIDE_WITHIN_MS ? run + 1 : 0; best = Math.max(best, run); }
  return best;
}

const sumDays = (by: Readonly<Record<string, number>>, today: string, n: number): number => {
  let t = 0;
  for (let i = 0; i < n; i++) t += by[dayBefore(today, i)] ?? 0;
  return t;
};

/** The ids of every slot, in the order the list shows them (P2 slots 8–11 are listed locked: no data feed yet). */
export const ACHIEVEMENT_IDS = ['streak7', 'streak30', 'quietDay', 'resolved3', 'limits80', 'fast10', 'quantWeek', 'udWinWeek', 'printer7', 'longform7', 'blogCadence', 'done95'] as const;

/**
 * The twelve 업적, from the record and the current limits only. 1–5 as before; 6 열 건을 12시간 안에 연속 결정 (10건) ·
 * 7 QUANT 흑자 주 · 12 7일 작업 완료율 95% (끝난 실행 ≥ 50). 8–11 are P2: shown locked with their rule, never awarded.
 * 탭 열기로 얻는 업적은 없고, 얻은 것은 회수하지 않는다(server keeps `earned` in badgeSeen).
 */
/**
 * A locked 업적 is shown only when its feed is reachable and progress can be written ("6 / 7").
 * P2 slots (no feed) and unread/missing feeds are hidden, not rendered as empty locked cards.
 */
export function achievementVisible(a: HubAchievement): boolean {
  if (a.locked === 'p2') return false;
  if (a.earned) return true;
  if (/못 읽음|정보 없음|준비 중|피드 없음|픽스처/.test(a.detail)) return false;
  return true;
}

export function achievementsOf(o: AchievementInput): HubAchievement[] {
  const run = (n: number, id: 'streak7' | 'streak30', label: string): HubAchievement => ({
    id, label, rule: `${n}일 연속 장애 없음`, earned: o.best >= n, progress: Math.min(1, (o.best >= n ? n : o.streak) / n), detail: o.best >= n ? `최장 ${o.best}일` : `${o.streak} / ${n}일`,
  });
  const quiet = o.days.filter((d) => d.day < o.today && d.maxAttention === 0);
  const todayRec = o.days.find((d) => d.day === o.today);
  const weekly = o.limits.filter((l): l is HubGameLimit & { weekly: number } => l.weekly !== null);
  const over = weekly.filter((l) => l.weekly >= LIMIT_TICK).sort((a, b) => b.weekly - a.weekly);
  const waits = o.decisionWaitsMs ?? null;
  const fast = waits ? fastDecisionRun(waits) : 0;
  const by = o.doneByDay ?? {};
  const recorded7 = Array.from({ length: 7 }, (_, i) => dayBefore(o.today, i)).filter((d) => by[d] !== undefined).length;
  const done7 = sumDays(by, o.today, 7);
  const dw = o.doneWeek ?? null;
  const locked = (id: HubAchievement['id'], label: string, rule: string): HubAchievement => ({ id, label, rule, earned: false, progress: 0, detail: '준비 중', locked: 'p2' });
  return [
    run(7, 'streak7', '7일 무장애'),
    run(30, 'streak30', '30일 무장애'),
    {
      id: 'quietDay', label: '주의 0인 하루', rule: '하루 동안 주의·장애가 한 번도 없었던 날', earned: quiet.length > 0, progress: quiet.length > 0 ? 1 : 0,
      detail: quiet.length ? `${quiet.length}일 달성` : todayRec ? `오늘 최대 주의 ${todayRec.maxAttention}건` : '기록 없음',
    },
    { id: 'resolved3', label: '오늘 해결 3건', rule: '하루에 주의 3건 해결', earned: o.resolvedToday >= 3, progress: Math.min(1, o.resolvedToday / 3), detail: `${Math.min(o.resolvedToday, 99)} / 3건` },
    {
      id: 'limits80', label: '한도 80% 미만', rule: '주간 한도를 보고하는 좌석이 모두 80% 미만', earned: weekly.length > 0 && over.length === 0, progress: weekly.length ? (weekly.length - over.length) / weekly.length : 0,
      detail: !weekly.length ? '한도 정보 없음' : over.length ? `${over[0]!.label} ${Math.round(over[0]!.weekly)}%` : `${weekly.length}곳 모두 80% 미만`,
    },
    {
      id: 'fast10', label: '12시간 안 결정 10건', rule: '오너 결정 10건을 연속으로 12시간 안에 (자동 결정 제외)', earned: fast >= 10, progress: Math.min(1, fast / 10),
      detail: waits === null ? '결정 기록을 못 읽음' : waits.length === 0 ? '결정 기록 없음' : `${Math.min(fast, 10)} / 10건`,
    },
    {
      id: 'quantWeek', label: '흑자 주간 · QUANT', rule: '한 주(월~일)의 7일 순익이 0보다 큼', earned: o.quantProfitWeek === true, progress: o.quantProfitWeek === true ? 1 : 0,
      detail: o.quantProfitWeek === true ? '달성' : o.quantProfitWeek === false ? '아직 흑자 주 없음' : '순익을 못 읽음',
    },
    locked('udWinWeek', '손익분기 넘은 승률 · UPDOWN', '한 주의 승률이 손익분기보다 높고 30건 이상'),
    locked('printer7', '프린터 7일 무중단 · OPS', '가동 프린터가 7일 내내 전체'),
    locked('longform7', '롱폼 7일 목표 · 영상', '하루 롱폼 목표를 7일 연속 달성'),
    locked('blogCadence', '주간 발행 목표 · 블로그', '주간 발행 목표를 4주 연속 달성'),
    {
      id: 'done95', label: '작업 완료율 95% 주간', rule: '최근 7일 작업 완료율 95% 이상 (끝난 실행 50건 이상)', earned: dw !== null && dw.ratePct !== null && dw.finished >= DONE_WEEK_MIN_FINISHED && dw.ratePct >= 95, progress: dw?.ratePct != null ? Math.min(1, dw.ratePct / 95) : 0,
      detail: dw?.ratePct != null && dw.finished >= DONE_WEEK_MIN_FINISHED ? `${Math.round(dw.ratePct)}% / 95%` : recorded7 < 7 ? `7일 중 ${recorded7}일 기록` : (dw?.finished ?? done7) < DONE_WEEK_MIN_FINISHED ? `표본 부족 (${dw?.finished ?? done7} / ${DONE_WEEK_MIN_FINISHED}건)` : '실패 기록을 못 읽음',
    },
  ];
}

/* ───────── 운영 건강 (replaces the old XP level) ───────── */

export const OPS_WEIGHTS = { health: 0.4, done: 0.3, decide: 0.3 } as const;
/** Lower bounds of stages 1…5. */
export const OPS_STAGE_FLOORS = [0, 60, 75, 85, 95] as const;
export const stageOfScore = (score: number): number => OPS_STAGE_FLOORS.reduce((st, f, i) => (score >= f ? i + 1 : st), 1);

export interface OpsHealth {
  /** Days of the last 7 that have a history record. */
  recordedDays: number;
  /** Component values in %, null = not available (the score is then null: nothing is filled in). */
  health: number | null; done: number | null; decide: number | null;
  score: number | null;
  /** Stage 1…5; null under 7 recorded days or without a score. */
  stage: number | null;
  /** Why the score/stage is missing, in Korean. */
  note: string | null;
}

/**
 * 운영 건강 = 0.4 × 건강(7일 minScore 평균) + 0.3 × 작업 완료율(7일) + 0.3 × 12시간 안 결정률(7일, 자동 결정 제외).
 * A missing component makes the score "—" instead of a partial one. The stage shows from 7 recorded days.
 */
export function opsHealthOf(o: { days: readonly HubGameDay[]; today: string; doneRatePct: number | null; decideRatePct: number | null }): OpsHealth {
  const last7 = Array.from({ length: 7 }, (_, i) => dayBefore(o.today, i));
  const recs = o.days.filter((d) => last7.includes(d.day));
  const health = recs.length ? recs.reduce((s, d) => s + d.minScore, 0) / recs.length : null;
  const parts = { health, done: o.doneRatePct, decide: o.decideRatePct };
  const missing = [health === null && '건강 점수', o.doneRatePct === null && '작업 완료율', o.decideRatePct === null && '12시간 안 결정률'].filter(Boolean);
  const score = missing.length ? null : Math.round(OPS_WEIGHTS.health * health! + OPS_WEIGHTS.done * o.doneRatePct! + OPS_WEIGHTS.decide * o.decideRatePct!);
  const stage = score !== null && recs.length >= 7 ? stageOfScore(score) : null;
  const note = score === null ? `${missing.join('·')}을(를) 못 읽음` : recs.length < 7 ? `7일 중 ${recs.length}일 기록 — 단계는 7일 뒤부터` : null;
  return { recordedDays: recs.length, ...parts, score, stage, note };
}
