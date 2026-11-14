import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieValueFor } from '../auth';
import { createRequestHandler } from '../http';
import { SessionIndex } from '../sessions/SessionIndex';
import { UsageService } from '../usage/UsageService';
import { rootsOf, testRegistry } from '../../shared/accounts.testkit';
import { csrfFor } from './controls/http';
import { autopilotOf, clean, createOrgService, lessonsOf, liveOrgActRunner, ORG_ACT_DRAIN_MS, ORG_ACT_KILL_GRACE_MS, ORG_ACT_MSG, ORG_ACT_PATH, ORG_ACT_TIMEOUT_MS, OrgActError, orgActArgv, orgActResultOf } from './org';

let root = '';
afterEach(async () => { if (root) await fs.rm(root, { recursive: true, force: true }); root = ''; });
const put = async (rel: string, body: string) => { const f = path.join(root, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, body); };

describe('org state reader', () => {
  it('is not linked when the org has no state snapshot', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'org-'));
    expect(await createOrgService(path.join(root, 'none')).get()).toMatchObject({ linked: false, plan: null, grades: null });
    await put('state.json', '{ torn');
    expect((await createOrgService(root).get()).linked).toBe(false);
  });

  it('reads plan, queue, grades and lessons, and leaves out what is missing', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'org-'));
    await put('state.json', JSON.stringify({ v: 1, date: '2026-11-06', updated_at: '2026-11-06T22:40:00+09:00', budgets: { max_concurrent: 3, max_jobs_per_day: 8, jobs_started_today: 1 } }));
    await put('plan/2026-11-06.json', JSON.stringify({ date: '2026-11-06', generated_at: '2026-11-06T22:33:10+09:00', engine: 'script', summary: '오늘 1건.', items: [{ goal: '최근 3일 ~/jobs/*/REPORT.md 의 마지막 STATUS 줄을 읽어 정리', engine: 'claude', owner_gate: '자율' }], owner_cards: [{ title: '디스크 정리', why: '/ 또는 /mnt/data 사용률이 높음' }] }));
    await put('queue/done/20261106-a.json', JSON.stringify({ id: '20261106-a', goal: 'x', engine: 'claude', pid: 99, queued_at: '2026-11-06T22:33:30+09:00', grade: 'pass' }));
    await fs.mkdir(path.join(root, 'queue', 'ready'), { recursive: true });
    await put('memory/grades.jsonl', `${JSON.stringify({ ts: '2026-11-06T22:35:15+09:00', job: '20261106-a', verdict: 'fail', score: 20, lessons: ['l'] })}\n{"bad":\n${JSON.stringify({ ts: '2026-11-06T22:35:39+09:00', job: '20261106-a', verdict: 'pass', score: 90 })}\n`);
    const o = await createOrgService(root).get();
    expect(o.linked).toBe(true);
    expect(o.plan?.items[0]).toEqual({ goal: '최근 3일 보고서의 마지막 끝줄을 읽어 정리', engine: 'claude', autonomous: true });
    expect(o.plan?.ownerCards[0]?.why).toBe('루트 또는 다른 디스크 사용률이 높음');
    expect(o.queue).toEqual({ ready: 0, running: 0, done: 1, waitingQuota: 0 });
    expect(o.budgets).toEqual({ maxConcurrent: 3, maxJobsPerDay: 8, startedToday: 1 });
    expect(o.grades?.map((g) => g.verdict)).toEqual(['pass', 'fail']);
    expect(o.lessons).toBeNull();
    expect(JSON.stringify(o)).not.toMatch(/\/home|~\/|pid/);
  });

  it('takes the 교훈 bullets but not the empty placeholder', () => {
    expect(lessonsOf('# m\n## 교훈\n- (아직 없음)\n\n## 규칙\n- x')).toEqual([]);
    expect(lessonsOf('## 교훈\n- 한 번에 하나만\n- 끝줄 먼저\n## 규칙\n- x')).toEqual(['한 번에 하나만', '끝줄 먼저']);
  });

  it('cuts paths and process ids out of text', () => {
    expect(clean('PM 배정: 20261106-a (claude/c pid 2269402)')).toBe('PM 배정: 20261106-a (claude/c)');
    expect(clean('작업 시작 (pid 12)')).toBe('작업 시작');
    expect(clean('참모총장: /home/max/msg-org/plan/2026-11-06.json 작성')).toBe('참모총장: 폴더 작성');
  });

  it('names a script by its file name and folds a run of folders into one word', () => {
    expect(clean('`~/wiki/tools/refresh.sh` 가 exit 1로 실패한 원인을 찾는다.')).toBe('refresh.sh가 exit 1로 실패한 원인을 찾는다.');
    expect(clean('멈춘 잡 ~/jobs/a, ~/jobs/b, ~/jobs/c 의 BRIEF 를 읽는다')).toBe('멈춘 잡 폴더 여러 곳의 지시서를 읽는다');
  });
});

