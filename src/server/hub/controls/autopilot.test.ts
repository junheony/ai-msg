import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ApprovalItem, ApprovalsService } from './approvals';
import { readMarks } from './autopilot-marks';
import { holdMark, readHold, releaseHold } from './autopilot-hold';
import { AP_DAILY_CAP, AP_DEAD_DAILY, RESUME_RESERVE, nextKstMidnight, capReason, deadCause, deadRun, deadToday, repairReserve, stagesView, tallyStages, chainBase, waitsOnLiveProcess, classify, createAutopilot, fixRoots, loopMetrics, ownerWait, parseTestFailures, pidfileOwns, plainTitle, recentBranchFix, supersededBy, testFailureWhy, triage, type Sh } from './autopilot';
import { shasIn, tidyVerdicts, topicOf, type TidyFacts } from './approvals-tidy';
import { createJobs, type JobsService, type ProcInfo, type RunItem } from './jobs';
import { kstDay } from './loop';

const NOW = Date.parse('2026-11-10T03:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: iso(NOW - 200 * MIN), endedAt: iso(NOW - 60 * MIN), elapsedMs: 30 * MIN, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: iso(NOW - 60 * MIN), source: 'msg', bot: null, working: false, live: false, stalled: null, movedAt: iso(NOW - 60 * MIN), reason: null, summary: null, loop: null, ...o } as RunItem);

/* ───────── rules ───────── */

describe('autopilot rules', () => {
  it('classifies running, stalled, leftover, blocked, done and locked', () => {
    expect(classify(run({ alive: true, live: true, hasReport: false, statusKind: 'none', status: null }), NOW)).toBe('running');
    expect(classify(run({ alive: true, hasReport: false, statusKind: 'none', status: null, stalled: 'quiet', movedAt: iso(NOW - 61 * MIN) }), NOW)).toBe('stalled');
    // quiet but under an hour: not yet
    expect(classify(run({ alive: true, hasReport: false, statusKind: 'none', status: null, stalled: 'quiet', movedAt: iso(NOW - 40 * MIN) }), NOW)).toBe('running');
    expect(classify(run({ alive: true, stalled: 'reported' }), NOW)).toBe('leftover');
    expect(classify(run({ statusKind: 'blocked', status: 'BLOCKED: x' }), NOW)).toBe('blocked');
    expect(classify(run({}), NOW)).toBe('done');
    expect(classify(run({ alive: true, locked: 'keys' }), NOW)).toBe('locked');
  });
  it('sees a later DONE run of the same chain as replacing a blocked one', () => {
    expect(chainBase('brawl-resume-1109c')).toBe('brawl-resume-1109');
    const old = run({ id: 'jobs:brawl-resume-1109b', name: 'brawl-resume-1109b', title: 'b', statusKind: 'blocked', endedAt: iso(NOW - 300 * MIN) });
    const fin = run({ id: 'jobs:brawl-resume-1109f', name: 'brawl-resume-1109f', title: 'f', endedAt: iso(NOW - 100 * MIN) });
    expect(supersededBy(old, [old, fin])?.id).toBe('jobs:brawl-resume-1109f');
    expect(supersededBy(fin, [old, fin])).toBeNull();
    expect(supersededBy(run({ name: 'other', statusKind: 'blocked', endedAt: iso(NOW - 300 * MIN) }), [fin])).toBeNull();
  });
  it('leaves money, keys, deletion, public release and accounts with the owner', () => {
    expect(triage('Upbit 에 IP 차단 문의 필요')).toBe('owner');
    expect(triage('공개 배포 결정 필요')).toBe('owner');
    expect(triage('API key 교체 필요')).toBe('owner');
    expect(triage('gh auth login 필요')).toBe('owner');
    expect(triage('vitest 3개 실패')).toBe('agent');
    expect(triage('main 충돌')).toBe('agent');
    expect(triage('nexus-native 가 진행 중이라 탭을 남김')).toBe('agent');
    expect(triage('그냥 멈춤')).toBe('unclear');
  });
  it('hears the owner in a REPORT: `오너: …`, a waiting approval, or the approval card it names', () => {
    expect(ownerWait('STATUS: BLOCKED — 오너: 타이머 사후 승인', []).owner).toBe(true);
    expect(ownerWait('승인 대기: 20261109T170048Z-x', ['20261109T170048Z-x'])).toEqual({ ids: ['20261109T170048Z-x'], owner: true });
    expect(ownerWait('vitest 3개 실패, 2 pending', []).owner).toBe(false);
    expect(plainTitle('자동 수리: 수정 2/2 — 토큰 감시')).toBe('토큰 감시');
  });
  it('follows a fix of a fix back to the original job, and a loop run to its chain root', () => {
    const fixes = { 'jobs:a': { run: 'jobs:fix-1', at: '' }, 'jobs:fix-1': { run: 'jobs:fix-2', at: '' }, 'branch:feat/x@abc123': { run: 'jobs:fix-3', at: '' } };
    const rootOf = fixRoots(fixes, [run({ id: 'jobs:l-2', loop: { root: 'jobs:l', fix: 1 } as RunItem['loop'] })]);
    expect(rootOf('jobs:fix-2')).toBe('jobs:a');
    expect(rootOf('jobs:fix-3')).toBe('branch:feat/x');
    expect(rootOf('jobs:l-2')).toBe('jobs:l');
    expect(rootOf('jobs:z')).toBe('jobs:z');
  });
  it('trusts a pid file only when its process started when the file was written', () => {
    const f = NOW - 24 * 60 * MIN;
    expect(pidfileOwns({ fileMtimeMs: f, procStartMs: f - 2000 })).toBe(true);
    expect(pidfileOwns({ fileMtimeMs: f, procStartMs: f - 20 * MIN })).toBe(false);
    expect(pidfileOwns({ fileMtimeMs: f, procStartMs: f + 5 * MIN })).toBe(false);
  });
});

/* ───────── one tick against fakes ───────── */

async function setup(runs: RunItem[], o: { pending?: Partial<ApprovalItem>[]; decided?: Partial<ApprovalItem>[]; sh?: (argv: string[]) => Sh; proc?: (pid: number) => ProcInfo | null; liveUntilKilled?: boolean; ports?: Map<number, number[]>; startMs?: number; reports?: Record<string, string>; state?: object; free?: number | null; pick?: (x?: { exclude?: string[] }) => Promise<{ account: string | null; weeklyPct: number | null; ok: boolean }> } = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-'));
  const root = path.join(home, '.msg');
  for (const r of runs) if (r.root === 'jobs') await fs.mkdir(path.join(home, 'jobs', r.name), { recursive: true });
  const killed: number[] = [];
  const created: { brief: string; cwd?: string; title?: string }[] = [];
  const reruns: { id: string; note?: string; model?: string; exclude?: string[] }[] = [];
  const decided: string[] = [];
  const closed: string[] = [];
  const requested: string[] = [];
  const jobs = {
    list: async () => runs,
    read: async (id: string, what: string) => ({ text: what === 'brief' ? '# 작업\n할 일' : o.reports?.[id] ?? '', truncated: false }),
    rerun: async (id: string, _e: string, x: { note?: string; model?: string; exclude?: string[] } = {}) => { reruns.push({ id, ...x }); return { run: run({ id: `jobs:${id.slice(5)}-r`, alive: true }), jobDir: `~/jobs/${id.slice(5)}-r` }; },
    create: async (x: { brief: string; cwd?: string; title?: string }) => { created.push(x); return { run: run({ id: `jobs:fix-${created.length}`, alive: true }), jobDir: `~/jobs/fix-${created.length}` }; },
  } as unknown as JobsService;
  const approvals = {
    list: async () => ({ pending: (o.pending ?? []).map((a) => ({ id: 'a1', from: 'boss', mode: 'msg', kind: 'generic', title: '', detail: '', links: [], createdAt: iso(NOW), locked: null, hook: false, ...a })), decided: (o.decided ?? []).map((a) => ({ id: 'd1', from: 'boss', mode: 'msg', kind: 'generic', title: '', detail: '', links: [], createdAt: iso(NOW), locked: null, hook: false, ...a })) }),
    decide: async (id: string) => { decided.push(id); return {}; },
    close: async (id: string) => { closed.push(id); return true; },
    request: async (x: { title: string }) => { requested.push(x.title); return 'req-1'; },
  } as unknown as ApprovalsService;
  const ap = createAutopilot({
    home, root, jobs, approvals, now: () => NOW, sleep: async () => {},
    proc: async (pid) => (o.liveUntilKilled ? (killed.includes(pid) ? null : alive(pid)) : o.proc ? o.proc(pid) : null), procStartMs: async () => o.startMs ?? null,
    listening: async () => o.ports ?? new Map(), kill: (pid) => { killed.push(pid); },
    sh: async (argv) => (o.sh ? o.sh(argv) : { code: 1, out: '' }), claudeCount: async () => 2,
    mergeFact: async () => null, selfPid: 1, parentPid: 1, wikiDir: path.join(home, 'wiki'),
    ...(o.pick ? { pick: o.pick } : o.free !== undefined ? { pick: async () => ({ account: 'c', weeklyPct: 75, ok: true, freeWeeklyPct: o.free }) } : {}),
  });
  if (o.state) { await fs.mkdir(path.join(root, 'autopilot'), { recursive: true }); await fs.writeFile(path.join(root, 'autopilot', 'state.json'), JSON.stringify(o.state)); }
  return { home, root, ap, killed, created, reruns, decided, closed, requested };
}

const alive = (pid: number, extra: Partial<ProcInfo> = {}): ProcInfo => ({ pid, alive: true, startTime: '1', cwd: '/x', cmdline: 'node vite', cgroup: '0::/user.slice/session-1.scope', ...extra });

describe('autopilot tick', () => {
  it('체크아웃 정체: an index that still differs from main one tick later gets one card, closed once it matches', async () => {
    const files = { out: 'src/a.ts\nsrc/b.ts\n' };
    const gitSh = (argv: string[]): Sh => argv.includes('rev-parse') && argv.includes('main') ? { code: 0, out: 'abc1234567\n' } : argv.includes('--cached') ? { code: 0, out: files.out } : { code: 1, out: '' };
    const first = await setup([], { sh: gitSh });
    await first.ap.tick();
    expect(first.requested).toEqual([]);
    const since = new Date(NOW - 10 * MIN).toISOString();
    const s = await setup([], { sh: gitSh, state: { day: kstDay(NOW), dispatches: 0, chains: {}, resumeOf: {}, fixes: {}, ship: {}, events: [], seen: {}, filed: {}, resumed: {}, killed: {}, checkout: { since, main: 'abc1234567' } } });
    const acts = await s.ap.tick();
    expect(s.requested).toEqual(['체크아웃 정체: ~/ai-msg 인덱스가 main 과 파일 2개 다름']);
    expect(acts.find((a) => a.act.startsWith('체크아웃 정체'))).toMatchObject({ result: '인덱스가 main 과 파일 2개 다름 → req-1', ok: true });
    await s.ap.tick();
    expect(s.requested).toHaveLength(1);
    files.out = '';
    await s.ap.tick();
    expect(s.closed).toEqual(['req-1']);
    expect(JSON.parse(await fs.readFile(path.join(s.root, 'autopilot', 'state.json'), 'utf8')).checkout).toBeUndefined();
  });

  it('does nothing while the stop file exists', async () => {
    const s = await setup([run({ alive: true, stalled: 'reported', pids: [{ pid: 50, alive: true, source: 'pidfile', file: 'dev.pid', stoppable: false, why: null }] })]);
    await fs.writeFile(path.join(s.home, '.msg-autopilot.stop'), '');
    const acts = await s.ap.tick();
    expect(acts[0]!.result).toMatch(/아무것도 하지 않음/);
    expect(s.killed).toEqual([]);
  });

  it('stops a reported job’s dev server its pid file proves, never a protected port, a service or a locked job', async () => {
    const pidfile = (pid: number, file: string) => ({ pid, alive: true, source: 'pidfile' as const, file, stoppable: false, why: '이 작업의 프로세스인지 확인할 수 없음' });
    const runs = [
      run({ id: 'jobs:rot', name: 'rot', path: '~/jobs/rot', alive: true, stalled: 'reported', pids: [pidfile(50, 'dev.pid'), pidfile(51, 'preview.pid'), pidfile(52, 'svc.pid')] }),
      run({ id: 'jobs:lk', name: 'lk', path: '~/jobs/lk', alive: true, locked: 'keys', pids: [pidfile(60, 'a.pid')] }),
    ];
    const s = await setup(runs, { ports: new Map([[51, [8771]]]), proc: (pid) => alive(pid, pid === 52 ? { cgroup: '0::/user.slice/user@1000.service/app.slice/x.service' } : {}) });
    for (const f of ['dev.pid', 'preview.pid', 'svc.pid']) await fs.writeFile(path.join(s.home, 'jobs', 'rot', f), '1');
    const st = await fs.stat(path.join(s.home, 'jobs', 'rot', 'dev.pid'));
    // the processes started when the files were written
    // 50 sits where a real job does: its own scope under the user manager (user@1000.service is not a unit)
    const cg: Record<number, string> = { 50: '0::/user.slice/user-1000.slice/user@1000.service/app.slice/msg-job-rot-m1.scope', 52: '0::/user.slice/user@1000.service/app.slice/x.service' };
    const s2 = await setup(runs, { ports: new Map([[51, [8771]]]), startMs: st.mtimeMs, proc: (pid) => alive(pid, cg[pid] ? { cgroup: cg[pid] } : {}) });
    await fs.rm(path.join(s2.home, 'jobs'), { recursive: true });
    await fs.symlink(path.join(s.home, 'jobs'), path.join(s2.home, 'jobs'));
    const acts = await s2.ap.tick();
    expect(s2.killed).toEqual([50]);
    const a = acts.find((x) => x.item === 'jobs:rot')!;
    expect(a.result).toMatch(/51 \(보호 포트\)/);
    expect(a.result).toMatch(/52 \(서비스 유닛 소속\)/);
    expect(acts.find((x) => x.item === 'jobs:lk')!.cls).toBe('locked');
    // and with no start time to compare, the pid file proves nothing
    await s.ap.tick();
    expect(s.killed).toEqual([]);
  });

  it('resumes a stalled job once with a RESUME note, then moves the same failure to BLOCKED', async () => {
    const stalled = (id: string) => run({ id: `jobs:${id}`, name: id, path: `~/jobs/${id}`, alive: true, hasReport: false, statusKind: 'none', status: null, stalled: 'quiet', movedAt: iso(NOW - 90 * MIN), pids: [{ pid: 70, alive: true, source: 'msg', file: 'msg-job.json', stoppable: true, why: null }] });
    const s = await setup([stalled('st')], { liveUntilKilled: true });
    const acts = await s.ap.tick();
    expect(s.killed).toEqual([70]);
    expect(s.reruns).toHaveLength(1);
    expect(s.reruns[0]!.note).toMatch(/RESUME/);
    // no router here: the brief names no model → Opus
    expect(s.reruns[0]!.model).toBe('opus');
    expect(acts.find((a) => a.cls === 'stalled')!.ok).toBe(true);
    // the resumed run stalls the same way: BLOCKED with the reason, no third run
    const state = JSON.parse(await fs.readFile(path.join(s.root, 'autopilot', 'state.json'), 'utf8'));
    expect(state.resumeOf['jobs:st-r']).toBe('jobs:st');
    const s3 = await setup([stalled('st-r')], { liveUntilKilled: true });
    await fs.mkdir(path.join(s3.root, 'autopilot'), { recursive: true });
    await fs.writeFile(path.join(s3.root, 'autopilot', 'state.json'), JSON.stringify(state));
    const acts3 = await s3.ap.tick();
    expect(s3.reruns).toHaveLength(0);
    expect(acts3.find((a) => a.cls === 'blocked')!.result).toMatch(/같은 실패 2회/);
    expect(await fs.readFile(path.join(s3.home, 'jobs', 'st-r', 'REPORT.md'), 'utf8')).toMatch(/^STATUS: BLOCKED/);
  });

  /* 2026-11-23: a coordinator's own claude -p and a night launcher sleeping to 02:30 were both read as 「멈춤」 and queued for 종료 후 재개 */
  const quietRun = (id: string, o: Partial<RunItem> = {}) => run({ id: `jobs:${id}`, name: id, path: `~/jobs/${id}`, alive: true, hasReport: false, statusKind: 'none', status: null, stalled: 'quiet', movedAt: iso(NOW - 90 * MIN), pids: [{ pid: 70, alive: true, source: 'msg', file: 'msg-job.json', stoppable: true, why: null, startTime: '1' }], ...o });

  it('never stops a quiet run MSG did not launch: it is marked for a person, not killed or sent again', async () => {
    const s = await setup([quietRun('coord', { launchedByMsg: false, source: 'grok', pids: [{ pid: 70, alive: true, source: 'pidfile', file: 'claude.pid', stoppable: true, why: null, startTime: '1' }] })], { liveUntilKilled: true });
    const acts = await s.ap.tick();
    expect(s.killed).toEqual([]);
    expect(s.reruns).toHaveLength(0);
    expect(acts.find((a) => a.item === 'jobs:coord')!.act).toMatch(/MSG 밖 작업/);
    expect((await readMarks(s.root)).runs['jobs:coord']!.note).toMatch(/MSG 가 띄운 작업이 아니라/);
  });

  it('a folder too big to read whole is 멈춤 의심 only: nothing is stopped', async () => {
    const s = await setup([quietRun('big', { quietUnsure: true })], { liveUntilKilled: true });
    await s.ap.tick();
    expect(s.killed).toEqual([]);
    expect(s.reruns).toHaveLength(0);
    expect((await readMarks(s.root)).runs['jobs:big']!.note).toMatch(/확실하지 않음/);
  });

  it('a PID whose start time changed since the list was read is somebody else now: no signal', async () => {
    const s = await setup([quietRun('re')], { proc: (pid) => alive(pid, { startTime: '999' }) });
    const acts = await s.ap.tick();
    expect(s.killed).toEqual([]);
    expect(s.reruns).toHaveLength(0);
    expect(acts.find((a) => a.item === 'jobs:re')!.result).toMatch(/다른 프로세스/);
  });

  it('the last launches of the day stay for resumes: fix jobs stop 2 short, a stalled run still resumes', async () => {
    const s = await setup([quietRun('late')], { liveUntilKilled: true, state: { day: kstDay(NOW), dispatches: AP_DAILY_CAP - RESUME_RESERVE } });
    await s.ap.tick();
    expect(s.killed).toEqual([70]);
    expect(s.reruns).toHaveLength(1);
  });

  it('a resume held by the day cap says so on the run, with when it is tried next, and logs it once', async () => {
    const s = await setup([quietRun('capped')], { liveUntilKilled: true, state: { day: kstDay(NOW), dispatches: AP_DAILY_CAP } });
    const a1 = await s.ap.tick();
    expect(s.killed).toEqual([]);
    expect(a1.find((a) => a.item === 'jobs:capped')!.result).toMatch(/다음 시도 2026-11-1\dT15:00:00.000Z/);
    expect((await readMarks(s.root)).runs['jobs:capped']!.note).toMatch(/재개 대기 \(하루 한도 \d+회 다 씀\) · 다음 시도/);
    const a2 = await s.ap.tick();
    expect(a2.find((a) => a.item === 'jobs:capped')).toBeUndefined();
    // the mark is still there on the quiet tick (marks are rebuilt every tick)
    expect((await readMarks(s.root)).runs['jobs:capped']!.note).toMatch(/재개 대기/);
  });

  it('hides replaced blocked runs, sends one fix job for an agent-fixable block and leaves owner work alone', async () => {
    const runs = [
      run({ id: 'jobs:brawl-1109', name: 'brawl-1109', title: 'a', statusKind: 'blocked', status: 'BLOCKED: x', endedAt: iso(NOW - 300 * MIN) }),
      run({ id: 'jobs:brawl-1109f', name: 'brawl-1109f', title: 'f', endedAt: iso(NOW - 100 * MIN) }),
      run({ id: 'jobs:b', name: 'b', path: '~/jobs/b', title: '빌드', statusKind: 'blocked', status: 'BLOCKED: npm run build 실패', reason: 'npm run build 실패' }),
      run({ id: 'jobs:o', name: 'o', title: '키', statusKind: 'blocked', status: 'BLOCKED: API key 교체 필요', reason: 'API key 교체 필요' }),
    ];
    const s = await setup(runs);
    await s.ap.tick();
    expect(s.created).toHaveLength(1);
    expect(s.created[0]!.cwd).toBe('~/jobs/b');
    expect(s.created[0]!.brief).toMatch(/push 금지/);
    const m = await readMarks(s.root);
    expect(m.runs['jobs:brawl-1109']!.hide).toBe(true);
    expect(m.runs['jobs:b']!.hide).toBe(true);
    // owner work: no fix job, one 정하실 일 card, off 새는 곳
    expect(s.requested).toEqual(['정하실 일: 키']);
    expect(m.runs['jobs:o']!.hide).toBe(true);
    // the next tick does not send either again
    await s.ap.tick();
    expect(s.created).toHaveLength(1);
    expect(s.requested).toHaveLength(1);
    const log = await fs.readFile(path.join(s.home, 'wiki', '2026-11-10.md'), 'utf8');
    expect(log).toMatch(/수리 작업 보냄/);
    // a replaced run is logged once, not on every 10-minute tick
    expect(log.match(/새는 곳에서 뺌/g)).toHaveLength(1);
  });

  it('a root whose two fixes both stayed blocked: one 정하실 일 card, the chain folded into it, no third fix', async () => {
    const blocked = (id: string, end: number, o: Partial<RunItem> = {}) => run({ id: `jobs:${id}`, name: id, path: `~/jobs/${id}`, title: id === 'w' ? '토큰 감시' : `자동 수리: 토큰 감시`, statusKind: 'blocked', status: 'BLOCKED: vitest 실패', reason: 'vitest 실패', endedAt: iso(NOW - end * MIN), ...o });
    const runs = [blocked('w', 300), blocked('fix-1', 200), blocked('fix-2', 100)];
    const state = { day: '2026-11-10', dispatches: 2, fixes: { 'jobs:w': { run: 'jobs:fix-1', at: iso(NOW - 250 * MIN) }, 'jobs:fix-1': { run: 'jobs:fix-2', at: iso(NOW - 150 * MIN) } } };
    const s = await setup(runs, { state });
    await s.ap.tick();
    expect(s.created).toHaveLength(0);
    expect(s.requested).toEqual(['정하실 일: 토큰 감시']);
    const m = await readMarks(s.root);
    for (const id of ['jobs:w', 'jobs:fix-1', 'jobs:fix-2']) expect(m.runs[id]!.hide).toBe(true);
    expect(m.runs['jobs:fix-1']!.note).toMatch(/하나로 봄/);
    await s.ap.tick();
    expect(s.created).toHaveLength(0);
    expect(s.requested).toHaveLength(1);
  });

  it('the loop already spent two fixes on a chain: the autopilot does not send a third', async () => {
    const r = run({ id: 'jobs:n-3', name: 'n-3', path: '~/jobs/n-3', title: '수정 2/2 — 넥서스', statusKind: 'blocked', status: 'BLOCKED: 테스트 실패', reason: '테스트 실패', loop: { root: 'jobs:n', fix: 2 } as RunItem['loop'] });
    const s = await setup([r]);
    await s.ap.tick();
    expect(s.created).toHaveLength(0);
    expect(s.requested).toEqual(['정하실 일: 넥서스']);
  });

  it('a REPORT that names a waiting approval: off 새는 곳, no fix job, no second card', async () => {
    const r = run({ id: 'jobs:t', name: 't', path: '~/jobs/t', title: '타이머', statusKind: 'blocked', status: 'BLOCKED: 타이머 켜기', reason: '타이머 켜기' });
    const s = await setup([r], { pending: [{ id: 'p-77', title: '타이머 켜기' }], reports: { 'jobs:t': 'STATUS: BLOCKED\n승인 대기: p-77\n' } });
    const acts = await s.ap.tick();
    expect(s.created).toHaveLength(0);
    expect(s.requested).toHaveLength(0);
    expect((await readMarks(s.root)).runs['jobs:t']!.note).toMatch(/p-77/);
    expect(acts.find((a) => a.item === 'jobs:t')!.act).toMatch(/오너 몫/);
  });

  describe('승인 대기 → 승인되면 이어서 정확히 1번', () => {
    const blockedRun = () => run({ id: 'jobs:t', name: 't', path: '~/jobs/t', title: '타이머', statusKind: 'blocked', status: 'BLOCKED: 승인 대기', reason: '승인 대기' });
    const reports = { 'jobs:t': 'STATUS: BLOCKED\n승인 대기: p-77\n' };
    const card = (status: 'approved' | 'rejected') => ({ id: 'p-77', title: '타이머 켜기', decision: { status, by: 'owner', at: iso(NOW), note: '좋아요', hook: 'none' as const } });

    it('pending 이면 새 잡 0건, 결정되면 1건, 다음 틱 중복 0건', async () => {
      const o: { pending: Partial<ApprovalItem>[]; decided: Partial<ApprovalItem>[]; reports: Record<string, string> } = { pending: [{ id: 'p-77', title: '타이머 켜기' }], decided: [], reports };
      const s = await setup([blockedRun()], o);
      await s.ap.tick(); await s.ap.tick();
      expect(s.created).toHaveLength(0);
      o.pending = []; o.decided = [card('approved')];
      const acts = await s.ap.tick();
      expect(s.created).toHaveLength(1);
      expect(s.created[0]!.title).toMatch(/^이어서:/);
      expect(s.created[0]!.brief).toMatch(/p-77: 승인/);
      expect(acts.find((a) => a.item === 'jobs:t')!.act).toMatch(/이어서 보냄/);
      await s.ap.tick(); await s.ap.tick();
      expect(s.created).toHaveLength(1);
      expect(s.requested).toHaveLength(0);
      expect((await s.ap.status()).dispatches).toBe(1);
    });

    it('거절이면 잡 0건, 교훈만 남기고 다음 틱에도 0건', async () => {
      const s = await setup([blockedRun()], { decided: [card('rejected')], reports });
      const acts = await s.ap.tick(); await s.ap.tick();
      expect(s.created).toHaveLength(0);
      expect(acts.find((a) => a.item === 'jobs:t')!.act).toMatch(/거절됨/);
      expect((await readMarks(s.root)).runs['jobs:t']!.note).toMatch(/거절/);
    });

    it('한도로 미루면 기록하지 않아 다음 틱에 다시 시도 (1건만)', async () => {
      const s = await setup([blockedRun()], { decided: [card('approved')], reports, state: { day: kstDay(NOW), dispatches: 99 } });
      await s.ap.tick();
      expect(s.created).toHaveLength(0);
      expect((await s.ap.status()).dispatches).toBe(99);
    });
  });

  it('room on the accounts raises the day\'s cap: 12 sent already, still sends', async () => {
    const r = () => [run({ id: 'jobs:b', name: 'b', path: '~/jobs/b', statusKind: 'blocked', status: 'BLOCKED: test 실패', reason: 'test 실패' })];
    const roomy = await setup(r(), { free: 30, state: { day: '2026-11-10', dispatches: AP_DAILY_CAP } });
    await roomy.ap.tick();
    expect(roomy.created).toHaveLength(1);
    expect((await roomy.ap.status()).dailyCap).toBe(24);
    const tight = await setup(r(), { free: 85, state: { day: '2026-11-10', dispatches: AP_DAILY_CAP } });
    await tight.ap.tick();
    expect(tight.created).toHaveLength(0);
  });

  it('stops launching at the daily cap', async () => {
    const s = await setup([run({ id: 'jobs:b', name: 'b', statusKind: 'blocked', status: 'BLOCKED: test 실패', reason: 'test 실패' })]);
    await fs.mkdir(path.join(s.root, 'autopilot'), { recursive: true });
    await fs.writeFile(path.join(s.root, 'autopilot', 'state.json'), JSON.stringify({ day: '2026-11-10', dispatches: AP_DAILY_CAP }));
    const acts = await s.ap.tick();
    expect(s.created).toHaveLength(0);
    expect(acts[0]!.result).toMatch(/하루 한도/);
  });

  it('a conflicting ai-msg branch: rebase aborted, fix job sent, its merge request taken off 정하실 일', async () => {
    const calls: string[] = [];
    const sh = (argv: string[]): Sh => {
      const c = argv.slice(3).join(' ');
      calls.push(`${argv[2]} ${c}`);
      if (c === 'worktree list --porcelain') return { code: 0, out: `worktree ${argv[2]}\nHEAD 1\nbranch refs/heads/main\n\nworktree /w/ai-msg-x\nHEAD 2\nbranch refs/heads/feat/x\n` };
      if (c.startsWith('rev-list --count')) return { code: 0, out: '3\n' };
      if (c.startsWith('rev-parse --abbrev-ref')) return { code: 0, out: 'main\n' };
      if (c.startsWith('rev-parse')) return { code: 0, out: 'abc123def456\n' };
      if (c.startsWith('status')) return { code: 0, out: '' };
      if (c === 'rebase main') return { code: 1, out: 'CONFLICT' };
      if (c.startsWith('diff --name-only')) return { code: 0, out: 'src/a.ts\nsrc/b.css\n' };
      return { code: 0, out: '' };
    };
    const wt = run({ id: 'wt:ai-msg-x', root: 'wt', name: 'ai-msg-x', path: '/w/ai-msg-x' });
    const s = await setup([wt], { sh, pending: [{ id: 'm1', title: '머지 대기: feat/x', detail: '워크트리: /w/ai-msg-x' }] });
    const acts = await s.ap.tick();
    expect(calls.some((c) => c.endsWith('rebase --abort'))).toBe(true);
    expect(calls.some((c) => c.includes('merge'))).toBe(false);
    expect(acts.find((a) => a.cls === 'done-unshipped')!.result).toMatch(/main 충돌: 파일 2개/);
    expect(s.created).toHaveLength(1);
    expect(s.created[0]!.cwd).toBe('/w/ai-msg-x');
    expect(s.created[0]!.brief).toMatch(/git rebase main/);
    expect((await readMarks(s.root)).approvals['m1']).toMatch(/수리 작업/);
    expect(s.decided).toEqual([]);
  });

  it('a clean ai-msg branch: tested, built, ff-merged, the hub restarted, its request closed', async () => {
    const calls: string[] = [];
    const sh = (argv: string[]): Sh => {
      calls.push(argv.join(' '));
      const c = argv.slice(3).join(' ');
      if (argv[0] === 'systemctl' && argv[2] === 'is-active') return { code: 0, out: 'active\n' };
      if (argv[0] !== 'git') return { code: 0, out: '' };
      if (c === 'worktree list --porcelain') return { code: 0, out: `worktree /w/ai-msg\nbranch refs/heads/main\n\nworktree /w/ai-msg-y\nbranch refs/heads/feat/y\n` };
      if (c.startsWith('rev-list --count')) return { code: 0, out: '2\n' };
      if (c.startsWith('rev-parse --abbrev-ref')) return { code: 0, out: 'main\n' };
      if (c.startsWith('rev-parse')) return { code: 0, out: 'fff000aaa111\n' };
      return { code: 0, out: '' };
    };
    const s = await setup([run({ id: 'wt:ai-msg-y', root: 'wt', name: 'ai-msg-y', path: '/w/ai-msg-y' })], { sh, pending: [{ id: 'm2', kind: 'pr-merge', title: '머지 대기: feat/y', git: { repo: '/w/ai-msg-y', head: 'feat/y', base: 'main' } }] });
    const ap = createAutopilot({ home: s.home, root: s.root, jobs: { list: async () => [run({ id: 'wt:ai-msg-y', root: 'wt', name: 'ai-msg-y', path: '/w/ai-msg-y' })], read: async () => ({ text: '' }) } as unknown as JobsService, approvals: { list: async () => ({ pending: [{ id: 'm2', kind: 'pr-merge', title: '머지 대기: feat/y', detail: '', git: { repo: '/w/ai-msg-y', head: 'feat/y', base: 'main' }, locked: null, hook: false }], decided: [] }), decide: async (id: string) => { s.decided.push(id); return {}; }, close: async (id: string) => { s.closed.push(id); return true; } } as unknown as ApprovalsService, now: () => NOW, sleep: async () => {}, sh: async (a) => sh(a), claudeCount: async () => 0, mergeFact: async () => null, aiMsg: '/w/ai-msg', wikiDir: path.join(s.home, 'wiki') });
    const acts = await ap.tick();
    expect(calls).toContain('git -C /w/ai-msg-y rebase main');
    expect(calls).toContain('npm test --silent -- --retry=2');
    expect(calls).toContain('npm run typecheck --silent');
    expect(calls.indexOf('npm run typecheck --silent')).toBeLessThan(calls.indexOf('git -C /w/ai-msg merge --ff-only feat/y'));
    expect(calls).toContain('git -C /w/ai-msg merge --ff-only feat/y');
    expect(calls).toContain('npm run build:server --silent');
    expect(calls.some((c) => /systemctl/.test(c))).toBe(false); // the restart goes through the deploy queue, never directly
    expect((await (await import('./deployQueue')).createDeployQueue({ dir: path.join(s.root, 'deploy-queue'), mainPid: async () => null, activity: async () => null, drainSignal: async () => {} }).pending())).toHaveLength(1);
    expect(calls.some((c) => / push/.test(c))).toBe(false);
    expect(acts.find((a) => a.cls === 'done-unshipped')!.ok).toBe(true);
    expect(s.closed).toEqual(['m2']);
    expect(s.decided).toEqual([]); // closed, never approved
  });

  it('F2: a branch name in the text never closes or approves a card; only a pr-merge for exactly that branch is closed', async () => {
    const sh = (argv: string[]): Sh => {
      const c = argv.slice(3).join(' ');
      if (c === 'worktree list --porcelain') return { code: 0, out: `worktree /w/ai-msg\nbranch refs/heads/main\n\nworktree /w/ai-msg-y\nbranch refs/heads/feat/y\n` };
      if (c.startsWith('rev-list --count')) return { code: 0, out: '0\n' }; // feat/y is already on main
      return { code: 0, out: '' };
    };
    const w = run({ id: 'wt:ai-msg-y', root: 'wt', name: 'ai-msg-y', path: '/w/ai-msg-y' });
    const s = await setup([w], { sh, pending: [
      { id: 'del', kind: 'generic', title: 'feat/y 브랜치 삭제', detail: 'feat/y 는 main 에 머지됨' },
      { id: 'push', kind: 'generic', title: 'push feat/y', detail: '' },
      { id: 'other', kind: 'pr-merge', title: '머지 대기: feat/y-followup', git: { repo: '/w/ai-msg-y', head: 'feat/y-followup', base: 'main' } },
      { id: 'text', kind: 'pr-merge', title: '머지 대기: feat/y 이후 작업', detail: 'feat/y 가 먼저 들어간 뒤' },
      { id: 'exact', kind: 'pr-merge', title: '머지 대기: feat/y', git: { repo: '/w/ai-msg-y', head: 'feat/y', base: 'main' } },
    ] });
    await s.ap.tick();
    expect(s.closed).toEqual(['exact']);
    expect(s.decided).toEqual([]);
  });
});

describe('autopilot ship lock', () => {
  describe('hold: 머지 금지 / 미리보기만 / 오너 승인 / WIP branches are not auto-merged', () => {
    const shFor = (calls: string[], subjects = 'fix: 평범한 수정') => (argv: string[]): Sh => {
      calls.push(argv.join(' '));
      const c = argv.slice(3).join(' ');
      if (argv[0] !== 'git') return { code: 0, out: '' };
      if (c === 'worktree list --porcelain') return { code: 0, out: `worktree /w/ai-msg\nbranch refs/heads/main\n\nworktree /w/ai-msg-h\nbranch refs/heads/feat/h\n` };
      if (c.startsWith('rev-list --count')) return { code: 0, out: '1\n' };
      if (c.startsWith('log --format=%s')) return { code: 0, out: `${subjects}\n` };
      if (c.startsWith('rev-parse --abbrev-ref')) return { code: 0, out: 'main\n' };
      if (c.startsWith('rev-parse')) return { code: 0, out: 'fff000aaa111\n' };
      return { code: 0, out: '' };
    };
    const wtRun = () => run({ id: 'wt:ai-msg-h', root: 'wt', name: 'ai-msg-h', path: '/w/ai-msg-h' });
    const merged = (calls: string[]) => calls.some((c) => c.includes('merge --ff-only') || c.endsWith('rebase main'));

    it('the incident: a REPORT that says BLOCKED / WIP / main 머지·배포 금지 is not merged, and asks the owner once', async () => {
      const calls: string[] = [];
      const s = await setup([wtRun()], { sh: shFor(calls), reports: { 'wt:ai-msg-h': 'STATUS: BLOCKED — 오너 승인 필요 (WIP)\nmain 머지·배포 금지' } });
      const acts = await s.ap.tick();
      expect(merged(calls)).toBe(false);
      expect(calls.some((c) => c.startsWith('npm'))).toBe(false);
      expect(s.requested).toEqual(['머지 승인 필요: feat/h']);
      expect(acts.find((a) => a.item === 'feat/h')!.act).toMatch(/머지 보류/);
      await s.ap.tick(); // the next tick files nothing more
      expect(s.requested).toHaveLength(1);
    });

    it('does not ask again when a 머지 승인 필요 card for the branch is already pending', async () => {
      const calls: string[] = [];
      const s = await setup([wtRun()], { sh: shFor(calls, 'WIP: 초안'), pending: [{ id: 'c9', kind: 'pr-merge', title: '머지 승인 필요: feat/h', detail: '' }] });
      await s.ap.tick();
      expect(merged(calls)).toBe(false);
      expect(s.requested).toEqual([]);
    });

    it('hold.json holds a branch whose texts say nothing; a branch not on it ships as before', async () => {
      await Promise.all([true, false].map(async (listed) => {
        const calls: string[] = [];
        const s = await setup([wtRun()], { sh: shFor(calls) });
        if (listed) { await fs.mkdir(path.join(s.root, 'autopilot'), { recursive: true }); await fs.writeFile(path.join(s.root, 'autopilot', 'hold.json'), JSON.stringify({ branches: { 'feat/h': '오너 승인 대기' } })); }
        await s.ap.tick();
        expect(calls.some((c) => c.endsWith('merge --ff-only feat/h'))).toBe(!listed);
        expect(s.requested).toEqual(listed ? ['머지 승인 필요: feat/h'] : []);
      }));
    });

    it('「머지 승인」 on the 개요: the hold moves to released (not deleted) and the next tick merges — only at the approved head', async () => {
      await Promise.all(['fff000aaa111', 'aaa000fff999'].map(async (head) => {
        const calls: string[] = [];
        const s = await setup([wtRun()], { sh: shFor(calls), reports: { 'wt:ai-msg-h': 'STATUS: DONE\n머지 금지 (오너 승인 후)' } });
        await fs.mkdir(path.join(s.root, 'autopilot'), { recursive: true });
        await fs.writeFile(path.join(s.root, 'autopilot', 'hold.json'), JSON.stringify({ note: 'keep', branches: { 'feat/h': '오너 승인 대기', 'feat/other': 'x' } }));
        const home = path.dirname(s.root);
        const rec = await releaseHold(home, 'feat/h', { by: 'owner(hub)', head, now: new Date('2026-11-15T05:00:00Z') });
        expect(rec).toMatchObject({ why: '오너 승인 대기', by: 'owner(hub)', head });
        const j = JSON.parse(await fs.readFile(path.join(s.root, 'autopilot', 'hold.json'), 'utf8'));
        expect(j).toMatchObject({ note: 'keep', branches: { 'feat/other': 'x' }, released: { 'feat/h': { why: '오너 승인 대기', head } } });
        expect(j.branches['feat/h']).toBeUndefined();
        expect(await readHold(home)).toEqual({ 'feat/other': 'x' });
        await s.ap.tick();
        // the sh fake answers every rev-parse with fff000aaa111: a release at another head is a stale approval
        expect(calls.some((c) => c.endsWith('merge --ff-only feat/h'))).toBe(head === 'fff000aaa111');
      }));
    });

    it('an ordinary branch (plain DONE, the rules footer in its brief) is still merged', async () => {
      const calls: string[] = [];
      const s = await setup([wtRun()], { sh: shFor(calls), reports: { 'wt:ai-msg-h': '고쳤다\nSTATUS: DONE' } });
      await s.ap.tick();
      expect(calls.some((c) => c.endsWith('merge --ff-only feat/h'))).toBe(true);
      expect(s.requested).toEqual([]);
    });

    it('holdMark: the owner words in BRIEF/REPORT, STATUS: BLOCKED, WIP in a subject; not the rules footer or "STATUS: DONE 또는 BLOCKED"', () => {
      for (const t of ['머지 금지', '배포 금지', '미리보기만', '오너 승인 필요', 'NEEDS_APPROVAL']) expect(holdMark({ report: `x ${t} y` })).not.toBeNull();
      expect(holdMark({ brief: '# 할 일\nmain 머지·배포 금지' })).toMatch(/배포 금지/); // the incident's own words
      expect(holdMark({ brief: '# 할 일\n미리보기만 한다' })).toMatch(/BRIEF/);
      expect(holdMark({ report: '요약\nSTATUS: BLOCKED — x' })).toMatch(/BLOCKED/);
      expect(holdMark({ subjects: 'a\nWIP: b' })).toMatch(/WIP/);
      expect(holdMark({ brief: '# 할 일\n<!-- rules -->\n## 작업 규칙 (MSG 다음 작업이 붙임)\n마지막 줄은 `STATUS: DONE` 또는 `STATUS: BLOCKED: <이유>`. 승인 없이 머지 금지, 오너 승인 필요', report: '끝\nSTATUS: DONE', subjects: 'fix: a' })).toBeNull();
      expect(holdMark({ report: 'STATUS: DONE\nshipped without 블록', subjects: 'swipe 개선' })).toBeNull();
    });
  });

  it('will not merge a branch whose files touch a trading area, whatever its brief said', async () => {
    const sh = (argv: string[]): Sh => {
      const c = argv.slice(3).join(' ');
      if (c === 'worktree list --porcelain') return { code: 0, out: `worktree ${argv[2]}\nbranch refs/heads/main\n\nworktree /w/ai-msg-q\nbranch refs/heads/feat/q\n` };
      if (c.startsWith('rev-list --count')) return { code: 0, out: '1\n' };
      if (c.startsWith('diff --name-only main...')) return { code: 0, out: 'src/ui/quant.ts\n' };
      return { code: 0, out: '' };
    };
    const s = await setup([run({ id: 'wt:ai-msg-q', root: 'wt', name: 'ai-msg-q', path: '/w/ai-msg-q' })], { sh });
    const acts = await s.ap.tick();
    expect(acts.find((a) => a.item === 'feat/q')!.cls).toBe('locked');
    expect(s.created).toHaveLength(0);
  });
});

/* ───────── jobs.ts: any work file moving is movement ───────── */

describe('jobs movedAt', () => {
  it('a worker writing run-opus-c.log, not run.log, is live, not stalled', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'apj-'));
    const dir = path.join(home, 'jobs', 'j1');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'BRIEF.md'), '# 조사\n');
    await fs.writeFile(path.join(dir, 'pid.txt'), '4242\n');
    await fs.writeFile(path.join(dir, 'run.log'), 'x');
    await fs.writeFile(path.join(dir, 'dev.log'), 'x');
    const old = new Date(Date.now() - 3 * 3600_000);
    for (const f of ['BRIEF.md', 'pid.txt', 'run.log']) await fs.utimes(path.join(dir, f), old, old);
    await fs.utimes(dir, old, old);
    const proc = vi.fn(async (pid: number): Promise<ProcInfo> => ({ pid, alive: true, startTime: '1', cwd: dir, cmdline: 'claude -p x', cgroup: '0::/user.slice/session-1.scope' }));
    const jobs = createJobs({ home, proc, msgRoot: path.join(home, '.msg') });
    // only the dev server log moved: still stalled
    expect((await jobs.get('jobs:j1')).stalled).toBe('quiet');
    await fs.writeFile(path.join(dir, 'run-opus-c.log'), 'working');
    const r = await jobs.get('jobs:j1');
    expect(r.stalled).toBeNull();
    expect(r.live).toBe(true);
  });
});

