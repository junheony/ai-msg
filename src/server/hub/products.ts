/**
 * 라이브 프로덕트 (BBai · Aipet · SoH …): the owner's live products on one board. Each request reads ~/wiki/products/*.md
 * (README excluded; YAML front matter, the bots keep it current) and GETs every product's health URL in parallel — GET
 * only, a short timeout, no cookie or auth header, redirects followed only on the same host. A health answer gives its
 * HTTP code and time only; the body is read (capped) to tell 「ok」 from 「not ok」 and never leaves the server. The GET
 * wins over the file's own `status:`. A missing folder is an empty board, never a 500. Credential shapes are masked.
 */
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { plainText, rawBits, type Product, type ProductHealth, type ProductLife, type ProductLink, type ProductMetric, type ProductsResponse, type ProductTodo } from '../../shared/products-types';
import { redact } from './artist';
import type { ProductsMedia } from './products-media';

export const PRODUCTS_PREFIX = '/api/hub/products';
const MAX_FILE_BYTES = 200_000;
const MAX_BODY_BYTES = 8_192;
const MAX_PRODUCTS = 24;
const MAX_REDIRECTS = 3;
export const HEALTH_TIMEOUT_MS = 5_000;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const productsDir = (home: string = os.homedir()): string => process.env.MSG_PRODUCTS_DIR ?? path.join(home, 'wiki', 'products');

// ── front matter (the YAML subset the state files use: scalars, `[]`, lists of scalars, lists of one-level maps) ──

type Yaml = string | boolean | null | Yaml[] | { [k: string]: Yaml };
const KEY_RE = /^([A-Za-z_][\w-]*)\s*:(?:\s+(.*))?$/;

