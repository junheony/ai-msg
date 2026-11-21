// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { BlogNaverMetrics, BlogPost, BlogResponse } from '../../shared/blog-types';
import { TabTopProvider } from './controls/TabNext';
import { CtlProvider } from './controls/context';
import type { CtlApi } from './controls/api';
import { filledLabels, tabView } from './__fixtures__/onePrimary';
import { BlogPage, blogFacts, missingText, nextLine, publishedPosts, summaryLine, upcomingPosts, whenText } from './BlogPanel';

afterEach(cleanup);
/** The hub always gives the page its tab context (HubView); the conclusion and numbers live in TabTop. */
const page = (api: Parameters<typeof BlogPage>[0]['api']) => render(<TabTopProvider value={{ mode: 'blog', now: Date.now() }}><BlogPage api={api} /></TabTopProvider>);

const post = (over: Partial<BlogPost>): BlogPost => ({ id: over.title ?? 'p', title: 'p', state: 'DRAFT', channel: 'naver', owner: 'naver-bot', scheduledAt: null, publishedAt: null, url: null, ...over });
const response = (over: Partial<BlogResponse> = {}): BlogResponse => ({
  posts: [], rejected: 0, skipped: 0, sources: { pipeline: 'ok', singlePosts: 'ok' },
  naver: { state: 'missing', updatedAt: null, weeklyViews: [], neighbors: null, metrics: null }, ...over,
});

describe('blog lists', () => {
  it('keeps approved, ready and dated posts as upcoming, soonest first and undated last', () => {
    const list = upcomingPosts([
      post({ title: 'undated', state: 'APPROVED' }), post({ title: 'later', state: 'READY', scheduledAt: '2026-11-12' }),
      post({ title: 'soon', state: 'DRAFT', scheduledAt: '2026-11-10' }), post({ title: 'plain draft' }), post({ title: 'done', state: 'DONE' }),
    ]);
    expect(list.map((p) => p.title)).toEqual(['soon', 'later', 'undated']);
  });
  it('lists published posts newest first', () => {
    const list = publishedPosts([post({ title: 'a', state: 'DONE', publishedAt: '2026-11-01' }), post({ title: 'b', state: 'DONE', publishedAt: '2026-11-06' })]);
    expect(list.map((p) => p.title)).toEqual(['b', 'a']);
  });
  it('names the next dated post under the headline, and says when its day has passed', () => {
    const ps = [post({ title: 'undated', state: 'APPROVED' }), post({ title: '태국 TDAC', state: 'READY', scheduledAt: '2026-11-10' })];
    expect(nextLine(ps, Date.parse('2026-11-09T00:00:00Z'))).toBe('다음 발행 11.10 · 네이버 · 태국 TDAC');
    expect(nextLine(ps, Date.parse('2026-11-11T00:00:00Z'))).toMatch(/^예정일 지남 11.10/);
    expect(nextLine([post({ title: 'undated', state: 'APPROVED' })], 0)).toBeNull();
  });
  it('counts the same posts as the board, and a dated draft says it is still a draft', () => {
    const ps = [post({ title: 'a', state: 'APPROVED' }), post({ title: 'b', state: 'READY' }), post({ title: 'd', state: 'DRAFT', scheduledAt: '2026-11-10' }), post({ title: 'x', state: 'DONE' })];
    expect(summaryLine(ps)).toBe('승인된 2편이 발행을 기다리고, 1편이 나갔어요.');
    expect(nextLine(ps, Date.parse('2026-11-09T00:00:00Z'))).toBe('다음 발행 11.10 · 네이버 · d (아직 초안)');
  });
  it('shows KST and never invents an hour', () => {
    expect(whenText('2026-11-06T14:08:00Z')).toBe('11.06 23:08');
    expect(whenText('2026-11-06')).toBe('11.06');
  });
});

