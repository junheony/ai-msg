/**
 * Shorts 공장 home preview: a built UI folder + the live read-only Shorts 공장 aggregates (status/channels/history under
 * ~/shorts_status, the viral loop files) on an isolated loopback port. Never the live :9320 server; nothing is written.
 *   STUDIO_UI_DIR=<built ui folder>   (default dist/ui — the "before")
 *   STUDIO_PORT=94xx                  (default 9431)
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { collectShorts } from '../src/server/hub/shorts';
import { leadWithShorts, liveHubDeps, stripSecrets } from '../src/server/hub/status';
import { HUB_MODE_IDS } from '../src/shared/hub-types';
import type { HubMode, HubModeId, HubStatus } from '../src/shared/hub-types';
import type { ServerMessage } from '../src/shared/protocol';

const repo = fileURLToPath(new URL('../', import.meta.url));
const uiDir = path.resolve(repo, process.env.STUDIO_UI_DIR ?? 'dist/ui');
const port = Number(process.env.STUDIO_PORT ?? 9431);
if (!Number.isInteger(port) || port < 9400 || port > 9499) throw new Error('STUDIO_PORT must be an unused port in 9400–9499');
const origin = `http://127.0.0.1:${port}`;
await fs.access(path.join(uiDir, 'index.html'));
const startedAt = Date.now();
const deps = liveHubDeps({ home: os.homedir(), host: os.hostname(), self: () => ({ uptimeMs: Date.now() - startedAt, sessions: null, activeTurns: null }) });
// The Shorts 공장 collector reads files and runs its fixed read-only probes; it never fetches. Keep it that way.
deps.fetchJson = async () => { throw new Error('studio-home preview allows no upstream fetch'); };
const NAMES: Record<HubModeId, string> = { msg: 'MSG 터미널', nexus: 'NEXUS', trading: 'Trading Room', video: '영상 스튜디오', game: '게임 스튜디오', ops: 'OPS · 펍덱', updown: 'UPDOWN', quant: 'QUANT', yapping: 'Yapping' };
const stub = (id: HubModeId): HubMode => ({ id, name: NAMES[id], state: 'idle', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], page: { headline: '미리보기 · 수집 안 함', decision: null, kpis: [], sections: [] } });
let cached: { at: number; value: HubStatus } | null = null;
let inflight: Promise<HubStatus> | null = null;
function status(): Promise<HubStatus> {
  if (cached && Date.now() - cached.at < 15_000) return Promise.resolve(cached.value);
  return inflight ??= collectShorts(deps).then((shorts) => {
    const modes = HUB_MODE_IDS.map((id) => (id === 'video' ? leadWithShorts(stub('video'), shorts) : stub(id)));
    const value = stripSecrets({ modes, host: deps.host, generated_at: new Date().toISOString() });
    cached = { at: Date.now(), value };
    return value;
  }).finally(() => { inflight = null; });
}
const hello: Extract<ServerMessage, { type: 'hello' }> = {
  type: 'hello', usage: { generatedAt: new Date().toISOString(), deckReachable: false, accounts: {}, usageSource: 'none', usageMode: 'cli' },
  projects: [], pins: [], desktop: [], running: [], activity: [], sessionIcons: {},
  codex: { available: false }, features: ['accounts'], accounts: [], build: null,
};
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function json(res: http.ServerResponse, code: number, body: unknown, head = false) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(head ? undefined : JSON.stringify(body));
}
async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  const head = req.method === 'HEAD';
  if (req.headers.host !== `127.0.0.1:${port}` || (req.headers.origin && req.headers.origin !== origin)) return json(res, 403, { error: 'loopback preview only' }, head);
  if (req.method !== 'GET' && !head) { req.resume(); return json(res, 405, { error: 'read-only preview' }); }
  const pathname = new URL(req.url ?? '/', origin).pathname;
  if (pathname === '/api/me') return json(res, 200, { ok: true, preview: 'studio-home-live-read-only', ui: uiDir }, head);
  if (pathname === '/api/build') return json(res, 200, { build: null }, head);
  if (pathname === '/api/hub/status') return json(res, 200, await status(), head);
  if (pathname === '/api/usage') return json(res, 200, hello.usage, head);
  if (pathname === '/api/sessions') return json(res, 200, { projects: [], pins: [], desktop: [] }, head);
  // The tab's 다음 할 일 strip lives on the live control server; the preview hands it an empty, labelled view so the chrome
  // renders as on :9320 without a failed-fetch banner. GET only; nothing here can act.
  if (pathname.startsWith('/api/hub/ctl/tab/')) return json(res, 200, { mode: decodeURIComponent(pathname.slice('/api/hub/ctl/tab/'.length)), now: '미리보기 · 다음 할 일은 라이브 서버에서만 골라요', recs: [], auto: [], timeline: [], score: null, acts: [], decisions: {}, held: [], by: 'rule', locked: true }, head);
  if (pathname.startsWith('/api/') || pathname.startsWith('/hub/')) return json(res, 404, { error: 'route outside the studio-home preview' }, head);
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1);
  const file = path.resolve(uiDir, rel);
  if (!file.startsWith(uiDir + path.sep) || !types[path.extname(file)]) return json(res, 404, { error: 'not found' }, head);
  const st = await fs.stat(file).catch(() => null);
  if (!st?.isFile()) return json(res, 404, { error: 'not found' }, head);
  res.writeHead(200, { 'content-type': types[path.extname(file)]!, 'content-length': String(st.size), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
  if (head) res.end(); else createReadStream(file).pipe(res);
}
const server = http.createServer((req, res) => { void handle(req, res).catch(() => { if (!res.headersSent) json(res, 500, { error: 'preview request failed' }); else res.end(); }); });
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws' || req.headers.host !== `127.0.0.1:${port}` || req.headers.origin !== origin) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
  wss.handleUpgrade(req, socket, head, (ws) => { ws.on('error', () => {}); ws.send(JSON.stringify(hello)); });
});
function close() { for (const ws of wss.clients) ws.terminate(); wss.close(); server.closeAllConnections(); server.close(); }
process.once('SIGINT', close);
process.once('SIGTERM', close);
server.on('error', () => { console.error('studio-home preview could not bind its port'); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log(`studio-home preview ready: ${origin} (ui: ${uiDir})`));
