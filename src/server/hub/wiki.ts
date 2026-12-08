/**
 * 위키 탭: a read-only window on the team handoff wiki (~/wiki). Browse (the index), open one page, search, and the pages
 * changed lately (git log). Nothing here writes, and nothing outside the wiki can be named:
 *  - only `.md` files under the wiki root; a dot-folder (.git), node_modules, `.env*` and `*.bak*` are never listed or opened;
 *  - the requested path is checked as text (no `..`, no absolute, no backslash, no NUL), then its real path must still
 *    sit under the real root (a symlink out is refused), and it must be a regular file;
 *  - every byte of wiki text that leaves (page, snippet, title, commit subject) goes through wikiRedact first, and search
 *    reads the redacted text, so a hidden secret cannot be found by searching for it.
 * The index and the search text are cached for a few seconds, keyed on each file's mtime and size, so an edit shows up
 * without a restart. The one child process is `git log` (read-only, no locks, a short timeout).
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { WikiDoc, WikiDocMeta, WikiHit, WikiIndex, WikiOpenDecision, WikiPin, WikiRecent, WikiSearch, WikiSettled } from '../../shared/wiki-types';
import { OPEN_DECISION_KO, changeLine, cleanSnippet, isAutoCommit, isAutoPage, wikiTitle } from '../../shared/wiki-labels';
import { redactLine, redactWiki } from './wikiRedact';

export const WIKI_PREFIX = '/api/hub/wiki';
export const wikiDir = (home: string = os.homedir()): string => process.env.MSG_WIKI_DIR ?? path.join(home, 'wiki');

const MAX_FILE_BYTES = 1_500_000;
const MAX_SHOWN_CHARS = 400_000;
const MAX_DOCS = 3000;
const MAX_DEPTH = 6;
const CACHE_MS = 8_000;
const MAX_Q = 120;
const MAX_HITS = 50;
const GIT_TIMEOUT_MS = 4_000;

/** The pages the owner reaches for first (결정 기록, 인수인계, 취향 …), in this order, when they exist. */
export const WIKI_PINS: readonly WikiPin[] = [
  { path: 'work/decisions.md', label: '결정 기록' },
  { path: 'work/open-decisions.md', label: '열린 결정' },
  { path: 'handoff/HANDOFF-latest.md', label: '자동 인수인계 최신판' },
  { path: 'work/handoff-template.md', label: '인수인계 양식' },
  { path: 'work/taste.md', label: '안목 (디자인 취향)' },
  { path: '00-start-here-rules.md', label: '시작 규칙' },
];

/** A name the wiki reader never lists or opens: env files and backups, wherever they sit. */
export const isForbiddenName = (name: string): boolean => /^\.|\.env(?:\.|$)|\.bak/i.test(name);

/** `a/b.md` → itself; anything that is not a plain relative `.md` path under allowed names → null. Text checks only. */
export function cleanWikiPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 300) return null;
  // The caller hands over an already-decoded value (URLSearchParams); a `%` or `\` left in it is an attempt, not a file name.
  if (raw.includes('\0') || raw.includes('\\') || raw.includes('%') || raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) return null;
  const parts = raw.split('/');
  if (parts.length > MAX_DEPTH + 1) return null;
  for (const p of parts) if (p === '' || p === '.' || p === '..' || isForbiddenName(p) || p === 'node_modules') return null;
  if (!raw.toLowerCase().endsWith('.md')) return null;
  return raw;
}

interface Entry { meta: WikiDocMeta; key: string }
interface Snapshot { at: number; root: string; entries: Entry[] }

