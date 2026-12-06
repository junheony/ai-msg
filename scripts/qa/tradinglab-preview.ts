/**
 * Trading × Lab merge: isolated, read-only preview host for the trading and 연구소 tab shots.
 * Run: TL_PORT=9393 node --import tsx scripts/qa/tradinglab-preview.ts   (9380–9399 only; never 9320)
 * Data: the frozen hub snapshot (STATUS_JSON, default ../msg-hub-design/.demo/status.json) with the trading mode
 * replaced by the live collector (`collectTrading` over the production read-only deps: GETs to the local bots and
 * file reads, nothing else), the production lab-summary and SR services, and the 연구소 frame through the production
 * GET-only relay. Every non-GET is refused with 405 before any route. No runner, no controls, no writes.
 * Answers /api/me with preview 'brief9-read-only' so scripts/qa/brief21-capture.mjs shoots it unchanged.
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAuthed, loadOrCreateToken } from '../../src/server/auth';
import type { HubMode, HubStatus } from '../../src/shared/hub-types';
import { liveHubDeps } from '../../src/server/hub/status';
import { collectTrading } from '../../src/server/hub/trading';
import { LAB_PREFIX, createLabService, fetchLabJson, serveLab } from '../../src/server/hub/lab';
import { SR_PREFIX, createSrService, fetchSrJson, serveSr } from '../../src/server/hub/sr';
import { DEFAULT_SR_LOOP_DIR, DEFAULT_SR_OPS_DIR, SR_PAPER_PREFIX, createSrPaperService, serveSrPaper } from '../../src/server/hub/srPaper';
import { isLabEmbedPath, relayLabRequest } from '../../src/server/hub/labEmbed';
import { usageFixture } from './usage-fixture';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.env.TL_PORT ?? 9393);
if (!Number.isInteger(port) || port < 9380 || port > 9399) throw new Error('TL_PORT must be a free port in 9380–9399 (not a live service)');
const origin = `http://127.0.0.1:${port}`;
const uiDir = path.resolve(process.env.DIST ?? path.join(repo, 'dist/ui'));
const statusFile = path.resolve(process.env.STATUS_JSON ?? path.join(repo, '../msg-hub-design/.demo/status.json'));
await fs.access(path.join(uiDir, 'index.html'));
const status = JSON.parse(await fs.readFile(statusFile, 'utf8')) as HubStatus;

const deps = liveHubDeps({ home: os.homedir(), host: os.hostname(), self: () => ({ uptimeMs: process.uptime() * 1000, sessions: 0, activeTurns: 0 }) });
let trading: { at: number; mode: HubMode } | null = null;
async function liveTrading(): Promise<HubMode> {
  if (!trading || Date.now() - trading.at > 15_000) trading = { at: Date.now(), mode: await collectTrading(deps) };
  return trading.mode;
}
const lab = createLabService({ fetchJson: fetchLabJson });
const sr = createSrService({ fetchJson: fetchSrJson });
const srPaper = createSrPaperService({ loopDir: process.env.SR_LOOP_DIR ?? DEFAULT_SR_LOOP_DIR(os.homedir()), opsDir: process.env.SR_OPS_DIR ?? DEFAULT_SR_OPS_DIR(os.homedir()) });

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-tradinglab-qa-'));
await fs.chmod(dir, 0o700);
const tokenFile = path.join(dir, 'token');
const token = await loadOrCreateToken(tokenFile);
const bootstrap = { usage: usageFixture, projects: [], pins: [], desktop: [], sessionIcons: {} };

const json = (res: http.ServerResponse, code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', origin);
  if (req.method !== 'GET') { req.resume(); json(res, 405, { error: 'read-only preview' }); return; }
  if (isLabEmbedPath(url.pathname)) { await relayLabRequest(req, res, url); return; }
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/me') { json(res, 200, { ok: true, preview: 'brief9-read-only', mainId: null }); return; }
    if (!isAuthed(req.headers.cookie, token)) { json(res, 401, { error: 'unauthorized' }); return; }
    if (url.pathname === '/api/build') { json(res, 200, { build: null }); return; }
    if (url.pathname === '/api/bootstrap' || url.pathname === '/api/sessions') { json(res, 200, bootstrap); return; }
    if (url.pathname === '/api/usage') { json(res, 200, usageFixture); return; }
    if (url.pathname === LAB_PREFIX) { await serveLab(lab, req.method, res); return; }
    if (url.pathname === SR_PAPER_PREFIX) { await serveSrPaper(srPaper, req.method, res); return; }
    if (url.pathname === SR_PREFIX) { await serveSr(sr, url, req.method, res); return; }
    if (url.pathname === '/api/hub/status') {
      const t = await liveTrading();
      json(res, 200, { ...status, generatedAt: new Date().toISOString(), modes: status.modes.map((m) => (m.id === 'trading' ? t : m)) });
      return;
    }
    json(res, 404, { error: 'not in preview' }); return;
  }
  const file = path.resolve(uiDir, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
  if (!file.startsWith(uiDir + path.sep)) { json(res, 403, {}); return; }
  try { const body = await fs.readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }); res.end(body); }
  catch { const body = await fs.readFile(path.join(uiDir, 'index.html')); res.writeHead(200, { 'content-type': 'text/html' }); res.end(body); }
});
const close = async () => { server.closeAllConnections(); server.close(); await fs.rm(dir, { recursive: true, force: true }); };
process.once('SIGTERM', () => void close()); process.once('SIGINT', () => void close());
await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
console.log(JSON.stringify({ ready: true, origin, tokenFile, uiDir }));
