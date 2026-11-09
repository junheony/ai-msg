import { describe, expect, it } from 'vitest';
import { EXAMPLE_CONFIG_HASH, EXAMPLE_CRITERIA, EXAMPLE_EVIDENCE_ID, EXAMPLE_METRICS, EXAMPLE_POLICY_ID, exampleFile, exampleRecord, exampleZoneRow } from './__fixtures__/strategy-evidence';
import { ZONES_FILE, buildZones, parseZone, readZones } from './labDesk';
import type { HubDeps } from './shared';
import { EVIDENCE_FILE, judgeZone, readEvidenceRegistry, splitZones, validateEvidence } from './strategyEvidence';
import type { EntryZone } from '../../shared/hub-types';

const NOW = Date.parse('2026-11-06T12:00:00Z');
const HOME = '/Users/alice', CFG = '/Users/alice/.config/msg';

function deps(files: Record<string, string | Error>, o: { configDir?: string | null; now?: number } = {}): HubDeps {
  const read = async (f: string): Promise<string | null> => { const v = files[f]; if (v instanceof Error) throw v; return v ?? null; };
  return {
    fetchJson: async () => { throw new Error('no network'); }, latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null,
    readText: read, readTail: read, listDir: async () => null, fileMtime: async () => null, systemdShow: async () => null,
    now: () => o.now ?? NOW, self: () => ({ uptimeMs: 1, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME, ...(o.configDir === null ? {} : { configDir: o.configDir ?? CFG }),
  };
}
const EV = `${CFG}/${EVIDENCE_FILE}`, FEED = `${HOME}/${ZONES_FILE}`;
const H = 3_600_000;
const kst = (ms: number): string => new Date(ms + 9 * H).toISOString().slice(0, 19).replace('T', ' ') + ' KST';
const legacy = (id: string, o: Record<string, unknown> = {}) => ({ id, mode: 'paper', symbol: 'SOLUSDT', side: 'long', entry_zone: [100, 98], stop: 95, valid_until_kst: kst(NOW + 5 * H), ts_kst: kst(NOW - H), source: 'h1_shadow', ...o });
const zoneOf = (r: Record<string, unknown>): EntryZone => parseZone(r) as EntryZone;
const jsonl = (...rows: Record<string, unknown>[]) => rows.map((r) => JSON.stringify(r)).join('\n');

describe('readEvidenceRegistry', () => {
  it('absent file, absent configDir → absent (unavailable, not rejected)', async () => {
    expect((await readEvidenceRegistry(deps({}))).status).toBe('absent');
    expect((await readEvidenceRegistry(deps({ [EV]: exampleFile(NOW) }, { configDir: null }))).status).toBe('absent');
  });
  it('a thrown read → error/read; bad JSON or a foreign schema → error/parse|schema; never throws', async () => {
    expect(await readEvidenceRegistry(deps({ [EV]: new Error('EIO') }))).toMatchObject({ status: 'error', error: 'read' });
    expect(await readEvidenceRegistry(deps({ [EV]: '{not json' }))).toMatchObject({ status: 'error', error: 'parse' });
    expect(await readEvidenceRegistry(deps({ [EV]: JSON.stringify({ records: [] }) }))).toMatchObject({ status: 'error', error: 'schema' });
    expect(await readEvidenceRegistry(deps({ [EV]: JSON.stringify({ schema: 'msg_strategy_evidence_v1', records: {} }) }))).toMatchObject({ status: 'error', error: 'schema' });
  });
  it('indexes records by evidenceId and remembers duplicate ids as conflicts', async () => {
    const reg = await readEvidenceRegistry(deps({ [EV]: exampleFile(NOW, [exampleRecord(NOW), exampleRecord(NOW, { version: 'other' }), { strategyId: 'no-id' }]) }));
    expect(reg.status).toBe('ok'); expect(reg.records.size).toBe(1);
    expect(reg.status === 'ok' && reg.duplicates.has(EXAMPLE_EVIDENCE_ID)).toBe(true);
  });
});

describe('validateEvidence', () => {
  const ok = exampleRecord(NOW);
  it('accepts the fully valid example record and reports what it rests on', () => {
    const v = validateEvidence(ok, NOW);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.evidence).toMatchObject({ strategyId: 'EXAMPLE_sr_retest_v5', configHash: EXAMPLE_CONFIG_HASH, sampleSize: 240, source: 'EXAMPLE ledger', decision: { decidedBy: 'EXAMPLE research desk', policyId: EXAMPLE_POLICY_ID }, policy: { id: EXAMPLE_POLICY_ID, version: '1-example' } });
    if (v.ok) expect(v.evidence.policy.criteria.map((c) => [c.metric, c.op, c.threshold, c.value])).toEqual(EXAMPLE_CRITERIA.map((c) => [c.metric, c.op, c.threshold, EXAMPLE_METRICS[c.metric as keyof typeof EXAMPLE_METRICS]]));
  });
  const pol = ok.acceptancePolicy as { id: string; version: string; criteria: unknown[] };
  const res = ok.results as { window: { from: string; to: string }; metrics: Record<string, number> };
  const dec = ok.decision as Record<string, unknown>;
  const evWin = (ok.evaluation as { window: { from: string; to: string } }).window;
  it.each<[string, Record<string, unknown>, string]>([
    // decision: the record's own verdict must be an attributed, dated 'accepted' under the declared policy
    ['a fully populated record whose decision is rejected', { decision: { ...dec, status: 'rejected' } }, 'decision-not-accepted'],
    ['a decision still pending', { decision: { ...dec, status: 'pending' } }, 'decision-not-accepted'],
    ['no decision at all (complete metadata only)', { decision: undefined }, 'decision-not-accepted'],
    ['a decision with an unknown status word', { decision: { ...dec, status: 'PASS' } }, 'decision-not-accepted'],
    ['an accepted decision nobody signed', { decision: { ...dec, decidedBy: '' } }, 'decision-not-accepted'],
    ['an accepted decision under a different policy id', { decision: { ...dec, policyId: 'other' } }, 'decision-not-accepted'],
    // policy / results: declared by the record, evaluated here; missing pieces are 판정 기준/검증 결과 미제공
    ['no acceptance policy', { acceptancePolicy: undefined }, 'policy-or-results-missing'],
    ['a policy with empty criteria', { acceptancePolicy: { ...pol, criteria: [] } }, 'policy-or-results-missing'],
    ['a criterion with an unknown operator', { acceptancePolicy: { ...pol, criteria: [{ metric: 'netReturnPct', op: '==', threshold: 0 }] } }, 'policy-or-results-missing'],
    ['no results', { results: undefined }, 'policy-or-results-missing'],
    ['results without the metric a criterion names', { results: { ...res, metrics: { sampleSize: 240 } } }, 'policy-or-results-missing'],
    ['results measured on another window than the OOS evaluation', { results: { ...res, window: { from: new Date(NOW - 90 * 24 * H).toISOString(), to: evWin.to } } }, 'policy-or-results-missing'],
    ['a results sampleSize that disagrees with the record sampleSize', { results: { ...res, metrics: { ...res.metrics, sampleSize: 999 } } }, 'policy-or-results-missing'],
    // policy evaluation: an accepted decision over failing numbers is a conflict and denies
    ['accepted but the metrics fail the policy (profit factor under its bar)', { results: { ...res, metrics: { ...res.metrics, profitFactor: 1.1 } } }, 'policy-failed'],
    ['a negative net return against a > 0 criterion', { results: { ...res, metrics: { ...res.metrics, netReturnPct: -3.2 } } }, 'policy-failed'],
    ['a drawdown over its <= bar', { results: { ...res, metrics: { ...res.metrics, maxDrawdownPct: 22 } } }, 'policy-failed'],
    ['a small sample with complete metadata when the policy asks for more', { sampleSize: 30, results: { ...res, metrics: { ...res.metrics, sampleSize: 30 } } }, 'policy-failed'],
    ['a threshold met exactly under a strict > operator', { acceptancePolicy: { ...pol, criteria: [{ metric: 'profitFactor', op: '>', threshold: 1.45 }] } }, 'policy-failed'],
    // windows: the fit window must exist and must not touch the OOS window's interior
    ['no train window', { trainWindow: undefined }, 'missing-train-window'],
    ['a train window with from ≥ to', { trainWindow: { from: evWin.from, to: evWin.from } }, 'missing-train-window'],
    ['a train window overlapping the OOS window', { trainWindow: { from: new Date(NOW - 240 * 24 * H).toISOString(), to: new Date(NOW - 30 * 24 * H).toISOString() } }, 'eval-overlaps-train'],
    ['a train window inside the OOS window', { trainWindow: { from: new Date(NOW - 50 * 24 * H).toISOString(), to: new Date(NOW - 40 * 24 * H).toISOString() } }, 'eval-overlaps-train'],
    ['a train window that is the OOS window', { trainWindow: { ...evWin } }, 'eval-overlaps-train'],
  ])('v2 denies %s', (_n, over, reason) => {
    expect(validateEvidence(exampleRecord(NOW, over), NOW)).toEqual({ ok: false, reason });
  });
  it('v2: a train window ending exactly where the OOS window begins is allowed; a ≥ threshold met exactly holds', () => {
    expect(validateEvidence(exampleRecord(NOW, { trainWindow: { from: new Date(NOW - 100 * 24 * H).toISOString(), to: evWin.from } }), NOW).ok).toBe(true);
    expect(validateEvidence(exampleRecord(NOW, { acceptancePolicy: { ...pol, criteria: [{ metric: 'profitFactor', op: '>=', threshold: 1.45 }] } }), NOW).ok).toBe(true);
  });
  it('v2: sampleSize alone never passes: a huge sample with no policy, no results or a rejected decision is still denied', () => {
    expect(validateEvidence(exampleRecord(NOW, { sampleSize: 100_000, acceptancePolicy: undefined }), NOW)).toEqual({ ok: false, reason: 'policy-or-results-missing' });
    expect(validateEvidence(exampleRecord(NOW, { sampleSize: 100_000, results: undefined }), NOW)).toEqual({ ok: false, reason: 'policy-or-results-missing' });
    expect(validateEvidence(exampleRecord(NOW, { sampleSize: 100_000, decision: { ...dec, status: 'rejected' } }), NOW)).toEqual({ ok: false, reason: 'decision-not-accepted' });
  });
  it.each<[string, Record<string, unknown>, string]>([
    ['missing strategyId', { strategyId: undefined }, 'missing-strategy-id'],
    ['missing version', { version: '' }, 'missing-version'],
    ['missing config hash', { configHash: undefined }, 'missing-config-hash'],
    ['loose config hash ("latest")', { configHash: 'latest' }, 'missing-config-hash'],
    ['missing universe', { universe: {} }, 'missing-universe'],
    ['missing cost model', { costModel: undefined }, 'missing-cost-model'],
    ['no eval window', { evaluation: { kind: 'out_of_sample', independent: true, reusedHistoricalOos: false } }, 'missing-eval-window'],
    ['in-sample eval', { evaluation: { ...(ok.evaluation as object), kind: 'in_sample' } }, 'missing-eval-window'],
    ['reused historical OOS', { evaluation: { ...(ok.evaluation as object), reusedHistoricalOos: true } }, 'eval-not-independent'],
    ['independence not stated', { evaluation: { ...(ok.evaluation as object), independent: undefined } }, 'eval-not-independent'],
    ['missing sample size', { sampleSize: null }, 'missing-sample-size'],
    ['zero sample size', { sampleSize: 0 }, 'missing-sample-size'],
    ['undated result', { result: { validUntil: ok.result && (ok.result as Record<string, unknown>).validUntil } }, 'missing-result-date'],
    ['expired validUntil', { result: { at: new Date(NOW - 48 * H).toISOString(), validUntil: new Date(NOW - H).toISOString() } }, 'expired'],
    ['accountingValid false', { accountingValid: false }, 'accounting-invalid'],
    ['accountingValid missing', { accountingValid: undefined }, 'accounting-invalid'],
    ['accountingValid as a string', { accountingValid: 'true' }, 'accounting-invalid'],
    ['missing provenance path', { provenance: { source: 'x' } }, 'missing-provenance'],
  ])('denies %s', (_n, over, reason) => {
    const r = validateEvidence(exampleRecord(NOW, over), NOW);
    expect(r).toEqual({ ok: false, reason });
  });
  it('ignores legacy PASS / grade / verified flags on the record: they add nothing and cannot substitute a field', () => {
    expect(validateEvidence(exampleRecord(NOW, { configHash: undefined, pass: true, PASS: 'PASS', grade: 'A+', verified: true }), NOW)).toEqual({ ok: false, reason: 'missing-config-hash' });
  });
});

describe('judgeZone / splitZones', () => {
  it('the registry state comes first: absent / read error / unparseable deny every zone with its own code', async () => {
    const z = zoneOf(exampleZoneRow(NOW));
    expect(judgeZone(z, await readEvidenceRegistry(deps({})), NOW)).toEqual({ ok: false, reason: 'evidence-unavailable' });
    expect(judgeZone(z, await readEvidenceRegistry(deps({ [EV]: new Error('EIO') })), NOW)).toEqual({ ok: false, reason: 'evidence-read-error' });
    expect(judgeZone(z, await readEvidenceRegistry(deps({ [EV]: '[' })), NOW)).toEqual({ ok: false, reason: 'evidence-unparseable' });
  });
  it('a forged row (PASS, grade, verified, accounting_valid on the feed) with no evidence reference is denied no-evidence-ref', async () => {
    const reg = await readEvidenceRegistry(deps({ [EV]: exampleFile(NOW) }));
    const forged = zoneOf(legacy('f', { pass: true, PASS: 'PASS', grade: 'A', verified: true, accounting_valid: true, accountingValid: true }));
    expect(judgeZone(forged, reg, NOW)).toEqual({ ok: false, reason: 'no-evidence-ref' });
  });
  it('a row that names a record must match its strategy and exact config hash; a partial or different claim is denied', async () => {
    const reg = await readEvidenceRegistry(deps({ [EV]: exampleFile(NOW) }));
    expect(judgeZone(zoneOf(exampleZoneRow(NOW, { config_hash: undefined })), reg, NOW)).toEqual({ ok: false, reason: 'zone-ref-incomplete' });
    expect(judgeZone(zoneOf(exampleZoneRow(NOW, { config_hash: 'sha256:' + 'f'.repeat(64) })), reg, NOW)).toEqual({ ok: false, reason: 'evidence-conflict' });
    expect(judgeZone(zoneOf(exampleZoneRow(NOW, { evidence_id: 'ev-unknown' })), reg, NOW)).toEqual({ ok: false, reason: 'evidence-not-found' });
  });
  it('a record failing a field denies the zone with that field (config hash, expiry, accounting)', async () => {
    const j = async (over: Record<string, unknown>) => judgeZone(zoneOf(exampleZoneRow(NOW)), await readEvidenceRegistry(deps({ [EV]: exampleFile(NOW, [exampleRecord(NOW, over)]) })), NOW);
    expect(await j({ configHash: undefined })).toEqual({ ok: false, reason: 'missing-config-hash' });
    expect(await j({ result: { at: new Date(NOW - 48 * H).toISOString(), validUntil: new Date(NOW - 1).toISOString() } })).toEqual({ ok: false, reason: 'expired' });
    expect(await j({ accountingValid: false })).toEqual({ ok: false, reason: 'accounting-invalid' });
    expect(await j({ accountingValid: undefined })).toEqual({ ok: false, reason: 'accounting-invalid' });
    expect(await j({ decision: { ...(exampleRecord(NOW).decision as object), status: 'rejected' } })).toEqual({ ok: false, reason: 'decision-not-accepted' });
    expect(await j({ acceptancePolicy: undefined })).toEqual({ ok: false, reason: 'policy-or-results-missing' });
    expect(await j({ results: { ...(exampleRecord(NOW).results as object), metrics: { ...EXAMPLE_METRICS, netReturnPct: -1 } } })).toEqual({ ok: false, reason: 'policy-failed' });
  });
  it('the synthetic fully valid example (예시) is recommended, carrying the evidence it rests on', async () => {
    const reg = await readEvidenceRegistry(deps({ [EV]: exampleFile(NOW) }));
    const r = judgeZone(zoneOf(exampleZoneRow(NOW)), reg, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rec.evidence).toMatchObject({ strategyId: 'EXAMPLE_sr_retest_v5', version: '5.2.0-example', sampleSize: 240, provenance: 'example/evidence/ev-example-0001.json' });
  });
  it('counts denials by reason and keeps raw and recommended apart', () => {
    const reg = { status: 'ok' as const, records: new Map([[EXAMPLE_EVIDENCE_ID, exampleRecord(NOW)]]), error: null, duplicates: new Set<string>() };
    const raw = [zoneOf(exampleZoneRow(NOW)), zoneOf(legacy('a')), zoneOf(legacy('b', { pass: true })), zoneOf(exampleZoneRow(NOW, { id: 'c', config_hash: undefined }))];
    const s = splitZones(raw, reg, NOW);
    expect(s.recommended.map((r) => r.zone.id)).toEqual([EXAMPLE_EVIDENCE_ID]);
    expect(s.denied).toEqual({ 'no-evidence-ref': 2, 'zone-ref-incomplete': 1 });
  });
});

describe('readZones end to end', () => {
  it('no evidence file → every raw zone kept, zero recommended, evidence absent', async () => {
    const z = await readZones(deps({ [FEED]: jsonl(legacy('a'), legacy('b')) }));
    expect(z.raw).toHaveLength(2); expect(z.recommended).toEqual([]); expect(z.denied).toEqual({ 'evidence-unavailable': 2 }); expect(z.evidence).toEqual({ status: 'absent', records: 0 });
  });
  it('evidence read error → zero recommended with evidence-read-error, raw untouched', async () => {
    const z = await readZones(deps({ [FEED]: jsonl(exampleZoneRow(NOW)), [EV]: new Error('EACCES') }));
    expect(z.recommended).toEqual([]); expect(z.denied).toEqual({ 'evidence-read-error': 1 }); expect(z.evidence.status).toBe('error'); expect(z.raw).toHaveLength(1);
  });
  it('with the example registry only the referencing row is recommended; it also stays in raw, and raw rows never enter recommended', async () => {
    const z = await readZones(deps({ [FEED]: jsonl(exampleZoneRow(NOW), legacy('a'), legacy('f', { pass: true, grade: 'A' })), [EV]: exampleFile(NOW) }));
    expect(z.recommended.map((r) => r.zone.id)).toEqual([EXAMPLE_EVIDENCE_ID]);
    expect(z.raw.map((r) => r.id).sort()).toEqual(['a', EXAMPLE_EVIDENCE_ID, 'f'].sort());
    expect(z.denied).toEqual({ 'no-evidence-ref': 2 }); expect(z.evidence).toEqual({ status: 'ok', records: 1 });
    for (const r of z.recommended) expect(r.evidence.strategyId).toBe(r.zone.strategyId);
  });
  it('buildZones without a registry defaults to absent (fail-closed for every caller)', () => {
    const z = buildZones([exampleZoneRow(NOW)], 'state', NOW);
    expect(z.recommended).toEqual([]); expect(z.denied).toEqual({ 'evidence-unavailable': 1 });
  });
});
