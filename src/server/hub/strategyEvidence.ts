/**
 * Fail-closed recommendation gate for 좋은자리 후보 (docs/STRATEGY_EVIDENCE.md).
 *
 * A raw entry zone becomes a *recommendation* only when it points (by `evidence_id`, with a matching `strategy_id` and
 * `config_hash`) at a record in the read-only evidence registry `<configDir>/strategy-evidence.json` and that record
 * carries every required field, unexpired. Anything else is denied with a reason code. There is no allowlist, no
 * threshold of our own, and the feed's own PASS/grade/verified/accounting flags are never read: the zone row can only
 * *refer* to evidence, it can never *be* evidence.
 *
 * "Unavailable" (the registry is absent, unreadable or unparseable) and "rejected" (a record exists and fails) are
 * different reason codes so the page can say which one it is. Both yield zero recommendations.
 */
import path from 'node:path';
import type { EntryZone, ZoneDenyReason, ZoneEvidence, ZoneRecommendation } from '../../shared/hub-types';
import { isObj, num, objs, scrub, str, toIso, type HubDeps } from './shared';

export const EVIDENCE_FILE = 'strategy-evidence.json';
export const EVIDENCE_SCHEMA = 'msg_strategy_evidence_v1';
const MAX_EVIDENCE_BYTES = 2_000_000;

export type EvidenceRegistry =
  | { status: 'absent'; records: Map<string, Record<string, unknown>>; error: null }
  | { status: 'error'; records: Map<string, Record<string, unknown>>; error: 'read' | 'parse' | 'schema' }
  | { status: 'ok'; records: Map<string, Record<string, unknown>>; error: null; duplicates: Set<string> };

/** Read `<configDir>/strategy-evidence.json`. No configDir or no file → absent; a thrown read or bad JSON → error. Never writes. */
export async function readEvidenceRegistry(deps: HubDeps): Promise<EvidenceRegistry> {
  const empty = new Map<string, Record<string, unknown>>();
  if (!deps.configDir) return { status: 'absent', records: empty, error: null };
  let text: string | null;
  try { text = await deps.readText(path.join(deps.configDir, EVIDENCE_FILE)); } catch { return { status: 'error', records: empty, error: 'read' }; }
  if (text === null) return { status: 'absent', records: empty, error: null };
  if (text.length > MAX_EVIDENCE_BYTES) return { status: 'error', records: empty, error: 'parse' };
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { status: 'error', records: empty, error: 'parse' }; }
  if (!isObj(json) || json.schema !== EVIDENCE_SCHEMA || !Array.isArray(json.records)) return { status: 'error', records: empty, error: 'schema' };
  const records = new Map<string, Record<string, unknown>>();
  const duplicates = new Set<string>();
  for (const r of objs(json.records)) {
    const id = str(r.evidenceId, 80);
    if (!id) continue; // a record without an id can never be referenced
    if (records.has(id)) duplicates.add(id);
    records.set(id, r);
  }
  return { status: 'ok', records, error: null, duplicates };
}

const isoOf = (v: unknown): string | null => (typeof v === 'string' ? toIso(v) : null);
const nonEmpty = (v: unknown): boolean => (isObj(v) ? Object.keys(v).length > 0 : typeof v === 'string' ? v.trim().length > 0 : Array.isArray(v) ? v.length > 0 : false);

/**
 * Every required field, in the order checked; the first failure is the reason. `nowMs` decides expiry.
 * A boolean anywhere else than `accountingValid` on the record itself (e.g. a caller's flag, a zone row's flag) is not read.
 */
