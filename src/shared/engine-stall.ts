/**
 * 엔진 멈춤 판정 (2026-11-25): the paper engine froze for 12 h on 11-24 while the hub still said 정상, because the gateway's
 * own `generated_at` stayed fresh. The engines' own `last_poll_kst` is what says whether the loop is alive. Read-only helpers
 * shared by the server (lab.ts, cblabx.ts) and the Trading screens.
 */
export const ENGINE_STALE_MS = 5 * 60_000;

export interface EngineStall { /** Seconds since the engine's last poll; null when the engine only said "stale" without a time. */ ageS: number | null; why: 'poll' | 'health' }

/** `2026-11-25 04:02` / `2026-11-25 04:02:10` (KST) → epoch ms; null otherwise. */
export function kstMs(v: string | null | undefined): number | null {
  if (!v || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(v)) return null;
  const ms = Date.parse(`${v.replace(' ', 'T')}${v.length === 16 ? ':00' : ''}+09:00`);
  return Number.isFinite(ms) ? ms : null;
}

/** Whole seconds between two KST stamps (or a KST stamp and a clock), never negative; null when either is unreadable. */
export function pollAgeS(lastPollKst: string | null | undefined, nowKstOrMs: string | number | null | undefined): number | null {
  const last = kstMs(lastPollKst), now = typeof nowKstOrMs === 'number' ? nowKstOrMs : kstMs(nowKstOrMs);
  return last === null || now === null ? null : Math.max(0, Math.floor((now - last) / 1000));
}

/** 5분 → 「5분」, 3시간 → 「3시간」, 2일 이상 → 「N일」: the age words of a stall. */
export function stallWords(ageS: number | null): string {
  if (ageS === null) return '시각 미상';
  const min = Math.floor(ageS / 60);
  if (min < 60) return `${Math.max(1, min)}분`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h}시간` : `${Math.floor(h / 24)}일`;
}

/** 「페이퍼 엔진 멈춤 · 마지막 확인 3시간 전」 / 「원장 멈춤 · …」. */
export const stallLine = (what: '페이퍼 엔진' | '원장', s: EngineStall): string => `${what} 멈춤 · 마지막 확인 ${s.ageS === null ? '시각 미상' : `${stallWords(s.ageS)} 전`}`;

/** The source error text the hub shows: 「엔진 멈춤 N분/시간」. */
export const stallError = (s: EngineStall): string => (s.ageS === null || (s.why === 'health' && s.ageS * 1000 <= ENGINE_STALE_MS) ? '엔진 멈춤 (상태 점검이 멈춤으로 보고)' : `엔진 멈춤 ${stallWords(s.ageS)}`);

/**
 * One engine's verdict from its own clock and its own health answer. `lastPollAgeS` (the health endpoint's) wins over the
 * state's stamps; `stale === true` / `ok === false` from health stall it even without a time. Unknown ages are not stalls.
 */
export function judgeStall(i: { lastPollKst?: string | null; nowKst?: string | null; healthAgeS?: number | null; healthStale?: boolean | null; healthOk?: boolean | null; nowMs?: number }): EngineStall | null {
  const fromState = pollAgeS(i.lastPollKst, i.nowKst ?? i.nowMs ?? null);
  const ageS = i.healthAgeS !== null && i.healthAgeS !== undefined && Number.isFinite(i.healthAgeS) ? Math.max(0, i.healthAgeS) : fromState;
  if (ageS !== null && ageS * 1000 > ENGINE_STALE_MS) return { ageS, why: 'poll' };
  if (i.healthStale === true || i.healthOk === false) return { ageS, why: 'health' };
  return null;
}