/* ───────── POST /api/hub/org/act (runner injected: act.sh never runs here) ───────── */

const TOKEN = 'e'.repeat(64);
const JOB = '20261109-org-disk-report';

describe('msg-autopilot loop numbers on the org snapshot', () => {
  const NOW = Date.parse('2026-11-14T03:00:00Z');
  it('reads metrics.json while fresh; stale, torn or partial is null, not a number from another day', () => {
    const ok = { at: '2026-11-14T02:50:00Z', windowHours: 24, merged: 2, blocked: 1, fixJobs: 3 };
    expect(autopilotOf(ok, NOW)).toEqual({ at: ok.at, merged: 2, blocked: 1, fixJobs: 3 });
    expect(autopilotOf({ ...ok, at: '2026-11-13T23:00:00Z' }, NOW)).toBeNull();
    expect(autopilotOf({ at: ok.at, merged: 2 }, NOW)).toBeNull();
    expect(autopilotOf(null, NOW)).toBeNull();
  });
  it('is on the snapshot only when the autopilot dir is given', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'org-'));
    await put('state.json', JSON.stringify({ v: 1, date: '2026-11-14', updated_at: '2026-11-14T11:40:00+09:00' }));
    await put('ap/metrics.json', JSON.stringify({ at: '2026-11-14T02:55:00Z', windowHours: 24, merged: 0, blocked: 2, fixJobs: 1 }));
    expect((await createOrgService(root, () => NOW).get()).autopilot).toBeNull();
    expect((await createOrgService(root, () => NOW, path.join(root, 'ap')).get()).autopilot).toEqual({ at: '2026-11-14T02:55:00Z', merged: 0, blocked: 2, fixJobs: 1 });
  });
});

