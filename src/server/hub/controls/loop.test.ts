import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { jobNameOf, mergeActivity, parseActivity, readActivity } from './activity';
import { createApprovals } from './approvals';
import { createJobs, reportStatus, reportSummary, statusReason, type ProcInfo, type RunItem } from './jobs';
import { createLoop, execCap, kstDay, parseConfig, type LoopDecision, type Pick } from './loop';
import { parsePick } from './loop-live';
import { createRouter } from './router';
import { briefWorkDir, draftNext, failureKey, nextItems, risksOf } from './next';

const NOW = Date.parse('2026-11-09T03:00:00Z');

/* ───────── REPORT status, reason, summary ───────── */

describe('report status', () => {
  it('reads DONE variants as done, RUNNING as not final, and the BLOCKED reason', () => {
    expect(reportStatus('x\nSTATUS: DONE_WITH_CONCERNS\n').kind).toBe('done');
    expect(reportStatus('x\nSTATUS: VALIDATED\n').kind).toBe('done');
    expect(reportStatus('x\nSTATUS: RUNNING\n').kind).toBe('none');
    const b = reportStatus('x\nSTATUS: BLOCKED: npm ci 실패 (network)\n');
    expect(b.kind).toBe('blocked');
    expect(statusReason(b.status)).toBe('npm ci 실패 (network)');
  });
  it('summarises the first prose paragraph, not headings or tables', () => {
    expect(reportSummary('# REPORT\n\n| a | b |\n\n## 요약\n\n**터미널**을 허브 셸로 옮겼다.\n둘째 줄.\n\nSTATUS: DONE')).toBe('터미널을 허브 셸로 옮겼다. 둘째 줄.');
  });
});

/* ───────── activity lines ───────── */

describe('activity lines', () => {
  const home = '/home/u';
  it('maps job_dir to a ~/jobs name only', () => {
    expect(jobNameOf(home, '~/jobs/20261109-x')).toBe('20261109-x');
    expect(jobNameOf(home, '/home/u/jobs/a/')).toBe('a');
    expect(jobNameOf(home, 'b')).toBe('b');
    expect(jobNameOf(home, '~/ai-msg')).toBeNull();
    expect(jobNameOf(home, '~/jobs/../x')).toBeNull();
    expect(jobNameOf(home, '~/jobs/a/b')).toBeNull();
  });
  it('rejects malformed lines', () => {
    expect(parseActivity('{"ts":"2026-11-09T00:00:00Z","bot":"grok","title":"t","status":"done"}', home, 'g.jsonl')).toMatchObject({ bot: 'grok', status: 'done', job: null });
    expect(parseActivity('{"ts":"x","bot":"grok","title":"t","status":"done"}', home, 'f')).toBeNull();
    expect(parseActivity('{"ts":"2026-11-09T00:00:00Z","bot":"grok","title":"t","status":"weird"}', home, 'f')).toBeNull();
    expect(parseActivity('[1]', home, 'f')).toBeNull();
    expect(parseActivity('not json', home, 'f')).toBeNull();
  });
  it('reads the last week, newest first, and folds lines into runs', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'act-'));
    await fs.mkdir(path.join(root, 'activity'));
    const line = (o: Record<string, unknown>) => JSON.stringify(o) + '\n';
    await fs.writeFile(path.join(root, 'activity', 'grok.jsonl'), [
      line({ ts: '2026-10-01T00:00:00Z', bot: 'grok', title: 'old', status: 'done' }),
      line({ ts: '2026-11-09T01:00:00Z', bot: 'grok', title: 'NEXUS 조사', status: 'blocked', detail: 'ssh 거부', job_dir: '~/jobs/j1' }),
      line({ ts: '2026-11-09T02:00:00Z', bot: 'grok', title: '쇼츠 점검', status: 'running' }),
      'garbage\n',
    ].join(''));
    const lines = await readActivity({ root, home, now: NOW });
    expect(lines.map((l) => l.title)).toEqual(['쇼츠 점검', 'NEXUS 조사']);
    const run = { id: 'jobs:j1', root: 'jobs', name: 'j1', statusKind: 'none', alive: false, working: false, status: null, endedAt: null, summary: null, reason: null } as unknown as RunItem;
    const out = mergeActivity([run], lines, { now: NOW });
    expect(out[0]).toMatchObject({ bot: 'grok', statusKind: 'blocked', reason: 'ssh 거부' });
    expect(out[1]).toMatchObject({ root: 'act', source: 'activity', working: true, statusKind: 'none', hasReport: false });
    expect(out[1]!.id).toMatch(/^act:[0-9a-f]{12}$/);
  });
  it('lets the folder REPORT win over the bot line', () => {
    const run = { id: 'jobs:j1', root: 'jobs', name: 'j1', statusKind: 'done', alive: false, status: 'DONE', summary: 's' } as unknown as RunItem;
    const out = mergeActivity([run], [{ ts: '2026-11-09T01:00:00Z', bot: 'grok', title: 't', status: 'blocked', detail: 'd', job: 'j1', file: 'g' }], { now: NOW });
    expect(out[0]).toMatchObject({ statusKind: 'done', bot: 'grok' });
  });
});

/* ───────── the next brief ───────── */

const REPORT = `# REPORT

## 요약
허브 정리.

## 다음 단계
- 터미널 세션 목록 가상 스크롤
- [ ] 모바일 하단 탭 44px 확인

## 남은 약점
1. 미리보기에 WebSocket 이 없음
- 터미널 세션 목록 가상 스크롤

\`\`\`
## not a heading
\`\`\`

STATUS: DONE
`;

