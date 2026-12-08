/**
 * 개요 「탭마다 지금 하는 일」 preview: the built UI (dist/ui) served with the read-only snapshot from
 * scripts/overview-tabs-snapshot.ts. GET only; every write route answers 405, every other API 404. Loopback only.
 *
 *   OTA_PORT=51xxx npx tsx scripts/gray-audit/preview.ts <snapshot.json>
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import os from 'node:os';
import { DEFAULT_INFRA_OWN_FILE, DEFAULT_INFRA_QUANT_DIR, createInfraHealthService } from '../../src/server/hub/infraHealth';
import type { ServerMessage } from '../../src/shared/protocol';
import { WIKI_PREFIX, createWikiService, serveWiki, wikiDir } from '../../src/server/hub/wiki';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const uiDir = path.join(repo, 'dist/ui');
const port = Number(process.env.OTA_PORT ?? 51473);
if (!Number.isInteger(port) || port < 51000 || port > 51999) throw new Error('OTA_PORT must be a free port in 51000–51999');
const origin = `http://127.0.0.1:${port}`;
const snap = JSON.parse(await fs.readFile(process.argv[2] ?? path.join(os.tmpdir(), 'msg-gray-audit', 'snapshot.json'), 'utf8')) as { status: unknown; ctl: Record<string, unknown>; runs: unknown[]; org: unknown };
// the 위키 tab reads the real wiki (MSG_WIKI_DIR or ~/wiki), read-only, through the same service the hub runs
const wiki = createWikiService(wikiDir(os.homedir()));
const infra = createInfraHealthService({ ownFile: DEFAULT_INFRA_OWN_FILE(os.homedir()), quantDir: DEFAULT_INFRA_QUANT_DIR(os.homedir()) });
await fs.access(path.join(uiDir, 'index.html'));
// a placeholder token: the UI wants one to exist, the preview never accepts a write
const ctl = { ...snap.ctl, csrf: 'p'.repeat(64) };

const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const H = 3_600_000;
const hello = {
  type: 'hello',
  usage: {
    generatedAt: new Date().toISOString(), deckReachable: true, usageSource: 'deck', usageMode: 'usage-deck',
    accounts: {
      a: { status: 'ok', fetchedAt: iso(-60_000), fiveHour: null, weekly: { usedPct: 92, resetsAt: iso(41 * H) }, fable: { usedPct: 41, resetsAt: iso(41 * H) } },
      b: { status: 'ok', fetchedAt: iso(-60_000), fiveHour: null, weekly: { usedPct: 31, resetsAt: iso(90 * H) }, fable: { usedPct: 12, resetsAt: iso(90 * H) } },
    },
    gpt: { status: 'ok', fetchedAt: iso(-60_000), fiveHour: { usedPct: 97, resetsAt: iso(2 * H) }, weekly: { usedPct: 58, resetsAt: iso(70 * H) }, fable: null, credits: null },
    geminiSeats: { g1: { status: 'ok', fetchedAt: iso(-120_000), loggedIn: true, buckets: [{ name: 'Gemini 3 Pro', usedPct: 22, resetsAt: iso(5 * H) }, { name: 'gemini-3-flash', usedPct: 9, resetsAt: iso(5 * H) }] } },
    grokSeats: {
      x1: { status: 'ok', lastTurnAt: iso(-3 * H), lastError: null, cooldownUntil: null, loggedIn: true, today: { inputTokens: 182000, outputTokens: 24000, turns: 11, day: new Date().toISOString().slice(0, 10) } },
      x2: { status: 'ok', lastTurnAt: iso(-9 * H), lastError: null, cooldownUntil: null, loggedIn: true, today: { inputTokens: 40000, outputTokens: 6000, turns: 3, day: new Date().toISOString().slice(0, 10) } },
    },
  },
  projects: [], pins: [], desktop: [], running: [], activity: [], sessionIcons: {},
  codex: { available: true }, grok: { bin: true }, features: ['hub', 'overviewBoard', 'accounts', 'grok'],
  accounts: [{ id: 'a', label: 'A', home: true, retired: false }, { id: 'b', label: 'B', home: false, retired: false }], build: null,
} as unknown as Extract<ServerMessage, { type: 'hello' }>;
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  if (req.method !== 'GET') { req.resume(); return json(res, 405, { error: 'read-only preview' }); }
  const pathname = new URL(req.url ?? '/', origin).pathname;
  if (pathname === WIKI_PREFIX) return serveWiki(wiki, req.method, new URL(req.url ?? '/', origin).searchParams, res);
  if (pathname === '/api/me') return json(res, 200, { ok: true, preview: 'ng' });
  if (pathname === '/api/build') return json(res, 200, { build: null });
  if (pathname === '/api/hub/status') return json(res, 200, snap.status);
  if (pathname === '/api/hub/ctl/state') return json(res, 200, ctl);
  if (pathname === '/api/hub/infra') return json(res, 200, await infra.get());
  if (pathname === '/api/hub/ctl/runs') return json(res, 200, { runs: snap.runs });
  if (pathname === '/api/hub/org') return snap.org ? json(res, 200, snap.org) : json(res, 404, { error: 'no org' });
  if (pathname === '/api/usage') return json(res, 200, (hello as { usage: unknown }).usage);
  if (pathname === '/api/sessions') return json(res, 200, { projects: [], pins: [], desktop: [] });
  if (pathname.startsWith('/api/')) return json(res, 404, { error: 'outside the preview' });
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1);
  const file = path.resolve(uiDir, rel);
  const st = file.startsWith(uiDir + path.sep) && types[path.extname(file)] ? await fs.stat(file).catch(() => null) : null;
  if (!st?.isFile()) return json(res, 404, { error: 'not found' });
  res.writeHead(200, { 'content-type': types[path.extname(file)]!, 'content-length': String(st.size), 'cache-control': 'no-store' });
  createReadStream(file).pipe(res);
}
const server = http.createServer((req, res) => { void handle(req, res).catch(() => { if (!res.headersSent) json(res, 500, { error: 'preview failed' }); else res.end(); }); });
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws') { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
  wss.handleUpgrade(req, socket, head, (ws) => { ws.on('error', () => {}); ws.send(JSON.stringify(hello)); });
});
function close() { for (const ws of wss.clients) ws.terminate(); wss.close(); server.closeAllConnections(); server.close(); }
process.once('SIGINT', close);
process.once('SIGTERM', close);
server.listen(port, '127.0.0.1', () => console.log(`gray-audit preview: ${origin}`));
