import { describe, expect, it } from 'vitest';
import type { ProjectEntry, SessionEntry } from './session-types';
import { SLIM_AUTO, SLIM_RECENT, inGroup, listCounts, mergeProjects, sessionPage, slimProjects } from './sessionPage';

const s = (id: string, t: number, o: Partial<SessionEntry> = {}): SessionEntry => ({ sessionId: id, account: 'a', cwd: '/w', projectDir: '/p', file: `/f/${id}`, title: `title ${id}`, lastModified: t, sizeBytes: 1, ...o });
const proj = (cwd: string, sessions: SessionEntry[], pinned = false): ProjectEntry => ({ cwd, name: cwd, pinned, sessions });
const ids = (ps: readonly ProjectEntry[]) => ps.flatMap((p) => p.sessions.map((x) => x.sessionId));

/** 250 ordinary, 150 automated, 3 aged (60일), 2 archived by hand, 1 pinned old one. */
function fixture() {
  const plain = Array.from({ length: 250 }, (_, i) => s(`p${i}`, 10_000 - i));
  const auto = Array.from({ length: 150 }, (_, i) => s(`x${i}`, 9_000 - i, { codexExec: true }));
  const aged = [1, 2, 3].map((i) => s(`old${i}`, 10 + i, { archived: true, aged: true, title: `옛날 회의 ${i}` }));
  const hand = [s('h1', 5_000, { archived: true }), s('h2', 4_000, { archived: true })];
  const pin = s('pin', 1);
  return { projects: [proj('/w', [...plain, ...auto, ...aged, ...hand, pin]), proj('/empty', [])], pins: ['pin'] };
}

describe('slim session list (sessionPage)', () => {
  it('carries pins, the newest SLIM_RECENT ordinary, SLIM_AUTO automated and hand-archived ones; aged ones stay out', () => {
    const { projects, pins } = fixture();
    const slim = slimProjects(projects, pins);
    const got = ids(slim.projects);
    expect(got).toContain('pin');
    expect(got.filter((x) => x.startsWith('p') && x !== 'pin')).toHaveLength(SLIM_RECENT);
    expect(got.filter((x) => x.startsWith('x'))).toHaveLength(SLIM_AUTO);
    expect(got).toEqual(expect.arrayContaining(['h1', 'h2']));
    expect(got.some((x) => x.startsWith('old'))).toBe(false);
    expect(slim.projects.map((p) => p.cwd)).toEqual(['/w', '/empty']); // an empty folder (폴더 열기) stays
    expect(slim.counts).toEqual({ total: 406, auto: 150, archived: 5 });
  });

  it('counts and the pages behind them come from the same set: every group pages out exactly its count', () => {
    const { projects, pins } = fixture();
    const counts = listCounts(projects, pins);
    for (const group of ['auto', 'archived', 'all'] as const) {
      const seen: string[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const page = sessionPage(projects, pins, { group, offset, limit: 40 });
        seen.push(...ids(page.projects));
        offset = page.next;
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen.length).toBe(group === 'all' ? counts.total : counts[group]);
    }
  });

  it('a title search covers every session, archived (60일 included) too; an id finds one session', () => {
    const { projects, pins } = fixture();
    const hit = sessionPage(projects, pins, { group: 'all', q: '옛날 회의', offset: 0, limit: 100 });
    expect(hit.total).toBe(3);
    expect(hit.projects.flatMap((p) => p.sessions).every((x) => x.archived && x.aged)).toBe(true);
    expect(ids(sessionPage(projects, pins, { group: 'all', id: 'x149', offset: 0, limit: 100 }).projects)).toEqual(['x149']);
    expect(sessionPage(projects, pins, { group: 'all', id: 'nope', offset: 0, limit: 100 })).toEqual({ projects: [], total: 0, offset: 0, next: null });
  });

  it('pinned automated runs are not counted under 자동 실행', () => {
    const e = s('x', 1, { autoRun: true });
    expect(inGroup('auto', e, new Set(['x']))).toBe(false);
    expect(inGroup('auto', e, new Set())).toBe(true);
    expect(inGroup('auto', { ...e, archived: true }, new Set())).toBe(false);
  });

  it('mergeProjects: the list wins for a session it has, pages add the rest (new folders at the end)', () => {
    const base = [proj('/w', [s('a', 5, { title: 'fresh' })])];
    const extra = [proj('/w', [s('a', 5, { title: 'stale' }), s('b', 9)]), proj('/z', [s('c', 1)])];
    const out = mergeProjects(base, extra);
    expect(out.map((p) => [p.cwd, ids([p])])).toEqual([['/w', ['b', 'a']], ['/z', ['c']]]);
    expect(out[0]!.sessions.find((x) => x.sessionId === 'a')!.title).toBe('fresh');
    expect(mergeProjects(base, [])).toBe(base);
    expect(mergeProjects(base, [proj('/w', [s('a', 5)])])).toBe(base);
  });
});
