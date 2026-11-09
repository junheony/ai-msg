import { describe, expect, it } from 'vitest';
import type { HubMode } from '../../shared/hub-types';
import type { ControlsState, RunItem } from './controls/types';
import type { OrgSnapshot } from '../../shared/org-types';
import { goalTitle, groupLog, opsMapOf, retitleRuns } from './opsmap';

const T = Date.parse('2026-11-06T09:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const since = T - 24 * 60 * MIN;

const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: iso(T - 90 * MIN), endedAt: iso(T - 60 * MIN), elapsedMs: 30 * MIN, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: iso(T - 60 * MIN), ...o });
const mode = (o: Partial<HubMode>): HubMode => ({ id: 'ops', name: 'OPS', state: 'warn', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], ...o });
const ctl = (o: Partial<ControlsState>): ControlsState => ({ csrf: 'c', home: '/h', lockedLabel: 'L', lockedModes: [], bots: [], suggested: 'claude', modes: {}, engines: [], approvals: { pending: [], decided: [] }, ...o });
const base = { modes: [] as HubMode[], game: null, ctl: null, runs: [] as RunItem[], recs: [], since, now: T };

describe('opsMapOf', () => {
  it('says 연결 안 됨 for the roles no agent holds, and never for 실행', () => {
    const m = opsMapOf(base);
    expect(m.stations.plan.unlinked).toMatch(/연결 안 됨/);
    expect(m.stations.route.unlinked).toMatch(/연결 안 됨/);
    expect(m.stations.grade.unlinked).toMatch(/연결 안 됨/);
    expect(m.stations.work.unlinked).toBeNull();
  });

  it('lights nothing and grades nothing when there is no activity', () => {
    const m = opsMapOf(base);
    expect(m.flows.every((f) => f.n === 0)).toBe(true);
    expect(m.grade).toEqual({ source: 'report', done: 0, partial: 0, blocked: 0, total: 0, checks: 0, held: 0 });
    expect(m.workers).toEqual([]);
    expect(m.log).toEqual([]);
  });

  it('shows unread feeds as unread, not as zero', () => {
    const m = opsMapOf({ ...base, runs: null, recs: null });
    expect(m.grade).toBeNull();
    expect(m.stations.work.figure).toBeNull();
    expect(m.stations.plan.figure).toBeNull();
  });

  it('leaves quota stops out of the grade but keeps them in the log', () => {
    const runs = [
      run({ id: 'a' }),
      run({ id: 'b', statusKind: 'partial', status: 'PARTIAL' }),
      run({ id: 'c', statusKind: 'blocked', status: 'BLOCKED: usage limit', limitHit: true }),
      run({ id: 'd', statusKind: 'blocked', status: 'BLOCKED: 빌드 실패' }),
    ];
    const m = opsMapOf({ ...base, runs });
    expect(m.grade).toMatchObject({ done: 1, partial: 1, blocked: 1, total: 3 });
    expect(m.log.find((e) => e.key === 'e:c')?.text).toMatch(/한도로 멈춤/);
    expect(m.flows.find((f) => f.to === 'grade')?.n).toBe(4);
  });

  it('counts runs outside the window out, and names live workers by model family', () => {
    const runs = [
      run({ id: 'old', startedAt: iso(since - 120 * MIN), endedAt: iso(since - 60 * MIN), updatedAt: iso(since - 60 * MIN) }),
      run({ id: 'live', alive: true, engine: 'codex', endedAt: null, statusKind: 'none', status: null, startedAt: iso(T - 5 * MIN) }),
    ];
    const m = opsMapOf({ ...base, ctl: ctl({}), runs });
    expect(m.grade?.total).toBe(0);
    expect(m.workers.map((w) => w.engine)).toEqual(['GPT']);
    expect(m.stations.work.line).toBe('GPT 1 실행 중');
    expect(m.flows.find((f) => f.to === 'work')?.n).toBe(1);
  });

  it('orders the log newest first and drops events from the future', () => {
    const runs = [run({ id: 'a', startedAt: iso(T - 30 * MIN), endedAt: iso(T - 10 * MIN), updatedAt: iso(T - 10 * MIN) }), run({ id: 'z', startedAt: iso(T + 60 * MIN), endedAt: null, alive: true, statusKind: 'none' })];
    const m = opsMapOf({ ...base, runs });
    expect(m.log.map((e) => e.key)).toEqual(['e:a', 's:a']);
  });

  it('counts only live 주의 signals, not paused modes', () => {
    const alert = { level: 'warn' as const, text: 'x' };
    const m = opsMapOf({ ...base, modes: [mode({ id: 'ops', alerts: [alert] }), mode({ id: 'quant', alerts: [alert], paused: { since: null, signal: 'x' } })] });
    expect(m.signals).toBe(1);
  });

  const org = (o: Partial<OrgSnapshot>): OrgSnapshot => ({ linked: true, updatedAt: iso(T), plan: null, queue: { ready: 0, running: 0, done: 1, waitingQuota: 0 }, budgets: { maxConcurrent: 3, maxJobsPerDay: 8, startedToday: 1 }, jobs: [], grades: [], lessons: [], ...o });

  it('fills 참모장, PM and 채점자 from the org and grades by each job\'s latest verdict, without the held ones', () => {
    const m = opsMapOf({ ...base, org: org({
      plan: { at: iso(T - 30 * MIN), date: '2026-11-06', engine: 'script', summary: '오늘 자율 작업 1건. 나머지는 후순위.', items: [{ goal: 'g', engine: 'claude', autonomous: true }], ownerCards: [{ title: '디스크 정리', why: '' }] },
      grades: [
        { at: iso(T - 5 * MIN), job: 'a', verdict: 'pass', score: 90, lessons: [] },
        { at: iso(T - 9 * MIN), job: 'a', verdict: 'fail', score: 20, lessons: ['x', 'y'] },
        { at: iso(T - 8 * MIN), job: 'b', verdict: 'blocked_ok', score: null, lessons: [] },
        { at: iso(T - 7 * MIN), job: 'c', verdict: 'fail', score: 10, lessons: [] },
      ],
    }) });
    expect(m.stations.plan.unlinked).toBeNull();
    expect(m.stations.plan.line).toBe('오늘 자율 작업 1건.');
    expect(m.stations.plan.note).toMatch(/규칙으로/);
    expect(m.stations.route.unlinked).toBeNull();
    expect(m.stations.grade.unlinked).toBeNull();
    expect(m.grade).toMatchObject({ source: 'org', done: 1, blocked: 1, total: 2, held: 1 });
    expect(m.stations.learn.figure).toBe(2);
    expect(m.ownerCards).toHaveLength(1);
    expect(m.log.filter((e) => e.stage === 'grade').map((e) => e.text)).toContain('작업 다시 하기 20점, 교훈 2건');
  });

  it('keeps 연결 안 됨 when the org is not linked', () => {
    const m = opsMapOf({ ...base, org: { ...org({}), linked: false } });
    expect(m.stations.plan.unlinked).toMatch(/연결 안 됨/);
    expect(m.orgLinked).toBe(false);
  });

  it('titles an org job\'s run by its goal, not its slug', () => {
    const runs = [run({ name: '20261106-org-status-scan', title: '20261106-org-status-scan' })];
    const o = org({ jobs: [{ id: '20261106-org-status-scan', goal: '최근 3일 보고서의 끝줄을 읽어, 목록을 정리한다.', engine: 'claude', state: 'done', queuedAt: null, startedAt: null, finishedAt: null, grade: 'pass' }] });
    expect(retitleRuns(runs, o)![0]!.title).toBe('최근 3일 보고서의 끝줄을 읽어');
    expect(retitleRuns(runs, null)).toBe(runs);
  });
});

