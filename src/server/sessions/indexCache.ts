import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * 세션 목록 디스크 캐시: what the last full scan found, so a restart serves the sidebar from disk at once and the
 * background rescan only re-reads files whose mtime / size moved. Only list fields are kept (no transcript text beyond
 * the one-line preview). A file that does not parse, or carries another `version`, is ignored (a full rescan rebuilds it).
 * Bump INDEX_CACHE_VERSION whenever the shape of any source's snapshot changes.
 */
export const INDEX_CACHE_VERSION = 1;
export const INDEX_CACHE_FILE = 'session-index-cache.json';

export type IndexCacheData = {
  version: number;
  savedAt: number;
  /** Per list (claude, codex, grok): whatever that list's `exportCache` returned; each list validates its own part. */
  sources: Record<string, unknown>;
};

export type IndexCacheRead = { data: IndexCacheData } | { data: null; reason: 'missing' | 'corrupt' | 'version' };

export async function readIndexCache(file: string): Promise<IndexCacheRead> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch {
    return { data: null, reason: 'missing' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { data: null, reason: 'corrupt' };
  }
  const o = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  if (!o || typeof o.sources !== 'object' || !o.sources || Array.isArray(o.sources)) return { data: null, reason: 'corrupt' };
  if (o.version !== INDEX_CACHE_VERSION) return { data: null, reason: 'version' };
  return { data: { version: INDEX_CACHE_VERSION, savedAt: typeof o.savedAt === 'number' ? o.savedAt : 0, sources: o.sources as Record<string, unknown> } };
}

/** Atomic (temp file + rename, 0600): a crash mid-write leaves the previous cache, never half a file. */
export async function writeIndexCache(file: string, sources: Record<string, unknown>, now = Date.now()): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  const data: IndexCacheData = { version: INDEX_CACHE_VERSION, savedAt: now, sources };
  await fs.writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
  await fs.rename(tmp, file);
}

/** Runs `tasks` with at most `limit` in flight (heads read on a cold scan: memory stays bounded by `limit` buffers). */
export async function mapLimit<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await task(items[i]!);
    }
  }));
  return out;
}

/** A record-shaped value, or null. */
export const recOf = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** A cached SessionEntry as written by this build: the fields every list reads must be there, with the right types. */
export function isCachedEntry(v: unknown): boolean {
  const e = recOf(v);
  return !!e && typeof e.sessionId === 'string' && typeof e.account === 'string' && typeof e.cwd === 'string' && typeof e.projectDir === 'string'
    && typeof e.file === 'string' && typeof e.title === 'string' && typeof e.lastModified === 'number' && typeof e.sizeBytes === 'number';
}
