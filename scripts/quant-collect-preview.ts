/**
 * Isolated QUANT preview with the 「오더북 수집」 block: same guard rails as quant-preview.ts (loopback, GET only, one allowlisted
 * snapshot GET), plus read-only access to exactly the Quant files the block uses and the infra board merge. Port 9391–9399.
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { collectQuant } from '../src/server/hub/quant';
import { createInfraHealthService, DEFAULT_INFRA_OWN_FILE, DEFAULT_INFRA_QUANT_DIR } from '../src/server/hub/infraHealth';
import { QC_OFFLOAD_FILE, QC_QUALITY_FILE, QC_STATUS_FILE } from '../src/server/hub/quantCollect';
import { QR_CARDS_FILE } from '../src/server/hub/quantResearchCards';
import { QUANT_COLLECTORS_FILE } from '../src/server/hub/quantStatus';
import { stripSecrets, type HubDeps } from '../src/server/hub/shared';
import type { ServerMessage } from '../src/shared/protocol';
import { previewDeps, previewPort, requestPolicy, staticFile } from './quant-preview';

const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const home = os.homedir();
const allowed = new Set([QC_QUALITY_FILE, QC_STATUS_FILE, QC_OFFLOAD_FILE, QUANT_COLLECTORS_FILE, QR_CARDS_FILE].map((r) => path.resolve(home, r)));
const repo = fileURLToPath(new URL('../', import.meta.url));
const researchFile = path.resolve(home, QR_CARDS_FILE);
const researchFixture = path.join(repo, 'docs/quant-research-cards.example.json');
const base = previewDeps(home, Date.now(), new Set());
const deps: HubDeps = {
  ...base,
  readText: async (file) => {
    const f = path.resolve(file);
    if (!allowed.has(f)) return null;
    if (f === researchFile) {
      try {
        if (await fs.realpath(f) !== f) return null;
        const st = await fs.stat(f);
        if (!st.isFile() || st.size > 4 * 1024 * 1024) return null;
        return await fs.readFile(f, 'utf8');
      } catch {
        // Live file is usually absent until Quant writes it; preview shows the example card only. Never writes to quant-status.
        return await fs.readFile(researchFixture, 'utf8');
      }
    }
    try { if (await fs.realpath(f) !== f) return null; const st = await fs.stat(f); if (!st.isFile() || st.size > 4 * 1024 * 1024) return null; return await fs.readFile(f, 'utf8'); } catch { return null; }
  },
  fileMtime: async (file) => { const f = path.resolve(file); if (!allowed.has(f)) return null; try { return (await fs.stat(f)).mtimeMs; } catch { return null; } },
};
const infra = createInfraHealthService({ ownFile: DEFAULT_INFRA_OWN_FILE(home), quantDir: DEFAULT_INFRA_QUANT_DIR(home) });
const uiDir = path.join(repo, 'dist/ui');
const port = previewPort(process.env.QUANT_PREVIEW_PORT ?? '9396');
const origin = `http://127.0.0.1:${port}`;
const hello: Extract<ServerMessage, { type: 'hello' }> = {
  type: 'hello', usage: { generatedAt: new Date().toISOString(), deckReachable: false, accounts: {}, usageSource: 'none', usageMode: 'cli' },
  projects: [], pins: [], desktop: [], running: [], activity: [], sessionIcons: {}, codex: { available: false }, features: ['accounts'], accounts: [], build: null,
};
const json = (res: http.ServerResponse, code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const server = http.createServer((req, res) => { void (async () => {
  const policy = requestPolicy(req.method, req.headers.host, req.headers.origin, port);
  if (policy !== 200) { req.resume(); return json(res, policy, { error: 'loopback read-only preview' }); }
  const p = new URL(req.url ?? '/', origin).pathname;
  if (p === '/api/me') return json(res, 200, { ok: true, preview: 'quant-collect' });
  if (p === '/api/build') return json(res, 200, { build: null });
  if (p === '/api/hub/status') { const mode = await collectQuant(deps); return json(res, 200, stripSecrets({ modes: [mode], host: deps.host, generated_at: new Date().toISOString() })); }
  if (p === '/api/hub/infra') return json(res, 200, stripSecrets(await infra.get()));
  if (p === '/api/usage') return json(res, 200, hello.usage);
  if (p === '/api/sessions') return json(res, 200, { projects: [], pins: [], desktop: [] });
  if (p.startsWith('/api/') || p.startsWith('/hub/')) return json(res, 404, { error: 'outside preview' });
  const file = await staticFile(uiDir, p);
  if (!file) return json(res, 404, { error: 'not found' });
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(file).pipe(res);
})().catch(() => { if (!res.headersSent) json(res, 500, { error: 'preview failed' }); else res.end(); }); });
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws' || req.headers.origin !== origin) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  wss.handleUpgrade(req, socket, head, (ws) => { ws.on('error', () => {}); ws.send(JSON.stringify(hello)); });
});
server.listen(port, '127.0.0.1', () => console.log(`QUANT collect preview ${origin} (read-only, pid ${process.pid})`));
