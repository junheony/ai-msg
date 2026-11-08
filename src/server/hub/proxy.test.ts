import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cookieValueFor } from '../auth';
import { AttachmentStore } from '../attachments/AttachmentStore';
import { createRequestHandler, SECURITY_HEADERS } from '../http';
import { SessionIndex } from '../sessions/SessionIndex';
import { UsageService } from '../usage/UsageService';
import { rootsOf, testRegistry } from '../../shared/accounts.testkit';
import { HUB_PROXY_CSP, HUB_PROXY_TARGETS, NEXUS_DENY_RE, PROXY_DENY_RE, decodedProxyPath, embedNavShim, injectShim, parseHubProxyPath, rewriteLocation, rewriteProxiedText, upstreamPath } from './proxy';
import type { HubStatus } from '../../shared/hub-types';

const TOKEN = 'f'.repeat(64);
let base = '';
let server: http.Server;
let upstream: http.Server;
let upstreamPort = 0;
const seen: { method: string; url: string; headers: http.IncomingHttpHeaders }[] = [];
/** Responses held open for the timeout test, ended at the close. */
const slow: http.ServerResponse[] = [];
const COOKIE = { cookie: `deck_session=${cookieValueFor(TOKEN)}` };
const STATUS: HubStatus = { modes: [], host: 'deck-host.example.ts.net', generated_at: '2026-10-30T10:00:00.000Z' };

