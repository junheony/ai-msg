/**
 * Payback (Feeback) and Stock Terminal: what `GET /api/hub/payback` and `GET /api/hub/stock` answer. Read-only. Every line is already
 * written for the owner (no paths, unit names, ports or identifiers); a value nobody has recorded is `null` (미수집).
 */
export const PRODUCT_IDS = ['payback', 'stock'] as const;
export type ProductId = (typeof PRODUCT_IDS)[number];

/** The four stops from first code to a public launch. */
export const LAUNCH_STAGES = ['build', 'internal', 'beta', 'launch'] as const;
export type LaunchStage = (typeof LAUNCH_STAGES)[number];

export type SourceState = 'ok' | 'missing' | 'invalid';
export type CapabilityState = 'done' | 'partial' | 'missing';
export interface Capability { name: string; state: CapabilityState; /** Works, but only on paper. */ paperOnly: boolean }

/** How the product touches money right now: off, paper, read-only data, or live. */
export type ModeKind = 'off' | 'paper' | 'readonly' | 'live';
export interface ExecutionMode { kind: ModeKind; text: string }

export interface Metric {
  label: string;
  /** null = 미수집. */
  value: string | null;
  note: string | null;
  /** When the value was true: a live read is now, a document's figure is that document's date. */
  asOf: string | null;
  live: boolean;
}
export interface Built { text: string }
export interface Blocker { text: string; /** Engineer-days, as the audit wrote it ("2~4일"). */ effort: string | null; /** What the owner has to hand over, when that is all it waits on. */ ownerInput: string | null }
export interface Decision { text: string; track: string; asOf: string | null }

export type JobState = 'running' | 'waiting' | 'stopped' | 'failed' | 'unknown';
export interface Job { label: string; cadence: string | null; state: JobState; lastRun: string | null; nextRun: string | null }

export type MilestoneState = 'done' | 'now' | 'next';
export interface Milestone { label: string; date: string | null; state: MilestoneState; detail: string | null; result: string | null }

export interface Alert { at: string | null; text: string }

export interface CodeState {
  /** Separate lines of work that are not part of one another. */
  lines: number | null;
  /** Lines of work with nothing kept off this machine (no remote copy, or ahead of it). */
  unpushed: number | null;
  uncommitted: number | null;
  hasRemote: boolean | null;
  lastCommit: string | null;
}

export interface Track {
  id: string;
  name: string;
  tagline: string;
  stage: LaunchStage | null;
  modes: ExecutionMode[];
  /** What the owner has to approve before something here may switch on. */
  gates: string[];
  capabilities: Capability[];
  /** "5~10명 베타까지 약 35~45일" and the like; null when nobody estimated it. */
  effort: string | null;
  metrics: Metric[];
  built: Built[];
  blockers: Blocker[];
  milestones: Milestone[];
  alerts: Alert[];
  jobs: Job[];
  code: CodeState;
  updatedAt: string | null;
}

export interface SourceRead { label: string; state: SourceState }

export interface ProductResponse {
  product: ProductId;
  name: string;
  headline: string;
  subline: string | null;
  decisions: Decision[];
  tracks: Track[];
  sources: SourceRead[];
  generatedAt: string;
}
