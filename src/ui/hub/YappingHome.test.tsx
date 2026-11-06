// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { HubMode } from '../../shared/hub-types';
import { YappingHome } from './YappingHome';
import { risingFixture } from '../../../tests/fixtures/yapping-rising';
import { parseRising } from '../../server/hub/yapping-rising';
import { dailyFixture } from '../../../tests/fixtures/yapping-daily';
import { YappingDailyChart } from './YappingDailyChart';
import { missingSummary, parseSummary } from '../../server/hub/yapping-summary';
import { summaryFixture, SUMMARY_NOW } from '../../../tests/fixtures/yapping-hub-summary';
afterEach(cleanup);
function mode(): HubMode { return { id: 'yapping', name: '야핑봇', state: 'warn', lastActivity: null, metrics: {}, links: [], alerts: [{ level: 'warn', text: '/api/status 응답 없음 · 시간 초과' }], sources: Array.from({ length: 7 }, (_, i) => ({ name: `/api/${i}`, ok: i === 6, ms: 3000, ...(i === 6 ? {} : { error: '시간 초과' }) })), page: { headline: '', decision: '', kpis: [{ label: '속보', value: '5 / 5', hint: '마지막 정상 11-02 01:50' }, { label: '조회수 변화', value: '데이터 없음', hint: '과거 관측값 없음' }], sections: [{ kind: 'table', title: 'X 최근 게시', rows: [['2026-11-01T15:00:00Z', '게시 제목', 'https://x.com/cblabx/status/123']], columns: [] }, { kind: 'table', title: 'Telegram 미러', rows: [['2026-11-01T15:00:00Z', '미러 제목', 'https://t.me/blockschool/123']], columns: [] }] } }; }
describe('YappingHome', () => {
  it('renders 30 calendar slots with independent bars and only observed follower points', () => {
    const m = mode(); m.daily = { rows: dailyFixture(), reason: null };
    m.page!.kpis.push({ label: '팔로워 변화', value: '+5명', hint: '오늘 − 어제 · 7일 전 대비 +29명' });
    m.page!.kpis[1] = { label: '조회수 변화', value: '+892회', hint: '오늘 − 어제 · 7일 전 대비 +262회' };
    const { container } = render(<YappingHome mode={m} now={Date.parse('2026-11-01T17:00:00Z')} />);
    const chart = screen.getByTestId('yapping-daily-chart');
    expect(chart.querySelectorAll('[data-day]')).toHaveLength(30);
    expect(chart.querySelectorAll('rect[data-series="views"]')).toHaveLength(30);
    expect(chart.querySelectorAll('rect[data-series="posts"]')).toHaveLength(30);
    expect(chart.querySelectorAll('circle[data-series="followers"]')).toHaveLength(14);
    expect(chart.querySelectorAll('path[data-series="followers"]')).toHaveLength(1);
    expect(chart.querySelector('[data-day="2026-10-04"]')?.getAttribute('data-followers')).toBe('null');
    expect(chart.querySelector('[data-day="2026-10-04"] rect[data-series="views"]')?.getAttribute('height')).toBe('0');
    expect(chart.textContent).toContain('팔로워 기록은 14일치');
    expect(chart.textContent).toContain('오늘 집계 중');
    expect(chart.textContent).toContain('답글·재게시 제외');
    expect(container.querySelector('[data-metric="followers"]')?.textContent).toContain('+5명오늘 − 어제 · 7일 전 대비 +29명');
    expect(container.querySelector('[data-metric="views"]')?.textContent).toContain('+892회오늘 − 어제 · 7일 전 대비 +262회');
    const oldDay = chart.querySelector('[data-day="2026-10-04"]')!;
    fireEvent.focus(oldDay);
    expect(chart.querySelector('.yp-daily-readout')?.textContent).toBe('2026-10-04 KST · 조회 0회 · 게시 0건 · 팔로워 기록 없음');
    expect(oldDay.getAttribute('aria-pressed')).toBe('true');
  });
  it('breaks follower lines on nulls and missing dates without converting gaps into zero', () => {
    const rows = dailyFixture();
    rows[19]!.followers = null;
    rows.splice(24, 1);
    const { container } = render(<YappingDailyChart daily={{ rows, reason: null }} now={Date.parse('2026-11-02T00:00:00Z')} />);
    expect(container.querySelectorAll('[data-day]')).toHaveLength(30);
    expect(container.querySelectorAll('path[data-series="followers"]')).toHaveLength(3);
    expect(container.querySelector('[data-day="2026-10-28"]')?.getAttribute('data-views')).toBe('null');
    expect(container.querySelector('[data-day="2026-10-28"] rect[data-series="views"]')).toBeNull();
    expect(container.querySelector('[data-day="2026-10-23"] circle')).toBeNull();
    const paths = [...container.querySelectorAll('path')].map(path => path.getAttribute('d'));
    expect(paths.every(path => path?.startsWith('M') && !path.includes('NaN'))).toBe(true);
  });
  it('keeps the new KST day empty and handles all-null follower history', () => {
    const rows = dailyFixture().map(row => ({ ...row, followers: null }));
    const { container } = render(<YappingDailyChart daily={{ rows, reason: null }} now={Date.parse('2026-11-02T15:00:00Z')} />);
    expect(container.querySelector('[data-day="2026-11-03"]')?.getAttribute('data-views')).toBe('null');
    expect(container.querySelector('[data-day="2026-10-04"]')).toBeNull();
    expect(container.querySelectorAll('path[data-series="followers"]')).toHaveLength(0);
    expect(container.querySelectorAll('rect[data-series="views"]')).toHaveLength(29);
    expect(container.querySelector('.yp-daily-readout')?.textContent).toContain('2026-11-03 KST · 조회 기록 없음');
  });
  it('shows a scoped daily error while existing recent posts remain available', () => {
    const m = mode(); m.daily = { rows: [], reason: '시간 초과' };
    render(<YappingHome mode={m} now={Date.parse('2026-11-02T00:00:00Z')} />);
    expect(screen.getByTestId('yapping-daily-chart').querySelector('.yp-empty')?.textContent).toBe('데이터 없음 · 시간 초과');
    expect(screen.getByRole('link', { name: /게시 제목/ })).toBeTruthy();
  });
  it('shows all ten fixture rankings, topic chips, velocity, age and safe post links', () => {
    const m = mode(); m.rising = parseRising(risingFixture());
    const { container } = render(<YappingHome mode={m} now={Date.now()} />);
    const card = screen.getByRole('region', { name: 'Rising' });
    expect(card.querySelectorAll('li')).toHaveLength(10);
    expect(card.textContent).toContain('12,000.5 조회/시간');
    expect(card.textContent).toContain('게시 0.3시간 경과');
    expect(card.querySelector('.yp-rising-topic')?.textContent).toBe('AI');
    const links = [...card.querySelectorAll('a')];
    expect(links[0]?.href).toBe('https://x.com/fixture_1/status/900001');
    expect(links.every(link => link.rel === 'noopener noreferrer' && link.target === '_blank')).toBe(true);
    expect(container.querySelector('.yp-cap')?.textContent).toContain('5 / 5');
  });
  it('shows a muted reason on failure without suppressing local stats', () => {
    const m = mode(); m.rising = { generatedAt: null, windowH: null, items: [], reason: '시간 초과' };
    render(<YappingHome mode={m} now={Date.now()} />);
    expect(screen.getByRole('region', { name: 'Rising' }).querySelector('.yp-empty')?.textContent).toBe('데이터 없음 · 시간 초과');
    expect(screen.getByRole('link', { name: /게시 제목/ })).toBeTruthy();
  });
  it('shows usable caps and explicit missing reasons, marks last-good data grey', () => {
    const { container } = render(<YappingHome mode={mode()} now={Date.parse('2026-11-01T17:00:00Z')} />);
    expect(screen.getByRole('heading', { name: '@cblabx 자동 성장' })).toBeTruthy();
    expect(container.querySelector('.yp-cap.yp-stale')?.textContent).toContain('마지막 정상');
    expect(container.querySelector('.yp-growth-empty')?.textContent).toContain('이전 기록이 쌓이면');
    expect(container.textContent).not.toContain('—/—');
    expect(container.textContent).not.toContain('09:30');
    expect(container.querySelector('.yp-growth')).toBeNull();
  });
  it('says once that no cap is recorded instead of four empty cells, and lists alerts like every other page', () => {
    const m = mode();
    m.page!.kpis = [];
    m.alerts = [{ level: 'warn', text: '초안 14건 5일 이상 대기' }];
    const { container } = render(<YappingHome mode={m} now={Date.now()} />);
    expect(container.querySelector('.yp-caps')).toBeNull();
    expect(container.querySelector('.yp-budget .yp-empty')?.textContent).toContain('아직 한도 사용 기록이 없어요');
    expect(container.querySelector('ul.att li.yp-alert.warn')?.textContent).toContain('초안 14건');
  });
  it('puts all source failures behind one collapsed source summary and opens external posts safely', () => {
    const { container } = render(<YappingHome mode={mode()} now={Date.now()} />);
    const panel = container.querySelector('details')!;
    expect(panel.open).toBe(false);
    expect(panel.querySelector('summary')?.textContent).toBe('소스 상태야핑봇 API 응답 느림 (6/7)');
    expect(container.querySelector('.yp-alert')).toBeNull();
    const link = screen.getByRole('link', { name: /게시 제목/ });
    expect(link.getAttribute('href')).toBe('https://x.com/cblabx/status/123');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
});

describe('YappingHome · hub_summary areas', () => {
  const withSummary = (raw = summaryFixture()) => { const m = mode(); const p = parseSummary(raw); m.summary = p.summary; m.rising = p.rising!; m.sources = [{ name: '/api/hub_summary', ok: true, ms: 12 }]; return m; };
  const region = (name: string) => screen.getByRole('region', { name });
  it('renders the six owner areas from the real fixture in Korean, with safe links and no schema words', () => {
    const raw = summaryFixture();
    const { container } = render(<YappingHome mode={withSummary(raw)} now={SUMMARY_NOW} />);
    for (const name of ['답글', '게시', '활동', '소싱', '건강', 'Rising']) expect(region(name)).toBeTruthy();
    const replies = region('답글');
    expect(replies.textContent).toContain(raw.replies.gate_open ? '지금 답글 가능' : '지금은 답글 쉬는 중');
    expect(replies.textContent).toContain(raw.replies.max_impressions.toLocaleString('ko-KR'));
    expect(replies.querySelector('a')?.getAttribute('href')).toBe(`https://x.com/cblabx/status/${raw.replies.top[0].tweet_id}`);
    expect(replies.textContent).toContain('본문 기록 없음');
    const posts = region('게시');
    expect(posts.textContent).toContain(`오늘 원글 ${raw.posts.today_original_count}건`);
    expect(posts.querySelectorAll('.yp-slots li')).toHaveLength(raw.posts.qt.slots.length);
    expect(posts.textContent).toContain('Binance 업데이트');
    expect(posts.textContent).not.toMatch(/item_id|draft_id|binance:update/);
    const actions = region('활동');
    expect(actions.textContent).toContain('운영 중');
    expect(actions.textContent).toContain(`${raw.actions.today.like} / ${raw.actions.caps.like}`);
    expect(actions.querySelectorAll('meter')).toHaveLength(5);
    expect(region('소싱').textContent).toContain('조건 통과');
    const health = region('건강');
    expect(health.textContent).toContain('글쓰기 엔진연결됨');
    expect(health.textContent).toContain('브라우저 확장 최근 신호');
    expect(health.querySelector('details')?.open).toBe(false);
    expect(health.querySelector('summary')?.textContent).toContain(`최근 작업 ${raw.health.last_jobs.length}건`);
    expect(container.textContent).not.toMatch(/ext_beacon|gate_open|in_window|\bllm\b|last_batch|done_today|[{}]|1\.2\.17/);
    expect([...container.querySelectorAll('a[target="_blank"]')].every((a) => a.getAttribute('rel') === 'noopener noreferrer')).toBe(true);
    expect(region('Rising').querySelector('.yp-rising-topic')?.textContent).toMatch(/크립토|AI/);
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });
  it('v2: daily posting limits, reply times, next 인용 slot, Korean job facts and batch freshness', () => {
    const raw = summaryFixture();
    render(<YappingHome mode={withSummary(raw)} now={SUMMARY_NOW} />);
    const posts = region('게시');
    const limits = posts.querySelector('.yp-limits')!;
    expect(limits.textContent).toContain('하루 게시 한도');
    expect(limits.textContent).toContain('한도 적용 중');
    expect(limits.textContent).toContain(`속보${raw.posts.breaking.today} / ${raw.posts.caps.max_per_day}`);
    expect(limits.textContent).toContain(`리포트2 / ${raw.posts.caps.report_max_per_day}`);
    expect(limits.textContent).toContain(`전체 인용 포함${raw.posts.qt.posted_today} / ${raw.posts.caps.total_max_per_day}`);
    expect(limits.textContent).toContain('최소 간격60분');
    expect(limits.textContent).toContain('운영 시간08:00 ~ 다음날 01:00');
    expect(posts.querySelector('.yp-next')?.textContent).toBe('다음 예약 없음');
    const replies = region('답글');
    expect(replies.textContent).toContain(raw.replies.top[0].text);
    expect(replies.textContent).toContain('본문 기록 없음');
    expect(replies.querySelectorAll('.yp-top-num time')).toHaveLength(3);
    expect(replies.querySelector('.yp-top-num time')?.textContent).toBe('23분 전');
    const sourcing = region('소싱');
    expect(sourcing.querySelector('.yp-card-meta')?.textContent).toBe('마지막 수집 13분 전최신');
    expect(region('건강').textContent).toContain('계정 80 · 검색 17');
    expect(document.body.textContent).not.toMatch(/max_per_day|min_gap_min|window_kst|summary_json|age_min|stale|\{'/);
  });
  it('v2: a set next slot shows its KST time; stale or failed batches and absent caps read honestly', () => {
    const raw = summaryFixture();
    raw.posts.qt.next_at = '2026-11-07T01:00:00+09:00';
    delete raw.posts.caps;
    raw.sourcing.last_batch.stale = true; raw.sourcing.last_batch.age_min = 190;
    const { unmount } = render(<YappingHome mode={withSummary(raw)} now={SUMMARY_NOW} />);
    expect(region('게시').querySelector('.yp-next')?.textContent).toBe('다음 인용 게시 01:00 · 46분 후');
    expect(region('게시').querySelector('.yp-limits')?.textContent).toContain('한도 정보 없음');
    expect(region('게시').querySelector('.yp-limits')?.textContent).not.toMatch(/\d/);
    expect(region('소싱').querySelector('.yp-card-meta')?.textContent).toBe('마지막 수집 3시간 전오래됨');
    unmount();
    const r2 = summaryFixture(); r2.sourcing.last_batch.ok = false;
    render(<YappingHome mode={withSummary(r2)} now={SUMMARY_NOW} />);
    expect(region('소싱').querySelector('.yp-card-meta')?.textContent).toContain('수집 실패');
  });
  it('404: one honest pending notice, never five rows of zeros; legacy caps and Rising stay', () => {
    const m = mode(); m.summary = missingSummary('야핑봇 요약 API 대기 중'); m.rising = parseRising(risingFixture());
    const { container } = render(<YappingHome mode={m} now={Date.now()} />);
    const notice = screen.getByTestId('yapping-summary');
    expect(notice.textContent).toContain('야핑봇 요약 API 대기 중');
    expect(notice.textContent).toContain('소싱');
    expect(notice.textContent).not.toMatch(/\d/);
    expect(container.querySelectorAll('.yp-card-actions, .yp-card-health')).toHaveLength(0);
    expect(container.querySelector('.yp-cap')?.textContent).toContain('5 / 5');
    expect(region('Rising').querySelectorAll('li')).toHaveLength(10);
  });
  it('an older server without any summary says 아직 연결 안 됨', () => {
    render(<YappingHome mode={mode()} now={Date.now()} />);
    expect(screen.getByTestId('yapping-summary').textContent).toContain('아직 연결 안 됨');
  });
  it('a section error stays inside its card in Korean; a missing batch is 데이터 없음, not 0', () => {
    const raw = summaryFixture(); raw.health = { error: 'boom' }; delete raw.sourcing.last_batch; raw.actions.today = {};
    render(<YappingHome mode={withSummary(raw)} now={SUMMARY_NOW} />);
    expect(region('건강').textContent).toContain('야핑봇이 이 항목을 계산하지 못함');
    expect(region('건강').textContent).not.toContain('boom');
    expect(region('소싱').textContent).toContain('데이터 없음');
    expect(region('소싱').textContent).not.toContain('후보');
    expect(region('활동').querySelectorAll('meter')).toHaveLength(0);
    expect(region('활동').textContent).not.toMatch(/\b0\b/);
    expect(region('답글')).toBeTruthy();
  });
});

