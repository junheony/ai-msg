import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProductsMedia, fetchLogo, iconCandidates, manifestIcons, manifestUrl, safeGet, sniffImage, type Capture } from './products-media';
import type { FetchLike } from './products';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const res = (status: number, body: BodyInit | null, headers: Record<string, string> = {}) => new Response(status >= 300 && status < 400 ? null : body, { status, headers });

class FakeRes {
  status = 0; headers: Record<string, string> = {}; body: Buffer | string = '';
  writeHead(s: number, h: Record<string, string>) { this.status = s; this.headers = h; return this; }
  end(b?: Buffer | string) { this.body = b ?? ''; }
}
const fake = () => new FakeRes() as unknown as ServerResponse & FakeRes;

describe('sniffImage / iconCandidates', () => {
  it('knows images by their bytes, not by a header', () => {
    expect(sniffImage(PNG)).toBe('image/png');
    expect(sniffImage(JPG)).toBe('image/jpeg');
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('image/svg+xml');
    expect(sniffImage(Buffer.from('<html>no</html>'))).toBeNull();
  });
  it('ranks apple-touch-icon first, keeps the same host only, falls back to /favicon.ico', () => {
    const html = '<link rel="icon" href="/f32.png" sizes="32x32"><link rel="apple-touch-icon" href="/apple.png"><link rel="icon" href="https://cdn.evil.test/x.png">';
    const c = iconCandidates(html, 'https://a.test/');
    expect(c[0]).toBe('https://a.test/apple.png');
    expect(c).toContain('https://a.test/f32.png');
    expect(c).toContain('https://a.test/favicon.ico');
    expect(c.some((u) => u.includes('evil'))).toBe(false);
  });
  it('a big manifest PNG or an SVG beats a 16/32px .ico (BBai: favicon.ico 16x16 + manifest 72…512)', () => {
    const html = '<link rel="manifest" href="/manifest.webmanifest"/><link rel="icon" href="/favicon.ico" type="image/x-icon" sizes="16x16"/>';
    const listed = manifestIcons(JSON.stringify({ icons: [
      { src: '/icon-72x72.png', sizes: '72x72' }, { src: '/icon-192x192.png', sizes: '192x192' }, { src: '/icon.png', sizes: '512x512' },
      { src: '/icon-maskable.png', sizes: '1024x1024', purpose: 'maskable' }, { src: '/favicon.ico', sizes: 'any', type: 'image/x-icon' },
      { src: '/apple-icon.png', sizes: '180x180' }, { src: 'https://cdn.evil.test/big.png', sizes: '192x192' },
    ] })).map((i) => ({ ...i, href: new URL(i.href, 'https://a.test/manifest.webmanifest').toString() }));
    const c = iconCandidates(html, 'https://a.test/', listed);
    expect(c.slice(0, 3)).toEqual(['https://a.test/icon-192x192.png', 'https://a.test/apple-icon.png', 'https://a.test/icon.png']);
    expect(c).not.toContain('https://a.test/icon-maskable.png');
    expect(c.some((u) => u.includes('evil'))).toBe(false);
    expect(c.indexOf('https://a.test/favicon.ico')).toBe(c.length - 1);
    expect(c.indexOf('https://a.test/icon-72x72.png')).toBeGreaterThan(c.indexOf('https://a.test/apple-icon.png'));
    // no manifest at all: /apple-touch-icon.png and /apple-icon.png are still tried before the ico
    expect(iconCandidates(html, 'https://a.test/')).toEqual(['https://a.test/apple-touch-icon.png', 'https://a.test/apple-icon.png', 'https://a.test/favicon.ico']);
    expect(iconCandidates('<link rel="icon" href="/logo.svg">', 'https://a.test/')[0]).toBe('https://a.test/logo.svg');
  });
  it('manifestUrl: the link on the same host, else /manifest.webmanifest; another host is refused', () => {
    expect(manifestUrl('<link rel="manifest" href="/m.json">', 'https://a.test/x')).toBe('https://a.test/m.json');
    expect(manifestUrl('', 'https://a.test/')).toBe('https://a.test/manifest.webmanifest');
    expect(manifestUrl('<link rel="manifest" href="https://evil.test/m.json">', 'https://a.test/')).toBeNull();
  });
  it('fetchLogo reads the manifest with GETs on the same host and takes the big PNG, not the ico', async () => {
    const seen: string[] = [];
    const ICO = Buffer.from([0, 0, 1, 0, 1, 0]);
    const f: FetchLike = async (u, init) => {
      seen.push(`${init.method} ${u}`);
      if (u === 'https://a.test/') return res(200, '<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/favicon.ico" sizes="16x16">');
      if (u.endsWith('/manifest.webmanifest')) return res(200, JSON.stringify({ icons: [{ src: '/icon-192x192.png', sizes: '192x192' }] }));
      if (u.endsWith('/icon-192x192.png')) return res(200, PNG);
      if (u.endsWith('/favicon.ico')) return res(200, ICO);
      return res(404, null);
    };
    expect(await fetchLogo('https://a.test/', f)).toMatchObject({ type: 'image/png' });
    expect(seen).toEqual(['GET https://a.test/', 'GET https://a.test/manifest.webmanifest', 'GET https://a.test/icon-192x192.png']);
  });
});

