// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { HubMode, XtgData } from '../../shared/hub-types';
import { buildSns, type SnsRaw } from '../../shared/sns';
import { foldTg, tgToday, xHeadline } from '../../shared/xtg';
import { TelegramTab, XTab } from './XtgTabs';
afterEach(cleanup);

const NOW = Date.parse('2026-11-13T04:00:00Z');
const raw: SnsRaw = { xPosts: [{ id: '1', at: new Date(NOW - 2 * 3_600_000).toISOString(), kind: 'post', text: '글', imp: 5, likes: 1, rt: 0, rep: 0 }], replies: [], tgPosts: [], followers: [] };
const sns = buildSns({ raw, subs: [], daily: [], now: NOW });
const tg = foldTg([
  { id: 'a', at: '2026-11-13T09:00:00+09:00', lane: 'hot', source: '@arena', title: '아레나에 새 에이전트가 올라왔어요', href: 'https://x.com/arena/status/1', ours: [{ channel: '@cblaboratory', href: 'https://t.me/cblaboratory/9' }], topic: 'ai', forwarded: false },
  { id: 'b', at: '2026-11-13T08:00:00+09:00', lane: 'report', source: 'Glassnode', title: '비트코인 반등 연료가 말라가요', href: 'https://g.io/1', ours: [], topic: 'crypto', forwarded: false },
]);
const xtg: XtgData = {
  ok: true, reason: null, asOf: '2026-11-13T04:00:00Z', scannedAt: '2026-11-13T12:50:00+09:00',
  news: [{ id: '1', headline: '구글이 안경 사전예약을 열었어요', why: '안경에서 말로 부르는 AI네요.', source: '@GeminiApp', at: '2026-11-13T01:41:28+09:00', href: 'https://x.com/GeminiApp/status/1', importance: 4, proof: '공식 발표' }],
  watch: [
    { id: 'w1', author: '@AravSrinivas', text: 'Thank you Jensen', href: 'https://x.com/a/status/1', at: null, kind: 'news', views: 1, perHour: 88000 },
    { id: 'w2', author: '@WatcherGuru', text: 'JUST IN: Binance', href: 'https://x.com/w/status/2', at: null, kind: 'market', views: 1, perHour: 140000 },
  ],
  work: [{ label: '답글 후보', state: '손볼 후보 6개 대기', at: null }], tg, forwardOn: false, lastForwardAt: '2026-11-04T00:45:22+09:00',
};
const mode = { id: 'yapping', name: 'SNS 성과', state: 'ok', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], sns, xtg, page: { headline: '', decision: '', kpis: [], sections: [] } } as unknown as HubMode;

describe('X tab', () => {
  it('leads with the headline, then must-know, 지금 작업 중, the watch feed, own performance, and a folded 자동화 상태', () => {
    const { container } = render(<XTab mode={mode} now={NOW} />);
    expect(screen.getByTestId('x-headline').textContent).toBe(xHeadline(sns, xtg.news.length));
    const names = [...container.querySelectorAll('section[aria-label], details')].map((e) => e.getAttribute('aria-label') ?? 'details');
    expect(names.slice(0, 5)).toEqual(['꼭 알아야 할 소식', '지금 작업 중', '감시 중 좋은 글', '내 계정 성과', 'details']);
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(within(screen.getByLabelText('꼭 알아야 할 소식')).getAllByRole('listitem')).toHaveLength(xtg.news.length);
    expect(container.querySelector('details')!.hasAttribute('open')).toBe(false);
  });
  it('filters the watch feed by 시장', () => {
    render(<XTab mode={mode} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: '시장' }));
    const feed = screen.getByLabelText('감시 중 좋은 글');
    expect(within(feed).getAllByRole('listitem')).toHaveLength(1);
    expect(feed.textContent).toContain('@WatcherGuru');
  });
  it('shows only the X card in 내 계정 성과 and says 수집 전 honestly without records', () => {
    render(<XTab mode={{ ...mode, xtg: { ...xtg, ok: false, news: [], watch: [], work: [], tg: [] } }} now={NOW} />);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getAllByText(/운영 기록을 읽지 못했어요/).length).toBeGreaterThan(0);
  });
});

describe('Telegram tab', () => {
  it('headline count equals the feed lines for today', () => {
    render(<TelegramTab mode={mode} now={NOW} />);
    const today = tgToday(tg, NOW).today.length;
    expect(screen.getByTestId('telegram-headline').textContent).toContain(`${today}건`);
    expect(within(screen.getByLabelText('모아보기')).getAllByRole('listitem')).toHaveLength(tg.length);
  });
  it('filters by source and topic and links the original and our post', () => {
    render(<TelegramTab mode={mode} now={NOW} />);
    const agg = screen.getByLabelText('모아보기');
    fireEvent.change(within(agg).getByLabelText('출처'), { target: { value: '@arena' } });
    expect(within(agg).getAllByRole('listitem')).toHaveLength(1);
    expect(within(agg).getByRole('link', { name: '원문 보기' }).getAttribute('href')).toBe('https://x.com/arena/status/1');
    expect(within(agg).getByRole('link', { name: '@cblaboratory에서 보기' }).getAttribute('href')).toBe('https://t.me/cblaboratory/9');
    fireEvent.change(within(agg).getByLabelText('출처'), { target: { value: '' } });
    fireEvent.click(within(agg).getByRole('button', { name: '코인' }));
    expect(within(agg).getAllByRole('listitem')).toHaveLength(1);
  });
  it('shows only the Telegram cards in 채널 성과', () => {
    render(<TelegramTab mode={mode} now={NOW} />);
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });
});
