/**
 * BRIEF_CROSSPOST: bundles crosspost-preview.tsx and serves it read-only on 127.0.0.1:XP_PORT (default 9455; never 9320).
 * Static files only — no /api route exists here, so nothing can reach a runner. Stop with Ctrl-C / SIGTERM.
 * Then: node scripts/qa/crosspost-capture.mjs <outDir>
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.XP_PORT ?? 9455);
if (!Number.isInteger(port) || [9320, 9377, 9310].includes(port) || port < 9400 || port > 9499) throw new Error('XP_PORT must be a free port in 9400–9499 (not a live service)');
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-crosspost-preview-'));
await build({
  entryPoints: [path.join(here, 'crosspost-preview.tsx')], bundle: true, outdir: out, format: 'esm', jsx: 'automatic', minify: false, logLevel: 'warning',
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file', '.png': 'file' }, define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.PROD': 'false' },
});
await fs.writeFile(path.join(out, 'index.html'), '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/crosspost-preview.css"><title>크로스포스팅 미리보기</title></head><body><div id="root"></div><script type="module" src="/crosspost-preview.js"></script></body></html>');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.resolve(out, rel);
  if (!file.startsWith(out + path.sep)) { res.writeHead(404).end(); return; }
  try { const body = await fs.readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'x-preview': 'crosspost' }).end(body); } catch { res.writeHead(404).end(); }
});
server.listen(port, '127.0.0.1', () => console.log(`crosspost preview http://127.0.0.1:${port}/ (pid ${process.pid})`));
const stop = () => server.close(() => fs.rm(out, { recursive: true, force: true }).then(() => process.exit(0)));
process.on('SIGTERM', stop); process.on('SIGINT', stop);
