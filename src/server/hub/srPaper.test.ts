import { describe, expect, it } from 'vitest';
import type { ServerResponse } from 'node:http';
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
    expect(v.books.map((b) => b.book)).toEqual(['v1', 'v3a']);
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
    expect(j.books.map((b) => b.book)).toEqual(['v1', 'v3a']);
    expect(res.body).not.toContain('secret_looking');
    expect(res.headers['cache-control']).toBe('no-store');
  });
  it('anything but GET/HEAD is refused', async () => {
    const res = fakeRes();
    await serveSrPaper(createSrPaperService(deps()), 'POST', res as unknown as ServerResponse);
    expect(res.status).toBe(405);
  });
});