describe('BlogPage', () => {
  it('draws nothing for 네이버 before its file exists (no empty box), and has no write controls', async () => {
    page({ get: async () => response({ posts: [post({ title: '승인 글', state: 'APPROVED' })] }) });
    await screen.findByTestId('blog-upcoming');
    expect(screen.queryByTestId('blog-naver')).toBeNull();
    expect(screen.queryByTestId('blog-naver-fold')).toBeNull();
    expect(document.body.textContent).not.toContain('데이터 대기 중');
    expect(within(screen.getByTestId('blog-upcoming')).getByText('승인 글')).toBeTruthy();
    expect(screen.getByTestId('blog-upcoming').textContent).toContain('날짜 미정 1편');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['다시 불러오기']);
  });
  it('puts every channel under the one blog bot and links a published post', async () => {
    page({ get: async () => response({ posts: [post({ title: '네이버 글', state: 'DONE', url: 'https://blog.naver.com/a/1', publishedAt: '2026-11-06' }), post({ title: '티스토리 글', channel: 'tistory', owner: 'blog-auto' })] }) });
    // one bot lane for every channel (2026-11-11 통합), each channel its own row
    await waitFor(() => expect(screen.getByTestId('blog-owner-naver-bot').textContent).toContain('티스토리 글'));
    expect(screen.getByTestId('blog-owner-naver-bot').textContent).toContain('네이버 블로그 자동 운영봇');
    expect(screen.queryByTestId('blog-owner-blog-auto')).toBeNull();
    expect(within(screen.getByTestId('blog-published')).getByRole('link').getAttribute('href')).toBe('https://blog.naver.com/a/1');
  });
  it('shows views and neighbours once the file exists', async () => {
    page({ get: async () => response({ naver: { state: 'ok', updatedAt: '2026-11-09T01:00:00+09:00', weeklyViews: [{ week: '2026-W45', views: 1200 }], neighbors: { total: 90, mutual: 40, pending: 3 }, metrics: null } }) });
    const naver = await screen.findByTestId('blog-naver');
    expect(naver.textContent).toContain('서로이웃40');
    expect(naver.textContent).not.toContain('데이터 대기 중');
  });
  it('says what failed when the first load fails', async () => {
    page({ get: async () => { throw new Error('서버가 응답하지 않았어요 (500).'); } });
    expect((await screen.findByTestId('tab-say')).textContent).toMatch(/서버가 응답하지 않았어요/);
  });
  it('opens with the conclusion and the numbers; the board and lists are folded; no path on screen', async () => {
    page({ get: async () => response({ naver: { state: 'invalid', updatedAt: null, weeklyViews: [], neighbors: null, metrics: null }, posts: [post({ title: 'a', state: 'APPROVED' }), post({ title: 'b', state: 'READY' }), post({ title: 'c', state: 'DONE', publishedAt: '2026-11-06' })] }) });
    expect((await screen.findByTestId('tab-say')).textContent).toBe('승인된 2편이 발행을 기다리고, 1편이 나갔어요.');
    expect(screen.getByTestId('tab-nums').textContent).toBe('발행 대기2편발행됨1편');
    for (const id of ['blog-board-fold', 'blog-lists-fold']) expect((screen.getByTestId(id) as HTMLDetailsElement).open).toBe(false);
    expect(document.querySelector('.bl-voice')).toBeNull();
    expect(document.body.textContent).not.toMatch(/~\/|\.json|\.md\b/);
  });
});

describe('blogFacts', () => {
  it('the 발행 대기 number is the board\'s 승인됨 + 발행 대기 columns, from the same posts as the headline', () => {
    const posts = [post({ title: 'a', state: 'APPROVED' }), post({ title: 'b', state: 'READY' }), post({ title: 'c', state: 'READY' }), post({ title: 'd', state: 'DONE' }), post({ title: 'e' })];
    const f = blogFacts(posts, Date.parse('2026-11-10T00:00:00Z'));
    const waiting = posts.filter((p) => p.state === 'APPROVED' || p.state === 'READY').length;
    expect(f.nums!.find((n) => n.label === '발행 대기')!.value).toBe(`${waiting}편`);
    expect(f.say).toContain(`${waiting}편이 발행을 기다리고`);
    expect(f.nums!.map((n) => n.label)).toEqual(['발행 대기', '발행됨', '초안']);
    expect(blogFacts(posts.slice(0, 4), 0).nums!.map((n) => n.label)).toEqual(['발행 대기', '발행됨']);
  });
});

const metrics = (over: Partial<BlogNaverMetrics> = {}): BlogNaverMetrics => ({
  asOf: '2026-11-21T06:34:10+09:00', yesterday: { date: '2026-11-20', views: null }, views7d: null, views7dPartial: 174, views7dPrev: null, wowPct: null,
  views30d: 331, views30dComplete: false, views30dDays: 6,
  daily: [{ date: '2026-11-14', views: 75 }, { date: '2026-11-15', views: 99, partial: true }, { date: '2026-11-16', views: null }, { date: '2026-11-17', views: null }],
  topPosts: [], cadence7d: 13, cadenceTarget: 14, adpost: { state: 'checking', label: '확인 중' },
  coverage: { from: '2026-11-14', to: '2026-11-15', missing: ['2026-11-16', '2026-11-17'], note: '~/.msg/blog/x.json 으로 넣으세요' }, ...over,
});
const withMetrics = (m: BlogNaverMetrics | null, posts: BlogPost[] = []) => response({ posts, naver: { state: 'ok', updatedAt: '2026-11-21T06:34:10+09:00', weeklyViews: [], neighbors: null, metrics: m } });

