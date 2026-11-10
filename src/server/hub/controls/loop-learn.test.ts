import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from './approvals';
import { createJobs, type ProcInfo } from './jobs';
import { createLoop, type Pick } from './loop';
import { createLearn, lessonsSection, parseHooks, parseTests, type LoopMetric } from './loop-learn';
import { draftNext } from './next';

const NOW = Date.parse('2026-11-09T03:00:00Z');

describe('loop-learn helpers', () => {
  it('reads the last stated test count in a report', () => {
    expect(parseTests('npm test\n Tests  2 failed | 5293 passed (5295)\n')).toEqual({ passed: 5293, failed: 2, total: 5295, passRate: 1 });
    expect(parseTests('first: 3 passed, 1 failed\nfinal: 4 passed\n')).toMatchObject({ passed: 4, failed: 0, passRate: 1 });
    expect(parseTests('통과 40/42')).toMatchObject({ passed: 40, failed: 2, total: 42, passRate: 0.952 });
    expect(parseTests('## 요약\n화면만 고침\nSTATUS: DONE')).toBeNull();
    expect(parseTests(null)).toBeNull();
  });
  it('reads only the 테스트: line of a report that has one', () => {
    // #67: an older log quoted in a proposal paragraph must not win over the stated run
    expect(parseTests('테스트: npx vitest run → Tests 33 passed (33)\n## 다음 단계\n지난 로그 `Tests 1 failed | 32 passed (33)` 처럼 읽혔다')).toMatchObject({ passed: 33, failed: 0 });
    // #69: a tally line with pass=35 is not a count
    expect(parseTests('테스트: npm test → Tests 69 passed (69)\n집계 verdict 번호 pass=35 fail=34 이전 보고서')).toMatchObject({ passed: 69, failed: 0 });
    expect(parseTests('테스트: 안 돌림 — 읽기 전용 잡\n지난번 4 passed, 19 failed')).toBeNull();
    expect(parseTests('## 요약\n12 passed, 1 failed\nSTATUS: DONE')).toMatchObject({ passed: 12, failed: 1 });
    // #73: a real failure stated on the 테스트 line stays a failure
    expect(parseTests('- 테스트: npx vitest run → Tests 3 failed | 40 passed (43)')).toMatchObject({ passed: 40, failed: 3 });
  });
  it('writes the newest lessons first, at most max, and nothing without lessons', () => {
    expect(lessonsSection([])).toBe('');
    const ls = [1, 2, 3].map((i) => ({ ts: `2026-11-0${i}T00:00:00Z`, kind: 'rejected' as const, ref: `a${i}`, title: `초안 ${i}`, note: i === 3 ? '배포는 아직' : '' }));
    const s = lessonsSection(ls, 2);
    expect(s.split('\n').filter((l) => l.startsWith('- '))).toEqual(['- 오너가 거절: 초안 3 — 배포는 아직', '- 오너가 거절: 초안 2']);
  });
  it('keeps the stage-2 hooks off unless switched on, with a sane batch time', () => {
    expect(parseHooks(null)).toEqual({ preview: { enabled: false }, batchApproval: { enabled: true, at: '09:00' } });
    expect(parseHooks({ batchApproval: { enabled: false } }).batchApproval.enabled).toBe(false);
    expect(parseHooks({ preview: { enabled: 'yes' }, batchApproval: { enabled: true, at: '25:00' } })).toEqual({ preview: { enabled: false }, batchApproval: { enabled: true, at: '09:00' } });
    expect(parseHooks({ batchApproval: { enabled: true, at: '18:30' } }).batchApproval.at).toBe('18:30');
  });
  it('puts the lessons section into a draft without making it risky', () => {
    const run = { id: 'jobs:a', name: 'a', path: '~/jobs/a', title: 'A', statusKind: 'done' as const, status: 'DONE', reason: null, cwd: '~/ai-msg-wt' };
    const lessons = lessonsSection([{ ts: 'x', kind: 'rejected', ref: 'r1', title: '배포까지 한 번에 하자는 초안', note: '' }]);
    const d = draftNext({ run, report: '## 다음 단계\n- 테스트 추가\n', brief: null, lessons });
    expect(d.brief).toContain('## 지난 거절·되돌림·채점 지적 (자동 포함)');
    expect(d.brief.indexOf('지난 거절')).toBeLessThan(d.brief.indexOf('## 지킬 것'));
    expect(d.risks).toEqual([]);
  });
});

