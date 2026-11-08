/** `GET /api/hub/binance/coach` sits behind the same login as every /api/* answer: 401 without the cookie, 404 when the dep is absent. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cookieValueFor } from './auth';
import { createRequestHandler } from './http';
import { SessionIndex } from './sessions/SessionIndex';
import { UsageService } from './usage/UsageService';
import { rootsOf, testRegistry } from '../shared/accounts.testkit';
import { coachView } from '../test/coachFixture';
import type { BinanceCoachView } from '../shared/binance-coach-types';

const TOKEN = 'f'.repeat(64);
let base = '', baseNoDep = '';
const servers: http.Server[] = [];
let view: BinanceCoachView;
let gets = 0;

beforeAll(async () => {
  const uiDir = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-coach-'));
  const index = new SessionIndex({ roots: rootsOf({ a: path.join(uiDir, 'a') }), pinnedFile: path.join(uiDir, 'p.json') });
  await index.refresh();
  const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
  view = (await coachView()).view;
  const mk = async (withDep: boolean) => {
    const s = http.createServer(createRequestHandler({ token: TOKEN, uiDir, usage, index, version: 't', hub: { status: { status: async () => ({ host: 'h', generated_at: 'x', modes: [] }) }, ...(withDep ? { binanceCoach: { get: async () => { gets++; return view; } } } : {}) } }));
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    servers.push(s);
    return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
  };
  base = await mk(true);
  baseNoDep = await mk(false);
});
afterAll(() => { for (const s of servers) s.close(); });

describe('GET /api/hub/binance/coach', () => {
  it('needs the session cookie (401 without, nothing built), answers the cards with it', async () => {
    const anon = await fetch(`${base}/api/hub/binance/coach`);
    expect(anon.status).toBe(401);
    expect(gets).toBe(0);
    const res = await fetch(`${base}/api/hub/binance/coach`, { headers: { cookie: `deck_session=${cookieValueFor(TOKEN)}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as BinanceCoachView;
    expect(body.positions.map((p) => p.symbol).sort()).toEqual(['BTCUSDT', 'SOLUSDT', 'XRPUSDT']);
    expect(body.example).toBe(true);
    expect(gets).toBe(1);
  });
  it('a wrong cookie is 401; POST with a cookie is 405; the route is 404 when the service is not wired', async () => {
    expect((await fetch(`${base}/api/hub/binance/coach`, { headers: { cookie: `deck_session=${cookieValueFor('0'.repeat(64))}` } })).status).toBe(401);
    expect((await fetch(`${base}/api/hub/binance/coach`, { method: 'POST', headers: { cookie: `deck_session=${cookieValueFor(TOKEN)}`, origin: base }, body: '{}' })).status).toBe(405);
    expect((await fetch(`${baseNoDep}/api/hub/binance/coach`, { headers: { cookie: `deck_session=${cookieValueFor(TOKEN)}` } })).status).toBe(404);
  });
});
