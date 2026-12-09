import { describe, expect, it } from 'vitest';
import type { ServerResponse } from 'node:http';
import { BOOKS_DOC } from '../../shared/sr-paper-books.fixture';
import { WATCH_DOC } from '../../shared/sr-watch.fixture';
import { createSrPaperService, createdFromHead, parseJsonl, serveSrPaper } from './srPaper';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const P = (id: string, symbol: string, ts: string) => JSON.stringify({ id, symbol, side: 'long', entry: 1, sl: 0.9, tp: 1.2, rr: 2, ts_kst: ts, ts_ms: 1, features: { secret_looking: 'x' } });
const files: Record<string, string> = {
  '/loop/journal/proposals.jsonl': [P('a', 'AAAUSDT', '2026-12-03 09:18 KST'), '{ broken', P('b', 'BBBUSDT', '2026-12-04 09:00 KST')].join('\n'),
  '/loop/journal/results.jsonl': JSON.stringify({ id: 'a', status: 'sl', net_R: -1.01, exit_ts: 5, resolved_kst: '2026-12-04 09:14 KST' }),
  '/loop/research_status.json': JSON.stringify({ verdict: '통과 없음', test_opens: 10, variants: [] }),
  '/loop/snapshots/sr_ranges_vpvr_mtf_20261204h.json': '{"schema_version":"x","created_at_kst":"2026-12-04T20:44:08+09:00","ranges":[]}',
  '/ops/sr_ranges_vpvr_mtf_20261202h.json': '{"created_at_kst":"2026-12-02T22:07:02+09:00"}',
};
const deps = (now = () => NOW) => ({
  loopDir: '/loop', opsDir: '/ops', now,
  readdir: async (p: string) => { const n = Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => f.slice(p.length + 1)).filter((f) => !f.includes('/')); if (!n.length && p !== '/loop/snapshots') throw Object.assign(new Error('x'), { code: 'ENOENT' }); return n; },
  stat: async (p: string) => { if (!(p in files)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return { size: files[p]!.length, mtimeMs: NOW - 3_600_000 }; },
  readFile: async (p: string) => files[p]!,
  readHead: async (p: string) => files[p]!.slice(0, 8192),
});

describe('parseJsonl / createdFromHead', () => {
  it('skips broken lines', () => { expect(parseJsonl<{ a: number }>('{"a":1}\n{bad\n\n{"a":2}')).toEqual([{ a: 1 }, { a: 2 }]); });
  it('reads the snapshot\'s own creation time as UTC', () => {
    expect(createdFromHead('{"created_at_kst":"2026-12-04T20:44:08.485410+09:00"}')).toBe('2026-12-04T11:44:08.485Z');
    expect(createdFromHead('{"x":1}')).toBeNull();
  });
});

describe('createSrPaperService', () => {
  it('builds both books, both snapshots and the research status from read-only files', async () => {
    const v = await createSrPaperService(deps()).get();
    expect(v.books.map((b) => b.book)).toEqual(['v1', 'v3a', 'v4', 'crime']);
    expect(v.books[0]).toMatchObject({ journal: true, proposals: 2, filled: 1, pending: 1, sumR: -1.01 });
    expect(v.books[1]).toMatchObject({ journal: false, proposals: 0, filled: 0 });
    expect(v.snapshots.ops).toMatchObject({ name: 'sr_ranges_vpvr_mtf_20261202h.json', createdAt: '2026-12-02T13:07:02.000Z', fromFile: true });
    expect(v.snapshots.loop).toMatchObject({ createdAt: '2026-12-04T11:44:08.000Z' });
    expect(v.research).toMatchObject({ verdict: '통과 없음', testOpens: 10 });
    expect(v.notes).toEqual([]);
  });
  it('a missing v3a journal is not an error note; a missing ops folder is not either (just no snapshot)', async () => {
    const d = { ...deps(), readdir: async (p: string) => { if (p === '/ops') throw Object.assign(new Error('x'), { code: 'ENOENT' }); return ['sr_ranges_vpvr_mtf_20261204h.json']; } };
    const v = await createSrPaperService(d).get();
    expect(v.snapshots.ops).toBeNull();
    expect(v.notes).toEqual([]);
  });
  it('a read that fails for another reason is said in Korean, with no path or error text', async () => {
    const d = { ...deps(), readFile: async (p: string) => { if (p.endsWith('/results.jsonl')) throw Object.assign(new Error('EACCES /home/x/secret'), { code: 'EACCES' }); return files[p]!; } };
    const v = await createSrPaperService(d).get();
    expect(v.notes).toEqual(['v1 결과 기록을 읽지 못했어요']);
    expect(JSON.stringify(v)).not.toMatch(/home|EACCES|\/loop|\/ops/);
  });
  it('caches for 20 s', async () => {
    let t = NOW; let reads = 0;
    const d = { ...deps(() => t), readFile: async (p: string) => { reads += 1; return files[p]!; } };
    const svc = createSrPaperService(d);
    await svc.get(); const n = reads; t += 10_000; await svc.get(); expect(reads).toBe(n);
    t += 15_000; await svc.get(); expect(reads).toBeGreaterThan(n);
  });
});

