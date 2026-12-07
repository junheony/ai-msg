// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { HubOverview } from './HubOverview';
import { hubStatusFixture } from './__fixtures__/status';
import type { HubGame, HubStatus } from '../../shared/hub-types';

const T = Date.parse('2026-10-30T13:00:00Z');
const STATUS = hubStatusFixture(T);
const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

const game: HubGame = {
  streak: 12, best: 19, since: '2026-09-20', resolvedToday: 2,
  last7: ['10-24', '10-25', '10-26', '10-27', '10-28', '10-29', '10-30'].map((d, i) => ({ day: `2026-${d}`, state: i === 2 ? 'down' : 'ok' })),
  resolved: [
    { mode: 'updown', modeName: 'UPDOWN', text: '시세 피드 끊김', level: 'bad', since: iso(T - 52 * MIN), resolvedAt: iso(T - 6 * MIN), tookMs: 46 * MIN },
    { mode: 'video', modeName: 'VIDEO', text: '렌더 대기열 정지', level: 'warn', since: iso(T - 300 * MIN), resolvedAt: iso(T - 120 * MIN), tookMs: 180 * MIN },
    { mode: 'nexus', modeName: 'NEXUS', text: '세 번째 해결', level: 'warn', since: iso(T - 400 * MIN), resolvedAt: iso(T - 200 * MIN), tookMs: 200 * MIN },
    { mode: 'ops', modeName: 'OPS', text: '어제보다 오래된 해결', level: 'warn', since: iso(T - 30 * 60 * MIN), resolvedAt: iso(T - 25 * 60 * MIN), tookMs: 5 * 60 * MIN },
  ],
  achievements: [
    { id: 'streak7', label: '7일 무장애', earned: true, progress: 1, detail: '최장 19일' },
    { id: 'streak30', label: '30일 무장애', earned: false, progress: 0.4, detail: '12 / 30일' },
    { id: 'quietDay', label: '주의 0인 하루', earned: false, progress: 0, detail: '아직 없음' },
    { id: 'resolved3', label: '오늘 해결 3건', earned: false, progress: 2 / 3, detail: '2 / 3건' },
    { id: 'limits80', label: '한도 80% 미만', earned: true, progress: 1, detail: '최고 54%' },
  ],
  limits: [
    { id: 'a', label: 'Claude A', weekly: 30, resetsAt: iso(T + 3 * 24 * 60 * MIN) },
    { id: 'g1', label: 'Gemini', weekly: null, resetsAt: null },
  ],
};

