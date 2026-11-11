/** How long ago an ISO time was, coarsely (방금 · N분 전 · N시간 전 · N일 전); '기록 없음' for none or unreadable. */
export function relTime(iso: string | null | undefined, now: number): string {
  if (!iso) return '기록 없음';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '기록 없음';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86_400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86_400)}일 전`;
}

/** How far off a future ISO time is (곧 · N분 후 · N시간 후 · N일 후); null for none, unreadable or past. */
export function untilTime(iso: string | null | undefined, now: number): string | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t) || t <= now) return null;
  const s = Math.round((t - now) / 1000);
  if (s < 60) return '곧';
  if (s < 3600) return `${Math.floor(s / 60)}분 후`;
  if (s < 86_400) return `${Math.floor(s / 3600)}시간 후`;
  return `${Math.floor(s / 86_400)}일 후`;
}

/** A span of time, coarsely: N분 · N시간 M분 · N일. */
export function spanText(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m}분`;
  if (m < 1440) return m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`;
  return `${Math.floor(m / 1440)}일`;
}

const KST_HMS = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
/** `12:00:05` in KST, like every other hub time. */
export function hhmmss(ms: number): string {
  return KST_HMS.format(new Date(ms));
}

const KST_FULL = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** `2026-11-01 19:00 KST` for an ISO time; '— 미보고' when the feed gave none or garbage. */
export function fmtKstFull(iso: string | null | undefined): string {
  if (!iso) return '— 미보고';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '— 미보고';
  return `${KST_FULL.format(new Date(t))} KST`;
}
