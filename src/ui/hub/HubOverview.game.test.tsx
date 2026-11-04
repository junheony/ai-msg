// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { HubOverview } from './HubOverview';
import { hubStatusFixture } from './__fixtures__/status';
import { healthScore, modeHp } from '../../shared/hub-game';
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
  it('shows the health score and each mode HP from the states alone (no game block)', () => {
    show(STATUS);
    const score = healthScore(STATUS.modes.map((m) => m.state));
    expect(screen.getByTestId('hub-score').getAttribute('aria-label')).toMatch(new RegExp(`^건강 점수 ${score}점`));
    for (const m of STATUS.modes) expect(screen.getByRole('meter', { name: `${m.name} HP` }).getAttribute('aria-valuenow')).toBe(String(modeHp(m.state)));
    // the history-backed parts hide
    expect(screen.queryByRole('region', { name: '무장애 연속' })).toBeNull();
    expect(screen.queryByRole('region', { name: '계정 한도' })).toBeNull();
    expect(screen.queryByRole('region', { name: '업적' })).toBeNull();
    expect(screen.queryByRole('list', { name: '최근 해결' })).toBeNull();
  });

  it('shows the streak, the last 24h of 해결 (two at most, outside the 주의 list), limits and badges', () => {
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
