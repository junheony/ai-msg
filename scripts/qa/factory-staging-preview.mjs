/**
 * Serve the factory staging preview with a copy of the REAL ~/shorts_status data on 127.0.0.1:FB_PORT (default 9457; never 9320).
 * GET only; the page's actions are stubs, so nothing reaches ai-msg or factory_blockers.py.
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.FB_PORT ?? 9457);
if (!Number.isInteger(port) || [9320, 9377, 9310].includes(port) || port < 9400 || port > 9499) {
  throw new Error('FB_PORT must be a free port in 9400-9499 (not a live service)');
}
const home = process.env.HOME || os.homedir();
const dir = path.join(home, 'shorts_status');
const read = async (name) => {
  try { return await fs.readFile(path.join(dir, name), 'utf8'); }
  catch { return null; }
};
const [status, channels, history, ledger] = await Promise.all([
  read('status.json'),
  read('channels.json'),
  read('history.jsonl'),
  read('reference_ledger.json'),
]);
if (!status) throw new Error('missing ~/shorts_status/status.json');
const now = Date.now();
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-factory-staging-'));
await build({
  entryPoints: [path.join(here, 'factory-staging-preview.tsx')],
  bundle: true, outdir: out, format: 'esm', jsx: 'automatic', minify: false, logLevel: 'warning',
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file', '.png': 'file' },
  define: {
    'process.env.NODE_ENV': '"production"',
    'import.meta.env.PROD': 'false',
    '__XP_STATUS__': JSON.stringify(status),
    '__XP_CHANNELS__': JSON.stringify(channels ?? '{}'),
    '__XP_HISTORY__': JSON.stringify(history ?? ''),
    '__XP_LEDGER__': JSON.stringify(ledger ?? '{}'),
    '__XP_NOW__': String(now),
  },
});
await fs.writeFile(path.join(out, 'index.html'),
  '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/factory-staging-preview.css"><title>공장 막힌 작업 스테이징</title></head><body><div id="root"></div><script type="module" src="/factory-staging-preview.js"></script></body></html>');
try {
  const fb = JSON.parse(status)?.factory_blockers;
  console.log(JSON.stringify({ now, counts: fb?.counts, updated: fb?.updated_at }));
} catch {}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.resolve(out, rel);
  if (!file.startsWith(out + path.sep)) { res.writeHead(404).end(); return; }
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'x-preview': 'factory-staging' }).end(body);
  } catch { res.writeHead(404).end(); }
});
server.listen(port, '127.0.0.1', () => console.log(`factory staging http://127.0.0.1:${port}/ (pid ${process.pid})`));
const stop = () => server.close(() => fs.rm(out, { recursive: true, force: true }).then(() => process.exit(0)));
process.on('SIGTERM', stop); process.on('SIGINT', stop);