describe('safeGet', () => {
  it('GET only, no credentials, and never leaves the host', async () => {
    const seen: [string, RequestInit][] = [];
    const f: FetchLike = async (u, init) => { seen.push([u, init]); return res(302, null, { location: 'https://evil.test/x' }); };
    expect(await safeGet('https://a.test/x', f, 1000, 'image/*')).toBeNull();
    expect(seen.map((x) => x[0])).toEqual(['https://a.test/x']);
    expect(seen[0]![1]).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'manual' });
  });
  it('a body over the cap is refused', async () => {
    expect(await safeGet('https://a.test/x', async () => res(200, Buffer.alloc(5000)), 1000, 'image/*')).toBeNull();
  });
});

describe('createProductsMedia', () => {
  let root: string;
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'media-')); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });
  const site: FetchLike = async (u) => (u.endsWith('/') ? res(200, '<link rel="icon" href="/i.png">', { 'content-type': 'text/html' }) : u.endsWith('/i.png') ? res(200, PNG) : res(404, ''));

  it('urls() never waits for a fetch; refresh fills the cache, serve sends it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const capture: Capture = async () => { await gate; return JPG; };
    const m = createProductsMedia({ root, fetch: site, capture });
    const t0 = Date.now();
    expect(await m.urls('bbai', 'https://a.test/')).toEqual({ logo: null, thumb: null });
    expect(Date.now() - t0).toBeLessThan(500);
    release();
    expect(await m.refresh('bbai', 'https://a.test/')).toEqual({ logo: true, thumb: true });
    const u = await m.urls('bbai', 'https://a.test/');
    expect(u.logo).toMatch(/^\/api\/hub\/products\/media\/bbai\/logo\?v=/);
    expect(u.thumb).toMatch(/^\/api\/hub\/products\/media\/bbai\/thumb\?v=/);
    const r = fake();
    await m.serve('/api/hub/products/media/bbai/thumb', 'GET', r);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('image/jpeg');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
  it('no picture is ever made up: a failed capture leaves thumb null', async () => {
    const m = createProductsMedia({ root, fetch: site, capture: async () => null });
    expect(await m.refresh('aipet', 'https://a.test/')).toEqual({ logo: true, thumb: false });
    expect((await m.urls('aipet', 'https://a.test/')).thumb).toBeNull();
  });
  it('serve: 404 for a bad slug or nothing cached, 405 for a write', async () => {
    const m = createProductsMedia({ root, fetch: site, capture: async () => null });
    for (const p of ['/api/hub/products/media/../x/logo', '/api/hub/products/media/none/logo', '/api/hub/products/media/a/other']) {
      const r = fake(); await m.serve(p, 'GET', r); expect(r.status, p).toBe(404);
    }
    const r = fake(); await m.serve('/api/hub/products/media/a/logo', 'POST', r); expect(r.status).toBe(405);
  });
});
