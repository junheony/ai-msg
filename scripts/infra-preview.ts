/**
 * 개요 「탭마다 지금 하는 일」 preview: the built UI (dist/ui) served with the read-only snapshot from
 * scripts/a saved status snapshot (shots-infra/snapshot.json). GET only; every write route answers 405, every other API 404. Loopback only.
 *
 *   OTA_PORT=51xxx npx tsx scripts/infra-preview.ts [shots-infra/snapshot.json]
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { DEFAULT_INFRA_OWN_FILE, DEFAULT_INFRA_QUANT_DIR, createInfraHealthService } from '../src/server/hub/infraHealth';
import os from 'node:os';
import type { ServerMessage } from '../src/shared/protocol';

const repo = fileURLToPath(new URL('../', import.meta.url));
const uiDir = path.join(repo, 'dist/ui');
const port = Number(process.env.OTA_PORT ?? 51473);
const portOk = Number.isInteger(port) && ((port >= 51000 && port <= 51999) || (port >= 9390 && port <= 9399));
if (!portOk) throw new Error('OTA_PORT must be a free port in 9390–9399 or 51000–51999');
const origin = `http://127.0.0.1:${port}`;
const snap = JSON.parse(await fs.readFile(process.argv[2] ?? path.join(repo, 'shots-infra', 'snapshot.json'), 'utf8')) as { status: unknown; ctl: Record<string, unknown>; runs: unknown[]; org: unknown };
await fs.access(path.join(uiDir, 'index.html'));
// the board's data is the REAL collector file + Quant's file, read through the same service the hub uses (INFRA_FIXTURE=<json> to preview a made-up view instead)
const infra = createInfraHealthService({ ownFile: process.env.MSG_INFRA_FILE ?? DEFAULT_INFRA_OWN_FILE(os.homedir()), quantDir: process.env.MSG_INFRA_QUANT_DIR ?? DEFAULT_INFRA_QUANT_DIR(os.homedir()) });
// a placeholder token: the UI wants one to exist, the preview never accepts a write
const ctl = { ...snap.ctl, csrf: 'p'.repeat(64) };

const hello = {
  type: 'hello', usage: { generatedAt: new Date().toISOString(), deckReachable: false, accounts: {}, usageSource: 'none', usageMode: 'cli' },
  projects: [], pins: [], desktop: [], running: [], activity: [], sessionIcons: {},
  codex: { available: false }, features: ['hub', 'overviewBoard'], accounts: [], build: null,
} as unknown as Extract<ServerMessage, { type: 'hello' }>;
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  if (req.method !== 'GET') { req.resume(); return json(res, 405, { error: 'read-only preview' }); }
  const pathname = new URL(req.url ?? '/', origin).pathname;
  if (pathname === '/api/me') return json(res, 200, { ok: true, preview: 'infra' });
  if (pathname === '/api/build') return json(res, 200, { build: null });
  if (pathname === '/api/hub/status') return json(res, 200, snap.status);
  if (pathname === '/api/hub/ctl/state') return json(res, 200, ctl);
  if (pathname === '/api/hub/ctl/runs') return json(res, 200, { runs: snap.runs });
  if (pathname === '/api/hub/infra') return process.env.INFRA_FIXTURE ? json(res, 200, JSON.parse(await fs.readFile(process.env.INFRA_FIXTURE, 'utf8'))) : json(res, 200, await infra.get());
  if (pathname === '/api/hub/org') return snap.org ? json(res, 200, snap.org) : json(res, 404, { error: 'no org' });
  if (pathname === '/api/usage') return json(res, 200, hello.usage);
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
server.listen(port, '127.0.0.1', () => console.log(`infra preview: ${origin}`));