/* ───────── ship verdict, fix per 24h, the loop's number, quiet repeats, 정하실 일 tidy ───────── */

const SQLITE = '(node:9) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n(Use `node --trace-warnings ...` to show where the warning was created)';

describe('test verdict', () => {
  it('names the failing test files and tests, never a warning line', () => {
    const out = `${SQLITE}\n FAIL  src/a.test.ts > TurnRunner > writes the audit (retry x2)\n FAIL  src/a.test.ts > TurnRunner > writes the audit\n FAIL  src/b.test.ts [ src/b.test.ts ]\n Tests  1 failed | 4 passed`;
    expect(parseTestFailures(out)).toEqual([{ file: 'src/a.test.ts', name: 'TurnRunner > writes the audit' }, { file: 'src/b.test.ts', name: null }]);
    const w = testFailureWhy(1, out);
    expect(w.failed).toEqual(['src/a.test.ts › TurnRunner > writes the audit', 'src/b.test.ts']);
    expect(w.why).toBe('테스트 실패 2건: src/a.test.ts › TurnRunner > writes the audit; src/b.test.ts');
    expect(w.why).not.toMatch(/SQLite/i);
  });
  it('a nonzero exit with no failing test says so and drops the warnings from the tail', () => {
    const w = testFailureWhy(137, `${SQLITE}\nKilled`);
    expect(w.failed).toEqual([]);
    expect(w.why).toMatch(/종료 코드 137/);
    expect(w.why).toMatch(/Killed/);
    expect(w.why).not.toMatch(/SQLite|trace-warnings/);
  });
});

