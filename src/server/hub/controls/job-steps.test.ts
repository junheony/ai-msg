import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { guestMayRequest } from '../../guest';
import { briefPlan, parseChecklist, readSteps, revertToStep } from './job-steps';
import { jobBranch } from './job-worktree';
import { createJobs, rulesFooter, stepsFooter } from './jobs';

const sh = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
let home = '';
let main = '';

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'l11-'));
  main = path.join(home, 'ai-msg');
  await fs.mkdir(main, { recursive: true });
  sh(main, 'init', '-q', '-b', 'main');
  sh(main, 'config', 'user.email', 't@example.com');
  sh(main, 'config', 'user.name', 'tester');
  await fs.writeFile(path.join(main, 'a.txt'), 'base\n');
  sh(main, 'add', '-A');
  sh(main, 'commit', '-qm', 'base');
});

const mkJobs = () => createJobs({ home, spawnDetached: async () => 4242424, proc: async () => null, pickClaude: async () => 'b' });
const start = async (brief = '# 작업\n1. 첫째 일\n2. 둘째 일\n3. 셋째 일') => {
  const jobs = mkJobs();
  const out = await jobs.create({ mode: 'msg', engine: 'codex', brief, cwd: main });
  const jobDir = path.join(home, 'jobs', path.basename(out.jobDir));
  return { jobs, id: out.run.id, jobDir, wt: path.join(jobDir, 'wt') };
};
const commit = async (wt: string, file: string, text: string, msg: string) => {
  await fs.writeFile(path.join(wt, file), text);
  sh(wt, 'add', '-A');
  sh(wt, 'commit', '-qm', msg);
};

