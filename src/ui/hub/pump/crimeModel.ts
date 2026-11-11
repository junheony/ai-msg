/** 운전 역분해 — labels and small derivations for the page (pure, tested in crimeModel.test.ts). */
import type { CrimeCaseRow, CrimeDisplayKind } from '../../../shared/crime-types';

export const PUMP_HASH = '#teardown';
/** `#teardown` (and the `#pump` alias, optionally `=CASE_ID`) opens the view. */
export const isPumpHash = (hash: string): boolean => /^#(?:teardown|pump)(?:=[^&]*)?$/.test(hash);
export const pumpHashCase = (hash: string): string | null => { const m = /^#(?:teardown|pump)=([\p{L}\p{N}_-]{1,40})$/u.exec(hash); return m ? m[1]! : null; };

/** The words the screen uses for the data's internal kinds: never 성공/실패. */
export const KIND_CLASS: Record<CrimeDisplayKind, string> = { '지속 펌핑': 'sustained', '단발 스파이크': 'spike', 급락: 'dump' };
export const gainText = (pct: number | null): string => (pct === null ? '—' : `${pct > 0 ? '+' : pct < 0 ? '-' : ''}${Math.abs(Math.round(pct)).toLocaleString('en-US')}%`);
export function hoursText(h: number | null): string {
  if (h === null) return '—';
  return h >= 48 ? `${(h / 24).toFixed(1)}일` : `${Math.round(h * 10) / 10}시간`;
}
export const retraceText = (pct: number | null): string => (pct === null ? '—' : pct >= 100 ? '전부 반납' : `${Math.round(pct)}% 반납`);
/** `11-08 13:15` out of an ISO KST stamp. */
export const kstShort = (iso: string | null): string => { const m = iso ? /^\d{4}-(\d\d-\d\d)T(\d\d:\d\d)/.exec(iso) : null; return m ? `${m[1]} ${m[2]}` : '—'; };
export const kstDay = (iso: string | null): string => { const m = iso ? /^\d{4}-(\d\d-\d\d)/.exec(iso) : null; return m ? m[1]! : '—'; };
export const bigPct = (v: number | null, d = 1): string => (v === null ? '—' : `${(v * 100).toFixed(v < 0.1 ? d : 0)}%`);
export const signedPct = (v: number | null, d = 1): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v * 100).toFixed(d)}%`);

export type CaseFilter = 'all' | CrimeDisplayKind;
export function filterCases(cases: readonly CrimeCaseRow[], f: CaseFilter, inPeriodOnly: boolean): CrimeCaseRow[] {
  return cases.filter((c) => (f === 'all' || c.displayKind === f) && (!inPeriodOnly || c.inPeriod));
}
export function countsOf(cases: readonly CrimeCaseRow[]): Record<CaseFilter, number> {
  return { all: cases.length, '지속 펌핑': cases.filter((c) => c.displayKind === '지속 펌핑').length, '단발 스파이크': cases.filter((c) => c.displayKind === '단발 스파이크').length, 급락: cases.filter((c) => c.displayKind === '급락').length };
}
/** SVG polyline points for a normalised close series inside w×h (auto-scaled to its own min/max). */
export function sparkPoints(vals: readonly number[], w = 84, h = 24): string {
  if (vals.length < 2) return '';
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  return vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 1 - ((v - lo) / span) * (h - 2)).toFixed(1)}`).join(' ');
}
export const chartUrl = (name: string): string => `/api/hub/crime-ledger/chart/${encodeURIComponent(name)}`;
export const chartKindLabel = (name: string): string => (name.endsWith('_flow.png') ? '플로우 (테이커·OI)' : '가격 · OI · 펀딩');