describe('autopilot ship: verdict, fix per 24h, the loop number', () => {
  const W = () => run({ id: 'wt:ai-msg-z', root: 'wt', name: 'ai-msg-z', path: '/w/ai-msg-z' });
  const shipSh = (test: { code: number; out: string }, head = 'abc123def456') => (argv: string[]): Sh => {
    const c = argv.slice(3).join(' ');
    if (argv[0] === 'npm' && argv[1] === 'test') return test;
    if (argv[0] !== 'git') return { code: 0, out: '' };
    if (c === 'worktree list --porcelain') return { code: 0, out: `worktree ${argv[2]}\nbranch refs/heads/main\n\nworktree /w/ai-msg-z\nbranch refs/heads/feat/z\n` };
    if (c.startsWith('rev-list --count')) return { code: 0, out: '2\n' };
    if (c.startsWith('rev-parse --abbrev-ref')) return { code: 0, out: 'main\n' };
    if (c.startsWith('rev-parse')) return { code: 0, out: `${head}\n` };
    return { code: 0, out: '' };
  };

  it('passes on exit code 0 even with SQLite warnings and a FAIL-looking log line; counts one auto merge', async () => {
    const s = await setup([W()], { sh: shipSh({ code: 0, out: `${SQLITE}\n FAIL  x.test.ts > a log line, not a result\n Tests  5 passed (5)` }) });
    const acts = await s.ap.tick();
    expect(acts.find((a) => a.cls === 'done-unshipped')!.ok).toBe(true);
    expect(s.created).toHaveLength(0);
    expect(JSON.parse(await fs.readFile(path.join(s.root, 'autopilot', 'metrics.json'), 'utf8'))).toMatchObject({ windowHours: 24, merged: 1, blocked: 0 });
    expect((await s.ap.status()).loop.merged).toBe(1);
  });

  it('blocks on a nonzero exit, records the failing names, and hands them to the fix job', async () => {
    const out = `${SQLITE}\n FAIL  src/a.test.ts > TurnRunner > writes the audit\n FAIL  src/b.test.ts > b > works`;
    const s = await setup([W()], { sh: shipSh({ code: 1, out }) });
    const acts = await s.ap.tick();
    const ship = acts.find((a) => a.cls === 'done-unshipped')!;
    expect(ship.ok).toBe(false);
    expect(ship.result).toBe('테스트 실패 2건: src/a.test.ts › TurnRunner > writes the audit; src/b.test.ts › b > works');
    expect(s.created).toHaveLength(1);
    expect(s.created[0]!.brief).toMatch(/src\/a\.test\.ts › TurnRunner > writes the audit/);
    expect(s.created[0]!.brief).not.toMatch(/SQLite/i);
    const st = await s.ap.status();
    expect(st.ship['feat/z']!.failed).toEqual(['src/a.test.ts › TurnRunner > writes the audit', 'src/b.test.ts › b > works']);
    expect(st.loop).toMatchObject({ merged: 0, blocked: 1, fixJobs: 1 });
  });

  it('a blocked branch gets one fix job per 24 hours, not one per rebase', async () => {
    const test = { code: 1, out: ' FAIL  src/a.test.ts > a > b' };
    const recent = { 'branch:feat/z@aaaaaaaaaaaa': { run: 'jobs:old-fix', at: iso(NOW - 2 * 60 * MIN) } };
    const s = await setup([W()], { sh: shipSh(test, 'bbbbbbbbbbbb'), state: { day: '2026-11-10', fixes: recent } });
    const acts = await s.ap.tick();
    expect(s.created).toHaveLength(0); // the head changed (rebase) but the branch already has a fix from 2 h ago
    expect(acts.some((a) => a.act === '수리 작업 (이미 보냄)')).toBe(true);
    const old = { 'branch:feat/z@aaaaaaaaaaaa': { run: 'jobs:old-fix', at: iso(NOW - 25 * 60 * MIN) } };
    const s2 = await setup([W()], { sh: shipSh(test, 'bbbbbbbbbbbb'), state: { day: '2026-11-10', fixes: old } });
    await s2.ap.tick();
    expect(s2.created).toHaveLength(1); // 25 h later, one more
  });

  it('recentBranchFix reads only that branch inside the window; loopMetrics counts real merges only', () => {
    const fixes = { 'branch:feat/z@abc123': { run: 'r1', at: iso(NOW - 3 * 60 * MIN) }, 'branch:feat/zz@abc123': { run: 'r2', at: iso(NOW - MIN) }, 'branch:feat/z@def456': { run: 'r3', at: iso(NOW - 40 * 60 * MIN) } };
    expect(recentBranchFix(fixes, 'feat/z', NOW)?.run).toBe('r1');
    expect(recentBranchFix(fixes, 'feat/q', NOW)).toBeNull();
    const ev = (at: number, branch: string, result: 'merged' | 'blocked') => ({ at: iso(at), branch, head: '1', result, why: '' });
    const events = [ev(NOW - 2 * 60 * MIN, 'a', 'merged'), ev(NOW - 20 * 60 * MIN, 'b', 'merged'), ev(NOW - 3 * 60 * MIN, 'c', 'blocked'), ev(NOW - 2 * 60 * MIN, 'c', 'merged'), ev(NOW - 5 * 60 * MIN, 'd', 'blocked')];
    expect(loopMetrics({ events, fixes }, NOW)).toMatchObject({ merged: 3, blocked: 1, fixJobs: 2 });
  });
});