describe('the loop learns', () => {
  let home: string, root: string, t: number;
  let procs: Map<number, ProcInfo>;
  let spawned: string[];
  let nextPid: number;
  const pick: Pick = { account: 'c', weeklyPct: 40, ok: true };
  let reverts: Record<string, { sha: string; subject: string }[]>;

  const mk = (o: { stage2?: Parameters<typeof createLoop>[0]['stage2'] } = {}) => {
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const learn = createLearn({
      dir: path.join(root, 'loop'), home, now: () => t, approvals,
      reverts: async (cwd) => reverts[cwd] ?? [],
      report: (r) => fs.readFile(path.join(home, r.path.slice(2), 'REPORT.md'), 'utf8').catch(() => null),
    });
    const jobs = createJobs({
      home, now: () => t, selfPid: 10, parentPid: 9, pickClaude: async () => 'c', lessons: () => learn.lessonLines(),
      spawnDetached: async (argv, op) => { const pid = nextPid++; spawned.push(op.cwd); procs.set(pid, { pid, alive: true, startTime: 's', cwd: op.cwd, cmdline: argv.join('\0'), cgroup: '' }); await fs.writeFile(op.logFile, 'started\n'); return pid; },
      proc: async (pid) => procs.get(pid) ?? null,
      kill: (pid) => { const p = procs.get(pid); if (p) p.alive = false; },
    });
    const loop = createLoop({ root, home, now: () => t, jobs, approvals, learn, pick: async () => pick, openAiLimited: async () => false, ...o });
    return { approvals, learn, jobs, loop };
  };
  const touch = async (d: string) => { for (const n of await fs.readdir(d)) await fs.utimes(path.join(d, n), t / 1000, t / 1000); };
  const job = async (name: string, report: string) => {
    const d = path.join(home, 'jobs', name);
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), `# ${name}\n작업 폴더: \`~/ai-msg-wt\`\n`);
    await fs.writeFile(path.join(d, 'REPORT.md'), report);
    await touch(d);
  };
  const finish = async (report: string) => {
    const names = (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-'));
    const d = path.join(home, 'jobs', names.sort().at(-1)!);
    await fs.writeFile(path.join(d, 'REPORT.md'), report);
    await touch(d);
    for (const p of procs.values()) p.alive = false;
    t += 60_000;
    return d;
  };
  const metrics = async (): Promise<LoopMetric[]> => (await fs.readFile(path.join(root, 'loop', 'metrics.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as LoopMetric);

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'learn-'));
    root = path.join(home, '.msg');
    await fs.mkdir(path.join(home, 'ai-msg-wt'), { recursive: true });
    await fs.writeFile(path.join(home, 'ai-msg-wt', '.git'), `gitdir: ${home}/ai-msg/.git/worktrees/ai-msg-wt\n`);
    await fs.mkdir(path.join(home, 'ai-msg', '.git'), { recursive: true });
    t = NOW; procs = new Map(); spawned = []; nextPid = 7000; reverts = {};
  });

  it('writes one metrics line per ended loop job: status, time, test pass rate', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 추가\nSTATUS: DONE');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    t += 5 * 60_000;
    await finish('## 요약\n추가함. Tests 10 passed, 2 failed\n## 다음 단계\n- 실패 2건 고치기\nSTATUS: BLOCKED: 테스트 2건 실패');
    await loop.tick();
    const ms = await metrics();
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({ depth: 1, status: 'blocked', engine: 'claude', tests: { passed: 10, failed: 2, total: 12, passRate: 0.833 }, ownerRejected: 0, ownerReverted: 0 });
    expect(ms[0]!.durationMs).toBeGreaterThan(0);
    // measured once only
    t += 60_000;
    await loop.tick();
    expect(await metrics()).toHaveLength(1);
    const st = await loop.status();
    expect(st.learn).toMatchObject({ lessons: 0, lastMetric: { run: ms[0]!.run } });
  });

  it('turns an owner rejection of a loop draft into a lesson that the next draft carries and the chain counts', async () => {
    const { loop, approvals, jobs } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 1단계\nSTATUS: DONE');
    await loop.tick();
    t += 60_000;
    await finish('## 다음 단계\n- 원격에 git push 하고 배포\nSTATUS: DONE');
    const asked = (await loop.tick()).find((d) => d.act === 'to-approval')!;
    expect(asked.approval).toBeTruthy();
    await approvals.decide(asked.approval!, 'rejected', '배포는 묶어서 내가 한다', 'owner');
    t += 60_000;
    await job('b', '## 다음 단계\n- 문서 정리\nSTATUS: DONE');
    await loop.tick();
    const lessons = await fs.readFile(path.join(root, 'loop', 'lessons.jsonl'), 'utf8');
    expect(lessons).toContain('배포는 묶어서 내가 한다');
    // the hub's 다음 작업 and the loop's own both read it
    const d = await jobs.nextDraft('jobs:b');
    expect(d.brief).toContain('오너가 거절: 다음 작업');
    expect(d.brief).toContain('배포는 묶어서 내가 한다');
    expect(d.risks).toEqual([]);
    // a second sync files nothing new
    const n = lessons.trim().split('\n').length;
    t += 60_000;
    await loop.tick();
    expect((await fs.readFile(path.join(root, 'loop', 'lessons.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(n);
    expect((await loop.status()).learn!.lessons).toBe(n);
  });

  it('files a revert commit in a loop worktree as a lesson and counts it on that job', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 1단계\nSTATUS: DONE');
    await loop.tick();
    reverts[path.join(home, 'ai-msg-wt')] = [{ sha: 'abc1234', subject: 'Revert "Sidebar: 아이콘만"' }];
    t += 60_000;
    await finish('## 요약\n됨\nSTATUS: DONE');
    await loop.tick();
    const lessons = await fs.readFile(path.join(root, 'loop', 'lessons.jsonl'), 'utf8');
    expect(lessons).toContain('Revert \\"Sidebar: 아이콘만\\"');
    expect((await metrics())[0]).toMatchObject({ ownerReverted: 1 });
  });

  it('a manual lesson is kept, and an empty one refused', async () => {
    const { learn } = mk();
    await learn.addLesson('터미널 전용 상단바를 다시 만들지 말 것', '허브와 같은 셸');
    await expect(learn.addLesson('  ')).rejects.toThrow();
    expect(await learn.lessonLines()).toContain('- 오너 메모: 터미널 전용 상단바를 다시 만들지 말 것 — 허브와 같은 셸');
  });

  it('stage-2 batch is on by default (one approval card a day); hooks.json enabled:false sends drafts one by one', async () => {
    const batched: string[] = [];
    const { loop } = mk({ stage2: { batch: async (r) => { batched.push(r.title); return 'batch-20261109'; } } });
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 원격에 git push\nSTATUS: DONE');
    const d = (await loop.tick()).at(-1)!;
    expect(d).toMatchObject({ act: 'to-approval', approval: 'batch-20261109' });
    expect(d.why).toContain('(묶음)');
    expect(batched).toHaveLength(1);
    await fs.writeFile(path.join(root, 'loop', 'hooks.json'), JSON.stringify({ batchApproval: { enabled: false } }));
    t += 60_000;
    await job('b', '## 다음 단계\n- 태그 push\nSTATUS: DONE');
    const e = (await loop.tick()).at(-1)!;
    expect(e).toMatchObject({ act: 'to-approval' });
    expect(e.approval).not.toBe('batch-20261109');
    expect(batched).toHaveLength(1);
  });

  it('an off loop learns nothing and writes nothing', async () => {
    const { loop } = mk();
    await job('a', '## 다음 단계\n- x\nSTATUS: DONE');
    expect(await loop.tick()).toEqual([]);
    await expect(fs.access(path.join(root, 'loop'))).rejects.toThrow();
  });
});
