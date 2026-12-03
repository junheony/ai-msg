/**
 * Usage panel preview (job 20261202-usage-panel): the header usage popover over fixture data, built by the real
 * server code (account discovery, UsageService, GrokUsageTracker) so before/after shots show what the code does.
 * Loopback only, no auth, no pollers, no network, nothing live: a fake home (`.claude`, `.claude-b`, `.claude-c`) and
 * its own DECK_CONFIG_DIR under PREVIEW_DIR. The fixture has the shapes the owner saw on 2026-12-02: Claude C still
 * on disk, a logged-out Gemini 2, and Grok billing whose weekly windows ended weeks ago.
 *
 *   PREVIEW_DIR=<dir> PORT=9477 DIST=dist/ui npx tsx scripts/qa/usage-panel-preview.ts
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadAccountRegistry } from '../../src/server/accounts';
import { UsageService } from '../../src/server/usage/UsageService';
import { GrokUsageTracker } from '../../src/server/usage/GrokUsageTracker';
import { GEMINI_ACCOUNTS } from '../../src/shared/accounts';
import { accountInfos, type ServerMessage } from '../../src/shared/protocol';
import type { GeminiUsage } from '../../src/shared/usage-types';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const uiDir = path.resolve(process.env.DIST ?? path.join(repo, 'dist/ui'));
const port = Number(process.env.PORT ?? 9477);
const dir = path.resolve(process.env.PREVIEW_DIR ?? '');
if (!process.env.PREVIEW_DIR) throw new Error('PREVIEW_DIR is required (a job-local folder)');
if (port !== 9477) throw new Error('This preview only runs on 9477');
await fs.access(path.join(uiDir, 'index.html'));

const home = path.join(dir, 'home');
const configDir = path.join(dir, 'config');
for (const p of ['.claude', '.claude-b', '.claude-c']) await fs.mkdir(path.join(home, p, 'projects'), { recursive: true });
await fs.mkdir(configDir, { recursive: true, mode: 0o700 });

const now = Date.now();
const iso = (h: number) => new Date(now + h * 3_600_000).toISOString();
// Grok: the live file's shape — last billing read 2026-11-11, weekly windows that ended 2026-11-15 / 2026-11-17.
await fs.writeFile(path.join(configDir, 'grok-usage.json'), JSON.stringify({ version: 1, accounts: {
  x1: { lastTurnAtMs: Date.parse('2026-11-11T09:00:00Z'), lastError: null, cooldownUntilMs: null, down: false, today: { inputTokens: 0, outputTokens: 0, turns: 0, day: '2026-11-11' },
    billing: { usedPct: 43, windowStart: '2026-11-08T15:00:00.000Z', windowEnd: '2026-11-15T15:00:00.000Z', tier: 'SuperGrok Heavy', fetchedAt: '2026-11-11T09:00:00.000Z', periodType: 'WEEKLY' } },
  x2: { lastTurnAtMs: Date.parse('2026-11-11T09:30:00Z'), lastError: null, cooldownUntilMs: null, down: false, today: { inputTokens: 0, outputTokens: 0, turns: 0, day: '2026-11-11' },
    billing: { usedPct: 6, windowStart: '2026-11-10T15:00:00.000Z', windowEnd: '2026-11-17T15:00:00.000Z', tier: 'SuperGrok Heavy', fetchedAt: '2026-11-11T09:30:00.000Z', periodType: 'WEEKLY' } },
} }));

const log = (line: string) => console.error(line);
// Account discovery exactly as the server does it with no accounts.json (env: DECK_RETIRED_ACCOUNTS when set).
const registry = loadAccountRegistry({ configDir, homeDir: home, log, env: process.env } as Parameters<typeof loadAccountRegistry>[0]);
const usage = new UsageService({ mode: 'cli', accounts: registry, deckUrl: 'http://127.0.0.1:1', fetchFn: async () => { throw new Error('preview: network disabled'); }, log });
// Claude: A read 13 min ago (94% left), B 52% left (3 days), C's last numbers from before it was cancelled.
usage.applyCliPoll('a', { weekly: { usedPct: 6, resetsAt: iso(4 * 24 + 5) }, fable: { usedPct: 3, resetsAt: iso(4 * 24 + 5) } }, now - 13 * 60_000);
usage.applyCliPoll('b', { weekly: { usedPct: 48, resetsAt: iso(3 * 24 + 2) }, fable: { usedPct: 40, resetsAt: iso(3 * 24 + 2) } }, now - 4 * 60_000);
usage.applyCliPoll('c', { weekly: { usedPct: 20, resetsAt: iso(5 * 24) } }, now - 6 * 60_000);
usage.applyGptLive({ weekly: { usedPct: 23, resetsAt: iso(2 * 24 + 6) }, fiveHour: { usedPct: 0, resetsAt: iso(3) } }, now - 60_000);
// Gemini: g1 read just now (full), g2 logged out — fed for every seat the code still knows.
const gem: Record<string, GeminiUsage> = {
  g1: { status: 'ok', fetchedAt: iso(-0.05), loggedIn: true, buckets: [{ name: 'Gemini · 주간', usedPct: 0, resetsAt: iso(6 * 24) }], error: null },
  g2: { status: 'down', fetchedAt: null, loggedIn: false, buckets: [], error: 'Gemini 로그인 필요' },
};
for (const a of GEMINI_ACCOUNTS) usage.applyGemini(a, gem[a]!);
const grokUsage = new GrokUsageTracker({ file: path.join(configDir, 'grok-usage.json'), usage, log });
grokUsage.noteLoggedIn?.('x2', true);

const bootstrap = () => ({ usage: usage.snapshot(), projects: [], pins: [], desktop: [], sessionIcons: {} });
const json = (res: http.ServerResponse, code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  if (url.pathname.startsWith('/api/')) {
    req.resume();
    if (url.pathname === '/api/diag') { res.writeHead(204); res.end(); return; }
    if (req.method !== 'GET') { json(res, 405, { error: 'read-only preview' }); return; }
    if (url.pathname === '/api/me') { json(res, 200, { ok: true }); return; }
    if (url.pathname === '/api/setup') { json(res, 200, { engines: [], claudeProfiles: [], geminiSeats: [], addresses: [], needed: false, supervised: false, restartNeeded: false, accountsFile: false, checkedAt: new Date().toISOString() }); return; }
    if (url.pathname === '/api/build') { json(res, 200, { build: null }); return; }
    if (url.pathname === '/api/bootstrap' || url.pathname === '/api/sessions') { json(res, 200, bootstrap()); return; }
    if (url.pathname === '/api/usage') { json(res, 200, usage.snapshot()); return; }
    if (url.pathname === '/api/hub/status') { json(res, 200, { generatedAt: new Date().toISOString(), modes: [], alerts: [], sources: [] }); return; }
    json(res, 404, { error: 'not in preview' }); return;
  }
  const file = path.resolve(uiDir, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
  if (!file.startsWith(uiDir + path.sep)) { json(res, 403, {}); return; }
  try { const body = await fs.readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }); res.end(body); }
  catch { const body = await fs.readFile(path.join(uiDir, 'index.html')); res.writeHead(200, { 'content-type': 'text/html' }); res.end(body); }
});
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws') { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const send = (msg: ServerMessage) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
    send({ type: 'hello', ...bootstrap(), running: [], activity: [], codex: { available: true }, grok: { bin: true }, features: ['accounts', 'authLogin'], accounts: accountInfos(registry), build: null } as unknown as ServerMessage);
    ws.on('error', () => {});
    ws.on('message', () => {});
  });
});
const close = () => { for (const ws of wss.clients) ws.terminate(); wss.close(); server.closeAllConnections(); server.close(); };
process.once('SIGTERM', close); process.once('SIGINT', close);
await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
fsSync.writeFileSync(path.join(dir, 'preview.pid'), String(process.pid));
console.log(JSON.stringify({ ready: true, url: `http://127.0.0.1:${port}`, accounts: registry.list(), all: registry.all(), gemini: GEMINI_ACCOUNTS }));
