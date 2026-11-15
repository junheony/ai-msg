import { describe, expect, it } from 'vitest';
import type { HubMode } from '../../shared/hub-types';
import type { ControlsState, RunItem } from './controls/types';
import type { OrgSnapshot } from '../../shared/org-types';
import { goalTitle, groupLog, opsMapOf, retitleRuns, stripOf } from './opsmap';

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
    expect(retitleRuns(runs, o)![0]!.title).toBe('최근 3일 보고서의 결과를 읽어');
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

describe('the work on the loop: running means a live worker', () => {
  const pid = (n: number) => ({ pid: n, alive: true, source: 'pidfile' as const, file: 'pid.txt', stoppable: true, why: null });
  const org = (o: Partial<OrgSnapshot>): OrgSnapshot => ({ linked: true, updatedAt: iso(T), plan: null, queue: { ready: 1, running: 0, done: 0, waitingQuota: 0 }, budgets: null, jobs: [], grades: [], lessons: [], ...o });

  it('puts a hung worker and a finished job with its servers up under 멈춤, last, with the reason', () => {
    const runs = [
      run({ id: 'jobs:hung', name: 'hung', title: '개요 다듬기', alive: true, live: false, stalled: 'quiet', movedAt: iso(T - (14 * 60 + 39) * MIN), statusKind: 'none', status: null, endedAt: null, pids: [pid(1)], startedAt: iso(T - 15 * 60 * MIN) }),
      run({ id: 'jobs:scrap-synapse-p2', name: 'scrap-synapse-p2', title: 'scrap-synapse-p2 — Scrap Synapse: backend + rankings', alive: true, live: false, stalled: 'reported', pids: [pid(2), pid(3)], startedAt: iso(T - 6 * 24 * 60 * MIN) }),
      run({ id: 'jobs:now', name: 'now', title: '지금 하는 일', alive: true, live: true, working: true, statusKind: 'none', status: null, endedAt: null, pids: [pid(4)] }),
    ];
    const m = opsMapOf({ ...base, runs });
    expect(m.workers.map((w) => w.text)).toEqual(['지금 하는 일']);
    expect(m.stations.work.figure).toBe(1);
    expect(m.stations.work.note).toBe('프로세스만 남고 멈춘 작업 2건');
    expect(m.moving.map((x) => [x.title, x.stalled])).toEqual([
      ['지금 하는 일', null],
      ['개요 다듬기', '로그가 14시간 39분째 그대로'],
      ['Scrap Synapse', '보고서는 완료, 띄워 둔 프로세스 2개만 남음'],
    ]);
    expect(m.moving.filter((x) => x.stalled).every((x) => x.verdict === '멈춤' && x.tone === 'warn')).toBe(true);
  });

  it('an older server without `live` still reads its `alive` as running', () => {
    const m = opsMapOf({ ...base, runs: [run({ alive: true, statusKind: 'none', status: null, endedAt: null, title: '지금 하는 일' })] });
    expect(m.moving).toMatchObject([{ title: '지금 하는 일', at: 'work', stalled: null }]);
  });

  it('a brief headed in English keeps its words, never the aside cut open at "label:"', () => {
    const m = opsMapOf({ ...base, runs: [run({ name: 'rot-signal-visual-1108', title: 'BRIEF — ROT SIGNAL visual overhaul (milestone 1: LOCAL QA build only)', alive: true, live: false, stalled: 'reported', pids: [pid(5)] })] });
    expect(m.moving[0]!.title).toBe('ROT SIGNAL visual overhaul');
  });

  it('a job queued hours ago that nothing started is stuck at 배분, not on its way', () => {
    const job = (id: string, queuedAgoMin: number) => ({ id, goal: `${id} 원인을 찾는다.`, engine: 'claude', state: 'ready' as const, queuedAt: iso(T - queuedAgoMin * MIN), startedAt: null, finishedAt: null, grade: null });
    const m = opsMapOf({ ...base, org: org({ jobs: [job('방금', 10), job('오래', 3 * 60 + 5)] }) });
    expect(m.moving.map((x) => [x.title, x.at, x.stalled])).toEqual([
      ['방금 원인을 찾는다', 'route', null],
      ['오래 원인을 찾는다', 'route', '배분 후 3시간 5분째 시작 안 됨'],
    ]);
    // while the org is running something, the queue behind it is waiting its turn, not stuck
    const busy = opsMapOf({ ...base, org: org({ queue: { ready: 2, running: 1, done: 0, waitingQuota: 0 }, jobs: [job('오래', 5 * 60)] }) });
    expect(busy.moving[0]!.stalled).toBeNull();
  });

  it('an org job the queue calls running, with no live worker in its folder, has stopped', () => {
    const j = { id: '20261109-org-x', goal: '로그를 읽는다.', engine: 'claude', state: 'running' as const, queuedAt: iso(T - 5 * 60 * MIN), startedAt: iso(T - 4 * 60 * MIN), finishedAt: null, grade: null };
    const none = opsMapOf({ ...base, org: org({ jobs: [j] }) });
    expect(none.moving).toMatchObject([{ title: '로그를 읽는다', at: 'work', stalled: '실행 프로세스를 찾지 못함' }]);
    const quiet = opsMapOf({ ...base, runs: [run({ id: `jobs:${j.id}`, name: j.id, title: j.id, alive: true, live: false, stalled: 'quiet', movedAt: iso(T - 2 * 60 * MIN), statusKind: 'none', status: null, endedAt: null, pids: [pid(6)] })], org: org({ jobs: [j] }) });
    expect(quiet.moving.filter((x) => x.stalled).map((x) => x.stalled)).toEqual(['로그가 2시간째 그대로']);
  });
});

