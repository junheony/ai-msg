/**
 * 블로그 자동화: the post boards of the blog pipeline and the 네이버 bot's stats. Everything is read again on each GET, so a
 * moved folder or a new naver.json needs no restart; nothing here writes. A bad entry is left out and counted, never
 * fatal, and only http(s) links get through because the UI puts them in an href.
 */
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { BLOG_STATES, type BlogFileState, type BlogNaverStats, type BlogPost, type BlogResponse, type BlogState } from '../../shared/blog-types';

export const BLOG_PREFIX = '/api/hub/blog';
const MAX_NAVER_BYTES = 2_000_000;
const MAX_META_BYTES = 256_000;
const MAX_WEEKS = 12;

type MetaValue = string | string[] | Record<string, string>;
export type Meta = Record<string, MetaValue>;

function scalar(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) return v.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replaceAll("''", "'");
  return v.replace(/\s+#.*$/, '').trim();
}
const inlineList = (raw: string): string[] => raw.trim().slice(1, -1).split(',').map(scalar).filter(Boolean);
const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * The part of meta.yaml the tab needs: top-level scalars (wrapped ones included), lists, and one level of map. The repo
 * carries no YAML library and these files are machine-written, so deeper structure is skipped rather than understood.
 */
export function parseMeta(text: string): Meta {
  const meta: Meta = {};
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(lines[i]!);
    if (!m) continue;
    const key = m[1]!; const value = (m[2] ?? '').trim();
    // Everything until the next top-level line belongs to this key; a list may sit at the key's own indent.
    const body: string[] = [];
    while (i + 1 < lines.length && (lines[i + 1]!.trim() === '' || indentOf(lines[i + 1]!) > 0 || lines[i + 1]!.startsWith('- '))) body.push(lines[++i]!);
    const filled = body.filter((l) => l.trim() !== '' && !l.trim().startsWith('#'));
    if (/^[>|][-+]?$/.test(value)) meta[key] = filled.map((l) => l.trim()).join(' ');
    else if (value.startsWith('[') && value.endsWith(']')) meta[key] = inlineList(value);
    else if (value) meta[key] = scalar([value, ...filled.map((l) => l.trim())].join(' '));
    else if (filled[0]?.trim().startsWith('- ')) {
      const indent = indentOf(filled[0]);
      meta[key] = filled.filter((l) => indentOf(l) === indent && l.trim().startsWith('- ')).map((l) => scalar(l.trim().slice(2)));
    } else if (filled.length > 0) {
      const indent = indentOf(filled[0]!);
      const map: Record<string, string> = {};
      for (const l of filled) {
        const kv = indentOf(l) === indent ? /^([A-Za-z_][\w-]*):\s+(.*)$/.exec(l.trim()) : null;
        if (kv) map[kv[1]!] = scalar(kv[2]!);
      }
      meta[key] = map;
    }
  }
  return meta;
}

const str = (v: MetaValue | undefined): string => (typeof v === 'string' ? v : '');
const safeUrl = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v.trim()) return null;
  try { return /^https?:$/.test(new URL(v.trim()).protocol) ? v.trim() : null; } catch { return null; }
};
const safeDate = (v: unknown): string | null => (typeof v === 'string' && v.trim() && !Number.isNaN(Date.parse(v.trim())) ? v.trim() : null);
const channelOf = (platform: string): string => (platform === 'naver_blog' ? 'naver' : platform);
const ownerOf = (channel: string): BlogPost['owner'] => (channel === 'naver' ? 'naver-bot' : 'blog-auto');
const HOSTS: Record<string, RegExp> = { naver: /(^|\.)naver\.com$/, tistory: /(^|\.)tistory\.com$/, medium: /(^|\.)medium\.com$/ };

/** A post's url fields don't say which platform each is for, so the host decides; with one target there is nothing to tell apart. */
function urlFor(channel: string, candidates: string[], targets: number): string | null {
  if (targets === 1) return candidates[0] ?? null;
  const hostOf = (u: string) => new URL(u).hostname;
  const known = Object.values(HOSTS);
  return candidates.find((u) => (HOSTS[channel] ? HOSTS[channel].test(hostOf(u)) : !known.some((h) => h.test(hostOf(u))))) ?? null;
}