describe('groupLog (BRIEF24)', () => {
  it('folds one job re-run, and one bot alert that only changed numbers, into one row each', () => {
    const runs = [
      run({ id: 'a1', title: '개요 다듬기', startedAt: iso(T - 50 * MIN), endedAt: iso(T - 40 * MIN), updatedAt: iso(T - 40 * MIN) }),
      run({ id: 'a2', title: '개요 다듬기', startedAt: iso(T - 30 * MIN), endedAt: iso(T - 20 * MIN), updatedAt: iso(T - 20 * MIN), statusKind: 'blocked', status: 'BLOCKED: 빌드 실패' }),
      run({ id: 'b', title: '다른 일', startedAt: iso(T - 10 * MIN), endedAt: iso(T - 5 * MIN), updatedAt: iso(T - 5 * MIN) }),
    ];
    const game = {
      open: [{ mode: 'nexus', modeName: 'NEXUS', text: '자동 작업 12개 중 1개 실패', level: 'warn', since: iso(T - 3 * MIN) }],
      resolved: [{ mode: 'nexus', modeName: 'NEXUS', text: '자동 작업 18개 중 7개 실패', level: 'warn', since: iso(T - 90 * MIN), resolvedAt: iso(T - 15 * MIN), tookMs: 1 }],
    } as never;
    const g = groupLog(opsMapOf({ ...base, runs, game }).log);
    expect(g.map((x) => x.subject)).toEqual(['자동 작업 12개 중 1개 실패', '다른 일', '개요 다듬기']);
    const job = g.find((x) => x.subject === '개요 다듬기')!;
    expect(job.count).toBe(4);
    expect(job.steps.map((s) => s.verb)).toEqual(['시작', '통과', '시작', '막힘']);
    expect(job.tone).toBe('bad');
    expect(job.loud).toBe(true);
    expect(g[0]!.steps.map((s) => s.verb)).toEqual(['풀림', '주의 시작']);
  });

  it('moves only while a worker runs, and lists the work on the loop', () => {
    const idle = opsMapOf({ ...base, runs: [run({})] });
    expect(idle.flows.some((f) => f.live)).toBe(false);
    expect(idle.stations.work.active).toBe(false);
    expect(idle.moving).toEqual([]);
    const busy = opsMapOf({ ...base, runs: [run({ id: 'live', alive: true, endedAt: null, statusKind: 'none', status: null, title: '지금 하는 일' })] });
    expect(busy.flows.filter((f) => f.live).map((f) => `${f.from}-${f.to}`)).toEqual(['route-work']);
    expect(busy.stations.work.active).toBe(true);
    expect(busy.moving).toMatchObject([{ title: '지금 하는 일', at: 'work' }]);
  });
});

describe('goalTitle', () => {
  it('titles a job by its words, not by the path or aside it opens with', () => {
    expect(goalTitle('`/`(90%, 남은 175G)와 `/mnt/data`(94%, 남은 120G)에서 공간을 가장 많이 쓰는 디렉터리 상위 15개 표를 만든다. `df -h` 만 쓴다.')).toBe('공간을 가장 많이 쓰는 디렉터리 상위 15개 표를 만든다');
    expect(goalTitle('폴더 테스트에서 실패하는 테스트 1개의 이름과 원인을 확정한다. 고치지 않는다.')).toBe('폴더 테스트에서 실패하는 테스트 1개의 이름과 원인을 확정한다');
  });
});