describe('the taps each card offers', () => {
  const pid = (n: number, o: { alive?: boolean; stoppable?: boolean } = {}) => ({ pid: n, alive: o.alive ?? true, source: 'pidfile' as const, file: 'pid.txt', stoppable: o.stoppable ?? true, why: null });
  const org = (o: Partial<OrgSnapshot>): OrgSnapshot => ({ linked: true, updatedAt: iso(T), plan: null, queue: { ready: 1, running: 0, done: 0, waitingQuota: 0 }, budgets: null, jobs: [], grades: [], lessons: [], ...o });
  // a goal in words (an id in a goal is agent text and would not reach the screen)
  const name = (id: string) => id.replace(/^\d+-/, '').replace(/-/g, ' ');
  const job = (id: string, state: 'ready' | 'running' | 'done' | 'waiting_quota', agoMin = 4 * 60) => ({ id, goal: `${name(id)} 일을 한다.`, engine: 'claude', state, queuedAt: iso(T - agoMin * MIN), startedAt: state === 'running' ? iso(T - agoMin * MIN) : null, finishedAt: null, grade: null });
  const actsOf = (m: ReturnType<typeof opsMapOf>, title: string) => m.moving.find((x) => x.title.startsWith(name(title)))?.acts ?? [];

  it('a queued org job (ready or waiting on quota): 지금 시작 and 버리기, stalled or not; a non-org id: none', () => {
    const m = opsMapOf({ ...base, org: org({ jobs: [job('20261106-org-old', 'ready'), job('20261106-org-new', 'ready', 10), job('20261106-org-quota', 'waiting_quota'), job('20261106-hand', 'ready')] }) });
    expect(actsOf(m, '20261106-org-old')).toEqual([{ kind: 'start', job: '20261106-org-old' }, { kind: 'drop', job: '20261106-org-old' }]);
    expect(m.moving.find((x) => x.title.startsWith(name('20261106-org-old')))!.stalled).toMatch(/시작 안 됨/);
    expect(actsOf(m, '20261106-org-new')).toEqual([{ kind: 'start', job: '20261106-org-new' }, { kind: 'drop', job: '20261106-org-new' }]);
    expect(actsOf(m, '20261106-org-quota')).toEqual([{ kind: 'start', job: '20261106-org-quota' }, { kind: 'drop', job: '20261106-org-quota' }]);
    expect(actsOf(m, '20261106-hand')).toEqual([]);
  });

  it('every worker seat taken: no 지금 시작 (act.sh would refuse), 버리기 stays', () => {
    const at = (running: number) => opsMapOf({ ...base, org: org({ queue: { ready: 1, running, done: 0, waitingQuota: 1 }, budgets: { maxConcurrent: 3, maxJobsPerDay: 8, startedToday: 2 }, jobs: [job('20261106-org-a', 'ready', 10), job('20261106-org-q', 'waiting_quota', 10)] }) });
    expect(actsOf(at(3), '20261106-org-a')).toEqual([{ kind: 'drop', job: '20261106-org-a' }]);
    expect(actsOf(at(4), '20261106-org-q')).toEqual([{ kind: 'drop', job: '20261106-org-q' }]);
    expect(actsOf(at(2), '20261106-org-a')).toEqual([{ kind: 'start', job: '20261106-org-a' }, { kind: 'drop', job: '20261106-org-a' }]);
  });

  it('a stalled running org job, or its leftover processes while the queue says running: 정리 through the org; a live one: nothing', () => {
    const gone = opsMapOf({ ...base, org: org({ jobs: [job('20261106-org-gone', 'running')] }) });
    expect(actsOf(gone, '20261106-org-gone')).toEqual([{ kind: 'stop', job: '20261106-org-gone' }]);
    const leftRun = run({ id: 'jobs:20261106-org-left', name: '20261106-org-left', title: '보고서 정리', alive: true, live: false, stalled: 'reported', pids: [pid(7)] });
    const left = opsMapOf({ ...base, runs: [leftRun], org: org({ jobs: [job('20261106-org-left', 'running')] }) });
    expect(actsOf(left, '보고서 정리')).toEqual([{ kind: 'stop', job: '20261106-org-left' }]);
    const live = opsMapOf({ ...base, runs: [run({ id: 'jobs:20261106-org-live', name: '20261106-org-live', title: '하는 중', alive: true, live: true, working: true, statusKind: 'none', status: null, endedAt: null, pids: [pid(8)] })] });
    expect(actsOf(live, '하는 중')).toEqual([]);
  });

  it('leftover processes of an org job already graded (or not in the queue): the PID 정리, not act.sh stop it would refuse', () => {
    const leftRun = run({ id: 'jobs:20261106-org-left', name: '20261106-org-left', title: '보고서 정리', alive: true, live: false, stalled: 'reported', statusKind: 'done', pids: [pid(7)] });
    const graded = opsMapOf({ ...base, runs: [leftRun], org: org({ jobs: [{ ...job('20261106-org-left', 'done'), queuedAt: iso(T - 60 * MIN), finishedAt: iso(T - 30 * MIN), grade: 'pass' }] }) });
    expect(actsOf(graded, '보고서 정리')).toEqual([{ kind: 'clean', run: 'jobs:20261106-org-left', pids: [7] }]);
    const unknown = opsMapOf({ ...base, runs: [leftRun], org: org({ jobs: [] }) });
    expect(actsOf(unknown, '보고서 정리')).toEqual([{ kind: 'clean', run: 'jobs:20261106-org-left', pids: [7] }]);
    // org feed not read yet: running (act.sh stop) and graded (PID stop) look the same — no tap
    const unread = opsMapOf({ ...base, runs: [leftRun] });
    expect(actsOf(unread, '보고서 정리')).toEqual([]);
  });

  it('a locked (trading) run never gets a tap, through the org or by PID', () => {
    const locked = { locked: '트레이딩', pids: [pid(9)] };
    const leftover = opsMapOf({ ...base, runs: [run({ id: 'jobs:20261106-org-bot', name: '20261106-org-bot', title: '봇', alive: true, live: false, stalled: 'quiet', ...locked })], org: org({ jobs: [job('20261106-org-bot', 'running')] }) });
    expect(actsOf(leftover, '봇')).toEqual([]);
    // the run's processes are gone, so the queue's card stands for it: still nothing
    const quiet = opsMapOf({ ...base, runs: [run({ id: 'jobs:20261106-org-bot', name: '20261106-org-bot', title: '봇', alive: false, live: false, ...locked })], org: org({ jobs: [job('20261106-org-bot', 'running')] }) });
    const card = quiet.moving.find((x) => x.key === 'j:20261106-org-bot')!;
    expect(card.verdict).toBe('멈춤');
    expect(card.acts).toEqual([]);
    const queued = opsMapOf({ ...base, runs: [run({ id: 'jobs:20261106-org-q', name: '20261106-org-q', title: '대기 봇', ...locked })], org: org({ jobs: [job('20261106-org-q', 'ready')] }) });
    expect(actsOf(queued, '20261106-org-q')).toEqual([]);
  });

  it('before the run list is read, a running org job is not called stalled and no card gets a tap', () => {
    const m = opsMapOf({ ...base, runs: null, org: org({ jobs: [job('20261106-org-run', 'running'), job('20261106-org-wait', 'ready')] }) });
    const r = m.moving.find((x) => x.key === 'j:20261106-org-run')!;
    expect(r.stalled).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.acts ?? []).toEqual([]);
    expect(actsOf(m, '20261106-org-wait')).toEqual([]);
    expect(m.moving.every((x) => (x.acts ?? []).length === 0)).toBe(true);
  });

  it('MSG\'s own run with processes left: 정리 by its stoppable live PIDs; a locked run or nothing stoppable: none', () => {
    const own = opsMapOf({ ...base, runs: [run({ id: 'jobs:scrap', name: 'scrap', title: '스크랩', alive: true, live: false, stalled: 'reported', pids: [pid(2), pid(3, { alive: false }), pid(4, { stoppable: false }), pid(5)] })] });
    expect(actsOf(own, '스크랩')).toEqual([{ kind: 'clean', run: 'jobs:scrap', pids: [2, 5] }]);
    const locked = opsMapOf({ ...base, runs: [run({ id: 'jobs:t', name: 't', title: '매매', alive: true, live: false, stalled: 'quiet', locked: '트레이딩', pids: [pid(2)] })] });
    expect(actsOf(locked, '매매')).toEqual([]);
    const none = opsMapOf({ ...base, runs: [run({ id: 'jobs:n', name: 'n', title: '못 멈춤', alive: true, live: false, stalled: 'quiet', pids: [pid(2, { stoppable: false })] })] });
    expect(actsOf(none, '못 멈춤')).toEqual([]);
  });

  it('the PM station offers 오늘 한도 +4 only once today\'s cap is used up', () => {
    const at = (startedToday: number) => opsMapOf({ ...base, org: org({ budgets: { maxConcurrent: 3, maxJobsPerDay: 8, startedToday } }) }).stations.route.act;
    expect(at(8)).toEqual({ kind: 'cap-add', n: 4 });
    expect(at(9)).toEqual({ kind: 'cap-add', n: 4 });
    expect(at(7)).toBeNull();
    expect(opsMapOf({ ...base, org: org({ budgets: null }) }).stations.route.act).toBeNull();
    expect(opsMapOf(base).stations.route.act).toBeUndefined();
  });
});

