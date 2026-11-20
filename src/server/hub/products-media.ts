/**
 * 라이브 프로덕트 · each product's face: its logo (the public site's apple-touch-icon / icon link / favicon) and a small
 * picture of its first screen, cached under ~/.msg/products-media/<slug>/ and served same-origin at
 * /api/hub/products/media/<slug>/{logo,thumb}. Only images are kept (no cookies, headers or page text).
 *
 * Every fetch is a GET with a short timeout and a size cap, no cookie or auth header, redirects followed only on the
 * same host. The picture is taken by Playwright when it is installed (navigation to another host and every non-GET
 * request are aborted); without it there is no picture, never a made-up one. The board never waits on any of this:
 * `urls()` only reads the cache and starts a background refresh when an entry is missing or older than the TTL.
 */
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FetchLike } from './products';

export const MEDIA_PREFIX = '/api/hub/products/media/';
export type MediaKind = 'logo' | 'thumb';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PAGE_BYTES = 256_000;
const IMAGE_BYTES = 600_000;
const FETCH_TIMEOUT_MS = 5_000;
const SHOT_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;
export const MEDIA_TTL_MS = 6 * 3600_000;
/** a failed fetch is tried again sooner than a good one */
const MISS_TTL_MS = 30 * 60_000;
export const DEFAULT_PLAYWRIGHT = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';

export const mediaRoot = (home: string = os.homedir()): string => process.env.MSG_PRODUCTS_MEDIA_DIR ?? path.join(home, '.msg', 'products-media');

interface Meta { at: string; type: string | null; why?: string }

/** One GET: same-host redirects only, one deadline, a byte cap, no credentials. null on any failure. */
export async function safeGet(url: string, fetchImpl: FetchLike, maxBytes: number, accept: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<{ type: string; body: Buffer; url: string } | null> {
  let current: URL;
  try { current = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(current.protocol)) return null;
  const host = current.host;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetchImpl(current.toString(), { method: 'GET', redirect: 'manual', credentials: 'omit', signal, headers: { accept, 'user-agent': 'ai-msg-products-board' } });
      if (res.status >= 300 && res.status < 400) {
        res.body?.cancel().catch(() => {});
        let next: URL | null = null;
        try { const loc = res.headers.get('location'); next = loc ? new URL(loc, current) : null; } catch { next = null; }
        if (!next || next.host !== host || !/^https?:$/.test(next.protocol)) return null;
        current = next;
        continue;
      }
      if (res.status !== 200 || !res.body) { res.body?.cancel().catch(() => {}); return null; }
      const declared = Number(res.headers.get('content-length') ?? '0');
      if (declared > maxBytes) { res.body.cancel().catch(() => {}); return null; }
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = []; let n = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          n += value.byteLength;
          if (n > maxBytes) return null;
          chunks.push(value);
        }
      } finally { reader.cancel().catch(() => {}); }
      return { type: (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase(), body: Buffer.concat(chunks), url: current.toString() };
    }
    return null;
  } catch { return null; }
}

/** The image type the bytes themselves say (the header is not trusted), or null when they are not an image. */
export function sniffImage(b: Buffer): string | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  const head = b.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/.test(head)) return 'image/svg+xml';
  return null;
}

/** The page's icon links, best first: apple-touch-icon, then the largest declared icon, then /favicon.ico. Same host only. */
export function iconCandidates(html: string, pageUrl: string): string[] {
  const base = new URL(pageUrl);
  const found: { href: string; score: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(2).find((v) => v !== undefined) ?? null;
    const rel = (attr('rel') ?? '').toLowerCase();
    const href = attr('href');
    if (!href || !/\b(icon|apple-touch-icon)\b/.test(rel) || /mask-icon/.test(rel)) continue;
    const size = Math.max(0, ...(attr('sizes') ?? '').split(/\s+/).map((s) => Number(/^(\d+)x\d+$/i.exec(s)?.[1] ?? 0)));
    found.push({ href, score: (rel.includes('apple-touch-icon') ? 1000 : 0) + (size || 32) });
  }
  const out: string[] = [];
  for (const href of [...found.sort((a, b) => b.score - a.score).map((f) => f.href), '/apple-touch-icon.png', '/favicon.ico']) {
    try {
      const u = new URL(href.replace(/&amp;/g, '&'), base);
      if (u.host === base.host && /^https?:$/.test(u.protocol) && !out.includes(u.toString())) out.push(u.toString());
    } catch { /* a broken href is skipped */ }
  }
  return out;
}

