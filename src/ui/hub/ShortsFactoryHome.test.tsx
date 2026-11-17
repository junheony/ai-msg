// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { HubMode } from '../../shared/hub-types';
import { CH1, CH2, CH3, CHANNELS, CROSSPOST, DIST, FACTORY, HISTORY, HISTORY_8D, HITS_TOP, HOME, LEDGER, LOOP_CHANGELOG, NOW, NO_PROBES, PLACEHOLDER, PROBES_OK, STATUS, VIRAL_LOOP, XP_BLOCKERS } from '../../server/hub/__fixtures__/shorts';
import { buildShortsView } from '../../server/hub/shorts';
import { hubStatusFixture } from './__fixtures__/status';
import { HubPage } from './HubPage';
import { factoryFacts, groupByAccount, kst, ShortsFactoryHome, stuckCell, VIDEO_PROJECT_KEY } from './ShortsFactoryHome';
import { PLAN_BRIEF } from './ScheduleGrid';
import { ChannelStrip, VideoWall, views7dTotal } from './VideoWall';
import { CtlProvider } from './controls/context';
import type { CtlApi } from './controls/api';
import { risksOf } from '../../server/hub/controls/next';
import { TabTopProvider } from './controls/TabNext';
import { filledLabels, tabView } from './__fixtures__/onePrimary';

vi.mock('./sr/SrPanel', () => ({ SrPanel: () => <section data-testid="sr-panel" /> }));

const j = (v: unknown) => JSON.stringify(v);
/** The same builder the server uses, so the UI sees exactly the payload the collector ships. */
const FULL = buildShortsView({ status: j(STATUS), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);
const EMPTY = buildShortsView({ status: null, channels: null, history: null, probes: NO_PROBES, probeNote: '호스트 점검(df · claude-pick · codex) 진행 중' }, NOW);
const LEDGERED = buildShortsView({ status: j(STATUS), channels: j(CHANNELS), history: HISTORY, ledger: j(LEDGER), probes: PROBES_OK, probeNote: null }, NOW);
const BOOT = buildShortsView({ status: j(PLACEHOLDER), channels: j(CHANNELS), history: null, probes: PROBES_OK, probeNote: null }, NOW);
/** Everything the redesigned home reads: eight days of history, hits_top, the loop block and its changelog, the owner lists. */
const RICH = buildShortsView({ status: j({ ...STATUS, hits_top: HITS_TOP, viral_loop: VIRAL_LOOP, crosspost_todo: CROSSPOST, factory_blockers: FACTORY, blockers: XP_BLOCKERS }), channels: j(CHANNELS), history: HISTORY_8D, loopStatus: null, loopChangelog: LOOP_CHANGELOG, probes: PROBES_OK, probeNote: null }, NOW);
const video = (shorts?: HubMode['shorts']): HubMode => ({ ...hubStatusFixture(NOW).modes.find((m) => m.id === 'video')!, ...(shorts ? { shorts } : {}) });
const page = (mode: HubMode) => render(<HubPage modeKey="video" mode={mode} now={NOW} error={null} loading={false} onRefresh={() => {}} generatedAt={new Date(NOW).toISOString()} />);
const txt = (el: Element | null): string => el?.textContent ?? '';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('header while Shorts 공장 is selected', () => {
  it('shows the factory state, file freshness and the three files as sources instead of engineering-shorts', () => {
    localStorage.setItem(VIDEO_PROJECT_KEY, 'factory');
    const mode = video(FULL);
    page({ ...mode, state: 'down', lastActivity: '2026-09-01T00:00:00.000Z', tag: 'studio-tag', sources: [{ name: 'studio-src', ok: false, ms: 0, error: 'x' }] });
    const header = screen.getByTestId('hub-mode-video').querySelector('header.ph')!;
    expect(txt(header)).toContain('Shorts 공장');
    expect(txt(header)).not.toContain('studio-tag');
    expect(txt(header)).not.toContain('studio-src');
    expect(txt(header)).toContain('갱신');
    expect(txt(header)).not.toContain('61일 전');
    expect(within(screen.getByTestId('hub-sources')).getAllByText(/^(?:제작 상태|채널 데이터|조회 이력)$/).map((e) => e.textContent)).toEqual(['제작 상태', '채널 데이터', '조회 이력']);
    cleanup();
    page({ ...video(EMPTY), state: 'ok' });
    const h2 = screen.getByTestId('hub-mode-video').querySelector('header.ph')!;
    expect(txt(h2)).toContain('제작 상태');
    expect(txt(h2)).toContain('없음');
  });
});

describe('영상 project tabs', () => {
  it('opens on Shorts 공장, switches to engineering-shorts on click and remembers the choice', () => {
    page(video(FULL));
    const tabs = within(screen.getByTestId('hub-video-tabs')).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([`Shorts 공장${FULL.alerts.filter((a) => a.level !== 'info').length}`, expect.stringMatching(/^공학 영상 보관함/)]);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('sf-root')).toBeTruthy();
    expect(screen.queryByTestId('hub-sec-text')).toBeNull();
    expect(screen.queryByTestId('hub-kpis')).toBeNull();
    expect(txt(screen.getByTestId('hub-mode-video'))).toContain('읽기 전용 · 제어 없음'); // the footer stays
    fireEvent.click(tabs[1]!);
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('hub-sec-text')).toBeTruthy(); // the studio's own section
    expect(screen.queryByTestId('sf-root')).toBeNull();
    expect(localStorage.getItem(VIDEO_PROJECT_KEY)).toBe('studio');
    cleanup();
    page(video(FULL));
    expect(screen.queryByTestId('sf-root')).toBeNull(); // remembered
    fireEvent.click(screen.getByRole('tab', { name: /Shorts 공장/ }));
    expect(screen.getByTestId('sf-root')).toBeTruthy();
    expect(localStorage.getItem(VIDEO_PROJECT_KEY)).toBe('factory');
  });
  it('an older kept choice (deck.hubVideoProject) does not carry over: Shorts 공장 leads', () => {
    localStorage.setItem('deck.hubVideoProject', 'studio');
    page(video(FULL));
    expect(screen.getByTestId('sf-root')).toBeTruthy();
  });
  it('the engineering-shorts tab shows its own state and 주의, not the factory ones that lead the card', () => {
    localStorage.setItem(VIDEO_PROJECT_KEY, 'studio');
    const base = video(FULL);
    page({ ...base, state: 'down', alerts: [{ level: 'bad', text: 'factory-alert' }], videoOwn: { state: 'idle', lastActivity: '2026-09-01T00:00:00.000Z', alerts: [], metrics: {} } });
    const root = screen.getByTestId('hub-mode-video');
    expect(txt(root)).not.toContain('factory-alert');
    expect(within(screen.getByTestId('hub-video-tabs')).getAllByRole('tab')[1]!.textContent).toBe('공학 영상 보관함');
  });
  it('tells when the server sent no Shorts 공장 payload instead of showing an empty page', () => {
    localStorage.setItem(VIDEO_PROJECT_KEY, 'factory');
    page(video());
    expect(txt(screen.getByTestId('sf-absent'))).toContain('Shorts 공장 기록이 아직 이 서버에 없어요');
    expect(screen.queryByTestId('sf-root')).toBeNull();
  });
  it('only 영상 gets the tab bar', () => {
    render(<HubPage modeKey="ops" mode={hubStatusFixture(NOW).modes.find((m) => m.id === 'ops')} now={NOW} error={null} loading={false} onRefresh={() => {}} generatedAt={null} />);
    expect(screen.queryByTestId('hub-video-tabs')).toBeNull();
  });
});

