// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { YappingTelegram } from './YappingTelegram';
import { buildTelegram } from '../../server/hub/yapping-telegram';
import { FAKE_PRIVATE, TG_NOW, tgStatusFixture, tgSummaryFixture } from '../../../tests/fixtures/yapping-telegram';
afterEach(cleanup);

describe('YappingTelegram', () => {
  it('derived today: 4 sent, 0 failed, unknowns as 미수집, private group never linked or numbered', () => {
    const { container } = render(<YappingTelegram telegram={buildTelegram({ status: tgStatusFixture(), now: TG_NOW })} now={TG_NOW} />);
    const root = screen.getByTestId('yapping-telegram');
    const figures = [...root.querySelectorAll('.tg-figure')].map((f) => f.querySelector('strong')!.textContent);
    expect(figures).toEqual(['4건', '0건', '미수집', '미수집']);
    expect(root.querySelectorAll('.tg-table tbody tr')).toHaveLength(4);
    expect(root.textContent).toContain('비공개 그룹');
    expect(root.textContent).toContain('부분 관측');
    expect(root.textContent).toContain('탈락이 없었다는 뜻은 아니에요');
    expect(root.textContent).not.toMatch(/탈락\s*0/);
    const html = container.innerHTML;
    expect(html).not.toContain(FAKE_PRIVATE.slice(1, 10));
    expect(html).not.toMatch(/t\.me\/c\/|45278|45173/);
    expect([...root.querySelectorAll('a')].every((a) => /^https:\/\/(t\.me\/[A-Za-z]|x\.com\/)/.test(a.getAttribute('href')!))).toBe(true);
    expect(root.querySelector('a[href="https://t.me/cblaboratory/796"]')).not.toBeNull();
    expect(root.querySelector('a[href="https://x.com/Muse/status/2118411960337289583"]')).not.toBeNull();
    // Read-only: nothing to press.
    expect(root.querySelectorAll('button, form, input')).toHaveLength(0);
  });
  it('quality issues show each fix stage distinctly', () => {
    const s = tgSummaryFixture();
    s.quality_issues.push({ post_url: 'https://t.me/cblaboratory/790', fix_status: 'prepared', findings: ['a'] }, { post_url: 'https://t.me/cblaboratory/791', fix_status: 'testing', findings: ['b'] }, { post_url: 'https://t.me/cblaboratory/792', fix_status: 'live', findings: ['c'] });
    render(<YappingTelegram telegram={buildTelegram({ summary: s, now: TG_NOW })} now={TG_NOW} />);
    const items = [...screen.getByTestId('yapping-telegram').querySelectorAll('.tg-issues > ul > li')];
    expect(items.map((li) => li.querySelector('.tg-fix-label')!.textContent)).toEqual(['미적용', '미적용', '준비', '테스트', '운영반영']);
    expect(items.map((li) => li.querySelectorAll('[data-on="true"]').length)).toEqual([0, 0, 1, 2, 3]);
    expect(within(items[1] as HTMLElement).getByText('확인됨')).toBeTruthy();
    expect(screen.getByText(/운영반영 전 4건/)).toBeTruthy();
    // The policy itself is 미적용 as well.
    expect(screen.getByTestId('yapping-telegram').querySelector('.tg-bar .tg-fix-label')!.textContent).toBe('미적용');
  });
  it('summary queue 0 is shown as 0; nothing at all reads 확인 불가', () => {
    render(<YappingTelegram telegram={buildTelegram({ summary: tgSummaryFixture(), now: TG_NOW })} now={TG_NOW} />);
    expect(screen.getByTestId('yapping-telegram').querySelectorAll('.tg-figure strong')[2]!.textContent).toBe('0건');
    cleanup();
    render(<YappingTelegram telegram={buildTelegram({ status: null, statusError: '연결 실패', now: TG_NOW })} now={TG_NOW} />);
    const root = screen.getByTestId('yapping-telegram');
    expect(root.textContent).toContain('확인 불가');
    expect(root.textContent).not.toMatch(/\b0건/);
  });
  it('certainty in plain Korean; a bare post number shows as #number, not as a link', () => {
    const s = tgSummaryFixture();
    s.quality_issues = [{ post_url: 'https://t.me/cblaboratory/796', fix_status: 'testing', certainty: 'confirmed', findings: ['a'] }, { post_url: 'https://t.me/cblaboratory/795', fix_status: 'prepared', certainty: 'suspected', findings: ['b'] }, { post_id: 801, issue: 'c', fix_status: 'prepared' }];
    render(<YappingTelegram telegram={buildTelegram({ summary: s, now: TG_NOW })} now={TG_NOW} />);
    const items = [...screen.getByTestId('yapping-telegram').querySelectorAll('.tg-issues > ul > li')];
    expect(items.map((li) => li.querySelector('.tg-certainty')!.textContent)).toEqual(['확인됨', '의심', '확실도 미수집']);
    expect(items[2]!.querySelector('a')).toBeNull();
    expect(items[2]!.textContent).toContain('게시물 #801 · 링크 없음');
    expect(screen.getByTestId('yapping-telegram').textContent).not.toMatch(/post_id|confirmed|suspected|null|undefined/);
  });
  it('review log is labelled as a fallback; a mixed list marks which entries are the owner\u2019s', () => {
    render(<YappingTelegram telegram={buildTelegram({ status: tgStatusFixture(), now: TG_NOW })} now={TG_NOW} />);
    const root = screen.getByTestId('yapping-telegram');
    expect(root.querySelector('.tg-issues .tg-subhead')!.textContent).toContain('운영자 검수 · 11월 7일 · SNS 성과 기록이 오면 대체돼요');
    expect(root.querySelector('.tg-issues .tg-recent-title')!.textContent).toMatch(/^Introducing Voice/);
    cleanup();
    const s = tgSummaryFixture();
    s.quality_issues = [{ post_url: 'https://t.me/cblaboratory/796', fix_status: 'testing', certainty: 'confirmed', findings: ['봇 기록'] }];
    render(<YappingTelegram telegram={buildTelegram({ summary: s, now: TG_NOW })} now={TG_NOW} />);
    const items = [...screen.getByTestId('yapping-telegram').querySelectorAll('.tg-issues > ul > li')];
    expect(items.map((li) => [li.querySelector('a')!.textContent, li.querySelector('.tg-fix-label')!.textContent, !!li.querySelector('.tg-partial')])).toEqual([['t.me/cblaboratory/796', '테스트', false], ['t.me/cblaboratory/795', '미적용', true]]);
    expect(screen.getByTestId('yapping-telegram').querySelector('.tg-issues .tg-subhead')!.textContent).toContain('SNS 성과 기록 + 운영자 검수');
  });
});
