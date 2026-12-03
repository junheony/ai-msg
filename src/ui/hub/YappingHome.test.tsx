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
function mode(): HubMode { return { id: 'yapping', name: 'SNS 성과', state: 'warn', lastActivity: null, metrics: {}, links: [], alerts: [{ level: 'warn', text: '/api/status 응답 없음 · 시간 초과' }], sources: Array.from({ length: 7 }, (_, i) => ({ name: `/api/${i}`, ok: i === 6, ms: 3000, ...(i === 6 ? {} : { error: '시간 초과' }) })), page: { headline: '', decision: '', kpis: [{ label: '속보', value: '5 / 5', hint: '마지막 정상 11-02 01:50' }, { label: '조회수 변화', value: '데이터 없음', hint: '과거 관측값 없음' }], sections: [{ kind: 'table', title: 'X 최근 게시', rows: [['2026-11-01T15:00:00Z', '게시 제목', 'https://x.com/cblabx/status/123']], columns: [] }, { kind: 'table', title: 'Telegram 미러', rows: [['2026-11-01T15:00:00Z', '미러 제목', 'https://t.me/blockschool/123']], columns: [] }] } }; }
describe('YappingHome', () => {
  it('shows the read-only self-improve card only when the bot reports it', () => {
    const m = mode();
    const { rerender } = render(<YappingHome mode={m} now={Date.parse('2026-11-09T20:00:00Z')} />);
    expect(screen.queryByTestId('yapping-self-improve')).toBeNull();
    m.selfImprove = { enabled: true, lastRun: '2026-11-09T18:15:32.000Z', followersDelta24h: 7, activeExperiments: 1, topInsight: 'mid 답글 노출이 가장 높다', killSwitch: 'config/targets.yaml self_improve.enabled', file: 'data/improve/latest.json' };
    rerender(<YappingHome mode={m} now={Date.parse('2026-11-09T20:00:00Z')} />);
    const card = screen.getByTestId('yapping-self-improve');
    expect(card.textContent).toContain('켜짐 · 읽기 전용');
    expect(card.textContent).toContain('+7명');
    expect(card.textContent).toContain('1개');
    expect(card.textContent).toContain('mid 답글 노출이 가장 높다');
    expect(card.textContent).toContain('config/targets.yaml self_improve.enabled');
    expect(card.querySelector('button')).toBeNull();
  });
  it('renders 30 calendar slots with independent bars and only observed follower points', () => {
    const m = mode(); m.daily = { rows: dailyFixture(), reason: null };
    render(<YappingDailyChart daily={m.daily} now={Date.parse('2026-11-01T17:00:00Z')} />);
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
    const { container } = render(<YappingDailyChart daily={m.daily} now={Date.parse('2026-11-02T00:00:00Z')} />);
    expect(container.querySelector('.yp-empty')?.textContent).toBe('일별 성장 기록을 읽지 못했어요.');
    cleanup();
    render(<YappingHome mode={m} now={Date.parse('2026-11-02T00:00:00Z')} />);
    expect(screen.getByRole('link', { name: /게시 제목/ })).toBeTruthy();
  });
  it('shows all ten fixture rankings, topic chips, velocity, age and safe post links', () => {
    const m = mode(); m.rising = parseRising(risingFixture());
    const { container } = render(<YappingHome mode={m} now={Date.now()} />);
    const card = screen.getByRole('region', { name: '빠르게 퍼지는 글' });
    expect(card.querySelectorAll('li')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: '전체 10개 보기' }));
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
    expect(screen.getByRole('region', { name: '빠르게 퍼지는 글' }).querySelector('.yp-empty')?.textContent).toContain('확산 기록을 읽지 못했어요.');
    expect(screen.getByRole('link', { name: /게시 제목/ })).toBeTruthy();
  });
  it('shows usable caps and explicit missing reasons, marks last-good data grey', () => {
    const { container } = render(<YappingHome mode={mode()} now={Date.parse('2026-11-01T17:00:00Z')} />);
    expect(screen.getByRole('heading', { name: 'SNS 성과' })).toBeTruthy();
    expect(container.querySelector('.yp-cap.yp-stale')?.textContent).toContain('마지막 정상');
    expect(container.querySelector('.yp-channels')?.textContent).toBe('X @cblabx · 텔레그램 @cblaboratory · @blockschool');
    expect(container.querySelector('details.yp-auto')).toBeTruthy();
    expect(container.textContent).not.toContain('—/—');
    expect(container.textContent).not.toContain('09:30');
  });
  it('says once that no cap is recorded instead of four empty cells, and lists alerts like every other page', () => {
    const m = mode();
    m.page!.kpis = [];
    m.alerts = [{ level: 'warn', text: '초안 14건 5일 이상 대기' }];
    const { container } = render(<YappingHome mode={m} now={Date.now()} />);
    expect(container.querySelector('.yp-caps')).toBeNull();
    expect(container.querySelector('.yp-budget .yp-empty')?.textContent).toContain('한도 기록을 읽지 못했어요');
    expect(container.querySelector('ul.att li.yp-alert.warn')?.textContent).toContain('초안 14건');
  });
  it('puts all source failures behind one collapsed source summary and opens external posts safely', () => {
    const { container } = render(<YappingHome mode={mode()} now={Date.now()} />);
    const panel = container.querySelector<HTMLDetailsElement>('details.yp-sources')!;
    expect(panel.open).toBe(false);
    expect(panel.querySelector('summary')?.textContent).toBe('기록 연결 상태6곳의 기록을 읽지 못했어요');
    expect(container.querySelector('.yp-alert')?.textContent).toContain('일부 기록을 읽지 못했어요');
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
    for (const name of ['답글', '게시', '활동', '글 수집', '건강', '빠르게 퍼지는 글']) expect(region(name)).toBeTruthy();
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
    expect(region('글 수집').textContent).toContain('조건 통과');
    const health = region('건강');
    expect(health.textContent).toContain('글쓰기 엔진연결됨');
    expect(health.textContent).toContain('브라우저 확장 최근 신호');
    expect(health.querySelector('details')?.open).toBe(false);
    expect(health.querySelector('.yp-jobs summary')?.textContent).toContain(`최근 작업 ${raw.health.last_jobs.length}건`);
    const publicCopy = container.cloneNode(true) as HTMLElement;
    publicCopy.querySelectorAll('.yp-raw').forEach(node => node.remove());
    expect(publicCopy.textContent).not.toMatch(/ext_beacon|gate_open|in_window|\bllm\b|last_batch|done_today|[{}]|1\.2\.17/);
    expect([...container.querySelectorAll('a[target="_blank"]')].every((a) => a.getAttribute('rel') === 'noopener noreferrer')).toBe(true);
    expect(region('빠르게 퍼지는 글').querySelector('.yp-rising-topic')?.textContent).toMatch(/크립토|AI/);
    expect(screen.getByRole('button', { name: '전체' })).toBeTruthy();
  });
  it('v2: daily posting limits, reply times, next 인용 slot, Korean job facts and batch freshness', () => {
    const raw = summaryFixture();
    render(<YappingHome mode={withSummary(raw)} now={SUMMARY_NOW} />);
    const posts = region('게시');
    const limits = region('일일 한도');
    expect(limits.textContent).toContain('한도 적용 중');
    expect(limits.textContent).toContain(`속보완료 ${raw.posts.breaking.today}`);
    expect(limits.textContent).toContain('리포트완료 2');
    expect(limits.textContent).toContain(`전체 게시완료 ${raw.posts.qt.posted_today}`);
    expect(limits.textContent).toContain('최소 간격 60분');
    expect(limits.textContent).toContain('운영 시간 08:00 ~ 다음날 01:00 KST');
    expect(posts.querySelector('.yp-limits')).toBeNull();
    expect(posts.querySelector('.yp-next')?.textContent).toBe('다음 예약 없음');
    const replies = region('답글');
    expect(replies.textContent).toContain(raw.replies.top[0].text);
    expect(replies.textContent).toContain('본문 기록 없음');
    expect(replies.querySelectorAll('.yp-top-num time')).toHaveLength(3);
    expect(replies.querySelector('.yp-top-num time')?.textContent).toContain('KST · 23분 전');
    const sourcing = region('글 수집');
    expect(sourcing.querySelector('.yp-card-meta')?.textContent).toContain('KST · 15분 전최신');
    expect(region('건강').textContent).toContain('계정 80 · 검색 17');
    expect(region('건강').querySelector('.yp-raw')?.hasAttribute('open')).toBe(false);
  });
  it('v2: a set next slot shows its KST time; stale or failed batches and absent caps read honestly', () => {
    const raw = summaryFixture();
    raw.posts.qt.next_at = '2026-11-07T01:00:00+09:00';
    delete raw.posts.caps;
    raw.sourcing.last_batch.stale = true; raw.sourcing.last_batch.age_min = 190;
    const { unmount } = render(<YappingHome mode={withSummary(raw)} now={SUMMARY_NOW} />);
    expect(region('게시').querySelector('.yp-next')?.textContent).toBe('다음 인용 게시 2026-11-07 01:00 KST · 46분 후');
    expect(region('일일 한도').textContent).toContain('한도 적용 여부 미확인');
    expect(region('일일 한도').textContent).toContain('한도 미보고');
    expect(region('글 수집').querySelector('.yp-card-meta')?.textContent).toContain('KST · 15분 전오래됨');
    unmount();
    const r2 = summaryFixture(); r2.sourcing.last_batch.ok = false;
    render(<YappingHome mode={withSummary(r2)} now={SUMMARY_NOW} />);
    expect(region('글 수집').querySelector('.yp-card-meta')?.textContent).toContain('수집 실패');
  });
  it('404: one honest pending notice, never five rows of zeros; legacy caps and Rising stay', () => {
    const m = mode(); m.summary = missingSummary('SNS 성과 요약 API 대기 중'); m.rising = parseRising(risingFixture());
    const { container } = render(<YappingHome mode={m} now={Date.now()} />);
    const notice = screen.getByTestId('yapping-summary');
    expect(notice.textContent).toContain('SNS 성과 요약 API 대기 중');
    expect(notice.textContent).toContain('글 수집');
    expect(notice.textContent).not.toMatch(/\d/);
    expect(container.querySelectorAll('.yp-card-actions, .yp-card-health')).toHaveLength(0);
    expect(container.querySelector('.yp-cap')?.textContent).toContain('5 / 5');
    expect(region('빠르게 퍼지는 글').querySelectorAll('li')).toHaveLength(3);
  });
  it('an older server without any summary says 아직 연결 안 됨', () => {
    render(<YappingHome mode={mode()} now={Date.now()} />);
    expect(screen.getByTestId('yapping-summary').textContent).toContain('요약 정보를 아직 받지 못했어요');
  });
  it('a section error stays inside its card in Korean; a missing batch is 데이터 없음, not 0', () => {
    const raw = summaryFixture(); raw.health = { error: 'boom' }; delete raw.sourcing.last_batch; raw.actions.today = {};
    render(<YappingHome mode={withSummary(raw)} now={SUMMARY_NOW} />);
    expect(region('건강').textContent).toContain('이 항목의 기록을 읽지 못했어요');
    expect(region('건강').textContent).not.toContain('boom');
    expect(region('글 수집').textContent).toContain('데이터 없음');
    expect(region('글 수집').textContent).not.toContain('후보');
    expect(region('활동').querySelectorAll('meter')).toHaveLength(0);
    expect(region('활동').textContent).not.toMatch(/\b0\b/);
    expect(region('답글')).toBeTruthy();
  });
});


