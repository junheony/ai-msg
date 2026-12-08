/**
 * 위키 탭 preview: the built UI (dist/ui) with the REAL wiki service reading ~/wiki (or MSG_WIKI_DIR) read-only, the same code
 * the hub runs. The hub's other APIs are empty stand-ins. GET only; every write route answers 405. Loopback only.
 *
 *   OTA_PORT=51xxx npx tsx scripts/wiki-preview.ts
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { WIKI_PREFIX, createWikiService, serveWiki, wikiDir } from '../src/server/hub/wiki';
import type { ServerMessage } from '../src/shared/protocol';

const repo = fileURLToPath(new URL('../', import.meta.url));
const uiDir = path.join(repo, 'dist/ui');
const port = Number(process.env.OTA_PORT ?? 51611);
if (!Number.isInteger(port) || !((port >= 51000 && port <= 51999) || (port >= 9390 && port <= 9399))) throw new Error('OTA_PORT must be a free port in 9390–9399 or 51000–51999');
const origin = `http://127.0.0.1:${port}`;
await fs.access(path.join(uiDir, 'index.html'));
const wiki = createWikiService(wikiDir(os.homedir()));

const hello = {
  type: 'hello', usage: { generatedAt: new Date().toISOString(), deckReachable: false, accounts: {}, usageSource: 'none', usageMode: 'cli' },
  projects: [], pins: [], desktop: [], running: [], activity: [], sessionIcons: {},
  codex: { available: false }, features: ['hub'], accounts: [], build: null,
} as unknown as Extract<ServerMessage, { type: 'hello' }>;
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  if (req.method !== 'GET') { req.resume(); return json(res, 405, { error: 'read-only preview' }); }
  const url = new URL(req.url ?? '/', origin);
  const pathname = url.pathname;
  if (pathname === '/api/me') return json(res, 200, { ok: true, role: 'owner', edition: 'owner', preview: 'wiki' });
  if (pathname === '/api/build') return json(res, 200, { build: null });
  if (pathname === WIKI_PREFIX) return serveWiki(wiki, req.method, url.searchParams, res);
  if (pathname === '/api/hub/status') return json(res, 200, { host: 'preview', generated_at: new Date().toISOString(), modes: [] });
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
server.listen(port, '127.0.0.1', () => console.log(`wiki preview: ${origin}`));
