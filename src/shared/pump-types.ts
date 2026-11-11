/** 운전 역분해 — the shapes `GET /api/hub/pump` sends: a read-only view of ~/job-pump-casestudy (cases, findings, rules, REPORT). */
export type PumpState = 'ready' | 'pending' | 'missing';
export type PumpKind = 'success' | 'failed_pump';
export interface PumpPhase {
  name: string; label: string; startKst: string | null; endKst: string | null;
  priceStart: number | null; priceEnd: number | null; priceHigh: number | null; priceLow: number | null;
  oiChgPct: number | null; oiVsPrice: string | null; futTakerNetUsd: number | null; lead: string | null;
}
export interface PumpCase {
  id: string; symbol: string; kind: PumpKind; required: boolean; note: string;
  /** Low → peak: `gainFromLow` is a multiple (7.5 = +750 %). */
  peak: { price: number | null; timeKst: string | null; gainFromLow: number | null; lowPrice: number | null; hoursLowToPeak: number | null; ignitionKst: string | null };
  phases: PumpPhase[];
  targets: { priorSwingHigh: number | null; reachedVsPriorHigh: number | null; costToSweepUsd: number | null; costToSweepNote: string | null; actualTakerBuyUsd: number | null };
  lessons: string[];
  /** Chart file names under `GET /api/hub/pump/chart/<name>`; only names that exist on disk. */
  charts: string[];
  missing: string[];
}
export interface PumpFinding { id: number; title: string; summary: string; n: number | null; hitRatePumps: number | null; hitRateControls: number | null; leadTime: string | null }
export interface PumpRule { id: string; name: string; definition: string; leadTime: string | null; limits: string | null; hitRatePumps: number | null; populationPrecision: number | null; baseRate: number | null }
export interface PumpReportSection { title: string; body: string }
export interface PumpView {
  state: PumpState;
  /** Why it is not `ready` (`분석 진행 중` …); null when ready. */ note: string | null;
  updatedAtKst: string | null; nTotal: number; nDone: number;
  selection: { criteria: string | null; universeN: number | null; window: string | null; nSuccess: number | null; nControl: number | null } | null;
  cases: PumpCase[]; findings: PumpFinding[]; rules: PumpRule[];
  report: PumpReportSection[];
}
