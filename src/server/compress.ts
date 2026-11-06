import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

/**
 * BRIEF21: what goes over the wire, smaller. The UI's JS/CSS and the hub's status JSON are text that shrinks 4–8×, and the
 * owner opens the hub over Tailscale on a phone, so the bytes are the wait. Brotli when the browser offers it, else gzip.
 * Static files are compressed once per (file, mtime, size) and kept in a bounded memory cache; JSON is compressed per
 * response at a fast level. Already-compressed formats (woff2, png) and small bodies go as they are.
 */
export type Encoding = 'br' | 'gzip';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** Bodies below this are not worth a compression header (one TCP packet either way). */
export const MIN_COMPRESS_BYTES = 1024;
const COMPRESSIBLE_EXT = new Set(['.js', '.mjs', '.css', '.html', '.svg', '.json', '.webmanifest', '.map', '.txt']);

/** The encoding to answer with for this `accept-encoding`, or null for identity. `q=0` refuses. */
export function pickEncoding(header: string | string[] | undefined): Encoding | null {
  const raw = Array.isArray(header) ? header.join(',') : header ?? '';
  const offered = new Map<string, number>();
  for (const part of raw.split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (!name) continue;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    offered.set(name, q ? Number(q.slice(2)) || 0 : 1);
  }
  const ok = (n: string) => (offered.get(n) ?? offered.get('*') ?? 0) > 0;
  if (ok('br')) return 'br';
  if (ok('gzip')) return 'gzip';
  return null;
}

export const isCompressibleFile = (file: string): boolean => COMPRESSIBLE_EXT.has(path.extname(file).toLowerCase());

/** Vite's content-hashed output (`assets/main-Bd4y5qBU.js`): the bytes never change under that name. */
export const isHashedAsset = (rel: string): boolean => /^assets[/\\][^/\\]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/i.test(rel);

async function encode(buf: Buffer, enc: Encoding, level: 'fast' | 'max'): Promise<Buffer> {
  if (enc === 'gzip') return gzip(buf, { level: level === 'max' ? 9 : 6 });
  return brotli(buf, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: level === 'max' ? 10 : 4,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
    },
  });
}

/** Compressed static bodies, oldest dropped first once the budget is spent. */
const STATIC_BUDGET = 48 * 1024 * 1024;
const staticCache = new Map<string, Promise<Buffer>>();
const staticSizes = new Map<string, number>();
let staticBytes = 0;

/**
 * The file's bytes in `enc`, compressed once per (file, mtime, size). A concurrent second ask waits on the first.
 * A failed read is not cached.
 */
export function compressedFile(file: string, st: { mtimeMs: number; size: number }, enc: Encoding): Promise<Buffer> {
  const key = `${enc}:${st.mtimeMs}:${st.size}:${file}`;
  const hit = staticCache.get(key);
  if (hit) { staticCache.delete(key); staticCache.set(key, hit); return hit; }
  const job = fs.promises.readFile(file).then((buf) => encode(buf, enc, 'max'));
  staticCache.set(key, job);
  job.then(
    (out) => {
      if (staticCache.get(key) !== job) return;
      staticSizes.set(key, out.length);
      staticBytes += out.length;
      for (const k of staticCache.keys()) {
        if (staticBytes <= STATIC_BUDGET) break;
        if (k === key) continue;
        staticBytes -= staticSizes.get(k) ?? 0;
        staticSizes.delete(k);
        staticCache.delete(k);
      }
    },
    () => { if (staticCache.get(key) === job) staticCache.delete(key); },
  );
  return job;
}

/** For tests: forget every cached body. */
export function clearCompressedFiles(): void { staticCache.clear(); staticSizes.clear(); staticBytes = 0; }

/**
 * A JSON response, compressed when the client allows it and the body is big enough to matter. Same headers as the
 * plain path (`no-store` unless overridden), plus `vary: accept-encoding`.
 */
export async function sendJson(req: http.IncomingMessage, res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): Promise<void> {
  const text = Buffer.from(JSON.stringify(body), 'utf8');
  const enc = text.length >= MIN_COMPRESS_BYTES ? pickEncoding(req.headers['accept-encoding']) : null;
  const base = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'accept-encoding', ...headers };
  if (!enc) { res.writeHead(status, { ...base, 'content-length': String(text.length) }); res.end(text); return; }
  const out = await encode(text, enc, 'fast');
  res.writeHead(status, { ...base, 'content-encoding': enc, 'content-length': String(out.length) });
  res.end(out);
}
