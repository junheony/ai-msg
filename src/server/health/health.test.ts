import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { autoApproveOf } from '../../shared/auto-approve';
import { healthViewOf } from '../../shared/health-view';
import { decideBucketOf } from '../../shared/decide-rule';
import { cardOf, decideAction, EMPTY_STATE, FD_BAD, judge, parseState, RESTART_COOLDOWN_MS, restartArgsOf, type ActState, type Facts } from './judge';
import { buildFact, drainingSince, localStalledJobs, ownerOfJob, redactLine, tLimitSecOf, timedOutJobs, unserved, STALL_GRACE_MS, STALL_OVER_MS } from './probe';
import { ackJobsOf, resolveStalledMarks, sayOf, stalledCardOf, tallyOf, tick, writeStalledMarks, type WatchDeps } from './watch';

const T0 = Date.parse('2026-11-16T05:00:00Z');
const MIN = 60_000;

/** A healthy box: everything answers, few files open, nothing queued. */
function healthy(now = T0, over: Partial<Facts['aimsg']> = {}): Omit<Facts, 'prevNRestarts'> {
  return {
    now,
    aimsg: {
      pid: 4242, activeSince: now - 60 * MIN, nRestarts: 87, fd: 300, rssKb: 900_000,
      healthz: { status: 200, ms: 40 }, root: { status: 200, ms: 50 },
      state: { status: 200, ms: 900, count: 12 }, runs: { status: 200, ms: 800, count: 80 },
      journal: { http500: 0, errCodes: 0, sample: [] },
      ...over,
    },
    deploy: { pending: [] },
    jobs: { timedOutNoReport: [], stalled: [] },
    disk: { free: 500e9, total: 1800e9 },
    host: { load1: 3, cores: 16 },
    timers: [{ unit: 'msg-autopilot', result: 'success' }],
  };
}
const full = (f: Omit<Facts, 'prevNRestarts'>, prevNRestarts: number | null = 87): Facts => ({ ...f, prevNRestarts });
/** The 11-16 12:09 incident: 11,600 files open, / and /healthz 500, data unreadable. */
const leaking = (now: number) => healthy(now, { fd: 11_600, healthz: { status: 500, ms: 30 }, root: { status: 500, ms: 30 }, state: { status: 500, ms: 20, count: null }, runs: { status: 500, ms: 20, count: null }, journal: { http500: 140, errCodes: 140, sample: ['deck http: 500 GET / Error [ERR_STREAM_UNABLE_TO_PIPE]'] } });

