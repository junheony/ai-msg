// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BlogPost, BlogResponse } from '../../shared/blog-types';
import { BlogPage, nextLine, publishedPosts, summaryLine, upcomingPosts, whenText } from './BlogPanel';

afterEach(cleanup);

const post = (over: Partial<BlogPost>): BlogPost => ({ id: over.title ?? 'p', title: 'p', state: 'DRAFT', channel: 'naver', owner: 'naver-bot', scheduledAt: null, publishedAt: null, url: null, ...over });
const response = (over: Partial<BlogResponse> = {}): BlogResponse => ({
  posts: [], rejected: 0, skipped: 0, sources: { pipeline: 'ok', singlePosts: 'ok' },
  naver: { state: 'missing', updatedAt: null, weeklyViews: [], neighbors: null }, ...over,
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
  it('shows 데이터 대기 중 when the 네이버 file does not exist, and has no write controls', async () => {
    render(<BlogPage api={{ get: async () => response({ posts: [post({ title: '승인 글', state: 'APPROVED' })] }) }} />);
    expect((await screen.findByTestId('blog-naver-wait')).textContent).toContain('데이터 대기 중');
    expect(within(screen.getByTestId('blog-upcoming')).getByText('승인 글')).toBeTruthy();
    expect(screen.getByTestId('blog-upcoming').textContent).toContain('날짜 미정 1편');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['다시 불러오기']);
  });
  it('puts every channel under the one blog bot and links a published post', async () => {
    render(<BlogPage api={{ get: async () => response({ posts: [post({ title: '네이버 글', state: 'DONE', url: 'https://blog.naver.com/a/1', publishedAt: '2026-11-06' }), post({ title: '티스토리 글', channel: 'tistory', owner: 'blog-auto' })] }) }} />);
    // one bot lane for every channel (2026-11-11 통합), each channel its own row
    await waitFor(() => expect(screen.getByTestId('blog-owner-naver-bot').textContent).toContain('티스토리 글'));
    expect(screen.getByTestId('blog-owner-naver-bot').textContent).toContain('네이버 블로그 자동 운영봇');
    expect(screen.queryByTestId('blog-owner-blog-auto')).toBeNull();
    expect(within(screen.getByTestId('blog-published')).getByRole('link').getAttribute('href')).toBe('https://blog.naver.com/a/1');
  });
  it('shows views and neighbours once the file exists', async () => {
    render(<BlogPage api={{ get: async () => response({ naver: { state: 'ok', updatedAt: '2026-11-09T01:00:00+09:00', weeklyViews: [{ week: '2026-W45', views: 1200 }], neighbors: { total: 90, mutual: 40, pending: 3 } } }) }} />);
    const naver = await screen.findByTestId('blog-naver');
    expect(naver.textContent).toContain('서로이웃40');
    expect(naver.textContent).not.toContain('데이터 대기 중');
  });
  it('says what failed when the first load fails', async () => {
    render(<BlogPage api={{ get: async () => { throw new Error('서버가 응답하지 않았어요 (500).'); } }} />);
    expect(await screen.findByText(/서버가 응답하지 않았어요/)).toBeTruthy();
  });
});
