import { describe, expect, it } from 'vitest';
import type { ServerMessage } from '../shared/protocol';
import type { ProjectEntry, SessionEntry } from '../shared/session-types';
import { initialState, reducer, type AppState } from './state';

const usage = { cards: [], fetchedAt: 0, error: null, stale: false } as unknown as Extract<ServerMessage, { type: 'hello' }>['usage'];
const s = (id: string, t: number, o: Partial<SessionEntry> = {}): SessionEntry => ({ sessionId: id, account: 'a', cwd: '/w', projectDir: '/p', file: `/f/${id}`, title: id, lastModified: t, sizeBytes: 1, ...o });
const p = (cwd: string, sessions: SessionEntry[]): ProjectEntry => ({ cwd, name: cwd, pinned: false, sessions });
const ids = (st: AppState) => st.projects.flatMap((x) => x.sessions.map((e) => e.sessionId)).sort();
const counts = { total: 3, auto: 0, archived: 2 };

describe('slim list + pages (sessions_loaded)', () => {
  it('a page merges under the list; the next index keeps it (the index copy wins); a new hello starts over', () => {
    let st = reducer(initialState, { type: 'server', msg: { type: 'hello', usage, projects: [p('/w', [s('new', 9)])], listCounts: counts, running: [], codex: { available: false } } });
    expect(st.listCounts).toEqual(counts);
    st = reducer(st, { type: 'sessions_loaded', projects: [p('/w', [s('old1', 1, { archived: true, aged: true })]), p('/z', [s('old2', 2, { archived: true })])] });
    expect(ids(st)).toEqual(['new', 'old1', 'old2']);
    st = reducer(st, { type: 'server', msg: { type: 'index', projects: [p('/w', [s('new', 10, { title: 'renamed' }), s('old1', 1, { title: 'from index' })])], listCounts: counts } });
    expect(ids(st)).toEqual(['new', 'old1', 'old2']);
    expect(st.projects.flatMap((x) => x.sessions).find((e) => e.sessionId === 'old1')!.title).toBe('from index');
    st = reducer(st, { type: 'server', msg: { type: 'hello', usage, projects: [p('/w', [s('new', 10)])], listCounts: counts, running: [], codex: { available: false } } });
    expect(ids(st)).toEqual(['new']);
  });

  it('an empty page or one with nothing new leaves the state as is', () => {
    const st = reducer(initialState, { type: 'server', msg: { type: 'hello', usage, projects: [p('/w', [s('a', 1)])], running: [], codex: { available: false } } });
    expect(st.listCounts).toBeNull();
    expect(reducer(st, { type: 'sessions_loaded', projects: [] })).toBe(st);
    expect(reducer(st, { type: 'sessions_loaded', projects: [p('/w', [s('a', 1)])] })).toBe(st);
  });
});