describe('네이버 성과', () => {
  it('sits above the folded board and says what is missing instead of showing zeros', async () => {
    page({ get: async () => withMetrics(metrics(), [post({ title: '글', state: 'DONE', publishedAt: '2026-11-06' }), post({ title: '티', state: 'DONE', channel: 'tistory' })]) });
    const perf = await screen.findByTestId('blog-perf');
    expect(perf.compareDocumentPosition(screen.getByTestId('blog-board-fold')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const t = perf.textContent!;
    expect(t).toContain('어제 11.20아직 없어요');
    expect(t).toContain('174회일부 날짜만');
    expect(t).toContain('6일치만');
    expect(t).toContain('발행한 글1편');
    expect(t).toContain('11.16–11.17 일별 조회수가 아직 없어요. 통계를 넣으면 채워집니다.');
    expect(t).toContain('글별 조회수는 아직 없어요.');
    expect(t).toContain('최근 7일에 13편 올렸어요. 목표 14편까지 1편 남았어요.');
    expect(screen.getByTestId('blog-adpost').textContent).toBe('애드포스트 확인 중');
    expect(t).not.toMatch(/~\/|\.json/);
    expect(document.querySelector('.bl-daily .bl-bar')).not.toBeNull();
    expect(document.querySelectorAll('.bl-daily .bl-bar')).toHaveLength(2);
    expect(document.querySelectorAll('.bl-daily .bl-bar-slot')).toHaveLength(4);
    expect(document.querySelectorAll('.bl-daily .bl-bar[data-partial]')).toHaveLength(1);
  });
  it('shows a full week with change and the top posts', async () => {
    page({ get: async () => withMetrics(metrics({ yesterday: { date: '2026-11-20', views: 40 }, views7d: 300, views7dPrev: 250, wowPct: 20, views30dComplete: true, views30d: 900, cadence7d: 14, topPosts: [{ id: 'a', title: '인기 글', url: 'https://blog.naver.com/a/1', views: 120, delta: -5 }] })) });
    const perf = await screen.findByTestId('blog-perf');
    expect(perf.textContent).toContain('▲ 20%');
    expect(perf.textContent).toContain('300회');
    expect(perf.textContent).not.toContain('일부 날짜만');
    expect(within(screen.getByTestId('blog-top')).getByRole('link').getAttribute('href')).toBe('https://blog.naver.com/a/1');
    expect(screen.getByTestId('blog-top').textContent).toContain('▼ 5');
    expect(screen.getByTestId('blog-cadence').textContent).toContain('목표 14편을 채웠어요');
  });
  it('keeps a plain empty state when the file has no metrics', async () => {
    page({ get: async () => withMetrics(null) });
    expect((await screen.findByTestId('blog-perf')).textContent).toContain('조회수 자료가 아직 없어요');
  });
  it('writes a run of missing days as a range and scattered ones as a count', () => {
    expect(missingText(['2026-11-16', '2026-11-17', '2026-11-18'])).toBe('11.16–11.18');
    expect(missingText(['2026-11-16', '2026-11-18'])).toBe('2일');
    expect(missingText([])).toBeNull();
  });
});

describe('BlogPage · 채운 버튼 하나 (재채점 P0-2)', () => {
  it('추천 3장이 와도 고정 카드의 「실행」 하나만 채운다', async () => {
    const api = { tab: async () => tabView('blog'), tabAct: async () => ({ say: '' }), tabRun: async () => ({ say: '' }) } as unknown as CtlApi;
    const { container } = render(<CtlProvider value={{ feed: { api, state: null, runs: [], error: null, refresh: () => {} }, compose: () => {} }}><TabTopProvider value={{ mode: 'blog', now: Date.now() }}><BlogPage api={{ get: async () => response({ posts: [post({ title: '승인 글', state: 'APPROVED' }), post({ title: '네이버 글', state: 'DONE', url: 'https://blog.naver.com/a/1', publishedAt: '2026-11-06' })] }) }} /></TabTopProvider></CtlProvider>);
    await screen.findByTestId('blog-upcoming');
    await screen.findByTestId('next-pinned');
    expect(filledLabels(container)).toEqual(['실행']);
  });
});

describe('BlogPage · 열 머리 고정 위치', () => {
  it('고정된 열 머리는 페이지 머리줄 높이만큼 내려와 붙는다 (머리줄 밑에 가려지지 않게)', () => {
    const css = readFileSync('src/ui/hub/blog.css', 'utf8');
    expect(css).toMatch(/\.bl-columns \{[^}]*position: sticky; top: var\(--bl-top, 0px\)/);
  });
});
