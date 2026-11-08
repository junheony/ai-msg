/**
 * 예시 (EXAMPLE) strategy-evidence fixtures: a fully valid synthetic record and the zone row that references it.
 * Every value is invented for tests and screenshots; nothing here describes a real strategy, run or result.
 */
import type { EvidenceRegistry } from '../strategyEvidence';
import { EVIDENCE_SCHEMA } from '../strategyEvidence';

const H = 3_600_000;
export const EXAMPLE_EVIDENCE_ID = 'ev-example-0001';
export const EXAMPLE_STRATEGY_ID = 'EXAMPLE_sr_retest_v5';
export const EXAMPLE_CONFIG_HASH = 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
export const EXAMPLE_POLICY_ID = 'EXAMPLE_policy_test';
/** 예시 criteria: thresholds the synthetic research record declares for itself. Not MSG's, not anyone's real bar. */
export const EXAMPLE_CRITERIA = [
  { metric: 'sampleSize', op: '>=', threshold: 100 },
  { metric: 'netReturnPct', op: '>', threshold: 0 },
  { metric: 'profitFactor', op: '>=', threshold: 1.2 },
  { metric: 'maxDrawdownPct', op: '<=', threshold: 15 },
] as const;
/** 예시 values measured on the OOS window; each one satisfies its criterion above. */
export const EXAMPLE_METRICS = { sampleSize: 240, netReturnPct: 7.5, profitFactor: 1.45, maxDrawdownPct: 8.2 };

/** The registry record as written to `<configDir>/strategy-evidence.json` (예시). */
export function exampleRecord(now: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    evidenceId: EXAMPLE_EVIDENCE_ID,
    strategyId: EXAMPLE_STRATEGY_ID,
    version: '5.2.0-example',
    configHash: EXAMPLE_CONFIG_HASH,
    universe: { exchange: 'binance-usdm', symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'], note: '예시' },
    costModel: { takerFeeBps: 5, slippageBps: 3, fundingIncluded: true },
    // fit on the 180 days ending the day the OOS window starts; the two never share a moment
    trainWindow: { from: new Date(now - 240 * 24 * H).toISOString(), to: new Date(now - 60 * 24 * H).toISOString() },
    evaluation: { kind: 'out_of_sample', independent: true, reusedHistoricalOos: false, window: { from: new Date(now - 60 * 24 * H).toISOString(), to: new Date(now - 24 * H).toISOString() } },
    sampleSize: 240,
    result: { at: new Date(now - 12 * H).toISOString(), validUntil: new Date(now + 6 * 24 * H).toISOString() },
    accountingValid: true,
    provenance: { source: 'EXAMPLE ledger', path: 'example/evidence/ev-example-0001.json' },
    // v2: the record's own acceptance policy (예시 thresholds, invented for the test) and the values measured on the OOS window
    acceptancePolicy: { id: EXAMPLE_POLICY_ID, version: '1-example', criteria: EXAMPLE_CRITERIA.map((c) => ({ ...c })) },
    results: { window: { from: new Date(now - 60 * 24 * H).toISOString(), to: new Date(now - 24 * H).toISOString() }, metrics: { ...EXAMPLE_METRICS } },
    decision: { status: 'accepted', decidedBy: 'EXAMPLE research desk', decidedAt: new Date(now - 11 * H).toISOString(), policyId: EXAMPLE_POLICY_ID },
    ...over,
  };
}
export const exampleFile = (now: number, records: Record<string, unknown>[] = [exampleRecord(now)]): string => JSON.stringify({ schema: EVIDENCE_SCHEMA, note: '예시 · 테스트 전용', records });

/** The same record already read, for UI tests that build zones directly. */
export const EXAMPLE_REGISTRY = (now: number): EvidenceRegistry => ({ status: 'ok', records: new Map([[EXAMPLE_EVIDENCE_ID, exampleRecord(now)]]), error: null, duplicates: new Set() });

const kst = (ms: number): string => new Date(ms + 9 * H).toISOString().slice(0, 19).replace('T', ' ') + ' KST';
/** A feed row that references the example record (예시). */
export function exampleZoneRow(now: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: EXAMPLE_EVIDENCE_ID, mode: 'paper', symbol: 'EXAMPLEUSDT', side: 'long', entry_zone: [100, 98], stop: 95, tp1: 106, tp2: 110,
    valid_until_kst: kst(now + 5 * H), ts_kst: kst(now - H), source: 'lab_v5_sr', rationale: '예시 · 지지 재시험',
    evidence_id: EXAMPLE_EVIDENCE_ID, strategy_id: EXAMPLE_STRATEGY_ID, config_hash: EXAMPLE_CONFIG_HASH,
    ...over,
  };
}
