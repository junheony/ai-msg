import { describe, expect, it } from 'vitest';
import { needsYou, needsYouLine } from './needsYou';
import type { ProjectEntry } from '../shared/session-types';

const s = (id: string, cwd: string, title: string) => ({ sessionId: id, account: 'a' as const, cwd, projectDir: '/p', file: `/f/${id}`, title, lastModified: 1, sizeBytes: 1 });
const projects: ProjectEntry[] = [
  { cwd: '/w/one', name: 'one', sessions: [s('a', '/w/one', '첫째'), s('b', '/w/one', '둘째'), s('c', '/w/one', '  ')] },
  { cwd: '/w/two', name: 'two', sessions: [s('d', '/w/two', '넷째'), s('e', '/w/two', '다섯째')] },
] as ProjectEntry[];
const card = (sessionId: string | null, cwd = '/w/one') => ({ sessionId, cwd });

describe('needsYou (확인할 세션)', () => {
  it('waiting cards first in arrival order, then unread newest first', () => {
    const n = needsYou({ waiting: [card('d', '/w/two'), card('b')], unread: ['a', 'e'], projects, focused: null });
    expect(n.items.map((x) => [x.sessionId, x.kind])).toEqual([['d', 'waiting'], ['b', 'waiting'], ['e', 'done'], ['a', 'done']]);
    expect([n.waiting, n.done]).toEqual([2, 2]);
    expect(n.next?.sessionId).toBe('d');
  });
  it('a session with two cards, or waiting and unread at once, counts once as waiting', () => {
    const n = needsYou({ waiting: [card('b'), card('b')], unread: ['b', 'a'], projects, focused: null });
    expect(n.items.map((x) => [x.sessionId, x.kind])).toEqual([['b', 'waiting'], ['a', 'done']]);
    expect(n.waiting + n.done).toBe(n.items.length);
  });
  it('the focused session counts but is never the jump target', () => {
    const n = needsYou({ waiting: [card('b')], unread: ['a'], projects, focused: 'b' });
    expect(n.items).toHaveLength(2);
    expect(n.next?.sessionId).toBe('a');
    expect(needsYou({ waiting: [card('b')], unread: [], projects, focused: 'b' }).next).toBeNull();
  });
  it('unread that runs again is not 끝남; unread the list does not hold is left out; a card without a session is skipped', () => {
    const act = (sessionId: string, running: boolean, bg = 0) => ({ sessionId, cwd: '/w/one', turnId: 't', running, bg, forMs: 0 });
    const n = needsYou({ waiting: [card(null)], unread: ['a', 'b', 'gone'], projects, activity: [act('a', true), act('b', false, 1)], focused: null });
    expect(n.items).toEqual([]);
    expect(n.next).toBeNull();
  });
  it('titles come from the list; a blank one or an unlisted waiting session shows its folder', () => {
    const n = needsYou({ waiting: [card('x', '/w/new/'), card('c')], unread: [], projects, focused: null });
    expect(n.items.map((x) => x.title)).toEqual(['new 폴더', 'one 폴더']);
    expect(needsYou({ waiting: [], unread: ['d'], projects, desktop: [], focused: null }).items[0]).toMatchObject({ title: '넷째', cwd: '/w/two' });
  });
  it('needsYouLine leaves a zero part out', () => {
    expect(needsYouLine({ waiting: 2, done: 3 })).toBe('승인 대기 2 · 끝남 3');
    expect(needsYouLine({ waiting: 0, done: 1 })).toBe('끝남 1');
    expect(needsYouLine({ waiting: 1, done: 0 })).toBe('승인 대기 1');
  });
});