describe('autopilot: the same classification is not logged twice', () => {
  it('a locked run with the same reason is logged once, and again when the reason changes', async () => {
    const lockedRun = (locked: string) => run({ alive: true, stalled: 'reported', locked, pids: [{ pid: 50, alive: true, source: 'pidfile', file: 'a.pid', stoppable: false, why: null }] });
    const s = await setup([lockedRun('keys')]);
    expect((await s.ap.tick()).filter((a) => a.cls === 'locked')).toHaveLength(1);
    expect((await s.ap.tick()).filter((a) => a.cls === 'locked')).toHaveLength(0);
    const s2 = await setup([lockedRun('live trading')], { state: JSON.parse(await fs.readFile(path.join(s.root, 'autopilot', 'state.json'), 'utf8')) });
    expect((await s2.ap.tick()).filter((a) => a.cls === 'locked')).toHaveLength(1);
  });

  it('a leftover process of a service unit is one line on the run, then silence', async () => {
    const svc = alive(70, { cgroup: '0::/user.slice/user-1000.slice/user@1000.service/app.slice/ai-msg.service' });
    const r = run({ alive: true, stalled: 'reported', pids: [{ pid: 70, alive: true, source: 'msg', file: '', stoppable: true, why: null }] });
    const s = await setup([r], { proc: () => svc });
    const first = await s.ap.tick();
    expect(first.filter((a) => a.cls === 'leftover')).toHaveLength(1);
    expect(first.find((a) => a.cls === 'leftover')!.result).toMatch(/서비스 몫/);
    expect((await readMarks(s.root)).runs['jobs:x']!.note).toMatch(/서비스 유닛 소속 프로세스 1개/);
    expect((await s.ap.tick()).filter((a) => a.cls === 'leftover')).toHaveLength(0);
    expect(s.killed).toEqual([]);
  });
});