describe('factoryFacts (탭 맨 위)', () => {
  it('결론은 수익화에 가장 가까운 채널과 그 병목; 채널 수는 채널 표의 줄 수와 같다', () => {
    const f = factoryFacts(RICH);
    const top = RICH.ypp!.reduce((a, b) => (b.score > a.score ? b : a));
    expect(f.say).toBe(`수익화에 가장 가까운 채널은 ${top.name} · ${top.bottleneckText}`);
    render(<ShortsFactoryHome sf={RICH} now={NOW} />);
    const rows = screen.getByTestId('sf-channels').querySelectorAll('tr[data-testid^="sf-ch-"]').length;
    expect(f.nums!.find((n) => n.label === '채널')!.value).toBe(`${rows}개`);
    expect(JSON.stringify(f)).not.toMatch(/@|\.json|\.md|docs\//);
  });
  it('채널이 없으면 한 줄 이유, 숫자 없음', () => {
    const f = factoryFacts(EMPTY);
    expect(f.say).toBe('채널 기록이 아직 없어요');
    expect(f.nums!.find((n) => n.label === '채널')).toBeUndefined();
  });
});

describe('ShortsFactoryHome', () => {
  it('opens on the per-channel YPP progress, then the channel table, 돌파, the loop, the folded operations, and ends with the one owner line', () => {
    const { container } = render(<ShortsFactoryHome sf={RICH} now={NOW} />);
    expect(screen.queryByTestId('hub-lead')).toBeNull();
    expect(screen.queryByTestId('sf-kpis')).toBeNull();
    const ids = Array.from(screen.getByTestId('sf-root').children).map((el) => el.getAttribute('data-testid'));
    // 탭 개편 1차: the four former open sections are folds now (결론 · 숫자 come from factoryFacts in the tab's top block)
    expect(ids).toEqual(['sf-ypp-fold', 'sf-channels-fold', 'sf-loop-fold', 'sf-ops', 'sf-work', 'sf-plan', 'sf-detail', 'sf-owner-queue']);
    for (const id of ['sf-ypp-fold', 'sf-channels-fold', 'sf-loop-fold', 'sf-ops', 'sf-work', 'sf-plan', 'sf-detail', 'sf-owner-queue']) expect((screen.getByTestId(id) as HTMLDetailsElement).open).toBe(false);
    expect(txt(screen.getByTestId('sf-reservation'))).toBe('내일 예약 없는 채널 1개 · 위 채널 표의 예약 칸'); // one number; the channel row above carries it
    expect(txt(screen.getByTestId('sf-alerts'))).not.toContain('썰 한 스푼 내일(11-02) 예약 없음');
    // the 주의 count is the number of rows under it (the 예약 없음 alerts are folded into the one line below)
    expect(screen.getByTestId('sf-alerts').querySelector('.sh .cnt')!.textContent).toBe(String(screen.getByTestId('sf-alerts').querySelectorAll('.sf-list > li').length));
    expect(screen.getByRole('button', { name: '2주 보기' })).toBeTruthy();
    expect(container.textContent).not.toContain(HOME);
    expect(container.textContent).not.toMatch(/creditscend|한강/);
    expect(container.innerHTML).not.toMatch(/creditscend|한강/);
  });
  it('수익화 진행: per-channel rows with the three metrics, closest first; no combined 10M headline', () => {
    render(<ShortsFactoryHome sf={RICH} now={NOW} />);
    const y = screen.getByTestId('sf-ypp');
    expect(txt(screen.getByTestId('sf-ypp-fold').querySelector('summary'))).toBe('채널별 수익화 진행3개 채널');
    // only the closest channel's bar is the accent one
    expect(y.querySelectorAll('.sf-ypp-row.top')).toHaveLength(1);
    expect(txt(y)).not.toContain('90일 안에 10,000,000 조회');
    expect(txt(y)).not.toContain('구독자 합');
    expect(screen.queryByTestId('sf-goal')).toBeNull();
    const rows = within(y).getAllByTestId(/^sf-ypp-row-/);
    expect(rows).toHaveLength(3);
    // sorted: Curious Minute (1,200 subs) is the closest
    expect(txt(rows[0]!.querySelector('.sf-ypp-name b'))).toBe('Curious Minute');
    expect(rows[0]!.className).toContain('top');
    const first = rows[0]!;
    expect(txt(within(first).getByTestId('sf-ypp-sub'))).toContain('1,200');
    expect(txt(within(first).getByTestId('sf-ypp-sub'))).toContain('/ 1,000 · 100%');
    expect(txt(within(first).getByTestId('sf-ypp-shorts'))).toContain('수집된 쇼츠 조회');
    expect(txt(within(first).getByTestId('sf-ypp-shorts'))).toContain('/ 10,000,000');
    expect(txt(within(first).getByTestId('sf-ypp-long'))).toContain('롱폼 365일 시청시간');
    expect(txt(within(first).getByTestId('sf-ypp-long'))).toContain('/ 4,000');
    expect(txt(within(first).getByTestId('sf-ypp-long'))).toContain('추정치 미수집');
    expect(txt(within(first).getByTestId('sf-ypp-bn'))).toBe('쇼츠·롱폼 시청이 남음');
    // 0.01% still draws a hairline so the bar reads as a bar
    const bar = within(first).getByTestId('sf-ypp-shorts-bar');
    expect(bar.getAttribute('aria-valuenow')).toBe('0.01');
    expect((bar.querySelector('.sf-ypp-fill') as HTMLElement).style.width).toBe('0.4%');
    // hidden subscribers are 미공개, an uncollected channel says 미수집; neither draws a fill
    const hidden = rows.find((r) => txt(r).includes('궁금한 1분'))!;
    expect(txt(within(hidden).getByTestId('sf-ypp-sub'))).toContain('미공개');
    expect((within(hidden).getByTestId('sf-ypp-sub-bar').querySelector('.sf-ypp-fill') as HTMLElement).style.width).toBe('0%');
    expect(txt(within(hidden).getByTestId('sf-ypp-shorts'))).toContain('수집된 쇼츠 조회'); // undated videos → the window is partial
    expect(txt(within(hidden).getByTestId('sf-ypp-shorts'))).toContain('업로드일 없는 영상 포함');
    const none = rows.find((r) => txt(r).includes('썰 한 스푼'))!;
    expect(txt(within(none).getByTestId('sf-ypp-shorts'))).toContain('미수집');
    expect(txt(within(none).getByTestId('sf-ypp-shorts'))).not.toMatch(/^0\b/);
    expect(txt(within(none).getByTestId('sf-ypp-bn'))).toBe('구독도 시청도 남음');
    // 개인정보: the Google login's mail address is never on screen
    expect(txt(first)).not.toMatch(/@/);
    cleanup();
    render(<ShortsFactoryHome sf={EMPTY} now={NOW} />);
    expect(screen.queryByTestId('sf-ypp-fold')).toBeNull(); // no channels: the section is not drawn
  });
  it('채널 표: one group per Google login, numbered (never the e-mail), KR/EN badge, collected views, 7-day views, best video with a link, tomorrow count and one status', () => {
    render(<ShortsFactoryHome sf={RICH} now={NOW} />);
    const t = screen.getByTestId('sf-channels');
    expect(txt(t.querySelector('.sh'))).toContain('3개 · 계정 2 · 경고 2');
    expect(within(t).getAllByRole('columnheader').slice(0, 7).map((h) => h.textContent)).toEqual(['채널', '구독자', '수집 조회', '7일 조회', '베스트 영상', '11-02 예약', '상태']);
    const groups = Array.from(t.querySelectorAll('tbody')).map((b) => b.getAttribute('data-testid'));
    expect(groups).toEqual(['sf-acct-1', 'sf-acct-2']);
    expect(txt(t.querySelector('tr.sf-acct'))).toBe('계정 1채널 2');
    expect(txt(t)).not.toMatch(/@/);
    const rows = Array.from(t.querySelectorAll('tr[data-testid^="sf-ch-"]'));
    expect(rows.map((r) => txt(r.querySelector('.sf-name')))).toEqual(['궁금한 1분KR', 'Curious MinuteEN', '썰 한 스푼']); // CH3 has no lang in channels.json → no badge invented
    const cells = (r: Element) => Array.from(r.querySelectorAll('td')).map((c) => c.textContent);
    expect(cells(rows[0]!)).toEqual(['궁금한 1분KR', '미공개', '2,845', '+1,845', '그 전2,300', '1', '정상']);
    expect(cells(rows[1]!)).toEqual(['Curious MinuteEN', '1,200', '1,157', '+657', 'kept1,157', '1', '수집 실패 · 이전 값 유지10-30 19:41 KST · 2일 전 값']);
    expect(cells(rows[2]!)).toEqual(['썰 한 스푼', '미공개', '미수집', '이력 없음', '미수집', '0', '내일(11-02) 예약 없음']);
    expect(rows[2]!.querySelector('.sf-zero')).toBeTruthy();
    expect(rows[1]!.getAttribute('data-status')).toBe('warn');
    const best = rows[0]!.querySelector('a.sf-best-a')!;
    expect(best.getAttribute('href')).toBe('https://www.youtube.com/shorts/h1yhOEI46fg');
    expect(best.getAttribute('rel')).toBe('noopener noreferrer');
    expect(best.querySelector('img')!.getAttribute('src')).toBe('https://i.ytimg.com/vi/h1yhOEI46fg/hqdefault.jpg');
    expect(txt(t)).not.toContain('총 조회');
    expect(txt(t)).not.toMatch(/password|token|비밀번호/);
    // the placeholder status cannot say what tomorrow holds
    cleanup();
    render(<ShortsFactoryHome sf={BOOT} now={NOW} />);
    expect(cells(screen.getByTestId(`sf-ch-${CH3}`)).slice(5)).toEqual(['확인 불가', '수집 오래됨']); // never collected → the status says so
  });
  it('groupByAccount keeps channels.json order inside and between logins and puts unmapped channels last', () => {
    const c = (id: string, accountEmail: string | null) => ({ id, accountEmail } as never);
    expect(groupByAccount([c('a', null), c('b', 'x@gmail.com'), c('c', 'y@gmail.com'), c('d', 'x@gmail.com')]).map((g) => [g.email, g.rows.map((r: { id: string }) => r.id)])).toEqual([['x@gmail.com', ['b', 'd']], ['y@gmail.com', ['c']], [null, ['a']]]);
  });
  it('돌파 lives once, in the video wall: our top videos with the median ratio, the competitors in their own tab, an honest 돌파 0 note', () => {
    render(<VideoWall sf={RICH} now={NOW} />);
    expect(screen.queryByTestId('sf-breakouts')).toBeNull();
    fireEvent.click(screen.getByTestId('vw-tab-ours'));
    const ours = within(screen.getByTestId('vw-list-ours')).getAllByTestId('vw-card');
    expect(ours.map((li) => txt(li.querySelector('.vw-t')))).toEqual(['그 전', 'kept', '최신']);
    expect(ours.map((li) => txt(li.querySelector('.vw-badges')))).toEqual(['2,300회×1.6', '1,157회×1', '545회×0.4']);
    expect(ours[0]!.querySelector('a')!.getAttribute('href')).toBe('https://www.youtube.com/shorts/h1yhOEI46fg');
    expect(txt(screen.getByTestId('video-wall'))).toContain('우리 돌파 0 · 성숙 영상 34편 중');
    fireEvent.click(screen.getByTestId('vw-tab-rivals'));
    const rivals = within(screen.getByTestId('vw-list-rivals')).getAllByTestId('vw-card');
    expect(rivals.map((li) => txt(li.querySelector('.vw-ch')))).toEqual(['Zack D. Films', 'Zack D. Films']);
    expect(txt(rivals[0]!.querySelector('.vw-badges'))).toBe('72,343,066회'); // no ratio reported → none invented
    expect(txt(rivals[1]!.querySelector('.vw-badges'))).toBe('60,355,326회×2.4');
    cleanup();
    render(<VideoWall sf={FULL} now={NOW} />);
    expect(screen.queryByTestId('vw-tab-rivals')).toBeNull(); // no competitor finds → no empty tab
  });
  it('바이럴 루프: last run in KST, what changed, the top rules with their direction, experiments with the next scoring dates; missing and failed states stay readable', () => {
    render(<ShortsFactoryHome sf={RICH} now={NOW} />);
    const l = screen.getByTestId('sf-loop');
    expect(txt(l.querySelector('.sh'))).toContain('마지막 실행 11-01 06:30 KST');
    expect(within(screen.getByTestId('sf-loop-changes')).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['훅 가중치 4건 변경 (gunggeum 주장+질문 0.67→0.76, curious 주장+질문 0.66→0.67, animal 반전형 1.0→1.1 …)', '주제 백로그 2줄 재정렬 · 탐색 슬롯 8', '가설 60개 갱신', '돌파 게이트 55 보류 · 점수-조회수 근거 부족(채점된 성숙 영상 <8) — 기존 게이트 KR 55 / EN 45 유지']);
    const rules = within(screen.getByTestId('sf-loop-rules')).getAllByRole('listitem');
    expect(rules.map((r) => txt(r.querySelector('.sf-badge')))).toEqual(['올림 +0.4', '내림 −0.3', '올림 +0.1']);
    expect(txt(rules[0]!)).toContain("훅 모양 '서술형': 채널 중앙값 대비 1.8x (표본 18개");
    expect(txt(screen.getByTestId('sf-loop-x'))).toBe('평가 중2편72시간 평가11-04 06:307일 평가11-08 06:30');
    expect(txt(screen.getByTestId('sf-loop-counts'))).toBe('채점 40 · 성숙 34 · 돌파 0 · 폭망 3 · 경쟁 돌파 120 · 규칙 40 · 가설 60 · 탐색 20%');
    cleanup();
    render(<ShortsFactoryHome sf={FULL} now={NOW} />);
    expect(screen.queryByTestId('sf-loop-fold')).toBeNull(); // no loop state file: no empty box
    cleanup();
    render(<ShortsFactoryHome sf={{ ...RICH, viralLoop: { ...RICH.viralLoop!, status: 'failed', error: '루프 상태 failed', errors: ['score step crashed'] } }} now={NOW} />);
    expect(txt(screen.getByTestId('sf-loop'))).toContain('루프 상태 failed');
    expect(txt(screen.getByTestId('sf-loop'))).toContain('score step crashed');
    expect(screen.queryByTestId('sf-loop-rules')).toBeNull();
  });
  it('확인할 일: the bottom line counts only owner-only tasks, lists open decisions second-tier, and says what it set aside', () => {
    render(<ShortsFactoryHome sf={RICH} now={NOW} />);
    const o = screen.getByTestId('sf-owner-queue') as HTMLDetailsElement;
    expect(o.open).toBe(false);
    expect(txt(o.querySelector('summary'))).toBe('확인할 일 2결정 대기 4›');
    const items = within(screen.getByTestId('sf-owner-items')).getAllByRole('listitem');
    expect(items.map((i) => txt(i.querySelector('b')))).toEqual(['건축 뜯어보기 · 유튜브 휴대폰 인증', '음원 라이선스 확인 필요']);
    expect(items[0]!.querySelector('a')!.getAttribute('href')).toBe('https://www.youtube.com/@archi.ddeudeo');
    expect(txt(screen.getByTestId('sf-owner-decisions'))).toContain('결정 대기 4');
    expect(within(screen.getByTestId('sf-owner-decisions')).getAllByRole('listitem').map((i) => txt(i.querySelector('b')))).toEqual(['유료 영상 생성 도구 써도 될까요?', '3D 장면은 어떤 방식으로 만들까요?', '움직임 테스트 영상 합격인가요?', 'EN 채널 틱톡·인스타용 구글 계정 결정']);
    expect(txt(o)).toContain('제외 10건');
    expect(txt(o)).not.toContain('ig-youtube-link');
    expect(txt(o)).not.toContain('unpushed');
    cleanup();
    render(<ShortsFactoryHome sf={FULL} now={NOW} />);
    expect(txt(screen.getByTestId('sf-owner-queue').querySelector('summary'))).toBe('확인할 일 0›');
    expect(txt(screen.getByTestId('sf-owner-queue'))).toContain('지금 오너만 할 수 있는 일은 없어요');
  });
  it('the longest real names and titles wrap or clip inside their cells: no nowrap without an overflow rule in the new blocks', () => {
    const css = readFileSync(path.join(__dirname, 'shorts.css'), 'utf8');
    expect(css).toMatch(/\.sf-best-t \{[^}]*overflow: hidden; text-overflow: ellipsis; white-space: nowrap/);
    expect(css).toMatch(/\.sf-bo-t \{[^}]*overflow: hidden; text-overflow: ellipsis; white-space: nowrap/);
    expect(css).toMatch(/\.sf-ct td\.sf-st \{[^}]*white-space: normal/);
    expect(css).toMatch(/\.sf-ct tr\.sf-acct th \{[^}]*white-space: normal/);
    expect(css).toMatch(/\.sf-acct-mail \{ overflow-wrap: anywhere; \}/);
    expect(css).toMatch(/@media \(max-width: 720px\) \{[^@]*\.sf-ct tr\.sf-acct th \{ position: sticky; left: 0/);
    expect(css).toMatch(/\.sf \.sf-scroll-hint \{ display: none/);
    expect(css).toMatch(/table\.sf-ct\[data-cards\] :is\(td\.sf-best, tr\.sf-acct th\) \{ grid-column: 1 \/ -1/);
    expect(css).toMatch(/@media \(max-width: 720px\) \{ \.sf \.sf-scroll-hint \{ display: block; \} \.sf \.twrap:has\(> table\[data-cards\]\) > \.sf-scroll-hint \{ display: none; \} \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
  });
  it('platforms: YouTube 개설, the rest 미개설; a channel without a platforms block is 미확인 everywhere', () => {
    render(<ShortsFactoryHome sf={FULL} now={NOW} />);
    fireEvent.click(screen.getByText('운영 상세'));
    const t = screen.getByTestId('sf-platforms');
    expect(within(t).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['채널', 'YouTube', 'TikTok', 'Instagram', 'X', '기타']);
    const rows = within(t).getAllByRole('row').slice(1);
    expect(Array.from(rows[0]!.querySelectorAll('td.sf-pf')).map((c) => c.textContent)).toEqual(['개설', '미개설', '미개설', '미개설', '미개설']);
    expect(Array.from(rows[2]!.querySelectorAll('td.sf-pf')).map((c) => c.textContent)).toEqual(['미확인', '미확인', '미확인', '미확인', '미확인']);
  });
  it('calendar coverage counts distinct known channels: two bookings on one channel do not hide a channel with none', () => {
    const doubled = buildShortsView({ status: j({ ...STATUS, scheduled: [...STATUS.scheduled.filter((r) => !r.publish_at.startsWith('2026-11-02')), { channel_id: CH1, video_id: 'a', title: 'a', publish_at: '2026-11-02T18:00:00+09:00' }, { channel_id: CH1, video_id: 'b', title: 'b', publish_at: '2026-11-02T19:00:00+09:00' }, { channel_id: 'UCstranger', video_id: 'c', title: 'c', publish_at: '2026-11-02T20:00:00+09:00' }] }), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);
    render(<ShortsFactoryHome sf={doubled} now={NOW} />);
    expect(txt(screen.getByTestId('sf-calendar').querySelector('.sh'))).toContain('내일 예약 1/3');
    expect(txt(screen.getByTestId('sf-tl-sum'))).toContain('내일 빈 채널 2');
    expect(screen.getByTestId('sf-tl-UCstranger')).toBeTruthy(); // a booking on an unknown channel still gets its own row
  });

  it('pipeline says 미보고 for gate failures when status.json carries no array, 없음 only for an empty one', () => {
    const { gate_failures: _g, ...noGates } = STATUS;
    render(<ShortsFactoryHome sf={buildShortsView({ status: j(noGates), channels: j(CHANNELS), history: null, probes: PROBES_OK, probeNote: null }, NOW)} now={NOW} />);
    expect(txt(screen.getByTestId('sf-pipeline'))).toContain('게이트 실패미보고');
    expect(screen.queryByTestId('sf-gates')).toBeNull();
    cleanup();
    render(<ShortsFactoryHome sf={buildShortsView({ status: j({ ...STATUS, gate_failures: [] }), channels: j(CHANNELS), history: null, probes: PROBES_OK, probeNote: null }, NOW)} now={NOW} />);
    expect(txt(screen.getByTestId('sf-pipeline'))).toContain('게이트 실패없음');
  });

  it('예약표: channel rows × day columns, today..+3 by default, 2주 on demand; one slot = thumb placeholder, time, one-line title, status chip', () => {
    render(<ShortsFactoryHome sf={FULL} now={NOW} />);
    const cal = screen.getByTestId('sf-calendar');
    expect(cal.querySelector('details')).toBeNull(); // no "영상 제목 보기" toggles any more
    expect(txt(cal)).not.toContain('영상 제목 보기');
    const heads = within(cal).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toEqual(['채널', '11-01 일오늘', '11-02 월내일', '11-03 화', '11-04 수']);
    expect(within(cal).getAllByRole('row').slice(1)).toHaveLength(3); // the three known channels
    const today = screen.getByTestId(`sf-tl-${CH1}-2026-11-01`);
    const slot = within(today).getByTestId('sf-slot');
    expect(slot.dataset.state).toBe('published');
    expect(txt(slot)).toContain('18:00');
    expect(slot.querySelector('.sf-slot-title')!.getAttribute('title')).toBe('오늘 올라간 것');
    expect(slot.querySelector('.sf-thumb.sf-thumb-ph')).toBeTruthy(); // no thumbnail path → placeholder
    expect(txt(slot.querySelector('.sf-slot-chip'))).toBe('게시됨');
    const tm = screen.getByTestId(`sf-tl-${CH1}-2026-11-02`);
    expect(within(tm).getByTestId('sf-slot').dataset.state).toBe('scheduled');
    expect(txt(tm)).toContain('예약됨');
    const gap = screen.getByTestId(`sf-tl-${CH3}-2026-11-02`);
    expect(gap.className).toContain('gap');
    expect(txt(gap)).toContain('예약 없음');
    expect(txt(screen.getByTestId('sf-tl-sum'))).toContain('오늘 예약 1');
    expect(txt(screen.getByTestId('sf-tl-sum'))).toContain('게시 확인 1');
    expect(txt(cal.querySelector('.sh'))).toContain('내일 예약 2/3');
    fireEvent.click(within(cal).getByRole('button', { name: '2주 보기' }));
    expect(within(cal).getAllByRole('columnheader')).toHaveLength(15);
    expect(within(screen.getByTestId(`sf-tl-${CH1}-2026-11-05`)).getByTestId('sf-slot').dataset.state).toBe('scheduled');
    expect(txt(screen.getByTestId(`sf-tl-${CH1}-2026-11-08`))).toContain('—');
  });
  it('예약표: a booking whose time passed is 시각 지남 until the channel collector sees it public, then 게시됨', () => {
    const later = NOW + 26 * 3600_000; // 11-02 22:00 KST: both 11-02 bookings are past
    const sf = buildShortsView({ status: j(STATUS), channels: j({ ...CHANNELS, channels: CHANNELS.channels.map((c) => c.id === CH2 ? { ...c, videos: [{ id: 'ep-043', title: 'tomorrow 9am', views: 1 }, ...(c.videos ?? [])] } : c) }), history: HISTORY, probes: PROBES_OK, probeNote: null }, later);
    render(<ShortsFactoryHome sf={sf} now={later} />);
    const seen = within(screen.getByTestId(`sf-tl-${CH2}-2026-11-02`)).getByTestId('sf-slot');
    expect(seen.dataset.state).toBe('published');
    expect(seen.querySelector('.sf-slot-chip')!.getAttribute('title')).toContain('공개된 것을 확인');
    const late = within(screen.getByTestId(`sf-tl-${CH1}-2026-11-02`)).getByTestId('sf-slot');
    expect(late.dataset.state).toBe('late');
    expect(txt(late)).toContain('시각 지남');
  });
  it('예약표: the longest real title stays one clipped line (ellipsis, full text in the tooltip), never wrapping into the next cell', () => {
    const REAL = "Everyone says hotter pans dry water faster. It's the opposite 🍳 #shorts"; // longest title in the live status.json (2026-11-10)
    const LONG = '매일 아침 편의점 알바생이 폐기 직전 삼각김밥을 경비 아저씨께 몰래 드렸더니 일주일 뒤 벌어진 믿기 힘든 반전 이야기 끝까지 보세요 #shorts';
    const sf = buildShortsView({ status: j({ ...STATUS, scheduled: [{ channel_id: CH3, video_id: 'long', title: LONG, publish_at: '2026-11-02T20:00:00+09:00' }, { channel_id: CH3, video_id: 'real', title: REAL, publish_at: '2026-11-03T20:00:00+09:00' }, ...STATUS.scheduled] }), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);
    render(<ShortsFactoryHome sf={sf} now={NOW} />);
    const slot = within(screen.getByTestId(`sf-tl-${CH3}-2026-11-02`)).getByTestId('sf-slot');
    const title = slot.querySelector('.sf-slot-title')!;
    expect(title.getAttribute('title')).toBe(LONG);
    expect(title.textContent).toBe(LONG);
    expect(within(screen.getByTestId(`sf-tl-${CH3}-2026-11-03`)).getByTestId('sf-slot').querySelector('.sf-slot-title')!.getAttribute('title')).toBe(REAL);
    // structure the CSS clips: the title is the only shrinking track (minmax(0, 1fr)) between fixed thumb/time and the chip
    expect(Array.from(slot.children).map((c) => c.className)).toEqual(['sf-thumb sf-thumb-ph', 'sf-slot-tm', 'sf-slot-title', 'sf-badge info sf-slot-chip']);
    const css = readFileSync(path.join(__dirname, 'shorts.css'), 'utf8');
    expect(css).toMatch(/\.sf-slot \{[^}]*grid-template-columns: 28px auto minmax\(0, 1fr\) auto/);
    expect(css).toMatch(/\.sf-slot-title \{[^}]*overflow: hidden; text-overflow: ellipsis; white-space: nowrap/);
    expect(css).toMatch(/@media \(max-width: 640px\) \{[^@]*\.sf-tl \{ display: block; \}/); // 390: rows fold into per-channel blocks
    expect(css).toMatch(/\.sf-slot \{[^}]*grid-template-columns: 28px minmax\(0, 1fr\) auto; grid-template-areas: "th ti ti" "th tm ch"/); // wide: the title owns line 1
    expect(css).not.toMatch(/\.sf-thumb\.ph\b/); // .ph is the page header (sticky); the placeholder must not reuse it
  });
  it('pipeline and log: routine, render, gates, queue, disk, Claude verdicts (sanitized) and Codex; the log tail is a pre', () => {
    render(<ShortsFactoryHome sf={FULL} now={NOW} />);
    const p = txt(screen.getByTestId('sf-pipeline'));
    expect(p).toContain('루틴 상태정상');
    expect(p).toContain('영상 생성 기록 있음');
    expect(p).toContain('1건');
    expect(p).toContain('91%');
    expect(p).toContain('계정 b 선택 · 후보 2/3');
    expect(p).toContain('Codex준비됨');
    expect(screen.getByTestId('sf-pipeline').querySelector('[title="codex-cli 0.159.2"]')).not.toBeNull();
    expect(txt(screen.getByTestId('sf-gates'))).toContain('caption-length · ep-040 caption 2.1s over');
    fireEvent.click(screen.getByText('운영 상세'));
    const claude = screen.getByTestId('sf-claude');
    expect(within(claude).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['a 제외 · 보호 계정', 'b 후보 · 주간 31% · 리셋 52h · 점수 0.41', 'c 후보 · 주간 70% · 리셋 12h · 점수 0.83 · stale']);
    expect(screen.getByTestId('sf-log').querySelector('pre')!.textContent).toContain('[19:54:50] upload queued');
    expect(screen.getByTestId('sf-log').querySelector('pre')!.textContent).not.toContain(HOME);
    expect(txt(screen.getByTestId('sf-notes'))).toContain('TikTok 계정 신청 대기');
    expect(txt(screen.getByTestId('sf-notes'))).toContain('참고 영상 431회');
    expect(txt(screen.getByTestId('sf-band'))).toContain('자료 수집 최신');
  });
  it('with nothing on disk every area says what is missing and what to do; nothing reads as healthy', () => {
    render(<ShortsFactoryHome sf={EMPTY} now={NOW} />);
    const band = txt(screen.getByTestId('sf-band'));
    expect(band).toContain('제작 상태 없음');
    expect(band).toContain('제작 루틴이 아직 상태를 기록하지 않았다');
    expect(band).toContain('채널 데이터 없음');
    expect(band).toContain('채널 수집을 한 번 돌리면 채워진다');
    expect(band).toContain('조회 이력 없음');
    expect(band).not.toMatch(/\.py|SCHEMA|\.json/);
    expect(screen.queryByTestId('sf-kpis')).toBeNull();
    // empty sections are not drawn at all (no channels → no 수익화 진행, no 채널 표)
    expect(screen.queryByTestId('sf-ypp-fold')).toBeNull();
    expect(screen.queryByTestId('sf-channels-fold')).toBeNull();
    expect(txt(screen.getByTestId('sf-platforms'))).toContain('채널 데이터 없음');
    expect(txt(screen.getByTestId('sf-calendar'))).toContain('제작 상태 없음 · 예정·게시를 그릴 수 없다');
    expect(screen.getByTestId('sf-calendar').querySelectorAll('.sf-tl-cell.gap')).toHaveLength(0); // no channels → nothing to flag
    const p = txt(screen.getByTestId('sf-pipeline'));
    expect(p).toContain('미보고');
    expect(p).toContain('측정 불가');
    expect(p).toContain('확인 불가');
    expect(txt(screen.getByTestId('sf-log'))).toContain('실행 여부를 확인할 수 없어요');
    expect(txt(screen.getByTestId('sf-alerts'))).toContain('호스트 점검(df · claude-pick · codex) 진행 중');
    expect(screen.queryByTestId('sf-notes')).toBeNull();
  });
  it('the bootstrap placeholder is banded as such and the calendar is dimmed, not drawn as empty days', () => {
    render(<ShortsFactoryHome sf={BOOT} now={NOW} />);
    expect(txt(screen.getByTestId('sf-band'))).toContain('제작 상태 자리표시자');
    expect(screen.getByTestId('sf-calendar').className).toContain('sf-cal-off');
    expect(txt(screen.getByTestId('sf-calendar'))).toContain('자리표시자 · 예약 정보 없음');
    expect(txt(screen.getByTestId('sf-alerts'))).toContain('내일(11-02) 예약 확인 불가');
    expect(screen.getByTestId('sf-calendar').querySelectorAll('.sf-tl-cell.gap')).toHaveLength(0);
    expect(screen.queryByTestId('sf-tl-sum')).toBeNull();
  });
  it('적용 현황: chips count every status plus 미분류, the table is newest first with links, type words, badges and clipped cells; a chip filters', () => {
    render(<ShortsFactoryHome sf={LEDGERED} now={NOW} />);
    const sec = screen.getByTestId('sf-ledger');
    expect(txt(sec.querySelector('.sh')!)).toContain('6건 · 자료 기록 11-01 19:30 KST · 30분 전');
    const chips = within(screen.getByTestId('sf-ledger-chips')).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['전체6', '적용됨 – 운영 중1', '구현됨 – 꺼짐1', '문서만1', '검토 후 제외1', '미착수1', '미분류1']);
    expect(chips[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(within(sec).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['추가일', '제목', '유형', '상태', '가져온 것', '근거', '다음 할 일']);
    const rows = within(sec).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['sf-ledger-ref-music', 'sf-ledger-ref-caption-tool', 'sf-ledger-ref-sub4sub', 'sf-ledger-ref-thumb-post', 'sf-ledger-ref-hook-3s', 'sf-ledger-ref-odd']);
    const link = rows[0]!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('https://example.com/music');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(rows[3]!.querySelector('a')).toBeNull(); // ftp:// url dropped → plain title
    expect(rows.map((r) => txt(r.querySelector('.sf-ld-type')))).toEqual(['영상', '도구', '팁', '게시물', '영상', '기타']);
    expect(rows.map((r) => txt(r.querySelector('.sf-badge')))).toEqual(['미착수', '구현됨 – 꺼짐', '검토 후 제외', '문서만', '적용됨 – 운영 중', '미분류']);
    expect(txt(rows[2]!.querySelector('.sf-ld-status'))).toContain('정책 위반 위험'); // the reason is shown for 검토 후 제외
    expect(rows[2]!.querySelector('.sf-ld-status')!.getAttribute('title')).toBe('정책 위반 위험');
    expect(txt(rows[5]!.querySelector('.sf-ld-status'))).toContain('검토중'); // 미분류 shows the file's own label
    expect(txt(rows[0]!)).toContain('2026-11-01');
    expect(txt(rows[1]!)).toContain('갱신 2026-10-30');
    expect(txt(rows[1]!)).toContain('d4e5f6a · gates/caption.py · CAPTION_ALIGN=0');
    expect(txt(rows[1]!)).toContain('한국어 샘플 50개로 재측정');
    expect(rows[1]!.querySelector('details')?.open).toBe(false);
    expect(within(rows[1]!).getByText('검증 기록 보기')).toBeTruthy();
    expect(txt(rows[0]!)).not.toContain('sk-EXAMPLE');
    expect(txt(sec)).not.toContain(HOME);
    fireEvent.click(chips[4]!); // 검토 후 제외
    expect(chips[4]!.getAttribute('aria-pressed')).toBe('true');
    expect(chips[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(within(sec).getAllByRole('row').slice(1).map((r) => r.getAttribute('data-testid'))).toEqual(['sf-ledger-ref-sub4sub']);
    fireEvent.click(chips[6]!); // 미분류
    expect(within(sec).getAllByRole('row').slice(1).map((r) => r.getAttribute('data-testid'))).toEqual(['sf-ledger-ref-odd']);
    fireEvent.click(chips[0]!);
    expect(within(sec).getAllByRole('row').slice(1)).toHaveLength(6);
  });
  it('적용 현황 without a file says 파일 없음 and shows no chip or link; a malformed file says so', () => {
    render(<ShortsFactoryHome sf={FULL} now={NOW} />);
    const sec = screen.getByTestId('sf-ledger');
    expect(txt(sec)).toContain('파일 없음');
    expect(txt(sec)).toContain('적용 기록 없음');
    expect(txt(sec)).not.toContain('.json');
    expect(sec.querySelectorAll('button, a[href], table')).toHaveLength(0);
    cleanup();
    render(<ShortsFactoryHome sf={buildShortsView({ status: j(STATUS), channels: j(CHANNELS), history: null, ledger: '{"generated_at":"2026-11-01T19:30:00+09:00"}', probes: PROBES_OK, probeNote: null }, NOW)} now={NOW} />);
    expect(txt(screen.getByTestId('sf-ledger'))).toContain('읽지 못했다');
    expect(txt(screen.getByTestId('sf-ledger'))).toContain('items 배열 없음');
    expect(screen.getByTestId('sf-ledger').querySelectorAll('button, table')).toHaveLength(0);
    cleanup();
    render(<ShortsFactoryHome sf={buildShortsView({ status: j(STATUS), channels: j(CHANNELS), history: null, ledger: '{"generated_at":"2026-11-01T19:30:00+09:00","items":[]}', probes: PROBES_OK, probeNote: null }, NOW)} now={NOW} />);
    expect(txt(screen.getByTestId('sf-ledger'))).toContain('항목 없음');
  });
  it('예약표: empty tomorrow slots offer one 빈 칸 예약안 만들기 run, whose brief has no risk word (it starts, not filed to 정하실 일)', () => {
    const api = { tabRun: vi.fn(async () => ({ say: '시작했어요' })) } as unknown as CtlApi;
    render(<CtlProvider value={{ feed: { api, state: null, runs: null, error: null, refresh() {} }, compose() {} }}><ShortsFactoryHome sf={FULL} now={NOW} /></CtlProvider>);
    const why = screen.getByTestId('sf-tl-why');
    expect(why.querySelectorAll('[data-tab-run]')).toHaveLength(1);
    expect(why.querySelector('[data-tab-run]')!.getAttribute('data-tab-run')).toBe('video:schedule:fill-tomorrow');
    expect(document.querySelectorAll('[data-tab-run]')).toHaveLength(1);
    const brief = PLAN_BRIEF(['궁금한 1분', '썰 한 스푼'], { generatedToday: 25, uploadWaiting: 80, autoReady: 0, channels: 10, at: null });
    expect(risksOf(`빈 칸 예약안 만들기\n${brief}`)).toEqual([]);
    expect(brief).toContain('금지:');
  });
  it('formats Seoul time', () => {
    expect(kst('2026-11-01T10:54:00.000Z')).toBe('11-01 19:54');
    expect(kst('2026-11-01T15:30:00Z')).toBe('11-02 00:30');
    expect(kst(null)).toBe('—');
    expect(kst('nope')).toBe('—');
  });
});

describe('플랫폼 배포 매트릭스', () => {
  const DISTED = buildShortsView({ status: j({ ...STATUS, distribution: DIST }), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);
  it('replaces the old platform table with channel × platform cells, chips, links and counts', () => {
    render(<ShortsFactoryHome sf={DISTED} now={NOW} />);
    expect(screen.queryByTestId('sf-platforms')).toBeNull();
    const yt = screen.getByTestId('sf-dc-gunggeum-1min-youtube');
    expect(yt.dataset.state).toBe('ready');
    expect(txt(yt)).toContain('준비됨');
    expect(within(yt).getByText('@gunggeum_1min').getAttribute('href')).toBe('https://www.youtube.com/@gunggeum_1min');
    expect(txt(yt)).toContain('조회 2,845');
    const tk = screen.getByTestId('sf-dc-gunggeum-1min-tiktok');
    expect(txt(tk)).toContain('이름 대기');
    expect(txt(tk)).toContain('실패 1');
    expect(within(tk).getByText('@maxmaxmax858').tagName).toBe('SPAN');
    expect(txt(screen.getByTestId('sf-dist-blockers'))).toContain('닉네임 변경 잠금');
    expect(txt(screen.getByTestId('sf-dist-blockers'))).not.toContain('계정 없음');
    expect(txt(screen.getByTestId('sf-ds-boil'))).toContain('게시*');
  });
  it('계정 없음 · 막힘 cells get one 해결 button; it opens 원인 조사 / 고쳐서 다시 for that cell (video:platform:<채널>:<플랫폼>)', async () => {
    expect(stuckCell(DISTED.distribution!, 'gunggeum-1min', 'youtube')).toBeNull();
    const tk = stuckCell(DISTED.distribution!, 'gunggeum-1min', 'tiktok')!;
    expect(tk.why).toContain('닉네임 변경 잠금');
    expect(tk.why).not.toContain('abc123secret');
    const calls: string[] = [];
    const api = {
      cardAct: vi.fn(async (b: { action: string; card: { key: string; mode?: string; who?: string } }) => { calls.push(`${b.action} ${b.card.key} ${b.card.mode} ${b.card.who}`); return { record: { id: 'r1', card: b.card.key, action: b.action, at: new Date(NOW).toISOString() }, say: '시작했어요' }; }),
    } as unknown as CtlApi;
    render(<CtlProvider value={{ feed: { api, state: null, runs: null, error: null, refresh() {} }, compose() {} }}><ShortsFactoryHome sf={DISTED} now={NOW} /></CtlProvider>);
    expect(screen.queryByTestId('sf-fix-gunggeum-1min-youtube')).toBeNull();
    expect(screen.queryByTestId('sf-fix-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('sf-fix-gunggeum-1min-tiktok'));
    const panel = screen.getByTestId('sf-fix-panel');
    expect(panel.querySelector('[data-card]')!.getAttribute('data-card')).toBe('video:platform:gunggeum-1min:tiktok');
    expect([...panel.querySelectorAll('[data-card-act]')].map((b) => b.getAttribute('data-card-act'))).toEqual(['investigate', 'repair']);
    fireEvent.click(panel.querySelector('[data-card-act="investigate"]')!);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getAllByRole('button').at(-1)!);
    await waitFor(() => expect(calls).toEqual(['investigate video:platform:gunggeum-1min:tiktok video 영상 스튜디오']));
    // a second press on the same 해결 closes it
    fireEvent.click(screen.getByTestId('sf-fix-gunggeum-1min-tiktok'));
    expect(screen.queryByTestId('sf-fix-panel')).toBeNull();
  });
  it('falls back to the channels.json platform table without a distribution block', () => {
    render(<ShortsFactoryHome sf={FULL} now={NOW} />);
    expect(screen.getByTestId('sf-platforms')).toBeTruthy();
    expect(screen.queryByTestId('sf-dist')).toBeNull();
  });
});

describe("routines · longform · blockers · setup checklist", () => {
  const extra = {
    routines: [
      { id: "shorts", name: "Shorts 공장", schedule: "매일 22:00 KST", last_run_at: "2026-11-01T22:00:00+09:00", status: "failed", note: "메모리 부족 → 수정 완료" },
      { id: "longform", name: "롱폼 공장", schedule: "매일 14:00 KST", last_run_at: null, status: "unknown", note: "첫 실행 11/3" },
    ],
    longform: { target_per_day: 5, done_today: 2, published: [{ id: "yeoksa-01", channel_name: "역사 반전", title: "해상시계", url: "https://www.youtube.com/watch?v=kQuNYRKfTVg", state: "posted", published_at: "2026-11-02T16:28:14+09:00" }], pending: [{ id: "alba-lf-01", state: "ready", plan: "게시 예정 2026-11-03 19:00" }], queue: [{ text: "alba-lf-01 · T", done: false }], progress: null },
    blockers: [{ id: "thumb", text: "휴대폰 인증 필요", owner: "user" }],
    distribution: { ...DIST, setup_fields: ["avatar", "link"], channels: (DIST as any).channels.map((c: any, i: number) => i ? c : { ...c, cells: { ...c.cells, youtube: { ...(c.cells?.youtube ?? { account_state: "ready" }), setup: { avatar: true, link: false }, setup_note: "웹에서 막힘" } } }) },
  };
  it("shows the routine table, longform links and queue, the blocker list and a 설정 n/m chip with what is open", () => {
    const sf = buildShortsView({ status: j({ ...STATUS, ...extra }), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);
    render(<ShortsFactoryHome sf={sf} now={NOW} />);
    expect(txt(screen.getByTestId("sf-routine-shorts"))).toContain("매일 22:00 KST");
    expect(screen.getByTestId("sf-routine-longform").getAttribute("data-status")).toBe("unknown");
    expect(txt(screen.getByTestId("sf-routine-longform"))).toContain("실행 기록 없음");
    const lf = screen.getByTestId("sf-longform");
    expect(txt(lf)).toContain("오늘 2/5");
    expect(within(lf).getByRole("link", { name: "해상시계" }).getAttribute("href")).toBe("https://www.youtube.com/watch?v=kQuNYRKfTVg");
    expect(txt(screen.getByTestId("sf-lf-alba-lf-01"))).toContain("업로드 준비");
    expect(txt(screen.getByTestId("sf-lf-queue"))).toContain("alba-lf-01");
    expect(txt(screen.getByTestId("sf-blocker-thumb"))).toContain("사용자");
    const chip = screen.getByTestId("sf-setup");
    expect(txt(chip)).toBe("설정 1/2");
    expect(chip.getAttribute("title")).toContain("남음: 링크");
  });
});

describe('video audit meaning regressions', () => {
  it('keeps an executed routine distinct from an absent log body', () => {
    const sf = { ...FULL, pipeline: { ...FULL.pipeline, routine: { ...FULL.pipeline.routine, logTail: [] } } };
    render(<ShortsFactoryHome sf={sf} now={NOW} />);
    const log = screen.getByTestId('sf-log');
    expect(txt(log)).toContain('실행은 기록됐지만 상세 로그는 제공되지 않았어요');
    expect(txt(log)).toContain('11-01 19:50 KST · 10분 전');
    expect(txt(log)).not.toContain('실행 기록 없음');
  });
  it('shows malformed history separately from fresh production data and incomplete owner data', () => {
    render(<ShortsFactoryHome sf={{ ...FULL, factoryBlockers: null, files: { ...FULL.files, history: { ...FULL.files.history, state: 'malformed', note: 'history.jsonl invalid' } } }} now={NOW} />);
    expect(txt(screen.getByTestId('sf-band'))).toContain('조회 이력 형식 오류');
    expect(txt(screen.getByTestId('sf-band'))).not.toContain('자료 수집 최신');
    expect(txt(screen.getByTestId('sf-owner-queue'))).toContain('일부 자료 확인 불가');
    expect(txt(screen.getByTestId('sf-owner-queue'))).not.toContain('0건');
    expect(txt(screen.getByTestId('sf-owner-queue').querySelector('summary'))).toContain('수가 모자랄 수 있어요');
  });
  it('names Shorts success without concealing malformed and unreported routines', () => {
    render(<ShortsFactoryHome sf={{ ...FULL, routines: [
      { id: 'longform', name: '롱폼', status: 'invalid', lastRunAt: null, schedule: null, note: 'invalid format' },
      { id: 'upload', name: '업로드', status: 'unknown', lastRunAt: null, schedule: null, note: null },
    ] }} now={NOW} />);
    expect(txt(screen.getByTestId('sf-run-state'))).toContain('Shorts 제작 마지막 실행 정상');
    expect(txt(screen.getByTestId('sf-run-state'))).toContain('롱폼 확인 필요');
    expect(txt(screen.getByTestId('sf-run-state'))).toContain('업로드 미보고');
    expect(txt(screen.getByTestId('sf-routines').querySelector('.sh'))).toContain('실패 0 · 형식 오류 1 · 미보고 1');
    expect(screen.getByTestId('sf-routine-longform').querySelector('details')?.open).toBe(false);
  });
});

describe('영상 탭 · 채운 버튼 하나 (재채점 P0-2)', () => {
  it('실데이터 모양(RICH)의 영상 탭 전체: 공통 블록 고정 카드의 「실행」 하나만 채우고, 오너 할 일·막힌 곳·예약표 버튼은 외곽선', async () => {
    const api = { tab: async () => tabView('video'), tabAct: async () => ({ say: '' }), tabRun: async () => ({ say: '' }), crosspost: async () => ({}), factoryBlocker: async () => ({}) } as unknown as CtlApi;
    const { container } = render(
      <CtlProvider value={{ feed: { api, state: null, runs: null, error: null, refresh() {} }, compose() {} }}>
        <TabTopProvider value={{ mode: 'video', now: NOW }}>
          <HubPage modeKey="video" mode={video(RICH)} now={NOW} error={null} loading={false} onRefresh={() => {}} generatedAt={new Date(NOW).toISOString()} />
        </TabTopProvider>
      </CtlProvider>,
    );
    await screen.findByTestId('next-pinned');
    expect(container.querySelectorAll('[data-testid="sf-tl-why"] [data-tab-run], .ctl-btn').length).toBeGreaterThan(0); // 버튼은 그대로 있고
    expect(filledLabels(container)).toEqual(['실행']); // 채운 것은 하나
  });
});

describe('영상 벽 (첫 화면 · 2026-11-17)', () => {
  it('opens on recent uploads as 9:16 cards with views, channel and time; scheduled ones in their own tab', () => {
    render(<VideoWall sf={RICH} now={NOW} />);
    const recent = RICH.wall!.recent;
    expect(recent.length).toBeGreaterThan(0);
    const cards = within(screen.getByTestId('vw-list-recent')).getAllByTestId('vw-card');
    expect(cards.length).toBe(Math.min(10, recent.length));
    expect(txt(screen.getByTestId('vw-tab-recent'))).toBe(`최근 게시 ${recent.length}`);
    const first = cards[0]!, v = recent[0]!;
    expect(txt(first.querySelector('.vw-t'))).toBe(v.title ?? '제목 없음');
    expect(txt(first.querySelector('.vw-ch'))).toBe(v.channel);
    expect(txt(first.querySelector('.vw-badges'))).toBe(v.views === null ? '조회 미수집' : `${v.views.toLocaleString('en-US')}회`);
    if (v.thumbnailUrl) expect(first.querySelector('img')!.getAttribute('src')).toBe(v.thumbnailUrl.replace('hqdefault.jpg', 'oar2.jpg')); // its own vertical frame first
    fireEvent.click(screen.getByTestId('vw-tab-scheduled'));
    const sched = RICH.wall!.scheduled;
    if (sched.length) {
      const s0 = within(screen.getByTestId('vw-list-scheduled')).getAllByTestId('vw-card')[0]!;
      expect(txt(s0.querySelector('.vw-badges'))).toBe('예약');
      expect(txt(s0.querySelector('.vw-when'))).toContain(`${kst(sched[0]!.at)} 공개`);
    } else expect(txt(screen.getByTestId('vw-empty'))).toBe('예약된 영상 없음');
  });
  it('a missing or placeholder thumbnail is a gray 썸네일 없음 card, never another picture', () => {
    const sf = { ...RICH, wall: { recent: [{ videoId: null, channelId: CH1, channel: '궁금한 1분', title: '아이디 없는 영상', kind: 'published' as const, at: new Date(NOW - 3600_000).toISOString(), views: null, url: null, thumbnailUrl: null }, { videoId: 'aaaaaaaaaaa', channelId: CH1, channel: '궁금한 1분', title: '비공개', kind: 'published' as const, at: new Date(NOW - 7200_000).toISOString(), views: 5, url: 'https://www.youtube.com/shorts/aaaaaaaaaaa', thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg' }], scheduled: [], publishedTotal: 2, viewsAt: null } };
    render(<VideoWall sf={sf} now={NOW} />);
    const [a, b] = within(screen.getByTestId('vw-list-recent')).getAllByTestId('vw-card');
    expect(a!.querySelector('img')).toBeNull();
    expect(txt(a!.querySelector('.vw-pic'))).toBe('썸네일 없음');
    expect(txt(a!.querySelector('.vw-badges'))).toBe('조회 미수집');
    expect(a!.querySelector('a')).toBeNull(); // no id → no link
    const tall = b!.querySelector('img')!;
    expect(tall.getAttribute('src')).toBe('https://i.ytimg.com/vi/aaaaaaaaaaa/oar2.jpg');
    fireEvent.error(tall); // no vertical frame yet → the same video's 4:3 frame
    const wide = b!.querySelector('img')!;
    expect(wide.getAttribute('src')).toBe('https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg');
    Object.defineProperty(wide, 'naturalWidth', { value: 120 });
    fireEvent.load(wide); // YouTube's 120×90 "no video" placeholder
    expect(b!.querySelector('img')).toBeNull();
    expect(txt(b!.querySelector('.vw-pic'))).toBe('썸네일 없음');
  });
  it('no data → 자료 없음, never a fake card', () => {
    render(<VideoWall sf={EMPTY} now={NOW} />);
    expect(screen.queryAllByTestId('vw-card')).toHaveLength(0);
    expect(txt(screen.getByTestId('vw-empty'))).toBe('게시 기록 자료 없음');
    cleanup();
    render(<ChannelStrip channels={[]} />);
    expect(txt(screen.getByTestId('vw-channels-empty'))).toBe('채널 자료 없음');
  });
  it('the channel row lists every channel once and its 7일 numbers add up to the headline 7일 조회', () => {
    render(<ChannelStrip channels={RICH.channels} />);
    const chips = within(screen.getByTestId('vw-channels')).getAllByRole('listitem');
    expect(chips.map((c) => txt(c.querySelector('.vw-cn')))).toEqual(RICH.channels.map((c) => c.name));
    const sum = chips.map((c) => txt(c.querySelector('.vw-cv b')).replace(/,/g, '')).filter(Boolean).reduce((a, b) => a + Number(b), 0);
    const head = factoryFacts(RICH).nums!.find((n) => n.label === '7일 조회')!;
    expect(sum).toBe(views7dTotal(RICH.channels));
    expect(String(head.value).replace(/,/g, '')).toBe(String(sum));
    expect(factoryFacts(RICH).nums!.find((n) => n.label === '확인할 일')).toBeUndefined(); // the 정하실 일 line carries it
  });
  it('7일 조회 with no collected week reads 미수집 in the headline and on every chip, never 0', () => {
    const sf = { ...RICH, channels: RICH.channels.map((c) => ({ ...c, views7d: null })) };
    expect(factoryFacts(sf).nums!.find((n) => n.label === '7일 조회')!.value).toBe('미수집');
    render(<ChannelStrip channels={sf.channels} />);
    for (const c of within(screen.getByTestId('vw-channels')).getAllByRole('listitem')) expect(txt(c.querySelector('.vw-cv'))).toBe('7일 자료 없음');
  });
  it('on the 영상 page the wall and the channel row sit in the top block, before every fold', () => {
    localStorage.setItem(VIDEO_PROJECT_KEY, 'factory');
    page(video(RICH));
    const wall = screen.getByTestId('video-wall');
    const strip = screen.getByTestId('vw-channels');
    const firstFold = screen.getByTestId('sf-ypp-fold');
    expect(wall.compareDocumentPosition(firstFold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strip.compareDocumentPosition(firstFold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByTestId('video-wall')).toHaveLength(1);
  });
});