describe('next brief', () => {
  it('collects the next-work items once each, in order', () => {
    const { items, from } = nextItems(REPORT);
    expect(items).toEqual(['터미널 세션 목록 가상 스크롤', '모바일 하단 탭 44px 확인', '미리보기에 WebSocket 이 없음']);
    expect(from).toEqual(['다음 단계', '남은 약점']);
  });
  it('drafts from the BLOCKED reason when the report names no next step', () => {
    const d = draftNext({ run: { id: 'jobs:x', name: 'x', path: '~/jobs/x', title: 'X', statusKind: 'blocked', status: 'BLOCKED: npm 레지스트리 401', reason: 'npm 레지스트리 401', cwd: null }, report: '# R\nSTATUS: BLOCKED: npm 레지스트리 401', brief: '# X\n작업 폴더: `~/ai-msg-x`\n' });
    expect(d.items[0]).toContain('npm 레지스트리 401');
    expect(d.from).toEqual(['STATUS']);
    expect(d.cwd).toBe('~/ai-msg-x');
    expect(d.empty).toBe(false);
    expect(d.risks).toEqual([]);
  });
  it('is empty for a DONE report without next steps', () => {
    expect(draftNext({ run: { id: 'jobs:x', name: 'x', path: '~/jobs/x', title: 'X', statusKind: 'done', status: 'DONE', reason: null, cwd: null }, report: '# R\n잘 됨\nSTATUS: DONE', brief: null }).empty).toBe(true);
  });
  it('flags merge, deploy, push, delete, restart and trading asks — but not lines that forbid them', () => {
    expect(risksOf('- main 에 merge 하고 배포')).toEqual(['merge', 'deploy']);
    expect(risksOf('- git push origin feat/x')).toEqual(['push']);
    expect(risksOf('- 오래된 shots 폴더 삭제')).toEqual(['delete']);
    expect(risksOf('- systemctl --user restart ai-msg')).toEqual(['restart']);
    expect(risksOf('- ARMED 켜기')).toEqual(['trading']);
    expect(risksOf('- push·merge·배포 금지\n- 배포 OK 후 활성화\n- never push\n- do not delete files')).toEqual([]);
    // the standing rules of the draft itself are not asks
    const d = draftNext({ run: { id: 'jobs:x', name: 'x', path: '~/jobs/x', title: 'X', statusKind: 'done', status: 'DONE', reason: null, cwd: null }, report: '## 다음 단계\n- 테스트 추가', brief: null });
    expect(risksOf(d.brief)).toEqual([]);
  });
  it('reads the work folder line of a brief', () => {
    expect(briefWorkDir('작업 폴더: ~/ai-msg-termloop (branch x)')).toBe('~/ai-msg-termloop');
    expect(briefWorkDir('cwd: /home/max/ai-msg-a.')).toBe('/home/max/ai-msg-a');
    expect(briefWorkDir('nothing')).toBeNull();
  });
  it('treats the same failure with other numbers as the same', () => {
    expect(failureKey('timeout after 31s in ~/jobs/a')).toBe(failureKey('timeout after 40s in ~/jobs/b'));
    expect(failureKey('npm 401')).not.toBe(failureKey('tsc error'));
  });
});

/* ───────── approvals.request ───────── */

describe('approvals.request', () => {
  it('files a pending request the hub lists, in the msg-approve shape', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'req-'));
    const a = createApprovals({ root, now: () => new Date(NOW) });
    const id = await a.request({ title: 'Next: merge feat/x', detail: 'd', from: 'msg-loop' });
    expect(id).toBe('20261109T030000Z-next-merge-feat-x');
    const { pending } = await a.list();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ id, from: 'msg-loop', kind: 'generic', mode: 'msg' });
    await expect(a.request({ title: 'Next: merge feat/x', detail: 'd', from: 'msg-loop' })).rejects.toMatchObject({ status: 409 });
    expect((await fs.readdir(path.join(root, 'approvals', 'pending'))).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
});

/* ───────── the loop ───────── */

