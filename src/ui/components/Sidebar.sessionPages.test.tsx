// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Sidebar } from './Sidebar';
import { mergeProjects, type ListCounts } from '../../shared/sessionPage';
import type { ProjectEntry, SessionEntry } from '../../shared/session-types';

const noop = () => {};
const now = Date.now();
const s = (id: string, title: string, o: Partial<SessionEntry> = {}): SessionEntry => ({ sessionId: id, account: 'b', cwd: '/w', projectDir: '/p', file: `/f/${id}`, title, lastModified: now - 1000, sizeBytes: 1, ...o });
const p = (sessions: SessionEntry[]): ProjectEntry => ({ cwd: '/w', name: 'w', pinned: false, sessions });
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });

/** The App side in small: pages land in the list the sidebar gets (sessions_loaded). */
function Host({ initial, counts, fetchFn }: { initial: ProjectEntry[]; counts: ListCounts; fetchFn: typeof fetch }) {
  const [projects, setProjects] = useState(initial);
  return <Sidebar projects={projects} listCounts={counts} onSessionsLoaded={(more) => setProjects((cur) => mergeProjects(cur, more))} fetchFn={fetchFn}
    currentSessionId={null} onOpen={noop} onNew={noop} onRefresh={noop} onArchive={noop} onOpenSettings={noop} />;
}

describe('Sidebar on a slim list (보관됨 / 자동 실행 pages, 세션 검색)', () => {
  afterEach(cleanup);

  it('보관됨 counts the server total; opening it fetches a page, 더 보기 the next, and the count stays the rows + what is left', async () => {
    const old = Array.from({ length: 3 }, (_, i) => s(`a${i}`, `old ${i}`, { archived: true, aged: true, lastModified: now - 70 * 86_400_000 - i }));
    const fetchFn = vi.fn(async (url: string) => {
      const q = new URL(url, 'http://x').searchParams;
      expect(q.get('group')).toBe('archived');
      const off = Number(q.get('offset') ?? 0);
      return json({ projects: [p(old.slice(off, off + 2))], total: 3, offset: off, next: off + 2 < 3 ? off + 2 : null });
    }) as unknown as typeof fetch;
    render(<Host initial={[p([s('live', 'live')])]} counts={{ total: 4, auto: 0, archived: 3 }} fetchFn={fetchFn} />);
    const group = screen.getByTestId('archived-group');
    fireEvent.click(within(group).getByRole('button', { name: '보관됨 3' }));
    await waitFor(() => expect(group.querySelectorAll('li')).toHaveLength(2));
    // Headline 3 = 2 rows + 1 left.
    expect(within(group).getByRole('button', { name: '보관됨 3' })).toBeTruthy();
    fireEvent.click(within(group).getByRole('button', { name: '더 보기 (1개 남음)' }));
    await waitFor(() => expect(group.querySelectorAll('li')).toHaveLength(3));
    expect(within(group).queryByRole('button', { name: /더 보기/ })).toBeNull();
    expect(within(group).getByRole('button', { name: '보관됨 3' })).toBeTruthy();
    expect(group.textContent).toContain('60일 지남');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('a 60-day session has no 보관 해제 in its menu (it comes back by itself on a new turn)', async () => {
    const aged = s('a0', 'old', { archived: true, aged: true });
    const hand = s('h0', 'by hand', { archived: true });
    render(<Host initial={[p([aged, hand])]} counts={{ total: 2, auto: 0, archived: 2 }} fetchFn={vi.fn() as unknown as typeof fetch} />);
    const group = screen.getByTestId('archived-group');
    fireEvent.click(within(group).getByRole('button', { name: '보관됨 2' }));
    const rows = Array.from(group.querySelectorAll('li'));
    const menuOf = (title: string) => {
      fireEvent.click(within(rows.find((r) => r.textContent?.includes(title))!).getByLabelText('세션 메뉴'));
      const items = screen.getAllByRole('menuitem').map((m) => m.textContent);
      fireEvent.keyDown(window, { key: 'Escape' });
      return items;
    };
    expect(menuOf('by hand')).toContain('보관 해제');
    expect(menuOf('old')).not.toContain('보관 해제');
  });

  it('a title search asks the server for every session; an archived match counts under 보관됨', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      const q = new URL(url, 'http://x').searchParams;
      expect(q.get('group')).toBe('all');
      expect(q.get('q')).toBe('분기');
      return json({ projects: [p([s('a9', '지난 분기 정리', { archived: true, aged: true })])], total: 1, offset: 0, next: null });
    }) as unknown as typeof fetch;
    render(<Host initial={[p([s('live', 'live')])]} counts={{ total: 2, auto: 0, archived: 1 }} fetchFn={fetchFn} />);
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    fireEvent.change(screen.getByLabelText('세션 검색'), { target: { value: '분기' } });
    await waitFor(() => expect(within(screen.getByTestId('archived-group')).getByRole('button', { name: '보관됨 1' })).toBeTruthy());
    expect(fetchFn).toHaveBeenCalledTimes(1);
    // The match is shown unfolded, marked as archived (60일 지남), without pressing 보관됨.
    const group = screen.getByTestId('archived-group');
    expect(within(group).getByRole('button', { name: '보관됨 1' }).getAttribute('aria-expanded')).toBe('true');
    expect(group.querySelectorAll('li')).toHaveLength(1);
    expect(group.textContent).toContain('지난 분기 정리');
    expect(group.textContent).toContain('60일 지남');
    // A press folds it for this search; clearing the search leaves 보관됨 folded as before (the default list hides it).
    fireEvent.click(within(group).getByRole('button', { name: '보관됨 1' }));
    expect(group.querySelectorAll('li')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('세션 검색'), { target: { value: '' } });
    const after = screen.getByTestId('archived-group');
    expect(within(after).getByRole('button', { name: /^보관됨/ }).getAttribute('aria-expanded')).toBe('false');
    expect(after.querySelectorAll('li')).toHaveLength(0);
  });

  it('자동 실행 counts the server total and pages in on open', async () => {
    const runs = [s('x1', 'run 1', { codexExec: true }), s('x2', 'run 2', { codexExec: true })];
    const fetchFn = vi.fn(async () => json({ projects: [p(runs)], total: 2, offset: 0, next: null })) as unknown as typeof fetch;
    render(<Host initial={[p([s('live', 'live'), runs[0]!])]} counts={{ total: 3, auto: 2, archived: 0 }} fetchFn={fetchFn} />);
    const group = screen.getByTestId('autorun-group');
    fireEvent.click(within(group).getByRole('button', { name: '자동 실행 2' }));
    await waitFor(() => expect(group.querySelectorAll('li')).toHaveLength(2));
    expect(within(group).queryByRole('button', { name: /더 보기/ })).toBeNull();
  });
});
