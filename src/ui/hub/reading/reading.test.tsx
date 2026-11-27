// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DesignRef, DesignRefsResponse } from '../../../shared/design-types';
import type { ResearchArticle, ResearchResponse, ResearchSource } from '../../../shared/research-types';
import { DesignPage } from '../design/DesignGallery';
import { ResearchPage } from '../research/ResearchPanel';
import { DesignIndex, designHeadline, sortRefs } from './DesignIndex';
import { READING_KEY, readingOn } from './flag';
import { ResearchIndex, filterTags, researchHeadline } from './ResearchIndex';
import { josa, koDate, tagText } from './text';

afterEach(() => { cleanup(); localStorage.clear(); history.replaceState(null, '', '/'); });

const ref = (name: string, over: Partial<DesignRef> = {}): DesignRef => ({ name, url: `https://example.com/${name}`, stars: 1500, license: 'MIT', category: '모션', descKo: `${name} 설명`, useKo: `${name} 쓸모`, source: 'test', ...over });
const dres = (items: DesignRef[], over: Partial<DesignRefsResponse> = {}): DesignRefsResponse => ({ items, file: 'ok', skipped: 0, ...over });
const LIST = [ref('alpha', { category: '안티슬롭', stars: 14466 }), ref('beta'), ref('gamma', { category: '안티슬롭', stars: null, license: null }), ref('delta', { category: '컴포넌트', stars: 90000 })];

const art = (id: string, over: Partial<ResearchArticle> = {}): ResearchArticle => ({ id, title: `제목 ${id}`, date: '2026-11-01', summary: `${id} 요약`, tags: ['RWA'], url: `https://example.com/${id}`, source: 'AI-Crypto 리서치', ...over });
const src = (name: string, over: Partial<ResearchSource> = {}): ResearchSource => ({ name, url: `https://www.${name.toLowerCase()}.io/`, focus: `${name} 설명`, category: 'Data', ownerPick: false, ...over });
const rres = (over: Partial<ResearchResponse> = {}): ResearchResponse => ({ articles: [], sources: [], files: { articles: 'ok', sources: 'ok' }, skipped: { articles: 0, sources: 0 }, ...over });
const ok = <T,>(r: T) => ({ get: async () => r });
const NOW = new Date('2026-11-28T00:00:00');

describe('flag', () => {
  it('is off by default, ?reading=1 turns it on and remembers, ?reading=0 forgets', () => {
    expect(readingOn({ search: '' }, localStorage)).toBe(false);
    expect(readingOn({ search: '?hub=design&reading=1' }, localStorage)).toBe(true);
    expect(localStorage.getItem(READING_KEY)).toBe('1');
    expect(readingOn({ search: '?hub=design' }, localStorage)).toBe(true);
    expect(readingOn({ search: '?reading=0' }, localStorage)).toBe(false);
    expect(readingOn({ search: '' }, localStorage)).toBe(false);
  });
  it('off: the tabs are exactly the old screens', async () => {
    render(<DesignPage api={ok(dres(LIST))} />);
    expect(await screen.findAllByTestId('design-card')).toHaveLength(4);
    expect(screen.queryByTestId('design-index')).toBeNull();
  });
  it('on: both tabs show the index screens', async () => {
    localStorage.setItem(READING_KEY, '1');
    render(<><DesignPage api={ok(dres(LIST))} /><ResearchPage api={ok(rres({ articles: [art('a')] }))} /></>);
    expect(await screen.findByTestId('design-index')).toBeTruthy();
    expect(await screen.findByTestId('research-index')).toBeTruthy();
    expect(screen.queryByTestId('design-card')).toBeNull();
  });
});

