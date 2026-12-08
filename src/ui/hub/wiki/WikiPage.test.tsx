// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WikiDoc, WikiIndex, WikiSearch } from '../../../shared/wiki-types';
import type { WikiApi } from './api';
import { Marked, WikiPage, sortedDocs } from './WikiPage';

const NOW = Date.parse('2026-12-08T22:00:00+09:00');
const meta = (path: string, title: string, over: Record<string, unknown> = {}) => ({ path, title, folder: path.includes('/') ? path.split('/')[0]! : '', mtime: NOW - 86_400_000, size: 100, updated: null, ...over });
const INDEX: WikiIndex = {
  file: 'ok',
  docs: [
    meta('00-start-here-rules.md', '시작 규칙'), meta('bots/ai-msg.md', 'Ai-MSG 봇'), meta('bots/quant.md', 'QUANT 봇'),
    meta('work/decisions.md', '결정 기록'), meta('log/2026-11.md', '11월 기록', { updated: '2026-11-30' }), meta('log/2026-12.md', '12월 기록', { updated: '2026-12-07' }),
  ],
  recent: [{ path: 'bots/ai-msg.md', at: '2026-12-08T09:00:00+09:00', line: '봇 노트가 추가됐어요.' }],
  openDecisions: [{ n: 1, text: 'MSG 판매 모델과 라이선스', area: 'Ai-MSG' }, { n: 6, text: '2판 디자인과 이관', area: 'Trading ROOM' }],
  settled: [{ date: '2026-12-06', text: '아티스트 프로젝트 중단' }],
  pinned: [{ path: 'work/decisions.md', label: '결정 기록' }, { path: '00-start-here-rules.md', label: '시작 규칙' }],
};
const doc = (path: string, body: string, over: Partial<WikiDoc> = {}): WikiDoc => ({ path, title: path, body, mtime: NOW, truncated: false, hidden: 0, lastAt: '2026-12-08T09:00:00+09:00', ...over });
const mkApi = (over: Partial<WikiApi> = {}): WikiApi => ({
  index: async () => INDEX,
  doc: async (p) => doc(p, `# ${p}\n\n본문 [규칙](../00-start-here-rules.md) [웹](https://example.com) [서버](/home/max/x.md)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n![그림](https://evil.example/x.png)`),
  search: async (q): Promise<WikiSearch> => ({ q, total: 1, hits: [{ path: 'bots/ai-msg.md', title: 'Ai-MSG 봇', folder: 'bots', snippet: '… deploy queue restarts once', score: 5 }] }),
  ...over,
});

beforeEach(() => { history.replaceState(null, '', '/'); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Marked / sortedDocs', () => {
  it('marks every typed word, case-insensitively', () => {
    const { container } = render(<p><Marked text="Deploy the queue" q="deploy QUEUE" /></p>);
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Deploy', 'queue']);
  });
  it('lists a folder by name, but log and handoff newest first', () => {
    expect(sortedDocs(INDEX.docs, 'bots').map((d) => d.path)).toEqual(['bots/ai-msg.md', 'bots/quant.md']);
    expect(sortedDocs(INDEX.docs, 'log').map((d) => d.path)).toEqual(['log/2026-12.md', 'log/2026-11.md']);
  });
});

