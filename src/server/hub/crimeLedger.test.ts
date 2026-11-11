import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cookieValueFor } from '../auth';
import { createRequestHandler } from '../http';
import { CASE_ID_RE, CRIME_CHART_RE, DEFINITIONS, conclusionLines, createCrimeLedger, boardOf, normalizePhases, predStatus, predictionCard, ruleCards } from './crimeLedger';

let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crime-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const ph = (key: string, s: string, e: string, extra: Record<string, unknown> = {}) => ({ key, start_kst: `2026-10-13T${s}:00+09:00`, end_kst: `2026-10-13T${e}:00+09:00`, facts: [{ label: '값', text: '12', tag: '실측', method: 'm' }], ...extra });
/** The DOS case as the case study wrote it: a fifth row, the last hour before the peak, laid over the others. */
const DOS_PHASES = [ph('setup', '00:00', '03:35'), ph('markup', '03:35', '06:40', { sub: 'ignition_to_markup' }), ph('distribution', '06:40', '06:45'), ph('unwind', '06:45', '06:50'), ph('markup', '05:40', '06:45', { sub: 'pre_peak_1h' })];

describe('phase normalisation (DOS fixture)', () => {
  it('moves the overlapping pre-peak row to a side metric and leaves a sorted, non-overlapping timeline', () => {
    const { phases, side } = normalizePhases(DOS_PHASES);
    expect(phases.map((p) => p.key)).toEqual(['setup', 'markup', 'distribution', 'unwind']);
    expect(phases.map((p) => p.label)).toEqual(['준비', '끌어올리기', '분산', '마무리']);
    for (let i = 1; i < phases.length; i++) expect(Date.parse(phases[i]!.startKst)).toBeGreaterThanOrEqual(Date.parse(phases[i - 1]!.endKst));
    expect(side).toHaveLength(1); expect(side[0]!.label).toBe('고점 직전 1시간 요약');
  });
  it('sorts out-of-order rows and drops any other row that starts inside the previous one', () => {
    const { phases } = normalizePhases([ph('unwind', '06:45', '06:50'), ph('setup', '00:00', '03:00'), ph('markup', '02:00', '05:00'), ph('distribution', '05:00', '06:45')]);
    expect(phases.map((p) => p.key)).toEqual(['setup', 'distribution', 'unwind']);
  });
  it('ignores junk rows', () => { expect(normalizePhases([null, 5, { key: 'x' }, ph('setup', '09:00', '08:00')]).phases).toEqual([]); expect(normalizePhases('no').phases).toEqual([]); });
  it('never alters the source file', () => { const before = JSON.stringify(DOS_PHASES); normalizePhases(DOS_PHASES); expect(JSON.stringify(DOS_PHASES)).toBe(before); });
});

