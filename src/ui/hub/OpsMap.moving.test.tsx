// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { OpsMap } from './OpsMap';
import { opsMapOf } from './opsmap';
import type { RunItem } from './controls/types';

const T = Date.parse('2026-11-09T05:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const pid = (n: number) => ({ pid: n, alive: true, source: 'pidfile' as const, file: 'pid.txt', stoppable: true, why: null });
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: false, pids: [], alive: false, startedAt: iso(T - 90 * MIN), endedAt: null, elapsedMs: null, status: null, statusKind: 'none', limitHit: false, hasReport: false, hasLog: true, locked: null, cwd: null, updatedAt: iso(T - 60 * MIN), ...o });

afterEach(cleanup);

describe('지금 고리 위의 일', () => {
  it('says 실행 중 only for a live worker; a hung one reads 멈춤 with its reason, below', () => {
    const runs = [
      run({ id: 'jobs:hung', name: 'hung', title: '개요 다듬기', alive: true, live: false, stalled: 'quiet', movedAt: iso(T - 14 * 60 * MIN), pids: [pid(1)], startedAt: iso(T - 15 * 60 * MIN) }),
      run({ id: 'jobs:now', name: 'now', title: '지금 하는 일', alive: true, live: true, working: true, pids: [pid(2)], startedAt: iso(T - 12 * MIN) }),
    ];
    const map = opsMapOf({ modes: [], game: null, ctl: null, runs, recs: [], since: T - 24 * 60 * MIN, now: T });
    render(<OpsMap map={map} modes={[]} now={T} fetched="방금" onOpenMode={() => undefined} />);
    const cards = within(screen.getByTestId('om-moving')).getAllByRole('listitem').filter((li) => li.classList.contains('om-card'));
    expect(cards.map((c) => c.querySelector('.om-card-t')!.textContent)).toEqual(['지금 하는 일', '개요 다듬기']);
    expect(cards[0]!.textContent).toContain('12분째 실행 중');
    expect(cards[1]!.classList.contains('stalled')).toBe(true);
    expect(cards[1]!.textContent).not.toContain('실행 중');
    expect(cards[1]!.querySelector('.om-card-w')!.textContent).toContain('로그가 14시간째 그대로');
    expect(cards[1]!.querySelector('.om-card-v')!.textContent).toBe('멈춤');
  });
});