describe('WikiPage', () => {
  it('opens on the recent changes, with the shortcuts and the folders beside them, and says it is read-only', async () => {
    render(<WikiPage api={mkApi()} now={NOW} />);
    const recent = await screen.findByTestId('wiki-recent-sec');
    expect(within(recent).getByText('Ai-MSG 봇 노트')).toBeTruthy();
    expect(within(recent).getByText('봇 노트가 추가됐어요.')).toBeTruthy();
    expect(within(recent).getByText('오늘')).toBeTruthy();
    const shortcuts = screen.getByRole('region', { name: '바로가기' });
    expect(within(shortcuts).getAllByRole('link').map((a) => a.textContent)).toEqual(['결정 기록', '시작 규칙']);
    const folders = screen.getByRole('region', { name: '폴더' });
    expect(within(folders).getAllByRole('link').map((a) => a.textContent)).toEqual(['처음', '기본 문서1', '작업 · 결정1', '봇별 노트2', '월별 기록2']);
    expect(screen.getByText(/읽기 전용/)).toBeTruthy();
  });

  it('browses a folder, then opens a page as rendered markdown without script, remote pictures or server paths', async () => {
    render(<WikiPage api={mkApi()} now={NOW} />);
    await screen.findByTestId('wiki-recent');
    fireEvent.click(within(screen.getByRole('region', { name: '폴더' })).getByText('봇별 노트'));
    const list = await screen.findByTestId('wiki-folder');
    expect(within(list).getAllByRole('link').map((a) => a.querySelector('.wk-row-t')?.textContent)).toEqual(['Ai-MSG 봇 노트', 'QUANT 봇 노트']);
    expect(location.hash).toBe('#wiki=dir:bots');
    fireEvent.click(within(list).getByText('Ai-MSG 봇 노트'));
    const article = await screen.findByTestId('wiki-doc');
    expect(location.hash).toBe('#wiki=doc:bots/ai-msg.md');
    expect(article.querySelector('table')).toBeTruthy();
    expect(article.querySelector('script')).toBeNull();
    expect(article.querySelector('img')).toBeNull();
    const web = within(article).getByText('웹') as HTMLAnchorElement;
    expect(web.getAttribute('target')).toBe('_blank');
    expect(web.getAttribute('rel')).toContain('noopener');
    expect(within(article).getByText('서버').closest('a')).toBeNull();
    expect(article.querySelector('.wk-title')?.textContent).toBe('Ai-MSG 봇 노트');
  });

  it('follows a link to another wiki page inside the tab', async () => {
    history.replaceState(null, '', '#wiki=doc:bots/ai-msg.md');
    const docFn = vi.fn(mkApi().doc);
    render(<WikiPage api={mkApi({ doc: docFn })} now={NOW} />);
    const article = await screen.findByTestId('wiki-doc');
    fireEvent.click(within(article).getByText('규칙'));
    await waitFor(() => expect(docFn).toHaveBeenLastCalledWith('00-start-here-rules.md'));
    expect(location.hash).toBe('#wiki=doc:00-start-here-rules.md');
  });

  it('searches as you type, marks the words, and Esc clears back to the start', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const search = vi.fn(mkApi().search);
    render(<WikiPage api={mkApi({ search })} now={NOW} />);
    await screen.findByTestId('wiki-recent');
    const box = screen.getByPlaceholderText('위키에서 찾기');
    fireEvent.change(box, { target: { value: '봇' } });
    const hits = await screen.findByTestId('wiki-hits');
    // 검색 결과에는 한국어 제목만 보인다 (본문 인용 줄은 개발자 글자가 섞여 뺐다). 검색어는 제목 안에서 표시된다.
    expect([...hits.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['봇']);
    expect(hits.querySelector('.wk-row-s')).toBeNull();
    expect(search).toHaveBeenCalledWith('봇');
    expect(location.hash).toBe('#wiki=q:' + encodeURIComponent('봇'));
    fireEvent.keyDown(box, { key: 'Escape' });
    await screen.findByTestId('wiki-recent');
    expect((box as HTMLInputElement).value).toBe('');
  });

  it('says so when nothing matches, when a page is gone, when the server has no wiki, and offers a retry on error', async () => {
    const api = mkApi({ search: async (q) => ({ q, total: 0, hits: [] }), doc: async () => null });
    history.replaceState(null, '', '#wiki=q:zzz');
    const { unmount } = render(<WikiPage api={api} now={NOW} />);
    expect(await screen.findByText(/에 맞는 문서가 없어요/)).toBeTruthy();
    unmount();
    history.replaceState(null, '', '#wiki=doc:gone.md');
    const again = render(<WikiPage api={api} now={NOW} />);
    expect(await screen.findByText(/찾을 수 없어요/)).toBeTruthy();
    again.unmount();
    history.replaceState(null, '', '/');
    const missing = render(<WikiPage api={mkApi({ index: async () => ({ file: 'missing', docs: [], recent: [], pinned: [], openDecisions: [], settled: [] }) })} now={NOW} />);
    expect(await screen.findByText(/위키 폴더가 없어요/)).toBeTruthy();
    missing.unmount();
    let fail = true;
    render(<WikiPage api={mkApi({ index: async () => { if (fail) throw new Error('서버가 응답하지 않았어요'); return INDEX; } })} now={NOW} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /위키 다시 불러오기/ }));
    await screen.findByTestId('wiki-recent');
  });

  it('tells how much was hidden on a page, and that a long page was cut', async () => {
    history.replaceState(null, '', '#wiki=doc:bots/ai-msg.md');
    render(<WikiPage api={mkApi({ doc: async (p) => doc(p, '# 제목\n\n본문', { hidden: 3, truncated: true }) })} now={NOW} />);
    expect(await screen.findByText(/3곳은 가려서 보여줘요/)).toBeTruthy();
    expect(screen.getByText(/앞부분만/)).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('제목').length).toBe(1)); // the page's own heading is not repeated above it
  });

  it('leaves the page\'s opening `updated:` line (with its file paths) out of the reading', async () => {
    history.replaceState(null, '', '#wiki=doc:bots/ai-msg.md');
    render(<WikiPage api={mkApi({ doc: async (p) => doc(p, 'updated: 2026-11-22, source: handoff/HANDOFF.md\n\n# Ai-MSG\n\n본문') })} now={NOW} />);
    const article = await screen.findByTestId('wiki-doc');
    expect(article.querySelector('.wk-md')?.textContent).not.toContain('updated:');
    expect(article.querySelector('.wk-src')).toBeNull();
  });

  it('leads the home with the open decisions, then the settled ones, then the changed pages, each with a plain Korean line', async () => {
    render(<WikiPage api={mkApi()} now={NOW} />);
    const open = await screen.findByTestId('wiki-open');
    expect(within(open).getByText('MSG 판매 모델과 라이선스')).toBeTruthy();
    expect(within(open).getByText('Trading ROOM')).toBeTruthy();
    const settled = screen.getByTestId('wiki-settled');
    expect(within(settled).getByText('아티스트 프로젝트 중단')).toBeTruthy();
    const order = [...document.querySelectorAll('.wk-sec')].map((s) => s.getAttribute('data-testid'));
    expect(order).toEqual(['wiki-open', 'wiki-settled', 'wiki-recent-sec']);
  });
});