describe('judge', () => {
  it('a healthy box is 정상 with no danger', () => {
    const j = judge(full(healthy()));
    expect(j.level).toBe('ok');
    expect(j.danger).toEqual([]);
    expect(sayOf(j)).toBe('모두 정상이에요');
  });
  it('the fd leak incident is 위험 with every reason', () => {
    const j = judge(full(leaking(T0)));
    expect(j.level).toBe('bad');
    expect(j.danger).toEqual(expect.arrayContaining(['서버 응답 500', '열린 파일 11600개', '승인 요청 데이터 500', '작업 기록 데이터 500']));
  });
  it('fd thresholds: 2000 주의, 5000 위험', () => {
    expect(judge(full(healthy(T0, { fd: 1999 }))).checks.find((c) => c.id === 'fd')!.level).toBe('ok');
    expect(judge(full(healthy(T0, { fd: 2000 }))).checks.find((c) => c.id === 'fd')!.level).toBe('warn');
    const j = judge(full(healthy(T0, { fd: FD_BAD })));
    expect(j.checks.find((c) => c.id === 'fd')!.level).toBe('bad');
    expect(j.danger).toEqual([`열린 파일 ${FD_BAD}개`]);
  });
  it('a 200 with an empty 작업 기록 is 위험 (the screen shows 0); zero approval cards is a real value', () => {
    expect(judge(full(healthy(T0, { runs: { status: 200, ms: 10, count: 0 } }))).danger).toEqual(['작업 기록 데이터 빈 값']);
    expect(judge(full(healthy(T0, { state: { status: 200, ms: 10, count: 0 } }))).danger).toEqual([]);
    expect(judge(full(healthy(T0, { state: { status: 200, ms: 10, count: null } }))).danger).toEqual(['승인 요청 데이터 빈 값']);
  });
  it('a slow data read (timeout) is 주의 only, never 위험', () => {
    const j = judge(full(healthy(T0, { state: { status: null, ms: 25_000, count: null, err: '25초 안에 답 없음' } })));
    expect(j.level).toBe('warn');
    expect(j.danger).toEqual([]);
  });
  it('오탐: /healthz timing out while the whole machine is overloaded is 주의 only — a restart would not help', () => {
    const late = { status: null, ms: 10_000, err: '10초 안에 답 없음' };
    const f = healthy(T0, { healthz: late, root: late });
    f.host = { load1: 150, cores: 16 };
    const j = judge(full(f));
    expect(j.level).toBe('warn');
    expect(j.danger).toEqual([]);
    expect(j.checks.find((c) => c.id === 'host')!.level).toBe('warn');
    expect(sayOf(j)).not.toMatch(/응답 응답/);
  });
  it('the same timeout on a calm machine, or a real 500 / refused connection on a busy one, stays 위험', () => {
    const late = { status: null, ms: 10_000, err: '10초 안에 답 없음' };
    expect(judge(full(healthy(T0, { healthz: late, root: late }))).danger).toHaveLength(2);
    const busy500 = healthy(T0, { healthz: { status: 500, ms: 20 }, root: { status: 500, ms: 20 } });
    busy500.host = { load1: 150, cores: 16 };
    expect(judge(full(busy500)).danger).toHaveLength(2);
    const refused = healthy(T0, { healthz: { status: null, ms: 1, err: 'ECONNREFUSED' } });
    refused.host = { load1: 150, cores: 16 };
    expect(judge(full(refused)).danger).toHaveLength(1);
  });
  it('a just-started server answering 503 is 주의 and undecided (no action)', () => {
    const j = judge(full(healthy(T0, { activeSince: T0 - MIN, healthz: { status: 503, ms: 5 }, root: { status: 503, ms: 5 }, state: { status: 503, ms: 5, count: null }, runs: { status: 503, ms: 5, count: null } })));
    expect(j.level).toBe('warn');
    expect(j.danger).toBeNull();
  });
  it('NRestarts going up, a stale deploy request, timed-out jobs, failed timers and a full disk are 주의/위험 but never ai-msg danger', () => {
    const f = healthy();
    f.deploy = { pending: [{ id: 'q1', by: 'x', ref: 'abc1234', at: T0 - 36 * MIN }] };
    f.jobs = { timedOutNoReport: ['job-a'], stalled: ['jobs:b'] };
    f.timers = [{ unit: 'msg-loop', result: 'exit-code' }];
    f.disk = { free: 40e9, total: 1800e9 };
    const j = judge(full(f, 85));
    const lv = Object.fromEntries(j.checks.map((c) => [c.id, c.level]));
    expect(lv).toMatchObject({ restarts: 'warn', deploy: 'warn', jobs: 'warn', timers: 'warn', disk: 'bad' });
    expect(j.danger).toEqual([]);
  });
  it('lists a local stalled job (process gone, no REPORT) as 주의, not ai-msg danger', () => {
    const f = healthy();
    f.jobs = { timedOutNoReport: [], stalled: [], localStalled: [{ name: 'ioc-dead', owner: 'ioc', cause: '프로세스 없고 REPORT 없음', kind: 'died-without-report' }] };
    const j = judge(full(f));
    const jobs = j.checks.find((c) => c.id === 'jobs');
    expect(jobs).toMatchObject({ level: 'warn', say: '프로세스 없이 보고 없음 1건' });
    expect(jobs!.raw).toMatch(/died·no REPORT ioc-dead · ioc/);
    expect(j.danger).toEqual([]);
  });
  it('a waiting deploy says how many and when it is applied (not "late")', () => {
    const c = judge(full({ ...healthy(), deploy: { pending: [{ id: 'q1', by: 'x', ref: 'abc1234', at: T0 - 20 * MIN }], applyAt: Date.UTC(2026, 10, 16, 5, 33) } })).checks.find((x) => x.id === 'deploy');
    expect(c).toMatchObject({ level: 'ok', say: '배포 대기 1건 · 14:33 적용' });
  });
  it('배포 반영: a server build older than the main tip commit is 주의 (merged, not served yet), never danger', () => {
    const behind = judge(full({ ...healthy(), build: { distAt: T0 - 6 * MIN, mainAt: T0, main: '1d76f716' } }));
    expect(behind.checks.find((c) => c.id === 'build')).toMatchObject({ level: 'warn', say: 'main 1d76f716 이 서버 빌드보다 6분 새로워요 — 머지는 됐는데 반영 안 됐어요' });
    expect(behind.danger).toEqual([]);
    expect(judge(full({ ...healthy(), build: { distAt: T0, mainAt: T0 - MIN, main: '1d76f716' } })).checks.find((c) => c.id === 'build')).toMatchObject({ level: 'ok', say: '서버 빌드가 main 보다 새로워요' });
    expect(judge(full({ ...healthy(), build: null })).checks.find((c) => c.id === 'build')).toBeUndefined();
  });
  it('buildFact reads dist/server/bin.js mtime and main\'s committer time; no bundle → no check', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'health-build-'));
    const repo = path.join(home, 'ai-msg');
    await fs.mkdir(path.join(repo, 'dist', 'server'), { recursive: true });
    const g = (args: string[]) => promisify(execFile)('git', ['-C', repo, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_COMMITTER_DATE: '2026-12-08T00:00:00Z' } });
    await g(['init', '-q', '-b', 'main']);
    await g(['commit', '-q', '--allow-empty', '-m', 'tip']);
    expect(await buildFact(home)).toBeNull();
    await fs.writeFile(path.join(repo, 'dist', 'server', 'bin.js'), '');
    await fs.utimes(path.join(repo, 'dist', 'server', 'bin.js'), new Date('2026-12-07T23:50:00Z'), new Date('2026-12-07T23:50:00Z'));
    const f = await buildFact(home);
    expect(f).toMatchObject({ distAt: Date.parse('2026-12-07T23:50:00Z'), mainAt: Date.parse('2026-12-08T00:00:00Z') });
    expect(judge(full({ ...healthy(), build: f })).checks.find((c) => c.id === 'build')!.level).toBe('warn');
  });
  it('raw facts stay out of the plain line', () => {
    const j = judge(full(leaking(T0)));
    expect(sayOf(j)).not.toMatch(/ERR_|500 GET|fd \d/);
    expect(j.checks.find((c) => c.id === 'journal')!.raw).toMatch(/ERR_STREAM_UNABLE_TO_PIPE/);
  });
});

