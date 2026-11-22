import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectHarnessFacts, deliverableOf, MAX_CHECKS, HARNESS_HEAD, harnessSection, outputsCited, unresolvedFailures, withHarnessSection } from './harness-facts';
import { createVerify, fixBrief, statusLineOf, type Verdict } from './verify';
import { testFacts } from './test-facts';

const NOW = Date.now() + 60_000;
const helper = path.resolve(import.meta.dirname, '../../../../scripts/msg-evidence');

/** git as the harness sees it: `abc1234` is on main, `def5678` only on the job branch. */
const git = async (_cwd: string, args: string[]): Promise<string | null> => {
  const h = args.find((a) => /^[0-9a-f]{7}$/.test(a));
  if (args[0] === 'log') return h === 'abc1234' ? 'abc1234 블로그 조회수 수집' : h === 'def5678' ? 'def5678 쇼츠 패키지' : null;
  if (args[0] === 'merge-base') return h === 'abc1234' ? '' : null;
  if (args[0] === 'branch') return h === 'abc1234' ? 'main\n' : 'job/x\n';
  return null;
};

async function jobWith(o: { report: string; rc?: number; out?: boolean }) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-'));
  const job = path.join(home, 'jobs', 'j');
  await fs.mkdir(path.join(job, 'evidence'), { recursive: true });
  await fs.writeFile(path.join(job, 'BRIEF.md'), '# 목표 실행: blog — 조회수 수집\n');
  await fs.writeFile(path.join(job, 'REPORT.md'), o.report);
  await fs.writeFile(path.join(job, 'evidence', 'views.txt'), 'rows 18\n');
  await fs.writeFile(path.join(job, 'evidence', 'views.txt.command'), 'python3 collect.py\n');
  await fs.writeFile(path.join(job, 'evidence', 'views.txt.rc'), `${o.rc ?? 0}\n`);
  if (o.out !== false) { await fs.mkdir(path.join(job, 'out')); await fs.writeFile(path.join(job, 'out', 'views.csv'), 'day,views\n1,10\n'); }
  return { home, job };
}

