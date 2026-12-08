import type { HubMode, SnsChannel, SnsPerformance, SnsPost } from '../../shared/hub-types';

/** X · Telegram 히어로에 쓰는 실제 값 고르기. 스냅샷·API 에 없는 값은 null — 지어내지 않는다. */

/** KST 날짜(YYYY-MM-DD)의 끝 시각을 ISO 로. 오늘이면 `now` 를 넘지 않게. */
const endOfKstDay = (day: string, now: number): string | null => {
  const t = Date.parse(`${day}T23:59:59+09:00`);
  return Number.isFinite(t) ? new Date(Math.min(t, now)).toISOString() : null;
};

/** 지금 값이 있으면 그 값(읽은 때 = 요약 시각), 없으면 기록 중 마지막으로 읽힌 날의 값. */
export function lastAudience(sns: SnsPerformance | undefined, ch: SnsChannel | undefined, now: number): { value: number; asOf: string | null; fresh: boolean } | null {
  if (!ch) return null;
  if (ch.audienceNow !== null) return { value: ch.audienceNow, asOf: sns?.asOf ?? null, fresh: true };
  const pts = (sns?.trend ?? []).filter((p) => p.followers !== null);
  const last = pts.at(-1);
  return last && last.followers !== null ? { value: last.followers, asOf: endOfKstDay(last.date, now), fresh: false } : null;
}

/** 최근 7일 팔로워 기록 (오래된 것부터, 못 읽은 날은 null). */
export const followerSpark = (sns: SnsPerformance | undefined): (number | null)[] => (sns?.trend ?? []).slice(-7).map((p) => p.followers);

/** 7일 증감: 요약이 준 값 그대로 (null = 못 구함). */
export const audienceChange = (ch: SnsChannel | undefined): number | null => ch?.periods['7d'].audience.value ?? null;

/** 최근 게시 (새것부터): 요약의 타임라인 중 이 채널들 것만. */
export function recentPosts(sns: SnsPerformance | undefined, ids: readonly string[], limit = 5): SnsPost[] {
  return (sns?.timeline ?? []).filter((p) => ids.includes(p.channel)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}

/** 다음 X 게시 시각 (게시 요약의 예약표). 없으면 null. */
export function nextPostAt(mode: HubMode): string | null {
  const qt = mode.summary?.posts.ok ? mode.summary.posts.data.qt : null;
  return qt?.nextAt ?? null;
}
