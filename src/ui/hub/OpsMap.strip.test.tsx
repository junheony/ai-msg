// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { HubMode } from '../../shared/hub-types';
import type { OrgSnapshot } from '../../shared/org-types';
import { OpsMap, quietFact } from './OpsMap';
import { opsMapOf, stripOf } from './opsmap';

const T = Date.parse('2026-11-09T05:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const mode = (o: Partial<HubMode>): HubMode => ({ id: 'ops', name: 'OPS', state: 'ok', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], ...o });
const base = { game: null, ctl: null, runs: [], recs: [], since: T - 24 * 60 * MIN, now: T };

const nexus = mode({ id: 'nexus', name: 'NEXUS', state: 'warn', lastActivity: iso(T - 12 * MIN), alerts: [{ level: 'warn', text: '할 일 고장·알람 6건' }, { level: 'bad', text: '주문 실패 3건' }, { level: 'warn', text: '세 번째 주의' }] });
const trading = mode({ id: 'trading', name: 'Trading Room', lastActivity: iso(T - 3 * 60 * MIN), page: { headline: '', decision: '', kpis: [{ label: '국내갭 최고', value: '—' }, { label: 'ver2 승률', value: '63%' }], sections: [] } as unknown as HubMode['page'] });
const ops = mode({ id: 'ops', name: 'OPS', state: 'idle', paused: { since: iso(T - 2 * 60 * MIN), signal: 'unit' } });

function show(modes: HubMode[], org: OrgSnapshot | null = null, orgLoading = false) {
  const map = opsMapOf({ ...base, modes, org });
  const opened: string[] = [];
  render(<OpsMap map={map} modes={modes} now={T} fetched="방금" onOpenMode={(m) => opened.push(m)} orgLoading={orgLoading} />);
  return opened;
}

afterEach(cleanup);

describe('운영 고리 (redesign)', () => {
  it('draws no ring: no svg and no dial', () => {
    show([nexus, trading]);
    expect(screen.getByTestId('ov-map').querySelector('svg')).toBeNull();
    expect(screen.queryByTestId('om-dial')).toBeNull();
  });

  it('lists a field with a problem first: the worst 주의 as its first line, the next one second, the rest counted, and a way in', () => {
    const opened = show([trading, nexus]);
    const rows = within(screen.getByTestId('om-problems')).getAllByRole('button');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector('.om-bot-w1')!.textContent).toContain('주문 실패 3건');
    expect(rows[0]!.querySelector('.om-bot-w2')!.textContent).toContain('외 1건');
    expect(rows[0]!.textContent).toContain('활동 12분 전');
    expect(rows[0]!.querySelector('.om-bot-k')!.textContent).toBe('주의 3건, 장애 1');
    expect(rows[0]!.textContent).toContain('열기');
    fireEvent.click(rows[0]!);
    expect(opened).toEqual(['nexus']);
  });

  it('says a quiet field’s figure with its label and when it last moved; a paused one says so', () => {
    show([trading, ops]);
    const q = within(screen.getByTestId('om-quiet')).getAllByRole('button');
    expect(q[0]!.textContent).toContain('ver2 승률');
    expect(q[0]!.textContent).toContain('63%');
    expect(q[0]!.textContent).toContain('활동 3시간 전');
    expect(q[1]!.textContent).toContain('일부러 멈춰 둠, 2시간 전부터');
    expect(screen.getByText('문제 있는 현장 없음')).toBeTruthy();
  });

  it('skips a dash or a long value when picking the quiet figure, and has none for a paused field', () => {
    expect(quietFact(trading)).toEqual({ label: 'ver2 승률', value: '63%', unit: '' });
    expect(quietFact(ops)).toBeNull();
    expect(quietFact(mode({ metrics: { '공개 배포': 'neon-apex v3.0.0' } }))).toBeNull();
  });

  it('the strip has six steps in loop order, each with what its number counts', () => {
    show([trading]);
    const cells = within(screen.getByTestId('om-strip')).getAllByRole('listitem');
    expect(cells.map((c) => c.querySelector('.om-cell-v')!.textContent)).toEqual(['계획', '맡김', '배분', '실행', '검증', '학습']);
    for (const c of cells) expect(c.querySelector('.om-cell-m')!.textContent!.length).toBeGreaterThan(2);
    expect(cells[0]!.textContent).toContain('연결 안 됨');
  });

  it('while the org record is still being read it says 읽는 중, not 연결 안 됨', () => {
    show([trading], null, true);
    expect(screen.getByTestId('ov-map').textContent).toContain('조직 기록 읽는 중');
    expect(within(screen.getByTestId('om-strip')).queryByText(/연결 안 됨/)).toBeNull();
  });

  it('an unread feed is a dash, never a zero', () => {
    const map = opsMapOf({ ...base, runs: null, recs: null, modes: [] });
    const cells = stripOf(map);
    expect(cells.find((c) => c.id === 'work')!.figure).toBeNull();
    expect(cells.find((c) => c.id === 'grade')!.figure).toBeNull();
    expect(cells.find((c) => c.id === 'hand')!.figure).toBeNull();
  });

  it('검증 from the org: passes over passes and send-backs, the held ones said apart', () => {
    const at = iso(T - 20 * MIN);
    const org: OrgSnapshot = {
      linked: true, updatedAt: at, plan: null, queue: { ready: 0, running: 0, done: 3, waitingQuota: 0 }, budgets: { maxConcurrent: 3, maxJobsPerDay: 8, startedToday: 4 }, jobs: [], lessons: [],
      grades: [
        { at, job: 'a', verdict: 'pass', score: 90, lessons: [] }, { at, job: 'b', verdict: 'fail', score: 20, lessons: [] },
        { at, job: 'c', verdict: 'pass', score: 80, lessons: [] }, { at, job: 'd', verdict: 'blocked_ok', score: null, lessons: [] },
      ],
    };
    const g = stripOf(opsMapOf({ ...base, modes: [], org })).find((c) => c.id === 'grade')!;
    expect([g.figure, g.unit, g.means]).toEqual([2, '/3 통과', '오늘 채점 통과 67%']);
    expect(g.detail).toBe('다시 하기 1건, 한도·오너 대기 1건 제외');
    expect(g.tone).toBe('bad');
    const r = stripOf(opsMapOf({ ...base, modes: [], org })).find((c) => c.id === 'route')!;
    expect([r.figure, r.unit, r.means]).toEqual([4, '/8', '오늘 시작 / 하루 한도']);
  });
});