/** The site's logo bytes, or why there are none. */
export async function fetchLogo(siteUrl: string, fetchImpl: FetchLike = fetch): Promise<{ type: string; body: Buffer } | { why: string }> {
  const page = await safeGet(siteUrl, fetchImpl, PAGE_BYTES, 'text/html');
  const candidates = page ? iconCandidates(page.body.toString('utf8'), page.url) : iconCandidates('', siteUrl);
  for (const c of candidates) {
    const got = await safeGet(c, fetchImpl, IMAGE_BYTES, 'image/*');
    const type = got ? sniffImage(got.body) : null;
    if (got && type) return { type, body: got.body };
  }
  return { why: page ? '아이콘 링크에서 이미지를 받지 못함' : '사이트 첫 페이지를 받지 못함' };
}

export type Capture = (url: string) => Promise<Buffer | null>;

/** A 320×200 JPEG of the first screen (a 1280×800 page at ¼ scale, shown at 160×100). null without Playwright or on failure. */
export function playwrightCapture(modulePath: string | null = process.env.MSG_PLAYWRIGHT ?? DEFAULT_PLAYWRIGHT): Capture {
  return async (url) => {
    if (!modulePath || !existsSync(modulePath)) return null;
    let host: string;
    try { host = new URL(url).host; } catch { return null; }
    let browser: { close(): Promise<void>; newContext(o: object): Promise<any> } | null = null;
    try {
      const { chromium } = await import(pathToFileURL(modulePath).href);
      browser = await chromium.launch({ timeout: SHOT_TIMEOUT_MS });
      const ctx = await browser!.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.25, colorScheme: 'dark', serviceWorkers: 'block', acceptDownloads: false });
      const page = await ctx.newPage();
      await page.route('**/*', (route: any) => {
        const r = route.request();
        if (r.method() !== 'GET') return route.abort();
        if (r.isNavigationRequest() && r.frame() === page.mainFrame()) {
          try { if (new URL(r.url()).host !== host) return route.abort(); } catch { return route.abort(); }
        }
        return route.continue();
      });
      await page.goto(url, { waitUntil: 'load', timeout: SHOT_TIMEOUT_MS });
      await page.waitForTimeout(1500);
      if (new URL(page.url()).host !== host) return null;
      const shot: Buffer = await page.screenshot({ type: 'jpeg', quality: 82 });
      return shot.length <= IMAGE_BYTES ? shot : null;
    } catch { return null; }
    finally { await browser?.close().catch(() => {}); }
  };
}

export interface ProductsMedia {
  /** the cached URLs now (fs reads only); a missing or old entry starts one background refresh */
  urls(slug: string, siteUrl: string | null): Promise<{ logo: string | null; thumb: string | null }>;
  /** fetch both again now (the job's pre-fill and the background refresh) */
  refresh(slug: string, siteUrl: string): Promise<{ logo: boolean; thumb: boolean }>;
  serve(pathname: string, method: string | undefined, res: ServerResponse): Promise<void>;
}

export interface MediaDeps { root: string; fetch?: FetchLike; capture?: Capture; now?: () => number; ttlMs?: number }