beforeAll(async () => {
  upstream = http.createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    if (req.url === '/ops') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'up=1', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'" }); res.end('<html><a href="/ops/strategy">s</a><script>fetch(\'/api/ops\')</script><link href="/css/a.css"><p>x = a/b</p></html>'); return; }
    if (req.url === '/api/snapshot.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"tabs":[]}'); return; }
    if (req.url === '/app.js?v=1') { res.writeHead(200, { 'content-type': 'application/javascript' }); res.end('fetch("/api/snapshot.json", { cache: "no-store" })'); return; }
    if (req.url === '/big.js') { res.writeHead(200, { 'content-type': 'application/javascript' }); const chunk = 'a'.repeat(1024 * 1024); for (let i = 0; i < 9; i += 1) res.write(chunk); res.end(); return; }
    if (req.url === '/bin') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(Buffer.from([0, 1, 2, 3])); return; }
    // a Next.js-shaped upstream (the NEXUS dashboard)
    if (req.url === '/crime') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', vary: 'RSC, Next-Router-State-Tree', 'x-frame-options': 'DENY' }); res.end('<!DOCTYPE html><html><head><meta charset="utf-8"><script src="/_next/static/a.js"></script></head><body><a href="/basket">b</a><img src="/icons/x.png"></body></html>'); return; }
    if (req.url?.startsWith('/crime?_rsc=')) { res.writeHead(200, { 'content-type': 'text/x-component', vary: 'RSC' }); res.end('1:I["/_next/static/chunks/app/crime/page.js"]\n2:["$","a",null,{"href":"/basket"}]\n'); return; }
    if (req.url === '/signal') { res.writeHead(307, { location: '/crime' }); res.end(); return; }
    if (req.url === '/abs') { res.writeHead(302, { location: `http://127.0.0.1:${upstreamPort}/crime?x=1#top` }); res.end(); return; }
    if (req.url === '/away') { res.writeHead(302, { location: 'https://other.example/x' }); res.end(); return; }
    if (req.url === '/wallets' || req.url === '/tokens' || req.url === '/api/wallet-feed') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
    if (req.url === '/slow') { slow.push(res); return; }
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('nope');
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamPort = (upstream.address() as { port: number }).port;
  const uiDir = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-hub-'));
  const roots = { a: path.join(uiDir, 'a'), b: path.join(uiDir, 'b'), c: path.join(uiDir, 'c') };
  const index = new SessionIndex({ roots: rootsOf(roots), pinnedFile: path.join(uiDir, 'p.json') });
  await index.refresh();
  const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
  const attachments = new AttachmentStore(path.join(uiDir, 'att'));
  await attachments.init();
  server = http.createServer(createRequestHandler({
    token: TOKEN, uiDir, usage, index, attachments, build: () => null, version: '0.1.0-test',
    hub: { status: { status: async () => STATUS }, proxyTargets: { quant: { port: upstreamPort }, ops: { port: upstreamPort, root: '/ops' }, dead: { port: 1 }, nx: { port: upstreamPort, next: true, deny: NEXUS_DENY_RE, timeoutMs: 400 } } },
  }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => { for (const r of slow) r.end(); server.close(); upstream.close(); });

describe('GET /api/hub/status', () => {
  it('needs the cookie, answers the aggregator JSON, and is GET only', async () => {
    expect((await fetch(`${base}/api/hub/status`)).status).toBe(401);
    const res = await fetch(`${base}/api/hub/status`, { headers: COOKIE });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual(STATUS);
    expect((await fetch(`${base}/api/hub/status`, { method: 'POST', headers: { ...COOKIE, origin: base }, body: '{}' })).status).toBe(405);
  });
});

describe('/hub/p/<id>/ embed proxy', () => {
  it('refuses every method but GET/HEAD with 405, before and regardless of login', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      expect((await fetch(`${base}/hub/p/quant/api/snapshot.json`, { method, headers: { ...COOKIE, origin: base } })).status).toBe(405);
      expect((await fetch(`${base}/hub/p/quant/api/snapshot.json`, { method, headers: { origin: base } })).status).toBe(405);
    }
    expect(seen.filter((s) => s.method !== 'GET' && s.method !== 'HEAD')).toEqual([]);
  });

  it('needs the session cookie (401) and knows only the configured ids (404)', async () => {
    expect((await fetch(`${base}/hub/p/quant/api/snapshot.json`)).status).toBe(401);
    expect((await fetch(`${base}/hub/p/nexus/`, { headers: COOKIE })).status).toBe(404);
    expect((await fetch(`${base}/hub/p/`, { headers: COOKIE })).status).toBe(404);
  });

  it('passes a GET through without the cookie, drops upstream Set-Cookie, and answers with the embed CSP', async () => {
    seen.length = 0;
    const res = await fetch(`${base}/hub/p/quant/api/snapshot.json`, { headers: { ...COOKIE, authorization: 'Bearer x' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tabs: [] });
    expect(res.headers.get('content-security-policy')).toBe(HUB_PROXY_CSP);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/api/snapshot.json' });
    expect(seen[0]!.headers.cookie).toBeUndefined();
    expect(seen[0]!.headers.authorization).toBeUndefined();
    expect(seen[0]!.headers.host).toBe(`127.0.0.1:${upstreamPort}`);
  });

  it('rewrites root-absolute paths in HTML and JS under the prefix and maps the ops root to /ops', async () => {
    const html = await fetch(`${base}/hub/p/ops/`, { headers: COOKIE });
    expect(html.status).toBe(200);
    expect(html.headers.get('x-frame-options')).toBeNull();
    expect(html.headers.get('set-cookie')).toBeNull();
    expect(html.headers.get('content-security-policy')).toBe(HUB_PROXY_CSP);
    const text = await html.text();
    expect(text).toContain('href="/hub/p/ops/ops/strategy"');
    expect(text).toContain("fetch('/hub/p/ops/api/ops')");
    expect(text).toContain('href="/hub/p/ops/css/a.css"');
    expect(text).toContain('x = a/b');
    expect(Number(html.headers.get('content-length'))).toBe(Buffer.byteLength(text));
    const js = await (await fetch(`${base}/hub/p/quant/app.js?v=1`, { headers: COOKIE })).text();
    expect(js).toBe('fetch("/hub/p/quant/api/snapshot.json", { cache: "no-store" })');
    // The rewritten page's own fetch then lands on the right upstream path.
    expect((await fetch(`${base}/hub/p/ops/api/snapshot.json`, { headers: COOKIE })).status).toBe(200);
  });

  it('streams non-text bodies untouched, supports HEAD, redirects the bare id, and refuses credential-looking paths', async () => {
    const bin = await fetch(`${base}/hub/p/quant/bin`, { headers: COOKIE });
    expect(Buffer.from(await bin.arrayBuffer())).toEqual(Buffer.from([0, 1, 2, 3]));
    const head = await fetch(`${base}/hub/p/quant/api/snapshot.json`, { method: 'HEAD', headers: COOKIE });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    const bare = await fetch(`${base}/hub/p/quant`, { headers: COOKIE, redirect: 'manual' });
    expect(bare.status).toBe(302);
    expect(bare.headers.get('location')).toBe('/hub/p/quant/');
    for (const p of ['/hub/p/ops/api/risex/oi/opener/key', '/hub/p/ops/api/token', '/hub/p/quant/wallet.json', '/hub/p/ops/login']) {
      expect((await fetch(`${base}${p}`, { headers: COOKIE })).status).toBe(403);
    }
    // Percent-encoded spellings are decoded before the check; encoded slashes/backslashes are refused outright.
    for (const p of ['/hub/p/quant/api/%6Bey', '/hub/p/quant/api/%256Bey', '/hub/p/ops/api/to%6Ben', '/hub/p/quant/%57allet.json']) {
      expect((await fetch(`${base}${p}`, { headers: COOKIE })).status).toBe(403);
    }
    for (const p of ['/hub/p/quant/api%2Fkey', '/hub/p/quant/api%5Ckey', '/hub/p/quant/api/%E0%A4%A']) {
      expect((await fetch(`${base}${p}`, { headers: COOKIE })).status).toBe(400);
    }
    expect(seen.some((s) => /key|token|wallet|login|%/i.test(s.url))).toBe(false);
    expect((await fetch(`${base}/hub/p/quant/missing`, { headers: COOKIE })).status).toBe(404);
  });

  it('answers 502 (not a truncated 200) when an un-sized text body passes the rewrite cap', async () => {
    const res = await fetch(`${base}/hub/p/quant/big.js`, { headers: COOKIE });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: '업스트림 응답이 너무 큽니다' });
  });

  it('answers 502 when the upstream is down, and the global CSP is untouched for the hub page itself', async () => {
    const res = await fetch(`${base}/hub/p/dead/`, { headers: COOKIE });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: '업스트림 연결 실패' });
    expect(SECURITY_HEADERS['content-security-policy']).toContain("frame-src 'self'");
    expect((await fetch(`${base}/api/me`, { headers: COOKIE })).headers.get('content-security-policy')).toBe(SECURITY_HEADERS['content-security-policy']);
  });
});