function scalar(raw: string): Yaml {
  const v = raw.trim();
  if (v.startsWith('"')) {
    let out = ''; let i = 1;
    for (; i < v.length && v[i] !== '"'; i++) {
      if (v[i] === '\\' && i + 1 < v.length) { const n = v[++i]!; out += n === 'n' ? '\n' : n === 't' ? '\t' : n; } else out += v[i];
    }
    return out;
  }
  if (v.startsWith("'")) {
    let out = ''; let i = 1;
    for (; i < v.length; i++) {
      if (v[i] === "'") { if (v[i + 1] === "'") { out += "'"; i++; continue; } break; }
      out += v[i];
    }
    return out;
  }
  const plain = v.replace(/\s+#.*$/, '').trim();
  if (plain === '' || plain === '~' || plain === 'null') return null;
  if (plain === 'true') return true;
  if (plain === 'false') return false;
  if (plain === '[]') return [];
  if (plain === '{}') return {};
  if (plain.startsWith('[') && plain.endsWith(']')) return plain.slice(1, -1).split(',').map((s) => scalar(s)).filter((s) => s !== null);
  return plain;
}

const indentOf = (l: string): number => l.length - l.trimStart().length;
const blank = (l: string): boolean => l.trim() === '' || l.trimStart().startsWith('#');

/** A block under a `key:` with nothing after the colon: a list (`- …`) or a one-level map. */
function block(lines: string[]): Yaml {
  const body = lines.filter((l) => !blank(l));
  if (!body.length) return null;
  if (!body[0]!.trimStart().startsWith('-')) {
    const map: Record<string, Yaml> = {};
    for (const l of body) { const m = KEY_RE.exec(l.trim()); if (m) map[m[1]!] = scalar(m[2] ?? ''); }
    return map;
  }
  const dash = indentOf(body[0]!);
  const items: string[][] = [];
  for (const l of body) {
    if (indentOf(l) === dash && /^-(\s|$)/.test(l.trimStart())) items.push([l.trimStart().replace(/^-\s?/, '')]);
    else if (items.length) items[items.length - 1]!.push(l.trim());
  }
  return items.map(([first, ...rest]) => {
    const m = KEY_RE.exec(first!.trim());
    if (!m) return scalar(first!);
    const map: Record<string, Yaml> = { [m[1]!]: scalar(m[2] ?? '') };
    for (const l of rest) { const r = KEY_RE.exec(l); if (r) map[r[1]!] = scalar(r[2] ?? ''); }
    return map;
  });
}

/** The front matter between the first two `---` lines; null = the file has none. */
export function parseFrontMatter(text: string): Record<string, Yaml> | null {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
  if (end < 0) return null;
  const fm = lines.slice(1, end);
  const out: Record<string, Yaml> = {};
  for (let i = 0; i < fm.length; i++) {
    const l = fm[i]!;
    if (blank(l) || indentOf(l) > 0) continue;
    const m = KEY_RE.exec(l);
    if (!m) continue;
    if (m[2] !== undefined && m[2].trim() !== '' && !m[2].trim().startsWith('#')) { out[m[1]!] = scalar(m[2]); continue; }
    const sub: string[] = [];
    while (i + 1 < fm.length && (blank(fm[i + 1]!) || indentOf(fm[i + 1]!) > 0 || fm[i + 1]!.startsWith('-'))) sub.push(fm[++i]!);
    out[m[1]!] = block(sub);
  }
  return out;
}

// ── a product from its front matter ──

const str = (v: Yaml | undefined, n = 400): string | null => (typeof v === 'string' && v.trim() ? redact(v.trim()).slice(0, n) : null);
const list = (v: Yaml | undefined): Yaml[] => (Array.isArray(v) ? v : []);
const isMap = (v: Yaml): v is { [k: string]: Yaml } => typeof v === 'object' && v !== null && !Array.isArray(v);
export const httpUrl = (v: Yaml | undefined): string | null => {
  if (typeof v !== 'string') return null;
  try { const u = new URL(v.trim()); return u.protocol === 'https:' || u.protocol === 'http:' ? v.trim() : null; } catch { return null; }
};
const lifeOf = (v: Yaml | undefined): ProductLife | null => (v === 'live' || v === 'down' || v === 'unknown' ? v : null);

const OWNER_MARK = /^\s*[[(（]\s*오너\s*[\])）]\s*/;
/** One to-do: a map (`text`, `owner`, `status`, `source`, `raw`, `uncertain`) or a bare line; a leading `[오너]` marks it the owner's. */
export function todoOf(v: Yaml): ProductTodo | null {
  const m = isMap(v) ? v : { text: v };
  const raw = typeof m.text === 'string' ? m.text : null;
  if (!raw || !raw.trim()) return null;
  const marked = OWNER_MARK.test(raw);
  const written = str(raw.replace(OWNER_MARK, ''), 300);
  if (!written) return null;
  // ids, env names, paths and hashes belong in `raw`; a file that still writes them into `text` keeps them there
  const leaky = rawBits(written).length > 0;
  const text = leaky ? plainText(written) || '원문은 출처 보기에 있어요' : written;
  const status = typeof m.status === 'string' ? m.status.trim().toLowerCase() : 'open';
  return { text, owner: m.owner === true || marked, done: status === 'done' || m.done === true, source: str(m.source, 240), raw: str(m.raw, 300) ?? (leaky ? written : null), uncertain: m.uncertain === true };
}

/** Owner items first, then the other open ones, done last; the file's order inside each. */
export function sortTodos(todos: ProductTodo[]): ProductTodo[] {
  const rank = (t: ProductTodo) => (t.done ? 2 : t.owner ? 0 : 1);
  return todos.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map((x) => x.t);
}

export interface ProductSpec extends Omit<Product, 'life' | 'lifeReason' | 'health' | 'logo' | 'thumb'> { healthCheckUrl: string | null }
const ACCENT_RE = /^#[0-9a-f]{6}$/i;

/** The deploy note is a sentence; ids in it move to the source line (shown only under 출처 보기). */
function deployNote(source: string | null, note: string | null): { lastDeploySource: string | null; lastDeployNote: string | null } {
  if (!note || !rawBits(note).length) return { lastDeploySource: source, lastDeployNote: note };
  return { lastDeploySource: source ? `${source} · ${note}` : note, lastDeployNote: plainText(note) || null };
}

/** The product a state file describes, or why it is not one. */
export function productOf(text: string, file: string): ProductSpec | { why: string } {
  const fm = parseFrontMatter(text);
  if (!fm) return { why: '맨 위 --- 머리말이 없어요' };
  const slug = (str(fm.slug, 40) ?? path.basename(file, '.md')).toLowerCase();
  if (!SLUG_RE.test(slug)) return { why: 'slug 가 영문 소문자·숫자·- 가 아니에요' };
  const name = str(fm.name, 80);
  if (!name) return { why: 'name 이 없어요' };
  const extraUrls: ProductLink[] = list(fm.extraUrls).filter(isMap).flatMap((l) => {
    const href = httpUrl(l.href); const label = str(l.label, 40);
    return href && label ? [{ label, href }] : [];
  }).slice(0, 6);
  const metrics: ProductMetric[] = list(fm.metrics).filter(isMap).flatMap((x) => {
    const label = str(x.label, 60); const value = str(x.value, 40);
    return label && value ? [{ label, value, asOf: str(x.asOf, 40), unit: str(x.unit, 12) }] : [];
  }).slice(0, 8);
  return {
    slug,
    name,
    ownerBot: str(fm.ownerBot, 60),
    declared: lifeOf(fm.status),
    url: httpUrl(fm.url),
    extraUrls,
    healthCheckUrl: httpUrl(fm.healthCheckUrl),
    lastDeploy: str(fm.lastDeploy, 40),
    ...deployNote(str(fm.lastDeploySource, 240), str(fm.lastDeployNote, 300)),
    metrics,
    todos: sortTodos(list(fm.todos).map(todoOf).filter((t): t is ProductTodo => t !== null).slice(0, 40)),
    blockers: list(fm.blockers).map((b) => str(b, 240)).map((b) => (b && rawBits(b).length ? plainText(b) || null : b)).filter((b): b is string => !!b).slice(0, 12),
    updated: str(fm.updated, 40),
    file: path.basename(file),
    accent: typeof fm.accent === 'string' && ACCENT_RE.test(fm.accent.trim()) ? fm.accent.trim().toLowerCase() : null,
  };
}

// ── health ──

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

async function readCappedBody(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = []; let n = 0;
  try {
    while (n < MAX_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); n += value.byteLength;
    }
  } finally { reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES).toString('utf8');
}