describe('정하실 일 tidy', () => {
  const card = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: 'c', from: 'msg-autopilot', mode: 'msg', kind: 'generic', title: '정하실 일: x', detail: '', links: [], createdAt: iso(NOW), locked: null, hook: false, ...o } as ApprovalItem);
  const facts = (o: Partial<TidyFacts> = {}): TidyFacts => ({ merged: async () => false, commits: async () => ({ known: [], inBase: [] }), runs: [], replacedBy: supersededBy, aiMsg: '~/ai-msg', ...o });

  it('closes what the disk answers: job DONE, a later run of the same topic, a branch or commit already on main', async () => {
    const done = run({ id: 'jobs:j-done', name: 'j-done', title: '끝난 작업' });
    const blocked = run({ id: 'jobs:20261110-2-2-watch-all-tokens-1109', name: '20261110-2-2-watch-all-tokens-1109', title: '토큰 감시', statusKind: 'blocked', endedAt: iso(NOW - 300 * MIN) });
    const later = run({ id: 'jobs:1111-watch-all-tokens', name: '1111-watch-all-tokens', title: '토큰 감시 다시', endedAt: iso(NOW - 100 * MIN) });
    const v = await tidyVerdicts([
      card({ id: 'a', key: 'msg-autopilot:owner:jobs:j-done' }),
      card({ id: 'b', key: 'msg-autopilot:owner:jobs:20261110-2-2-watch-all-tokens-1109' }),
      card({ id: 'c', key: 'msg-autopilot:owner:branch:feat/q' }),
      card({ id: 'd', from: 'ops', title: 'Merge fix/k @ cab553152', git: { repo: '/r', head: 'fix/k', base: 'main' } }),
      card({ id: 'e', from: 'ops', title: 'Merge fix/m', git: { repo: '/r', head: 'fix/m', base: 'main' } }),
    ], facts({
      runs: [done, blocked, later],
      merged: async (g) => g.head === 'feat/q',
      commits: async (_r, shas) => ({ known: shas, inBase: shas.filter((s) => s === 'cab553152') }),
    }));
    expect([...v.keys()]).toEqual(['a', 'b', 'c', 'd']);
    expect(v.get('a')).toMatch(/DONE/);
    expect(v.get('b')).toMatch(/1111-watch-all-tokens/);
    expect(v.get('c')).toMatch(/feat\/q 는 이미 main/);
    expect(v.get('d')).toMatch(/후속 커밋이 main 에 있음: cab553152/);
  });

  it('keeps what only the owner can answer: locked, no fact, a short topic, an unmerged commit', async () => {
    const blocked = run({ id: 'jobs:20261110-2-2-nexus-18', name: '20261110-2-2-nexus-18', title: '넥서스 열여덟', statusKind: 'blocked', endedAt: iso(NOW - 300 * MIN) });
    const other = run({ id: 'jobs:20261114-nexus-2', name: '20261114-nexus-2', title: '넥서스 둘', endedAt: iso(NOW - 10 * MIN) });
    const v = await tidyVerdicts([
      card({ id: 'k1', key: 'msg-autopilot:owner:jobs:20261110-2-2-nexus-18' }),
      card({ id: 'k2', key: 'msg-autopilot:owner:jobs:nope' }),
      card({ id: 'k3', from: 'ops', title: '결제 승인 요청', detail: '키 교체' }),
      card({ id: 'k4', from: 'ops', title: 'Merge fix/k @ cab553152', git: { repo: '/r', head: 'fix/k', base: 'main' } }),
      card({ id: 'k5', key: 'msg-autopilot:owner:jobs:j-done', locked: 'QUANT' }),
    ], facts({ runs: [blocked, other, run({ id: 'jobs:j-done', name: 'j-done', title: '끝난 작업' })], commits: async (_r, shas) => ({ known: shas, inBase: [] }) }));
    expect([...v.keys()]).toEqual([]);
  });

  it('shasIn takes commits, not words; topicOf drops date and counter tokens', () => {
    expect(shasIn('commits e170e73,30eb68d and deadbeef, defaced, 1234567')).toEqual(['e170e73', '30eb68d']);
    expect(topicOf('20261110-2-2-watch-all-tokens-20261109')).toBe('watch-all-tokens');
  });

  it('the tick closes them as superseded, never approved; a dry run only says so; the list shrinks by exactly those', async () => {
    const pending = [{ id: 'own1', from: 'msg-autopilot', title: '정하실 일: j', key: 'msg-autopilot:owner:jobs:j-done' }, { id: 'keep', from: 'ops', title: '결제 필요' }];
    const s = await setup([run({ id: 'jobs:j-done', name: 'j-done' })], { pending });
    const dry = await s.ap.tick({ dry: true });
    expect(dry.find((a) => a.item === 'own1')!.act).toMatch(/예정/);
    expect(s.closed).toEqual([]);
    const acts = await s.ap.tick();
    expect(acts.find((a) => a.item === 'own1')!.cls).toBe('approval');
    expect(s.closed).toEqual(['own1']);
    expect(s.decided).toEqual([]);
    const t = await s.ap.tidy({ dry: true });
    expect(t.closed.length + t.kept.length).toBe(pending.length); // closed + kept is the whole list: the count and the list agree
  });
});