describe('decideAction', () => {
  const step = (s: ActState, now: number, danger: string[] | null, o: { pid?: number; queued?: number | null; ref?: string | null } = {}) =>
    decideAction(s, { now, danger, pid: o.pid ?? 4242, queued: o.queued === undefined ? 0 : o.queued, servingRef: o.ref === undefined ? 'abc12345' : o.ref });

  it('오탐: a day of 정상 ticks does nothing', () => {
    let s = { ...EMPTY_STATE };
    let acts = 0;
    for (let m = 0; m < 24 * 60; m++) { const r = step(s, T0 + m * MIN, judge(full(healthy(T0 + m * MIN))).danger); s = r.next; if (r.action.act !== 'none') acts++; }
    expect(acts).toBe(0);
  });
  it('주의 (slow, timers, jobs) and undecided ticks do nothing', () => {
    let s = { ...EMPTY_STATE };
    for (let m = 0; m < 60; m++) { const r = step(s, T0 + m * MIN, m % 2 ? [] : null); s = r.next; expect(r.action.act).toBe('none'); }
  });
  it('위험 asks for one restart only after 3 minutes and 3 ticks', () => {
    let s = { ...EMPTY_STATE };
    const seen: string[] = [];
    for (let m = 0; m <= 3; m++) { const r = step(s, T0 + m * MIN, ['열린 파일 9000개']); s = r.next; seen.push(r.action.act); }
    expect(seen).toEqual(['none', 'none', 'none', 'request']);
    expect(s.restartTried).toBe(true);
  });
  it('a blip (위험 then 정상) resets the streak', () => {
    let s = { ...EMPTY_STATE };
    for (const [m, d] of [[0, ['x']], [1, ['x']], [2, []], [3, ['x']], [4, ['x']]] as [number, string[]][]) { const r = step(s, T0 + m * MIN, d); s = r.next; expect(r.action.act).toBe('none'); }
  });
  it('쿨다운: still 위험 on the same pid → no second request, a card after 30 minutes', () => {
    let s = { ...EMPTY_STATE };
    const acts: [number, string][] = [];
    for (let m = 0; m <= 45; m++) { const r = step(s, T0 + m * MIN, ['x']); s = r.next; if (r.action.act !== 'none') { acts.push([m, r.action.act]); if (r.action.act === 'card') s = { ...s, cardId: 'c1' }; } }
    expect(acts).toEqual([[3, 'request'], [33, 'card']]);
  });
  it('restarted (new pid) and 위험 again → one card, never a second restart', () => {
    let s = { ...EMPTY_STATE };
    for (let m = 0; m <= 3; m++) s = step(s, T0 + m * MIN, ['x']).next;
    expect(s.lastRequestPid).toBe(4242);
    const acts: string[] = [];
    // the new process comes up and leaks again
    for (let m = 6; m <= 40; m++) { const r = step(s, T0 + m * MIN, m < 8 ? [] : ['x'], { pid: 5555 }); s = r.next; if (r.action.act !== 'none') { acts.push(r.action.act); if (r.action.act === 'card') s = { ...s, cardId: 'c1' }; } }
    expect(acts).toEqual(['card']);
  });
  it('30 minutes healthy ends the incident: the next 위험 may restart once again', () => {
    let s = { ...EMPTY_STATE };
    for (let m = 0; m <= 3; m++) s = step(s, T0 + m * MIN, ['x']).next;
    for (let m = 4; m <= 40; m++) s = step(s, T0 + m * MIN, [], { pid: 5555 }).next;
    expect(s.restartTried).toBe(false);
    const acts: string[] = [];
    for (let m = 41; m <= 45; m++) { const r = step(s, T0 + m * MIN, ['x'], { pid: 5555 }); s = r.next; acts.push(r.action.act); }
    expect(acts).toContain('request');
    expect(T0 + 44 * MIN - s.lastRequestAt!).toBeLessThan(RESTART_COOLDOWN_MS);
  });
  it('재시작 뒤 판정은 pid 로: our request still queued/draining (slow autopilot) → no card for 90 minutes, then one', () => {
    let s = { ...EMPTY_STATE };
    for (let m = 0; m <= 3; m++) s = step(s, T0 + m * MIN, ['x']).next;
    const acts: [number, string][] = [];
    for (let m = 4; m <= 100; m++) { const r = step(s, T0 + m * MIN, ['x'], { queued: 1 }); s = r.next; if (r.action.act !== 'none') { acts.push([m, r.action.act]); s = { ...s, cardId: 'c1' }; } }
    expect(acts).toEqual([[93, 'card']]);
  });
  it('보호 대상: the restart args are ai-msg-bot and a commit only, everything protected is refused', () => {
    expect(restartArgsOf('ai-msg-bot', 'abc1234')).toEqual(['scripts/msg-deploy.ts', 'request', 'ai-msg-bot', 'abc1234']);
    for (const t of ['cblabx-api', 'trading-status', 'go-live-status', 'hermes-gw', 'nexus-engine', 'fsd-supervisor', 'T2', 'collectors', '8771', '8783', '8792', '8793', '8830', '3183495', '3124164', 'ai-msg', 'msg-autopilot', '']) {
      expect(() => restartArgsOf(t, 'abc1234'), t).toThrow();
    }
    expect(() => restartArgsOf('ai-msg-bot', 'main; rm -rf x')).toThrow(/커밋이 아님/);
  });
  it('a restart already in the queue, or an unknown serving commit, asks for nothing', () => {
    let s = { ...EMPTY_STATE };
    for (let m = 0; m <= 10; m++) { const r = step(s, T0 + m * MIN, ['x'], { queued: 1 }); s = r.next; expect(r.action.act).toBe('none'); }
    s = { ...EMPTY_STATE };
    for (let m = 0; m <= 10; m++) { const r = step(s, T0 + m * MIN, ['x'], { ref: null }); s = r.next; expect(r.action.act).toBe('none'); }
    s = { ...EMPTY_STATE };
    for (let m = 0; m <= 10; m++) { const r = step(s, T0 + m * MIN, ['x'], { queued: null }); s = r.next; expect(r.action.act).toBe('none'); }
  });
  it('parseState refuses a broken state (fail-closed)', () => {
    expect(parseState({ ...EMPTY_STATE })).toEqual(EMPTY_STATE);
    expect(parseState({ ...EMPTY_STATE, restartTried: 'yes' })).toBeNull();
    expect(parseState(null)).toBeNull();
    expect(parseState({})).toBeNull();
  });
});

