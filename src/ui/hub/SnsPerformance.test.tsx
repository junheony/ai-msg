// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SnsActivity, SnsOverview, SnsTrend } from './SnsPerformance';
import { buildSns, snsHeadline, type SnsRaw } from '../../shared/sns';
afterEach(cleanup);

const NOW = Date.parse('2026-11-13T04:00:00Z');
const h = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();
const raw: SnsRaw = {
  xPosts: [
    { id: '1', at: h(2), kind: 'post', text: '첫 글 제목\n본문', imp: 500, likes: 9, rt: 3, rep: 1 },
    { id: '2', at: h(30), kind: 'breaking', text: '둘째 글', imp: 100, likes: 1, rt: 0, rep: 0 },
    { id: '3', at: h(50), kind: 'report', text: '셋째 글', imp: null, likes: null, rt: null, rep: null },
  ],
  replies: [h(1)],
  tgPosts: [{ id: '7', at: h(3), channel: '@cblaboratory', kind: 'post', text: '텔레그램 글' }],
  followers: [{ day: '2026-11-12', n: 400 }, { day: '2026-11-13', n: 410 }],
};
const sns = buildSns({ raw, subs: [{ at: h(1), channel: '@cblaboratory', count: 768 }], daily: [], now: NOW });

describe('SnsOverview', () => {
  it('shows the headline and three channel cards; the toggle changes both from the same data', () => {
    render(<SnsOverview sns={sns} />);
    expect(screen.getByTestId('sns-headline').textContent).toBe(snsHeadline(sns, '7d'));
    expect(screen.getAllByRole('article')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: '오늘' }));
    expect(screen.getByTestId('sns-headline').textContent).toBe(snsHeadline(sns, 'today'));
    expect(screen.getByRole('button', { name: '오늘' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('uses gray 수집 전 for what is not collected and never prints a red zero or a bare minus', () => {
    const { container } = render(<SnsOverview sns={sns} />);
    const lab = screen.getByRole('article', { name: /@cblaboratory/ });
    expect(lab.textContent).toContain('조회·좋아요·리포스트수집 전');
    expect(lab.textContent).toContain('768');
    expect(lab.textContent).toContain('집계 중');
    expect(container.querySelector('[data-empty="pending"]')).toBeTruthy();
    expect(container.querySelector('[style*="red"]')).toBeNull();
  });
  it('tells a collection error apart from a quiet period', () => {
    const bad = buildSns({ raw: null, reason: null, subs: [], daily: [], now: NOW });
    const { container, rerender } = render(<SnsOverview sns={bad} />);
    expect(container.querySelector('[data-empty="error"]')?.textContent).toBe('확인 필요');
    rerender(<SnsOverview sns={buildSns({ raw: { ...raw, xPosts: [] }, subs: [], daily: [], now: NOW })} />);
    fireEvent.click(screen.getByRole('button', { name: '오늘' }));
    expect(container.querySelector('[data-empty="none"]')?.textContent).toBe('게시 없음');
    expect(container.querySelector('[data-empty="error"]')).toBeNull();
  });
  it('without any record says so instead of showing zeros', () => {
    render(<SnsOverview />);
    expect(screen.getByTestId('sns-headline').textContent).toBe('활동 기록을 아직 받지 못했어요');
    expect(screen.queryByRole('article')).toBeNull();
  });
});

describe('SnsActivity and SnsTrend', () => {
  it('lists the best posts and a timeline with a safe link to each original', () => {
    const { container } = render(<SnsActivity sns={sns} now={NOW} />);
    const links = [...container.querySelectorAll<HTMLAnchorElement>('a')];
    expect(links.length).toBeGreaterThanOrEqual(4);
    expect(links.every((a) => a.rel === 'noopener noreferrer' && a.target === '_blank')).toBe(true);
    expect(links.some((a) => a.href === 'https://x.com/cblabx/status/1')).toBe(true);
    expect(links.some((a) => a.href === 'https://t.me/cblaboratory/7')).toBe(true);
    expect(container.textContent).not.toMatch(/<b>|\*\*|undefined|null/);
  });
  it('draws nothing without a trend instead of an empty chart', () => {
    const { container } = render(<SnsTrend trend={[]} />);
    expect(container.querySelector('path')).toBeNull();
  });
});
