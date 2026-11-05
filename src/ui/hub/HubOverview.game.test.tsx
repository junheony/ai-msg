// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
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

afterEach(cleanup);

describe('HubOverview gamification', () => {
  it('has no score ring, no HP bars and no 주의 list; 지금 할 일 leads, the history-backed parts hide (no game block)', () => {
    show(STATUS);
    expect(screen.queryByTestId('hub-score')).toBeNull();
    expect(screen.queryByRole('meter', { name: /HP$/ })).toBeNull();
    expect(screen.queryByRole('list', { name: '주의' })).toBeNull();
    expect(screen.queryByRole('region', { name: '주의 목록' })).toBeNull();
    expect(screen.getByTestId('hub-overview').textContent).not.toMatch(/건강 점수|HP/);
    const now = screen.getByRole('region', { name: '지금 상태' });
    expect(within(now).getByTestId('hub-lead')).toBeTruthy();
    expect(within(now).getByRole('list', { name: '할 일' }).querySelectorAll('li')).toHaveLength(2);
    // the history-backed parts hide
    expect(screen.queryByRole('region', { name: '무장애 연속' })).toBeNull();
    expect(screen.queryByRole('region', { name: '계정 한도' })).toBeNull();
    expect(screen.queryByRole('region', { name: '업적' })).toBeNull();
    expect(screen.queryByRole('list', { name: '최근 해결' })).toBeNull();
  });

  it('says so plainly when there is nothing to do', () => {
    show({ ...STATUS, modes: STATUS.modes.map((m) => ({ ...m, state: 'ok' as const, alerts: [] })) });
    expect(screen.queryByRole('list', { name: '할 일' })).toBeNull();
    expect(screen.getByRole('region', { name: '지금 상태' }).textContent).toContain('지금 할 일 없음');
    expect(screen.getByTestId('hub-lead').textContent).toContain('지금 결정할 것 없음');
  });

  it('puts an account near its weekly cap on 할 일, and never shows a file, path or service name there', () => {
    const quant = STATUS.modes.find((m) => m.id === 'quant')!;
    const noisy = { ...quant, state: 'warn' as const, alerts: [{ level: 'warn' as const, text: 'v9pp-ex 실패 · renders/draft.mp4', hint: 'systemctl --user restart quant' }], page: { ...quant.page!, headline: 'job_runner 멈춤' } };
    show({ ...STATUS, modes: STATUS.modes.map((m) => (m.id === 'quant' ? noisy : m)), game: { ...game, limits: [{ id: 'b', label: 'Claude B', weekly: 97, resetsAt: iso(T + 26 * 60 * MIN) }, ...game.limits] } });
    const todo = screen.getByRole('list', { name: '할 일' });
    const limit = todo.querySelector('[data-todo="limit-b"]')!;
    expect(limit.className).toBe('bad');
    expect(limit.textContent).toContain('이번 주 한도 97% 사용');
    expect(todo.querySelector('[data-todo="limit-a"]')).toBeNull(); // 30%: nothing to do
    const q = todo.querySelector('[data-todo="mode-quant"]')!;
    expect(q.textContent).toContain('주의 상태');
    expect(todo.textContent).not.toMatch(/renders|\.mp4|systemctl|restart|서비스/);
    expect(screen.getByTestId('hub-lead').textContent).not.toMatch(/systemctl|서비스/);
  });

  it('shows the streak beside 지금 할 일, the last 24h of 해결 (two at most, not 할 일 rows), limits and badges', () => {
    show({ ...STATUS, game });
    const streak = screen.getByRole('region', { name: '무장애 연속' });
    expect(streak.textContent).toContain('12');
    expect(within(streak).getByRole('list', { name: '최근 7일' }).querySelectorAll('li')).toHaveLength(7);

    const resolved = screen.getByRole('list', { name: '최근 해결' });
    const rows = within(resolved).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(resolved.textContent).toContain('시세 피드 끊김');
    expect(resolved.textContent).not.toContain('어제보다 오래된 해결');
    expect(resolved.closest('ul.att')).toBeNull();
    expect(streak.textContent).toContain('오늘 해결 2건');

    const a = screen.getByRole('meter', { name: 'Claude A 주간 한도' });
    expect(a.getAttribute('aria-valuenow')).toBe('30');
    expect(screen.getByRole('meter', { name: 'Gemini 주간 한도' }).getAttribute('aria-valuetext')).toBe('정보 없음');

    const badges = screen.getByRole('region', { name: '업적' });
    expect(badges.querySelectorAll('li.earned')).toHaveLength(2);
    expect(badges.querySelectorAll('li.locked')).toHaveLength(3);
    expect(screen.getByRole('meter', { name: '30일 무장애 진행' }).getAttribute('aria-valuenow')).toBe('40');
  });

  it('reads 0 days honestly on the first recorded day', () => {
    show({ ...STATUS, game: { ...game, streak: 0, best: 0, since: '2026-10-30', last7: game.last7.map((d, i) => ({ ...d, state: i === 6 ? 'down' : 'none' })), resolved: [], resolvedToday: 0 } });
    expect(screen.getByRole('region', { name: '무장애 연속' }).textContent).toContain('오늘부터 기록');
    expect(screen.queryByRole('list', { name: '최근 해결' })).toBeNull();
  });
});