describe('self-improvement loop', () => {
  let home: string, root: string;
  let t: number;
  let procs: Map<number, ProcInfo>;
  let spawned: { argv: string[]; cwd: string }[];
  let pick: Pick;
  let openAi: boolean;
  let nextPid: number;

  const mkJobs = () => createJobs({
    home, now: () => t, selfPid: 10, parentPid: 9, pickClaude: async () => 'c',
    spawnDetached: async (argv, o) => { const pid = nextPid++; spawned.push({ argv, cwd: o.cwd }); procs.set(pid, { pid, alive: true, startTime: 's', cwd: o.cwd, cmdline: argv.join('\0'), cgroup: '' }); await fs.writeFile(o.logFile, 'started\n'); return pid; },
    proc: async (pid) => procs.get(pid) ?? null,
    kill: (pid) => { const p = procs.get(pid); if (p) p.alive = false; },
  });
  const mk = () => { const jobs = mkJobs(); return { jobs, loop: createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi }) }; };
  const job = async (name: string, report: string, brief = `# ${name}\n작업 폴더: \`~/ai-msg-wt\`\n`) => {
    const d = path.join(home, 'jobs', name);
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), brief);
    await fs.writeFile(path.join(d, 'REPORT.md'), report);
    await touch(d);
    return d;
  };
  /** the files' times on the test clock (the loop only continues jobs that ended after the switch went on) */
  const touch = async (d: string) => { for (const n of await fs.readdir(d)) await fs.utimes(path.join(d, n), t / 1000, t / 1000); };
  /** finish the newest loop job with `report` */
  const finish = async (report: string) => {
    const names = (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-'));
    const d = path.join(home, 'jobs', names.sort().at(-1)!);
    await fs.writeFile(path.join(d, 'REPORT.md'), report);
    await touch(d);
    procs.clear();
    t += 60_000;
    return d;
  };

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'loop-'));
    root = path.join(home, '.msg');
    // a linked worktree: .git is a file pointing into the main repo's worktrees/
    await fs.mkdir(path.join(home, 'ai-msg-wt'), { recursive: true });
    await fs.writeFile(path.join(home, 'ai-msg-wt', '.git'), `gitdir: ${home}/ai-msg/.git/worktrees/ai-msg-wt\n`);
    await fs.mkdir(path.join(home, 'ai-msg', '.git'), { recursive: true });
    t = NOW; procs = new Map(); spawned = []; nextPid = 5000; openAi = false;
    pick = { account: 'c', weeklyPct: 40, ok: true };
  });

  it('is off by default and an off tick writes nothing', async () => {
    const { loop } = mk();
    await job('a', '## 다음 단계\n- 테스트 추가\nSTATUS: DONE');
    expect(await loop.tick()).toEqual([]);
    await expect(fs.access(path.join(root, 'loop'))).rejects.toThrow();
    expect(spawned).toHaveLength(0);
    expect((await loop.status()).enabled).toBe(false);
  });

  it('목표 점검: one read-only job per tab a day, the given (worst-first) order; the decision names the tab', async () => {
    const jobs = mkJobs();
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    const gap = (tab: string, alerts: { level: 'down' | 'warn' | 'info'; text: string; since: string }[] = []) => ({ tab, goals: [`${tab} 목표`], source: 's', where: null, file: path.join(home, 'wiki', 'goals', `${tab}.md`), alerts });
    const loop = createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi,
      goals: async () => [{ ...gap('quant', [{ level: 'down', text: 'x', since: '' }]), goals: ['Annual return on deployed capital +30%', 'PASS여도 G2(소액 라이브)는 사용자 승인'] }, gap('msg')] });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 1 }));
    t += 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'quant', engine: 'claude', model: 'opus' });
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'msg' });
    expect(spawned).toHaveLength(2);
    expect((await loop.tick()).at(-1)!.act).not.toBe('launched');
    expect(spawned).toHaveLength(2);
    const st = await loop.status();
    expect(st.goals?.map((g) => g.tab)).toEqual(['quant', 'msg']);
    // the quoted goal (배포·라이브 words) is not an action: the read-only check starts, no approval card
    expect(await fs.readdir(path.join(root, 'approvals', 'pending')).catch(() => [])).toEqual([]);
    // outside the daily cap: they neither count toward it nor stop at it
    expect(st.today).toBe(0);
  });

  it('목표 실행: an output job for the next open item (owner and trading items skipped), never stable, rotating tabs up to 3 a tab a day', async () => {
    const jobs = mkJobs();
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    const dir = path.join(home, 'wiki', 'goals');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'blog.md'), '탭: blog\n목표: 애드포스트\n\n## 루프가 할 일\n- [x] 글 목록 — out/posts.csv\n- [ ] [오너] 애드포스트 신청\n- [ ] 조회수 수집 스크립트 — out/views.csv 18행\n');
    await fs.writeFile(path.join(dir, 'nexus.md'), '탭: nexus\n목표: 순수익\n');
    await fs.writeFile(path.join(dir, 'nexus-live-ready.md'), '## T2\n- [ ] T2 그림자 게이트 통과 — 실전 준비 점검 go live\n- [ ] 순수익 표 — 전략별 비용 차감\n');
    const gap = (tab: string, launch?: { file: string }) => ({ tab, goals: [`${tab} 목표`], source: 's', where: null, file: path.join(dir, `${tab}.md`), alerts: [], ...(launch ? { launch: { next: null, done: 0, total: 2, file: launch.file } } : {}) });
    const loop = createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi,
      goals: async () => [gap('stable', { file: path.join(dir, 'stable-launch.md') }), gap('nexus', { file: path.join(dir, 'nexus-live-ready.md') }), gap('blog')] });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 1, maxClaude: 9, goalPerTabDay: 3 }));
    const briefOf = async (d: LoopDecision) => fs.readFile(path.join(home, d.job!.replace(/^~\//, ''), 'BRIEF.md'), 'utf8');
    t += 60_000;
    // blog first (GOAL_PRIORITY), its open loop item — the owner's AdPost signup is passed over
    const d1 = (await loop.tick()).at(-1)!;
    expect(d1).toMatchObject({ act: 'launched', goal: 'blog', run: expect.stringMatching(/^goal:blog:\d{4}-\d\d-\d\d:1$/) });
    const b1 = await briefOf(d1);
    expect(b1).toContain('목표 실행: blog — 조회수 수집 스크립트');
    expect(b1).not.toContain('읽기 전용으로');
    expect(d1.why).toContain('오너 항목 1개 건너뜀');
    // nexus next: the go-live item is skipped, the net-profit table is done instead (no trading refusal)
    const d2 = (await loop.tick()).at(-1)!;
    expect(d2).toMatchObject({ act: 'launched', goal: 'nexus' });
    expect(await briefOf(d2)).toContain('순수익 표');
    // two goal jobs alive: the third waits; stable never starts
    expect((await loop.tick()).at(-1)!.act).not.toBe('launched');
    for (const d of [d1, d2]) { const jd = path.join(home, d.job!.replace(/^~\//, '')); await fs.writeFile(path.join(jd, 'REPORT.md'), '결과: x\nSTATUS: DONE\n'); await touch(jd); }
    procs.clear();
    t += 60_000;
    const d3 = (await loop.tick()).at(-1)!;
    expect(d3).toMatchObject({ act: 'launched', goal: 'blog', run: expect.stringMatching(/:2$/) });
    expect(d3.why).toContain('같은 항목 2회째');
    // nexus's turn (fewer today), then blog's item — picked twice today and still open — is passed over: the job makes the next step
    const end = async (d: LoopDecision) => { const jd = path.join(home, d.job!.replace(/^~\//, '')); await fs.writeFile(path.join(jd, 'REPORT.md'), 'STATUS: DONE\n'); await touch(jd); procs.clear(); t += 60_000; };
    await end(d3);
    const d4 = (await loop.tick()).at(-1)!;
    expect(d4).toMatchObject({ act: 'launched', goal: 'nexus' });
    await end(d4);
    const d5 = (await loop.tick()).at(-1)!;
    expect(d5).toMatchObject({ act: 'launched', goal: 'blog', run: expect.stringMatching(/:3$/) });
    expect(await briefOf(d5)).toContain('목표 실행: blog — 돈에 가장 가까운 다음 한 걸음');
    await end(d5);
    // 3 a tab a day: blog is done for today
    const d6 = (await loop.tick()).at(-1)!;
    expect(d6).toMatchObject({ act: 'launched', goal: 'nexus', run: expect.stringMatching(/:3$/) });
    await end(d6);
    expect((await loop.tick()).at(-1)!.act).not.toBe('launched');
    expect(spawned.every((s) => !/stable/.test(s.argv.join(' ')))).toBe(true);
    expect(await fs.readdir(path.join(root, 'approvals', 'pending')).catch(() => [])).toEqual([]);
    expect((await loop.status()).today).toBe(0);
  });

  it('목표 항목 [x] 는 루프만: a miss unticks the [x] the job wrote itself, a pass ticks it with the first 산출물', async () => {
    // 2026-11-20 yapping: a goal job graded 42 had ticked its own item, and the item read as done
    const jobs = mkJobs();
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    const dir = path.join(home, 'wiki', 'goals');
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'blog.md');
    await fs.writeFile(file, '탭: blog\n목표: 애드포스트\n\n## 루프가 할 일\n- [x] 글 목록 — out/posts.csv\n- [ ] 조회수 수집 스크립트 — out/views.csv 18행\n');
    const gap = { tab: 'blog', goals: ['blog 목표'], source: 's', where: null, file, alerts: [] };
    let pass = false;
    const verdict = (r: RunItem) => ({ ts: new Date(t).toISOString(), run: r.id, job: path.basename(r.path), path: r.path, score: pass ? 80 : 42, pass, grader: 'haiku@c', worker: null, issues: pass ? [] : ['테스트 1건 실패'], fixes: [], rules: [], next: [], floor: null, attempt: r.loop?.fix ?? 0 });
    const made: ReturnType<typeof verdict>[] = [];
    const verify = { grade: async (r: RunItem) => { const v = verdict(r); made.push(v); return v; }, verdicts: async () => made, today: async () => ({ byModel: 0 }) } as unknown as NonNullable<Parameters<typeof createLoop>[0]['verify']>;
    const loop = createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi, verify, goals: async () => [gap],
      report: async (r) => fs.readFile(path.join(home, r.path.replace(/^~\//, ''), 'REPORT.md'), 'utf8').catch(() => null) });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 5, maxClaude: 9 }));
    t += 60_000;
    const d1 = (await loop.tick()).at(-1)!;
    expect(d1).toMatchObject({ act: 'launched', goal: 'blog' });
    expect(await fs.readFile(path.join(home, d1.job!.replace(/^~\//, ''), 'BRIEF.md'), 'utf8')).toContain('직접 `[x]` 로 바꾸지 않는다');
    // the job ticks its item anyway and ends
    const ticked = (await fs.readFile(file, 'utf8')).replace('- [ ] 조회수 수집 스크립트 — out/views.csv 18행', '- [x] 조회수 수집 스크립트 — out/views.csv 18행 → 결과: out/views.csv');
    await fs.writeFile(file, ticked);
    const finish = async (d: LoopDecision) => { const jd = path.join(home, d.job!.replace(/^~\//, '')); await fs.writeFile(path.join(jd, 'REPORT.md'), '결과: blog: 조회수 18행\n산출물: out/views.csv\nSTATUS: DONE\n'); await touch(jd); procs.clear(); t += 60_000; };
    await finish(d1);
    const ds = await loop.tick();
    const g1 = ds.find((d) => d.act === 'graded')!;
    expect(g1.why).toContain('42점 미달');
    expect(g1.why).toContain('작업이 찍은 [x] 되돌림: blog.md:조회수 수집 스크립트');
    // the miss undoes only the run's tick: the item that was done before stays done
    expect(await fs.readFile(file, 'utf8')).toContain('- [x] 글 목록 — out/posts.csv\n- [ ] 조회수 수집 스크립트 — out/views.csv 18행\n');
    // the fix run (same chain) passes: the loop ticks the item, with the first 산출물 as its 결과
    const fix = ds.find((d) => d.act === 'sent-back')!;
    expect(fix).toBeTruthy();
    pass = true;
    await finish(fix);
    const g2 = (await loop.tick()).find((d) => d.act === 'graded')!;
    expect(g2.why).toContain('항목 [x]: blog.md:조회수 수집 스크립트');
    expect(await fs.readFile(file, 'utf8')).toContain('- [x] 조회수 수집 스크립트 — out/views.csv 18행 → 결과: out/views.csv\n');
  });

  it('목표 항목 [x]: a goal run that ends BLOCKED (no grade) has its own [x] undone; regrade-run re-grades a passed run and unticks on a miss', async () => {
    const jobs = mkJobs();
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    const dir = path.join(home, 'wiki', 'goals');
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'yapping.md');
    await fs.writeFile(file, '탭: yapping\n목표: 키우기\n\n## 루프가 할 일\n');
    const gap = { tab: 'yapping', goals: ['y'], source: 's', where: null, file, alerts: [] };
    let pass = true;
    const made: { pass: boolean }[] = [];
    const verify = { grade: async (r: RunItem) => { const v = { ts: new Date(t).toISOString(), run: r.id, job: path.basename(r.path), path: r.path, score: pass ? 70 : 40, pass, grader: pass ? 'rules:cap' : 'haiku@c', worker: null, issues: pass ? [] : ['확인 명령 실패 4'], fixes: [], rules: [], next: [], floor: null, attempt: 0 }; made.push(v); return v; }, verdicts: async () => made, today: async () => ({ byModel: 0 }) } as unknown as NonNullable<Parameters<typeof createLoop>[0]['verify']>;
    const loop = createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi, verify, goals: async () => [gap],
      report: async (r) => fs.readFile(path.join(home, r.path.replace(/^~\//, ''), 'REPORT.md'), 'utf8').catch(() => null) });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 5, maxClaude: 9 }));
    t += 60_000;
    const d1 = (await loop.tick()).at(-1)!;
    expect(d1).toMatchObject({ act: 'launched', goal: 'yapping' });
    // no item was open: the job writes its own and ticks it, then stops BLOCKED (waiting for a merge approval)
    await fs.appendFile(file, '- [x] 텔레 hot lane 복구 — 회귀 테스트 통과 → 결과: out/fix.md\n');
    const jd = path.join(home, d1.job!.replace(/^~\//, ''));
    await fs.writeFile(path.join(jd, 'REPORT.md'), 'STATUS: BLOCKED: 승인 대기\n'); await touch(jd); procs.clear(); t += 60_000;
    const ds = await loop.tick();
    expect(ds.find((d) => /채점 없이 끝남/.test(d.why))!.why).toContain('작업이 찍은 [x] 되돌림: yapping.md:텔레 hot lane 복구');
    expect(await fs.readFile(file, 'utf8')).toContain('- [ ] 텔레 hot lane 복구 — 회귀 테스트 통과\n');
    // once only: the next tick does not settle the same run again
    expect((await loop.tick()).some((d) => /채점 없이 끝남/.test(d.why))).toBe(false);
    // regrade-run: a wrong item is refused; the right one, graded a miss now, stays unticked (twice: same result)
    const runId = (await jobs.list()).find((r) => r.path === d1.job)!.id;
    await expect(loop.regradeRun(runId, { file, text: '없는 항목' })).rejects.toThrow('그 항목이 없어요');
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('- [ ] 텔레', '- [x] 텔레'));
    pass = false;
    const r1 = await loop.regradeRun(runId, { file, text: '텔레 hot lane 복구' });
    expect(r1).toMatchObject({ pass: false, score: 40 });
    expect(await fs.readFile(file, 'utf8')).toContain('- [ ] 텔레 hot lane 복구 — 회귀 테스트 통과\n');
    const r2 = await loop.regradeRun(runId, { file, text: '텔레 hot lane 복구' });
    expect(r2.before).toMatchObject({ score: 40, pass: false });
    expect(await fs.readFile(file, 'utf8')).toContain('- [ ] 텔레 hot lane 복구 — 회귀 테스트 통과\n');
  });

  describe('운영 고리 자동 할당', () => {

    const al = (mode: string, text: string, level: 'warn' | 'down' = 'warn') => ({ key: `${mode} ${text}`, mode, level, text, since: '2026-11-09T00:00:00Z' });
    let jobsOf: ReturnType<typeof mkJobs>;
    const setup = async (src: { items: ReturnType<typeof al>[]; paused: string[]; waits: string[]; hidden: string[] }) => {
      const jobs = (jobsOf = mkJobs());
      await fs.mkdir(path.join(root, 'loop'), { recursive: true });
      await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 1, maxClaude: 9 }));
      const loop = createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi, assignSource: async () => src });
      t += 60_000;
      return loop;
    };
    const none = { paused: [] as string[], waits: [] as string[], hidden: [] as string[] };
    /** ticks until one decides `act` (a finished job is first handled as a chain: grade / nothing-next), at most 4 */
    const until = async (loop: ReturnType<typeof createLoop>, act: string) => {
      for (let i = 0; i < 4; i++) { const d = (await loop.tick()).at(-1)!; t += 60_000; if (d.act === act) return d; }
      return null;
    };

    it('an idle loop hands each open alert to its field\'s worker, one per tick, Opus, outside the daily cap', async () => {
      const loop = await setup({ ...none, items: [al('video', 'status.json 오래됨'), al('ops', '서브1 정지'), al('quant', '자료 낡음')] });
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', engine: 'claude', model: 'opus', why: expect.stringContaining('영상 자동화') });
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', why: expect.stringContaining('OPS 담당') });
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', why: expect.stringContaining('QUANT 담당') });
      const st = await loop.status(await jobsOf.list());
      expect(st.today).toBe(0);
      expect(st.assigns?.map((a) => a.mode).sort()).toEqual(expect.arrayContaining(['ops', 'video']));
      expect(st.assigns?.find((a) => a.mode === 'video')).toMatchObject({ state: 'running', owner: '영상 자동화' });
      expect(st.assigns?.find((a) => a.mode === 'video')!.line).toMatch(/^담당: 영상 자동화 · 맡김 .+ · 진행 중$/);
    });

    it('skips a paused field, an owner wait and a hidden card; trading fields get a read-only brief', async () => {
      const loop = await setup({ items: [al('game', 'x'), al('ops', 'y'), al('blog', 'z'), al('quant', '자료 낡음')], paused: ['game'], waits: ['alert:ops'], hidden: ['alert:blog'] });
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', why: expect.stringContaining('QUANT 담당 (읽기 전용)') });
      expect((await loop.tick()).at(-1)!.act).not.toBe('launched');
      const briefs = (await Promise.all((await fs.readdir(path.join(home, 'jobs'))).map((n) => fs.readFile(path.join(home, 'jobs', n, 'BRIEF.md'), 'utf8').catch(() => '')))).join('\n');
      expect(briefs).toContain('아무것도 바꾸지 않는다');
    });

    it('the same item twice a day at most; two failed jobs stop it and file ONE card', async () => {
      const loop = await setup({ ...none, items: [al('video', 'status.json 오래됨')] });
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
      await finish('원인 못 찾음\nSTATUS: BLOCKED: 로그 없음');
      expect(await until(loop, 'launched')).not.toBeNull();
      await finish('또 못 찾음\nSTATUS: BLOCKED: 로그 없음');
      const d = await until(loop, 'to-approval');
      expect(d).toMatchObject({ why: expect.stringContaining('두 번 막힘') });
      const n = spawned.length;
      t += 24 * 3600_000;
      expect((await loop.tick()).at(-1)!.act).not.toBe('launched');
      expect(spawned).toHaveLength(n);
      expect((await loop.status(await jobsOf.list())).assigns?.[0]).toMatchObject({ stopped: true, state: 'blocked' });
    });

    it('입력 지문 게이트: 같은 경고 + 지난 점검이 이상 없음 → 건너뜀 / 경고 글이 바뀜·down 이면 실행', async () => {
      const loop = await setup({ ...none, items: [al('blog', 'a'), al('video', 'v', 'down')] });
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', why: expect.stringContaining('담당') });
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
      const n = spawned.length;
      for (const name of (await fs.readdir(path.join(home, 'jobs'))).filter((x) => x.startsWith('20261109-'))) {
        await fs.writeFile(path.join(home, 'jobs', name, 'REPORT.md'), '원인: 점검했으나 이상 없음, 변경 없음\nSTATUS: DONE\n');
        await touch(path.join(home, 'jobs', name));
      }
      procs.clear(); t += 60_000;
      const ds: LoopDecision[] = [];
      for (let i = 0; i < 4; i++) { ds.push(...(await loop.tick())); t += 60_000; }
      expect(ds.some((d) => d.act === 'skipped-unchanged' && d.why.includes('건너뜀'))).toBe(true);
      // the blog warn was skipped, the video `down` item went again
      expect(spawned.length).toBe(n + 1);
      expect(ds.filter((d) => d.act === 'launched').map((d) => d.why).join('\n')).toContain('영상');
    });

    it('이미 하루 두 번 맡긴 항목은 오늘 더 맡기지 않는다', async () => {
      const loop = await setup({ ...none, items: [al('blog', 'a')] });
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
      await finish('고침\nSTATUS: DONE');
      expect(await until(loop, 'launched')).not.toBeNull();
      await finish('고침\nSTATUS: DONE');
      const n = spawned.length;
      expect(await until(loop, 'launched')).toBeNull();
      expect(spawned).toHaveLength(n);
    });

    it('담당에게 맡기기: the owner\'s press is noted and the next tick starts it', async () => {
      const loop = await setup({ ...none, items: [al('game', 'neon 재검증')] });
      expect((await loop.askAssign('game')).say).toContain('게임 스튜디오');
      expect((await loop.status()).assigns?.[0]).toMatchObject({ asked: true, mode: 'game' });
      await expect(loop.askAssign('home')).rejects.toThrow();
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', why: expect.stringContaining('게임 스튜디오') });
      expect((await loop.status()).assigns?.filter((a) => a.asked)).toHaveLength(0);
    });
  });

  it('a 목표 실행 that fails to start is tried twice, not every tick, and does not keep the next tab from starting', async () => {
    const real = mkJobs();
    const jobs = { ...real, create: async (b: Parameters<typeof real.create>[0]) => { if (/nexus/i.test(b.title ?? '')) throw new Error('트레이딩 제어로 보이는 내용 (go live)'); return real.create(b); } } as typeof real;
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    const gap = (tab: string) => ({ tab, goals: [`${tab} 목표`], source: 's', where: null, file: path.join(home, 'wiki', 'goals', `${tab}.md`), alerts: [] });
    const loop = createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi,
      goals: async () => [gap('nexus'), gap('msg')] });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 1 }));
    t += 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'failed', run: expect.stringMatching(/^goal:nexus:/) });
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'msg' });
    t += 21 * 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'failed', run: expect.stringMatching(/^goal:nexus:/) });
    t += 21 * 60_000;
    expect((await loop.tick()).map((d) => d.act)).not.toContain('failed');
  });

  describe('입력 지문 게이트 (skipUnchanged)', () => {
    const setup = async (cfg: Record<string, unknown> = {}) => {
      const jobs = mkJobs();
      await fs.mkdir(path.join(root, 'loop'), { recursive: true });
      const dir = path.join(home, 'wiki', 'goals');
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, 'blog.md');
      await fs.writeFile(file, '탭: blog\n목표: 애드포스트\n\n## 루프가 할 일\n- [ ] 후보 주제 점검 — out/topics.md\n');
      let alerts: { level: 'down' | 'warn' | 'info'; text: string; since: string }[] = [];
      const loop = createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi,
        goals: async () => [{ tab: 'blog', goals: ['blog 목표'], source: 's', where: null, file, alerts }],
        report: async (r) => fs.readFile(path.join(home, r.path.replace(/^~\//, ''), 'REPORT.md'), 'utf8').catch(() => null) });
      await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 5, maxClaude: 9, ...cfg }));
      t += 60_000;
      const first = (await loop.tick()).at(-1)!;
      expect(first).toMatchObject({ act: 'launched', goal: 'blog' });
      const jd = path.join(home, first.job!.replace(/^~\//, ''));
      const end = async (report: string) => { await fs.writeFile(path.join(jd, 'REPORT.md'), report); await touch(jd); procs.clear(); t += 60_000; };
      return { loop, file, end, setAlerts: (a: typeof alerts) => { alerts = a; } };
    };
    const NOCHANGE = '결과: blog: 변경 없음 — 후보 주제 목록 그대로, 이상 없음\nSTATUS: DONE\n';

    it('같은 입력 + 지난 실행이 변화·이상 없음 → 워커를 띄우지 않고 skipped-unchanged 한 줄 (하루 한 번만)', async () => {
      const { loop, end } = await setup();
      await end(NOCHANGE);
      const ds = await loop.tick();
      const skips = ds.filter((d) => d.act === 'skipped-unchanged');
      expect(skips).toHaveLength(1);
      expect(skips[0]).toMatchObject({ goal: 'blog' });
      expect(skips[0]!.why).toContain('건너뜀');
      expect(ds.map((d) => d.act)).not.toContain('launched');
      expect(spawned).toHaveLength(1);
      t += 30 * 60_000;
      expect((await loop.tick()).map((d) => d.act)).not.toContain('skipped-unchanged');
      expect(spawned).toHaveLength(1);
    });

    it('바뀐 입력 → 기존대로 실행', async () => {
      const { loop, end, file } = await setup();
      await end(NOCHANGE);
      await fs.appendFile(file, '- [ ] 새 항목 — out/new.md\n');
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'blog' });
      expect(spawned).toHaveLength(2);
    });

    it('이상 → 기존대로 실행 (열린 경고 · 변경이 있던 보고 · 막힌 지난 실행 · TTL 지남)', async () => {
      const a = await setup();
      await a.end(NOCHANGE);
      a.setAlerts([{ level: 'warn', text: '조회수 수집 24시간 멈춤', since: '' }]);
      expect((await a.loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'blog' });
    });
    it('이상 → 변경이 있던 보고, 막힌 실행, TTL 지남은 다시 실행', async () => {
      const b = await setup();
      await b.end('결과: blog: 새 글 3편 작성\n산출물: out/topics.md\nSTATUS: DONE\n');
      expect((await b.loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'blog' });
    });
    it('이상 → 막힌 지난 실행은 다시 실행', async () => {
      const c = await setup();
      await c.end('변경 없음\nSTATUS: BLOCKED: 사이트 접속 실패\n');
      expect((await c.loop.tick()).map((d) => d.act)).not.toContain('skipped-unchanged');
    });
    it('이상 → 24시간 넘으면 같은 입력이어도 다시 실행', async () => {
      const d = await setup({ skipUnchangedTtlH: 1 });
      await d.end(NOCHANGE);
      t += 2 * 3600_000;
      expect((await d.loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'blog' });
    });
    it('config skipUnchanged:false 면 게이트가 꺼진다', async () => {
      const { loop, end } = await setup({ skipUnchanged: false });
      await end(NOCHANGE);
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'blog' });
      expect(parseConfig({}).skipUnchanged).toBe(true);
      expect(parseConfig({ skipUnchanged: false }).skipUnchanged).toBe(false);
    });
  });

  it('at the daily cap a chain waits but the day\'s 목표 점검 still starts', async () => {
    const jobs = mkJobs();
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 1, dailyCapMax: 1 }));
    let goals: { tab: string; goals: string[]; source: string; where: null; file: string; alerts: never[] }[] = [];
    const loop = createLoop({ root, home, now: () => t, jobs, approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi, goals: async () => goals });
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 추가\nSTATUS: DONE');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    await finish('## 다음 단계\n- 문서 추가\nSTATUS: DONE');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'daily-cap' });
    goals = [{ tab: 'quant', goals: ['Sharpe'], source: '', where: null, file: path.join(home, 'q.md'), alerts: [] }];
    t += 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', goal: 'quant' });
  });

  it('a chain waiting on an owner decision (승인 대기: <id>, still pending) drafts nothing until it is decided', async () => {
    const jobs = mkJobs();
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const loop = createLoop({ root, home, now: () => t, jobs, approvals, pick: async () => pick, openAiLimited: async () => openAi,
      report: (r) => fs.readFile(path.join(r.path.startsWith('~/') ? path.join(home, r.path.slice(2)) : r.path, 'REPORT.md'), 'utf8').catch(() => null),
      pendingApprovals: async () => new Set((await approvals.list()).pending.map((a) => a.id)) });
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 추가\nSTATUS: DONE');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    const id = await approvals.request({ title: 'merge', detail: 'd', from: 'job' });
    await finish(`STATUS: BLOCKED: 머지 승인 필요\n승인 대기: ${id}\n## 다음 단계\n- 머지 후 재시작`);
    const d = (await loop.tick()).at(-1)!;
    expect(d).toMatchObject({ act: 'waiting' });
    expect(d.why).toContain(id);
    expect(spawned).toHaveLength(1);
    await approvals.decide(id, 'approved', '', 'owner');
    t += 60_000;
    expect((await loop.tick()).at(-1)!.act).not.toBe('waiting');
  });

  it('continues only jobs that end after it is switched on, one launch per tick, in the worktree', async () => {
    const { loop } = mk();
    await job('old', '## 다음 단계\n- 예전 일\nSTATUS: DONE');
    t += 60_000;
    await loop.setEnabled(true);
    t += 60_000;
    expect((await loop.tick()).map((d) => d.act)).toEqual(['idle']);
    await job('a', '## 다음 단계\n- 테스트 추가\nSTATUS: DONE');
    await job('b', '## 다음 단계\n- 문서 추가\nSTATUS: DONE');
    t += 60_000;
    const ds = await loop.tick();
    expect(ds.at(-1)).toMatchObject({ act: 'launched', engine: 'claude', depth: 1 });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.cwd).toBe(path.join(home, 'ai-msg-wt'));
    // another chain goes on beside it (up to maxClaude); then both are running → wait
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    expect(spawned).toHaveLength(2);
    expect((await loop.tick()).map((d) => d.act)).toEqual(['busy']);
    const lines = (await fs.readFile(path.join(root, 'loop', 'decisions.jsonl'), 'utf8')).trim().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(3);
  });

  it('with a router: its engine picks the model, its line goes into the decision; the seat check still wins', async () => {
    const jobs = mkJobs();
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const router = createRouter({ home, root, registry: async () => null, now: () => t });
    const loop = createLoop({ root, home, now: () => t, jobs, approvals, pick: async () => pick, openAiLimited: async () => openAi, router });
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- jobs.ts 리팩터 (여러 파일) 구현과 테스트\nSTATUS: DONE');
    t += 60_000;
    const d = (await loop.tick()).at(-1)!;
    expect(d).toMatchObject({ act: 'launched', engine: 'claude', model: 'opus' });
    expect(d.route).toContain('Opus');
    expect(spawned[0]!.argv.join(' ')).toContain('--model opus');
    expect((await fs.readFile(router.paths.verdicts, 'utf8')).trim().split('\n')).toHaveLength(1);
    // a full Claude week: the seat check sends it to Codex whatever the router said
    await finish('## 다음 단계\n- 또 리팩터 (여러 파일)\nSTATUS: DONE');
    pick = { account: 'c', weeklyPct: 95, ok: true };
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', engine: 'codex' });
  });

  it('stops a chain at the chain cap', async () => {

    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 1단계\nSTATUS: DONE');
    for (let i = 1; i <= 3; i++) {
      t += 60_000;
      expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', depth: i });
      await finish(`## 다음 단계\n- ${i + 1}단계\nSTATUS: DONE`);
    }
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'chain-cap', depth: 3 });
    expect(spawned).toHaveLength(3);
  });

  it('stops after the same failure twice and shows the stall', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 고치기\nSTATUS: DONE');
    t += 60_000;
    await loop.tick();
    await finish('STATUS: BLOCKED: npm ci 실패 after 31s');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', depth: 2 });
    await finish('STATUS: BLOCKED: npm ci 실패 after 47s');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'stalled' });
    const st = await loop.status();
    expect(st.stalled[0]!.reason).toContain('npm ci 실패');
    expect(spawned).toHaveLength(2);
  });

  it('a stall waiting on an approval closes by itself once that approval is decided (owner, 2026-11-11: 22시간째 멈춤)', async () => {
    const jobs = mkJobs();
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const loop = createLoop({ root, home, now: () => t, jobs, approvals, pick: async () => pick, openAiLimited: async () => openAi,
      report: (r) => fs.readFile(path.join(r.path.startsWith('~/') ? path.join(home, r.path.slice(2)) : r.path, 'REPORT.md'), 'utf8').catch(() => null),
      pendingApprovals: async () => new Set((await approvals.list()).pending.map((a) => a.id)) });
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 고치기\nSTATUS: DONE');
    t += 60_000;
    await loop.tick();
    await finish('STATUS: BLOCKED: npm ci 실패 after 31s');
    await loop.tick();
    await finish('STATUS: BLOCKED: npm ci 실패 after 47s');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'stalled' });
    // the stalled run's report names an approval; while it is pending the stall stays
    const id = await approvals.request({ title: 'unit 재시작', detail: 'd', from: 'job' });
    const d = await finish(`STATUS: BLOCKED: npm ci 실패 after 47s\n승인 대기: ${id}`);
    await fs.utimes(path.join(d, 'REPORT.md'), (t - 60_000) / 1000, (t - 60_000) / 1000);
    await loop.tick();
    expect((await loop.status()).stalled).toHaveLength(1);
    await approvals.decide(id, 'approved', '', 'owner');
    const ds = await loop.tick();
    expect(ds.find((x) => x.act === 'unstalled')?.why).toContain(id);
    expect((await loop.status()).stalled).toEqual([]);
  });

  it('sends risky drafts to 정하실 일 and never runs them', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 원격에 git push 하기\nSTATUS: DONE');
    t += 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'to-approval' });
    expect(spawned).toHaveLength(0);
    const pend = await fs.readdir(path.join(root, 'approvals', 'pending'));
    expect(pend).toHaveLength(1);
    expect(JSON.parse(await fs.readFile(path.join(root, 'approvals', 'pending', pend[0]!), 'utf8'))).toMatchObject({ from: 'msg-loop' });
  });

  it('skips the main checkout (no worktree maker); a run with no folder goes on in its job folder on Opus', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 보강\nSTATUS: DONE', '# a\n작업 폴더: `~/ai-msg`\n');
    await job('b', '## 다음 단계\n- 문서 보강\nSTATUS: DONE', '# b\n');
    t += 60_000;
    const ds = [...(await loop.tick()), ...(await loop.tick())];
    expect(ds.map((d) => d.act).filter((a) => a !== 'busy').sort()).toEqual(['launched', 'not-worktree']);
    expect(ds.find((d) => d.act === 'launched')).toMatchObject({ run: 'jobs:b', engine: 'claude', model: 'opus' });
    expect(ds.find((d) => d.act === 'not-worktree')).toMatchObject({ run: 'jobs:a' });
    expect(spawned).toHaveLength(1);
  });

  it('uses Codex when Claude weekly use is high, waits when neither can run', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 보강\nSTATUS: DONE');
    t += 60_000;
    pick = { account: 'c', weeklyPct: 91, ok: true }; openAi = true;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'no-engine' });
    openAi = false;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched', engine: 'codex' });
    expect(spawned[0]!.argv[1]).toBe('exec');
  });

  it('honours the daily cap', async () => {
    const { loop } = mk();
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 1, dailyCapMax: 1 }));
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 보강\nSTATUS: DONE');
    await job('b', '## 다음 단계\n- 문서 보강\nSTATUS: DONE');
    t += 60_000;
    await loop.tick();
    await finish('STATUS: DONE');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'daily-cap' });
    expect((await loop.status()).today).toBe(1);
  });

  it('F3: the worktree for a main-checkout draft is made only when the launch really starts, never at the daily cap', async () => {
    const made: string[] = [];
    const worktree = async (title: string) => { made.push(title); const d = path.join(home, `ai-msg-loop-${made.length}`); await fs.mkdir(d, { recursive: true }); await fs.writeFile(path.join(d, '.git'), `gitdir: ${home}/ai-msg/.git/worktrees/x${made.length}\n`); return d; };
    const loop = createLoop({ root, home, now: () => t, jobs: mkJobs(), approvals: createApprovals({ root, now: () => new Date(t) }), pick: async () => pick, openAiLimited: async () => openAi, worktree });
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 1, dailyCapMax: 1 }));
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 보강\nSTATUS: DONE', '# a\n작업 폴더: `~/ai-msg`\n');
    await job('b', '## 다음 단계\n- 문서 보강\nSTATUS: DONE', '# b\n작업 폴더: `~/ai-msg`\n');
    t += 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    expect(made).toHaveLength(1);
    await finish('STATUS: DONE');
    for (let i = 0; i < 3; i++) expect((await loop.tick()).at(-1)).toMatchObject({ act: 'daily-cap' });
    expect(made).toHaveLength(1); // the three capped ticks made no folder
  });

  it('the daily cap grows when the accounts have room, and the overview shows the day\'s number', async () => {
    const { loop } = mk();
    await fs.mkdir(path.join(root, 'loop'), { recursive: true });
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ enabled: true, enabledAt: new Date(NOW).toISOString(), dailyCap: 1, dailyCapMax: 2 }));
    pick = { account: 'c', weeklyPct: 75, ok: true, freeWeeklyPct: 30 };
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 보강\nSTATUS: DONE');
    await job('b', '## 다음 단계\n- 문서 보강\nSTATUS: DONE');
    t += 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    await finish('## 다음 단계\n- 로그 정리\nSTATUS: DONE');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    await finish('## 다음 단계\n- 화면 정리\nSTATUS: DONE');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'daily-cap', why: '오늘 2/2회' });
    const st = await loop.status();
    expect(st).toMatchObject({ today: 2, dailyCap: 2, readOnly: { today: 0, cap: 12 } });
  });

  it('KILL stops the running loop job and every later tick', async () => {
    const { loop, jobs } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    await job('a', '## 다음 단계\n- 테스트 보강\nSTATUS: DONE');
    t += 60_000;
    await loop.tick();
    const out = await loop.kill(await jobs.list());
    expect(out.stopped).toHaveLength(1);
    expect([...procs.values()].every((p) => !p.alive)).toBe(true);
    await job('b', '## 다음 단계\n- 문서 보강\nSTATUS: DONE');
    t += 60_000;
    expect((await loop.tick()).map((d) => d.act)).toEqual(['killed']);
    expect(spawned).toHaveLength(1);
    expect((await loop.status()).killed).toBe(true);
  });
});

