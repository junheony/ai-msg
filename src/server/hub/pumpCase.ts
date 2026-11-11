/**
 * 운전 역분해 — a READ-ONLY window on the pump case study another job writes under `~/job-pump-casestudy`
 * (`cases.json`, `findings.json`, `REPORT.md`, `charts/*.png`). Nothing is copied into app config/state and nothing in that folder
 * is written, moved or deleted. The root is fixed when the service is made; the only files ever opened are the four named ones and
 * chart PNGs whose name matches CHART_RE and whose real path stays inside `<root>/charts` (a symlink out is refused).
 */
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { PumpCase, PumpFinding, PumpKind, PumpPhase, PumpReportSection, PumpRule, PumpState, PumpView } from '../../shared/pump-types';

export const PUMP_PATH = '/api/hub/pump';
export const PUMP_CHART_PREFIX = `${PUMP_PATH}/chart/`;
export const CHART_RE = /^[A-Z0-9]{1,24}_\d{8}_(?:flow|price_oi_fund)\.png$/;
const MAX_JSON = 2_000_000, MAX_REPORT = 400_000, MAX_CHART = 4_000_000, SECTION_MAX = 20_000, TEXT_MAX = 800;
const SECRET_LINE = /(token|secret|api[_-]?key|password|passwd|authorization)\s*[:=]/i;

export interface PumpService { view(): Promise<PumpView>; chart(name: string): Promise<Buffer | null> }

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = TEXT_MAX): string | null => (typeof v === 'string' ? v.slice(0, max) : null);
const strs = (v: unknown, max = 30): string[] => (Array.isArray(v) ? v.flatMap((x) => (typeof x === 'string' ? [x.slice(0, TEXT_MAX)] : [])).slice(0, max) : []);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function phaseOf(x: unknown): PumpPhase | null {
  const r = rec(x);
  if (!r || typeof r.name !== 'string') return null;
  return {
    name: r.name.slice(0, 40), label: str(r.label, 80) ?? r.name, startKst: str(r.start_kst, 40), endKst: str(r.end_kst, 40),
    priceStart: num(r.price_start), priceEnd: num(r.price_end), priceHigh: num(r.price_high), priceLow: num(r.price_low),
    oiChgPct: num(r.oi_chg_pct), oiVsPrice: str(r.oi_vs_price, 40), futTakerNetUsd: num(r.fut_taker_net_usd), lead: str(r.lead, 40),
  };
}
/** `charts/ARIAUSDT_20261111_flow.png` → `ARIAUSDT_20261111_flow.png`; anything that is not exactly such a name is dropped. */
const chartName = (x: unknown): string | null => { const n = typeof x === 'string' ? path.posix.basename(x) : ''; return CHART_RE.test(n) ? n : null; };

export function caseOf(x: unknown, haveChart: (n: string) => boolean): PumpCase | null {
  const r = rec(x);
  if (!r || typeof r.id !== 'string' || typeof r.symbol !== 'string' || !/^[A-Z0-9]{2,24}$/.test(r.symbol)) return null;
  const peak = rec(r.peak) ?? {}, tg = rec(r.targets) ?? {};
  const kind: PumpKind = r.kind === 'success' ? 'success' : 'failed_pump';
  const missing = rec(r.missing) ?? {};
  return {
    id: r.id.slice(0, 40), symbol: r.symbol, kind, required: r.required === true, note: str(r.note) ?? '',
    peak: { price: num(peak.price), timeKst: str(peak.time_kst, 40), gainFromLow: num(peak.gain_from_low), lowPrice: num(peak.low_price), hoursLowToPeak: num(peak.hours_low_to_peak), ignitionKst: str(peak.ignition_time_kst, 40) },
    phases: arr(r.phases).flatMap((p) => { const o = phaseOf(p); return o ? [o] : []; }).slice(0, 12),
    targets: { priorSwingHigh: num(tg.prior_swing_high), reachedVsPriorHigh: num(tg.reached_vs_prior_high), costToSweepUsd: num(tg.cost_to_sweep_usd), costToSweepNote: str(tg.cost_to_sweep_note), actualTakerBuyUsd: num(tg.actual_taker_buy_usd) },
    lessons: strs(r.lessons),
    charts: arr(r.charts).flatMap((c) => { const n = chartName(c); return n && haveChart(n) ? [n] : []; }).slice(0, 4),
    missing: Object.values(missing).flatMap((v) => (typeof v === 'string' ? [v.slice(0, TEXT_MAX)] : [])).slice(0, 8),
  };
}
function findingOf(x: unknown): PumpFinding | null {
  const r = rec(x);
  if (!r || typeof r.title !== 'string') return null;
  return { id: num(r.id) ?? 0, title: r.title.slice(0, 200), summary: str(r.summary, 2000) ?? '', n: num(r.n), hitRatePumps: num(r.hit_rate_pumps), hitRateControls: num(r.hit_rate_controls), leadTime: str(r.lead_time, 200) };
}
function ruleOf(x: unknown): PumpRule | null {
  const r = rec(x);
  if (!r || typeof r.name !== 'string') return null;
  const h = rec(r.sample_hit_rate) ?? {};
  return { id: str(r.id, 60) ?? r.name, name: r.name.slice(0, 200), definition: str(r.definition, 1500) ?? '', leadTime: str(r.lead_time, 400), limits: str(r.limits, 1500), hitRatePumps: num(h.pumps), populationPrecision: num(h.population_precision_50pct_72h), baseRate: num(h.base_rate) };
}