const asMap = (v: MetaValue | undefined): Record<string, string> => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** One card per platform target; `null` when the meta has no title or no target to put a card on. */
export function postsFromMeta(meta: Meta, state: BlogState, id: string): BlogPost[] | null {
  const title = str(meta.title);
  const raw = meta.platform_targets;
  const targets = Array.isArray(raw) ? raw : str(raw) ? [str(raw)] : [];
  if (!title || targets.length === 0) return null;
  const published = asMap(meta.published);
  const candidates = [published.url, str(meta.published_url), str(meta.published_url_en)].map(safeUrl).filter((u): u is string => u !== null);
  return targets.map((platform) => {
    const channel = channelOf(platform);
    return {
      id: `${id}:${channel}`, title, state, channel, owner: ownerOf(channel),
      scheduledAt: safeDate(str(meta.scheduled_at)),
      publishedAt: safeDate(published.published_at) ?? safeDate(str(meta.published_at)),
      url: urlFor(channel, candidates, targets.length),
    };
  });
}

async function readMeta(file: string): Promise<Meta | null> {
  try {
    if ((await fs.stat(file)).size > MAX_META_BYTES) return null;
    return parseMeta(await fs.readFile(file, 'utf8'));
  } catch { return null; }
}
const subdirs = async (dir: string): Promise<string[]> =>
  (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';

interface Tally { posts: BlogPost[]; rejected: number; skipped: number; seen: Set<string> }
function add(t: Tally, meta: Meta | null, state: string, pipeline: string, folder: string): void {
  if (!meta) { t.skipped++; return; }
  const key = `${pipeline}/${str(meta.slug) || folder}`;
  if (t.seen.has(key)) return;
  t.seen.add(key);
  if (state === 'REJECTED') { t.rejected++; return; }
  const posts = (BLOG_STATES as readonly string[]).includes(state) ? postsFromMeta(meta, state as BlogState, `${pipeline}/${folder}`) : null;
  if (posts) t.posts.push(...posts); else t.skipped++;
}

/** posts/<pipeline>/<STATE>/<folder>/meta.yaml. The folder is the state (the pipeline's README: moving it is the change). */
async function readPipeline(dir: string, t: Tally): Promise<BlogFileState> {
  let pipelines: string[];
  try { pipelines = await subdirs(dir); } catch (e) { return isMissing(e) ? 'missing' : 'invalid'; }
  for (const pipeline of pipelines) {
    for (const state of [...BLOG_STATES, 'REJECTED']) {
      let folders: string[];
      try { folders = await subdirs(path.join(dir, pipeline, state)); } catch { continue; }
      for (const folder of folders) add(t, await readMeta(path.join(dir, pipeline, state, folder, 'meta.yaml')), state, pipeline, folder);
    }
  }
  return 'ok';
}

/** A post kept outside the pipeline: its own folder, with the state in the meta. */
async function readSinglePost(dir: string, t: Tally): Promise<BlogFileState> {
  try { await fs.access(path.join(dir, 'meta.yaml')); } catch { return 'missing'; }
  const meta = await readMeta(path.join(dir, 'meta.yaml'));
  if (!meta) { t.skipped++; return 'invalid'; }
  add(t, meta, str(meta.status).toUpperCase(), str(meta.pipeline) || 'single', path.basename(dir));
  return 'ok';
}

const stateSchema = z.preprocess((v) => (typeof v === 'string' ? v.trim().toUpperCase() : v), z.enum(BLOG_STATES));
const naverPostSchema = z.object({ id: z.union([z.string().trim().min(1), z.number()]), title: z.string().trim().min(1), status: stateSchema, scheduled_at: z.unknown().optional(), published_at: z.unknown().optional(), url: z.unknown().optional() });
const weekSchema = z.object({ week: z.string().trim().min(1), views: z.number().finite().nonnegative() });
const count = z.number().int().nonnegative();
const neighborsSchema = z.object({ total: count, mutual: count, pending: count });

const titleKey = (s: string): string => s.replace(/\s+/g, '').toLowerCase();

/** The bot's own list knows the schedule and live link better than the pipeline does, so on a match it wins. */
function mergeNaverPosts(t: Tally, items: unknown[]): void {
  for (const item of items) {
    const r = naverPostSchema.safeParse(item);
    if (!r.success) { t.skipped++; continue; }
    const { id, title, status } = r.data;
    const fields = { state: status, scheduledAt: safeDate(r.data.scheduled_at), publishedAt: safeDate(r.data.published_at), url: safeUrl(r.data.url) };
    const match = t.posts.find((p) => p.channel === 'naver' && (titleKey(p.title) === titleKey(title) || (fields.url !== null && p.url === fields.url)));
    if (match) {
      match.state = fields.state;
      match.scheduledAt = fields.scheduledAt ?? match.scheduledAt;
      match.publishedAt = fields.publishedAt ?? match.publishedAt;
      match.url = fields.url ?? match.url;
    } else t.posts.push({ id: `naver-bot/${id}:naver`, title, channel: 'naver', owner: 'naver-bot', ...fields });
  }
}

const NO_NAVER = { updatedAt: null, weeklyViews: [], neighbors: null };

async function readNaver(file: string, t: Tally): Promise<BlogNaverStats> {
  let data: unknown;
  try {
    if ((await fs.stat(file)).size > MAX_NAVER_BYTES) return { state: 'invalid', ...NO_NAVER };
    data = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (e) { return { state: isMissing(e) ? 'missing' : 'invalid', ...NO_NAVER }; }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { state: 'invalid', ...NO_NAVER };
  const root = data as Record<string, unknown>;
  mergeNaverPosts(t, Array.isArray(root.posts) ? root.posts : []);
  const weeks = (Array.isArray(root.weekly_views) ? root.weekly_views : []).flatMap((w) => {
    const r = weekSchema.safeParse(w);
    if (!r.success) t.skipped++;
    return r.success ? [r.data] : [];
  }).sort((a, b) => a.week.localeCompare(b.week)).slice(-MAX_WEEKS);
  const neighbors = neighborsSchema.safeParse(root.neighbors);
  return { state: 'ok', updatedAt: safeDate(root.updated_at), weeklyViews: weeks, neighbors: neighbors.success ? neighbors.data : null };
}

export interface BlogPaths { pipelineDir: string; singlePostDirs: string[]; naverFile: string }
export const blogPaths = (home: string = os.homedir()): BlogPaths => ({
  pipelineDir: process.env.MSG_BLOG_PIPELINE_DIR ?? path.join(home, 'blog-pipeline-job', 'blog-pipeline', 'posts'),
  singlePostDirs: [path.join(home, 'blog-sg-vape-20261103')],
  naverFile: process.env.MSG_BLOG_NAVER_FILE ?? path.join(home, '.msg', 'blog', 'naver.json'),
});

export interface BlogService { get(): Promise<BlogResponse> }

export function createBlogService(paths: BlogPaths): BlogService {
  return {
    async get() {
      const t: Tally = { posts: [], rejected: 0, skipped: 0, seen: new Set() };
      const pipeline = await readPipeline(paths.pipelineDir, t);
      const single = await Promise.all(paths.singlePostDirs.map((d) => readSinglePost(d, t)));
      const naver = await readNaver(paths.naverFile, t);
      return { posts: t.posts, rejected: t.rejected, skipped: t.skipped, sources: { pipeline, singlePosts: single.find((s) => s !== 'ok') ?? 'ok' }, naver };
    },
  };
}

export async function serveBlog(service: BlogService, method: string | undefined, res: ServerResponse): Promise<void> {
  res.setHeader('Allow', 'GET');
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  send(200, await service.get());
}
