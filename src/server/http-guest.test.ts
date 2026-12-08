import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cookieValueFor } from './auth';
import { createRequestHandler } from './http';
import { guestCookieValueFor, guestMayRequest, parseGuestScope, roleOf } from './guest';
import { SessionIndex } from './sessions/SessionIndex';
import { UsageService } from './usage/UsageService';
import { rootsOf, testRegistry } from '../shared/accounts.testkit';

const TOKEN = 'e'.repeat(64);
const GTOKEN = 'a'.repeat(64);
const scope = parseGuestScope(null);
let base = '';
let server: http.Server;
let dir: string;
const owner = { cookie: `deck_session=${cookieValueFor(TOKEN)}` };
const guest = { cookie: `deck_session=${guestCookieValueFor(GTOKEN)}` };

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-guest-'));
  await fs.writeFile(path.join(dir, 'index.html'), '<html></html>');
  const roots = { a: path.join(dir, 'a'), b: path.join(dir, 'b'), c: path.join(dir, 'c') };
  const index = new SessionIndex({ roots: rootsOf(roots), pinnedFile: path.join(dir, 'p.json') });
  await index.refresh();
  const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
  const status = async () => ({ host: 'h', generated_at: 'x', modes: [{ id: 'nexus' }, { id: 'trading' }, { id: 'quant' }, { id: 'video' }, { id: 'ops' }] }) as never;
  server = http.createServer(createRequestHandler({
    token: TOKEN, uiDir: dir, usage, index,
    guest: { token: () => GTOKEN, scope: () => scope },
    hub: { status: { status }, sr: { snapshot: async () => ({}) } as never, binance: {} as never, proxyTargets: {} },
  }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

const get = (p: string, h: Record<string, string>) => fetch(`${base}${p}`, { headers: h });

describe('guest role', () => {
  it('logs in with the guest token (own cookie), and the owner token still logs in as before', async () => {
    const g = await fetch(`${base}/api/login`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ token: GTOKEN }) });
    expect(g.status).toBe(200);
    expect(g.headers.get('set-cookie')).toContain(guestCookieValueFor(GTOKEN));
    const o = await fetch(`${base}/api/login`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ token: TOKEN }) });
    expect(o.headers.get('set-cookie')).toContain(cookieValueFor(TOKEN));
    const bad = await fetch(`${base}/api/login`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ token: 'b'.repeat(64) }) });
    expect(bad.status).toBe(401);
  });

  it('/api/me tells the role; the guest sees only its tabs in /api/hub/status', async () => {
    expect(await (await get('/api/me', owner)).json()).toEqual({ ok: true, role: 'owner', edition: 'owner' });
    expect(await (await get('/api/me', guest)).json()).toEqual({ ok: true, role: 'guest', tabs: ['nexus', 'trading', 'quant'], edition: 'owner' });
    const gs = (await (await get('/api/hub/status', guest)).json()) as { modes: Array<{ id: string }> };
    expect(gs.modes.map((m) => m.id)).toEqual(['nexus', 'trading', 'quant']);
    const os_ = (await (await get('/api/hub/status', owner)).json()) as { modes: Array<{ id: string }> };
    expect(os_.modes).toHaveLength(5);
  });

  it('allowed tab reads pass the guest gate (same answer as the owner), the owner is untouched', async () => {
    // 200 for /api/hub/status above; for a mounted-but-fake service the gate must simply not answer 403/401
    for (const p of ['/api/hub/sr', '/api/hub/risk', '/api/hub/aws-health', '/api/replay/klines']) {
      const g = (await get(p, guest)).status;
      expect([403, 401], p).not.toContain(g);
      expect(g, p).toBe((await get(p, owner)).status);
    }
  });

  it('403 for every other API, the owner account, controls, writes and files', async () => {
    for (const p of ['/api/hub/binance', '/api/hub/binance/coach', '/api/hub/ctl/runs', '/api/hub/org', '/api/hub/blog', '/api/hub/products', '/api/bootstrap', '/api/memory', '/api/usage', '/api/file?path=/etc/passwd', '/api/mini/widget-token', '/api/mini/status', '/api/attachments/x', '/hub/p/ops/', '/api/hub/sr/../binance']) {
      expect((await get(p, guest)).status, p).toBe(403);
    }
    for (const [m, p] of [['POST', '/api/hub/flow'], ['POST', '/api/hub/ctl/act'], ['PUT', '/api/memory'], ['DELETE', '/api/hub/sr'], ['POST', '/api/restart'], ['POST', '/api/hub/org/act'], ['POST', '/api/pins']] as const) {
      const r = await fetch(`${base}${p}`, { method: m, headers: { ...guest, origin: base, 'content-type': 'application/json' }, body: '{}' });
      expect(r.status, `${m} ${p}`).toBe(403);
    }
  });

  it('the guest cookie is no owner cookie, and the owner reaches what a guest cannot', async () => {
    expect((await get('/api/hub/binance', owner)).status).not.toBe(403);
    expect((await get('/api/bootstrap', owner)).status).toBe(200);
    expect((await get('/api/bootstrap', {})).status).toBe(401);
  });
});

