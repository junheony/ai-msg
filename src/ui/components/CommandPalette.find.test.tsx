// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CommandPalette, type PaletteSession } from './CommandPalette';
import { findSessionsByTitle } from '../sessionApi';

const s = (id: string, title: string, o: Partial<PaletteSession> = {}): PaletteSession => ({ sessionId: id, title, cwd: '/w', project: 'w', lastModified: 1, ...o });
const noop = () => {};

describe('⌘K 세션 search reaches every session (the sidebar list is slim)', () => {
  afterEach(cleanup);

  it('adds the server matches the loaded list lacks, once each, an archived one marked 보관됨; opening it opens that session', async () => {
    const findSessions = vi.fn(async () => [s('live', '분기 계획'), s('old', '지난 분기 정리', { archived: true })]);
    const onOpenSession = vi.fn();
    render(<CommandPalette sessions={[s('live', '분기 계획')]} actions={[]} findSessions={findSessions} onOpenSession={onOpenSession} onClose={noop} />);
    fireEvent.change(screen.getByLabelText('세션 검색 또는 명령'), { target: { value: '분기' } });
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    expect(findSessions).toHaveBeenCalledWith('분기');
    const old = screen.getAllByRole('option')[1]!;
    expect(old.textContent).toContain('지난 분기 정리');
    expect(old.textContent).toContain('w · 보관됨');
    fireEvent.click(old);
    expect(onOpenSession).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'old' }));
  });

  it('a failed server search keeps the local matches', async () => {
    const findSessions = vi.fn(async () => { throw new Error('down'); });
    render(<CommandPalette sessions={[s('live', '분기 계획')]} actions={[]} findSessions={findSessions} onOpenSession={noop} onClose={noop} />);
    fireEvent.change(screen.getByLabelText('세션 검색 또는 명령'), { target: { value: '분기' } });
    await waitFor(() => expect(findSessions).toHaveBeenCalled());
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  it('findSessionsByTitle asks /api/sessions/page for group=all with the words', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      const q = new URL(url, 'http://x').searchParams;
      expect([q.get('group'), q.get('q')]).toEqual(['all', '분기']);
      return new Response(JSON.stringify({ projects: [{ cwd: '/w', name: 'w', pinned: false, sessions: [{ sessionId: 'old', account: 'b', cwd: '/w', projectDir: '/p', file: '/f', title: '지난 분기', lastModified: 1, sizeBytes: 1, archived: true }] }], total: 1, offset: 0, next: null }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await findSessionsByTitle('분기', 30, fetchFn)).toMatchObject([{ sessionId: 'old', project: 'w', archived: true }]);
  });
});
