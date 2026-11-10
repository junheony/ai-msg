import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from './approvals';
import { createCardActs, parseCard } from './cardacts';
import { briefOnly, createJobs, JobError, type ProcInfo } from './jobs';
import { createLoop, type LoopDecision, type Pick } from './loop';
import { createLearn } from './loop-learn';
import { candidates, createPrecheck, vet, type ExecFn } from './precheck';
import { createVerify, otherAccount } from './verify';

const NOW = Date.parse('2026-11-11T03:00:00Z');
const HOME = '/home/u';

/* ───────── 작업 전 검사: what the brief may make the loop run ───────── */

describe('precheck allowlist (a brief is text, not a command)', () => {
  it('takes only the code spans next to a before/after sentence', () => {
    const brief = '# t\n작업 전/후 비교: `systemctl --user is-failed foo.service` 와 `git -C ~/ai-msg-wt status --short`\n- 이어서 `wc -l ~/x.log`\n\n## 할 일\n- `rm -rf ~/` 는 아무 관련 없는 문장\n';
    expect(candidates(brief)).toEqual(['systemctl --user is-failed foo.service', 'git -C ~/ai-msg-wt status --short', 'wc -l ~/x.log']);
    expect(candidates('`npm test` 를 돌린다')).toEqual([]);
  });

  it('turns an allowed command into argv, with no shell and a fixed pager/--user', () => {
    expect(vet('systemctl --user is-failed dex-sell-watch.service', HOME)).toEqual({ text: 'systemctl --user is-failed dex-sell-watch.service', argv: ['/usr/bin/systemctl', '--user', '--no-pager', 'is-failed', 'dex-sell-watch.service'] });
    expect(vet('systemctl show -p ActiveState,Result foo.service', HOME)).toMatchObject({ argv: ['/usr/bin/systemctl', '--user', '--no-pager', 'show', '--property=ActiveState,Result', 'foo.service'] });
    expect(vet('systemctl --user show foo.service --property=SubState', HOME)).toMatchObject({ argv: ['/usr/bin/systemctl', '--user', '--no-pager', 'show', '--property=SubState', 'foo.service'] });
    expect(vet('git -C ~/ai-msg-wt log --oneline -n 3', HOME)).toMatchObject({ argv: ['/usr/bin/git', '--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', '/home/u/ai-msg-wt', 'log', '--oneline', '-n', '3'] });
    expect(vet('git status --short', HOME)).toMatchObject({ argv: ['/usr/bin/git', '--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--short'] });
    expect(vet('wc -l ~/jobs/a/run.log', HOME)).toMatchObject({ argv: ['/usr/bin/wc', '-l', '/home/u/jobs/a/run.log'] });
  });

  it('takes the safe compare commands and the fixed git read forms', () => {
    for (const ok of ['systemctl --user is-failed foo.service', 'systemctl --user is-active foo.timer', 'systemctl --user is-enabled foo.service', 'git status --porcelain', 'git rev-parse HEAD', 'git rev-parse --short HEAD', 'git branch --show-current', 'git -C ~/ai-msg-wt status --short --branch']) {
      expect(vet(ok, HOME)).toHaveProperty('argv');
    }
  });

  it('follows a symlink before the home check: a link inside home to outside, or to a protected folder, is refused', async () => {
    const h = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-home-'));
    try {
      await fs.mkdir(path.join(h, '.ssh'));
      await fs.symlink('/etc', path.join(h, 'etc-link'));
      await fs.symlink(path.join(h, '.ssh'), path.join(h, 'ssh-link'));
      await fs.mkdir(path.join(h, 'ok'));
      expect((vet('ls ~/etc-link', h) as { refused: string }).refused).toContain('홈 폴더 밖');
      expect((vet('ls ~/ssh-link', h) as { refused: string }).refused).toContain('보호 폴더');
      expect((vet('git -C ~/etc-link status --short', h) as { refused: string }).refused).toContain('거절');
      expect(vet('ls ~/ok', h)).toHaveProperty('argv');
    } finally { await fs.rm(h, { recursive: true, force: true }); }
  });

  it('a standard Markdown heading, a blank line, then a fence is read; the next heading or a second paragraph is not', () => {
    expect(candidates('# t\n\n## 작업 전\n\n```sh\ngit status --short\n```\n')).toEqual(['git status --short']);
    expect(candidates('## 작업 전\n\n\n~~~\nls ~/x\n~~~\n')).toEqual(['ls ~/x']);
    // the fence belongs to the next section, not to the heading: other heading in between, or a text paragraph in between
    expect(candidates('## 작업 전\n\n## 다른 절\n\n```sh\ngit status --short\n```\n')).toEqual([]);
    expect(candidates('## 작업 전\n\n설명 문단\n\n```sh\ngit status --short\n```\n')).toEqual([]);
    // the fence ends the section: a later fence under another heading is not swept in
    expect(candidates('## 작업 전\n\n```sh\ngit status --short\n```\n\n## 구현\n\n```sh\nrm -rf ~/x\n```\n')).toEqual(['git status --short']);
  });

  it('reads fenced code under a before/after sentence, not fenced code elsewhere', () => {
    const brief = '작업 전/후 값을 비교한다:\n\n```bash\n# 작업 전\n$ systemctl --user is-failed foo.service\n\ngit status --short\n```\n\n## 그 밖\n```\nrm -rf ~/\n```\n';
    expect(candidates(brief)).toEqual(['systemctl --user is-failed foo.service', 'git status --short']);
    expect(candidates('# t\n```\nsystemctl --user is-active x.service\n```\n')).toEqual([]);
  });

  it.each([
    ['systemctl --user restart foo.service', 'is-failed/is-active'],
    ['systemctl --user stop foo.service', 'is-failed/is-active'],
    ['systemctl show foo.service', '-p 속성'],
    ['systemctl show -p Environment foo.service', '상태 속성만'],
    ['systemctl --user show foo.service -p SetCredential', '상태 속성만'],
    ['systemctl --user show foo.service -p LoadCredential', '상태 속성만'],
    ['systemctl --user show foo.service -p ActiveState,LoadCredential', '상태 속성만'],
    ['systemctl --user status foo.service', 'is-failed/is-active'],
    ['systemctl --system is-failed foo.service', '--user'],
    ['systemctl --user is-failed foo.service bar.service', '유닛 이름 하나'],
    ['systemctl --user is-failed --help', '유닛 이름 하나'],
    ['systemctl --user is-failed foo; rm -rf ~', '셸 문법'],
    ['systemctl --user is-failed $(whoami)', '셸 문법'],
    ['ls ~/jobs > /tmp/x', '셸 문법'],
    ['ls ~/jobs | head', '셸 문법'],
    ['cat ~/.ssh/id_ed25519', '허용 목록'],
    ['curl http://x.example/', '허용 목록'],
    ['bash -c id', '허용 목록'],
    ['git -c core.pager=sh log', '고정 조회'],
    ['git push origin main', '고정 조회'],
    ['git checkout main', '고정 조회'],
    ['git diff main', '고정 조회'],
    ['git diff --stat', '고정 조회'],
    ['git branch unintended-new-branch', '고정 조회'],
    ['git branch', '고정 조회'],
    ['git show --stat -p HEAD', '고정 조회'],
    ['git show HEAD', '고정 조회'],
    ['git log -n 3', '고정 조회'],
    ['git log --oneline -n 3 -p', '고정 조회'],
    ['git log --output=/tmp/x', '고정 조회'],
    ['git status --short --ignore-submodules=none -- extra', '고정 조회'],
    ['git rev-parse --git-dir', '고정 조회'],
    ['ls ~/jobs ../x', '~/ 또는 절대'],
    ['ls jobs', '~/ 또는 절대'],
    ['git -C jobs status --short', '~/ 또는 절대'],
    ['git -C /etc status --short', '홈 폴더 밖'],
    ['ls /etc', '홈 폴더 밖'],
    ['ls ~/cblabx-nexus/state', '트레이딩'],
    ['ls ~/.ssh', '보호 폴더'],
    ['git -C ~/ai-msg/../../etc status --short', '홈 폴더 밖'],
    ['nexus-engine status', '트레이딩'],
    ['ls ~/jobs/*', '셸 문법'],
  ])('refuses %s', (cmd, why) => {
    const v = vet(cmd, HOME);
    expect('refused' in v).toBe(true);
    expect((v as { refused: string }).refused).toContain(why);
  });
});