/* ───────── 자동 승인 (owner 2026-11-16) ───────── */

describe('autopilot 자동 승인', () => {
  const safe = { id: 'ok1', title: '개요 문구 고치기', autoOk: '디자인·문구 고치기' };

  it('a safe card: one job carries it, then it is approved by msg-auto; the next tick sends nothing more', async () => {
    const s = await setup([], { pending: [safe] });
    const acts = await s.ap.tick();
    expect(s.created).toHaveLength(1);
    expect(s.created[0]!.title).toMatch(/^자동 처리:/);
    expect(s.created[0]!.brief).toMatch(/ok1/);
    expect(s.decided).toEqual(['ok1']);
    expect(acts.find((a) => a.item === 'ok1')!.act).toMatch(/자동 승인/);
    await s.ap.tick();
    expect(s.created).toHaveLength(1);
  });

  it('one job a tick: two safe cards, one now, one next tick', async () => {
    const s = await setup([], { pending: [safe, { ...safe, id: 'ok2', title: '버튼 라벨 고치기' }] });
    await s.ap.tick();
    expect(s.created).toHaveLength(1);
    await s.ap.tick();
    expect(s.created).toHaveLength(2);
    expect(s.decided).toEqual(['ok1', 'ok2']);
  });

  it('a card autopilot itself handed to the owner is not approved again (no 자동 처리 → 막힘 → 정하실 일 → 자동 처리 loop)', async () => {
    const handed = { ...safe, id: 'own-x', title: '정하실 일: 자동 처리: X 팁 1116 머지', key: 'msg-autopilot:owner:jobs:20261116-x-1116' };
    const nested = { ...safe, id: 'own-y', title: '정하실 일: 자동 처리: 브롤 r12 머지' };
    const s = await setup([], { pending: [handed, nested] });
    await s.ap.tick();
    await s.ap.tick();
    expect(s.created).toHaveLength(0);
    expect(s.decided).toEqual([]);
    const owner = (await readMarks(s.root)).owner!;
    expect(owner['own-x']).toBe('자동 처리로 안 풀려 오너에게 넘긴 일');
    expect(owner['own-y']).toBe('자동 처리로 안 풀려 오너에게 넘긴 일');
    const plain = await setup([], { pending: [{ ...safe, title: '개요 머지' }] });
    await plain.ap.tick();
    expect(plain.decided).toEqual(['ok1']);
  });

  it('the switch off: nothing approved, nothing sent', async () => {
    const s = await setup([], { pending: [safe] });
    await fs.mkdir(s.root, { recursive: true });
    await fs.writeFile(path.join(s.root, 'auto-approve.json'), '{ "auto_approve": "off" }');
    await s.ap.tick();
    expect(s.created).toHaveLength(0);
    expect(s.decided).toEqual([]);
  });

  it('read again before acting: a card whose text is the owner\'s is not approved even if marked autoOk', async () => {
    const s = await setup([], { pending: [{ ...safe, title: '입금 주소 문구 고치기' }, { ...safe, id: 'h1', title: '개요 문구', locked: 'mode quant' }] });
    await s.ap.tick();
    expect(s.decided).toEqual([]);
    expect(s.created).toHaveLength(0);
    expect((await readMarks(s.root)).owner!['ok1']).toBe('실거래·주문·돈');
  });

  it('a card a BLOCKED job waits on: approved, no new job here (승인 후 이어서 continues that job)', async () => {
    const blocked = run({ id: 'jobs:t', name: 't', path: '~/jobs/t', title: '문구', statusKind: 'blocked', status: 'BLOCKED: 승인 대기', reason: '승인 대기' });
    const s = await setup([blocked], { pending: [safe], reports: { 'jobs:t': 'STATUS: BLOCKED\n승인 대기: ok1\n' } });
    await s.ap.tick();
    expect(s.decided).toEqual(['ok1']);
    expect(s.created.filter((c) => /^자동 처리/.test(c.title ?? ''))).toHaveLength(0);
  });

  it('a card for an ai-msg branch is the ship loop\'s: no second job for it', async () => {
    const s = await setup([], { pending: [{ id: 'b1', from: 'msg-boss', title: '머지 대기 4.1시간: grok/x', autoOk: '머지 (테스트·빌드 통과 후)', git: { repo: '~/ai-msg-covers-r9', head: 'grok/x', base: 'main' } }] });
    await s.ap.tick();
    expect(s.created).toHaveLength(0);
    expect(s.decided).toEqual([]);
  });

  it('a dry run only says what it would do', async () => {
    const s = await setup([], { pending: [safe] });
    const acts = await s.ap.tick({ dry: true });
    expect(s.created).toHaveLength(0);
    expect(s.decided).toEqual([]);
    expect(acts.find((a) => a.item === 'ok1')!.act).toMatch(/예정/);
  });

  describe('a mark-held ai-msg branch with its 「머지 승인 필요」 card', () => {
    const shFor = (calls: string[], files: string, ahead = '1') => (argv: string[]): Sh => {
      calls.push(argv.join(' '));
      const c = argv.slice(3).join(' ');
      if (argv[0] === 'systemctl' && argv[2] === 'is-active') return { code: 0, out: 'active\n' };
      if (argv[0] !== 'git') return { code: 0, out: '' };
      if (c === 'worktree list --porcelain') return { code: 0, out: `worktree /w/ai-msg\nbranch refs/heads/main\n\nworktree /w/ai-msg-h\nbranch refs/heads/feat/h\n` };
      if (c.startsWith('rev-list --count')) return { code: 0, out: `${ahead}\n` };
      if (c.startsWith('log --format=%s')) return { code: 0, out: 'fix: 개요 줄바꿈\n' };
      if (c.startsWith('diff --name-only')) return { code: 0, out: `${files}\n` };
      if (c.startsWith('rev-parse --abbrev-ref')) return { code: 0, out: 'main\n' };
      if (c.startsWith('rev-parse')) return { code: 0, out: 'fff000aaa111\n' };
      return { code: 0, out: '' };
    };
    const card = { id: 'c9', from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: feat/h', detail: 'msg-autopilot: feat/h 는 BRIEF "오너 승인" 라 자동 머지하지 않습니다.', autoOk: '머지 (테스트·빌드 통과 후)' };
    const wt = run({ id: 'wt:ai-msg-h', root: 'wt', name: 'ai-msg-h', path: '/w/ai-msg-h', title: '개요 줄바꿈' });
    const mk = async (files: string, calls: string[], more: Record<string, unknown>[] = [], ahead = '1') => {
      const s = await setup([wt], {});
      const decided: string[] = [];
      const results: string[] = [];
      const closed: string[] = [];
      const ap = createAutopilot({ home: s.home, root: s.root, jobs: { list: async () => [wt], read: async (_id: string, what: string) => ({ text: what === 'brief' ? '# 개요 줄바꿈\n머지는 오너 승인 후' : '' }) } as unknown as JobsService, approvals: { list: async () => ({ pending: [{ links: [], createdAt: iso(NOW), mode: 'msg', locked: null, hook: false, ...card }, ...more], decided: [] }), decide: async (id: string, _s: string, _n: string, by: string) => { decided.push(`${id}:${by}`); return {}; }, close: async (id: string) => { closed.push(id); return true; }, request: async () => 'req', setResult: async (id: string, r: string) => { results.push(`${id}:${r}`); } } as unknown as ApprovalsService, now: () => NOW, sleep: async () => {}, sh: async (a) => shFor(calls, files, ahead)(a), claudeCount: async () => 0, mergeFact: async () => null, aiMsg: '/w/ai-msg', wikiDir: path.join(s.home, 'wiki') });
      return { s, ap, decided, results, closed };
    };
    const other = (id: string, title: string, repo: string, head: string) => ({ id, title, detail: '', links: [], createdAt: iso(NOW), mode: 'msg', locked: null, hook: false, from: 'msg-boss', kind: 'generic', git: { repo, head }, autoOk: '머지 (테스트·빌드 통과 후)' });

    it('safe files: shipped through test → build → ff, the card approved by msg-auto with a result; hold.json untouched', async () => {
      const calls: string[] = [];
      const { s, ap, decided, results } = await mk('src/ui/hub/Glance.tsx', calls);
      await ap.tick();
      expect(calls).toContain('npm test --silent -- --retry=2');
      expect(calls).toContain('git -C /w/ai-msg merge --ff-only feat/h');
      expect(decided).toEqual(['c9:msg-auto']);
      expect(results[0]).toMatch(/^c9:main 에 머지/);
      expect(await fs.stat(path.join(s.home, '.msg', 'autopilot', 'hold.json')).catch(() => null)).toBeNull();
    });

    it('a diff that touches the approval rules stays held and the owner\'s', async () => {
      const calls: string[] = [];
      const { s, ap, decided } = await mk('src/ui/hub/Glance.tsx\nsrc/server/hub/controls/guard.ts', calls);
      await ap.tick();
      expect(calls.some((c) => c.includes('merge --ff-only'))).toBe(false);
      expect(decided).toEqual([]);
      expect((await readMarks(s.root)).owner!['c9']).toBe('자동 승인·잠금 규칙 자체를 바꿈');
    });

    it('another open card about the branch that is the owner\'s keeps the merge the owner\'s', async () => {
      const calls: string[] = [];
      const { s, ap, decided } = await mk('src/ui/hub/Glance.tsx', calls, [{ id: 'o2', title: 'Merge+deploy feat/h', detail: '입금 화면 바꿈', links: [], createdAt: iso(NOW), mode: 'msg', locked: null, hook: false, from: 'bot', kind: 'generic' }]);
      await ap.tick();
      expect(calls.some((c) => c.includes('merge --ff-only'))).toBe(false);
      expect(decided).toEqual([]);
      expect((await readMarks(s.root)).owner!['c9']).toBe('같은 브랜치의 다른 카드: 실거래·주문·돈');
    });

    it('an owner diff makes every auto card for the branch the owner\'s, not only the 머지 승인 필요 one', async () => {
      const calls: string[] = [];
      const { s, ap } = await mk('src/ui/hub/Glance.tsx\nsrc/server/hub/controls/guard.ts', calls, [other('b1', '머지 대기 4.1시간: feat/h', '/w/ai-msg-h', 'feat/h')]);
      await ap.tick();
      expect((await readMarks(s.root)).owner).toMatchObject({ c9: '자동 승인·잠금 규칙 자체를 바꿈', b1: '자동 승인·잠금 규칙 자체를 바꿈' });
    });

    it('a branch already on main: its 머지 승인 필요 card is closed (not approved), nothing ships', async () => {
      const calls: string[] = [];
      const { ap, decided, closed } = await mk('src/ui/hub/Glance.tsx', calls, [], '0');
      await ap.tick();
      expect(closed).toEqual(['c9']);
      expect(decided).toEqual([]);
      expect(calls.some((c) => c.includes('merge --ff-only'))).toBe(false);
    });

    it('an ai-msg auto card the ship loop never reaches (no worktree) is the owner\'s with a reason, never left 대기', async () => {
      const calls: string[] = [];
      const { s, ap, decided } = await mk('src/ui/hub/Glance.tsx', calls, [other('g1', 'Merge feat/gone', '/w/ai-msg', 'feat/gone')]);
      await ap.tick();
      expect(decided).toEqual(['c9:msg-auto']);
      expect((await readMarks(s.root)).owner!['g1']).toBe('MSG 배포 루프가 맡지 않은 브랜치 (작업 폴더·끝난 기록이 없거나 잠김)');
    });

    it('a held branch (보류 mark): its auto cards are the owner\'s with the hold, not left 자동 승인 대기', async () => {
      const calls: string[] = [];
      const { s, ap, decided } = await mk('src/ui/hub/Glance.tsx', calls, [other('b1', '머지 대기 4.5시간: feat/h', '/w/ai-msg-h', 'feat/h')]);
      await fs.mkdir(path.join(s.root, 'autopilot'), { recursive: true });
      await fs.writeFile(path.join(s.root, 'autopilot', 'hold.json'), JSON.stringify({ branches: { 'feat/h': '오너 승인 대기' } }));
      await ap.tick();
      expect(decided).toEqual([]);
      const m = await readMarks(s.root);
      expect(m.approvals['b1']).toMatch(/보류 —/);
      expect(m.owner!['b1']).toMatch(/^MSG 배포 루프가 보류함 \(/);
    });

    it('the switch off: held as before', async () => {
      const calls: string[] = [];
      const { s, ap, decided } = await mk('src/ui/hub/Glance.tsx', calls);
      await fs.mkdir(s.root, { recursive: true });
      await fs.writeFile(path.join(s.root, 'auto-approve.json'), 'auto_approve: off');
      await ap.tick();
      expect(calls.some((c) => c.includes('merge --ff-only'))).toBe(false);
      expect(decided).toEqual([]);
    });
  });
});

describe('waitsOnLiveProcess (x-1116 chain, 2026-11-16)', () => {
  const x1116 = 'STATUS: BLOCKED: 오늘 produce(PID 1719855)가 flock 을 쥐고 있어 머지 보류 — 오너 조치 필요 없음, automerge.sh(PID 3822892)가 produce 종료 후 머지';
  const x1116b = '결론: 추가 승인 없이 기존 automerge.sh가 배치 종료 후 머지·운영 테스트를 수행하도록 유지했습니다.\nproduce PID 1719855 및 기존 automerge PID 3822892 생존.';
  it('waits while a named process lives and the report says no owner step is needed', async () => {
    expect(await waitsOnLiveProcess(x1116, async (p) => p === 3822892)).toBe(3822892);
    expect(await waitsOnLiveProcess(x1116b, async (p) => p === 1719855)).toBe(1719855);
  });
  it('the old path once the processes are gone', async () => {
    expect(await waitsOnLiveProcess(x1116, async () => false)).toBeNull();
  });
  it('a report that waits on the owner is never held back', async () => {
    expect(await waitsOnLiveProcess('STATUS: BLOCKED — 오너: 실거래 켜기 승인 필요 (PID 4242 대기 중)', async () => true)).toBeNull();
    expect(await waitsOnLiveProcess('PID 4242 가 끝나면 머지', async () => true)).toBeNull();
  });
});

/* ───────── dead runs: ended with no report ───────── */

describe('dead runs', () => {
  const dead = (o: Partial<RunItem> = {}) => run({ id: 'jobs:d', name: 'd', path: '~/jobs/d', status: null as unknown as string, statusKind: 'none', hasReport: false, account: 'a', endedAt: iso(NOW - 60 * MIN), movedAt: iso(NOW - 60 * MIN), ...o });

  it('reads the cause from the log tail', () => {
    expect(deadCause('... Claude usage limit reached|1700000000')).toBe('limit');
    expect(deadCause('Error: command timed out after 3600s')).toBe('timeout');
    expect(deadCause('API Error: 401 unauthorized')).toBe('auth');
    expect(deadCause('')).toBe('unknown');
  });

  it('counts only MSG jobs of its own, 20 min to 36 h after they ended', () => {
    expect(deadRun(dead(), NOW)).toBe(true);
    expect(deadRun(dead({ endedAt: iso(NOW - 5 * MIN) }), NOW)).toBe(false);
    expect(deadRun(dead({ endedAt: iso(NOW - 40 * 60 * MIN) }), NOW)).toBe(false);
    expect(deadRun(dead({ launchedByMsg: false }), NOW)).toBe(false);
    expect(deadRun(dead({ loop: { kind: 'x' } as unknown as RunItem['loop'] }), NOW)).toBe(false);
    expect(deadRun(dead({ hasReport: true, statusKind: 'done' }), NOW)).toBe(false);
    expect(deadRun(dead({ alive: true }), NOW)).toBe(false);
  });

  it('keeps a repair reserve that new work cannot spend', () => {
    expect(repairReserve(12)).toBe(4);
    expect(repairReserve(24)).toBe(6);
    expect(capReason('new', 7, 12)).toBeNull();
    expect(capReason('new', 8, 12)).toMatch(/수리·재시도 몫/);
    expect(capReason('repair', 9, 12)).toBeNull();
    expect(capReason('repair', 10, 12)).toMatch(/재개 몫/);
    expect(capReason('resume', 11, 12)).toBeNull();
    expect(capReason('repair', 12, 12)).toMatch(/다 씀/);
    // three tiers at the live cap of 24: new < 18, fix < 22, resume < 24
    expect(capReason('new', 17, 24)).toBeNull();
    expect(capReason('new', 18, 24)).toMatch(/수리·재시도 몫/);
    expect(capReason('repair', 21, 24)).toBeNull();
    expect(capReason('repair', 22, 24)).toMatch(/멈춘 작업 재개 몫/);
    expect(capReason('resume', 23, 24)).toBeNull();
    expect(capReason('resume', 24, 24)).toMatch(/다 씀/);
    // 2026-11-23 16:48 KST (07:48Z) → the cap starts again at 2026-11-24 00:00 KST
    expect(nextKstMidnight(Date.parse('2026-11-23T07:48:00Z'))).toBe('2026-11-23T15:00:00.000Z');
    expect(nextKstMidnight(Date.parse('2026-11-23T15:00:00Z'))).toBe('2026-11-24T15:00:00.000Z');
    expect(deadToday({ x: { cause: 'limit', runs: [], retriedAt: iso(NOW), at: iso(NOW) }, y: { cause: 'limit', runs: [], retriedAt: iso(NOW - 3 * 86400_000), at: iso(NOW) } }, kstDay(NOW))).toBe(1);
  });

  it('retries once on another account, excluding the one that failed', async () => {
    const asked: (string[] | undefined)[] = [];
    const s = await setup([dead()], { reports: { 'jobs:d': 'usage limit reached' }, pick: async (x) => { asked.push(x?.exclude); return { account: 'b', weeklyPct: 20, ok: true }; } });
    const acts = await s.ap.tick();
    expect(s.reruns).toHaveLength(1);
    expect(s.reruns[0]).toMatchObject({ id: 'jobs:d', exclude: ['a'] });
    expect(s.reruns[0]!.note).toMatch(/RETRY/);
    expect(asked).toContainEqual(['a']);
    expect(acts.find((a) => a.item === 'jobs:d')).toMatchObject({ ok: true });
    const st = JSON.parse(await fs.readFile(path.join(s.root, 'autopilot', 'state.json'), 'utf8'));
    expect(st.dead['jobs:d']).toMatchObject({ cause: 'limit', retry: 'jobs:d-r' });
    const stages = JSON.parse(await fs.readFile(path.join(s.root, 'autopilot', 'stages.json'), 'utf8'));
    expect(stages.stages.dead.ok).toBe(1);
    expect(stages.dead.retriedToday).toBe(1);
    // the next tick does not retry the same run again
    await s.ap.tick();
    expect(s.reruns).toHaveLength(1);
  });

  it('files one 확인 필요 card when the retry died too, and never a third run', async () => {
    const retry = dead({ id: 'jobs:d-r', name: 'd-r', path: '~/jobs/d-r', account: 'b' });
    const state = { day: kstDay(NOW), dispatches: 1, chains: {}, resumeOf: { 'jobs:d-r': 'jobs:d' }, fixes: {}, ship: {}, events: [], seen: {}, filed: {}, resumed: {}, killed: {}, dead: { 'jobs:d': { cause: 'limit', runs: ['jobs:d'], retriedAt: iso(NOW - 2 * 60 * MIN), retry: 'jobs:d-r', at: iso(NOW - 2 * 60 * MIN) } } };
    const s = await setup([dead({ endedAt: iso(NOW - 3 * 60 * MIN) }), retry], { state, pick: async () => ({ account: 'a', weeklyPct: 20, ok: true }) });
    await s.ap.tick();
    expect(s.reruns).toHaveLength(0);
    expect(s.requested.filter((t) => /^확인 필요/.test(t))).toHaveLength(1);
    await s.ap.tick();
    expect(s.requested.filter((t) => /^확인 필요/.test(t))).toHaveLength(1);
  });

  it('waits when the other account is near its weekly limit, or the day’s retries are used', async () => {
    const s = await setup([dead()], { pick: async () => ({ account: 'b', weeklyPct: 91, ok: true }) });
    const acts = await s.ap.tick();
    expect(s.reruns).toHaveLength(0);
    expect(acts.find((a) => a.item === 'jobs:d')!.result).toMatch(/주간 91%/);
    const used = Object.fromEntries(Array.from({ length: AP_DEAD_DAILY }, (_, i) => [`jobs:o${i}`, { cause: 'limit', runs: [`jobs:o${i}`], retriedAt: iso(NOW - MIN), retry: `jobs:o${i}-r`, at: iso(NOW - MIN) }]));
    const s2 = await setup([dead()], { state: { day: kstDay(NOW), dispatches: 0, chains: {}, resumeOf: {}, fixes: {}, ship: {}, events: [], seen: {}, filed: {}, resumed: {}, killed: {}, dead: used }, pick: async () => ({ account: 'b', weeklyPct: 10, ok: true }) });
    const acts2 = await s2.ap.tick();
    expect(s2.reruns).toHaveLength(0);
    expect(acts2.find((a) => a.item === 'jobs:d')!.result).toMatch(/오늘 재시도/);
  });

  it('tallies the day by stage', () => {
    const t = tallyStages({ dead: { ok: 1, held: 0 } }, [{ item: 'x', cls: 'other', act: '보고 없이 끝남 → 재시도', result: '', ok: true }, { item: 'y', cls: 'stalled', act: '종료 후 재개', result: '미룸', ok: false }]);
    expect(t).toEqual({ dead: { ok: 2, held: 0 }, stalled: { ok: 0, held: 1 } });
    const v = stagesView({ day: kstDay(NOW), dispatches: 3, stages: t } as never, 12, iso(NOW));
    expect(v).toMatchObject({ cap: 12, reserve: 4, dispatches: 3, dead: { retriedToday: 0 } });
  });
});