describe('loop helpers', () => {
  it('parses claude-pick --verbose', () => {
    const err = 'claude-pick: 후보 a: 주간 10% · 리셋 50h\nclaude-pick: 후보 b: 주간 45% · 리셋 108h\n';
    expect(parsePick('b\n', err, 0)).toEqual({ account: 'b', weeklyPct: 45, ok: true, freeWeeklyPct: 10 });
    // c is retired (MSG_CLAUDE_RETIRED, default c): never a pick, and its room is not the day's room
    expect(parsePick('c\n', err, 0)).toMatchObject({ account: null, ok: false });
    expect(parsePick('b\n', err, 3)).toMatchObject({ ok: false });
    expect(parsePick('', '', 4)).toEqual({ account: null, weeklyPct: null, ok: false, freeWeeklyPct: null });
    // the protected (last-resort) account's room is not the day's room
    const live = 'claude-pick: 후보 a: 주간 40% · 리셋 14h · 점수 4.33 · 보호(최후)\nclaude-pick: 후보 b: 주간 59% · 리셋 120h\nclaude-pick: 후보 c: 주간 75% · 리셋 72h\n';
    expect(parsePick('b\n', live, 0)).toMatchObject({ weeklyPct: 59, freeWeeklyPct: 59 });
    expect(parsePick('b\n', live.replace('주간 59%', '주간 90%'), 0)).toMatchObject({ weeklyPct: 90, freeWeeklyPct: 90 });
  });
  it('the day\'s cap grows with the accounts\' room: 24 with room, 18 halfway, 12 tight or unknown', () => {
    const p = (free: number | null, weeklyPct: number | null = 80): Pick => ({ account: 'c', weeklyPct, ok: true, freeWeeklyPct: free });
    expect(execCap(p(30), 12, 24)).toBe(24);
    expect(execCap(p(59), 12, 24)).toBe(18);
    expect(execCap(p(85), 12, 24)).toBe(12);
    expect(execCap(p(null, null), 12, 24)).toBe(12);
    expect(execCap(null, 12, 24)).toBe(12);
    expect(execCap(p(10), 5, 5)).toBe(5);
    expect(parseConfig({ dailyCap: 12 })).toMatchObject({ dailyCap: 12, dailyCapMax: 30 });
    expect(parseConfig({ dailyCap: 20, dailyCapMax: 8 })).toMatchObject({ dailyCap: 20, dailyCapMax: 20 });
  });
  it('clamps the config and counts days in KST', () => {
    expect(parseConfig({ enabled: 'yes', dailyCap: 999, chainCap: 0 })).toMatchObject({ enabled: false, dailyCap: 18, chainCap: 3 });
    expect(kstDay(Date.parse('2026-11-08T15:30:00Z'))).toBe('2026-11-09');
  });
});

