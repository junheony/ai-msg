import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cookieValueFor } from '../auth';
import { createRequestHandler } from '../http';
import { SessionIndex } from '../sessions/SessionIndex';
import { UsageService } from './UsageService';
import { USAGE_REFRESH_GAP, createUsageRefresh } from './usageRefresh';
import { rootsOf, testRegistry } from '../../shared/accounts.testkit';

function parts(o: { slow?: boolean; fail?: boolean } = {}) {
  let clock = Date.parse('2026-12-02T12:00:00Z');
  const calls: string[] = [];
  const hit = (what: string) => async () => { calls.push(what); if (o.fail && what === 'gemini') throw new Error('agy gone'); };
  const claude = { refresh: vi.fn(async (minAgeMs: number) => { calls.push(`claude:${minAgeMs}`); if (o.slow) await new Promise(() => {}); }) };
  const grok = [1, 2].map((n) => ({ refresh: vi.fn(async (gap: number) => { calls.push(`grok${n}:${gap}`); }) }));
  const logs: string[] = [];
  const refresh = createUsageRefresh({
    codex: { pollOnce: hit('codex') }, usage: { pollOnce: hit('usage') }, claude, gemini: { pollOnce: hit('gemini') }, grok: () => grok,
    now: () => clock, waitMs: 50, log: (l) => logs.push(l),
  });
  return { refresh, calls, claude, grok, logs, at: (ms: number) => { clock += ms; } };
}

describe('createUsageRefresh (`/api/usage?refresh=1`)', () => {
  it('reads Claude, Gemini and every Grok seat, not only Codex, then re-ages the snapshot', async () => {
    const p = parts();
    await p.refresh();
    expect(p.calls.slice(0, -1).sort()).toEqual(['claude:60000', 'codex', 'gemini', 'grok1:180000', 'grok2:180000']);
    expect(p.calls.at(-1)).toBe('usage');
  });

  it('Gemini is read at most once a minute (Claude and Grok keep their own gap)', async () => {
    const p = parts();
    await p.refresh();
    p.at(USAGE_REFRESH_GAP.geminiMs - 1);
    await p.refresh();
    expect(p.calls.filter((c) => c === 'gemini')).toHaveLength(1);
    expect(p.claude.refresh).toHaveBeenCalledTimes(2);
    p.at(1);
    await p.refresh();
    expect(p.calls.filter((c) => c === 'gemini')).toHaveLength(2);
  });

  it('a slow read does not hold the request past waitMs; a failing one is logged and the rest still run', async () => {
    const slow = parts({ slow: true });
    const t = Date.now();
    await slow.refresh();
    expect(Date.now() - t).toBeLessThan(2_000);
    expect(slow.calls.at(-1)).toBe('usage');
    const bad = parts({ fail: true });
    await bad.refresh();
    expect(bad.logs).toEqual([expect.stringContaining('gemini')]);
    expect(bad.calls).toContain('grok2:180000');
  });
});

describe('GET /api/usage?refresh=1', () => {
  let server: http.Server | null = null;
  let dir = '';
  afterEach(async () => { server?.close(); server = null; if (dir) await fs.rm(dir, { recursive: true, force: true }); });

  it('reaches the Claude, Gemini and Grok pollers; without refresh=1 none of them', async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-usage-refresh-'));
    const TOKEN = 'e'.repeat(64);
    const cookie = `deck_session=${cookieValueFor(TOKEN)}`;
    const usage = new UsageService({ mode: 'cli', accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => { throw new Error('no'); } });
    const index = new SessionIndex({ roots: rootsOf({ a: path.join(dir, 'a') }), pinnedFile: path.join(dir, 'p.json') });
    const p = parts();
    server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: dir, usage, index, refreshUsage: p.refresh }));
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    expect((await fetch(`${base}/api/usage`, { headers: { cookie } })).status).toBe(200);
    expect(p.calls).toEqual([]);
    const res = await fetch(`${base}/api/usage?refresh=1`, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(p.claude.refresh).toHaveBeenCalledTimes(1);
    expect(p.calls).toContain('gemini');
    expect(p.grok.map((g) => g.refresh.mock.calls.length)).toEqual([1, 1]);
  });
});
