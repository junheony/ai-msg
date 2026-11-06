import type { HubKpi, HubMode } from '../../shared/hub-types';
import { STATE_LABEL } from './modes';

/**
 * A mode's figures and lines as the pages and the 개요 read them. Kept apart from HubPage so the 개요 can draw without
 * loading every mode page's code (BRIEF21: the first screen waits only on what it shows).
 */
export const metricText = (v: HubMode['metrics'][string]): string => (v === null ? '—' : typeof v === 'boolean' ? (v ? '예' : '아니오') : String(v));

/** An older server (no `page`): the first metrics stand in as KPIs so the page is never empty. */
export function kpisOf(mode: HubMode): HubKpi[] {
  return mode.page?.kpis ?? Object.entries(mode.metrics).slice(0, 6).map(([label, v]) => ({ label, value: metricText(v) }));
}
export function headlineOf(mode: HubMode): string {
  if (mode.page) return mode.page.headline;
  const worst = mode.alerts[0];
  return worst ? worst.text : `${STATE_LABEL[mode.state]}${mode.tag ? ` · ${mode.tag}` : ''}`;
}
export function decisionOf(mode: HubMode): string {
  return mode.page?.decision ?? (mode.alerts.some((a) => a.level !== 'info') ? '주의 항목 확인' : '조치 없음');
}