describe('YappingHome · audited meaning and interaction', () => {
  const withSummary = () => { const m = mode(); m.summary = parseSummary(summaryFixture()).summary; return m; };
  it('does not infer action names from array order when keys are missing or unknown', () => {
    const m = withSummary();
    if (!m.summary!.actions.ok) throw new Error('fixture actions');
    m.summary!.actions.data.counts.forEach(c => Reflect.deleteProperty(c, 'kind'));
    render(<YappingHome mode={m} now={SUMMARY_NOW} />);
    const card = screen.getByRole('region', { name: '활동' });
    expect(card.querySelectorAll('[data-state="unknown"]')).toHaveLength(5);
    expect(card.textContent).not.toMatch(/팔로우|좋아요|재게시/);
    expect([...card.querySelectorAll('meter')].every(meter => meter.getAttribute('aria-label') === '활동 종류 확인 불가 한도 사용량')).toBe(true);
  });
  it('requires explicit engine, fresh beacon and known job success before saying healthy', () => {
    const m = withSummary();
    if (!m.summary!.health.ok) throw new Error('fixture health');
    const h = m.summary!.health.data;
    h.llm = true; h.beacon = { at: new Date(SUMMARY_NOW - 60_000).toISOString(), auto: true };
    h.jobs = [{ name: 'metrics', ok: true, at: h.beacon.at, summary: '' }];
    const { rerender } = render(<YappingHome mode={m} now={SUMMARY_NOW} />);
    const meta = () => screen.getByRole('region', { name: '건강' }).querySelector('.yp-card-meta')?.textContent;
    expect(meta()).toBe('정상');
    h.llm = null;
    rerender(<YappingHome mode={m} now={SUMMARY_NOW} />);
    expect(meta()).toBe('미확인');
    h.llm = true; h.jobs[0]!.ok = null;
    rerender(<YappingHome mode={m} now={SUMMARY_NOW} />);
    expect(meta()).toBe('미확인');
    expect(screen.getByRole('region', { name: '건강' }).querySelector('.yp-jobs summary')?.textContent).toContain('결과 모름 1건');
    rerender(<YappingHome mode={m} now={SUMMARY_NOW + 16 * 60_000} />);
    expect(meta()).toBe('주의');
    expect(screen.getByRole('region', { name: '건강' }).textContent).toContain('오래됨');
  });
  it('separates completed, reserved and limit values once and never invents missing reply capacity', () => {
    const m = withSummary();
    if (!m.summary!.posts.ok || !m.summary!.posts.data.qt || !m.summary!.replies.ok) throw new Error('fixture posts');
    m.summary!.posts.data.qt.postedToday = 3;
    m.summary!.posts.data.qt.pending = 1;
    m.summary!.posts.data.caps!.totalPerDay = 7;
    m.summary!.replies.data.dailyCap = null;
    render(<YappingHome mode={m} now={SUMMARY_NOW} />);
    const budgets = screen.getAllByRole('region', { name: '일일 한도' });
    expect(budgets).toHaveLength(1);
    expect(budgets[0]!.textContent).toContain('전체 게시완료 3예약 1 · 한도 7');
    expect(document.querySelector('.yp-status')?.textContent).toContain('답글 잔여 미보고');
    expect(screen.getByRole('link', { name: '예약 보기' }).getAttribute('href')).toBe('#yapping-schedule');
    expect(document.getElementById('yapping-schedule')).toBeTruthy();
  });
  it('keeps only one chart day in tab order and exposes previous, next and direct date selection', () => {
    const { container } = render(<YappingDailyChart daily={{ rows: dailyFixture(), reason: null }} now={Date.parse('2026-11-02T00:00:00Z')} />);
    expect(container.querySelectorAll('[data-day][tabindex="0"]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: '다음 날짜' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '이전 날짜' }));
    expect(container.querySelector('.yp-daily-readout')?.textContent).toContain('2026-11-01 KST');
    expect(container.querySelectorAll('[data-day][tabindex="0"]')).toHaveLength(1);
    fireEvent.change(screen.getByRole('combobox', { name: '날짜 선택' }), { target: { value: '2026-10-04' } });
    expect(screen.getByRole('button', { name: '이전 날짜' }).hasAttribute('disabled')).toBe(true);
    const day = container.querySelector('[data-day="2026-10-04"]')!;
    fireEvent.keyDown(day, { key: 'ArrowRight' });
    expect(container.querySelector('[data-day="2026-10-05"]')?.getAttribute('tabindex')).toBe('0');
  });
  it('recalculates batch age from timestamps and treats invalid collection times as unconfirmed', () => {
    const m = withSummary();
    if (!m.summary!.sourcing.ok || !m.summary!.sourcing.data.lastBatch) throw new Error('fixture batch');
    const b = m.summary!.sourcing.data.lastBatch;
    b.at = new Date(SUMMARY_NOW - 10 * 60_000).toISOString(); b.ageMin = 100; b.stale = false; b.ok = true;
    const { rerender } = render(<YappingHome mode={m} now={SUMMARY_NOW} />);
    const meta = () => screen.getByRole('region', { name: '글 수집' }).querySelector('.yp-card-meta')?.textContent;
    expect(meta()).toContain('KST · 10분 전');
    rerender(<YappingHome mode={m} now={SUMMARY_NOW + 5 * 60_000} />);
    expect(meta()).toContain('KST · 15분 전');
    b.at = 'invalid';
    rerender(<YappingHome mode={m} now={SUMMARY_NOW} />);
    expect(meta()).toContain('시각 미확인');
    expect(meta()).not.toContain('최신');
  });
  it('distinguishes records not received, failed collection and an explicitly empty feed', () => {
    const m = mode(); m.page!.sections = [];
    const { rerender } = render(<YappingHome mode={m} now={SUMMARY_NOW} />);
    const recent = () => screen.getByRole('region', { name: '최근 게시' }).textContent;
    const rising = () => screen.getByRole('region', { name: '빠르게 퍼지는 글' }).textContent;
    expect(recent()).toContain('아직 받지 못했어요');
    expect(rising()).toContain('아직 받지 못했어요');
    m.rising = { items: [], generatedAt: null, windowH: null, reason: null };
    m.page!.sections = [{ kind: 'table', title: 'X 최근 게시', columns: [], rows: [], note: '게시 기록 없음' }];
    rerender(<YappingHome mode={m} now={SUMMARY_NOW} />);
    expect(recent()).toContain('아직 게시 기록 없음');
    expect(rising()).toContain('아직 수집한 게시물이 없어요');
    m.page!.sections[0]!.note = '데이터 없음 · 게시 완료 기록을 읽을 수 없음';
    m.rising.reason = 'timeout';
    rerender(<YappingHome mode={m} now={SUMMARY_NOW} />);
    expect(recent()).toContain('읽지 못했어요');
    expect(rising()).toContain('읽지 못했어요');
  });
  it('keeps raw source and job identifiers inside closed original-text folds', () => {
    const m = withSummary();
    if (!m.summary!.health.ok) throw new Error('fixture health');
    m.summary!.health.data.jobs = [{ name: '/api/private_job', ok: null, at: null, summary: 'database operation failed' }];
    const { container } = render(<YappingHome mode={m} now={SUMMARY_NOW} />);
    const publicCopy = container.cloneNode(true) as HTMLElement;
    publicCopy.querySelectorAll('.yp-raw').forEach(node => node.remove());
    expect(publicCopy.textContent).not.toMatch(/\/api\/|private_job|database operation failed/);
    expect(publicCopy.textContent).toContain('추가 작업');
    expect([...container.querySelectorAll('.yp-raw')].every(node => !node.hasAttribute('open'))).toBe(true);
  });
  it('filters the unified recent publication feed by channel', () => {
    render(<YappingHome mode={mode()} now={SUMMARY_NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Telegram' }));
    expect(screen.queryByRole('link', { name: /게시 제목/ })).toBeNull();
    expect(screen.getByRole('link', { name: /미러 제목/ })).toBeTruthy();
  });
  it('pins each source panel row: plain name, status, 기록 N and a folded 원문 보기', () => {
    const { container } = render(<YappingHome mode={mode()} now={Date.parse('2026-11-01T17:00:00Z')} />);
    const rows = [...container.querySelectorAll('.yp-sources li')];
    expect(rows).toHaveLength(7);
    rows.forEach((row, i) => {
      const spans = row.querySelectorAll(':scope > span');
      expect(spans[0]?.textContent).toBe('SNS 성과 데이터');
      expect(spans[1]?.textContent).toBe(i === 6 ? '연결됨' : '시간 초과');
      expect(row.querySelector('small')?.textContent).toBe(`기록 ${i + 1}`);
      const raw = row.querySelector('details.yp-raw');
      expect(raw?.querySelector('summary')?.textContent).toBe('원문 보기');
      expect(raw?.hasAttribute('open')).toBe(false);
      expect(raw?.querySelector('pre')?.textContent).toContain(`/api/${i}`);
      expect(row.textContent?.replace(raw?.textContent ?? '', '')).not.toContain('/api/');
    });
  });
});


describe('YappingHome · hubfix 2026-12-03', () => {
  const withSummary = () => { const m = mode(); m.summary = parseSummary(summaryFixture()).summary; return m; };
  it('shows follow like labels and the daytime reply cap', () => {
    const m = withSummary();
    if (!m.summary!.replies.ok || !m.summary!.actions.ok) throw new Error('fixture');
    m.summary!.replies.data.dailyCap = 35;
    m.summary!.replies.data.effectiveCap = 22;
    m.summary!.replies.data.doneToday = 3;
    render(<YappingHome mode={m} now={SUMMARY_NOW} />);
    const actions = screen.getByRole('region', { name: '활동' });
    expect(actions.textContent).toMatch(/팔로우/);
    expect(actions.textContent).toMatch(/좋아요/);
    expect(actions.textContent).toMatch(/재게시/);
    expect(actions.querySelector('[data-state="unknown"]')).toBeNull();
    const limits = screen.getByRole('region', { name: '일일 한도' });
    expect(limits.textContent).toContain('한도 35 (낮 22)');
    expect(document.querySelector('.yp-status')?.textContent).toContain('답글 잔여 19회');
  });
});

