import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProductsMedia, iconCandidates, safeGet, sniffImage, type Capture } from './products-media';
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
