// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CtlProvider, type CtlContext } from './controls/context';
import type { HubMode, XtgData } from '../../shared/hub-types';
import { buildSns, type SnsRaw } from '../../shared/sns';
import { foldTg, tgToday, xHeadline } from '../../shared/xtg';
import { TelegramTab, XTab } from './XtgTabs';
afterEach(() => { cleanup(); localStorage.clear(); });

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
    expect(names.filter((n) => n !== '팔로워' && n !== '최근 게시').slice(0, 5)).toEqual(['꼭 알아야 할 소식', '지금 작업 중', '감시 중 좋은 글', 'details', '내 계정 성과']);
    // r11: the hero (last follower value) sits right under the headline, then the number strip; the full cards wait in a fold
    expect(screen.getByTestId('x-headline').nextElementSibling).toBe(screen.getByTestId('x-herorow'));
    expect(screen.getByTestId('x-herorow').firstElementChild).toBe(screen.getByTestId('x-hero'));
    expect(screen.getByTestId('x-herorow').nextElementSibling).toBe(screen.getByTestId('x-numbers'));
    expect(screen.getByTestId('x-perf-more').hasAttribute('open')).toBe(false);
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(within(screen.getByLabelText('꼭 알아야 할 소식')).getAllByRole('listitem')).toHaveLength(xtg.news.length);
    expect(container.querySelector('details')!.hasAttribute('open')).toBe(false);
    expect(screen.getByRole('link', { name: '원문 ▸' }).getAttribute('href')).toBe(xtg.news[0]!.href);
  });
  it('r12: 자동화 상태 줄은 히어로 옆 칸에 있고, 접힌 블록은 같은 말을 되풀이하지 않는다', () => {
    const { container } = render(<XTab mode={mode} now={NOW} />);
    const side = screen.getByTestId('x-auto-status');
    expect(side.parentElement).toBe(screen.getByTestId('x-herorow'));
    expect(side.textContent).toContain('다음 게시 시각 미확인');
    // r13: 아래쪽 「자동화 상세 · 한도·기록」 줄은 없다 — 카드 안 「상세 ›」 를 눌러야 같은 내용이 열린다
    expect(screen.queryByTestId('yapping-automation')).toBeNull();
    fireEvent.click(within(side).getByRole('button', { name: '상세 ›' }));
    const fold = screen.getByTestId('yapping-automation');
    expect(fold.hasAttribute('open')).toBe(true);
    expect(fold.querySelector('summary')!.textContent).not.toContain('다음 게시');
    expect(fold.querySelector('.yp-status')).toBeNull();
    expect(container.querySelectorAll('[data-testid="x-auto-status"]')).toHaveLength(1);
  });
  it('r13: 승인함 슬롯은 히어로 줄 바로 아래(숫자 띠 위) 한 칸, 없으면 그리지 않는다', () => {
    const { container, rerender } = render(<XTab mode={mode} now={NOW} inbox={<div data-testid="inbox-probe" />} />);
    const box = screen.getByTestId('inbox-probe').parentElement!;
    expect(box.className).toBe('xtg-inbox');
    expect(screen.getByTestId('x-herorow').nextElementSibling).toBe(box);
    expect(box.nextElementSibling).toBe(screen.getByTestId('x-numbers'));
    rerender(<XTab mode={mode} now={NOW} />);
    expect(container.querySelector('.xtg-inbox')).toBeNull();
  });
  it('r12: X 값이 하나도 없을 때의 빈 상태도 히어로 안에서 한 번만', () => {
    render(<XTab mode={{ ...mode, sns: undefined }} now={NOW} />);
    expect(screen.getByTestId('x-hero').className).toContain('th-empty');
    expect(screen.getByTestId('x-herorow').contains(screen.getByTestId('x-hero'))).toBe(true);
  });
  it('opens the top 3 must-know items and folds the rest, counting the same list', () => {
    const news = Array.from({ length: 8 }, (_, i) => ({ ...xtg.news[0]!, id: `n${i}`, href: `https://x.com/a/status/${i}` }));
    render(<XTab mode={{ ...mode, xtg: { ...xtg, news } }} now={NOW} />);
    expect(screen.getByTestId('x-headline').textContent).toContain(`${news.length}건`);
    const sec = screen.getByLabelText('꼭 알아야 할 소식');
    const rest = screen.getByTestId('x-news-rest');
    expect(rest.querySelector('summary')!.textContent).toBe(`나머지 ${news.length - 3}건`);
    expect(within(rest).getAllByRole('listitem')).toHaveLength(news.length - 3);
    expect(within(sec).getAllByRole('listitem')).toHaveLength(news.length);
  });
  it('folds the watch feed behind its count and shows each post as an 80-character preview', () => {
    const long = 'BREAKING: '.padEnd(200, 'X');
    render(<XTab mode={{ ...mode, xtg: { ...xtg, watch: [{ ...xtg.watch[0]!, text: long }, xtg.watch[1]!] } }} now={NOW} />);
    const w = screen.getByTestId('x-watch');
    expect(w.hasAttribute('open')).toBe(false);
    expect(w.querySelector('summary')!.textContent).toContain('감시 중 좋은 글 2개');
    const a = within(w).getAllByRole('link')[0]!;
    expect(a.textContent).toBe(`${long.slice(0, 80)}…`);
    expect(a.getAttribute('title')).toBe(long);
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
    const firstScreen = (re: RegExp) => screen.queryAllByText(re).filter((el) => !el.closest('details'));
    // the hero's own empty state (one line + 다시 읽기) is the single place that says 못 읽음
    expect(firstScreen(/읽지 못했어요/)).toHaveLength(screen.queryByTestId('x-hero')?.classList.contains('th-empty') ? 1 : 0);
    expect(firstScreen(/예약 기록을 읽지 못했어요/)).toHaveLength(0);
    expect(firstScreen(/활동 기록을 아직 받지 못했어요/)).toHaveLength(0);
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });
});