describe('작업마다 독립 worktree', () => {
  it('a job launched in the main checkout gets its own worktree + branch, and main is left alone', async () => {
    const headBefore = sh(main, 'rev-parse', 'HEAD');
    const { jobDir, wt } = await start();
    const meta = JSON.parse(await fs.readFile(path.join(jobDir, 'msg-job.json'), 'utf8')) as { cwd: string; worktree: { path: string; branch: string; base: string } };
    expect(meta.cwd).toBe(wt);
    expect(meta.worktree).toMatchObject({ path: wt, branch: jobBranch(jobDir), base: headBefore });
    expect(sh(wt, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(jobBranch(jobDir));
    expect(sh(main, 'rev-parse', 'HEAD')).toBe(headBefore);
    expect(sh(main, 'status', '--porcelain')).toBe('');
    expect(sh(main, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    const brief = await fs.readFile(path.join(jobDir, 'BRIEF.md'), 'utf8');
    expect(brief).toMatch(/전용 git worktree/);
    expect(brief).toMatch(/PROGRESS\.md/);
    expect(brief).not.toMatch(/메인 체크아웃입니다/);
  });
  it('two jobs at once get two different worktrees', async () => {
    const a = await start('# 하나\n일 하나');
    const b = await start('# 둘\n일 둘');
    expect(a.wt).not.toBe(b.wt);
    expect(sh(a.wt, 'rev-parse', '--abbrev-ref', 'HEAD')).not.toBe(sh(b.wt, 'rev-parse', '--abbrev-ref', 'HEAD'));
  });
  it('refuses (409) instead of falling back to the main checkout when the worktree cannot be made', async () => {
    const jobs = createJobs({ home, spawnDetached: async () => 1, proc: async () => null, makeWorktree: async () => { throw new Error('fatal: x'); } });
    await expect(jobs.create({ mode: 'msg', engine: 'codex', brief: '# 작업\n할 일', cwd: main })).rejects.toMatchObject({ status: 409 });
  });
  it('a job in some other folder is left as asked, and the footer adds no worktree rule', async () => {
    expect(stepsFooter('/h/jobs/j', '/h/ai-msg-x', '/h')).toEqual([]);
    expect(rulesFooter('/h/jobs/j', '/h/jobs/j/wt', '/h')).toMatch(/이 단계로 되돌리기/);
  });
});

describe('진행 단계', () => {
  it('reads checklists and numbered brief items', () => {
    expect(parseChecklist('# 계획\n- [x] 첫째\n- [ ] 둘째 **굵게**\n메모')).toEqual([{ text: '첫째', done: true }, { text: '둘째 굵게', done: false }]);
    expect(parseChecklist('없음')).toBeNull();
    expect(briefPlan('# t\n1. 가\n2) 나\n일반 줄', false)).toEqual([{ text: '가', done: false }, { text: '나', done: false }]);
    expect(briefPlan('1. 하나만', true)).toEqual([]);
  });
  it('lists the job commits oldest first, without a hash on the public side, plan from PROGRESS.md', async () => {
    const { jobs, id, jobDir, wt } = await start();
    await fs.writeFile(path.join(jobDir, 'PROGRESS.md'), '- [x] 첫째\n- [ ] 둘째\n');
    await commit(wt, 'a.txt', 'one\n', '첫째 끝냄');
    await commit(wt, 'a.txt', 'two\n', '둘째 끝냄');
    const st = await jobs.steps(id);
    expect(st.tracked).toBe(true);
    expect(st.planFrom).toBe('progress');
    expect(st.plan).toEqual([{ text: '첫째', done: true }, { text: '둘째', done: false }]);
    expect(st.checkpoints.map((c) => [c.n, c.subject, c.latest])).toEqual([[1, '첫째 끝냄', false], [2, '둘째 끝냄', true]]);
  });
  it('falls back to the brief items; a job with no branch of its own has no checkpoints', async () => {
    const { jobs, id } = await start();
    const st = await jobs.steps(id);
    expect(st.planFrom).toBe('brief');
    expect(st.plan.map((p) => p.text)).toEqual(['첫째 일', '둘째 일', '셋째 일']);
    expect(st.checkpoints).toEqual([]);
    const none = await readSteps({ worktree: null, jobDir: home, brief: '', finished: false });
    expect(none).toEqual({ tracked: false, plan: [], checkpoints: [], planFrom: null });
  });
});

describe('이 단계로 되돌리기', () => {
  it('adds ONE revert commit on the job branch; history and main are untouched', async () => {
    const { jobs, id, wt } = await start();
    await commit(wt, 'a.txt', 'one\n', '첫째');
    await commit(wt, 'b.txt', 'two\n', '둘째');
    await commit(wt, 'a.txt', 'three\n', '셋째');
    const before = sh(wt, 'rev-parse', 'HEAD');
    const mainHead = sh(main, 'rev-parse', 'HEAD');
    const out = await jobs.revertTo(id, 1);
    expect(out.undone).toBe(2);
    expect(await fs.readFile(path.join(wt, 'a.txt'), 'utf8')).toBe('one\n');
    await expect(fs.access(path.join(wt, 'b.txt'))).rejects.toBeTruthy();
    expect(sh(wt, 'rev-list', '--count', `${mainHead}..HEAD`)).toBe('4');
    expect(sh(wt, 'rev-parse', 'HEAD~1')).toBe(before);
    expect(sh(wt, 'log', '-1', '--format=%s')).toMatch(/^revert: 1단계 첫째 시점으로 되돌리기 \(커밋 2개\)/);
    expect(sh(main, 'rev-parse', 'HEAD')).toBe(mainHead);
    expect(sh(wt, 'status', '--porcelain')).toBe('');
  });
  it('refuses the newest step, an unknown step, unsaved edits and a running worker', async () => {
    const { jobs, id, wt } = await start();
    await commit(wt, 'a.txt', 'one\n', '첫째');
    await commit(wt, 'a.txt', 'two\n', '둘째');
    await expect(jobs.revertTo(id, 2)).rejects.toMatchObject({ status: 409 });
    await expect(jobs.revertTo(id, 9)).rejects.toMatchObject({ status: 404 });
    await fs.writeFile(path.join(wt, 'a.txt'), 'dirty\n');
    await expect(jobs.revertTo(id, 1)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/저장하지 않은/) });
    expect(await fs.readFile(path.join(wt, 'a.txt'), 'utf8')).toBe('dirty\n');
    const live = createJobs({ home, spawnDetached: async () => process.pid, proc: async (pid) => ({ pid, alive: true, startTime: 'x', cwd: null, cmdline: '', cgroup: '' }) });
    const run = await live.create({ mode: 'msg', engine: 'codex', brief: '# 돌아가는 일\n할 일', cwd: main });
    await expect(live.revertTo(run.run.id, 1)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/아직 돌고/) });
  });
  it('leaves nothing half-done when the revert conflicts', async () => {
    const { wt } = await start();
    await commit(wt, 'a.txt', 'one\n', '첫째');
    await commit(wt, 'a.txt', 'two\n', '둘째');
    await commit(wt, 'a.txt', 'three\n', '셋째');
    const meta = JSON.parse(await fs.readFile(path.join(path.dirname(wt), 'msg-job.json'), 'utf8')) as { worktree: { path: string; base: string } };
    const headBefore = sh(wt, 'rev-parse', 'HEAD');
    const calls: string[] = [];
    // a conflict is simulated through a git runner that fails the revert itself
    const git = async (cwd: string, args: string[]) => { calls.push(args.join(' ')); if (args[0] === 'revert' && args[1] === '--no-commit') throw new Error('CONFLICT (content)'); if (args[1] === '--abort') return ''; return sh(cwd, ...args); };
    await expect(revertToStep({ worktree: meta.worktree, sha: sh(wt, 'rev-parse', 'HEAD~2'), git })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/아무것도 바꾸지 않았/) });
    expect(calls).toContain('revert --abort');
    expect(sh(wt, 'rev-parse', 'HEAD')).toBe(headBefore);
  });
});

describe('오너 전용', () => {
  it('a guest cannot read steps or press 되돌리기', () => {
    const scope = { tabs: ['nexus', 'trading', 'quant'], owners: [] };
    expect(guestMayRequest('POST', '/api/hub/ctl/runs/jobs%3Ax/revert', scope)).toBe(false);
    expect(guestMayRequest('GET', '/api/hub/ctl/runs/jobs%3Ax/steps', scope)).toBe(false);
  });
});