describe('하네스 사실', () => {
  it('reads every check and keeps the failed ones even when they sort last by name; the cut count is in the section', async () => {
    // 2026-11-20 video run: 12 checks, the four red `source-*` fetches were past the first 10 by name, and the run passed
    const { home, job } = await jobWith({ report: '산출물: `out/views.csv`\nSTATUS: DONE\n' });
    const ev = path.join(job, 'evidence');
    for (let i = 0; i < 12; i++) { const n = `a${String(i).padStart(2, '0')}.txt`; await fs.writeFile(path.join(ev, n), 'ok\n'); await fs.writeFile(path.join(ev, `${n}.command`), `check ${i}\n`); await fs.writeFile(path.join(ev, `${n}.rc`), '0\n'); }
    for (let i = 0; i < 4; i++) { const n = `source-${i}.txt`; await fs.writeFile(path.join(ev, n), 'HTTP 404\n'); await fs.writeFile(path.join(ev, `${n}.command`), `curl src ${i}\n`); await fs.writeFile(path.join(ev, `${n}.rc`), '1\n'); }
    const h = await collectHarnessFacts({ jobDir: job, cwd: null, report: null, since: 0, home, git, branchCommits: null, citedHashes: [] });
    expect(h.checks).toHaveLength(MAX_CHECKS);
    expect(h.checks.slice(0, 4).map((c) => c.name)).toEqual(['evidence/source-0.txt', 'evidence/source-1.txt', 'evidence/source-2.txt', 'evidence/source-3.txt']);
    expect(h.checksCut).toBe(17 - MAX_CHECKS); // 12 + 4 + views.txt
    expect(deliverableOf(h)).toMatchObject({ failed: 4, any: false, strong: false });
    expect(deliverableOf(h).why).toContain('실패 4(잘림 7)');
    expect(harnessSection(h)).toContain('확인 명령 10개 · 실패 4개 먼저 · 통과·미기록 7개는 잘라서 안 보임(실패는 전부 포함)');
  });

  it('more failures than the cap: all of them kept, and a later green run of the same command too (it is history then)', async () => {
    const { home, job } = await jobWith({ report: 'STATUS: DONE\n' });
    const ev = path.join(job, 'evidence');
    for (let i = 0; i < 12; i++) { const n = `z${String(i).padStart(2, '0')}.txt`; await fs.writeFile(path.join(ev, n), 'bad\n'); await fs.writeFile(path.join(ev, `${n}.command`), `t ${i}\n`); await fs.writeFile(path.join(ev, `${n}.rc`), '2\n'); }
    await new Promise((r) => setTimeout(r, 15));
    await fs.writeFile(path.join(ev, 'zz-green.txt'), 'ok\n'); await fs.writeFile(path.join(ev, 'zz-green.txt.command'), 't 0\n'); await fs.writeFile(path.join(ev, 'zz-green.txt.rc'), '0\n');
    const h = await collectHarnessFacts({ jobDir: job, cwd: null, report: null, since: 0, home, git, branchCommits: null, citedHashes: [] });
    expect(h.checks.filter((c) => c.rc === 2)).toHaveLength(12);
    expect(h.checks.map((c) => c.name)).toContain('evidence/zz-green.txt');
    expect(unresolvedFailures(h.checks)).toHaveLength(11);
    expect(h.checksCut).toBe(1); // views.txt (passing, unrelated)
  });

  it('collects checks with exit codes, outputs with size/sha, commits with main membership', async () => {
    const { home, job } = await jobWith({ report: '산출물: `out/views.csv`, ~/jobs/j/out/none.txt\n커밋: abc1234\nSTATUS: DONE\n' });
    const h = await collectHarnessFacts({ jobDir: job, cwd: null, report: await fs.readFile(path.join(job, 'REPORT.md'), 'utf8'), since: 0, home, git, branchCommits: null, citedHashes: ['abc1234'] });
    expect(h.checks).toEqual([{ name: 'evidence/views.txt', command: 'python3 collect.py', rc: 0, tail: ['rows 18'], fresh: true, at: expect.any(Number) }]);
    expect(h.outputs.map((f) => [f.path, f.size])).toEqual([['out/views.csv', 15]]);
    expect(h.missing).toEqual(['~/jobs/j/out/none.txt']);
    expect(h.commits).toEqual([{ hash: 'abc1234', subject: '블로그 조회수 수집', repo: '~/ai-msg', inMain: true, branches: ['main'] }]);
    expect(deliverableOf(h)).toMatchObject({ passed: 1, failed: 0, outputs: 1, commits: 1, inMain: 1, strong: true, any: true });
  });

  it('goes just above the last STATUS line, replaces itself, and adds no 테스트/STATUS line of its own', async () => {
    const h = { checks: [{ name: 'evidence/a.txt', command: 'npm test', rc: 0, tail: ['Tests 3 passed (3)'], fresh: true }], outputs: [], missing: [], commits: [] };
    const report = '요약\n테스트: npm test → Tests 3 passed (3) (evidence/a.txt)\n\nSTATUS: DONE\n';
    const once = withHarnessSection(report, harnessSection(h));
    expect(once.trimEnd().split('\n').at(-1)).toBe('STATUS: DONE');
    expect(once.indexOf(HARNESS_HEAD)).toBeLessThan(once.lastIndexOf('STATUS'));
    expect(withHarnessSection(once, harnessSection({ ...h, checks: [] }))).not.toContain('evidence/a.txt ·');
    expect(withHarnessSection(once, harnessSection(h))).toBe(once);
    expect(statusLineOf(once)).toBe('DONE');
    expect(await testFacts(once, async () => null)).toHaveLength(1);
    expect(outputsCited('- 산출물: `out/a.md`, ~/games/x/build/index.html.\n산출물 없음')).toEqual(['out/a.md', '~/games/x/build/index.html']);
  });
});