describe('/hub/p/nx/ (a Next.js app-router upstream: the NEXUS dashboard)', () => {
  it('is wired by default as `nexus` on 127.0.0.1:3005 with the NEXUS deny list and a longer timeout', () => {
    expect(HUB_PROXY_TARGETS.nexus).toMatchObject({ port: 3005, next: true, deny: NEXUS_DENY_RE });
    expect(HUB_PROXY_TARGETS.nexus!.timeoutMs!).toBeGreaterThanOrEqual(45_000);
  });

  it('passes the router headers upstream (and only there), keeps Vary, and rewrites the RSC payload', async () => {
    seen.length = 0;
    const rsc = await fetch(`${base}/hub/p/nx/crime?_rsc=abc`, { headers: { ...COOKIE, rsc: '1', 'next-router-state-tree': '%5B%22%22%5D', 'next-url': '/crime' } });
    expect(rsc.status).toBe(200);
    expect(rsc.headers.get('content-type')).toContain('text/x-component');
    expect(rsc.headers.get('vary')).toBe('RSC');
    expect(await rsc.text()).toBe('1:I["/hub/p/nx/_next/static/chunks/app/crime/page.js"]\n2:["$","a",null,{"href":"/basket"}]\n');
    expect(seen[0]).toMatchObject({ url: '/crime?_rsc=abc', headers: { rsc: '1', 'next-router-state-tree': '%5B%22%22%5D', 'next-url': '/crime' } });
    expect(seen[0]!.headers.cookie).toBeUndefined();
    seen.length = 0;
    await fetch(`${base}/hub/p/quant/api/snapshot.json`, { headers: { ...COOKIE, rsc: '1', 'next-router-state-tree': 'x' } });
    expect(seen[0]!.headers.rsc).toBeUndefined();
    expect(seen[0]!.headers['next-router-state-tree']).toBeUndefined();
  });

  it('puts the navigation shim at the top of <head>, rewrites assets, and drops the upstream X-Frame-Options', async () => {
    const res = await fetch(`${base}/hub/p/nx/crime`, { headers: COOKIE });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-frame-options')).toBeNull();
    expect(res.headers.get('content-security-policy')).toBe(HUB_PROXY_CSP);
    const html = await res.text();
    expect(html.indexOf('<script data-hub-embed="nav">')).toBe(html.indexOf('<head>') + '<head>'.length);
    expect(html).toContain('var P="/hub/p/nx"');
    expect(html).toContain('src="/hub/p/nx/_next/static/a.js"');
    expect(html).toContain('src="/hub/p/nx/icons/x.png"');
    expect(html).toContain('href="/basket"'); // page links stay as written: the shim prefixes them on click / the router fetches them through fetch()
    expect(Number(res.headers.get('content-length'))).toBe(Buffer.byteLength(html));
    // other upstreams get no shim
    expect(await (await fetch(`${base}/hub/p/ops/`, { headers: COOKIE })).text()).not.toContain('data-hub-embed');
  });

  it('sends a browser navigation to a screen (Accept: text/html, not /api|/_next|/icons…) to the native NEXUS address; data and assets still pass', async () => {
    // The dashboard screens live natively inside the hub (NEXUS mode) since 11-08; an old proxied page URL is a bookmark that must land there.
    const html = { ...COOKIE, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
    const page = await fetch(`${base}/hub/p/nx/crime?sym=GMT`, { headers: html, redirect: 'manual' });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('/?hub=nexus&nx=/crime&sym=GMT');
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect((await fetch(`${base}/hub/p/nx/`, { headers: html, redirect: 'manual' })).headers.get('location')).toBe('/?hub=nexus&nx=/');
    expect((await fetch(`${base}/hub/p/nx/crime`, { method: 'HEAD', headers: html, redirect: 'manual' })).status).toBe(302);
    seen.length = 0;
    expect((await fetch(`${base}/hub/p/nx/api/snapshot.json`, { headers: html })).status).toBe(200);
    expect((await fetch(`${base}/hub/p/nx/_next/static/a.js`, { headers: html, redirect: 'manual' })).status).not.toBe(302);
    expect(seen.map((x) => x.url)).toEqual(['/api/snapshot.json', '/_next/static/a.js']);
    // a plain fetch (no text/html) of a screen is not a navigation: the proxy still answers it (the RSC/asset tests above)
    expect((await fetch(`${base}/hub/p/nx/crime`, { headers: COOKIE, redirect: 'manual' })).status).toBe(200);
    // other upstreams are untouched
    expect((await fetch(`${base}/hub/p/ops/`, { headers: html, redirect: 'manual' })).status).toBe(200);
  });

  it('brings redirects back under the prefix: root-relative, and absolute ones to the upstream itself; elsewhere is left alone', async () => {
    const rel = await fetch(`${base}/hub/p/nx/signal`, { headers: COOKIE, redirect: 'manual' });
    expect(rel.status).toBe(307);
    expect(rel.headers.get('location')).toBe('/hub/p/nx/crime');
    const abs = await fetch(`${base}/hub/p/nx/abs`, { headers: COOKIE, redirect: 'manual' });
    expect(abs.headers.get('location')).toBe('/hub/p/nx/crime?x=1#top');
    const away = await fetch(`${base}/hub/p/nx/away`, { headers: COOKIE, redirect: 'manual' });
    expect(away.headers.get('location')).toBe('https://other.example/x');
  });

  it('allows the dashboard\'s wallet/token analytics pages but still refuses key/login/auth paths — with a sentence when a page was asked for', async () => {
    for (const p of ['/hub/p/nx/wallets', '/hub/p/nx/tokens', '/hub/p/nx/api/wallet-feed']) expect((await fetch(`${base}${p}`, { headers: COOKIE })).status).toBe(200);
    for (const p of ['/hub/p/nx/accounts/keys', '/hub/p/nx/api/auth/login', '/hub/p/nx/api/obs/r2/gokeys/key', '/hub/p/nx/secrets.json']) {
      const r = await fetch(`${base}${p}`, { headers: COOKIE });
      expect(r.status).toBe(403);
      expect(r.headers.get('content-type')).toContain('application/json');
    }
    expect(seen.some((s) => /keys|login|gokeys/.test(s.url))).toBe(false);
    const page = await fetch(`${base}/hub/p/nx/accounts/keys`, { headers: { ...COOKIE, accept: 'text/html,application/xhtml+xml' } });
    expect(page.status).toBe(403);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('content-security-policy')).toBe(HUB_PROXY_CSP);
    expect(await page.text()).toContain('MSG 안에서 열지 않아요');
    // the quant/ops deny list is unchanged
    expect((await fetch(`${base}/hub/p/quant/wallet.json`, { headers: COOKIE })).status).toBe(403);
    expect(PROXY_DENY_RE.test('/wallet.json')).toBe(true);
    expect(NEXUS_DENY_RE.test('/wallets')).toBe(false);
    expect(NEXUS_DENY_RE.test('/accounts/keys')).toBe(true);
    expect(NEXUS_DENY_RE.test('/api/auth/login')).toBe(true);
  });

  it('answers 502 when the upstream is slower than the target\'s own timeout', async () => {
    const res = await fetch(`${base}/hub/p/nx/slow`, { headers: COOKIE });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: '업스트림 연결 실패' });
  });
});