/* ───────── routes ───────── */

describe('/api/hub/ctl next + loop', () => {
  it('drafts, re-checks risk on what is sent, launches or files to 정하실 일; the switch and KILL', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'loop-http-'));
    const root = path.join(home, '.msg');
    await fs.mkdir(path.join(home, 'ai-msg-wt'), { recursive: true });
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), '# A\n작업 폴더: `~/ai-msg-wt`\n');
    await fs.writeFile(path.join(d, 'REPORT.md'), '## 다음 단계\n- 테스트 보강\nSTATUS: DONE\n');
    let spawned = 0;
    const procs = new Map<number, ProcInfo>();
    const approvals = createApprovals({ root });
    const jobs = createJobs({ home, pickClaude: async () => 'b', proc: async (p) => procs.get(p) ?? null, spawnDetached: async (argv, o) => { spawned++; const pid = 9000 + spawned; procs.set(pid, { pid, alive: true, startTime: 's', cwd: o.cwd, cmdline: argv.join('\0'), cgroup: '' }); return pid; } });
    const loop = createLoop({ root, home, jobs, approvals, pick: async () => ({ account: 'b', weeklyPct: 10, ok: true }), openAiLimited: async () => false });
    const { createControls, csrfFor } = await import('./http');
    const { HUB_MODE_IDS } = await import('../../../shared/hub-types');
    const { createBotTasks } = await import('./jobs');
    const http = await import('node:http');
    const c = createControls({ root, home, token: 'f'.repeat(64), modes: HUB_MODE_IDS, seats: () => [], approvals, jobs, tasks: createBotTasks({ root }), loop });
    const server = http.createServer((req, res) => { void c.handle(req, res, new URL(req.url!, 'http://x')); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/hub/ctl/`;
    const post = (p: string, body: unknown) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-msg-csrf': csrfFor('f'.repeat(64)), 'x-msg-confirm': 'yes' }, body: JSON.stringify(body) });
    try {
      const draft = await (await fetch(`${base}runs/${encodeURIComponent('jobs:a')}/next`)).json() as { brief: string; cwd: string; risks: string[]; title: string };
      expect(draft).toMatchObject({ cwd: '~/ai-msg-wt', risks: [] });
      expect(draft.brief).toContain('테스트 보강');

      // edited to ask for a deploy → never started, filed instead
      const risky = await post('next', { of: 'jobs:a', engine: 'claude', title: draft.title, brief: `${draft.brief}\n- 끝나면 배포`, cwd: draft.cwd });
      expect(risky.status).toBe(202);
      expect(((await risky.json()) as { risks: string[] }).risks).toEqual(['deploy']);
      expect(spawned).toBe(0);
      expect((await approvals.list()).pending).toHaveLength(1);

      // no confirm header → refused
      expect((await fetch(base + 'next', { method: 'POST', headers: { 'content-type': 'application/json', 'x-msg-csrf': csrfFor('f'.repeat(64)) }, body: '{}' })).status).toBe(428);

      const ok = await post('next', { of: 'jobs:a', engine: 'claude', title: draft.title, brief: draft.brief, cwd: draft.cwd });
      expect(ok.status).toBe(201);
      expect(spawned).toBe(1);
      const meta = JSON.parse(await fs.readFile(path.join(home, (((await ok.json()) as { jobDir: string }).jobDir).slice(2), 'msg-job.json'), 'utf8')) as { nextOf: string };
      expect(meta.nextOf).toBe('jobs:a');

      const st0 = await (await fetch(base + 'state')).json() as { loop: { enabled: boolean } };
      expect(st0.loop.enabled).toBe(false);
      expect(((await (await post('loop', { enabled: true })).json()) as { status: { enabled: boolean } }).status.enabled).toBe(true);
      expect((await post('loop', { enabled: 'yes' })).status).toBe(400);
      expect((await post('loop/kill', {})).status).toBe(200);
      expect(((await (await fetch(base + 'loop')).json()) as { killed: boolean }).killed).toBe(true);
    } finally { server.close(); }
  });
});
