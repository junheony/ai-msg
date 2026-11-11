/** 운전 역분해 (크라임 원장) — the shapes `GET /api/hub/crime-ledger` and `/case/<id>` send: a read-only view of ~/job-crime-driver-ledger. */
export type CrimeState = 'ready' | 'pending' | 'missing';
export type CrimeTag = '실측' | '추정';
export type CrimeDisplayKind = '지속 펌핑' | '단발 스파이크' | '급락';
export type CrimeBadge = '검증전' | '통과' | '실패';
export type CrimePhaseKey = 'setup' | 'ignition' | 'markup' | 'distribution' | 'unwind';
export interface CrimeFact { label: string; text: string; tag: CrimeTag }
export interface CrimePhase { key: CrimePhaseKey; label: string; startKst: string; endKst: string; facts: CrimeFact[] }
/** A summary that is not a sequential phase (the hour before the peak): shown beside the timeline, never inside it. */
export interface CrimeSideMetric { label: string; startKst: string | null; endKst: string | null; facts: CrimeFact[] }
export interface CrimeCaseRow {
  id: string; symbol: string; coin: string; displayKind: CrimeDisplayKind; strategyLabel: string; strategyWhy: string;
  lowKst: string | null; ignitionKst: string | null; peakKst: string | null; peakGainPct: number | null; hoursToPeak: number | null; retracePct: number | null;
  spark: number[]; source: 'detector' | 'casestudy'; inPeriod: boolean; chartNames: string[];
}
export interface CrimeCaseDetail extends CrimeCaseRow { phases: CrimePhase[]; side: CrimeSideMetric[]; note: string }
export interface CrimeRuleCard {
  id: 'watch' | 'ignite' | 'exhaust'; name: string; condition: string; badge: CrimeBadge; badgeWhy: string;
  n: number; hits: number; hitPct: number | null; basePct: number | null; condBasePct: number | null; netEvPct: number | null; caption: string;
}
export interface CrimePredictionCard {
  state: 'empty' | 'running'; note: string; total: number; open: number;
  hit24: { n: number; hits: number; pct: number | null }; hit72: { n: number; hits: number; pct: number | null };
  latestKst: string | null; byRule: { rule: string; total: number }[];
}
export interface CrimeView {
  state: CrimeState; note: string | null; generatedKst: string | null; periodText: string; universeText: string;
  definitions: { sustained: string; spike: string };
  conclusion: string[]; rules: CrimeRuleCard[]; predictions: CrimePredictionCard;
  counts: { total: number; inPeriod: number; sustained: number; spike: number; dump: number; byStrategy: { label: string; n: number }[] };
  cases: CrimeCaseRow[]; report: { title: string; body: string }[];
}
