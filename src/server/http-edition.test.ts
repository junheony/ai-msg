import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cookieValueFor } from './auth';
import { createRequestHandler } from './http';
import { guestCookieValueFor } from './guest';
import { SessionIndex } from './sessions/SessionIndex';
import { UsageService } from './usage/UsageService';
import { rootsOf, testRegistry } from '../shared/accounts.testkit';
import type { Edition } from '../shared/edition';

const TOKEN = 'e'.repeat(64);
const GTOKEN = 'a'.repeat(64);
const ALL = ['home', 'msg', 'nexus', 'trading', 'video', 'game', 'ops', 'updown', 'quant', 'blog'];
const owner = { cookie: `deck_session=${cookieValueFor(TOKEN)}` };
const guest = { cookie: `deck_session=${guestCookieValueFor(GTOKEN)}` };
let dir: string;
const servers: http.Server[] = [];

async function start(edition: Edition | undefined): Promise<string> {
  const roots = { a: path.join(dir, 'a'), b: path.join(dir, 'b'), c: path.join(dir, 'c') };
  const index = new SessionIndex({ roots: rootsOf(roots), pinnedFile: path.join(dir, 'p.json') });
  await index.refresh();
  const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
  const status = async () => ({ host: 'h', generated_at: 'x', modes: ALL.map((id) => ({ id })) }) as never;
  const s = http.createServer(createRequestHandler({
    token: TOKEN, uiDir: dir, usage, index, ...(edition ? { edition } : {}),
    guest: { token: () => GTOKEN, scope: () => ({ tabs: ['nexus', 'trading', 'video'], owners: ['o@x.y'] }) },
    hub: { status: { status }, sr: { snapshot: async () => ({}) } as never, binance: { snapshot: async () => ({}) } as never, proxyTargets: {} },
  }));
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
}

beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-edition-')); await fs.writeFile(path.join(dir, 'index.html'), '<html></html>'); });
afterAll(() => { servers.forEach((s) => s.close()); });

const get = (base: string, p: string, h: Record<string, string>) => fetch(`${base}${p}`, { headers: h });

describe('MSG_EDITION', () => {
  it('owner edition (also the default): /api/me says owner, nothing is hidden', async () => {
    for (const ed of [undefined, 'owner' as const]) {
      const base = await start(ed);
      expect((await (await get(base, '/api/me', owner)).json() as { edition: string }).edition).toBe('owner');
      const st = (await (await get(base, '/api/hub/status', owner)).json()) as { modes: Array<{ id: string }> };
      expect(st.modes.map((m) => m.id)).toEqual(ALL);
      expect([404, 403, 401], 'sr').not.toContain((await get(base, '/api/hub/sr', owner)).status);
    }
  });

  it('sale edition: /api/me says sale; the Korean-exchange tabs leave the status and their API answers 404', async () => {
    const base = await start('sale');
    expect((await (await get(base, '/api/me', owner)).json() as { edition: string }).edition).toBe('sale');
    const st = (await (await get(base, '/api/hub/status', owner)).json()) as { modes: Array<{ id: string }> };
    expect(st.modes.map((m) => m.id)).toEqual(['home', 'msg', 'video', 'game', 'ops', 'blog']);
    for (const p of ['/api/hub/sr', '/api/hub/risk', '/api/hub/flow', '/api/hub/binance', '/api/hub/binance/coach', '/api/hub/aws-health', '/api/replay/klines', '/lab/x', '/hub/p/quant/x', '/api/hub/crime-ledger/case/abc', '/api/hub/products', '/api/hub/products/media/bbai/logo']) {
      expect((await get(base, p, owner)).status, p).toBe(404);
    }
    expect((await get(base, '/api/hub/status', owner)).status).toBe(200);
  });

  it('the guest keeps its own rules in the sale edition: still read-only, the hidden tabs still gone', async () => {
    const base = await start('sale');
    const st = (await (await get(base, '/api/hub/status', guest)).json()) as { modes: Array<{ id: string }> };
    expect(st.modes.map((m) => m.id)).toEqual(['video']);
    expect((await get(base, '/api/hub/sr', guest)).status).toBe(404);
    expect((await fetch(`${base}/api/hub/ctl/anything`, { method: 'POST', headers: guest })).status).toBe(403);
  });
});
