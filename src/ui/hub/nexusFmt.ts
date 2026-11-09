/** Formatting shared by the NEXUS home and its coin view (Seoul clock, signed %, compact $, prices). */
import { relTime } from './time';

export const KST = 'Asia/Seoul';
export const HHMM = new Intl.DateTimeFormat('en-GB', { timeZone: KST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** 월/일 순서를 손으로 맞춘다 — en-GB 는 일/월(`06/11` = 11월 6일)로 찍어 6월 11일로 읽혔다(2026-11-10). */
const MDHM_PARTS = new Intl.DateTimeFormat('en-GB', { timeZone: KST, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const MDHM = { format: (d: Date): string => { const p = Object.fromEntries(MDHM_PARTS.formatToParts(d).map((x) => [x.type, x.value])); return `${p.month}/${p.day} ${p.hour}:${p.minute}`; } };
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' });
export const ms = (iso: string | null | undefined): number | null => { if (!iso) return null; const t = Date.parse(iso); return Number.isFinite(t) ? t : null; };
/** `21:49` in Seoul time; '—' when unknown. */
export const kst = (iso: string | null | undefined): string => { const t = ms(iso); return t === null ? '—' : HHMM.format(new Date(t)); };
/** `21:49` today, `어제 21:49`, otherwise `10/28 21:49` (Seoul). */
export function kstDay(iso: string | null | undefined, now: number): string {
  const t = ms(iso);
  if (t === null) return '—';
  const a = DAY.format(new Date(t)), b = DAY.format(new Date(now));
  if (a === b) return HHMM.format(new Date(t));
  const dd = Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
  if (dd === -1) return `어제 ${HHMM.format(new Date(t))}`;
  if (dd === 1) return `내일 ${HHMM.format(new Date(t))}`;
  return MDHM.format(new Date(t));
}
/** `N초 전` under a minute, then relTime's 분/시간/일. */
export function ageOf(iso: string | null | undefined, now: number): string {
  const t = ms(iso);
  if (t === null) return '시각 모름';
  const s = Math.max(0, Math.round((now - t) / 1000));
  return s < 60 ? `${s}초 전` : relTime(iso, now);
}
/** Seconds of source age → `N초 전` / `N분 전` / `N시간 전`; '나이 모름' for null. */
export const secAgo = (s: number | null | undefined): string => (s === null || s === undefined ? '나이 모름' : s < 120 ? `${Math.round(s)}초 전` : s < 7200 ? `${Math.round(s / 60)}분 전` : `${(s / 3600).toFixed(1)}시간 전`);
export const sgn = (v: number | null | undefined, d = 2): string => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
export const usd = (v: number | null | undefined): string => {
  if (v === null || v === undefined) return '—';
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${s}$${Math.round(a / 1e3)}K`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(1)}K`;
  return `${s}$${a >= 100 ? Math.round(a) : a.toFixed(a >= 10 ? 1 : 2)}`;
};

export function fmtPx(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 100) return v.toFixed(2);
  if (a >= 1) return v.toFixed(4);
  if (a >= 0.01) return v.toFixed(5);
  return v.toFixed(8).replace(/0+$/, '0');
}

export const toneOf = (v: number | null | undefined): string => (v === null || v === undefined ? '' : v > 0 ? ' pos' : v < 0 ? ' neg' : '');