describe('labels', () => {
  it('defines both classes in plain Korean, the spike one covering the DOS wick, with no 성공/실패 class words and no code names', () => {
    expect(DEFINITIONS.sustained).toMatch(/^지속 펌핑 =/); expect(DEFINITIONS.spike).toMatch(/^단발 스파이크 =/);
    expect(DEFINITIONS.spike).toContain('DOS'); expect(DEFINITIONS.spike).toContain('+219%');
    for (const t of Object.values(DEFINITIONS)) { expect(t).not.toMatch(/성공|실패|failed_pump|bars_above|[a-z]+_[a-z]+|\*\*|\.json|\//); }
  });
  it('id and chart name patterns reject traversal', () => {
    expect(CASE_ID_RE.test('DOS_fail')).toBe(true); expect(CASE_ID_RE.test('../x_y')).toBe(false); expect(CASE_ID_RE.test('a/b_c')).toBe(false);
    expect(CRIME_CHART_RE.test('DOSUSDT_20261013_flow.png')).toBe(true); expect(CRIME_CHART_RE.test('../DOSUSDT_20261013_flow.png')).toBe(false); expect(CRIME_CHART_RE.test('DOSUSDT_20261013_x.png')).toBe(false);
  });
});

const wf = (badge: string, hits = 12, n = 97) => ({ rules: Object.fromEntries(['W', 'I', 'X'].map((k) => [k, { badge, badge_reason: '이유', '뒤 구간(OOS)': { '24h': { n_scored: n, hits, precision: hits / n, base_rate_all_hours: 0.013, base_rate_cond: 0.2 }, ev_24h: { net_mean: -0.0213 } } }])) });
describe('rule cards and conclusion', () => {
  it('turns the walk-forward badge and numbers into three cards; no result = 검증전', () => {
    const c = ruleCards(wf('실패') as never);
    expect(c.map((x) => x.badge)).toEqual(['실패', '실패', '실패']); expect(c[1]!.hits).toBe(12); expect(c[1]!.hitPct).toBeCloseTo(12 / 97);
    expect(ruleCards(null).map((x) => x.badge)).toEqual(['검증전', '검증전', '검증전']);
    expect(ruleCards(wf('이상한값') as never)[0]!.badge).toBe('검증전');
  });
  it('writes three lines with no variable names and counts equal to the ledger counts', () => {
    const counts = { total: 9, inPeriod: 7, sustained: 2, spike: 3, dump: 2, byStrategy: [] };
    const lines = conclusionLines(counts, ruleCards(wf('실패') as never), '10-29 ~ 11-11 (KST)');
    expect(lines).toHaveLength(3); expect(lines[0]).toContain('7건'); expect(lines[0]).toContain('지속 펌핑 2건');
    for (const l of lines) expect(l).not.toMatch(/[a-z]+_[a-z]+|\*\*|\.json|\.py|\/home|OOS|ev_|precision/);
  });
});

describe('prediction card', () => {
  it('says plainly that it is empty', () => { const p = predictionCard([], []); expect(p).toMatchObject({ state: 'empty', total: 0, open: 0, latestKst: null }); expect(p.hit24.pct).toBeNull(); expect(p.note).toContain('아직'); });
  it('counts open ones, scored hit rates per window and the latest freeze', () => {
    const preds = [{ id: 'a', frozen_kst: '2026-11-11T01:00:00+09:00', rule: 'I' }, { id: 'b', frozen_kst: '2026-11-11T03:00:00+09:00', rule: 'X' }, { id: 'c', frozen_kst: '2026-11-11T02:00:00+09:00', rule: 'I' }];
    const scores = [{ id: 'a', window: 24, hit: true }, { id: 'b', window: 24, hit: false }, { id: 'a', window: 72, hit: true }, { id: 'zzz', window: 24, hit: true }];
    const p = predictionCard(preds, scores);
    expect(p).toMatchObject({ state: 'running', total: 3, open: 2, latestKst: '2026-11-11T03:00:00+09:00' });
    expect(p.hit24).toEqual({ n: 2, hits: 1, pct: 0.5 }); expect(p.hit72).toEqual({ n: 1, hits: 1, pct: 1 });
  });
});

describe('예측 기록 보드', () => {
  const H = 3600_000, close = Date.parse('2026-11-11T15:00:00Z');
  it('status: 적중 / 진행 중 / 실패 / 만료', () => {
    expect(predStatus(close, [{ w: 24, hit: true }], close + 25 * H)).toBe('적중');
    expect(predStatus(close, [{ w: 24, hit: false }], close + 30 * H)).toBe('진행 중');
    expect(predStatus(close, [{ w: 24, hit: false }, { w: 72, hit: false }], close + 80 * H)).toBe('실패');
    expect(predStatus(close, [], close + 79 * H)).toBe('만료');
    expect(predStatus(close, [], close + 10 * H)).toBe('진행 중');
  });
  it('joins predictions with scores; 오늘 is the KST day; watch-only has no profit; no proposals = 아직 없음', () => {
    const p = (id: string, rule: string) => ({ id, rule, symbol: 'AGTUSDT', frozen_kst: '2026-11-12T00:00:02+09:00', entry_price: 0.04, signal_close_ms: close, features: { qv_x_median168: 7.5 } });
    const b = boardOf([p('I-1', 'I'), p('W-1', 'W'), p('Q-1', 'Q')], [{ id: 'I-1', window: 24, hit: true, ret_close: 0.1, net_ev: 0.0532 }], [], close + 8 * H, '2026-11-12T00:10:01+09:00', null);
    expect(b.todayKst).toBe('2026-11-12'); expect(b.entryState).toBe('none'); expect(b.rows.map((r) => r.id).sort()).toEqual(['I-1', 'W-1']);
    const i = b.rows.find((r) => r.id === 'I-1')!;
    expect(i).toMatchObject({ kind: 'ignite', coin: 'AGT', day: '2026-11-12', status: '적중', netPct: 0.0532, volX: 7.5 }); expect(i.nowPrice).toBeCloseTo(0.044);
    expect(b.rows.find((r) => r.id === 'W-1')).toMatchObject({ kind: 'oi', status: '진행 중', netPct: null, nowPrice: null });
  });
  it('reads proposals when present', () => {
    const b = boardOf([], [], [{ id: 'E-1', symbol: 'ARIAUSDT', created_kst: '2026-11-12T01:00:00+09:00', entry: 0.28 }], close, null, '2026-11-12T01:00:00+09:00');
    expect(b).toMatchObject({ entryState: 'ready', rows: [{ kind: 'entry', coin: 'ARIA', signalPrice: 0.28 }] });
  });
});

function seed() {
  for (const d of ['cases', 'charts', 'predictions']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  const row = { id: 'DOS_fail', symbol: 'DOSUSDT', display_kind: '단발 스파이크', kind: 'failed_pump', strategy_label_ko: '윅 스파이크', peak_gain_pct: 219, hours_to_peak: 15, retrace_pct: 90, sparkline: [1, 2, 3], in_collection_period: true, charts: ['charts/DOSUSDT_20261013_flow.png'] };
  fs.writeFileSync(path.join(dir, 'cases_ledger.json'), JSON.stringify({ period: { start_kst: '2026-10-29T18:00:00+09:00', end_kst: '2026-11-11T09:00:00+09:00' }, universe: {}, cases: [row, { ...row, id: '../evil', symbol: 'X' }] }));
  fs.writeFileSync(path.join(dir, 'cases', 'DOS_fail.json'), JSON.stringify({ ...row, phases: DOS_PHASES, note: '메모' }));
  fs.writeFileSync(path.join(dir, 'charts', 'DOSUSDT_20261013_flow.png'), PNG);
  fs.writeFileSync(path.join(dir, 'REPORT.md'), '## 1. 요약\n본문\napi_key = abc123\n');
  fs.writeFileSync(path.join(dir, 'walkforward.json'), JSON.stringify(wf('검증전')));
}

describe('crime ledger service guards', () => {
  it('serves the view, drops bad ids, filters secret lines, and shows no 성공 label', async () => {
    seed(); const s = createCrimeLedger({ root: dir }); const v = await s.view();
    expect(v.state).toBe('ready'); expect(v.cases.map((c) => c.id)).toEqual(['DOS_fail']); expect(v.cases[0]!.displayKind).toBe('단발 스파이크');
    expect(JSON.stringify(v.report)).not.toContain('abc123'); expect(v.counts.inPeriod).toBe(v.cases.length);
    expect(JSON.stringify({ c: v.conclusion, d: v.definitions, r: v.rules })).not.toMatch(/failed_pump|success/);
  });
  it('reports missing files honestly', async () => { expect((await createCrimeLedger({ root: dir }).view()).state).toBe('missing'); });
  it('detail normalises phases; bad id, traversal and symlink-out give null', async () => {
    seed(); const s = createCrimeLedger({ root: dir });
    const d = await s.detail('DOS_fail');
    expect(d!.phases.map((p) => p.key)).toEqual(['setup', 'markup', 'distribution', 'unwind']); expect(d!.side).toHaveLength(1);
    expect(await s.detail('../x_y')).toBeNull(); expect(await s.detail('NOPE_none')).toBeNull();
    const out = path.join(os.tmpdir(), `crime-out-${process.pid}.json`); fs.writeFileSync(out, '{}');
    fs.symlinkSync(out, path.join(dir, 'cases', 'LINK_out.json')); expect(await s.detail('LINK_out')).toBeNull(); fs.rmSync(out);
    expect((await s.chart('DOSUSDT_20261013_flow.png'))!.length).toBe(8); expect(await s.chart('../cases_ledger.json')).toBeNull();
  });
  it('is read-only: no file in the tree changes', async () => {
    seed(); const snap = () => fs.readdirSync(dir, { recursive: true }).sort().map((f) => { const st = fs.statSync(path.join(dir, String(f))); return `${f}:${st.size}:${st.mtimeMs}`; }).join('|');
    const before = snap(); const s = createCrimeLedger({ root: dir }); await s.view(); await s.detail('DOS_fail'); await s.chart('DOSUSDT_20261013_flow.png');
    expect(snap()).toBe(before);
  });
});

describe('GET /api/hub/crime-ledger (authenticated hub route)', () => {
  const TOKEN = 'f'.repeat(64);
  const cookie = { cookie: `deck_session=${cookieValueFor(TOKEN)}` };
  async function withServer(run: (base: string) => Promise<void>, crime: boolean = true) {
    seed();
    const server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: dir, hub: { status: { status: async () => ({}) } as never, ...(crime ? { crime: createCrimeLedger({ root: dir }) } : {}) } } as never));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try { await run(`http://127.0.0.1:${(server.address() as { port: number }).port}`); } finally { server.close(); }
  }
  it('needs the session; JSON for view and case, image/png for a chart; no token or path leaks', async () => {
    await withServer(async (base) => {
      for (const u of ['', '/case/DOS_fail', '/chart/DOSUSDT_20261013_flow.png']) expect((await fetch(`${base}/api/hub/crime-ledger${u}`)).status).toBe(401);
      const r = await fetch(`${base}/api/hub/crime-ledger`, { headers: cookie }); expect(r.status).toBe(200);
      const text = await r.text(); expect(text).not.toContain(TOKEN); expect(text).not.toContain(dir); expect(JSON.parse(text).cases).toHaveLength(1);
      const d = await fetch(`${base}/api/hub/crime-ledger/case/DOS_fail`, { headers: cookie }); expect(d.status).toBe(200);
      expect((await d.json() as { phases: unknown[] }).phases).toHaveLength(4);
      const c = await fetch(`${base}/api/hub/crime-ledger/chart/DOSUSDT_20261013_flow.png`, { headers: cookie });
      expect(c.status).toBe(200); expect(c.headers.get('content-type')).toBe('image/png');
    });
  });
  it('404 for bad ids, odd chart names, other methods, and when the service is absent', async () => {
    await withServer(async (base) => {
      for (const u of ['/case/..%2Fx_y', '/case/NOPE_none', '/chart/..%2Fcases_ledger.json', '/chart/x.png', '/case/%E0%A4%A']) expect((await fetch(`${base}/api/hub/crime-ledger${u}`, { headers: cookie })).status).toBe(404);
      expect((await fetch(`${base}/api/hub/crime-ledger`, { method: 'POST', headers: cookie })).status).not.toBe(200);
    });
    await withServer(async (base) => { expect((await fetch(`${base}/api/hub/crime-ledger`, { headers: cookie })).status).toBe(404); }, false);
  });
});