describe('proxy helpers', () => {
  it('rewrites a Location under the prefix only when it points back at the upstream', () => {
    const t = { port: 3005 };
    expect(rewriteLocation('/crime', '/hub/p/nexus/', t)).toBe('/hub/p/nexus/crime');
    expect(rewriteLocation('/hub/p/nexus/crime', '/hub/p/nexus/', t)).toBe('/hub/p/nexus/crime');
    expect(rewriteLocation('http://127.0.0.1:3005/a?b=1', '/hub/p/nexus/', t)).toBe('/hub/p/nexus/a?b=1');
    expect(rewriteLocation('http://localhost:3005/a', '/hub/p/nexus/', t)).toBe('/hub/p/nexus/a');
    expect(rewriteLocation('http://127.0.0.1:3010/a', '/hub/p/nexus/', t)).toBe('http://127.0.0.1:3010/a');
    expect(rewriteLocation('//evil.example/x', '/hub/p/nexus/', t)).toBe('//evil.example/x');
    expect(rewriteLocation('https://x.example/', '/hub/p/nexus/', t)).toBe('https://x.example/');
  });
  it('injects the shim after <head> (or first when there is none); the shim carries the prefix and a parent message', () => {
    const shim = embedNavShim('/hub/p/nexus/');
    expect(shim.startsWith('<script data-hub-embed="nav">')).toBe(true);
    expect(shim).toContain('var P="/hub/p/nexus"');
    expect(shim).toContain("'nexus-embed:nav'");
    expect(shim).toContain('serviceWorker');
    expect(injectShim('<html><head lang="ko"><title>x</title></head></html>', 'S')).toBe('<html><head lang="ko">S<title>x</title></head></html>');
    expect(injectShim('<p>x</p>', 'S')).toBe('S<p>x</p>');
  });
  it('parses hub paths and maps the root', () => {
    expect(parseHubProxyPath('/hub/p/quant/api/x')).toEqual({ id: 'quant', rest: '/api/x' });
    expect(parseHubProxyPath('/hub/p/quant')).toEqual({ id: 'quant', rest: '' });
    expect(parseHubProxyPath('/hub/p/Quant/')).toBeNull();
    expect(parseHubProxyPath('/hub/x')).toBeNull();
    expect(upstreamPath({ port: 1, root: '/ops' }, '/')).toBe('/ops');
    expect(upstreamPath({ port: 1 }, '/')).toBe('/');
    expect(upstreamPath({ port: 1, root: '/ops' }, '/api/ops')).toBe('/api/ops');
  });
  it('decodes each path segment for the deny check and refuses encoded separators', () => {
    expect(decodedProxyPath('/api/%6Bey')).toBe('/api/key');
    expect(decodedProxyPath('/api/%256Bey')).toBe('/api/%6Bey\n/api/key');
    expect(decodedProxyPath('/a%2Fb')).toBeNull();
    expect(decodedProxyPath('/a%5Cb')).toBeNull();
    expect(decodedProxyPath('/a%252Fb')).toBeNull();
    expect(decodedProxyPath('/a\\b')).toBeNull();
    expect(decodedProxyPath('/%E0%A4%A')).toBeNull();
    expect(decodedProxyPath('/100%25')).toBe('/100%');
  });
  it('rewrites only known root-absolute prefixes', () => {
    expect(rewriteProxiedText('url(/img/a.png) "/api/x" \'/css/y\' "/" "/other" a/b "/favicon.ico"', '/hub/p/q/')).toBe('url(/hub/p/q/img/a.png) "/hub/p/q/api/x" \'/hub/p/q/css/y\' "/" "/other" a/b "/hub/p/q/favicon.ico"');
    // a next target's scripts: assets gain the prefix, API literals stay (the page concatenates them; the shim prefixes at fetch time)
    expect(rewriteProxiedText('"/api/engine"+"/api/paper-pnl" "/_next/static/a.js" `/logos/${x}` "/icons/i.png"', '/hub/p/nexus/', true)).toBe('"/api/engine"+"/api/paper-pnl" "/hub/p/nexus/_next/static/a.js" `/hub/p/nexus/logos/${x}` "/hub/p/nexus/icons/i.png"');
  });
});
