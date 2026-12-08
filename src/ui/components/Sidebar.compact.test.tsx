// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Sidebar } from './Sidebar';

const noop = () => {};
const sessions = Array.from({ length: 7 }, (_, i) => ({ sessionId: `s${i}`, account: 'b' as const, cwd: '/w', projectDir: '/p', file: '/f', title: `대화 ${i}`, lastModified: Date.now() - i, sizeBytes: 1 }));
const projects = [{ cwd: '/w', name: 'w', pinned: false, sessions }];
const pins = ['s4', 's2', 's5', 's0', 's3', 's1'];
const titles = () => [...screen.getByTestId('pinned-group').querySelectorAll('.session-title')].map((el) => el.textContent);
const base = { projects, pins, currentSessionId: null, onOpen: noop, onNew: noop, onRefresh: noop };

describe('compact pinned sessions', () => {
  afterEach(cleanup);
  it('searches automated sessions without showing an internal job folder as preview', () => {
    const cwd = '/jobs/20261208-quant-g1-report';
    const job = { ...sessions[0]!, sessionId: 'job', title: '자동 보고서', cwd, engine: 'codex' as const, codexExec: true, imported: true };
    const projects = [{ cwd, name: '20261208-quant-g1-report', pinned: false, sessions: [job] }];
    const onOpen = vi.fn();
    render(<Sidebar {...base} projects={projects} pins={[]} onOpen={onOpen} waiting={['job']} />);
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    fireEvent.change(screen.getByLabelText('세션 검색'), { target: { value: '보고서' } });
    const row = screen.getByText('자동 보고서').closest('li')!;
    expect(row.querySelector('.row-text')?.textContent).toBe('자동 보고서');
    expect(row.querySelector('.session-meta')).toBeNull();
    expect(row.querySelector('.row-status')?.getAttribute('aria-label')).toBe('승인 대기');
    fireEvent.click(within(row).getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith('job', cwd, '자동 보고서');
  });
  it('distinguishes automated search titles while opening the original search result', async () => {
    const hits = ['20261208-quant-g1-g2-g3', '20261207-quant-g1-g2-g3-2', '20261207-quant-g1-g2-g3'].map((job, i) => ({ sessionId: `hit-${i}`, title: `Read /home/max/jobs/${job}/BRIEF.md and carry it out completely`.slice(0, 80), cwd: '/w', account: 'a', engine: 'codex' as const, lastModified: Date.now(), role: 'assistant' as const, snippet: '개선 완료', matchStart: 0, matchLength: 2 }));
    const searchFn = vi.fn(async () => ({ hits, truncated: false }));
    const onOpenHit = vi.fn();
    render(<Sidebar {...base} projects={[]} pins={[]} searchFn={searchFn} onOpenHit={onOpenHit} />);
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    fireEvent.change(screen.getByLabelText('세션 검색'), { target: { value: '개선' } });
    await screen.findByText('QUANT 작업 · 12월 8일');
    const titles = [...screen.getByTestId('search-group').querySelectorAll('.session-title')].map((el) => el.textContent);
    expect(titles).toEqual(['QUANT 작업 · 12월 8일', 'QUANT 작업 · 12월 7일 · 2차', 'QUANT 작업 · 12월 7일']);
    expect(screen.queryByText('검색 중…')).toBeNull();
    fireEvent.click(screen.getByText('QUANT 작업 · 12월 7일 · 2차'));
    expect(onOpenHit).toHaveBeenCalledWith(hits[1]);
  });
  it('retains an engine mark alongside useful preview text', () => {
    const project = { ...projects[0]!, sessions: [{ ...sessions[0]!, engine: 'codex' as const, preview: '검색 결과 정리를 마쳤어요.' }] };
    render(<Sidebar {...base} projects={[project]} pins={[]} />);
    const row = screen.getByText('대화 0').closest('li')!;
    expect(row.querySelector('.meta-text')?.textContent).toBe('검색 결과 정리를 마쳤어요.');
    expect(row.querySelector('.meta-engine.codex')).not.toBeNull();
  });
  it('omits a decorated instruction preview repeating the title while retaining meaningful updates', () => {
    const title = '# 작업 지시 — Reverse-engineer the session layout';
    const echo = { ...sessions[0]!, title, preview: '✦ 작업 지시 — Reverse-engineer the session layout' };
    const update = { ...sessions[1]!, title: '검색 개선', preview: '검색 개선: 결과를 최신순으로 정리했어요.' };
    const onOpen = vi.fn();
    const projects = [{ cwd: '/w', name: 'w', pinned: false, sessions: [echo, update] }];
    render(<Sidebar {...base} projects={projects} pins={[]} onOpen={onOpen} />);
    const row = screen.getByText('Reverse-engineer the session layout').closest('li')!;
    expect(row.querySelector('.session-meta')).toBeNull();
    expect(screen.getByText('검색 개선: 결과를 최신순으로 정리했어요.')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith('s0', '/w', title);
    expect(echo.preview).toBe('✦ 작업 지시 — Reverse-engineer the session layout');
  });
  it('cleans the displayed title while keeping source search, opening and rename text', () => {
    const title = '# 작업 지시 — 세션 찾기 개선';
    const onOpen = vi.fn();
    const projects = [{ cwd: '/w', name: 'w', pinned: false, sessions: [{ ...sessions[0]!, title }] }];
    render(<Sidebar {...base} projects={projects} pins={[]} onOpen={onOpen} onRename={noop} />);
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    fireEvent.change(screen.getByLabelText('세션 검색'), { target: { value: '# 작업 지시' } });
    fireEvent.click(screen.getByText('세션 찾기 개선'));
    expect(onOpen).toHaveBeenCalledWith('s0', '/w', title);
    fireEvent.doubleClick(screen.getByText('세션 찾기 개선'));
    expect((screen.getByLabelText('세션 이름') as HTMLInputElement).value).toBe(title);
  });
  it('starts with no pinned rows so recent conversations lead, then restores saved pin order', () => {
    render(<Sidebar {...base} />);
    expect(titles()).toEqual([]);
    expect(screen.getByText('대화 6')).toBeTruthy();
    const expand = screen.getByRole('button', { name: '전체 고정 6개' });
    expect(expand.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(expand);
    expect(titles()).toEqual(['대화 4', '대화 2', '대화 5', '대화 0', '대화 3', '대화 1']);
    fireEvent.click(screen.getByRole('button', { name: '고정 접기' }));
    expect(titles()).toHaveLength(0);
  });
  it('searches every pin and restores the collapsed list after clearing search', () => {
    render(<Sidebar {...base} />);
    fireEvent.click(screen.getByRole('button', { name: '검색' }));
    const search = screen.getByLabelText('세션 검색');
    fireEvent.change(search, { target: { value: '대화' } });
    expect(titles()).toHaveLength(6);
    expect(screen.queryByRole('button', { name: '전체 고정 6개' })).toBeNull();
    fireEvent.change(search, { target: { value: '대화 1' } });
    expect(titles()).toEqual(['대화 1']);
    fireEvent.change(search, { target: { value: '' } });
    expect(titles()).toHaveLength(0);
  });
  it('keeps hidden pin shortcuts, expanded unpin actions and reorder order', () => {
    const onOpen = vi.fn(), onTogglePin = vi.fn(), onReorderPins = vi.fn();
    const pinShortcut = { current: (_: number) => false };
    render(<Sidebar {...base} onOpen={onOpen} onTogglePin={onTogglePin} onReorderPins={onReorderPins} pinShortcut={pinShortcut} />);
    expect(pinShortcut.current(5)).toBe(true);
    expect(onOpen).toHaveBeenCalledWith('s1', '/w', '대화 1');
    fireEvent.click(screen.getByRole('button', { name: '전체 고정 6개' }));
    const row = screen.getByText('대화 1').closest('li')!;
    fireEvent.keyDown(row.querySelector('.row-open')!, { key: 'ArrowUp', altKey: true });
    expect(onReorderPins).toHaveBeenCalledWith(['s4', 's2', 's5', 's0', 's1', 's3']);
    fireEvent.click(within(row).getByLabelText('세션 메뉴'));
    fireEvent.click(screen.getByRole('menuitem', { name: '고정 해제' }));
    expect(onTogglePin).toHaveBeenCalledWith('s1', false);
  });
});