const BAD_WORDS = new Set(['down', 'error', 'fail', 'failed', 'unhealthy', 'degraded', 'red']);
/** A 200's body, read loosely: `{ok:true}`, `{status:"ok"}` or any JSON object is up; `ok:false` / `status:"error"` is down; not JSON is unknown. */
export function bodyVerdict(body: string): { state: ProductHealth['state']; reason: string | null } {
  let j: unknown;
  try { j = JSON.parse(body); } catch { return { state: 'unknown', reason: '응답이 JSON이 아님' }; }
  if (typeof j !== 'object' || j === null || Array.isArray(j)) return { state: 'unknown', reason: '응답 형식이 낯섦' };
  const o = j as Record<string, unknown>;
  const st = typeof o.status === 'string' ? o.status.trim().toLowerCase() : null;
  if (o.ok === false || (st && BAD_WORDS.has(st))) return { state: 'down', reason: '헬스가 실패를 알림' };
  // `{ok:true}`, `{status:"ok"}` and any other JSON object a 200 sends count as up (the brief's loose reading)
  return { state: 'up', reason: null };
}

/** One health GET: same-host redirects only, one deadline for every hop, no credentials. Never throws. */
export async function checkHealth(url: string, fetchImpl: FetchLike = fetch, timeoutMs = HEALTH_TIMEOUT_MS, now: () => number = Date.now): Promise<ProductHealth> {
  const t0 = performance.now();
  const at = new Date(now()).toISOString();
  const ms = () => Math.round(performance.now() - t0);
  const signal = AbortSignal.timeout(timeoutMs);
  let current: URL;
  try { current = new URL(url); } catch { return { state: 'unknown', code: null, ms: null, reason: '헬스 주소가 올바르지 않음', at }; }
  const host = current.host;
  try {
    for (let hop = 0; ; hop++) {
      const res = await fetchImpl(current.toString(), { method: 'GET', redirect: 'manual', credentials: 'omit', signal, headers: { accept: 'application/json', 'user-agent': 'ai-msg-products-board' } });
      if (res.status >= 300 && res.status < 400) {
        res.body?.cancel().catch(() => {});
        const loc = res.headers.get('location');
        let next: URL | null = null;
        try { next = loc ? new URL(loc, current) : null; } catch { next = null; }
        if (!next) return { state: 'down', code: res.status, ms: ms(), reason: `HTTP ${res.status} (이동할 곳 없음)`, at };
        if (next.host !== host || !/^https?:$/.test(next.protocol)) return { state: 'unknown', code: res.status, ms: ms(), reason: '다른 호스트로 리다이렉트 (따라가지 않음)', at };
        if (hop >= MAX_REDIRECTS) return { state: 'unknown', code: res.status, ms: ms(), reason: '리다이렉트가 너무 많음', at };
        current = next;
        continue;
      }
      if (res.status < 200 || res.status >= 300) { res.body?.cancel().catch(() => {}); return { state: 'down', code: res.status, ms: ms(), reason: `HTTP ${res.status}`, at }; }
      const v = bodyVerdict(await readCappedBody(res));
      return { state: v.state, code: res.status, ms: ms(), reason: v.reason, at };
    }
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    const timedOut = name === 'TimeoutError' || name === 'AbortError' || signal.aborted;
    return { state: 'down', code: null, ms: ms(), reason: timedOut ? `시간 초과 (${Math.round(timeoutMs / 1000)}초)` : '연결 실패', at };
  }
}

