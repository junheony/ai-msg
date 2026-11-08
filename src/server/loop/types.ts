/**
 * Trading loop · canonical decision-event model (preview foundation, docs/trading-loop-spec.md §1–2).
 *
 * One record per *decision* — a live fill episode step, a research signal, or a paper book action — with a point-in-time
 * feature snapshot taken only from data closed before the decision, and forward outcomes filled in later by a separate
 * pass. Everything here is a type or a constant; nothing reads the network, the ledger or credentials.
 */

/** Bump when a field's meaning changes. Readers reject records whose `schema` is not in `LOOP_SCHEMAS`. */
export const LOOP_SCHEMA = 'msg_decision_event_v1' as const;
export const LOOP_SCHEMAS: readonly string[] = [LOOP_SCHEMA];

/** Where the decision came from. `live` = the owner's Binance fills (read-only client); `signal` = a research row; `paper` = a paper book. */
export type DecisionOrigin = 'live' | 'signal' | 'paper';

/** What the decision did to the position. `manual-reason-unknown` is the default for live fills until the owner labels them. */
export type ActionLabel = 'entry' | 'add' | 'reduce' | 'exit' | 'flip' | 'manual-reason-unknown';

export type Side = 'long' | 'short';

/** Which book a symbol belongs to. Core = held for the thesis (ARIA / YGG / ELSA per the owner, 2026-11-09); tactical = everything else. */
export type BookKind = 'core' | 'tactical';

/** How trustworthy a feature's source is at snapshot time. */
export type SourceQuality = 'closed-bar' | 'forming-bar' | 'snapshot-stale' | 'missing' | 'manual';

export interface FeatureValue { value: number | null; quality: SourceQuality; /** ISO time the underlying datum was final. */ asOf: string | null }

/** Volume-profile geometry relative to the decision price, in ATR units (null when the level or ATR is unknown). */
export interface VpDistances {
  poc: FeatureValue; vah: FeatureValue; val: FeatureValue;
  /** Nearest high-volume node above / below (ATR). */ hvnAbove: FeatureValue; hvnBelow: FeatureValue;
  /** Nearest low-volume node above / below (ATR). */ lvnAbove: FeatureValue; lvnBelow: FeatureValue;
}

/** Point-in-time features. Every value carries its own quality so leakage checks can refuse `forming-bar` inputs. */
export interface FeatureSnapshot {
  /** Version of the feature spec that produced this snapshot (docs/trading-loop-spec.md §2, `FEATURE_SPEC_VERSION`). */
  spec: string;
  /** The latest instant any input was allowed to be observed. Must be ≤ the decision time. */
  cutoff: string;
  price: FeatureValue;
  atr: FeatureValue;
  oiChangePct24h: FeatureValue;
  volumeZ: FeatureValue;
  /** Smallcap context: fully diluted value (USD) and quoted liquidity (USD). */
  fdvUsd: FeatureValue; liquidityUsd: FeatureValue;
  vp: VpDistances;
  /** Distance of price from VWMA100 and the 1D MA200, in ATR. */
  vwma100: FeatureValue; ma200d: FeatureValue;
  /** NEXUS crime / on-chain flow context as a count of independent observations in the last 24 h (never a verdict). */
  crimeObs24h: FeatureValue; onchainFlowUsd24h: FeatureValue;
}

/** Forward outcome over one horizon, net of the declared cost model; null until the horizon has fully elapsed. */
export interface HorizonOutcome {
  horizonBars: number;
  /** Return in R (risk = |entry − stop|); null when the record has no stop. */
  netR: number | null;
  /** Worst / best excursion in R during the horizon. */
  maeR: number | null; mfeR: number | null;
  /** Bars actually observed (< horizonBars = horizon not elapsed yet). */ barsSeen: number;
  /** True when a stop was hit inside the horizon (outcome then = −1R − costs, regardless of later bars). */ stopped: boolean;
}