describe('X hero (r11)', () => {
  it('shows the last follower value big with its age and the recent posts, never a made-up number', () => {
    const x = sns.channels.find((c) => c.id === 'x')!;
    const withAud = { ...mode, sns: { ...sns, asOf: new Date(NOW - 3 * 3_600_000).toISOString(), channels: sns.channels.map((c) => (c.id === 'x' ? { ...x, audienceNow: 12345 } : c)) } } as unknown as HubMode;
    render(<XTab mode={withAud} now={NOW} />);
    const hero = screen.getByTestId('x-hero');
    expect(hero.textContent).toContain('12,345');
    expect(hero.textContent).toContain('3시간 전 값');
    expect(screen.queryByTestId('hero-spark')).toBeNull();
    expect(within(screen.getByTestId('recent-posts')).getAllByRole('listitem').length).toBeLessThanOrEqual(5);
  });
  it('falls back to one line and a 다시 읽기 button when no value exists at all', () => {
    render(<XTab mode={mode} now={NOW} />);
    const hero = screen.getByTestId('x-hero');
    expect(hero.classList.contains('th-empty')).toBe(true);
    expect(within(hero).getByRole('button', { name: '다시 읽기' })).toBeTruthy();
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
    // one link per row: the original
    expect(within(agg).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['원문 ▸', 'https://x.com/arena/status/1']]);
    fireEvent.change(within(agg).getByLabelText('출처'), { target: { value: '' } });
    fireEvent.click(within(agg).getByRole('button', { name: '코인' }));
    expect(within(agg).getAllByRole('listitem')).toHaveLength(1);
  });
  it('r13: 7일 구독자 기록이 있는 채널만 숫자 아래에 32px 선을 그린다, 없으면 그리지 않는다', () => {
    const DAY = 86_400_000;
    const subs = [6, 4, 2, 0].map((back, i) => ({ at: new Date(NOW - back * DAY).toISOString(), channel: '@cblaboratory', count: 700 + i * 20 }));
    const withSubs = buildSns({ raw, subs: [...subs, { at: new Date(NOW).toISOString(), channel: '@blockschool', count: 470 }], daily: [], now: NOW });
    const lab = withSubs.channels.find((c) => c.id === 'tg-lab')!;
    expect(lab.audienceDays).toEqual([700, null, 720, null, 740, null, 760]);
    expect(withSubs.channels.find((c) => c.id === 'tg-school')!.audienceDays).toBeUndefined(); // 값 1개 = 선이 안 된다
    render(<TelegramTab mode={{ ...mode, sns: withSubs }} now={NOW} />);
    const labCard = screen.getByTestId('tg-chan-tg-lab');
    const svg = labCard.querySelector('.th-spark-row svg.th-spark')!;
    expect(svg.getAttribute('height')).toBe('32');
    expect(labCard.querySelector('.th-fig .th-spark')).toBeNull(); // 숫자 옆이 아니라 아래
    expect(screen.getByTestId('tg-chan-tg-school').querySelector('.th-spark')).toBeNull();
    cleanup();
    render(<TelegramTab mode={mode} now={NOW} />);
    expect(screen.getByTestId('tg-channels').querySelector('.th-spark')).toBeNull();
  });
  it('shows only the Telegram cards in 채널 성과, without 수집 전 · 집계 중 rows', () => {
    render(<TelegramTab mode={mode} now={NOW} />);
    const chans = screen.getByTestId('tg-channels');
    expect(chans.querySelectorAll('[data-testid^="tg-chan-"]')).toHaveLength(2);
    expect(chans.textContent).not.toMatch(/수집 전|집계 중/);
  });
  it('opens the top 3 posts, folds the rest under 「n개 더」, and keeps every row in the count', () => {
    const many = foldTg(Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, at: new Date(NOW - i * 60_000).toISOString(), lane: 'hot', source: '@arena', title: `소식 ${i} 👀🤖`, href: `https://g.io/${i}`, ours: [], topic: 'ai' as const, forwarded: false })));
    render(<TelegramTab mode={{ ...mode, xtg: { ...xtg, tg: many } }} now={NOW} />);
    const agg = screen.getByLabelText('모아보기');
    expect(agg.querySelector('.xtg-top')!.querySelectorAll('li')).toHaveLength(3);
    const rest = screen.getByTestId('tg-rest');
    expect(rest.querySelector('summary')!.textContent).toBe('9개 더');
    expect(within(agg).getAllByRole('listitem')).toHaveLength(many.length);
    expect(agg.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });
  it('r12: 히어로가 맨 위(결론 줄 바로 아래), 승인함 슬롯은 히어로·정하실 일 다음에 온다', () => {
    render(<TelegramTab mode={mode} now={NOW} inbox={<details data-testid="inbox-slot" />} />);
    const page = screen.getByTestId('telegram-tab');
    expect(screen.getByTestId('telegram-headline').nextElementSibling).toBe(screen.getByTestId('tg-channels'));
    const kids = [...page.children].map((c) => c.getAttribute('data-testid') ?? c.className);
    expect(kids.indexOf('tg-channels')).toBeLessThan(kids.indexOf('tg-forward-decide'));
    expect(kids.indexOf('tg-forward-decide')).toBeLessThan(kids.indexOf('xtg-inbox'));
    expect(screen.getByTestId('inbox-slot').parentElement!.className).toBe('xtg-inbox');
  });
  it('채널 제목은 채널 이름(핸들에서 @ 뗀 것) — 두 채널이 모두 「텔레그램」으로 나오지 않는다', () => {
    render(<TelegramTab mode={mode} now={NOW} />);
    const names = [...screen.getByTestId('tg-channels').querySelectorAll('.th-names b')].map((b) => b.textContent);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain('텔레그램');
  });
  it('pins one decision right under the hero while forwarding is off, and none when it is on', () => {
    const { unmount } = render(<TelegramTab mode={mode} now={NOW} />);
    const card = screen.getByTestId('tg-forward-decide');
    expect(screen.getByTestId('tg-channels').nextElementSibling).toBe(card);
    expect(card.textContent).toContain('외부 채널 포워딩을 다시 켤까요? · 11/04부터 꺼짐');
    // read-only (no controls): the card, but no buttons that do nothing
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    unmount();
    render(<TelegramTab mode={{ ...mode, xtg: { ...xtg, forwardOn: true } }} now={NOW} />);
    expect(screen.queryByTestId('tg-forward-decide')).toBeNull();
  });
  it('「다시 켜기」 asks once after a confirm; 「그대로 두기」 hides the card', async () => {
    const ask = vi.fn(async (_text: string) => ({ say: '작업을 시작했어요', mode: 'yapping' }));
    const ctl = { feed: { api: { ask } }, compose: () => {} } as unknown as CtlContext;
    const { unmount } = render(<CtlProvider value={ctl}><TelegramTab mode={mode} now={NOW} /></CtlProvider>);
    const card = screen.getByTestId('tg-forward-decide');
    expect(card.querySelectorAll('.cb-btn.solid')).toHaveLength(1);
    fireEvent.click(within(card).getByRole('button', { name: '다시 켜기' }));
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '다시 켜기' }));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(ask.mock.calls[0]![0]).toContain('포워딩을 다시 켜');
    await waitFor(() => expect(card.textContent).toContain('작업을 시작했어요'));
    unmount();
    localStorage.clear();
    render(<CtlProvider value={ctl}><TelegramTab mode={mode} now={NOW} /></CtlProvider>);
    fireEvent.click(screen.getByRole('button', { name: '그대로 두기' }));
    expect(screen.queryByTestId('tg-forward-decide')).toBeNull();
  });
});