describe('serveSrPaper', () => {
  const fakeRes = () => { const r = { status: 0, body: '', headers: {} as Record<string, string | number>, setHeader(k: string, v: string) { r.headers[k] = v; }, writeHead(s: number, h: Record<string, string | number>) { r.status = s; Object.assign(r.headers, h); }, end(b: string) { r.body = b; } }; return r; };
  it('GET answers JSON that keeps the book name (not stripped as a secret) and no feature internals', async () => {
    const res = fakeRes();
    await serveSrPaper(createSrPaperService(deps()), 'GET', res as unknown as ServerResponse);
    expect(res.status).toBe(200);
    const j = JSON.parse(res.body) as { books: { book: string }[] };
    expect(j.books.map((b) => b.book)).toEqual(['v1', 'v3a', 'v4', 'crime']);
    expect(res.body).not.toContain('secret_looking');
    expect(res.headers['cache-control']).toBe('no-store');
  });
  it('anything but GET/HEAD is refused', async () => {
    const res = fakeRes();
    await serveSrPaper(createSrPaperService(deps()), 'POST', res as unknown as ServerResponse);
    expect(res.status).toBe(405);
  });
});

describe('createSrPaperService: v4, crime, loop books, runs and loop status', () => {
  const legRow = (n: number, entry: number) => JSON.stringify({ id: `g-${n}`, book: 'crime', symbol: 'FIGHTUSDT', side: 'short', entry, sl: 0.0289, tp: 0.0209, rr: 0.7 * n, ts_kst: '2026-12-04 09:27 KST', ts_ms: 9 - n, zone_score: 61.2, group: 'g', leg: n, n_legs: 2, fill_expiry_kst: '12/05 09:27 KST', features: { tracker_file: '/home/max/.local/state/x.json' }, radar: { tracker_file: '/home/max/y' }, time_est: { entry: { med_h: 2 }, tp: { med_h: 25 }, sl: { med_h: 35 } } });
  const more: Record<string, string> = {
    ...files,
    '/loop/journal/proposals_v4.jsonl': P('v4a', 'FETUSDT', '2026-12-04 08:00 KST'),
    '/loop/journal/proposals_crime.jsonl': [legRow(1, 0.0241), legRow(2, 0.0252)].join('\n'),
    '/loop/journal/runs_v4.jsonl': [JSON.stringify({ note: 'old', ts_kst: 'x' }), JSON.stringify({ note: 'SR sr_ranges_vpvr_mtf_20261204h.json (1h 전 생성) · 후보 0개 · BTC 일봉 47,394 < 200일 이평 70,580 → 롱 금지 (숏만)', ts_kst: '2026-12-04 09:27 KST' })].join('\n'),
    '/loop/journal/runs_v3a.jsonl': JSON.stringify({ note: 'BTC 일봉 종가 47,394 < 200일 이평 70,580 → 관망', ts_kst: '2026-12-04 09:25 KST' }),
    '/loop/journal/proposals_v5.jsonl': P('v5a', 'CCCUSDT', '2026-12-04 08:00 KST'),
    '/loop/loop/books.json': JSON.stringify({ books: { v5: { kind: 'sr', stage: 'forward_trial', base: 'v1', change: { path: 'trend.btc_sma200', from: null, value: 'block_longs_below' }, rules: 'rules_v5.yaml' }, v6: { kind: 'sr', stage: 'retired' } } }),
    '/loop/loop_status.json': JSON.stringify({ schema: 'sr_loop_status_v1', generated_ms: NOW - 3_600_000, books: [{ book: 'v1', stage: 'control' }], top_cause: { book: 'v1', cause: 'counter_trend', cause_ko: '추세·국면 역행', n: 3, sum_R: -3 }, candidate: { week: '2026-W50', base_book: 'v1', cause: 'counter_trend', change: { path: 'trend.btc_sma200', from: null, value: 'x' }, verdict: 'fail', reason: '학습 게이트 탈락', prereg: 'loop/prereg/zz.json' }, next_step: '다음 주' }),
  };
  const d2 = (f: Record<string, string>) => ({ ...deps(), readdir: deps().readdir,
    stat: async (p: string) => { if (!(p in f)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return { size: f[p]!.length, mtimeMs: NOW - 3_600_000 }; },
    readFile: async (p: string) => { if (!(p in f)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return f[p]!; } });
  it('shows v1, v3a, v4, crime and the loop-created book, with stages and the run reasons', async () => {
    const v = await createSrPaperService(d2(more)).get();
    expect(v.books.map((b) => b.book)).toEqual(['v1', 'v3a', 'v4', 'crime', 'v5']);
    expect(v.books.map((b) => b.stage)).toEqual(['control', 'parallel', 'parallel', 'parallel', 'forward_trial']);
    expect(v.books[2]).toMatchObject({ proposals: 1, runNote: '후보 0개 · BTC 일봉 47,394 < 200일 이평 70,580 → 롱 금지 (숏만)', runKst: '2026-12-04 09:27 KST' });
    expect(v.books[1]!.runNote).toBe('BTC 일봉 종가 47,394 < 200일 이평 70,580 → 관망');
    expect(v.books[3]).toMatchObject({ proposals: 2, groups: 1 });
    expect(v.books[3]!.shown[0]).toMatchObject({ score: 61.2, group: 'g', eta: { entryMedH: 2, tpMedH: 25, slMedH: 35 } });
    expect(v.books[4]).toMatchObject({ proposals: 1 });
    expect(v.books[4]!.label).toContain('전진 시험'); expect(v.books[4]!.rule).toContain('trend.btc_sma200');
    expect(v.loop).toMatchObject({ topCause: { cause: '추세·국면 역행' }, candidate: { verdict: 'fail' }, nextStep: '다음 주' });
    expect(v.notes).toEqual([]);
  });
  it('does not leak file names, tracker paths or prereg files to the screen', async () => {
    const v = await createSrPaperService(d2(more)).get();
    expect(JSON.stringify({ books: v.books, loop: v.loop, notes: v.notes })).not.toMatch(/tracker_file|\/home|sr_ranges|prereg|\.jsonl|rules_v5/);
  });
  it('missing, empty or broken loop files are not errors: no loop, no extra books, no crash', async () => {
    const bad = { ...files, '/loop/loop_status.json': '{ not json', '/loop/loop/books.json': '[]' };
    const v = await createSrPaperService(d2(bad)).get();
    expect(v.loop).toBeNull(); expect(v.books.map((b) => b.book)).toEqual(['v1', 'v3a', 'v4', 'crime']);
    expect(v.books[2]).toMatchObject({ journal: false, proposals: 0, runNote: null, stage: 'parallel' });
    expect(v.notes).toEqual([]);
    const none = await createSrPaperService(d2({})).get();
    expect(none.books).toHaveLength(4); expect(none.loop).toBeNull(); expect(none.research).toBeNull();
  });
  it('the response over HTTP still carries the loop block (no key is stripped as a secret) and keeps GET only', async () => {
    const res = { status: 0, body: '', headers: {} as Record<string, string | number>, setHeader() { /* */ }, writeHead(s: number, h: Record<string, string | number>) { res.status = s; Object.assign(res.headers, h); }, end(b: string) { res.body = b; } };
    await serveSrPaper(createSrPaperService(d2(more)), 'GET', res as unknown as ServerResponse);
    const j = JSON.parse(res.body) as { loop: { topCause: unknown; candidate: { change: string } }; books: { shown: { score: number }[] }[] };
    expect(j.loop.candidate.change).toBe('trend.btc_sma200: 없음 → x'); expect(j.books[3]!.shown[0]!.score).toBe(61.2);
  });
});

describe('createSrPaperService · watch', () => {
  const withWatch = (text: string | null) => ({ ...deps(), readFile: async (p: string) => (p === '/loop/watch_status.json' ? text! : files[p]!), stat: async (p: string) => { if (p === '/loop/watch_status.json') { if (text === null) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return { size: text.length, mtimeMs: NOW }; } if (!(p in files)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return { size: files[p]!.length, mtimeMs: NOW - 3_600_000 }; } });
  it('reads the watch file into the view (read only)', async () => {
    const v = await createSrPaperService(withWatch(JSON.stringify(WATCH_DOC()))).get();
    expect(v.watch?.rows.map((r) => r.base)).toEqual(['SOMI', 'POWER', 'DOGE', 'ARIA']);
    expect(v.notes).toEqual([]);
  });
  it('a missing watch file is null with no note; the rest of the card still builds', async () => {
    const v = await createSrPaperService(withWatch(null)).get();
    expect(v.watch).toBeNull(); expect(v.notes).toEqual([]); expect(v.books.length).toBeGreaterThan(0);
  });
  it('a broken or unknown-shape watch file is null and says so in Korean, with no error text', async () => {
    const broken = await createSrPaperService(withWatch('{ not json')).get();
    expect(broken.watch).toBeNull(); expect(broken.notes).toEqual(['감시 기록을 읽지 못했어요']);
    const odd = await createSrPaperService(withWatch('{"schema":"x"}')).get();
    expect(odd.watch).toBeNull(); expect(odd.notes).toEqual(['감시 기록의 모양을 알아보지 못했어요']);
  });
});

describe('createSrPaperService · paper books', () => {
  const withBooks = (text: string | null) => ({ ...deps(), readFile: async (p: string) => (p === '/loop/paper_books_status.json' ? text! : files[p]!), stat: async (p: string) => { if (p === '/loop/paper_books_status.json') { if (text === null) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return { size: text.length, mtimeMs: NOW }; } if (!(p in files)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return { size: files[p]!.length, mtimeMs: NOW - 3_600_000 }; } });
  it('reads the all-books file into the view', async () => {
    const v = await createSrPaperService(withBooks(JSON.stringify(BOOKS_DOC()))).get();
    expect(v.paperBooks?.books.map((b) => b.name).slice(0, 4)).toEqual(['기준', '병렬', '하락장', '크라임']);
    expect(v.notes).toEqual([]);
  });
  it('missing → null, no note; broken or unknown shape → null + one Korean line', async () => {
    expect((await createSrPaperService(withBooks(null)).get()).paperBooks).toBeNull();
    const broken = await createSrPaperService(withBooks('{ no')).get();
    expect(broken.paperBooks).toBeNull(); expect(broken.notes).toEqual(['전 북 기록을 읽지 못했어요']);
    const odd = await createSrPaperService(withBooks('{"schema":"x"}')).get();
    expect(odd.notes).toEqual(['전 북 기록의 모양을 알아보지 못했어요']);
  });
});