describe('채점: 산출물 먼저', () => {
  const run = (o: Partial<{ cwd: string | null }> = {}) => ({ id: 'jobs:j', name: 'j', path: '~/jobs/j', statusKind: 'done', cwd: null, startedAt: new Date(NOW - 3600_000).toISOString(), account: 'codex', loop: { root: 'goal:blog:2026-11-20:1', depth: 0, from: 'x' }, ...o }) as never;

  it('a deterministic deliverable (commit in main, check exit 0) passes by the rules, no model call, and the REPORT gets the facts', async () => {
    const { home, job } = await jobWith({ report: '결과: blog: 조회수 18일치 수집\n산출물: out/views.csv\n커밋: abc1234\n테스트: python3 collect.py → rows 18 (evidence/views.txt)\nSTATUS: DONE\n' });
    let calls = 0;
    const verify = createVerify({ home, dir: path.join(home, '.msg/loop'), orgGrades: null, now: () => NOW, git, judges: () => [{ by: 'm@a', run: async () => { calls++; return '{"score":10}'; } }] });
    const v = await verify.grade(run());
    expect(v).toMatchObject({ grader: 'rules:artifact', pass: true, score: 80 });
    expect(calls).toBe(0);
    const rep = await fs.readFile(path.join(job, 'REPORT.md'), 'utf8');
    expect(rep).toContain(HARNESS_HEAD);
    expect(rep).toContain('evidence/views.txt · 종료 코드 0');
    expect(rep).toContain('abc1234 블로그 조회수 수집 (~/ai-msg) · main 포함');
    expect(JSON.parse(await fs.readFile(path.join(job, 'harness-facts.json'), 'utf8')).checks[0].rc).toBe(0);
  });

  it('a model miss that is only about the format passes with a deduction when the harness saw the output', async () => {
    const { home } = await jobWith({ report: '산출물: out/views.csv\n테스트: python3 collect.py → rows 17 (evidence/views.txt)\nSTATUS: DONE\n' });
    const verify = createVerify({ home, dir: path.join(home, '.msg/loop'), orgGrades: null, now: () => NOW, git, judges: () => [{ by: 'm@a', run: async () => '{"score":55,"issues":["테스트 evidence 끝줄 불일치"]}' }] });
    const v = (await verify.grade(run()))!;
    expect(v).toMatchObject({ pass: true, score: 70, grader: 'm@a' });
    expect(v.issues[0]).toMatch(/^형식만 미달 — 산출물 확인됨/);
  });

  it('a failed check (exit ≠ 0) is never a pass by the rules; a quality miss still goes back', async () => {
    const { home } = await jobWith({ report: '산출물: out/views.csv\n커밋: abc1234\nSTATUS: DONE\n', rc: 1 });
    const verify = createVerify({ home, dir: path.join(home, '.msg/loop'), orgGrades: null, now: () => NOW, git, judges: () => [{ by: 'm@a', run: async () => '{"score":50,"issues":["조회수 대신 글 수만 셈"]}' }] });
    const v = (await verify.grade(run()))!;
    expect(v).toMatchObject({ pass: false, grader: 'm@a' });
    expect(v.floor).toContain('확인 명령 실패: evidence/views.txt 종료 코드 1');
  });

  it('a red run fixed by a later green run of the same command is not a failure; an unfixed side check is the model\'s call, not a cap', async () => {
    const red = { name: 'evidence/red.txt', command: 'python3 verify.py', rc: 1, tail: ['AssertionError'], fresh: true, at: 1 };
    const green = { name: 'evidence/green.txt', command: 'python3 verify.py', rc: 0, tail: ['PASS'], fresh: true, at: 2 };
    const side = { name: 'evidence/fetch.txt', command: 'curl src', rc: 28, tail: ['timeout'], fresh: true, at: 3 };
    expect(unresolvedFailures([red, green])).toEqual([]);
    expect(unresolvedFailures([{ ...red, at: 3 }, green])).toHaveLength(1);
    expect(deliverableOf({ checks: [red, green], outputs: [{ path: 'out/a.mp4', size: 9, sha: 'x', fresh: true, cited: true }], missing: [], commits: [] })).toMatchObject({ passed: 1, failed: 0, any: true, strong: false });
    const { home, job } = await jobWith({ report: '산출물: out/views.csv\n테스트: python3 collect.py → rows 18 (evidence/views.txt)\nSTATUS: DONE\n' });
    await fs.writeFile(path.join(job, 'evidence', 'fetch.txt'), 'timeout\n');
    await fs.writeFile(path.join(job, 'evidence', 'fetch.txt.command'), `${side.command}\n`);
    await fs.writeFile(path.join(job, 'evidence', 'fetch.txt.rc'), '28\n');
    let prompt = '';
    const verify = createVerify({ home, dir: path.join(home, '.msg/loop'), orgGrades: null, now: () => NOW, git, judges: () => [{ by: 'm@a', run: async (p: string) => { prompt = p; return '{"score":78,"issues":["원문 확인 실패는 남음"]}'; } }] });
    const v = (await verify.grade(run()))!;
    expect(v).toMatchObject({ pass: true, score: 78, grader: 'm@a' });
    expect(v.floor ?? null).toBeNull();
    expect(prompt).toContain('evidence/fetch.txt 종료 코드 28');
  });

  it('at the model cap the loop keeps grading by the rules: output → pass, none → back with "산출물 없음"; without rulesAtCap it waits', async () => {
    const a = await jobWith({ report: '산출물: out/views.csv\nSTATUS: DONE\n' });
    const va = createVerify({ home: a.home, dir: path.join(a.home, '.msg/loop'), orgGrades: null, now: () => NOW, git, judges: () => [] });
    expect(await va.grade(run(), 0, { noModel: true })).toBeNull();
    expect(await va.grade(run(), 0, { noModel: true, rulesAtCap: true })).toMatchObject({ grader: 'rules:cap', pass: true, score: 70 });
    const b = await jobWith({ report: '조사만 함\nSTATUS: DONE\n', out: false });
    await fs.rm(path.join(b.job, 'evidence'), { recursive: true });
    const vb = createVerify({ home: b.home, dir: path.join(b.home, '.msg/loop'), orgGrades: null, now: () => NOW, git, judges: () => [] });
    const v = (await vb.grade(run(), 0, { noModel: true, rulesAtCap: true }))!;
    expect(v).toMatchObject({ grader: 'rules:cap', pass: false, kind: 'quality' });
    expect(v.issues.join(' ')).toContain('산출물 없음');
    expect(v.fixes.join(' ')).toContain('msg-evidence');
  });

  it('the fix brief says what to fix this time, numbered', () => {
    const v = { attempt: 0, grader: 'rules:cap', score: 40, issues: ['산출물 없음'], fixes: ['out/ 에 파일을 만든다', '확인 명령을 돌린다'] } as unknown as Verdict;
    const b = fixBrief({ original: '# x', verdict: v, reportPath: '~/jobs/j' });
    expect(b).toContain('## 이번엔 이걸 고쳐라\n1. out/ 에 파일을 만든다\n2. 확인 명령을 돌린다');
    expect(b).not.toContain('읽기 전용 수정');
  });

  it('a fix run sent back for missing live shots carries the shot checklist; other fix runs do not', () => {
    const miss = { attempt: 0, grader: 'rules:cap', score: 55, issues: ['화면 항목인데 라이브 샷 부족: 390 · 상세·펼친 보기'], fixes: [] } as unknown as Verdict;
    const b = fixBrief({ original: '# x', verdict: miss, reportPath: '~/jobs/j' });
    expect(b).toContain('## 라이브 샷 체크리스트');
    expect(b).toContain('1440');
    expect(b).toContain('1024–1100');
    expect(b).toContain('390');
    expect(b).toContain('상세·펼친 보기');
    const other = { attempt: 0, grader: 'rules:cap', score: 40, issues: ['산출물 없음'], fixes: [] } as unknown as Verdict;
    expect(fixBrief({ original: '# x', verdict: other, reportPath: '~/jobs/j' })).not.toContain('라이브 샷 체크리스트');
  });
});

