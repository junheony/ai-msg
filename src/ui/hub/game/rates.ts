/** The ring numbers of the 개요, each from a real field; null when the field cannot say (the ring is then hidden). */
import { kstDay, DECIDE_WITHIN_MS } from '../../../shared/hub-game';
import type { HubGame } from '../../../shared/hub-types';

const hasDay = (m: Readonly<Record<string, number>> | undefined, day: string): boolean => !!m && Object.prototype.hasOwnProperty.call(m, day);

/** 작업 완료: today's (KST) finished runs ÷ runs that ended today. Missing keys stay null (never coerced to 0). A recorded ended=0 is a real 0. */
export function doneRateToday(game: HubGame | undefined, today: string): { pct: number | null; done: number | null; ended: number | null } {
  const done = hasDay(game?.doneByDay, today) ? game!.doneByDay![today]! : null;
  const ended = hasDay(game?.endedByDay, today) ? game!.endedByDay![today]! : null;
  if (done === null && ended === null) return { pct: null, done: null, ended: null };
  if (ended === null) return { pct: null, done, ended: null };
  return { pct: ended > 0 && done !== null ? (done / ended) * 100 : ended === 0 ? 0 : null, done, ended };
}

/** 건강 점수: today's lowest score (the day's worst, as recorded). null before the day is recorded. */
export const healthToday = (game: HubGame | undefined): number | null => game?.today?.minScore ?? null;

export interface DecidedLike { decision?: { by: string; at: string } | null; createdAt: string }

/** 12시간 안 결정: the owner's decisions made today (KST) that waited ≤ 12 h, over all of today's; msg-auto left out. */
export function decideRateToday(decided: readonly DecidedLike[] | null | undefined, now: number): { pct: number | null; n: number | null; fast: number | null } {
  if (!decided) return { pct: null, n: null, fast: null };
  const day = kstDay(now);
  const mine = decided.filter((d) => d.decision && d.decision.by !== 'msg-auto' && kstDay(Date.parse(d.decision.at)) === day);
  const fast = mine.filter((d) => Date.parse(d.decision!.at) - Date.parse(d.createdAt) <= DECIDE_WITHIN_MS).length;
  return { pct: mine.length ? (fast / mine.length) * 100 : null, n: mine.length, fast };
}

/** The longest-waiting open request, for 확인 필요 "가장 오래 기다린 일". */
export function oldestWait(pending: readonly { createdAt: string; title: string }[], now: number): { ms: number; title: string } | null {
  let best: { ms: number; title: string } | null = null;
  for (const p of pending) {
    const ms = now - Date.parse(p.createdAt);
    if (Number.isFinite(ms) && ms >= 0 && (!best || ms > best.ms)) best = { ms, title: p.title };
  }
  return best;
}