/** REPORT.md split at its `## ` headings, secret-looking lines dropped; the page folds all but the first. */
export function reportSections(md: string): PumpReportSection[] {
  const out: PumpReportSection[] = [];
  let cur: { title: string; lines: string[] } | null = null;
  for (const line of md.split('\n')) {
    const h = /^##\s+(.+)$/.exec(line);
    if (h) { if (cur) out.push({ title: cur.title, body: cur.lines.join('\n').trim().slice(0, SECTION_MAX) }); cur = { title: h[1]!.slice(0, 120), lines: [] }; }
    else if (cur && !SECRET_LINE.test(line)) cur.lines.push(line);
  }
  if (cur) out.push({ title: cur.title, body: cur.lines.join('\n').trim().slice(0, SECTION_MAX) });
  return out.slice(0, 20);
}

async function readText(file: string, max: number): Promise<string | null> {
  try { const s = await stat(file); if (!s.isFile() || s.size > max) return null; return await readFile(file, 'utf8'); } catch { return null; }
}
async function readJson(file: string): Promise<Rec | null> {
  const t = await readText(file, MAX_JSON);
  if (t === null) return null;
  try { return rec(JSON.parse(t)); } catch { return null; }
}

export function createPumpCase(deps: { root: string }): PumpService {
  const root = path.resolve(deps.root), chartDir = path.join(root, 'charts');
  const empty = (state: PumpState, note: string): PumpView => ({ state, note, updatedAtKst: null, nTotal: 0, nDone: 0, selection: null, cases: [], findings: [], rules: [], report: [] });
  const chartExists = new Set<string>();
  async function listCharts(): Promise<void> {
    chartExists.clear();
    try { for (const n of await readdir(chartDir)) if (CHART_RE.test(n)) chartExists.add(n); } catch { /* none yet */ }
  }
  return {
    async view() {
      const [cj, fj, rep] = await Promise.all([readJson(path.join(root, 'cases.json')), readJson(path.join(root, 'findings.json')), readText(path.join(root, 'REPORT.md'), MAX_REPORT)]);
      if (!cj) return empty('missing', '분석 진행 중 — 아직 케이스 파일이 없어요');
      await listCharts();
      const cases = arr(cj.cases).flatMap((c) => { const o = caseOf(c, (n) => chartExists.has(n)); return o ? [o] : []; });
      const nTotal = num(cj.n_total) ?? cases.length, nDone = num(cj.n_done) ?? cases.length;
      const findings = fj ? arr(fj.findings).flatMap((f) => { const o = findingOf(f); return o ? [o] : []; }) : [];
      const rules = fj ? arr(fj.rules).flatMap((r) => { const o = ruleOf(r); return o ? [o] : []; }) : [];
      const sel = rec(fj?.selection);
      const complete = cj.status === 'done' && cases.length > 0 && nDone >= nTotal && fj !== null && fj.status === 'done';
      return {
        state: complete ? 'ready' : 'pending', note: complete ? null : `분석 진행 중 — ${nDone}/${nTotal}건`,
        updatedAtKst: str(cj.updated_at_kst, 40), nTotal, nDone,
        selection: sel ? { criteria: str(sel.criteria, 1500), universeN: num(sel.universe_n), window: str(sel.window, 80), nSuccess: num(sel.n_success), nControl: num(sel.n_control) } : null,
        cases, findings, rules, report: rep ? reportSections(rep) : [],
      };
    },
    async chart(name) {
      if (!CHART_RE.test(name)) return null;
      try {
        const real = await realpath(path.join(chartDir, name)), base = await realpath(chartDir);
        if (path.dirname(real) !== base) return null;
        const s = await stat(real);
        if (!s.isFile() || s.size > MAX_CHART) return null;
        return await readFile(real);
      } catch { return null; }
    },
  };
}
