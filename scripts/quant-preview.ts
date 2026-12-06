/** Isolated QUANT preview: built UI, one snapshot GET, one status file, no trading controls. */
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { collectQuant } from '../src/server/hub/quant';
import { useTitleStore } from '../src/server/hub/quantAgents';
import { stripSecrets, type HubDeps } from '../src/server/hub/shared';
import type { HubStatus } from '../src/shared/hub-types';
import type { ServerMessage } from '../src/shared/protocol';

export const SNAPSHOT_URL = 'http://127.0.0.1:8810/api/snapshot.json';
export const STATUS_REL = 'quant-status/status.json';
export function previewPort(value: string | undefined): number {
  const port = Number(value ?? 9395);
  if (!Number.isInteger(port) || port < 9391 || port > 9399) throw new Error('QUANT_PREVIEW_PORT must be in 9391–9399');
  return port;
}

/** Explicit capability list: never construct production dependencies that can run commands or read other files. */
export function previewDeps(home: string, startedAt: number, reads: Set<string>, fetcher: typeof fetch = fetch): HubDeps {
  const statusFile = path.resolve(home, STATUS_REL);
  // Defense in depth: the agent title helper has its own persistence outside HubDeps.
  useTitleStore(home, { load: async () => ({}), keep: () => {}, flush: async () => {} });
  const unavailable = async () => null;
  return {
    home, host: 'QUANT preview', now: Date.now,
    self: () => ({ uptimeMs: Date.now() - startedAt, sessions: null, activeTurns: null }),
    fetchJson: async (url, timeoutMs) => {
      if (url !== SNAPSHOT_URL) throw new Error('Preview blocked a non-allowlisted upstream');
      reads.add(url);
      const response = await fetcher(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    },
    readText: async (file) => {
      if (path.resolve(file) !== statusFile) return null;
      try {
        // A status-file symlink must not become a way to read arbitrary local files.
        if (await fs.realpath(statusFile) !== statusFile) return null;
        const stat = await fs.stat(statusFile);
        if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return null;
        return await fs.readFile(statusFile, 'utf8');
      } catch { return null; }
    },
    latestRender: unavailable, countEntries: unavailable, gitLastCommit: unavailable,
    readTail: unavailable, listDir: unavailable, fileMtime: unavailable, fileSize: unavailable,
    fileSha256: unavailable, systemdShow: unavailable,
    // No exec capability, SQLite access, filesystem watcher, real sessions or service probes.
  };
}

const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
export function requestPolicy(method: string | undefined, host: string | undefined, origin: string | undefined, port: number): 200 | 403 | 405 {
  if (host !== `127.0.0.1:${port}` || (origin !== undefined && origin !== `http://127.0.0.1:${port}`)) return 403;
  return method === 'GET' || method === 'HEAD' ? 200 : 405;
}
export async function staticFile(uiDir: string, pathname: string): Promise<string | null> {
  try {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1);
    const file = path.resolve(uiDir, rel);
    if (!file.startsWith(uiDir + path.sep) || !types[path.extname(file)]) return null;
    const real = await fs.realpath(file);
    if (!real.startsWith(await fs.realpath(uiDir) + path.sep) || !types[path.extname(real)]) return null;
    return (await fs.stat(real)).isFile() ? real : null;
  } catch { return null; }
}

export async function startPreview(): Promise<http.Server> {
  const repo = fileURLToPath(new URL('../', import.meta.url));
  const uiDir = path.join(repo, 'dist/ui');
  const port = previewPort(process.env.QUANT_PREVIEW_PORT);
  const origin = `http://127.0.0.1:${port}`;
  await fs.access(path.join(uiDir, 'index.html'));
  const startedAt = Date.now();
  const upstreamReads = new Set<string>();
  const deps = previewDeps(os.homedir(), startedAt, upstreamReads);
  let cached: { at: number; value: HubStatus } | null = null;
  let inflight: Promise<HubStatus> | null = null;
  function status(): Promise<HubStatus> {
    if (cached && Date.now() - cached.at < 15_000) return Promise.resolve(cached.value);
    return inflight ??= collectQuant(deps).then(mode => {
      const value = stripSecrets({ modes: [mode], host: deps.host, generated_at: new Date().toISOString() });
      cached = { at: Date.now(), value };
      return value;
    }).finally(() => { inflight = null; });
  }
  const hello: Extract<ServerMessage, { type: 'hello' }> = {
    type: 'hello', usage: { generatedAt: new Date().toISOString(), deckReachable: false, accounts: {}, usageSource: 'none', usageMode: 'cli' },
    projects: [], pins: [], desktop: [], running: [], activity: [], sessionIcons: {},
    codex: { available: false }, features: ['accounts'], accounts: [], build: null,
  };
  function json(res: http.ServerResponse, code: number, body: unknown, head = false) {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(head ? undefined : JSON.stringify(body));
  }
  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const head = req.method === 'HEAD';
    const policy = requestPolicy(req.method, req.headers.host, req.headers.origin, port);
    if (policy !== 200) { req.resume(); return json(res, policy, { error: policy === 403 ? 'loopback preview only' : 'read-only preview' }, head); }
    const pathname = new URL(req.url ?? '/', origin).pathname;
    if (pathname === '/api/me') return json(res, 200, { ok: true, preview: 'quant-live-read-only' }, head);
    if (pathname === '/api/build') return json(res, 200, { build: null }, head);
    if (pathname === '/api/hub/status') return json(res, 200, await status(), head);
    if (pathname === '/api/quant-preview/manifest') return json(res, 200, {
      preview: 'quant-live-read-only', ui: 'dist/ui/index.html', modes: ['quant'],
      shell: 'empty fixture; no real sessions/accounts', upstreamReads: [...upstreamReads],
      allowedLocalData: [STATUS_REL], unavailable: ['other local data', 'service probes', 'commands'], startedAt,
    }, head);
    if (pathname === '/api/usage') return json(res, 200, hello.usage, head);
    if (pathname === '/api/sessions') return json(res, 200, { projects: [], pins: [], desktop: [] }, head);
    if (pathname.startsWith('/api/') || pathname.startsWith('/hub/')) return json(res, 404, { error: 'route outside QUANT preview' }, head);
    const file = await staticFile(uiDir, pathname);
    if (!file) return json(res, 404, { error: 'not found' }, head);
    const st = await fs.stat(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)]!, 'content-length': String(st.size), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    if (head) res.end(); else createReadStream(file).pipe(res);
  }
  const server = http.createServer((req, res) => { void handle(req, res).catch(() => { if (!res.headersSent) json(res, 500, { error: 'preview request failed' }); else res.end(); }); });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (req.method !== 'GET' || req.url !== '/ws' || requestPolicy(req.method, req.headers.host, req.headers.origin, port) !== 200 || req.headers.origin !== origin) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      ws.on('error', () => {});
      ws.send(JSON.stringify(hello));
      // No message handler: incoming messages cannot start turns or mutate state.
    });
  });
  function close() { for (const ws of wss.clients) ws.terminate(); wss.close(); server.closeAllConnections(); server.close(); }
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  console.log(`QUANT preview ready: ${origin}/?hub=quant (read-only; PID ${process.pid})`);
  return server;
}

// Importing the policy helpers in tests must never open a listening socket.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await startPreview().catch(() => { console.error('QUANT preview failed: check the build and availability of its isolated port'); process.exitCode = 1; });
}