describe('확인 필요 card', () => {
  it('is an owner 정하실 일 (배포) that 자동 승인 never takes', () => {
    const c = cardOf('재시작했는데도 다시 위험해요: 열린 파일 9000개', judge(full(leaking(T0))));
    expect(autoApproveOf({ kind: 'generic', title: c.title, detail: c.detail }).auto).toBe(false);
    const b = decideBucketOf({ id: 'x', kind: 'generic', title: c.title, detail: c.detail, mode: 'msg', locked: null, createdAt: new Date(T0).toISOString() } as Parameters<typeof decideBucketOf>[0], {});
    expect(b).toMatchObject({ bucket: 'owner', share: '배포' });
    expect(c.detail).toMatch(/열린 파일/);
  });
});

describe('tally', () => {
  it('counts 자동 처리 (24h, 1h), the owner cards and the ones waiting over a day — the 개요 rule', () => {
    const iso = (ms: number) => new Date(ms).toISOString();
    const st = {
      approvals: {
        held: {},
        pending: [
          { id: 'a', kind: 'generic', title: '실거래 한도 올리기', detail: '', mode: 'msg', locked: null, createdAt: iso(T0 - 2 * 86_400_000) },
          { id: 'b', kind: 'generic', title: '실거래 켜기', detail: '', mode: 'msg', locked: null, createdAt: iso(T0 - MIN) },
          { id: 'c', kind: 'pr-merge', title: '머지 승인 필요: feat/x', detail: '', mode: 'msg', locked: null, createdAt: iso(T0 - MIN) },
          { id: 'd', kind: 'pr-merge', title: 'Merge y', detail: '', mode: 'msg', locked: null, autoOk: '머지', createdAt: iso(T0 - MIN) },
        ],
        decided: [
          { id: 'e', decision: { by: 'msg-auto', status: 'approved', at: iso(T0 - 10 * MIN), note: '자동 승인: 머지 (테스트·빌드 통과 후) (오너 2026-11-16 정책)' } },
          { id: 'f', decision: { by: 'msg-auto', status: 'approved', at: iso(T0 - 5 * 3_600_000), note: '자동 승인: 루프·도구 설치 (오너 2026-11-16 정책)' } },
          { id: 'g', decision: { by: 'owner', status: 'approved', at: iso(T0 - MIN), note: '' } },
          { id: 'h', decision: { by: 'msg-auto', status: 'approved', at: iso(T0 - 3 * 86_400_000), note: '자동 승인: 머지' } },
        ],
      },
    };
    expect(tallyOf(st, T0)).toMatchObject({ auto24h: 2, auto1h: 1, owner: 2, longWait: 1, byWhat: { 머지: 1, '루프·도구 설치': 1 } });
    expect(tallyOf(null, T0)).toBeNull();
  });
});