const show = (status: HubStatus) => render(<HubOverview status={status} error={null} loading={false} fetchedAt={T} now={T} pushOn onOpenMode={() => {}} onRefresh={() => {}} />);

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('HubOverview (BRIEF21: three answers)', () => {
  it('leads with one sentence and three blocks; no score ring, no mode list, no 먼저 볼 것', () => {
    vi.stubEnv('VITE_HUB_OVERVIEW_BOARD', ''); // the 개요 as it is with the 경보판 off (OverviewBoard.test.tsx has it on)
    show(STATUS);
    expect(screen.queryByTestId('hub-score')).toBeNull();
    expect(screen.queryByRole('region', { name: '모드' })).toBeNull();
    expect(screen.queryByRole('list', { name: '할 일' })).toBeNull();
    for (const id of ['ov-glance', 'ov-leaks']) expect(screen.getByTestId(id)).toBeTruthy();
    // no controls feed (older server, a guest): said so, not shown as zero
    expect(screen.getByTestId('gl-say').textContent).toBe('정하실 일과 작업 기록은 이 화면에서 읽지 못했어요');
    expect(screen.getByTestId('gl-results').textContent).toContain('작업 기록을 읽지 못했어요');
    expect(screen.getByTestId('gl-decide').textContent).toContain('승인 요청을 읽지 못했어요');
    expect(screen.getByTestId('ov-leaks').querySelector('[data-leak]')!.getAttribute('data-leak')).toBe('alert:nexus');
  });

  it('새는 곳: worst first, in plain words, with how long it has stood when the record knows', () => {
    const open = [{ mode: 'ops' as const, modeName: 'OPS · 펍덱', text: 'sub1 하트비트 정지 · 40분 전', level: 'warn' as const, since: iso(T - 3 * 24 * 60 * MIN) }];
    show({ ...STATUS, game: { ...game, open } });
    const rows = screen.getByTestId('ov-leaks').querySelectorAll('[data-leak]');
    expect([...rows].map((r) => r.getAttribute('data-leak'))).toEqual(['alert:nexus', 'alert:ops']);
    expect(rows[0]!.textContent).toContain('연결 실패');
    // no run to open: no 기록 없음 row, no 보고서 link (owner 2026-11-15)
    expect(rows[0]!.textContent).not.toContain('기록 없음');
    expect(rows[1]!.textContent).toContain('3일째');
    expect(rows[1]!.textContent).toContain('마지막 신호 정지');
    expect(screen.getByTestId('ov-leaks').textContent).not.toMatch(/sub1|하트비트/);
  });

  it('새는 곳 접기 (디자이너 결정 (나)): one title line with the real count, closed until tapped', () => {
    show(STATUS);
    const fold = screen.getByTestId('ov-leak-fold') as HTMLDetailsElement;
    const n = screen.getByTestId('ov-leaks').querySelectorAll('[data-leak]').length;
    expect(fold.open).toBe(false);
    const sum = fold.querySelector('summary')!;
    // the count on the line is the same set the list draws (rows shown + 더 보기 rest)
    const rest = Number(within(fold).queryByTestId('ov-leak-more')?.textContent?.match(/\d+/)?.[0] ?? 0);
    expect(sum.textContent).toBe(`시간이 새는 곳${n + rest}곳`);
    expect(sum.querySelector('.ov-leak-n b')!.textContent).toBe(String(n + rest));
    fireEvent.click(sum);
    expect(fold.open).toBe(true);
  });

  it('says so plainly when nothing leaks and nothing waits', () => {
    show({ ...STATUS, modes: STATUS.modes.map((m) => ({ ...m, state: 'ok' as const, alerts: [] })) });
    expect(screen.getByTestId('ov-leaks').textContent).toContain('새는 곳 없음');
  });

  it('an account near its weekly cap and a flapping alert are leaks; never a file, path or service name', () => {
    const quant = STATUS.modes.find((m) => m.id === 'quant')!;
    const noisy = { ...quant, state: 'warn' as const, alerts: [{ level: 'warn' as const, text: 'v9pp-ex 실패 · renders/draft.mp4', hint: 'systemctl --user restart quant' }] };
    show({ ...STATUS, modes: STATUS.modes.map((m) => (m.id === 'quant' ? noisy : m)), game: { ...game, limits: [{ id: 'b', label: 'Claude B', weekly: 97, resetsAt: iso(T + 26 * 60 * MIN) }, ...game.limits], flaps: [{ mode: 'nexus', modeName: 'NEXUS', text: '스캔 정체 · 5분 전', count: 23, lastAt: iso(T - MIN) }] } });
    const leaks = screen.getByTestId('ov-leaks');
    const all = [...leaks.querySelectorAll('[data-leak]')].map((r) => r.getAttribute('data-leak'));
    expect(all).toContain('limit:b');
    expect(all).not.toContain('limit:a');
    expect(leaks.querySelector('[data-leak="limit:b"]')!.className).toContain('bad');
    expect(leaks.textContent).toContain('이번 주 한도 97% 사용');
    const more = within(leaks).queryByTestId('ov-leak-more');
    if (more) fireEvent.click(more);
    expect(leaks.querySelector('[data-leak="flap:nexus"]')!.textContent).toContain('23번');
    // a job id is agent text (owner 2026-11-10): with no words left the row says the tab and 작업 정리 중; files, paths and services never show
    expect(leaks.textContent).not.toMatch(/v9pp|「/);
    expect(leaks.textContent).toContain('QUANT 작업 정리 중');
    expect(screen.getByTestId('hub-overview').textContent).not.toMatch(/renders|\.mp4|systemctl|restart/);
    expect(screen.getByTestId('hub-overview').textContent).not.toMatch(/기타|이름 없는 작업|해당 항목|작업 하나|알림 하나/);
  });

  it('records and limits are folded under the three answers, closed', () => {
    show({ ...STATUS, game });
    const row = screen.getByTestId('gm-today-row');
    const streak = within(row).getByRole('region', { name: '무장애 연속' });
    expect(streak.textContent).toContain('12');
    expect(within(streak).getByRole('list', { name: '최근 7일' }).querySelectorAll('li')).toHaveLength(7);
    const fold = screen.getByText('기록과 업적').closest('details')!;
    expect(fold.open).toBe(false);
    expect(fold.textContent).toMatch(/무장애 \d+일 · 해결 \d+건/);
    expect(within(fold).queryByRole('region', { name: '무장애 연속' })).toBeNull();
    expect(within(fold).getByRole('list', { name: '해결 기록' }).textContent).toContain('시세 피드 끊김');
    expect(within(fold).getByRole('list', { name: '업적' }).querySelectorAll('li.earned')).toHaveLength(2);
    const limits = screen.getByText('계정 한도').closest('details')!;
    expect(limits.open).toBe(false);
    expect(within(limits).getByRole('meter', { name: 'Claude A 주간 한도' }).getAttribute('aria-valuenow')).toBe('30');
  });
  it('개요 순서: 인프라 지도, 한눈에, 오늘의 고리+무장애 띠, 팀 표, 기록과 업적, 맨 아래 인프라 자세히', () => {
    show({ ...STATUS, game });
    const root = screen.getByTestId('hub-overview');
    const pos = (el: Element | null) => (el ? [...root.querySelectorAll('*')].indexOf(el) : -1);
    const map = root.querySelector('[data-testid="infra-map"], .im-map, [data-testid="ov-infra"]');
    const glance = screen.getByTestId('ov-glance');
    const today = screen.getByTestId('gm-today-row');
    const board = root.querySelector('[data-testid="overview-board"], [data-testid="ov-board"], table.ov-board, [data-testid="tab-activity"]');
    const rec = root.querySelector('#ov-fold-record');
    const infra = screen.getByTestId('ov-fold-infra');
    expect(pos(glance)).toBeGreaterThan(pos(map) >= 0 ? pos(map) : -1);
    expect(pos(today)).toBeGreaterThan(pos(glance));
    if (board) expect(pos(board)).toBeGreaterThan(pos(today));
    expect(pos(rec)).toBeGreaterThan(pos(today));
    expect(pos(infra)).toBeGreaterThan(pos(rec) >= 0 ? pos(rec) : pos(today));
    expect(infra.querySelector('.sec-title')?.textContent).toBe('인프라 자세히');
    expect(infra.hasAttribute('open')).toBe(false);
  });
  it('같은 제목의 해결 기록은 한 줄로 묶고, 펼치면 건별이 보여요', () => {
    const g = {
      ...game,
      resolved: [
        { ...game.resolved[0]!, text: '시세 피드 끊김', since: iso(T - 80 * MIN), resolvedAt: iso(T - 59 * MIN), tookMs: 11 * MIN },
        { ...game.resolved[0]!, text: '시세 피드 끊김', since: iso(T - 70 * MIN), resolvedAt: iso(T - 50 * MIN), tookMs: 11 * MIN },
        { ...game.resolved[0]!, text: '시세 피드 끊김', level: 'warn' as const, since: iso(T - 40 * MIN), resolvedAt: iso(T - 20 * MIN), tookMs: 11 * MIN },
        { ...game.resolved[1]! },
      ],
    };
    show({ ...STATUS, game: g });
    const rec = document.querySelector('#ov-fold-record') as HTMLDetailsElement;
    rec.open = true;
    const list = screen.getByRole('list', { name: '해결 기록' });
    expect(list.textContent).toMatch(/시세 피드 끊김 ×3 · 평균 11분 만에 해결 · 최근/);
    expect(within(list).queryByText('렌더 대기열 정지')).toBeTruthy();
    fireEvent.click(within(list).getByText(/시세 피드 끊김 ×3/));
    expect(within(list).getAllByText(/시세 피드 끊김/)).toHaveLength(4);
  });
  it('잠긴 업적에 진행 막대와 Muted 아이콘이 있어요', () => {
    show({ ...STATUS, game });
    const rec = document.querySelector('#ov-fold-record') as HTMLDetailsElement;
    rec.open = true;
    const locked = document.querySelector('.gm-badges li.locked') as HTMLElement;
    expect(locked).toBeTruthy();
    expect(locked.querySelector('.gm-badge-bar')).toBeTruthy();
    expect(locked.querySelector('.gm-medal')).toBeTruthy();
  });
  it('BRIEF22: a mode the owner paused is not a leak nor the headline; it says 멈춤 and since when', () => {
    const modes = STATUS.modes.map((m) => m.id === 'ops'
      ? { ...m, state: 'idle' as const, stateLabel: '멈춤', alerts: [{ level: 'info' as const, text: '메인 멈춤 · 유닛 꺼 둠' }], paused: { since: iso(T - 22 * 60 * MIN), signal: '메인 유닛 꺼 둠' } }
      : m);
    show({ ...STATUS, modes });
    const leaks = screen.getByTestId('ov-leaks');
    expect([...leaks.querySelectorAll('[data-leak]')].map((r) => r.textContent).join(' ')).not.toMatch(/OPS|펍덱|장애/);
    expect(screen.getByTestId('ov-paused').textContent).toBe('일부러 멈춘 1곳(OPS · 펍덱)은 빼고 셌어요.');
    expect(screen.getByTestId('gl-say').textContent).not.toMatch(/OPS|펍덱/);
  });
});