export function createProductsMedia(d: MediaDeps): ProductsMedia {
  const now = d.now ?? Date.now;
  const ttl = d.ttlMs ?? MEDIA_TTL_MS;
  const capture = d.capture ?? playwrightCapture();
  const inflight = new Map<string, Promise<{ logo: boolean; thumb: boolean }>>();
  // one refresh at a time, so three products never start three browsers together
  let chain: Promise<unknown> = Promise.resolve();
  const dir = (slug: string) => path.join(d.root, slug);
  const readMeta = async (slug: string, kind: MediaKind): Promise<Meta | null> => {
    try { return JSON.parse(await fs.readFile(path.join(dir(slug), `${kind}.json`), 'utf8')) as Meta; } catch { return null; }
  };
  const write = async (slug: string, kind: MediaKind, body: Buffer | null, meta: Meta) => {
    await fs.mkdir(dir(slug), { recursive: true, mode: 0o700 });
    if (body) { const tmp = path.join(dir(slug), `.${kind}.${process.pid}`); await fs.writeFile(tmp, body, { mode: 0o600 }); await fs.rename(tmp, path.join(dir(slug), kind)); }
    await fs.writeFile(path.join(dir(slug), `${kind}.json`), JSON.stringify(meta) + '\n', { mode: 0o600 });
  };
  const fresh = (m: Meta | null) => !!m && now() - Date.parse(m.at) < (m.type ? ttl : MISS_TTL_MS);

  const doRefresh = async (slug: string, siteUrl: string) => {
    const at = new Date(now()).toISOString();
    const logo = await fetchLogo(siteUrl, d.fetch).catch(() => ({ why: '받는 중 오류' }));
    // a failed fetch keeps an older image and waits out the TTL again (no retry on every board load)
    const keep = async (kind: MediaKind, why: string) => { const old = await readMeta(slug, kind); await write(slug, kind, null, old?.type ? { ...old, at } : { at, type: null, why }); };
    if ('body' in logo) await write(slug, 'logo', logo.body, { at, type: logo.type });
    else await keep('logo', logo.why);
    const shot = await capture(siteUrl).catch(() => null);
    const type = shot ? sniffImage(shot) : null;
    if (shot && type) await write(slug, 'thumb', shot, { at, type });
    else await keep('thumb', '미리보기를 찍지 못함');
    return { logo: 'body' in logo, thumb: !!(shot && type) };
  };

  const refresh = (slug: string, siteUrl: string) => {
    if (!SLUG_RE.test(slug)) return Promise.resolve({ logo: false, thumb: false });
    const running = inflight.get(slug);
    if (running) return running;
    const p = chain.then(() => doRefresh(slug, siteUrl)).catch(() => ({ logo: false, thumb: false })).finally(() => inflight.delete(slug));
    chain = p;
    inflight.set(slug, p);
    return p;
  };

  return {
    refresh,
    async urls(slug, siteUrl) {
      if (!SLUG_RE.test(slug)) return { logo: null, thumb: null };
      const [logo, thumb] = await Promise.all([readMeta(slug, 'logo'), readMeta(slug, 'thumb')]);
      if (siteUrl && (!fresh(logo) || !fresh(thumb))) void refresh(slug, siteUrl);
      const url = (kind: MediaKind, m: Meta | null) => (m?.type ? `${MEDIA_PREFIX}${slug}/${kind}?v=${encodeURIComponent(m.at)}` : null);
      return { logo: url('logo', logo), thumb: url('thumb', thumb) };
    },
    async serve(pathname, method, res) {
      const m = /^\/api\/hub\/products\/media\/([^/]+)\/(logo|thumb)$/.exec(pathname);
      const send404 = () => { res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end('{"error":"not found"}'); };
      if (!m || !SLUG_RE.test(m[1]!)) { send404(); return; }
      if (method !== 'GET') { res.writeHead(405, { allow: 'GET', 'content-type': 'application/json; charset=utf-8' }); res.end('{"error":"method not allowed"}'); return; }
      const kind = m[2] as MediaKind;
      const meta = await readMeta(m[1]!, kind);
      let body: Buffer;
      try { body = await fs.readFile(path.join(dir(m[1]!), kind)); } catch { send404(); return; }
      const type = meta?.type ?? sniffImage(body);
      if (!type) { send404(); return; }
      res.writeHead(200, {
        'content-type': type, 'content-length': String(body.length), 'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
      res.end(body);
    },
  };
}