describe('tick', () => {
  const mk = async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-health-'));
    const calls = { restart: [] as string[], card: [] as string[] };
    let facts = healthy();
    const deps = (now: number): WatchDeps => ({
      dir, now: () => now,
      probe: async () => ({ facts: { ...facts, now }, ctlState: { approvals: { pending: [], decided: [] } } }),
      servingRef: async () => 'abc12345',
      requestRestart: async (ref) => { calls.restart.push(ref); return `q${calls.restart.length}`; },
      fileCard: async (c) => { calls.card.push(c.title); return `card${calls.card.length}`; },
    });
    return { dir, calls, deps, set: (f: typeof facts) => { facts = f; } };
  };

  it('writes latest.json and history, and does nothing on a healthy box (오탐 0)', async () => {
    const w = await mk();
    for (let m = 0; m < 10; m++) await tick(w.deps(T0 + m * MIN));
    const latest = JSON.parse(await fs.readFile(path.join(w.dir, 'latest.json'), 'utf8'));
    expect(latest).toMatchObject({ v: 1, level: 'ok', word: '정상', action: { act: 'none' }, approvals: { owner: 0, auto24h: 0 } });
    expect((await fs.readFile(path.join(w.dir, 'history.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(10);
    expect(w.calls).toEqual({ restart: [], card: [] });
  });

  it('a fake leaking target: 위험 → one restart request → cooldown → card after the restart, once', async () => {
    const w = await mk();
    w.set(leaking(T0));
    for (let m = 0; m <= 10; m++) await tick(w.deps(T0 + m * MIN));
    expect(w.calls.restart).toEqual(['abc12345']);
    expect(w.calls.card).toEqual([]);
    // restarted (new pid), leaks again
    w.set({ ...leaking(T0), aimsg: { ...leaking(T0).aimsg, pid: 9999, activeSince: T0 + 11 * MIN } });
    for (let m = 15; m <= 30; m++) await tick(w.deps(T0 + m * MIN));
    expect(w.calls.restart).toHaveLength(1);
    expect(w.calls.card).toHaveLength(1);
    const acts = (await fs.readFile(path.join(w.dir, 'actions.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l).act);
    expect(acts).toEqual(['request', 'card']);
    const latest = JSON.parse(await fs.readFile(path.join(w.dir, 'latest.json'), 'utf8'));
    expect(latest.incident).toMatchObject({ requestId: 'q1', cardId: 'card1' });
  });

  it('a restart already draining (signal, no served yet) is never asked twice', async () => {
    const w = await mk();
    w.set({ ...leaking(T0), deploy: { pending: [], drainingSince: T0 - MIN } });
    for (let m = 0; m <= 10; m++) await tick(w.deps(T0 + m * MIN));
    expect(w.calls.restart).toEqual([]);
    expect(judge(full({ ...healthy(), deploy: { pending: [], drainingSince: T0 - 36 * MIN } })).checks.find((c) => c.id === 'deploy')).toMatchObject({ level: 'warn', say: '재시작 진행 중 (36분째) — 오래 걸려요' });
  });

  it('after a data timeout the data reads are asked only every 5 minutes', async () => {
    const w = await mk();
    const asked: boolean[] = [];
    const slow = healthy(T0, { state: { status: null, ms: 25_000, count: null, err: 'timeout' } });
    for (let m = 0; m <= 9; m++) {
      const dd = w.deps(T0 + m * MIN);
      await tick({ ...dd, probe: async (o) => { asked.push(o.data); const p = await dd.probe(o); return o.data ? { ...p, facts: { ...slow, now: T0 + m * MIN } } : { ...p, facts: { ...healthy(T0 + m * MIN, { state: { status: null, ms: 0, count: null, skipped: true }, runs: { status: null, ms: 0, count: null, skipped: true } }) } }; } });
    }
    expect(asked).toEqual([true, false, false, false, false, true, false, false, false, false]);
    const latest = JSON.parse(await fs.readFile(path.join(w.dir, 'latest.json'), 'utf8'));
    expect(latest.checks.find((c: { id: string }) => c.id === 'data-runs')).toMatchObject({ level: 'warn', say: '느려서 5분마다만 확인해요' });
    expect(w.calls).toEqual({ restart: [], card: [] });
  });

  it('a broken state.json stops every action', async () => {
    const w = await mk();
    await fs.mkdir(w.dir, { recursive: true });
    await fs.writeFile(path.join(w.dir, 'state.json'), '{ not json');
    w.set(leaking(T0));
    for (let m = 0; m <= 10; m++) await tick(w.deps(T0 + m * MIN));
    expect(w.calls).toEqual({ restart: [], card: [] });
    expect(JSON.parse(await fs.readFile(path.join(w.dir, 'latest.json'), 'utf8')).level).toBe('bad');
  });

  it('dry never asks and never writes state', async () => {
    const w = await mk();
    w.set(leaking(T0));
    for (let m = 0; m <= 10; m++) await tick({ ...w.deps(T0 + m * MIN), dry: true });
    expect(w.calls.restart).toEqual([]);
    await expect(fs.access(path.join(w.dir, 'state.json'))).rejects.toThrow();
  });

  it('history rolls to history.1.jsonl past its cap', async () => {
    const w = await mk();
    await fs.mkdir(w.dir, { recursive: true });
    await fs.writeFile(path.join(w.dir, 'history.jsonl'), 'x'.repeat(2 * 1024 * 1024));
    await tick(w.deps(T0));
    expect((await fs.stat(path.join(w.dir, 'history.1.jsonl'))).size).toBe(2 * 1024 * 1024);
    expect((await fs.readFile(path.join(w.dir, 'history.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(1);
  });

  it('healthViewOf: a stale file reads 주의 and says the watch stopped', () => {
    const v = healthViewOf({ v: 1, at: new Date(T0).toISOString(), level: 'ok', say: '모두 정상이에요', checks: [], action: { act: 'none', why: '', at: '' }, approvals: null, incident: {} }, T0 + 5 * MIN);
    expect(v).toMatchObject({ level: 'warn', word: '주의', stale: true, say: '점검이 5분 멈췄어요 — 마지막: 모두 정상이에요' });
    expect(healthViewOf({ v: 1, at: new Date(T0).toISOString(), level: 'bad', say: 'x', checks: [] }, T0 + MIN)).toMatchObject({ level: 'bad', stale: false });
    expect(healthViewOf({ hello: 1 }, T0)).toBeNull();
  });

  it('the tally refreshes once an hour, not every tick', async () => {
    const w = await mk();
    await tick(w.deps(T0));
    const at1 = JSON.parse(await fs.readFile(path.join(w.dir, 'latest.json'), 'utf8')).approvals.at;
    await tick(w.deps(T0 + 30 * MIN));
    expect(JSON.parse(await fs.readFile(path.join(w.dir, 'latest.json'), 'utf8')).approvals.at).toBe(at1);
    await tick(w.deps(T0 + 61 * MIN));
    expect(JSON.parse(await fs.readFile(path.join(w.dir, 'latest.json'), 'utf8')).approvals.at).not.toBe(at1);
  });
});

describe('probe helpers', () => {
  it('drainingSince: the last signal with no served after it', async () => {
    const q = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-health-q-'));
    const log = (evs: object[]) => fs.writeFile(path.join(q, 'log.jsonl'), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
    await log([{ ts: '2026-11-16T04:20:34.897Z', ev: 'signal', pid: 1 }, { ts: '2026-11-16T04:30:11.708Z', ev: 'served', pid: 2 }]);
    expect(await drainingSince(q)).toBeNull();
    await log([{ ts: '2026-11-16T04:30:11.708Z', ev: 'served', pid: 2 }, { ts: '2026-11-16T05:00:00.000Z', ev: 'request' }, { ts: '2026-11-16T05:01:00.000Z', ev: 'signal', pid: 2 }]);
    expect(await drainingSince(q)).toBe(Date.parse('2026-11-16T05:01:00.000Z'));
    // the signalled pid still serves: under way; another pid serves: the restart is done, served or not in the log yet
    expect(await drainingSince(q, 2)).toBe(Date.parse('2026-11-16T05:01:00.000Z'));
    expect(await drainingSince(q, 3)).toBeNull();
  });
  it('unserved: requests from before a signal whose pid is gone are served, later ones still wait', () => {
    const p = [{ at: 100 }, { at: 200 }, { at: 300 }];
    expect(unserved(p, { lastSignalAt: 250, signalPid: 7 }, 8)).toEqual([{ at: 300 }]);
    expect(unserved(p, { lastSignalAt: 250, signalPid: 7 }, 7)).toEqual(p); // the signalled process still runs: under way
    expect(unserved(p, { lastSignalAt: 250, signalPid: null }, 8)).toEqual(p);
    expect(unserved(p, { lastSignalAt: 250, signalPid: 7 }, null)).toEqual(p);
  });
  it('redacts token-like runs', () => {
    expect(redactLine(`cookie ${'a'.repeat(64)} x`)).toBe('cookie … x');
    expect(redactLine('https://api.telegram.org/bot123456:ABCDEFGHIJKLMNOPQRSTUV_xyz/send')).not.toMatch(/ABCDEFGHIJ/);
  });
  it('finds jobs that timed out without a REPORT in the last day', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-health-jobs-'));
    const job = async (n: string, log: string, report?: string) => {
      await fs.mkdir(path.join(home, 'jobs', n, 'out'), { recursive: true });
      await fs.writeFile(path.join(home, 'jobs', n, 'run.log'), log);
      if (report) await fs.writeFile(path.join(home, 'jobs', n, report), 'STATUS: DONE');
    };
    const to = 'fable-advise: plan\n→ Claude(c/opus) · /x\nask-claude: 시간 초과(timeout): (stderr 없음)\n';
    await job('a-timeout', to);
    await job('b-timeout-reported', to, 'out/REPORT.md');
    await job('c-running', 'fable-advise: plan\n→ Claude(c/opus) · /x\n');
    // resumed after a timeout: only the last run counts
    await job('d-resumed', `${to}→ Claude(c/opus) · /x\n`);
    expect(await timedOutJobs(home, Date.now())).toEqual(['a-timeout']);
    // looked at (ack-jobs): hidden — until the job runs again and its log moves past the ack
    expect(await timedOutJobs(home, Date.now(), { 'a-timeout': Date.now() + 1000 })).toEqual([]);
    expect(await timedOutJobs(home, Date.now() + 10 * MIN, { 'a-timeout': Date.now() - 10 * MIN })).toEqual(['a-timeout']);
  });
  it('ackJobsOf marks what the last tick listed and forgets acks after a week', () => {
    const latest = { checks: [{ id: 'jobs', label: '서버 작업', level: 'warn' as const, say: '', raw: 'timeout·no REPORT job-a\nstalled jobs:b' }] };
    expect(ackJobsOf(latest, { old: T0 - 8 * 86_400_000, keep: T0 - MIN }, T0)).toEqual({ 'job-a': T0, 'jobs:b': T0, keep: T0 - MIN });
    expect(ackJobsOf(null, {}, T0)).toEqual({});
  });
  it('ackJobsOf also marks died-without-report and overtime lines', () => {
    const latest = { checks: [{ id: 'jobs', label: '서버 작업', level: 'warn' as const, say: '', raw: 'died·no REPORT ioc-x · ioc · 프로세스 없고 REPORT 없음\novertime nox-y · nox · 제한 시간 60초+15분을 넘겼고 REPORT가 없습니다' }] };
    expect(ackJobsOf(latest, {}, T0)).toEqual({ 'ioc-x': T0, 'nox-y': T0 });
  });
});

describe('local stalled jobs', () => {
  const emptyRun = { running: new Set<string>(), startedAt: {} as Record<string, number> };
  const mkJobs = async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-health-stall-'));
    const job = async (n: string, files: Record<string, string>, mtime = T0 - 30 * MIN) => {
      const dir = path.join(home, 'jobs', n);
      await fs.mkdir(path.join(dir, 'out'), { recursive: true });
      for (const [f, body] of Object.entries(files)) {
        const p = path.join(dir, f);
        await fs.mkdir(path.dirname(p), { recursive: true });
        await fs.writeFile(p, body);
        await fs.utimes(p, mtime / 1000, mtime / 1000);
      }
      await fs.utimes(dir, mtime / 1000, mtime / 1000);
    };
    return { home, job };
  };

  it('reads the owning bot from a brief field or a well-known dir prefix', () => {
    expect(ownerOfJob('ioc-recv6-rescore-20261118', '')).toBe('ioc');
    expect(ownerOfJob('misc', '담당 봇: space\n')).toBe('space');
    expect(ownerOfJob('20261118-yapping', '')).toBe('msg-loop/yapping');
    expect(tLimitSecOf('ask-claude -C /x -m fable -t 3600 -')).toBe(3600);
  });

  it('flags a job whose process died with no REPORT, and skips one with a report or no brief', async () => {
    const { home, job } = await mkJobs();
    await job('ioc-dead', { 'BRIEF.md': '담당 봇: ioc\n', 'run.log': 'claude started\nthen gone\n', 'STATUS.txt': 'STATUS: BLOCKED: missing hop\n' });
    await job('ioc-ok', { 'BRIEF.md': 'bot: ioc\n', 'run.log': 'done\n', 'REPORT.md': 'STATUS: DONE\n' });
    await job('_standards', { 'README.md': 'not a job\n' });
    await job('empty-dir', {});
    const found = await localStalledJobs(home, T0, {}, emptyRun);
    expect(found).toEqual([expect.objectContaining({ name: 'ioc-dead', owner: 'ioc', kind: 'died-without-report' })]);
    expect(found[0]!.cause).toMatch(/시작되지 않음: missing hop/);
  });

  it('gives a just-launched job without a finished log a 10-minute grace', async () => {
    const { home, job } = await mkJobs();
    await job('fresh', { 'BRIEF.md': 'bot: nox\n', 'run.log': '' }, T0 - 2 * MIN);
    expect(await localStalledJobs(home, T0, {}, emptyRun)).toEqual([]);
    expect(await localStalledJobs(home, T0 + STALL_GRACE_MS, {}, emptyRun)).toEqual([
      expect.objectContaining({ name: 'fresh', kind: 'died-without-report' }),
    ]);
  });

  it('flags a still-running job more than 15 minutes past its -t limit, and not before', async () => {
    const { home, job } = await mkJobs();
    await job('long', { 'BRIEF.md': 'bot: space\n', 'launch.sh': 'ask-claude -t 60 -\n', 'run.log': 'still going\n' });
    const running = new Set(['long']);
    expect(await localStalledJobs(home, T0, {}, { running, startedAt: { long: T0 - 70_000 }, tLimitSec: { long: 60 } })).toEqual([]);
    const over = await localStalledJobs(home, T0, {}, { running, startedAt: { long: T0 - 60_000 - STALL_OVER_MS - 1 }, tLimitSec: { long: 60 } });
    expect(over).toEqual([expect.objectContaining({ name: 'long', owner: 'space', kind: 'overtime' })]);
  });

  it('hides a looked-at job until it runs again', async () => {
    const { home, job } = await mkJobs();
    await job('ioc-dead', { 'BRIEF.md': 'bot: ioc\n', 'run.log': 'x\n', 'STATUS.txt': 'STATUS: BLOCKED: gone\n' }, T0 - 30 * MIN);
    expect(await localStalledJobs(home, T0, { 'ioc-dead': T0 }, emptyRun)).toEqual([]);
  });

  it('treats a live pid.txt as running even when the process cwd is not the job folder', async () => {
    const { home, job } = await mkJobs();
    await job('task-cwd-home', { 'BRIEF.md': 'bot: ai-msg\n', 'run.log': 'working\n', 'pid.txt': `${process.pid}\n` }, T0 - 30 * MIN);
    expect(await localStalledJobs(home, T0)).toEqual([]);
    await job('task-stale-pid', { 'BRIEF.md': 'bot: ai-msg\n', 'run.log': 'x\n', 'pid.txt': '999999\n', 'STATUS.txt': 'STATUS: BLOCKED: gone\n' }, T0 - 30 * MIN);
    const found = await localStalledJobs(home, T0);
    expect(found.map((j) => j.name)).toContain('task-stale-pid');
    expect(found.map((j) => j.name)).not.toContain('task-cwd-home');
  });
});

describe('stalled job card and STALLED.md', () => {
  const jobs = [
    { name: 'ioc-recv6-rescore-20261118', owner: 'ioc', cause: '시작되지 않음: missing hop', kind: 'died-without-report' as const },
  ];

  it('is an owner 정하실 일 that 자동 승인 never takes, and names the job, bot and cause', () => {
    const c = stalledCardOf(jobs);
    expect(autoApproveOf({ kind: 'generic', title: c.title, detail: c.detail }).auto).toBe(false);
    expect(c.title).toMatch(/확인 필요/);
    expect(c.title).toMatch(/정해 주세요/);
    expect(c.detail).toMatch(/ioc-recv6-rescore-20261118/);
    expect(c.detail).toMatch(/담당 봇 ioc/);
    expect(c.detail).toMatch(/missing hop/);
    expect(c.key).toBe('msg-health:stalled-jobs');
  });

  it('writes STALLED.md and does not rewrite when the cause is unchanged', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-stalled-md-'));
    await fs.mkdir(path.join(dir, 'ioc-recv6-rescore-20261118'));
    await writeStalledMarks(dir, jobs, T0);
    const file = path.join(dir, 'ioc-recv6-rescore-20261118', 'STALLED.md');
    const first = await fs.readFile(file, 'utf8');
    expect(first).toMatch(/작업: ioc-recv6-rescore-20261118/);
    expect(first).toMatch(/담당 봇: ioc/);
    expect(first).toMatch(/원인: 시작되지 않음: missing hop/);
    await fs.utimes(file, 0, 0);
    await writeStalledMarks(dir, jobs, T0 + MIN);
    const st = await fs.stat(file);
    expect(st.mtimeMs).toBe(0);
  });

  it('closes its own STALLED.md once the job reported (STALLED.resolved.md, never over an earlier one), and nothing else', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-stalled-res-'));
    const mk = async (n: string, files: Record<string, string>) => { await fs.mkdir(path.join(dir, n, 'out'), { recursive: true }); for (const [f, b] of Object.entries(files)) await fs.writeFile(path.join(dir, n, f), b); };
    await mk('done-later', { 'REPORT.md': 'STATUS: DONE\n' });
    await mk('still', {});
    await mk('again', { 'REPORT.md': 'STATUS: DONE\n', 'STALLED.resolved.md': 'earlier' });
    await mk('out-report', { 'out/REPORT.md': 'STATUS: DONE\n' });
    await mk('owner-note', { 'REPORT.md': 'x', 'STALLED.md': '# 사람이 쓴 메모\n' });
    await writeStalledMarks(dir, ['done-later', 'still', 'again', 'out-report'].map((name) => ({ ...jobs[0]!, name })), T0);
    // a job still in the stalled list keeps its mark even with a report file there
    await mk('listed', { 'REPORT.md': 'x' });
    await writeStalledMarks(dir, [{ ...jobs[0]!, name: 'listed' }], T0);
    const closed = await resolveStalledMarks(dir, new Set(['listed']), T0 + MIN);
    expect(closed).toEqual(['again', 'done-later', 'out-report']);
    const has = (f: string) => fs.access(path.join(dir, f)).then(() => true, () => false);
    expect(await has('done-later/STALLED.md')).toBe(false);
    expect(await fs.readFile(path.join(dir, 'done-later', 'STALLED.resolved.md'), 'utf8')).toMatch(/해결: .* 보고\(REPORT\)가 생겨/);
    expect(await fs.readFile(path.join(dir, 'again', 'STALLED.resolved.md'), 'utf8')).toBe('earlier');
    expect((await fs.readdir(path.join(dir, 'again'))).some((f) => /^STALLED\.resolved-.+\.md$/.test(f))).toBe(true);
    expect(await has('still/STALLED.md')).toBe(true);
    expect(await has('listed/STALLED.md')).toBe(true);
    expect(await has('owner-note/STALLED.md')).toBe(true);
    // idempotent
    expect(await resolveStalledMarks(dir, new Set(['listed']), T0 + 2 * MIN)).toEqual([]);
  });

  it('a tick on a healthy box with a stalled job writes STALLED.md and files one 확인 필요 card, dry does neither', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-health-'));
    const jobsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-jobs-'));
    await fs.mkdir(path.join(jobsDir, 'ioc-recv6-rescore-20261118'));
    const calls = { card: [] as string[] };
    const facts = { ...healthy(), jobs: { timedOutNoReport: [], stalled: [], localStalled: jobs } };
    const deps = (now: number, dry = false): WatchDeps => ({
      dir, now: () => now, dry, jobsDir,
      probe: async () => ({ facts: { ...facts, now }, ctlState: { approvals: { pending: [], decided: [] } } }),
      servingRef: async () => 'abc12345',
      requestRestart: async () => 'q1',
      fileCard: async (c) => { calls.card.push(c.title); return `card${calls.card.length}`; },
    });
    await tick(deps(T0, true));
    expect(calls.card).toEqual([]);
    expect(await fs.access(path.join(jobsDir, 'ioc-recv6-rescore-20261118', 'STALLED.md')).then(() => true, () => false)).toBe(false);
    const latest = await tick(deps(T0));
    expect(calls.card).toEqual([expect.stringMatching(/확인 필요: 서버 작업이 보고 없이 멈췄어요/)]);
    expect(await fs.readFile(path.join(jobsDir, 'ioc-recv6-rescore-20261118', 'STALLED.md'), 'utf8')).toMatch(/담당 봇: ioc/);
    expect(latest.action).toMatchObject({ act: 'card' });
    expect(latest.checks.find((c) => c.id === 'jobs')?.say).toMatch(/보고 없음/);
    await tick(deps(T0 + MIN));
    expect(calls.card).toHaveLength(1);
  });
});

