import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SessionIndex } from './SessionIndex';
import { INDEX_CACHE_VERSION, mapLimit, readIndexCache, writeIndexCache } from './indexCache';
import { ARCHIVE_AFTER_MS } from '../../shared/session-types';
import { rootsOf } from '../../shared/accounts.testkit';

const L = (o: unknown) => JSON.stringify(o) + '\n';
const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const ID3 = '33333333-3333-4333-8333-333333333333';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 22);

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true }))); });
async function tmp(): Promise<string> {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-idxcache-'));
  dirs.push(d);
  return d;
}

async function writeSession(root: string, id: string, title: string, mtimeMs: number): Promise<string> {
  const d = path.join(root, '-w-proj');
  await fs.mkdir(d, { recursive: true });
  const f = path.join(d, `${id}.jsonl`);
  await fs.writeFile(f, L({ type: 'user', cwd: '/w/proj', sessionId: id, message: { role: 'user', content: title } }));
  await fs.utimes(f, mtimeMs / 1000, mtimeMs / 1000);
  return f;
}

async function setup() {
  const base = await tmp();
  const root = path.join(base, 'claude');
  await fs.mkdir(root);
  const cacheFile = path.join(base, 'cfg', 'session-index-cache.json');
  const make = (now = NOW) => new SessionIndex({ roots: rootsOf({ a: root }), pinnedFile: path.join(base, 'pins.json'), cacheFile, now: () => now });
  return { base, root, cacheFile, make };
}

/** A session as the list shows it (decorated: archived / aged). */
const listed = (idx: SessionIndex, id: string) => idx.projects().flatMap((p) => p.sessions).find((s) => s.sessionId === id);
const titles = (idx: SessionIndex) => idx.projects().flatMap((p) => p.sessions).map((s) => s.title).sort();

describe('세션 목록 디스크 캐시 (indexCache)', () => {
  it('reads back what it wrote; missing / corrupt / other version say why and give nothing', async () => {
    const d = await tmp();
    const f = path.join(d, 'c.json');
    expect(await readIndexCache(f)).toEqual({ data: null, reason: 'missing' });
    await writeIndexCache(f, { claude: { files: [] } }, 5);
    expect(await readIndexCache(f)).toEqual({ data: { version: INDEX_CACHE_VERSION, savedAt: 5, sources: { claude: { files: [] } } } });
    expect((await fs.stat(f)).mode & 0o777).toBe(0o600);
    expect((await fs.readdir(d)).filter((x) => x.endsWith('.tmp'))).toEqual([]);
    await fs.writeFile(f, '{"version":1,"sources":{"cl'); // cut off mid-write
    expect(await readIndexCache(f)).toEqual({ data: null, reason: 'corrupt' });
    await fs.writeFile(f, JSON.stringify({ version: INDEX_CACHE_VERSION + 1, savedAt: 1, sources: {} }));
    expect(await readIndexCache(f)).toEqual({ data: null, reason: 'version' });
  });

  it('mapLimit keeps order and never runs more than the limit at once', async () => {
    let live = 0, peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 2)); live--; return n * 2; });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBe(3);
  });

  it('a restart serves the cached list before any scan; the scan then adds, updates and drops what moved on disk', async () => {
    const { root, make } = await setup();
    const f1 = await writeSession(root, ID1, 'one', NOW - DAY);
    const f2 = await writeSession(root, ID2, 'two', NOW - DAY);
    const first = make();
    await first.refresh();
    await first.saveCache();

    // Changed on disk while down: ID1 grew (new title line read from the head), ID2 removed, ID3 added.
    await fs.writeFile(f1, L({ type: 'user', cwd: '/w/proj', sessionId: ID1, message: { role: 'user', content: 'one edited' } }) + L({ type: 'assistant', message: { role: 'assistant', content: 'x' } }));
    await fs.utimes(f1, (NOW - 1000) / 1000, (NOW - 1000) / 1000);
    await fs.rm(f2);
    await writeSession(root, ID3, 'three', NOW - 500);

    const second = make();
    expect(await second.loadCache()).toEqual({ sessions: 2 });
    expect(titles(second)).toEqual(['one', 'two']); // the cache as saved, before any file is read
    expect(second.isScanned()).toBe(false);
    await second.refresh();
    expect(second.isScanned()).toBe(true);
    expect(titles(second)).toEqual(['one edited', 'three']);
    expect(second.lookup(ID2)).toBeNull();
  });

  it('a rescan re-reads only files whose mtime or size moved', async () => {
    const { root, make } = await setup();
    await writeSession(root, ID1, 'one', NOW - DAY);
    const f2 = await writeSession(root, ID2, 'two', NOW - DAY);
    const first = make();
    await first.refresh();
    await first.saveCache();
    const second = make();
    await second.loadCache();
    // Same size and mtime, different bytes: a cache hit keeps the cached title (the file is not opened).
    await fs.writeFile(f2, L({ type: 'user', cwd: '/w/proj', sessionId: ID2, message: { role: 'user', content: 'TWO' } }));
    await fs.utimes(f2, (NOW - DAY) / 1000, (NOW - DAY) / 1000);
    await second.refresh();
    expect(titles(second)).toEqual(['one', 'two']);
  });

  it('a corrupt cache or one from another version is ignored: the scan builds the list and rewrites the cache', async () => {
    const { root, cacheFile, make } = await setup();
    await writeSession(root, ID1, 'one', NOW - DAY);
    await fs.mkdir(path.dirname(cacheFile), { recursive: true });
    for (const bad of ['not json', JSON.stringify({ version: INDEX_CACHE_VERSION + 1, savedAt: 1, sources: { claude: { files: [['x', 'a', 1, 1, null]] } } })]) {
      await fs.writeFile(cacheFile, bad);
      const idx = make();
      expect(await idx.loadCache()).toEqual({ sessions: 0, reason: bad === 'not json' ? 'corrupt' : 'version' });
      expect(titles(idx)).toEqual([]);
      await idx.refresh();
      expect(titles(idx)).toEqual(['one']);
      await idx.saveCache();
      expect((await readIndexCache(cacheFile)).data?.version).toBe(INDEX_CACHE_VERSION);
    }
  });

  it('rows that do not validate are skipped, the rest load', async () => {
    const { root, cacheFile, make } = await setup();
    const f1 = await writeSession(root, ID1, 'one', NOW - DAY);
    const first = make();
    await first.refresh();
    await first.saveCache();
    const data = (await readIndexCache(cacheFile)).data!;
    const claude = data.sources.claude as { files: unknown[] };
    claude.files.push(['/x/bad.jsonl', 'a', 'not a number', 1, null], 'junk');
    await writeIndexCache(cacheFile, data.sources);
    const idx = make();
    expect(await idx.loadCache()).toEqual({ sessions: 1 });
    expect(idx.lookup(ID1)?.file).toBe(f1);
  });
});