describe('org act: what gets through to act.sh', () => {
  it('takes only the four actions, an org job id and a cap of 1..8', () => {
    expect(orgActArgv({ action: 'start', id: JOB })).toEqual(['start', JOB]);
    expect(orgActArgv({ action: 'drop', id: JOB })).toEqual(['drop', JOB]);
    expect(orgActArgv({ action: 'stop', id: JOB })).toEqual(['stop', JOB]);
    expect(orgActArgv({ action: 'cap-add', n: 4 })).toEqual(['cap-add', '4']);
    const bad = (b: unknown) => { try { orgActArgv(b); return null; } catch (e) { return (e as { status: number }).status; } };
    for (const b of [null, [], {}, { action: 'rm', id: JOB }, { action: 'START', id: JOB }, { action: 'start' }, { action: 'start', id: 'x' },
      { action: 'start', id: `${JOB}; rm -rf ~` }, { action: 'start', id: '20261109-org-../../etc' }, { action: 'stop', id: `--force` }, { action: 'start', id: '2026110-org-a' },
      { action: 'start', id: `20261109-org-${'a'.repeat(81)}` }, { action: 'start', id: '20261109-org-Abc' }, { action: 'start', id: `${JOB}\n` },
      { action: 'cap-add' }, { action: 'cap-add', n: 0 }, { action: 'cap-add', n: 9 }, { action: 'cap-add', n: 2.5 }, { action: 'cap-add', n: '4' }, { action: 'cap-add', n: -1 }]) {
      expect(bad(b), JSON.stringify(b)).toBe(400);
    }
  });

  it('reads the last JSON line, and cleans paths and pids out of its words', () => {
    expect(orgActResultOf('noise\n{"ok":true,"msg":"시작했어요"}\n')).toEqual({ ok: true, msg: '시작했어요' });
    expect(orgActResultOf('{"ok":false,"msg":"/home/max/jobs/x 의 프로세스 (pid 12) 멈춤"}')).toEqual({ ok: false, msg: '폴더의 프로세스 멈춤' });
    expect(orgActResultOf('')).toBeNull();
    expect(orgActResultOf('{"msg":"x"}')).toBeNull();
    expect(orgActResultOf('not json')).toBeNull();
  });

  /** A stand-in for a spawned act.sh: say what it printed, then how it exited. */
  class FakeChild extends EventEmitter {
    stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined, destroy: () => undefined });
    constructor(public pid: number | undefined = 4242) { super(); }
    say(text: string) { this.stdout.emit('data', text); }
    end(code: number | null, signal: string | null = null) { this.emit('exit', code, signal); this.emit('close', code, signal); }
  }
  const fakeSpawn = (seen: { file: string; args: string[]; opts: Record<string, unknown> }[], kids: FakeChild[]) =>
    ((file: string, args: string[], opts: Record<string, unknown>) => { seen.push({ file, args, opts }); const c = new FakeChild(); kids.push(c); return c; }) as unknown as typeof import('node:child_process').spawn;

  it('spawns <root>/bin/act.sh with no shell, as its own process group, and no secrets in its env', async () => {
    const seen: { file: string; args: string[]; opts: Record<string, unknown> }[] = [];
    const kids: FakeChild[] = [];
    const run = liveOrgActRunner({ root: '/srv/org', spawn: fakeSpawn(seen, kids), env: { HOME: '/h', PATH: '/bin', DECK_TOKEN: 's', OPENAI_API_KEY: 'k' } });
    const p = run(['start', JOB]);
    kids[0]!.say('{"ok":true,'); kids[0]!.say('"msg":"ok"}\n'); kids[0]!.end(0);
    expect(await p).toEqual({ code: 0, stdout: '{"ok":true,"msg":"ok"}\n' });
    expect(seen[0]!.file).toBe(path.join('/srv/org', 'bin', 'act.sh'));
    expect(seen[0]!.args).toEqual(['start', JOB]);
    expect(seen[0]!.opts).toMatchObject({ cwd: '/srv/org', shell: false, detached: true });
    expect(Object.keys(seen[0]!.opts.env as object).sort()).toEqual(['HOME', 'MSG_ORG_ROOT', 'PATH']);
    const q = run(['stop', JOB]);
    kids[1]!.say('{"ok":false,"msg":"인자 오류"}'); kids[1]!.end(2);
    expect(await q).toEqual({ code: 2, stdout: '{"ok":false,"msg":"인자 오류"}' });
    const r = run(['stop', JOB]);
    kids[2]!.emit('error', Object.assign(new Error('nope'), { code: 'ENOENT' }));
    await expect(r).rejects.toMatchObject({ status: 503, message: ORG_ACT_MSG.missing });
    const s = run(['stop', JOB]);
    kids[3]!.end(null, 'SIGKILL');
    await expect(s).rejects.toMatchObject({ status: 503, message: ORG_ACT_MSG.failed });
  });

  it('on timeout stops act.sh\'s whole process group: SIGTERM, then SIGKILL after a grace, and answers 504', async () => {
    vi.useFakeTimers();
    try {
      const kids: FakeChild[] = [];
      const kills: [number, string][] = [];
      const run = liveOrgActRunner({ root: '/srv/org', spawn: fakeSpawn([], kids), env: {}, kill: (pid, sig) => { kills.push([pid, sig]); } });
      const p = run(['start', JOB]);
      const settled = expect(p).rejects.toMatchObject({ status: 504, message: ORG_ACT_MSG.timeout });
      await vi.advanceTimersByTimeAsync(ORG_ACT_TIMEOUT_MS - 1);
      expect(kills).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(kills).toEqual([[4242, 'SIGTERM']]);
      // something that left the group still holds the pipe: the answer comes anyway after the grace
      await vi.advanceTimersByTimeAsync(ORG_ACT_KILL_GRACE_MS);
      expect(kills).toEqual([[4242, 'SIGTERM'], [4242, 'SIGKILL']]);
      await settled;
    } finally { vi.useRealTimers(); }
  });

  it('once act.sh has exited nothing is killed, even when a worker it launched keeps the pipe open', async () => {
    vi.useFakeTimers();
    try {
      const kids: FakeChild[] = [];
      const kills: [number, string][] = [];
      const run = liveOrgActRunner({ root: '/srv/org', spawn: fakeSpawn([], kids), env: {}, kill: (pid, sig) => { kills.push([pid, sig]); } });
      const p = run(['start', JOB]);
      kids[0]!.say('{"ok":true,"msg":"지금 시작했어요"}\n');
      kids[0]!.emit('exit', 0, null); // no 'close': the worker holds stdout
      await vi.advanceTimersByTimeAsync(ORG_ACT_DRAIN_MS);
      expect(await p).toEqual({ code: 0, stdout: '{"ok":true,"msg":"지금 시작했어요"}\n' });
      await vi.advanceTimersByTimeAsync(ORG_ACT_TIMEOUT_MS * 2);
      expect(kills).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
});

describe('POST /api/hub/org/act over HTTP', () => {
  let server: http.Server;
  let base = '';
  let home = '';
  const calls: string[][] = [];
  const logged: Record<string, unknown>[] = [];
  let next: { code: number; stdout: string } | Error = { code: 0, stdout: '{"ok":true,"msg":"지금 시작했어요"}' };
  const cookie = `deck_session=${cookieValueFor(TOKEN)}`;
  const csrf = csrfFor(TOKEN);
  const url = () => `${base}${ORG_ACT_PATH}`;
  const post = (body: unknown, h: Record<string, string> = {}) => fetch(url(), { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes', ...h }, body: JSON.stringify(body) });

  beforeAll(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'org-act-'));
    const index = new SessionIndex({ roots: rootsOf({ a: path.join(home, 'a'), b: path.join(home, 'b'), c: path.join(home, 'c') }), pinnedFile: path.join(home, 'p.json') });
    const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
    server = http.createServer(createRequestHandler({
      token: TOKEN, uiDir: home, usage, index, org: createOrgService(path.join(home, 'org')),
      orgAct: { run: async (argv) => { calls.push(argv); if (next instanceof Error) throw next; return next; }, log: async (l) => { logged.push(l); } },
    }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => { server.close(); await fs.rm(home, { recursive: true, force: true }); });
  beforeEach(() => { calls.length = 0; logged.length = 0; next = { code: 0, stdout: '{"ok":true,"msg":"지금 시작했어요"}' }; });

  it('needs the session, same origin, the hub CSRF value, confirm and JSON — and runs nothing when refused', async () => {
    const b = { action: 'start', id: JOB };
    expect((await post(b, { cookie: '' })).status).toBe(401);
    expect((await post(b, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(b, { 'x-msg-csrf': 'nope' })).status).toBe(403);
    expect((await post(b, { 'x-msg-csrf': '' })).status).toBe(403);
    expect((await post(b, { 'x-msg-confirm': '' })).status).toBe(428);
    expect((await post(b, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await fetch(url(), { headers: { cookie } })).status).toBe(405);
    expect((await fetch(url(), { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes' }, body: '{bad' })).status).toBe(400);
    expect(calls).toEqual([]);
    expect(logged.map((l) => l.reason)).toContain('csrf');
  });

  it('refuses a bad action, id or cap with 400 before act.sh', async () => {
    for (const b of [{ action: 'rm', id: JOB }, { action: 'start', id: '../x' }, { action: 'drop', id: 'jobs:x' }, { action: 'cap-add', n: 40 }]) {
      const r = await post(b);
      expect(r.status).toBe(400);
      expect(((await r.json()) as { ok: boolean }).ok).toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it('hands act.sh the action and its one argument, and answers its line', async () => {
    const r = await post({ action: 'start', id: JOB, extra: 'ignored' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, msg: '지금 시작했어요' });
    next = { code: 0, stdout: '{"ok":true,"msg":"오늘 한도를 12건으로 올렸어요"}' };
    expect((await post({ action: 'cap-add', n: 4 })).status).toBe(200);
    await post({ action: 'drop', id: JOB });
    await post({ action: 'stop', id: JOB });
    expect(calls).toEqual([['start', JOB], ['cap-add', '4'], ['drop', JOB], ['stop', JOB]]);
    expect(logged[0]).toMatchObject({ action: 'org.act', op: 'start', arg: JOB, result: 'ok' });
  });

  it('maps act.sh exit 2 to 400, exit 1 to 409, a garbled answer to 502 and a timeout to 504', async () => {
    next = { code: 2, stdout: '{"ok":false,"msg":"대기열에 없는 작업이에요"}' };
    let r = await post({ action: 'start', id: JOB });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ ok: false, msg: '대기열에 없는 작업이에요', error: '대기열에 없는 작업이에요' });
    next = { code: 1, stdout: '{"ok":false,"msg":"멈추지 못했어요"}' };
    r = await post({ action: 'stop', id: JOB });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: string }).error).toBe('멈추지 못했어요');
    next = { code: 0, stdout: '{"ok":false,"msg":"이미 시작됐어요"}' };
    expect((await post({ action: 'start', id: JOB })).status).toBe(409);
    next = { code: 0, stdout: 'Traceback' };
    r = await post({ action: 'start', id: JOB });
    expect(r.status).toBe(502);
    expect(((await r.json()) as { error: string }).error).toBe(ORG_ACT_MSG.garbled);
    next = new OrgActError(504, ORG_ACT_MSG.timeout);
    r = await post({ action: 'start', id: JOB });
    expect(r.status).toBe(504);
    expect(((await r.json()) as { error: string }).error).toBe(ORG_ACT_MSG.timeout);
    next = new Error('boom /home/max');
    r = await post({ action: 'start', id: JOB });
    expect(r.status).toBe(500);
    expect(((await r.json()) as { error: string }).error).toBe('서버 내부 오류');
  });

  it('is not there when the server has no org act runner', async () => {
    const index = new SessionIndex({ roots: rootsOf({ a: path.join(home, 'a'), b: path.join(home, 'b'), c: path.join(home, 'c') }), pinnedFile: path.join(home, 'p2.json') });
    const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
    const s2 = http.createServer(createRequestHandler({ token: TOKEN, uiDir: home, usage, index, org: createOrgService(path.join(home, 'org')) }));
    await new Promise<void>((r) => s2.listen(0, '127.0.0.1', r));
    const b2 = `http://127.0.0.1:${(s2.address() as { port: number }).port}`;
    const r = await fetch(`${b2}${ORG_ACT_PATH}`, { method: 'POST', headers: { cookie, origin: b2, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes' }, body: JSON.stringify({ action: 'start', id: JOB }) });
    expect(r.status).toBe(404);
    s2.close();
  });

  it('leaves GET /api/hub/org as it was', async () => {
    const r = await fetch(`${base}/api/hub/org`, { headers: { cookie } });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { linked: boolean }).linked).toBe(false);
  });
});
