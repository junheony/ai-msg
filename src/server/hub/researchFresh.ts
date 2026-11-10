/**
 * 연구 상태 freshness: what each research source last said and when, read-only. The 요약's research block used to show
 * the gate and zone feeds with no date, so a two-day-old verdict read like today's (2026-11-10). Each row here is one
 * file the lab or a job writes — its own first verdict line, its mtime (KST on screen) and a stale flag past a fixed
 * age. Nothing is run, written or restarted; paths never leave the server; every string that does is scrubbed. The
 * recommendation gate stays fail-closed whatever these say: this only stops the panel from implying freshness.
 *
 * Stale thresholds (documented in the panel's note):
 *  - live feeds (hypothesis gate shadow / 좋은자리 zones): 24 h — they refresh hourly to daily;
 *  - research reports and trial logs: 7 days — a verdict older than a week must be re-run before anyone leans on it.
 */
import path from 'node:path';
import type { ResearchFreshRow } from '../../shared/hub-types';
import { isObj, num, objs, scrub, str, type HubDeps } from './shared';

export const FEED_STALE_H = 24;
export const REPORT_STALE_H = 7 * 24;
export const TRIAL_DIR = 'cblabx-lab/research_v4_20261108';

interface ReportSpec { id: string; label: string; file: string; pick: (md: string) => string | null }
/** The first `**결론: …**` (or `## 결론: …`) line, markdown stripped. */
export function conclusionOf(md: string): string | null {
  const m = md.match(/\*\*결론:\s*([^*\n]+)\*\*/) ?? md.match(/^#+\s*결론:\s*(.+)$/m);
  return m ? m[1]!.replace(/[*`]/g, '').trim() : null;
}
const firstLineMatching = (re: RegExp) => (md: string): string | null => { const m = md.match(re); return m ? m[0].replace(/[*`#]/g, '').trim() : null; };

export const REPORTS: ReportSpec[] = [
  { id: 'v4', label: 'research_v4 최종 요약', file: `${TRIAL_DIR}/FINAL_SUMMARY_KO.md`, pick: conclusionOf },
  { id: 'entry', label: 'entry_finder_v1 OOS (타점 전략화)', file: 'job-entry-strategy/REPORT.md', pick: (md) => { const c = conclusionOf(md); const p = md.match(/PASS \d+개/)?.[0]; return c ? `${c}${p && !c.includes(p) ? ` · ${p}` : ''}` : null; } },
  { id: 'oi', label: 'OI 급감(P2) 튜닝', file: 'job-paper-tune/REPORT_OI.md', pick: (md) => { const c = conclusionOf(md); const pass = md.match(/\(0\/\d+ PASS\)|\d+\/\d+ PASS/)?.[0]; return c ? `${c}${pass ? ` · ${pass.replace(/[()]/g, '')}` : ''}` : null; } },
  { id: 'tune', label: '페이퍼 튜닝', file: 'job-paper-tune/REPORT.md', pick: firstLineMatching(/^승인 대기:.*$/m) },
];

const ageH = (at: number | null, now: number): number | null => (at === null ? null : Math.max(0, (now - at) / 3_600_000));
const row = (id: string, label: string, verdict: string | null, at: number | null, staleAfterH: number, now: number): ResearchFreshRow => {
  const a = ageH(at, now);
  return { id, label, verdict: verdict ? scrub(verdict, 140) : null, at: at === null ? null : new Date(at).toISOString(), ageH: a, staleAfterH, stale: a === null || a > staleAfterH };
};

/** The trial chain: the highest `cumulative_trials` across `trial_log_*.json`, and the newest log's job. */
export async function readTrials(deps: HubDeps, now: number): Promise<ResearchFreshRow> {
  const dir = path.join(deps.home, TRIAL_DIR);
  const names = ((await deps.listDir(dir)) ?? []).filter((n) => /^trial_log_.*\.json$/.test(n));
  let best: { n: number; job: string } | null = null, newest: number | null = null;
  for (const n of names) {
    const f = path.join(dir, n);
    const [t, m] = await Promise.all([deps.readText(f).catch(() => null), deps.fileMtime(f).catch(() => null)]);
    if (m !== null && (newest === null || m > newest)) newest = m;
    let j: unknown = null;
    try { j = t ? JSON.parse(t) : null; } catch { /* torn */ }
    for (const e of objs(isObj(j) ? j.entries : null)) {
      const c = num(e.cumulative_trials);
      if (c !== null && (!best || c > best.n)) best = { n: c, job: str(e.job, 60) ?? '' };
    }
  }
  return row('trials', '누적 시도 (trial log)', best ? `누적 ${best.n}회 · 최근 ${best.job}` : names.length ? '누적 수 없음' : null, newest, REPORT_STALE_H, now);
}

export async function readReport(deps: HubDeps, s: ReportSpec, now: number): Promise<ResearchFreshRow> {
  const f = path.join(deps.home, s.file);
  const [t, m] = await Promise.all([deps.readText(f).catch(() => null), deps.fileMtime(f).catch(() => null)]);
  return row(s.id, s.label, t ? s.pick(t) ?? '결론 줄 없음' : null, m, REPORT_STALE_H, now);
}

/** Gate and zone feeds come from labDesk (already read); this adds their age. `at` is ISO. */
export function feedRow(id: string, label: string, verdict: string, atIso: string | null, now: number): ResearchFreshRow {
  const t = atIso ? Date.parse(atIso) : NaN;
  return row(id, label, verdict, Number.isFinite(t) ? t : null, FEED_STALE_H, now);
}

export async function readResearchFresh(deps: HubDeps): Promise<ResearchFreshRow[]> {
  const now = deps.now();
  return Promise.all([...REPORTS.map((s) => readReport(deps, s, now)), readTrials(deps, now)]);
}