function titleOf(rel: string, text: string): string {
  const h = /^#{1,2}\s+(.+?)\s*#*\s*$/m.exec(text);
  return wikiTitle(rel, h?.[1]?.replace(/[`*_]/g, '').trim());
}
const updatedOf = (text: string): string | null => /^updated:\s*(\d{4}-\d{2}-\d{2})/m.exec(text.slice(0, 600))?.[1] ?? null;

/* ───────── the decisions the owner has to make, and the ones already settled ───────── */

const CLOSED_WORDS = /닫힘|중단|완료|폐기|담당 봇 기본값/;
const cells = (line: string): string[] => line.split('|').slice(1, -1).map((c) => c.trim());
const md = (text: string): string => text.replace(/\*\*|`|~~/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();

/** Open decisions: the table rows of the open-decisions page, minus the ones the answer log says are closed or were left to the bot. */
export function parseOpenDecisions(text: string): WikiOpenDecision[] {
  const at = text.search(/^##\s+Answered/m);
  const table = at >= 0 ? text.slice(0, at) : text;
  const log = at >= 0 ? text.slice(at) : '';
  const closed = new Set<number>();
  const noted = new Map<number, string>();
  for (const line of log.split('\n')) {
    const m = /^-\s*(\d{4}-\d{2}-\d{2})\s*-\s*((?:#\d+\s*)+)-\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    const nums = [...m[2]!.matchAll(/#(\d+)/g)].map((x) => Number(x[1]));
    const tail = m[3]!;
    for (const n of nums) {
      // a later line for the same number replaces an earlier one; "still open" keeps it open
      if (CLOSED_WORDS.test(tail) && !/여전히\s*열림/.test(tail)) closed.add(n); else closed.delete(n);
      noted.set(n, tail);
    }
  }
  const out: WikiOpenDecision[] = [];
  for (const line of table.split('\n')) {
    const c = cells(line);
    if (c.length < 2 || !/^\d+$/.test(c[0]!)) continue;
    const n = Number(c[0]);
    if (closed.has(n)) continue;
    const text_ = md(c[1]!);
    if (!text_) continue;
    // the Korean wording for a known number; a new number keeps the page's words, cleaned of developer strings
    const ko = OPEN_DECISION_KO[n];
    const area = ko?.area ?? cleanSnippet(md(c[2] ?? ''));
    out.push({ n, text: redactLine(ko?.text ?? cleanSnippet(text_)).slice(0, 200) || '결정 내용 확인 필요', area: redactLine(area).slice(0, 60) });
  }
  return out;
}

/** Settled decisions: the `### date — #n text` headings of the decisions page, newest first. */
export function parseSettled(text: string): WikiSettled[] {
  const out: WikiSettled[] = [];
  for (const m of text.matchAll(/^###\s+(\d{4}-\d{2}-\d{2})\s*[—-]\s*(.+)$/gm)) {
    out.push({ date: m[1]!, text: redactLine(md(m[2]!.replace(/^#\d+\s*/, ''))).slice(0, 160) });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
}

export interface WikiService {
  index(): Promise<WikiIndex>;
  doc(rel: unknown): Promise<WikiDoc | null>;
  search(q: unknown): Promise<WikiSearch>;
}

export interface WikiDeps { run?: (cwd: string, args: string[]) => Promise<string | null>; now?: () => number }

/** `git -C root <args>`: read-only, optional locks off, short timeout; null on any failure (the page shows no recent list). */
function gitRun(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', ['-c', 'core.quotepath=off', ...args], { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 4_000_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

export function createWikiService(rootDir: string, deps: WikiDeps = {}): WikiService {
  const run = deps.run ?? gitRun;
  const now = deps.now ?? Date.now;
  let snap: Snapshot | null = null;
  let building: Promise<Snapshot> | null = null;
  const texts = new Map<string, { key: string; text: string; hidden: number }>();
  let recent: { at: number; items: WikiRecent[] } | null = null;

  async function realRoot(): Promise<string | null> {
    try { return await fs.realpath(rootDir); } catch { return null; }
  }

  /** Lists every allowed `.md` (no symlinks followed, no dot-folders), reading each once for its title. */
  async function scan(root: string): Promise<Snapshot> {
    const entries: Entry[] = [];
    async function walk(dir: string, rel: string, depth: number): Promise<void> {
      if (depth > MAX_DEPTH || entries.length >= MAX_DOCS) return;
      let list;
      try { list = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      list.sort((a, b) => a.name.localeCompare(b.name));
      for (const d of list) {
        if (entries.length >= MAX_DOCS) return;
        if (isForbiddenName(d.name) || d.name === 'node_modules' || d.isSymbolicLink()) continue;
        const r = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) { await walk(path.join(dir, d.name), r, depth + 1); continue; }
        if (!d.isFile() || !d.name.toLowerCase().endsWith('.md')) continue;
        let st;
        try { st = await fs.stat(path.join(dir, d.name)); } catch { continue; }
        if (st.size > MAX_FILE_BYTES) continue;
        const key = `${st.mtimeMs}:${st.size}`;
        let text = texts.get(r);
        if (!text || text.key !== key) {
          let raw = '';
          try { raw = await fs.readFile(path.join(dir, d.name), 'utf8'); } catch { continue; }
          const red = redactWiki(raw);
          text = { key, text: red.text, hidden: red.hidden };
          texts.set(r, text);
        }
        entries.push({ key, meta: { path: r, title: titleOf(r, text.text), folder: r.includes('/') ? r.slice(0, r.indexOf('/')) : '', mtime: Math.round(st.mtimeMs), size: st.size, updated: updatedOf(text.text) } });
      }
    }
    await walk(root, '', 0);
    entries.sort((a, b) => (a.meta.path < b.meta.path ? -1 : a.meta.path > b.meta.path ? 1 : 0));
    const live = new Set(entries.map((e) => e.meta.path));
    for (const k of texts.keys()) if (!live.has(k)) texts.delete(k);
    return { at: now(), root, entries };
  }

  async function snapshot(): Promise<Snapshot | null> {
    const root = await realRoot();
    if (!root) { snap = null; return null; }
    if (snap && snap.root === root && now() - snap.at < CACHE_MS) return snap;
    building ??= scan(root).finally(() => { building = null; });
    snap = await building;
    return snap;
  }

  async function recentList(root: string, known: Map<string, WikiDocMeta>): Promise<WikiRecent[]> {
    if (recent && now() - recent.at < CACHE_MS * 2) return recent.items;
    const out = await run(root, ['log', '-n', '120', '--no-merges', '--name-only', '--date=iso-strict', '--format=%x1e%cI%x1f%s']);
    const items: WikiRecent[] = [];
    if (out) {
      const seen = new Set<string>();
      for (const block of out.split('\x1e')) {
        if (!block.trim()) continue;
        const nl = block.indexOf('\n');
        const head = nl < 0 ? block : block.slice(0, nl);
        const [at, subject = ''] = head.split('\x1f');
        if (!at || !/^\d{4}-\d{2}-\d{2}T/.test(at)) continue;
        if (isAutoCommit(subject)) continue; // the morning digest and the automatic handoff are not what the owner came to read
        for (const line of (nl < 0 ? '' : block.slice(nl + 1)).split('\n')) {
          const f = cleanWikiPath(line.trim());
          const meta = f ? known.get(f) : undefined;
          if (!f || !meta || seen.has(f) || isAutoPage(f)) continue;
          seen.add(f);
          items.push({ path: f, at, line: redactLine(changeLine(subject, f)) });
          if (items.length >= 20) break;
        }
        if (items.length >= 20) break;
      }
    }
    recent = { at: now(), items };
    return items;
  }

  /** A page's text (already redacted), from the cache the scan filled. */
  const textOf = (p: string): string => texts.get(p)?.text ?? '';

  return {
    async index() {
      const s = await snapshot();
      if (!s) return { file: 'missing', docs: [], recent: [], pinned: [], openDecisions: [], settled: [] };
      const docs = s.entries.map((e) => e.meta);
      const known = new Map(docs.map((d) => [d.path, d]));
      return { file: 'ok', docs, recent: await recentList(s.root, known), pinned: WIKI_PINS.filter((p) => known.has(p.path)), openDecisions: parseOpenDecisions(textOf('work/open-decisions.md')), settled: parseSettled(textOf('work/decisions.md')) };
    },

    async doc(rel) {
      const clean = cleanWikiPath(rel);
      if (!clean) return null;
      const root = await realRoot();
      if (!root) return null;
      const abs = path.join(root, ...clean.split('/'));
      let real: string;
      try {
        const lst = await fs.lstat(abs);
        if (lst.isSymbolicLink() || !lst.isFile() || lst.size > MAX_FILE_BYTES) return null;
        real = await fs.realpath(abs);
      } catch { return null; }
      // a folder symlink inside the wiki may not lead to a page the names above would hide, nor out of the wiki
      if (!real.startsWith(root + path.sep) || cleanWikiPath(path.relative(root, real).split(path.sep).join('/')) === null) return null;
      let raw: string;
      let mtime = 0;
      try { raw = await fs.readFile(real, 'utf8'); mtime = Math.round((await fs.stat(real)).mtimeMs); } catch { return null; }
      const red = redactWiki(raw);
      const truncated = red.text.length > MAX_SHOWN_CHARS;
      const body = truncated ? red.text.slice(0, MAX_SHOWN_CHARS) : red.text;
      const log = await run(root, ['log', '-1', '--date=iso-strict', '--format=%cI', '--', clean]);
      const at = log?.trim().split('\x1f')[0] ?? '';
      return { path: clean, title: titleOf(clean, red.text), body, mtime, truncated, hidden: red.hidden, lastAt: /^\d{4}-\d{2}-\d{2}T/.test(at) ? at : null };
    },

    async search(qRaw) {
      const q = (typeof qRaw === 'string' ? qRaw : '').replace(/\s+/g, ' ').trim().slice(0, MAX_Q);
      const words = q.toLowerCase().split(' ').filter(Boolean).slice(0, 6);
      if (words.length === 0) return { q, hits: [], total: 0 };
      const s = await snapshot();
      if (!s) return { q, hits: [], total: 0 };
      const hits: (WikiHit & { mtime: number })[] = [];
      for (const e of s.entries) {
        const body = texts.get(e.meta.path)?.text ?? '';
        const lower = body.toLowerCase();
        const head = `${e.meta.title} ${e.meta.path}`.toLowerCase();
        if (!words.every((w) => lower.includes(w) || head.includes(w))) continue;
        let score = 0;
        for (const w of words) {
          if (e.meta.title.toLowerCase().includes(w)) score += 12;
          if (e.meta.path.toLowerCase().includes(w)) score += 6;
          let n = 0; let i = lower.indexOf(w);
          while (i >= 0 && n < 20) { n += 1; i = lower.indexOf(w, i + w.length); }
          score += n;
        }
        const at = Math.max(0, lower.indexOf(words.find((w) => lower.includes(w)) ?? words[0]!));
        const from = Math.max(0, at - 70);
        const snippet = body.slice(from, at + 130).replace(/\s+/g, ' ').replace(/^[#>*\-\s|]+/, '').trim();
        hits.push({ path: e.meta.path, title: e.meta.title, folder: e.meta.folder, snippet: (from > 0 ? '… ' : '') + snippet, score, mtime: e.meta.mtime });
      }
      hits.sort((a, b) => b.score - a.score || b.mtime - a.mtime || a.path.localeCompare(b.path));
      return { q, total: hits.length, hits: hits.slice(0, MAX_HITS).map(({ mtime: _m, ...h }) => h) };
    },
  };
}

/** `GET /api/hub/wiki` (the index), `?path=` (a page), `?q=` (search). Anything but GET is 405; a bad or unknown path is 404. */
export async function serveWiki(service: WikiService, method: string | undefined, search: URLSearchParams, res: ServerResponse): Promise<void> {
  res.setHeader('Allow', 'GET');
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(body));
  };
  if (method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  try {
    if (search.has('path')) {
      const d = await service.doc(search.get('path'));
      if (!d) { send(404, { error: 'not found' }); return; }
      send(200, d);
    } else if (search.has('q')) {
      send(200, await service.search(search.get('q')));
    } else {
      send(200, await service.index());
    }
  } catch { send(500, { error: 'wiki read failed' }); }
}