describe('guestMayRequest / roleOf', () => {
  it('is deny-by-default and read-only', () => {
    expect(guestMayRequest('GET', '/hub/p/nexus/coins', scope)).toBe(true);
    expect(guestMayRequest('GET', '/hub/p/quant/', scope)).toBe(true);
    expect(guestMayRequest('GET', '/hub/p/ops/', scope)).toBe(false);
    expect(guestMayRequest('GET', '/lab/home', scope)).toBe(true);
    expect(guestMayRequest('POST', '/api/hub/sr', scope)).toBe(false);
    expect(guestMayRequest('GET', '/api/hub/sr', { tabs: ['quant'], owners: [] })).toBe(false);
  });

  it('the wiki is the owner\'s alone: no guest request reaches it, even when a scope file lists the tab', () => {
    const wide = parseGuestScope('{"tabs":["wiki","nexus"]}');
    expect(wide.tabs).toEqual(['nexus']);
    for (const p of ['/api/hub/wiki', '/api/hub/wiki?path=work/decisions.md', '/api/hub/wiki?q=x']) expect(guestMayRequest('GET', p.split('?')[0]!, wide)).toBe(false);
  });

  it('a scope file can never open the terminal or ops', () => {
    expect(parseGuestScope('{"tabs":["msg","ops","home","nexus"]}').tabs).toEqual(['nexus']);
    expect(parseGuestScope('not json').tabs).toEqual(['nexus', 'trading', 'quant']);
  });

  it('any non-owner Tailscale login is a guest (loopback only); owner logins get nothing from the header', () => {
    const sc = parseGuestScope('{"owners":["Boss@Example.com"]}');
    const r = (tsLogin: string | undefined, remoteAddress: string, cookie?: string) => roleOf({ cookie, tsLogin, remoteAddress }, TOKEN, null, sc);
    expect(r('friend@example.com', '127.0.0.1')).toBe('guest');
    expect(r('Other@Example.com', '::1')).toBe('guest');
    expect(r('friend@example.com', '100.64.0.7')).toBeNull(); // header from a non-loopback peer is forgeable
    expect(r('boss@example.com', '127.0.0.1')).toBeNull(); // owner still signs in with the token
    expect(r(undefined, '127.0.0.1')).toBeNull();
    expect(r('friend@example.com', '127.0.0.1', owner.cookie)).toBe('owner');
  });

  it('an empty or broken owners list falls back to the default owner, never to "everyone is a guest"', () => {
    for (const raw of ['{"owners":[]}', '{}', 'nope']) expect(parseGuestScope(raw).owners).toEqual(['hwangmc88@gmail.com']);
  });
});