export interface CostModel { takerFeeBps: number; slippageBps: number; /** Funding per 8 h in bps applied to open bars; 0 = not modelled. */ fundingBps8h: number }

export interface DecisionEvent {
  schema: typeof LOOP_SCHEMA;
  /** Stable id: `${origin}:${sourceId}`; deduplicated on this. */
  id: string;
  origin: DecisionOrigin;
  /** The producer: `binance-usdm-fills`, `lab_entry_zones:h1_shadow`, `paper:<book>` … */
  source: string;
  symbol: string;
  book: BookKind;
  side: Side;
  action: ActionLabel;
  /** Decision instant (ISO). Features must be from before this; outcomes from after it. */
  at: string;
  price: number;
  /** Position size after the action in base units (live) or 1 for a signal; null when unknown. */
  qtyAfter: number | null;
  stop: number | null; target1: number | null; target2: number | null;
  /** Risk distance |price − stop| as a fraction of price; null without a stop. Never a probability. */
  riskPct: number | null;
  /** Fee actually paid on this fill (live) in quote units; research rows carry null. */
  feePaid: number | null;
  features: FeatureSnapshot | null;
  outcomes: HorizonOutcome[];
  /** Free text the owner attached (journal), or the research row's rationale. */
  note: string | null;
  /** Anything the adapter could not map, kept so nothing is silently lost. */
  extra: Record<string, unknown>;
}

/** Feature spec identity: the pinned parameters behind a snapshot. Changing any value = new version. */
export const FEATURE_SPEC_VERSION = 'fs-2026-11-09.1' as const;
export const FEATURE_SPEC = {
  version: FEATURE_SPEC_VERSION,
  atrLen: 14, vpRows: 40, hvnShare: 0.2, vwmaLen: 100, maLenDays: 200, volumeZLookback: 48,
  /** Forward horizons in bars of the decision's timeframe. */
  horizonsBars: [4, 12, 24, 48] as const,
  /** The entry page's cost assumptions (src/ui/hub/entry/entryModel.ts ENTRY_COST), funding not modelled there. */
  cost: { takerFeeBps: 5, slippageBps: 3, fundingBps8h: 0 } satisfies CostModel,
} as const;

/** Core-book symbols as the owner stated them (2026-11-09). Everything else is tactical. */
export const CORE_SYMBOLS: readonly string[] = ['ARIA', 'YGG', 'ELSA'];
export const bookOf = (symbol: string): BookKind => (CORE_SYMBOLS.includes(symbol.replace(/USDT$/, '')) ? 'core' : 'tactical');

export const missing = (): FeatureValue => ({ value: null, quality: 'missing', asOf: null });

/** A preregistered hypothesis (docs/trading-loop-spec.md §2/§4): written before any evaluation, never edited after `registeredAt`. */
export interface Hypothesis {
  id: string; version: string; registeredAt: string;
  /** Deterministic rule text; parameters pinned by `configHash` (`sha256:<hex>`). */
  rule: string; configHash: string;
  /** Minimum sample before any verdict, declared up front. */ minN: number;
  /** The one primary metric and threshold; secondary metrics are descriptive only. */
  primary: { metric: 'meanNetR' | 'netReturnPct' | 'profitFactor'; op: '>' | '>='; threshold: number };
  holdout: { from: string; to: string; untouched: true };
  status: 'registered' | 'shadow' | 'evaluated' | 'rejected' | 'accepted';
}

/** One line of the multiple-testing ledger: every evaluation ever run, including the ones that failed. */
export interface EvaluationEntry {
  hypothesisId: string; version: string; at: string;
  window: { from: string; to: string }; n: number;
  metric: string; value: number; ci95: [number, number] | null;
  /** How many evaluations the family has run so far (for a Bonferroni/BH-style correction at read time). */ familyTests: number;
  verdict: 'pass' | 'fail' | 'insufficient-n';
}
