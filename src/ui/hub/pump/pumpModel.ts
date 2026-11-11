/** 운전 역분해 — labels and small derivations for the page (pure, tested in pumpModel.test.ts). */
import type { PumpCase, PumpKind, PumpPhase } from '../../../shared/pump-types';

export const PUMP_HASH = '#teardown';
/** `#teardown` (and the `#pump` alias, optionally `=CASE_ID`) opens the view. */
export const isPumpHash = (hash: string): boolean => /^#(?:teardown|pump)(?:=[^&]*)?$/.test(hash);
export const pumpHashCase = (hash: string): string | null => { const m = /^#(?:teardown|pump)=([A-Za-z0-9_-]{1,40})$/.exec(hash); return m ? m[1]! : null; };

export const KIND_LABEL: Record<PumpKind, string> = { success: '성공', failed_pump: '실패' };
export const PHASE_LABEL: Record<string, string> = { accumulation: '축적', markup: '마크업', distribution: '분산', dump: '하락' };
export const OI_VS_PRICE_LABEL: Record<string, string> = { new_longs: '신규 롱', new_shorts: '신규 숏', short_covering: '숏 커버', long_liquidation: '롱 청산', mixed: '혼재' };

/** A low→peak multiple as a gain: 7.4968 → `+750%`. */
export const gainText = (m: number | null): string => (m === null ? '—' : `+${Math.round(m * 100).toLocaleString('en-US')}%`);
export function hoursText(h: number | null): string {
  if (h === null) return '—';
  return h >= 48 ? `${(h / 24).toFixed(1)}일` : `${h.toFixed(1)}시간`;
}
export const signedPct = (v: number | null, d = 1): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(d)}%`);
/** `11-08 13:15` out of an ISO KST stamp. */
export const kstShort = (iso: string | null): string => { const m = iso ? /^\d{4}-(\d\d-\d\d)T(\d\d:\d\d)/.exec(iso) : null; return m ? `${m[1]} ${m[2]}` : '—'; };

export interface CaseCounts { total: number; success: number; failed: number; required: string[] }
/** Counts the header shows; `required` is the symbols marked 필수 (once each). */
export function caseCounts(cases: readonly PumpCase[]): CaseCounts {
  return {
    total: cases.length, success: cases.filter((c) => c.kind === 'success').length, failed: cases.filter((c) => c.kind !== 'success').length,
    required: [...new Set(cases.filter((c) => c.required).map((c) => c.symbol))],
  };
}
export type CaseFilter = 'all' | PumpKind;
/** The cases of one kind (or all), in the study's own order — small caps sit in the same list as the majors, never split out. */
export function filterCases(cases: readonly PumpCase[], f: CaseFilter): PumpCase[] {
  return cases.filter((c) => f === 'all' || c.kind === f);
}
/** One case's title: `JCT` plus `· 실패 시도` marker when the same symbol also has a success case. */
export function caseTitle(c: PumpCase, all: readonly PumpCase[]): string {
  const coin = c.symbol.replace(/USDT$/, '');
  const dup = all.filter((x) => x.symbol === c.symbol).length > 1;
  return dup ? `${coin} · ${c.kind === 'success' ? '본 펌프' : '실패 시도'}` : coin;
}
export const phaseTitle = (p: Pick<PumpPhase, 'name' | 'label'>): string => PHASE_LABEL[p.name] ?? p.label;
export const oiMeaning = (v: string | null): string => (v ? OI_VS_PRICE_LABEL[v] ?? v : '—');
export const chartUrl = (name: string): string => `/api/hub/pump/chart/${encodeURIComponent(name)}`;
export const chartKindLabel = (name: string): string => (name.endsWith('_flow.png') ? '플로우 (테이커·OI)' : '가격 · OI · 펀딩');
