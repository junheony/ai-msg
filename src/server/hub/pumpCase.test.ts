import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cookieValueFor } from '../auth';
import { createRequestHandler } from '../http';
import { CHART_RE, caseOf, createPumpCase, reportSections } from './pumpCase';

let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pump-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const mkCase = (id: string, symbol: string, kind: string, extra: Record<string, unknown> = {}) => ({
  id, symbol, kind, required: ['JCTUSDT', 'AGTUSDT', 'ELSAUSDT', 'ARIAUSDT'].includes(symbol), note: '',
  peak: { price: 2, time_kst: '2026-11-09T05:05:00+09:00', gain_from_low: 7.5, low_price: 0.25, hours_low_to_peak: 15.8, ignition_time_kst: '2026-11-08T17:15:00+09:00' },
  phases: [{ name: 'accumulation', label: '축적', start_kst: '2026-11-08T05:15:00+09:00', end_kst: '2026-11-08T17:15:00+09:00', price_start: 1, price_end: 2, oi_chg_pct: 0.4, oi_vs_price: 'mixed', fut_taker_net_usd: -785490.6, lead: 'unknown' }],
  targets: { prior_swing_high: 1.5, reached_vs_prior_high: 0.4, cost_to_sweep_usd: 1157999.4, cost_to_sweep_note: '추정', actual_taker_buy_usd: 3056331 },
  lessons: ['교훈 하나'], charts: [`charts/${symbol}_20261111_flow.png`, `charts/${symbol}_20261111_price_oi_fund.png`], missing: { spot_taker: '현물 없음' }, ...extra,
});
const SYMS: [string, string][] = [['JCTUSDT', 'success'], ['AGTUSDT', 'success'], ['ELSAUSDT', 'success'], ['ARIAUSDT', 'success'], ['SMALLUSDT', 'success'], ['DOSUSDT', 'failed_pump']];
function seed(opts: { status?: string; nDone?: number; findings?: boolean; charts?: boolean } = {}) {
  fs.mkdirSync(path.join(dir, 'charts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'cases.json'), JSON.stringify({ updated_at_kst: '2026-11-11T22:29:18+09:00', status: opts.status ?? 'done', n_total: SYMS.length, n_done: opts.nDone ?? SYMS.length, cases: SYMS.map(([s, k]) => mkCase(`${s}_c`, s, k)) }));
  if (opts.findings !== false) fs.writeFileSync(path.join(dir, 'findings.json'), JSON.stringify({ status: 'done', selection: { criteria: '기준', universe_n: 314, window: '2026-09-12 ~ 2026-11-11', n_success: 5, n_control: 1 }, findings: [{ id: 1, title: '소견', summary: '요약', n: 15, hit_rate_pumps: 0.47, hit_rate_controls: 0.2, lead_time: '4.7h' }], rules: [{ id: 'r1', name: '룰 W', definition: '정의', limits: '한계', sample_hit_rate: { pumps: 0.13, population_precision_50pct_72h: 0.05, base_rate: 0.02 } }] }));
  fs.writeFileSync(path.join(dir, 'REPORT.md'), '# 제목\n\n## 0. 오너 요약\n본문\napi_key = abc123\n## 1. 선정\n둘째\n');
  if (opts.charts !== false) for (const [s] of SYMS) for (const k of ['flow', 'price_oi_fund']) fs.writeFileSync(path.join(dir, 'charts', `${s}_20261111_${k}.png`), PNG);
}
const snapshotDir = (d: string): string => fs.readdirSync(d, { recursive: true, withFileTypes: false }).sort().map((f) => { const p = path.join(d, String(f)); const s = fs.statSync(p); return `${f}:${s.size}:${s.mtimeMs}`; }).join('|');

describe('pump case service (read-only)', () => {
  it('reads cases, findings, rules and the report in place', async () => {
    seed();
    const v = await createPumpCase({ root: dir }).view();
    expect(v.state).toBe('ready'); expect(v.note).toBeNull();
    expect(v.cases).toHaveLength(6); expect(v.nTotal).toBe(6); expect(v.nDone).toBe(6);
    expect(v.findings).toHaveLength(1); expect(v.rules).toHaveLength(1);
    expect(v.rules[0]).toMatchObject({ name: '룰 W', hitRatePumps: 0.13, populationPrecision: 0.05, baseRate: 0.02 });
    expect(v.selection).toMatchObject({ universeN: 314, nSuccess: 5, nControl: 1 });
    expect(v.report.map((s) => s.title)).toEqual(['0. 오너 요약', '1. 선정']);
  });
  it('keeps the required four and a small cap on equal terms, success apart from failed', async () => {
    seed();
    const v = await createPumpCase({ root: dir }).view();
    expect(v.cases.filter((c) => c.required).map((c) => c.symbol)).toEqual(['JCTUSDT', 'AGTUSDT', 'ELSAUSDT', 'ARIAUSDT']);
    const small = v.cases.find((c) => c.symbol === 'SMALLUSDT')!;
    expect(small.kind).toBe('success'); expect(small.charts).toHaveLength(2); expect(small.phases).toHaveLength(1);
    expect(v.cases.find((c) => c.symbol === 'DOSUSDT')!.kind).toBe('failed_pump');
  });
  it('shows 분석 진행 중 (pending) when the study is not finished or findings are missing, never throws', async () => {
    seed({ status: 'running', nDone: 3 });
    const p = await createPumpCase({ root: dir }).view();
    expect(p.state).toBe('pending'); expect(p.note).toContain('분석 진행 중'); expect(p.note).toContain('3/6');
    fs.rmSync(path.join(dir, 'findings.json'), { force: true });
    seed({ findings: false }); fs.rmSync(path.join(dir, 'findings.json'), { force: true });
    expect((await createPumpCase({ root: dir }).view()).state).toBe('pending');
  });
  it('is an empty "missing" state when nothing exists, or the JSON is broken', async () => {
    const none = await createPumpCase({ root: path.join(dir, 'nope') }).view();
    expect(none.state).toBe('missing'); expect(none.cases).toEqual([]); expect(none.note).toContain('분석 진행 중');
    fs.writeFileSync(path.join(dir, 'cases.json'), '{ broken');
    expect((await createPumpCase({ root: dir }).view()).state).toBe('missing');
  });
  it('lists only chart names that exist on disk and match the strict pattern', async () => {
    seed({ charts: false });
    const c = caseOf(mkCase('x', 'ARIAUSDT', 'success', { charts: ['charts/ARIAUSDT_20261111_flow.png', '../../etc/passwd', 'charts/evil.png', 'charts/ARIAUSDT_20261111_flow.png/../../x.png'] }), () => true)!;
    expect(c.charts).toEqual(['ARIAUSDT_20261111_flow.png']);
    expect((await createPumpCase({ root: dir }).view()).cases.every((x) => x.charts.length === 0)).toBe(true);
    expect(CHART_RE.test('ARIAUSDT_20261111_flow.png')).toBe(true); expect(CHART_RE.test('a/b_20261111_flow.png')).toBe(false); expect(CHART_RE.test('ARIAUSDT_20261111_flow.png.exe')).toBe(false);
  });
  it('serves a chart by exact name only; traversal, bad names and symlinks out of charts/ are refused', async () => {
    seed();
    const svc = createPumpCase({ root: dir });
    expect((await svc.chart('ARIAUSDT_20261111_flow.png'))?.equals(PNG)).toBe(true);
    for (const bad of ['../cases.json', '..%2Fcases.json', 'cases.json', 'ARIAUSDT_20261111_flow.png/../../cases.json', '', 'NOPEUSDT_20261111_flow.png']) expect(await svc.chart(bad)).toBeNull();
    const secret = path.join(os.tmpdir(), `pump-secret-${process.pid}.png`);
    fs.writeFileSync(secret, 'secret');
    fs.symlinkSync(secret, path.join(dir, 'charts', 'LINKUSDT_20261111_flow.png'));
    try { expect(await svc.chart('LINKUSDT_20261111_flow.png')).toBeNull(); } finally { fs.rmSync(secret, { force: true }); }
  });
  it('writes, moves and deletes nothing in the study folder', async () => {
    seed();
    const before = snapshotDir(dir);
    const svc = createPumpCase({ root: dir });
    await svc.view(); await svc.chart('ARIAUSDT_20261111_flow.png'); await svc.chart('../x');
    expect(snapshotDir(dir)).toBe(before);
  });
  it('splits the report at ## headings and drops secret-looking lines', () => {
    const s = reportSections('# T\n## A\nx\ntoken: abc\ny\n## B\nz');
    expect(s).toEqual([{ title: 'A', body: 'x\ny' }, { title: 'B', body: 'z' }]);
  });
});

describe('GET /api/hub/pump (authenticated hub route)', () => {
  const TOKEN = 'f'.repeat(64);
  const cookie = { cookie: `deck_session=${cookieValueFor(TOKEN)}` };
  async function withServer(run: (base: string) => Promise<void>, pump: boolean = true) {
    seed();
    const server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: dir, hub: { status: { status: async () => ({}) } as never, ...(pump ? { pump: createPumpCase({ root: dir }) } : {}) } } as never));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try { await run(`http://127.0.0.1:${(server.address() as { port: number }).port}`); } finally { server.close(); }
  }
  it('needs the session, answers JSON for the view and image/png for a chart', async () => {
    await withServer(async (base) => {
      expect((await fetch(`${base}/api/hub/pump`)).status).toBe(401);
      expect((await fetch(`${base}/api/hub/pump/chart/ARIAUSDT_20261111_flow.png`)).status).toBe(401);
      const r = await fetch(`${base}/api/hub/pump`, { headers: cookie });
      expect(r.status).toBe(200);
      const text = await r.text();
      expect(JSON.parse(text).cases).toHaveLength(6);
      expect(text).not.toContain(TOKEN); expect(text).not.toContain(dir);
      const c = await fetch(`${base}/api/hub/pump/chart/ARIAUSDT_20261111_flow.png`, { headers: cookie });
      expect(c.status).toBe(200); expect(c.headers.get('content-type')).toBe('image/png');
      expect(Buffer.from(await c.arrayBuffer()).equals(PNG)).toBe(true);
    });
  });
  it('refuses other files, other methods; 404 when the service is absent', async () => {
    await withServer(async (base) => {
      for (const p of ['/api/hub/pump/chart/cases.json', '/api/hub/pump/chart/..%2Fcases.json', '/api/hub/pump/chart/%2e%2e%2fREPORT.md', '/api/hub/pump/chart/']) expect((await fetch(`${base}${p}`, { headers: cookie })).status).toBe(404);
      expect((await fetch(`${base}/api/hub/pump`, { method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: '{}' })).status).toBeGreaterThanOrEqual(400);
    });
    await withServer(async (base) => { expect((await fetch(`${base}/api/hub/pump`, { headers: cookie })).status).toBe(404); }, false);
  });
});