describe('msg-evidence', () => {
  it('runs in the work folder, writes the job folder evidence with command and exit code, prints the 테스트 line', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-ev-'));
    const job = path.join(home, 'job'), work = path.join(home, 'work');
    await fs.mkdir(job); await fs.mkdir(work);
    const r = spawnSync('python3', [helper, 'n', '--', 'pwd; echo "Tests 2 passed (2)"'], { cwd: work, env: { ...process.env, MSG_JOB_DIR: job }, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(await fs.readFile(path.join(job, 'evidence', 'n.txt'), 'utf8')).toBe(`${await fs.realpath(work)}\nTests 2 passed (2)\n`);
    expect((await fs.readFile(path.join(job, 'evidence', 'n.txt.rc'), 'utf8')).trim()).toBe('0');
    const line = r.stdout.trim().split('\n').at(-1)!;
    expect(line).toBe('테스트: pwd; echo "Tests 2 passed (2)" → Tests 2 passed (2) (evidence/n.txt) · 종료 코드 0');
    expect((await testFacts(line, async (rel) => fs.readFile(path.join(job, rel), 'utf8')))[0]!.comparison).toBe('match');
    expect(spawnSync('python3', [helper, 'f', '--', 'exit 3'], { cwd: work, env: { ...process.env, MSG_JOB_DIR: job } }).status).toBe(3);
  });
});