describe('60일 보관 (aged)', () => {
  it('59 days quiet: in the list; 61 days: archived and aged; pinned: kept out of aging', async () => {
    const { root, make } = await setup();
    await writeSession(root, ID1, 'fifty-nine', NOW - 59 * DAY);
    await writeSession(root, ID2, 'sixty-one', NOW - 61 * DAY);
    await writeSession(root, ID3, 'pinned old', NOW - 90 * DAY);
    const idx = make();
    idx.setKeep((id) => id === ID3);
    await idx.refresh();
    const by = new Map(idx.projects().flatMap((p) => p.sessions).map((s) => [s.sessionId, s]));
    expect(by.get(ID1)).not.toHaveProperty('archived');
    expect(by.get(ID1)).not.toHaveProperty('aged');
    expect(by.get(ID2)).toMatchObject({ archived: true, aged: true });
    expect(by.get(ID3)).not.toHaveProperty('aged');
    expect(ARCHIVE_AFTER_MS).toBe(60 * DAY);
  });

  it('the boundary is computed at read time: the same cached file ages once the clock passes 60 days', async () => {
    const { root, make } = await setup();
    await writeSession(root, ID1, 'edge', NOW - 59 * DAY);
    const a = make();
    await a.refresh();
    await a.saveCache();
    expect(listed(a, ID1)).toBeDefined();
    expect(listed(a, ID1)).not.toHaveProperty('aged');
    const later = make(NOW + 2 * DAY);
    await later.loadCache();
    expect(listed(later, ID1)).toMatchObject({ archived: true, aged: true });
  });

  it('a new turn in an aged session (file touched) brings it back', async () => {
    const { root, make } = await setup();
    const f = await writeSession(root, ID1, 'old', NOW - 61 * DAY);
    const idx = make();
    await idx.refresh();
    expect(listed(idx, ID1)).toMatchObject({ aged: true });
    await fs.appendFile(f, L({ type: 'assistant', message: { role: 'assistant', content: 'again' } }));
    await fs.utimes(f, NOW / 1000, NOW / 1000);
    await idx.refresh();
    expect(listed(idx, ID1)).toBeDefined();
    expect(listed(idx, ID1)).not.toHaveProperty('aged');
    expect(listed(idx, ID1)).not.toHaveProperty('archived');
  });
});
