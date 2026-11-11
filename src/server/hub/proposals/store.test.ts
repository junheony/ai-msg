import { mkdtemp, readFile, stat, writeFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProposalStore, currentVersion, FILES } from './store';
import { DEFAULT_PARAMS } from './rules';
import { aProposal } from './testkit';

let dir = '';
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'ep-store-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const mode = async (f: string) => ((await stat(path.join(dir, f))).mode & 0o777);

describe('store', () => {
  it('logs are appended, never rewritten, and 0600', async () => {
    const s = createProposalStore(dir), p = aProposal();
    await s.appendEvent('frozen', p, 1); await s.appendEvent('closed', { ...p, status: 'stopped' }, 2);
    const lines = (await readFile(path.join(dir, FILES.events), 'utf8')).trim().split('\n');
    expect(lines).toHaveLength(2); expect(JSON.parse(lines[0]!).type).toBe('frozen'); expect(await mode(FILES.events)).toBe(0o600);
    await s.appendTrial({ t: 3, type: 'trial', decision: 'reject', label: 'x', reason: 'y' });
    expect(await mode(FILES.trials)).toBe(0o600); expect((await s.trials())).toHaveLength(1);
  });
  it('the frozen line stays as written after a later close is appended', async () => {
    const s = createProposalStore(dir), p = aProposal();
    await s.appendEvent('frozen', p, 1); await s.appendEvent('closed', { ...p, status: 'target' }, 2);
    const ev = await s.events<{ type: string; p: { status: string; ver: number } }>();
    expect(ev[0]!.p.status).toBe('pending'); expect(ev[1]!.p.status).toBe('target'); expect(ev[0]!.p.ver).toBe(ev[1]!.p.ver);
  });
  it('a torn last line is skipped, earlier lines survive', async () => {
    const s = createProposalStore(dir);
    await s.appendTrial({ t: 1, type: 'trial', label: 'a', reason: 'r' });
    await appendFile(path.join(dir, FILES.trials), '{"t":2,"type":"tri');
    expect((await s.trials()).map((t) => t.label)).toEqual(['a']);
  });
  it('limit returns the newest lines', async () => {
    const s = createProposalStore(dir);
    for (let i = 0; i < 5; i++) await s.appendTrial({ t: i, type: 'trial', label: `l${i}`, reason: '' });
    expect((await s.trials(2)).map((t) => t.label)).toEqual(['l3', 'l4']);
  });
  it('first load seeds v1 with the default params; a stored registry is returned as is', async () => {
    const s = createProposalStore(dir), r = await s.loadVersions(5);
    expect(r.current).toBe(1); expect(currentVersion(r).params).toEqual(DEFAULT_PARAMS); expect(await mode(FILES.versions)).toBe(0o600);
    const v2 = { ...r, current: 2, versions: [...r.versions, { ...r.versions[0]!, ver: 2, parent: 1 }] };
    await s.saveVersions(v2); expect((await s.loadVersions(9)).current).toBe(2);
  });
  it('a corrupt registry falls back to the seed instead of throwing', async () => {
    await writeFile(path.join(dir, FILES.versions), '{nope');
    expect((await createProposalStore(dir).loadVersions(1)).current).toBe(1);
  });
  it('live state round-trips and defaults when missing', async () => {
    const s = createProposalStore(dir);
    expect(await s.loadLive()).toEqual({ active: [], recent: [], cool: {}, cursor: 0 });
    await s.saveLive({ active: [aProposal()], recent: [], cool: { 'A:LONG': 5 }, cursor: 7 });
    const l = await s.loadLive(); expect(l.cursor).toBe(7); expect(l.active).toHaveLength(1); expect(await mode(FILES.live)).toBe(0o600);
  });
});