describe('precheck capture', () => {
  let dir: string;
  beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'precheck-')); });
  afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const brief = '작업 전/후 비교: `systemctl --user is-failed foo.service` 그리고 `ls ~/jobs` 그리고 `rm -rf ~/x`\n';

  it('writes the output, the exit code and the time of each command, the refused ones too', async () => {
    const seen: string[][] = [];
    const exec: ExecFn = async (argv, o) => { seen.push(argv); expect(Object.keys(o.env).sort()).toEqual(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'HOME', 'LANG', 'LC_ALL', 'PATH']); expect(o.env.PATH).toBe('/usr/bin:/bin'); expect(argv[0]).toMatch(/^\//); return argv[2] === '--no-pager' && argv[3] === 'is-failed' ? { code: 1, stdout: 'inactive\n', stderr: '', timedOut: false, ms: 5 } : { code: 0, stdout: 'a\nb\n', stderr: '', timedOut: false, ms: 3 }; };
    await fs.writeFile(path.join(dir, 'BRIEF.md'), '# t\n');
    const r = await createPrecheck({ home: dir, now: () => NOW, exec, env: { PATH: '/bin', SECRET_TOKEN: 'sk-should-not-leak-12345' } }).capture({ brief, cwd: null, jobDir: dir });
    expect(r).toMatchObject({ saved: true, ran: 2, refused: 1 });
    const txt = await fs.readFile(path.join(dir, 'evidence', 'before.txt'), 'utf8');
    expect(txt).toContain('저장 시작: 2026-11-11T03:00:00.000Z (2026-11-11 12:00:00 KST)');
    expect(txt).toContain('## 1. systemctl --user is-failed foo.service');
    expect(txt).toContain('종료코드: 1 · 5ms');
    expect(txt).toContain('inactive');
    expect(txt).toContain('실행하지 않음: 허용 목록에 없는 명령');
    expect(seen).toHaveLength(2);
    expect(await fs.readFile(path.join(dir, 'BRIEF.md'), 'utf8')).toContain('evidence/before.txt');
  });

  it('runs a real read-only command with a real exec, and records a command that does not exist', async () => {
    await fs.mkdir(path.join(dir, 'jobs'));
    await fs.writeFile(path.join(dir, 'jobs', 'x.txt'), 'x');
    const r = await createPrecheck({ home: dir }).capture({ brief: '작업 전 `ls ~/jobs` `wc -l ~/nope.log`', cwd: null, jobDir: path.join(dir, 'job') });
    expect(r).toMatchObject({ saved: true, ran: 2 });
    const txt = await fs.readFile(path.join(dir, 'job', 'evidence', 'before.txt'), 'utf8');
    expect(txt).toContain('x.txt');
    expect(txt).toMatch(/wc[\s\S]*종료코드: 1/);
    expect(txt).toContain('No such file');
  });

  it('masks secret-shaped output, cuts long output, and caps the number of commands', async () => {
    const key = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
    const exec: ExecFn = async () => ({ code: 0, stdout: `token=${key}\nhash ${'ab'.repeat(32)}\n${'x'.repeat(9000)}`, stderr: '', timedOut: false, ms: 1 });
    const many = `작업 전: ${Array.from({ length: 9 }, (_, i) => `\`ls ~/d${i}\``).join(' ')}`;
    await createPrecheck({ home: dir, exec, secrets: ['hub-login-secret-value'] }).capture({ brief: many, cwd: null, jobDir: dir });
    const txt = await fs.readFile(path.join(dir, 'evidence', 'before.txt'), 'utf8');
    expect(txt).not.toContain(key);
    expect(txt).not.toContain('abababab');
    expect(txt).toContain('«비밀값»');
    expect(txt).toContain('잘림');
    expect(txt.match(/^## \d+\./gm)).toHaveLength(9);
    expect(txt.match(/^실행하지 않음: 한 번에 6개까지/gm)).toHaveLength(3);
  });

  it('writes a timeout and an exec crash down as such, and never throws', async () => {
    const exec: ExecFn = async (argv) => { if (argv[0]!.endsWith('/ls')) throw new Error('spawn EAGAIN'); return { code: null, stdout: '', stderr: '', timedOut: true, ms: 8000 }; };
    const r = await createPrecheck({ home: dir, exec }).capture({ brief: '작업 전 `wc -l ~/a.log` `ls ~/b`', cwd: null, jobDir: dir });
    expect(r).toMatchObject({ saved: true, ran: 2 });
    const txt = await fs.readFile(path.join(dir, 'evidence', 'before.txt'), 'utf8');
    expect(txt).toContain('시간 초과(강제 종료)');
    expect(txt).toContain('실행 못 함');
    expect(txt).toContain('spawn EAGAIN');
  });

  it('says so when the file cannot be written, and does nothing for a brief without a check', async () => {
    await fs.writeFile(path.join(dir, 'file'), 'x');
    const r = await createPrecheck({ home: dir, exec: async () => ({ code: 0, stdout: 'ok', stderr: '', timedOut: false, ms: 1 }) }).capture({ brief: '작업 전 `ls ~/b`', cwd: null, jobDir: path.join(dir, 'file', 'sub') });
    expect(r).toMatchObject({ saved: false });
    expect(r!.note).toContain('저장 실패');
    expect(await createPrecheck({ home: dir }).capture({ brief: '그냥 작업', cwd: null, jobDir: dir })).toBeNull();
    await expect(fs.access(path.join(dir, 'evidence'))).rejects.toThrow();
  });
});

/* ───────── the loop: before.txt exists before the worker, and the re-grade button ───────── */

describe('loop 작업 전 검사 · 새 코드로 다시 채점', () => {
  vi.setConfig({ testTimeout: 60_000 }); // real fs + a gated grader; a loaded box needs more than 10s
  let home: string, root: string, t: number;
  let procs: Map<number, ProcInfo>;
  let spawned: { argv: string[]; cwd: string; beforeTxt: string | null }[];
  let nextPid: number;
  let answers: string[];
  let prompts: string[];
  let gate: Promise<void> | null;
  let repairs: Record<string, string[]>;
  let pend: Set<string> | null;
  let hidden: Set<string>;
  let repairsFail = false;
  let execCalls: string[][];
  const pick: Pick = { account: 'c', weeklyPct: 40, ok: true };
  const GOOD = '{"score":82,"issues":[],"fixes":[],"rules":[],"next":[]}';
  const WEAK = '{"score":30,"issues":["안 함"],"fixes":["하기"],"rules":[],"next":[]}';

  const mk = (o: { precheckExec?: ExecFn } = {}) => {
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const dir = path.join(root, 'loop');
    const learn = createLearn({ dir, home, now: () => t, approvals, reverts: async () => [], report: (r) => fs.readFile(path.join(home, r.path.slice(2), 'REPORT.md'), 'utf8').catch(() => null) });
    const jobs = createJobs({
      home, now: () => t, selfPid: 10, parentPid: 9, pickClaude: async () => 'c', lessons: () => learn.lessonLines(),
      spawnDetached: async (argv, spawn) => {
        // what the worker would find the moment it starts
        const names = (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261111-')).sort();
        const beforeTxt = await fs.readFile(path.join(home, 'jobs', names.at(-1)!, 'evidence', 'before.txt'), 'utf8').catch(() => null);
        const pid = nextPid++;
        spawned.push({ argv, cwd: spawn.cwd, beforeTxt });
        procs.set(pid, { pid, alive: true, startTime: 's', cwd: spawn.cwd, cmdline: argv.join('\0'), cgroup: '' });
        await fs.writeFile(spawn.logFile, 'started\n');
        return pid;
      },
      proc: async (pid) => procs.get(pid) ?? null,
      kill: (pid) => { const p = procs.get(pid); if (p) p.alive = false; },
    });
    const verify = createVerify({
      home, dir, orgGrades: path.join(home, 'msg-org', 'memory', 'grades.jsonl'), now: () => t, git: async () => null,
      judges: (worker) => [{ by: `sonnet@${otherAccount(worker)}`, run: async (p) => { prompts.push(p); const a = answers.shift() ?? 'no'; const g = gate; gate = null; if (g) await g; return a; } }],
    });
    const exec: ExecFn = o.precheckExec ?? (async (argv) => { execCalls.push(argv); return { code: 0, stdout: 'BEFORE-VALUE\n', stderr: '', timedOut: false, ms: 2 }; });
    const loop = createLoop({
      root, home, now: () => t, lockWaitMs: 300,
      jobs: { ...jobs, list: async () => (await jobs.list()).filter((r) => !hidden.has(r.id)), brief: async (id: string) => briefOnly((await jobs.read(id, 'brief')).text ?? '') || null },
      approvals, learn, verify, pick: async () => pick, openAiLimited: async () => false,
      repairs: async (r) => { if (repairsFail) throw new Error('cards file broken'); return repairs[r] ?? []; }, ...(pend ? { pendingApprovals: async () => pend! } : {}),
      report: (r) => fs.readFile(path.join(home, r.path.slice(2), 'REPORT.md'), 'utf8').catch(() => null),
      precheck: createPrecheck({ home, now: () => t, exec }),
    });
    return { loop, jobs, verify };
  };
  const touch = async (d: string) => { for (const n of await fs.readdir(d)) await fs.utimes(path.join(d, n), t / 1000, t / 1000); };
  const finish = async (report: string) => {
    const names = (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261111-'));
    const d = path.join(home, 'jobs', names.sort().at(-1)!);
    await fs.writeFile(path.join(d, 'REPORT.md'), report);
    await touch(d);
    for (const p of procs.values()) p.alive = false;
    t += 60_000;
    return d;
  };
  const stateFile = () => path.join(root, 'loop', 'state.json');
  const stateOf = async () => JSON.parse(await fs.readFile(stateFile(), 'utf8')) as { stalled: { root: string; run: string; reason: string }[]; regrading?: Record<string, string>; verified: Record<string, { score: number; pass: boolean }>; last: LoopDecision | null };
  // wait (bounded) until a re-grade's claim is on disk; a fixed sleep is flaky when the box is loaded
  const claimed = async () => { for (let i = 0; i < 1000 && !(await stateOf()).regrading; i++) await new Promise((r) => setTimeout(r, 50)); };

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'regrade-'));
    root = path.join(home, '.msg');
    await fs.mkdir(path.join(home, 'ai-msg-wt'), { recursive: true });
    await fs.writeFile(path.join(home, 'ai-msg-wt', '.git'), `gitdir: ${home}/ai-msg/.git/worktrees/ai-msg-wt\n`);
    await fs.mkdir(path.join(home, 'ai-msg', '.git'), { recursive: true });
    t = NOW; procs = new Map(); spawned = []; nextPid = 5000; answers = []; prompts = []; gate = null; repairs = {}; pend = new Set(); hidden = new Set(); execCalls = []; repairsFail = false;
  });
  afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

  const firstRun = async (loop: ReturnType<typeof mk>['loop'], brief: string) => {
    await loop.setEnabled(true);
    t += 60_000;
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), brief);
    await fs.writeFile(path.join(d, 'REPORT.md'), 'STATUS: DONE');
    await touch(d);
    t += 60_000;
  };

  it('saves the brief\'s before-checks to evidence/before.txt before the worker starts (and says so in the decision)', async () => {
    const { loop } = mk();
    await firstRun(loop, '# a\n작업 폴더: `~/ai-msg-wt`\n작업 전/후 비교: `systemctl --user is-failed foo.service`\n');
    answers.push(WEAK);
    const ds = await loop.tick();
    expect(ds.at(-1)).toMatchObject({ act: 'sent-back' });
    expect(ds.at(-1)!.why).toContain('작업 전 검사 1개 저장(evidence/before.txt)');
    expect(execCalls).toEqual([['/usr/bin/systemctl', '--user', '--no-pager', 'is-failed', 'foo.service']]);
    // the file was already there when the (stub) worker was spawned, with the output and the time
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.beforeTxt).toContain('BEFORE-VALUE');
    expect(spawned[0]!.beforeTxt).toContain('저장 시작: 2026-11-11T');
    expect(spawned[0]!.beforeTxt).toContain('수정 실행이다');
    // and the worker is told in its BRIEF
    const dir = path.join(home, 'jobs', (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261111-')).sort().at(-1)!);
    expect(await fs.readFile(path.join(dir, 'BRIEF.md'), 'utf8')).toContain('evidence/before.txt');
  });

  it('launches anyway when the check cannot be saved or crashes, and says what happened', async () => {
    const { loop } = mk({ precheckExec: async () => { throw new Error('boom'); } });
    await firstRun(loop, '# a\n작업 폴더: `~/ai-msg-wt`\n작업 전 `ls ~/jobs`\n');
    answers.push(WEAK);
    const ds = await loop.tick();
    expect(ds.at(-1)).toMatchObject({ act: 'sent-back' });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.beforeTxt).toContain('boom');
  });

  it('a brief without a check gets no before.txt and no note', async () => {
    const { loop } = mk();
    await firstRun(loop, '# a\n작업 폴더: `~/ai-msg-wt`\n');
    answers.push(WEAK);
    const ds = await loop.tick();
    expect(ds.at(-1)).toMatchObject({ act: 'sent-back' });
    expect(ds.at(-1)!.why).not.toContain('작업 전 검사');
    expect(spawned[0]!.beforeTxt).toBeNull();
  });

  /** The dex-sell-watch stall: three misses, the chain stops. */
  const stall = async (loop: ReturnType<typeof mk>['loop']) => {
    await firstRun(loop, '# a\n작업 폴더: `~/ai-msg-wt`\n');
    for (const want of ['sent-back', 'sent-back', 'stalled']) {
      answers.push(WEAK);
      expect((await loop.tick()).at(-1)).toMatchObject({ act: want });
      if (want !== 'stalled') await finish('STATUS: DONE');
    }
    const s = (await loop.status()).stalled[0]!;
    expect(s.root).toBe('jobs:a');
    hidden.add(s.run); // a stalled run is usually older than the newest 80
    return s;
  };
  const card = (s: { root: string; run: string }) => ({ key: `stall:${s.root}`, runId: s.run });
  const refuses = async (p: Promise<unknown>, status: number, word: string) => {
    const err = await p.then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(JobError);
    expect((err as JobError).status).toBe(status);
    expect((err as JobError).message).toContain(word);
  };

  it('regrade: a pass opens the stall, from the server\'s state, with a fresh model grade and no new job', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    const spawnedBefore = spawned.length;
    const n = prompts.length;
    answers.push(GOOD);
    const out = await loop.regrade(card(s));
    expect(out).toMatchObject({ pass: true, score: 82 });
    expect(out.say).toContain('멈춤을 풀었어요');
    expect(prompts).toHaveLength(n + 1);
    expect((await loop.status()).stalled).toEqual([]);
    const st = await stateOf();
    expect(st.regrading).toBeUndefined();
    expect(st.verified[s.run]).toMatchObject({ score: 82, pass: true });
    expect(spawned).toHaveLength(spawnedBefore);
    const decisions = (await fs.readFile(path.join(root, 'loop', 'decisions.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(decisions.at(-1)).toMatchObject({ act: 'graded', run: s.run, score: 82 });
    expect(decisions.at(-1).why).toContain('오너가 새 코드로 다시 채점');
    // the earlier verdict on the same result is not reused: the same result graded again asks the model again
    answers.push(GOOD);
    await expect(loop.regrade(card(s))).rejects.toThrow('이미 풀렸거나');
  });

  it('regrade: a miss keeps the stall with the new reason; a model that gives no answer keeps it untouched and frees the claim', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    answers.push('{"score":50,"issues":["여전히 원인 미확정"],"fixes":[],"rules":[],"next":[]}');
    const miss = await loop.regrade(card(s));
    expect(miss).toMatchObject({ pass: false, score: 50 });
    expect(miss.say).toContain('멈춤은 그대로');
    expect((await stateOf()).stalled[0]!.reason).toBe('검증 미달 — 새 코드로 다시 채점도 50점 — 여전히 원인 미확정');
    // infra: the judge says nothing usable → nothing changes, 502, and the next press can try again
    const reason = (await stateOf()).stalled[0]!.reason;
    answers.push('no');
    await refuses(loop.regrade(card(s)), 502, '멈춤은 그대로');
    const st = await stateOf();
    expect(st.stalled).toHaveLength(1);
    expect(st.stalled[0]!.reason).toBe(reason);
    expect(st.regrading).toBeUndefined();
    answers.push(GOOD);
    expect((await loop.regrade(card(s))).pass).toBe(true);
    expect((await stateOf()).stalled).toEqual([]);
  });

  it('regrade: a grader that throws leaves the stall and the claim clean', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    gate = Promise.reject(new Error('judge down'));
    gate.catch(() => undefined);
    answers.push(GOOD);
    await refuses(loop.regrade(card(s)), 502, '그대로');
    gate = null;
    const st = await stateOf();
    expect(st.stalled).toHaveLength(1);
    expect(st.regrading).toBeUndefined();
  });

  it('regrade: refuses a wrong card, an unknown chain, a stale card and a stall the grader did not cause', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    const n = prompts.length;
    await refuses(loop.regrade({ key: 'blocked:jobs:a' }), 400, '멈춘 연쇄 카드가 아니에요');
    await refuses(loop.regrade({ key: 'stall:jobs:zzz' }), 404, '없는 멈춤');
    await refuses(loop.regrade({ key: `stall:${s.root}`, runId: 'jobs:other' }), 409, '오래됐어요');
    // a run the client names is never used: the state's run is
    const st = JSON.parse(await fs.readFile(stateFile(), 'utf8'));
    st.stalled.push({ root: 'jobs:same', run: 'jobs:a', reason: '같은 실패 2회: npm ci 실패', at: new Date(NOW).toISOString() });
    await fs.writeFile(stateFile(), JSON.stringify(st));
    await refuses(loop.regrade({ key: 'stall:jobs:same', runId: 'jobs:a' }), 409, '채점 때문에 멈춘 게 아니라서');
    expect(prompts).toHaveLength(n);
    expect((await stateOf()).stalled).toHaveLength(2);
  });

  it('regrade: waits for a repair that is still running or whose merge is still in 승인함, and for a run still going', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    const n = prompts.length;
    const r = path.join(home, 'jobs', 'r1');
    await fs.mkdir(r, { recursive: true });
    await fs.writeFile(path.join(r, 'BRIEF.md'), '# 고쳐서 다시\n');
    await fs.writeFile(path.join(r, 'REPORT.md'), '채점자를 고침.\n승인 대기: 20261111T000000Z-merge-x\nSTATUS: DONE');
    await touch(r);
    repairs = { 'jobs:a': ['jobs:r1'] };
    pend = new Set(['20261111T000000Z-merge-x']);
    const { loop: loop2 } = mk();
    await refuses(loop2.regrade(card(s)), 409, '머지 승인이 아직 대기 중');
    expect(prompts).toHaveLength(n);
    // merged: the approval left the inbox → allowed
    pend = new Set();
    const { loop: loop3 } = mk();
    answers.push(GOOD);
    expect((await loop3.regrade(card(s))).pass).toBe(true);
  });

  it('regrade: cannot read 승인함 → refuses rather than guess; the stalled run still alive → refuses', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    const r = path.join(home, 'jobs', 'r1');
    await fs.mkdir(r, { recursive: true });
    await fs.writeFile(path.join(r, 'REPORT.md'), 'STATUS: DONE');
    await touch(r);
    repairs = { 'jobs:a': ['jobs:r1'] };
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const broken = createLoop({ root, home, now: () => t, lockWaitMs: 300, jobs: { ...mk().jobs, list: async () => [] }, approvals, verify: mk().verify, pick: async () => pick, openAiLimited: async () => false, repairs: async () => ['jobs:r1'], pendingApprovals: async () => { throw new Error('inbox unreadable'); } });
    await refuses(broken.regrade(card(s)), 503, '승인함을 읽지 못해서');
    // a live PID on the stalled run
    const base = mk();
    const l2 = createLoop({ root, home, now: () => t, lockWaitMs: 300, jobs: { ...base.jobs, list: async () => [], get: async (id: string) => ({ ...(await base.jobs.get(id)), alive: true }) } as never, approvals, verify: base.verify, pick: async () => pick, openAiLimited: async () => false });
    await refuses(l2.regrade(card(s)), 409, '실행 중');
  });

  it('regrade: at the daily grade cap nothing is graded and the stall stays', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ ...JSON.parse(await fs.readFile(path.join(root, 'loop', 'config.json'), 'utf8')), gradeDailyCap: 1 }));
    const n = prompts.length;
    answers.push(GOOD);
    await refuses(loop.regrade(card(s)), 502, '한도');
    expect(prompts).toHaveLength(n);
    expect((await stateOf()).stalled).toHaveLength(1);
    expect((await stateOf()).regrading).toBeUndefined();
  });

  it('regrade: KILL refuses; a second click during a grading is refused, and a tick leaves the claimed stall alone', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    let open!: () => void;
    gate = new Promise<void>((res) => { open = res; });
    answers.push(GOOD);
    const first = loop.regrade(card(s));
    await claimed();
    // the claim is on disk; a second press and a tick (with a repair that would grade it) are turned away
    expect((await stateOf()).regrading).toHaveProperty(s.root);
    await refuses(loop.regrade(card(s)), 409, '이미 다시 채점하는 중');
    const r = path.join(home, 'jobs', 'r1');
    await fs.mkdir(r, { recursive: true });
    await fs.writeFile(path.join(r, 'REPORT.md'), 'STATUS: DONE');
    await touch(r);
    repairs = { 'jobs:a': ['jobs:r1'] };
    await loop.tick();
    expect((await stateOf()).stalled).toHaveLength(1); // the tick did not settle it
    expect((await stateOf()).regrading).toHaveProperty(s.root);
    open();
    expect((await first).pass).toBe(true);
    expect((await stateOf()).stalled).toEqual([]);
    // KILL
    await fs.writeFile(path.join(root, 'loop', 'KILL'), 'x');
    await refuses(loop.regrade(card(s)), 409, '정지');
  });

  it('state.lock: a tick is skipped while another process holds it, a dead holder\'s lock is taken over, and a lock is released after use', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    const lock = path.join(root, 'loop', 'state.lock');
    // a live holder (this process): the tick touches nothing and returns nothing; the press says the loop is busy
    const mine = `${process.pid} ${(await fs.readFile('/proc/self/stat', 'utf8')).replace(/^.*\) /, '').split(' ')[19]} other-holder`;
    await fs.writeFile(lock, mine);
    await fs.utimes(lock, 1, 1); // however old, a live holder's lock is not taken
    const stamp = (await stateOf()).stalled.length;
    expect(await loop.tick()).toEqual([]);
    await refuses(loop.regrade(card(s)), 409, '일하는 중');
    expect((await stateOf()).stalled).toHaveLength(stamp);
    expect(await fs.readFile(lock, 'utf8')).toBe(mine);
    // a crashed holder (no such pid): taken over, then released
    await fs.writeFile(lock, '2999999 gone');
    answers.push(GOOD);
    expect((await loop.regrade(card(s))).pass).toBe(true);
    await expect(fs.access(lock)).rejects.toThrow();
  });

  it('regrade: a repair is recorded but its run, report or the repair list cannot be read → 503, the claim is not taken', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    repairsFail = true;
    await refuses(loop.regrade(card(s)), 503, '수리 기록을 읽지 못');
    repairsFail = false;
    // a repair id is recorded but its run is gone
    repairs = { 'jobs:a': ['jobs:ghost'] };
    await refuses(loop.regrade(card(s)), 503, '수리 작업 기록을 읽지 못');
    expect((await stateOf()).regrading).toBeUndefined();
    expect((await stateOf()).stalled).toHaveLength(1);
  });

  it('regrade: an old grading that finishes after its claim expired and a newer click took over changes nothing', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    let open!: () => void;
    gate = new Promise<void>((res) => { open = res; });
    answers.push(GOOD); // the old grading: would pass, but it is held at the gate
    const old = loop.regrade(card(s));
    await claimed();
    const claimOf = async () => (await stateOf()).regrading![s.root]!;
    const first = await claimOf();
    t += 21 * 60_000; // the claim is past its 20 minutes
    answers.push(WEAK); // the new grading: a miss, with its own reason
    const fresh = await loop.regrade(card(s));
    expect(fresh.pass).toBe(false);
    expect((await stateOf()).regrading).toBeUndefined();
    // a third click claims again (new token), then the OLD one finishes
    let open2!: () => void;
    gate = new Promise<void>((res) => { open2 = res; });
    answers.push(GOOD);
    const newer = loop.regrade(card(s));
    await claimed();
    const second = await claimOf();
    expect(second).not.toBe(first);
    open(); // old one: its token is gone from the state, it must neither pass the stall nor delete the newer claim
    await refuses(old, 409, '버렸어요');
    expect(await claimOf()).toBe(second);
    expect((await stateOf()).stalled).toHaveLength(1);
    open2();
    expect((await newer).pass).toBe(true);
    expect((await stateOf()).stalled).toEqual([]);
  });

  it('state.lock: two waiters on one dead lock both get through in turn (the second does not delete the first one\'s new lock)', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    const lock = path.join(root, 'loop', 'state.lock');
    await fs.writeFile(lock, '2999999 0 gone');
    answers.push(WEAK, WEAK);
    const results = await Promise.all([loop.regrade(card(s)), loop.regrade(card(s)).catch((e: unknown) => e)]);
    // one of them graded; the other was refused by the claim or ran after it, never both holding the lock at once
    expect(results.filter((r) => r instanceof JobError || (r as { pass: boolean }).pass === false)).toHaveLength(2);
    await expect(fs.access(lock)).rejects.toThrow();
    await expect(fs.access(`${lock}.reclaim`)).rejects.toThrow();
  });

  it('cardacts: the button grades through the loop, writes the press down, and does not write down a refusal', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const cards = createCardActs({ root, jobs: { create: async () => { throw new Error('a regrade starts no job'); } } as never, approvals, engines: async () => [], modes: ['msg'], now: () => t, regrade: (c) => loop.regrade(c) });
    answers.push('no');
    await refuses(cards.act('regrade', parseCard({ key: `stall:${s.root}`, runId: s.run })), 502, '그대로');
    expect((await cards.view()).acts).toEqual([]);
    answers.push(GOOD);
    const out = await cards.act('regrade', parseCard({ key: `stall:${s.root}`, runId: s.run }));
    expect(out.say).toContain('멈춤을 풀었어요');
    expect(out.run).toBeUndefined();
    expect((await cards.view()).acts).toMatchObject([{ card: `stall:${s.root}`, action: 'regrade' }]);
    // no loop wired → 503, nothing written
    const bare = createCardActs({ root: path.join(home, 'x'), jobs: {} as never, approvals, engines: async () => [], modes: ['msg'], now: () => t });
    await refuses(bare.act('regrade', parseCard({ key: 'stall:jobs:a' })), 503, '쓸 수 없어요');
  });

  it('setEnabled and kill during a re-grade keep its claim and stall, and file after it (state.lock)', async () => {
    const { loop } = mk();
    const s = await stall(loop);
    let open!: () => void;
    gate = new Promise<void>((res) => { open = res; });
    answers.push(GOOD);
    const first = loop.regrade(card(s));
    await claimed();
    expect((await stateOf()).regrading).toHaveProperty(s.root);
    await loop.setEnabled(false);
    await loop.setEnabled(true);
    await loop.kill([]);
    const mid = await stateOf();
    expect(mid.regrading).toHaveProperty(s.root);
    expect(mid.stalled).toHaveLength(1);
    await fs.rm(path.join(root, 'loop', 'KILL'), { force: true });
    open();
    expect((await first).pass).toBe(true);
    const end = await stateOf();
    expect(end.stalled).toEqual([]);
    expect(end.regrading).toBeUndefined();
  });

  it('setEnabled and kill wait for state.lock: while it is held, setEnabled changes nothing; kill still stops, and no lock is left behind', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    const lock = path.join(root, 'loop', 'state.lock');
    await fs.writeFile(lock, `${process.pid} 0 held`);
    await refuses(loop.setEnabled(false), 409, '스위치');
    expect(JSON.parse(await fs.readFile(path.join(root, 'loop', 'config.json'), 'utf8')).enabled).toBe(true);
    const before = (await stateOf()).last;
    expect(await loop.kill([])).toEqual({ stopped: [] });
    await fs.access(path.join(root, 'loop', 'KILL'));
    expect((await stateOf()).last).toEqual(before); // no state line while the lock was held
    expect(await fs.readFile(lock, 'utf8')).toBe(`${process.pid} 0 held`); // someone else's lock is never removed
    await fs.rm(lock);
    await fs.rm(path.join(root, 'loop', 'KILL'));
    await loop.setEnabled(false);
    await loop.kill([]);
    await expect(fs.access(lock)).rejects.toThrow();
    expect((await stateOf()).last).toMatchObject({ act: 'killed' });
  });
});