export function validateEvidence(r: Record<string, unknown>, nowMs: number): { ok: true; evidence: ZoneEvidence } | { ok: false; reason: ZoneDenyReason } {
  const strategyId = str(r.strategyId, 80);
  if (!strategyId) return { ok: false, reason: 'missing-strategy-id' };
  const version = str(r.version, 40);
  if (!version) return { ok: false, reason: 'missing-version' };
  const configHash = str(r.configHash, 128);
  // an exact hash: algorithm prefix + hex, nothing looser ("latest", "v2", "") counts
  if (!configHash || !/^[a-z0-9-]+:[0-9a-f]{16,}$/i.test(configHash)) return { ok: false, reason: 'missing-config-hash' };
  if (!nonEmpty(r.universe)) return { ok: false, reason: 'missing-universe' };
  if (!nonEmpty(r.costModel)) return { ok: false, reason: 'missing-cost-model' };
  const ev = isObj(r.evaluation) ? r.evaluation : null;
  const win = ev && isObj(ev.window) ? ev.window : null;
  const from = isoOf(win?.from), to = isoOf(win?.to);
  if (!ev || ev.kind !== 'out_of_sample' || !from || !to || Date.parse(from) >= Date.parse(to)) return { ok: false, reason: 'missing-eval-window' };
  if (ev.independent !== true || ev.reusedHistoricalOos !== false) return { ok: false, reason: 'eval-not-independent' };
  const sampleSize = num(r.sampleSize);
  if (sampleSize === null || !Number.isInteger(sampleSize) || sampleSize <= 0) return { ok: false, reason: 'missing-sample-size' };
  const res = isObj(r.result) ? r.result : null;
  const resultAt = isoOf(res?.at), validUntil = isoOf(res?.validUntil);
  if (!res || !resultAt || !validUntil) return { ok: false, reason: 'missing-result-date' };
  if (Date.parse(validUntil) <= nowMs) return { ok: false, reason: 'expired' };
  if (r.accountingValid !== true) return { ok: false, reason: 'accounting-invalid' };
  const prov = isObj(r.provenance) ? r.provenance : null;
  const source = str(prov?.source, 80), provPath = str(prov?.path, 240);
  if (!source || !provPath) return { ok: false, reason: 'missing-provenance' };
  return {
    ok: true,
    evidence: { strategyId: scrub(strategyId, 80), version: scrub(version, 40), configHash: scrub(configHash, 128), sampleSize, evalWindow: { from, to }, resultAt, validUntil, source: scrub(source, 80), provenance: scrub(provPath, 240) },
  };
}

/** One raw zone against the registry → a recommendation or a reason. */
export function judgeZone(z: EntryZone, reg: EvidenceRegistry, nowMs: number): { ok: true; rec: ZoneRecommendation } | { ok: false; reason: ZoneDenyReason } {
  if (reg.status === 'absent') return { ok: false, reason: 'evidence-unavailable' };
  if (reg.status === 'error') return { ok: false, reason: reg.error === 'read' ? 'evidence-read-error' : 'evidence-unparseable' };
  if (!z.evidenceId) return { ok: false, reason: 'no-evidence-ref' };
  if (reg.duplicates.has(z.evidenceId)) return { ok: false, reason: 'evidence-conflict' };
  const r = reg.records.get(z.evidenceId);
  if (!r) return { ok: false, reason: 'evidence-not-found' };
  const v = validateEvidence(r, nowMs);
  if (!v.ok) return v;
  // the zone must name the same strategy and the exact same config; a zone from an older or different config is not covered
  if (!z.strategyId || !z.configHash) return { ok: false, reason: 'zone-ref-incomplete' };
  if (z.strategyId !== v.evidence.strategyId || z.configHash !== v.evidence.configHash) return { ok: false, reason: 'evidence-conflict' };
  // a recommendation is only as fresh as the shorter of the zone's and the evidence's expiry
  if (Date.parse(z.validUntil) <= nowMs) return { ok: false, reason: 'expired' };
  return { ok: true, rec: { zone: z, evidence: v.evidence } };
}

export function splitZones(raw: EntryZone[], reg: EvidenceRegistry, nowMs: number): { recommended: ZoneRecommendation[]; denied: Partial<Record<ZoneDenyReason, number>> } {
  const recommended: ZoneRecommendation[] = [];
  const denied: Partial<Record<ZoneDenyReason, number>> = {};
  for (const z of raw) {
    const j = judgeZone(z, reg, nowMs);
    if (j.ok) recommended.push(j.rec); else denied[j.reason] = (denied[j.reason] ?? 0) + 1;
  }
  return { recommended, denied };
}