describe('text helpers', () => {
  it('josa follows the last syllable', () => {
    expect(josa('안티슬롭', '이', '가')).toBe('이');
    expect(josa('디자인 스킬', '이', '가')).toBe('이');
    expect(josa('컴포넌트', '이', '가')).toBe('가');
    expect(josa('영상', '이', '가')).toBe('이');
  });
  it('dates and tags read as words', () => {
    expect(koDate('2026-11-23', NOW)).toBe('11월 23일');
    expect(koDate('2025-01-02', NOW)).toBe('2025년 1월 2일');
    expect(tagText('pre-IPO-perp-arb')).toBe('pre IPO perp arb');
    expect(tagText('AI Infra / IPO')).toBe('AI Infra·IPO');
  });
});

describe('DesignIndex', () => {
  it('headline counts the same list the index and the rows show (boss:count-mismatch)', async () => {
    render(<DesignIndex api={ok(dres(LIST))} />);
    const h = await screen.findByTestId('design-headline');
    expect(h.textContent).toBe('레퍼런스 4곳, 안티슬롭이 2곳으로 가장 많아요.');
    expect(h.textContent).toBe(designHeadline(LIST));
    expect(screen.getAllByTestId('design-row')).toHaveLength(4);
    const index = screen.getByRole('navigation', { name: '분류' });
    expect(within(index).getByRole('button', { name: /전체\s*4/ })).toBeTruthy();
    expect(screen.getByTestId('design-count').textContent).toBe(''); // the whole count lives in the headline only (boss:dup-content)
  });
  it('groups by shelf in the index order; a shelf filter and search narrow the rows and the count', async () => {
    render(<DesignIndex api={ok(dres(LIST))} />);
    const shelves = (await screen.findAllByRole('heading', { level: 3 })).map((e) => e.textContent);
    expect(shelves).toEqual(['안티슬롭2', '모션1', '컴포넌트1']);
    fireEvent.click(screen.getByRole('button', { name: /^컴포넌트/ }));
    expect(screen.getAllByTestId('design-row')).toHaveLength(1);
    expect(screen.getByTestId('design-count').textContent).toBe('4곳 중 1곳');
    fireEvent.click(screen.getByRole('button', { name: /^전체/ }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '없는말' } });
    expect(screen.getByText(/맞는 레퍼런스가 없어요/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '조건 지우기' }));
    expect(screen.getAllByTestId('design-row')).toHaveLength(4);
  });
  it('별 많은 순 sorts by stars, unknown last', async () => {
    expect(sortRefs(LIST, 'stars').map((r) => r.name)).toEqual(['delta', 'alpha', 'beta', 'gamma']);
    render(<DesignIndex api={ok(dres(LIST))} />);
    fireEvent.click(await screen.findByRole('button', { name: '별 많은 순' }));
    expect(screen.getAllByTestId('design-row').map((r) => within(r).getByRole('link').textContent)).toEqual(['delta', 'alpha', 'beta', 'gamma']);
  });
  it('a wrapped name keeps its last word with the outside-link mark', async () => {
    render(<DesignIndex api={ok(dres([ref('Blockworks 0xResearch')]))} />);
    const a = within(await screen.findByTestId('design-row')).getByRole('link');
    expect(a.textContent).toBe('Blockworks 0xResearch');
    expect(a.querySelector('.dx-tail')!.textContent).toBe('0xResearch');
    expect(a.querySelector('.dx-tail svg')).toBeTruthy();
  });
  it('links open in a new tab', async () => {
    render(<DesignIndex api={ok(dres(LIST))} />);
    const a = within((await screen.findAllByTestId('design-row'))[0]!).getByRole('link');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toContain('noopener');
  });
  it('loading, error with retry, missing and invalid files each say one sentence', async () => {
    const { unmount } = render(<DesignIndex api={{ get: () => new Promise<DesignRefsResponse>(() => {}) }} />);
    expect(screen.getByRole('status').textContent).toContain('불러오는 중');
    unmount();
    let calls = 0;
    const { unmount: u2 } = render(<DesignIndex api={{ get: async () => { calls++; if (calls === 1) throw new Error('서버가 응답하지 않았어요 (502).'); return dres(LIST); } }} />);
    expect((await screen.findByRole('alert')).textContent).toContain('레퍼런스 목록을 열지 못했어요.');
    fireEvent.click(screen.getByRole('button', { name: /다시 불러오기/ }));
    expect(await screen.findByTestId('design-index')).toBeTruthy();
    u2();
    const { unmount: u3 } = render(<DesignIndex api={ok(dres([], { file: 'missing' }))} />);
    expect(await screen.findByText('아직 모아 둔 레퍼런스가 없어요.')).toBeTruthy();
    u3();
    render(<DesignIndex api={ok(dres([], { file: 'invalid' }))} />);
    expect((await screen.findByRole('alert')).textContent).toContain('형식이 맞지 않아요');
  });
});