/** The board's word: the GET wins over the file; an unchecked product keeps the file's word only as a reason. */
export function lifeFrom(declared: ProductLife | null, health: ProductHealth | null): { life: ProductLife; lifeReason: string | null } {
  if (!health) return { life: 'unknown', lifeReason: declared === 'live' ? '헬스 주소가 없어 확인 못 함 (파일은 운영 중)' : '헬스 주소가 없어 확인 못 함' };
  if (health.state === 'up') return { life: 'live', lifeReason: declared && declared !== 'live' ? `파일은 ${declared === 'down' ? '중단' : '미확인'}이지만 헬스 응답 정상` : null };
  if (health.state === 'down') return { life: 'down', lifeReason: health.reason };
  return { life: 'unknown', lifeReason: health.reason };
}

// ── service ──

export interface ProductsDeps { dir: string; fetch?: FetchLike; timeoutMs?: number; now?: () => number; media?: ProductsMedia }
export interface ProductsService { get(): Promise<ProductsResponse> }

async function readCapped(file: string): Promise<string | null> {
  try {
    const h = await fs.open(file, 'r');
    try { const b = Buffer.alloc(MAX_FILE_BYTES); const { bytesRead } = await h.read(b, 0, MAX_FILE_BYTES, 0); return b.subarray(0, bytesRead).toString('utf8'); }
    finally { await h.close(); }
  } catch { return null; }
}

export function createProductsService(d: ProductsDeps): ProductsService {
  const now = d.now ?? Date.now;
  return {
    async get() {
      const checkedAt = new Date(now()).toISOString();
      let names: string[];
      try { names = (await fs.readdir(d.dir)).filter((n) => n.endsWith('.md') && n.toLowerCase() !== 'readme.md' && !n.startsWith('.')).sort(); }
      catch { return { products: [], dir: 'missing', skipped: [], checkedAt }; }
      const skipped: ProductsResponse['skipped'] = [];
      const specs: ProductSpec[] = [];
      for (const n of names.slice(0, MAX_PRODUCTS)) {
        const text = await readCapped(path.join(d.dir, n));
        const p = text === null ? { why: '파일을 읽지 못했어요' } : productOf(text, n);
        if ('why' in p) skipped.push({ file: n, why: p.why });
        else if (specs.some((s) => s.slug === p.slug)) skipped.push({ file: n, why: `slug ${p.slug} 가 다른 파일과 같아요` });
        else specs.push(p);
      }
      const products = await Promise.all(specs.map(async ({ healthCheckUrl, ...s }): Promise<Product> => {
        // the media cache is read only (a missing picture refreshes in the background, never inside this request)
        const [health, media] = await Promise.all([
          healthCheckUrl ? checkHealth(healthCheckUrl, d.fetch, d.timeoutMs, now) : Promise.resolve(null),
          d.media ? d.media.urls(s.slug, s.url).catch(() => ({ logo: null, thumb: null })) : Promise.resolve({ logo: null, thumb: null }),
        ]);
        return { ...s, ...lifeFrom(s.declared, health), health, ...media };
      }));
      return { products, dir: products.length || skipped.length ? 'ok' : 'empty', skipped, checkedAt };
    },
  };
}

export async function serveProducts(service: ProductsService, method: string | undefined, res: ServerResponse): Promise<void> {
  res.setHeader('Allow', 'GET');
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  send(200, await service.get());
}