describe('the 검증 cell carries the autopilot\'s 24-hour merge count', () => {
  const org = (o: Partial<OrgSnapshot>): OrgSnapshot => ({ linked: true, updatedAt: iso(T), plan: null, queue: { ready: 0, running: 0, done: 1, waitingQuota: 0 }, budgets: null, jobs: [], grades: [], lessons: [], ...o });
  const gradeCell = (a: OrgSnapshot['autopilot']) => stripOf(opsMapOf({ ...base, org: org({ autopilot: a }) })).find((c) => c.id === 'grade')!;
  it('says 0 merges with blocked branches as a warning, and the same numbers the snapshot has', () => {
    const c = gradeCell({ at: iso(T), merged: 0, blocked: 2, fixJobs: 1 });
    expect(c.detail).toMatch(/자동 머지 24시간 0건 · 막힌 브랜치 2개/);
    expect(c.tone).toBe('warn');
  });
  it('a merge clears the warning; no autopilot data adds nothing', () => {
    expect(gradeCell({ at: iso(T), merged: 3, blocked: 0, fixJobs: 0 })).toMatchObject({ tone: null });
    expect(gradeCell({ at: iso(T), merged: 3, blocked: 0, fixJobs: 0 }).detail).toMatch(/자동 머지 24시간 3건$/);
    expect(gradeCell(null).detail ?? '').not.toMatch(/자동 머지/);
  });
});