describe('ResearchIndex', () => {
  const ARTS = [art('pin', { pinned: true, date: '2026-11-02' }), art('new', { date: '2026-11-23', tags: ['토큰화주식', 'HIP3'] }), art('old', { date: '2026-10-31', tags: ['토큰화주식'] }), art('daily', { date: '2026-12-30', updatedDaily: true, tags: ['AI Compute'] })];
  it('headline: the count and the newest dated piece (a daily piece has no news date)', () => {
    expect(researchHeadline(ARTS, NOW)).toBe('검증한 글 4편, 가장 최근 글은 11월 23일이에요.');
    expect(researchHeadline([art('d', { updatedDaily: true })], NOW)).toBe('검증한 글 1편이 있어요.');
  });
  it('only tags on two or more pieces become filters', () => {
    expect(filterTags(ARTS)).toEqual([['토큰화주식', 2]]);
  });
  it('the cover is the first piece and is not repeated in the list (boss:dup-content); the counts agree', async () => {
    render(<ResearchIndex api={ok(rres({ articles: ARTS, sources: [src('Kaiko', { ownerPick: true }), src('Dune')] }))} />);
    const cover = await screen.findByTestId('research-lead');
    expect(within(cover).getByRole('heading').textContent).toBe('제목 pin');
    expect(within(cover).getByText('고정한 글')).toBeTruthy(); // older than the headline's newest: the label says why it leads
    const rows = screen.getAllByTestId('research-card');
    expect(rows.map((r) => within(r).getByRole('heading').textContent)).toEqual(['제목 new', '제목 old', '제목 daily']);
    expect(screen.getByTestId('research-headline').textContent).toContain(`${ARTS.length}편`);
    expect(screen.getByRole('button', { name: /^전체/ }).textContent).toBe(`전체${ARTS.length}`);
    expect(within(screen.getByTestId('research-group-pick')).getByText('Kaiko')).toBeTruthy();
    expect(screen.getAllByTestId('research-source')).toHaveLength(2);
  });
  it('a filter lists every matching piece, cover included, and hides the cover', async () => {
    render(<ResearchIndex api={ok(rres({ articles: ARTS }))} />);
    fireEvent.click(await screen.findByRole('button', { name: /^토큰화주식/ }));
    expect(screen.queryByTestId('research-lead')).toBeNull();
    expect(screen.getAllByTestId('research-card')).toHaveLength(2);
  });
  it('empty, invalid and failed reads keep the sources and say what happened', async () => {
    const { unmount } = render(<ResearchIndex api={ok(rres({ sources: [src('Dune')] }))} />);
    expect(await screen.findByText('아직 실린 글이 없어요.')).toBeTruthy();
    expect(screen.getByTestId('research-source')).toBeTruthy();
    unmount();
    const { unmount: u2 } = render(<ResearchIndex api={ok(rres({ files: { articles: 'invalid', sources: 'ok' } }))} />);
    expect((await screen.findByRole('alert')).textContent).toContain('형식이 맞지 않아요');
    u2();
    render(<ResearchIndex api={{ get: async () => { throw new Error('서버에 연결하지 못했어요.'); } }} />);
    expect((await screen.findByRole('alert')).textContent).toContain('리서치를 열지 못했어요.');
  });
});
