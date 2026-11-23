import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from './approvals';
import { constraintsOf, forbiddenAsk, forbiddenReason, hasSecret } from './guard';
import { briefOnly, createJobs, JobError, type ProcInfo } from './jobs';
import { createLoop, isAiMsg, type Pick } from './loop';
import { autopilotRepairs, cardRepairs, stallRepairs } from './loop-live';
import { createLearn, parseTests } from './loop-learn';
import { draftNext, ownerRisks, risksOf } from './next';
import { createRsiLog, summaryMarkdown, withSummary } from './rsi-log';
import { changedLines, citedApprovals, createVerify, decide, floorOf, graderSeats, isSmall, orgRow, otherAccount, BARE_HEX, parseGrade, secretText, shipHold, type VerifyFacts } from './verify';
import type { RunItem } from './jobs';
import { explicitModel, MODEL_TIER } from './engines';

const NOW = Date.parse('2026-11-09T03:00:00Z');

describe('constraints are not asks (the 403 on a next draft)', () => {
  const brief = '# 작업\n금지: 라이브 트레이딩, 키 출력, ledger 수정, rm 삭제, ARMED/FSD, nexus-engine 리로드, push.\n현재 실거래 대상 없음(조회만) — 그래도 라이브 트레이딩 동작은 계속 금지.\n## 할 일\n- 루프 고치기';
  it('passes a brief that only forbids trading controls; still refuses one that asks for them', () => {
    expect(forbiddenReason(brief)).not.toBeNull(); // the broad guard still sees the words
    expect(forbiddenAsk('작업', brief)).toBeNull();
    expect(forbiddenAsk('nexus-engine 리로드 해줘')).not.toBeNull();
    expect(forbiddenAsk('ARMED 로 켜고 FSD 시작')).not.toBeNull();
    expect(forbiddenAsk('trading 대시보드 문구 다듬기')).toBeNull(); // a topic, not an act
  });
  it('reads a list under a forbidding head as forbidden, item by item', () => {
    expect(forbiddenAsk('- 트레이딩 제어는 하지 않는다: 무장/해제, 라이브 전환, 키, 보호 서비스 재시작, 원장 쓰기 모두 금지.')).toBeNull();
    expect(forbiddenAsk('라이브 전환, 키 교체 모두 금지.')).toBeNull();
    expect(forbiddenAsk('다음: 라이브 전환, 점검')).toBe('go live');
  });

  it('carries the forbidding clauses into the next brief, without making it risky', () => {
    expect(constraintsOf(brief)).toEqual(expect.arrayContaining([expect.stringContaining('금지: 라이브 트레이딩')]));
    const run = { id: 'jobs:a', name: 'a', path: '~/jobs/a', title: 'A', statusKind: 'done' as const, status: 'DONE', reason: null, cwd: '~/ai-msg-wt' };
    const d = draftNext({ run, report: '## 다음 단계\n- 테스트 추가\n', brief });
    expect(d.brief).toContain('## 제약 (이전 브리프에서 그대로)');
    expect(d.brief).toContain('ARMED/FSD');
    expect(d.risks).toEqual([]);
    expect(forbiddenAsk(d.title, d.brief)).toBeNull();
  });
  it('merge and restart of ai-msg are the ship step, not the owner\'s; push and keys stay the owner\'s', () => {
    const rs = risksOf('- main 에 머지하고 재시작\n- 원격에 git push');
    expect(ownerRisks(rs, true)).toEqual(['push']);
    expect(ownerRisks(rs, false)).toEqual(rs);
    expect(isAiMsg('~/ai-msg')).toBe(true);
    expect(isAiMsg('~/ai-msg-rsi')).toBe(true);
    expect(isAiMsg('/home/max/ai-msg-loop-x')).toBe(true);
    expect(isAiMsg('~/cblab')).toBe(false);
    expect(isAiMsg(null)).toBe(false);
  });
});

describe('verify helpers', () => {
  const facts = (o: Partial<VerifyFacts> = {}): VerifyFacts => ({ status: 'done', statusLine: 'DONE', tests: { passed: 10, failed: 0, total: 10, passRate: 1 }, commits: ['abc x'], diffStat: null, diff: null, shots: [], secret: false, ...o });
  const run = { id: 'jobs:a', name: 'a', path: '~/jobs/a', account: 'c' };
  it('caps by the facts whatever the model says', () => {
    expect(floorOf(facts({ secret: true }))!.cap).toBe(0);
    expect(floorOf(facts({ statusLine: null }))!.cap).toBe(30);
    expect(floorOf(facts({ tests: { passed: 9, failed: 1, total: 10, passRate: 0.9 } }))!.cap).toBe(60);
    expect(floorOf(facts())).toBeNull();
    // 화면 자가검증: a stored failing result caps the score; a pass or no file does not
    const screen = (pass: boolean) => ({ pass, round: 2, exhausted: false, failed: pass ? [] : ['390: 옆으로 110px 넘쳐서 가로 스크롤이 생겨요'], shots: 2 });
    expect(floorOf(facts({ screen: screen(false) }))).toMatchObject({ cap: 60, why: '화면 자가검증 실패(2번째 실행)' });
    expect(floorOf(facts({ screen: screen(true) }))).toBeNull();
    expect(floorOf(facts({ screen: null }))).toBeNull();
    const v = decide({ run, facts: facts({ tests: { passed: 9, failed: 1, total: 10, passRate: 0.9 } }), graded: { score: 95, issues: [], fixes: [], rules: [], next: [] }, grader: 'sonnet@a', attempt: 0, now: 'x' });
    expect(v).toMatchObject({ score: 60, pass: false, floor: '테스트 1건 실패' });
    expect(v.fixes[0]).toContain('테스트 1건 실패');
  });
  it('does not floor a report full of tx hashes; still floors a real key shape', () => {
    const hash = `0x${'1f'.repeat(32)}`;
    expect(hash.replace(BARE_HEX, '')).toBe('');
    expect(`sk-ant-${'a'.repeat(30)}`.replace(BARE_HEX, '')).not.toBe('');
  });
  it('does not floor a report that quotes secret-named code; still floors a real assignment', () => {
    expect(hasSecret(secretText('SECRET = re.compile(r"(sk-ant-[A-Za-z0-9_-]{16,})")'))).toBe(false);
    expect(hasSecret(secretText('token: process.env.DECK_TOKEN, password=${PW}, api_key=<your-key>'))).toBe(false);
    expect(hasSecret(secretText('password=hunter2hunter2'))).toBe(true);
  });

  it('a fix run\'s next job is not titled as a fix', () => {
    const d = draftNext({ run: { id: 'jobs:x', name: 'x', path: '~/jobs/x', title: '수정 1/2 — 다음 작업 — 자동 수리', statusKind: 'done', status: 'DONE', reason: null, cwd: null }, report: '## 다음 단계\n- 더\nSTATUS: DONE', brief: null });
    expect(d.title).toBe('다음 작업 — 자동 수리');
  });

  it('counts "47/47 통과" as test numbers', () => {
    expect(parseTests('vitest 47/47 통과, 빌드 OK')).toMatchObject({ passed: 47, failed: 0 });
    expect(parseTests('643/650 passed')).toMatchObject({ passed: 643, failed: 7 });
  });

  it('reads the grader JSON out of chatter; without an answer the rules decide', () => {
    expect(parseGrade('네.\n{"score": 82.4, "issues": ["샷 없음"], "rules": ["UI 바꾸면 1440 샷", "b", "c"], "next": ["x"]}\n끝')).toMatchObject({ score: 82, issues: ['샷 없음'], rules: ['UI 바꾸면 1440 샷', 'b'], next: ['x'] });
    expect(parseGrade('점수 80')).toBeNull();
    expect(decide({ run, facts: facts(), graded: null, grader: 'x', attempt: 0, now: 'x' })).toMatchObject({ score: 70, pass: true, grader: 'rules' });
    expect(decide({ run, facts: facts({ tests: null, commits: [] }), graded: null, grader: 'x', attempt: 0, now: 'x' })).toMatchObject({ score: 40, pass: false });
  });
  it('grades on another seat, and writes the org row the overview counts', () => {
    expect(otherAccount('c')).toBe('a');
    expect(otherAccount('a')).toBe('b');
    expect(otherAccount(null)).toBe('b');
    // the grading tries the next seat, and skips one whose window is spent
    expect(graderSeats('a', '')).toEqual(['b', 'c']);
    expect(graderSeats('a', 'b')).toEqual(['c']);
    expect(graderSeats('c', 'a,b')).toEqual(['a', 'b']);
    expect(graderSeats(null, 'b')).toEqual(['a', 'c']);
    const v = decide({ run, facts: facts(), graded: { score: 50, issues: ['증거 부족'], fixes: [], rules: ['규칙'], next: [] }, grader: 'sonnet@a', attempt: 1, now: '2026-11-09T15:30:00.000Z' });
    expect(orgRow(v)).toMatchObject({ ts: '2026-11-10T00:30:00+09:00', job: 'a', verdict: 'fail', score: 50, lessons: ['규칙', '증거 부족'], next: 'rework', by: 'msg-loop' });
  });
  it('shows the grader the 승인함 entry and the job-folder artifacts a REPORT names (the dex-sell-watch stall)', async () => {
    // the stalled chain: a real pending id (UTC in its name, during the run in KST) read as "unverifiable, dated before the run",
    // and checks.md/graph.md/progress.md read as "only named, not shown" — the grader had no way to see either
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'vfacts-'));
    const dir = path.join(home, '.msg', 'loop');
    const job = path.join(home, 'jobs', 'j');
    await fs.mkdir(path.join(home, '.msg', 'approvals', 'pending'), { recursive: true });
    await fs.mkdir(job, { recursive: true });
    const id = '20261109T171451Z-dex-sell-watch-py-331';
    await fs.writeFile(path.join(home, '.msg', 'approvals', 'pending', `${id}.json`), JSON.stringify({ id, title: 'dex_sell_watch.py 331행 언팩 버그 수정', createdAt: '2026-11-09T17:14:51.154Z' }));
    await fs.writeFile(path.join(job, 'BRIEF.md'), '# b');
    await fs.writeFile(path.join(job, 'REPORT.md'), `# r\n승인 대기: ${id}\n없는 것: 20261101T000000Z-gone\n산출물: checks.md, graph.md\nSTATUS: DONE`);
    await fs.writeFile(path.join(job, 'checks.md'), `| node | requirement | verdict | evidence |\n|---|---|---|---|\n| status | ActiveState | PASS | tx 0x${'cd'.repeat(32)} |`);
    await fs.writeFile(path.join(job, 'progress.md'), 'not named in the report');
    expect(citedApprovals(`승인 대기: ${id}.\n${id}`)).toEqual([id]);
    const prompts: string[] = [];
    const verify = createVerify({ home, dir, orgGrades: null, now: () => NOW, git: async () => null, judges: () => [{ by: 'x@a', run: async (p) => { prompts.push(p); return '{"score":80}'; } }] });
    await verify.grade({ id: 'jobs:j', name: 'j', path: '~/jobs/j', account: 'c', statusKind: 'done', startedAt: '2026-11-09T17:14:38.519Z', cwd: null } as never);
    const p = prompts[0]!;
    expect(p).toContain('이 실행 시작: 2026-11-10 02:14 KST');
    expect(p).toContain(`${id} — 승인함 대기 중 · 올린 시각 2026-11-10 02:14 KST (이 실행 중) · dex_sell_watch.py 331행 언팩 버그 수정`);
    expect(p).toContain('20261101T000000Z-gone — 승인함에 없음');
    expect(p).toMatch(/잡 폴더 파일: \nBRIEF\.md 3B \d\d-\d\d \d\d:\d\d KST/);
    expect(p).toContain('\nprogress.md 23B ');
    expect(p).toContain('### checks.md\n| node | requirement | verdict | evidence |');
    expect(p).toContain('tx «64자hex»');
    expect(p).not.toContain('cdcdcdcd');
    expect(p).not.toContain('### progress.md');
  });
  it('holds a failed or a not-yet-graded loop run from shipping, never a run the loop does not grade', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hold-'));
    const ended = new Date(NOW).toISOString();
    expect(await shipHold({ dir, run: { id: 'jobs:x', loop: null, endedAt: ended }, now: NOW })).toBeNull();
    expect(await shipHold({ dir, run: { id: 'jobs:x', loop: { root: 'r', depth: 1, from: 'f' }, endedAt: ended }, now: NOW + 60_000 })).toBe('검증 대기 중');
    expect(await shipHold({ dir, run: { id: 'jobs:x', loop: { root: 'r', depth: 1, from: 'f' }, endedAt: ended }, now: NOW + 3600_000 })).toBeNull();
    await fs.writeFile(path.join(dir, 'verdicts.jsonl'), JSON.stringify({ run: 'jobs:x', pass: false, score: 40, grader: 'sonnet@a' }) + '\n');
    expect(await shipHold({ dir, run: { id: 'jobs:x', loop: null, endedAt: ended }, now: NOW })).toContain('40점');
  });
});

describe('rsi-log', () => {
  it('puts the day summary under the title and replaces it in place', () => {
    const s = { day: '2026-11-09', graded: 2, passed: 1, sentBack: 1, launched: 2, stopped: 0, toOwner: 0, lessons: ['샷을 찍는다'], rules: ['no-shot'], started: ['~/jobs/x'] };
    const md = withSummary('# 일지\n\n## 사이클\n- a\n', summaryMarkdown(s));
    expect(md.indexOf('## 하루 요약')).toBeLessThan(md.indexOf('## 사이클'));
    const again = withSummary(md, summaryMarkdown({ ...s, graded: 3 }));
    expect(again.match(/## 하루 요약/g)).toHaveLength(1);
    expect(again).toContain('3건 채점');
    expect(again).toContain('- a');
  });
  it('writes the wiki line and the activity line, redacted', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'rsi-'));
    const log = createRsiLog({ home, root: path.join(home, '.msg'), secrets: ['sk-SECRETVALUE123'] });
    await log.line({ ts: '2026-11-09T15:30:00Z', step: '검증', run: 'jobs:a', jobDir: '~/jobs/a', text: 'sonnet 82점 sk-SECRETVALUE123', status: 'info' });
    const md = await fs.readFile(path.join(home, 'wiki', 'log', 'rsi', '2026-11-10.md'), 'utf8');
    expect(md).toContain('00:30 **검증** `jobs:a`');
    expect(md).not.toContain('SECRETVALUE');
    const act = JSON.parse(await fs.readFile(path.join(home, '.msg', 'activity', 'msg-loop.jsonl'), 'utf8'));
    expect(act).toMatchObject({ bot: 'msg-loop', title: '재귀 개선 · 검증', job_dir: '~/jobs/a' });
  });
});

/* ───────── one full cycle: execute → verify → (send back → fix) → learn → next ───────── */

describe('the closed loop', () => {
  let home: string, root: string, t: number;
  let procs: Map<number, ProcInfo>;
  let spawned: { argv: string[]; cwd: string }[];
  let nextPid: number;
  let answers: string[];
  let prompts: string[];
  let scans: number;
  let spawnFail: boolean;
  let repairs: Record<string, string[]>;
  let repairCalls: [string, string[]][];
  let lessonCtx: { title: string; text?: string }[];
  let pend: Set<string>;
  let pendFail = false;
  let hidden: Set<string>;
  const pick: Pick = { account: 'c', weeklyPct: 40, ok: true };

  const mk = () => {
    const approvals = createApprovals({ root, now: () => new Date(t) });
    const dir = path.join(root, 'loop');
    const learn = createLearn({ dir, home, now: () => t, approvals, reverts: async () => [], report: (r) => fs.readFile(path.join(home, r.path.slice(2), 'REPORT.md'), 'utf8').catch(() => null) });
    const jobs = createJobs({
      home, now: () => t, selfPid: 10, parentPid: 9, pickClaude: async () => 'c', lessons: (ctx) => { if (ctx) lessonCtx.push(ctx); return ctx ? learn.lessonBrief(ctx) : learn.lessonLines(); },
      spawnDetached: async (argv, o) => { if (spawnFail) throw new Error('spawn 실패'); const pid = nextPid++; spawned.push({ argv, cwd: o.cwd }); procs.set(pid, { pid, alive: true, startTime: 's', cwd: o.cwd, cmdline: argv.join('\0'), cgroup: '' }); await fs.writeFile(o.logFile, 'started\n'); return pid; },
      proc: async (pid) => procs.get(pid) ?? null,
      kill: (pid) => { const p = procs.get(pid); if (p) p.alive = false; },
    });
    const verify = createVerify({
      home, dir, orgGrades: path.join(home, 'msg-org', 'memory', 'grades.jsonl'), now: () => t, git: async () => null,
      judges: (worker) => [{ by: `sonnet@${otherAccount(worker)}`, run: async (p) => { prompts.push(p); return answers.shift() ?? 'no'; } }],
    });
    const log = createRsiLog({ home, root });
    const loop = createLoop({
      root, home, now: () => t, jobs: { ...jobs, list: async () => (await jobs.list()).filter((r) => !hidden.has(r.id)), brief: async (id: string) => briefOnly((await jobs.read(id, 'brief')).text ?? '') || null }, approvals, learn, verify, log, pick: async () => pick, openAiLimited: async () => false,
      boss: { scan: async () => { scans++; return {}; } },
      repairs: async (r, ids) => { repairCalls.push([r, ids ?? []]); return repairs[r] ?? []; }, pendingApprovals: async () => { if (pendFail) throw new Error('approvals down'); return pend; },
      report: (r) => fs.readFile(path.join(home, r.path.slice(2), 'REPORT.md'), 'utf8').catch(() => null),
    });
    return { loop, jobs, verify, learn };
  };
  const touch = async (d: string) => { for (const n of await fs.readdir(d)) await fs.utimes(path.join(d, n), t / 1000, t / 1000); };
  const finish = async (report: string) => {
    const names = (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-'));
    const d = path.join(home, 'jobs', names.sort().at(-1)!);
    await fs.writeFile(path.join(d, 'REPORT.md'), report);
    await touch(d);
    for (const p of procs.values()) p.alive = false;
    t += 60_000;
    return d;
  };

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'rsi-loop-'));
    root = path.join(home, '.msg');
    await fs.mkdir(path.join(home, 'ai-msg-wt'), { recursive: true });
    await fs.writeFile(path.join(home, 'ai-msg-wt', '.git'), `gitdir: ${home}/ai-msg/.git/worktrees/ai-msg-wt\n`);
    await fs.mkdir(path.join(home, 'ai-msg', '.git'), { recursive: true });
    t = NOW; procs = new Map(); spawned = []; nextPid = 5000; answers = []; prompts = []; scans = 0; spawnFail = false; repairs = {}; repairCalls = []; lessonCtx = []; pend = new Set(); hidden = new Set();
  });

  it('grades on another seat, sends a weak run back with the fixes, then continues the passed fix with its lessons', async () => {
    const { loop, verify } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), '# a\n작업 폴더: `~/ai-msg-wt`\n금지: 라이브 트레이딩, push.\n');
    await fs.writeFile(path.join(d, 'REPORT.md'), `## 요약\n고침 tx 0x${'ab'.repeat(32)}\n## 다음 단계\n- 테스트 보강\nSTATUS: DONE`);
    await fs.mkdir(path.join(d, 'evidence'));
    await fs.mkdir(path.join(d, 'shots'));
    await fs.writeFile(path.join(d, 'evidence/original.txt'), 'Tests 12 passed\n');
    await fs.writeFile(path.join(d, 'shots/original.png'), 'original screenshot bytes');
    await touch(d);
    t += 60_000;
    // 1) graded 45 → sent back once, in the same worktree, with the grader's fixes in the brief
    answers.push('{"score":45,"issues":["테스트 숫자 없음"],"fixes":["npm test 결과를 REPORT 에 적는다"],"rules":["REPORT 에 테스트 숫자를 적는다"],"next":[]}');
    let ds = await loop.tick();
    expect(ds.map((x) => x.act)).toEqual(['graded', 'sent-back']);
    expect(ds[0]).toMatchObject({ score: 45, learned: 2 });
    expect(scans).toBe(1);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.cwd).toBe(path.join(home, 'ai-msg-wt'));
    const fixDir = path.join(home, 'jobs', (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-')).sort().at(-1)!);
    expect(await fs.readFile(path.join(fixDir, 'evidence/original.txt'), 'utf8')).toBe('Tests 12 passed\n');
    expect(await fs.readFile(path.join(fixDir, 'shots/original.png'), 'utf8')).toBe('original screenshot bytes');
    const fixBriefTxt = await fs.readFile(path.join(fixDir, 'BRIEF.md'), 'utf8');
    expect(fixBriefTxt).toContain('검증에서 돌려보냄 (1/2)');
    expect(fixBriefTxt).toContain('npm test 결과를 REPORT 에 적는다');
    expect(fixBriefTxt).toContain('채점 지적: REPORT 에 테스트 숫자를 적는다');
    expect(prompts[0]).toContain('## 보고서');
    expect(prompts[0]).toContain('고침 tx «64자hex»');
    expect(prompts[0]).not.toContain('abababab');
    // 2) the fix ends with numbers → graded 85 → its REPORT's next step launches, carrying the lesson and the constraint
    await finish('## 요약\n고침. Tests 12 passed\n## 다음 단계\n- 문서 보강\nSTATUS: DONE');
    answers.push('{"score":85,"issues":[],"fixes":[],"rules":[],"next":["x"]}');
    ds = await loop.tick();
    expect(ds.map((x) => x.act)).toEqual(['graded', 'launched']);
    expect(spawned).toHaveLength(2);
    const nextDir = path.join(home, 'jobs', (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-')).sort().at(-1)!);
    const nextBrief = await fs.readFile(path.join(nextDir, 'BRIEF.md'), 'utf8');
    expect(nextBrief).toContain('채점 지적: REPORT 에 테스트 숫자를 적는다');
    expect(nextBrief).toContain('## 제약 (이전 브리프에서 그대로)');
    // real numbers: two gradings in the org log, one cycle log with every step
    const org = (await fs.readFile(path.join(home, 'msg-org', 'memory', 'grades.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(org.map((r) => r.verdict)).toEqual(['fail', 'pass']);
    expect(await verify.today()).toMatchObject({ graded: 2, passed: 1, sentBack: 1 });
    const md = await fs.readFile(path.join(home, 'wiki', 'log', 'rsi', '2026-11-09.md'), 'utf8');
    for (const w of ['**검증**', '**돌려보냄**', '**다음 작업 시작**']) expect(md).toContain(w);
    const st = await loop.status();
    expect(st.verify).toMatchObject({ graded: 2 });
  });

  it('model gradings stop at gradeDailyCap a day: the rest wait, the cap is noted once', async () => {
    const { loop, verify } = mk();
    await loop.setEnabled(true);
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ ...JSON.parse(await fs.readFile(path.join(root, 'loop', 'config.json'), 'utf8')), gradeDailyCap: 1 }));
    t += 60_000;
    for (const n of ['a', 'b']) {
      const d = path.join(home, 'jobs', n);
      await fs.mkdir(d, { recursive: true });
      await fs.writeFile(path.join(d, 'BRIEF.md'), `# ${n}\n`);
      await fs.writeFile(path.join(d, 'REPORT.md'), `## 요약\n${n} 조사. Tests 3 passed\nSTATUS: DONE`);
      await touch(d);
      t += 1000;
    }
    t += 60_000;
    answers.push('{"score":85,"issues":[],"fixes":[],"rules":[],"next":[]}', '{"score":85,"issues":[],"fixes":[],"rules":[],"next":[]}');
    const ds = [...(await loop.tick()), ...(await loop.tick())];
    expect(prompts).toHaveLength(1);
    expect(ds.filter((d) => d.act === 'graded').map((d) => d.run)).toEqual(['jobs:a']);
    expect(ds.filter((d) => d.act === 'daily-cap')).toHaveLength(1);
    expect(await verify.today()).toMatchObject({ graded: 1, byModel: 1 });
  });

  it('stops a chain after MAX_FIXES fix runs with the grader\'s reason', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), '# a\n작업 폴더: `~/ai-msg-wt`\n');
    await fs.writeFile(path.join(d, 'REPORT.md'), '## 다음 단계\n- 더\nSTATUS: DONE');
    await touch(d);
    t += 60_000;
    const weak = '{"score":30,"issues":["안 함"],"fixes":["하기"],"rules":[],"next":[]}';
    answers.push(weak);
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'sent-back' });
    await finish('## 다음 단계\n- 더\nSTATUS: DONE');
    answers.push(weak);
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'sent-back' });
    await finish('## 다음 단계\n- 더\nSTATUS: DONE');
    answers.push(weak);
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'stalled' });
    expect(spawned).toHaveLength(2);
    expect((await loop.status()).stalled[0]!.reason).toContain('검증 미달 3회');
  });

  // the dex-sell-watch stall (2026-11-10): 고쳐서 다시 fixed the grader, but nothing ever looked at the stalled run again,
  // so the card stayed and the owner pressed the same button twice
  const stallThenRepair = async (loop: ReturnType<typeof mk>['loop'], brief = '# a\n작업 폴더: `~/ai-msg-wt`\n') => {
    await loop.setEnabled(true);
    t += 60_000;
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), brief);
    await fs.writeFile(path.join(d, 'REPORT.md'), 'STATUS: DONE');
    await touch(d);
    t += 60_000;
    const weak = '{"score":30,"issues":["안 함"],"fixes":["하기"],"rules":[],"next":[]}';
    for (const want of ['sent-back', 'sent-back', 'stalled']) {
      answers.push(weak);
      expect((await loop.tick()).at(-1)).toMatchObject({ act: want });
      if (want !== 'stalled') await finish('STATUS: DONE');
    }
    const stall = (await loop.status()).stalled[0]!;
    expect(stall.root).toBe('jobs:a');
    // no repair yet: the stalled run is not graded again
    const before = prompts.length;
    await loop.tick();
    expect(prompts).toHaveLength(before);
    // the owner's 고쳐서 다시 job ends 완료 with its merge still waiting in 승인함
    const r = path.join(home, 'jobs', 'r1');
    await fs.mkdir(r, { recursive: true });
    await fs.writeFile(path.join(r, 'BRIEF.md'), '# 고쳐서 다시\n');
    await fs.writeFile(path.join(r, 'REPORT.md'), '채점자를 고침.\n승인 대기: 20261110T123634Z-merge-x\nSTATUS: DONE');
    await touch(r);
    t += 60_000;
    repairs = { 'jobs:a': ['jobs:r1'] };
    pend = new Set(['20261110T123634Z-merge-x']);
    answers.push('{"score":84,"issues":[],"fixes":[],"rules":[],"next":[]}');
    const ds = await loop.tick();
    expect(ds.filter((x) => x.act === 'graded').map((x) => x.run)).toEqual(['jobs:r1']);
    expect((await loop.status()).stalled).toHaveLength(1);
    pend = new Set();
    return stall;
  };

  // P1-6 (2026-11-23): after 11-20 no stall was repaired at all — the chain only moved when the owner pressed 고쳐서 다시
  const stallOnly = async (loop: ReturnType<typeof mk>['loop']) => {
    await loop.setEnabled(true);
    t += 60_000;
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), '# a\n작업 폴더: `~/ai-msg-wt`\n');
    await fs.writeFile(path.join(d, 'REPORT.md'), 'STATUS: DONE');
    await touch(d);
    t += 60_000;
    const weak = '{"score":30,"issues":["원인 미기록"],"fixes":["원인을 REPORT 에 적는다"],"rules":[],"next":[]}';
    for (const want of ['sent-back', 'sent-back', 'stalled']) {
      answers.push(weak);
      expect((await loop.tick()).at(-1)).toMatchObject({ act: want });
      if (want !== 'stalled') await finish('STATUS: DONE');
    }
    return (await loop.status()).stalled[0]!;
  };
  const newestBrief = async () => fs.readFile(path.join(home, 'jobs', (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-')).sort().at(-1)!, 'BRIEF.md'), 'utf8');

  it('repairs a 검증 미달 stall nobody repaired after an hour, without a click; its pass opens the stall and the chain goes on', async () => {
    const { loop } = mk();
    const stall = await stallOnly(loop);
    expect(spawned).toHaveLength(2);
    t += 30 * 60_000;
    await loop.tick();
    expect(spawned).toHaveLength(2); // the owner's press goes first
    t += 31 * 60_000;
    const ds = await loop.tick();
    expect(ds.at(-1)).toMatchObject({ act: 'launched', run: stall.run });
    expect(spawned).toHaveLength(3);
    expect(spawned[2]!.cwd).toBe(path.join(home, 'ai-msg-wt'));
    // the repairs of the stalled run were asked by its id too (a 막힘 card is keyed by run)
    expect(repairCalls.some(([r, ids]) => r === stall.root && ids.includes(stall.run))).toBe(true);
    const brief = await newestBrief();
    expect(brief).toMatch(/^# 자동 수리 — a$/m);
    expect(brief).toContain('원인 미기록');
    expect(brief).toContain('원인을 REPORT 에 적는다');
    expect(brief).toContain('## 원래 브리프');
    // its pass opens the stall (no re-grade of the unchanged REPORT) and its own next step launches
    await finish('## 원인\n캐시 만료. Tests 12 passed\n## 다음 단계\n- 문서 보강\nSTATUS: DONE');
    answers.push('{"score":86,"issues":[],"fixes":[],"rules":[],"next":["x"]}');
    const n = prompts.length;
    const ds2 = await loop.tick();
    expect(prompts).toHaveLength(n + 1);
    expect(ds2.map((x) => x.act)).toEqual(['graded', 'unstalled', 'launched']);
    expect(ds2[1]).toMatchObject({ run: stall.run, score: 86 });
    expect(ds2[1]!.why).toContain('자동 수리');
    expect((await loop.status()).stalled).toEqual([]);
  });

  it('gives a stall one 자동 수리 only: a failed start is not retried', async () => {
    const { loop } = mk();
    await stallOnly(loop);
    t += 61 * 60_000;
    spawnFail = true;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'failed' });
    spawnFail = false;
    t += 61 * 60_000;
    await loop.tick();
    expect(spawned).toHaveLength(2);
    expect((await loop.status()).stalled).toHaveLength(1);
  });

  it('leaves a stall alone when a repair already exists (the owner\'s card, msg-autopilot\'s), or after three days', async () => {
    const { loop } = mk();
    await stallOnly(loop);
    repairs = { 'jobs:a': ['jobs:r1'] };
    t += 61 * 60_000;
    await loop.tick();
    expect(spawned).toHaveLength(2);
    repairs = {};
    t += 72 * 3600_000;
    await loop.tick();
    expect(spawned).toHaveLength(2);
  });

  it('does not 자동 수리 while the stalled run waits on an approval, or when approvals cannot be read', async () => {
    const { loop } = mk();
    await stallOnly(loop);
    await fs.writeFile(path.join(home, 'jobs', (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-')).sort().at(-1)!, 'REPORT.md'), '승인 대기: 20261109T0300Z-merge-y\nSTATUS: DONE');
    pend = new Set(['20261109T0300Z-merge-y']);
    t += 61 * 60_000;
    await loop.tick();
    expect(spawned).toHaveLength(2);
    pend = new Set(['other']);
    pendFail = true;
    await loop.tick();
    expect(spawned).toHaveLength(2);
    pendFail = false;
  });

  // Codex critic (2026-11-23): a passing 자동 수리 that waited on its approval was held as 'stalled' and never went on
  it('a 자동 수리 that passed while its merge waited goes on once the approval is decided', async () => {
    const { loop } = mk();
    const stall = await stallOnly(loop);
    t += 61 * 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    await finish('## 원인\n캐시. Tests 12 passed\n승인 대기: 20261109T0500Z-merge-z\n## 다음 단계\n- 문서 보강\nSTATUS: DONE');
    pend = new Set(['20261109T0500Z-merge-z']);
    answers.push('{"score":86,"issues":[],"fixes":[],"rules":[],"next":["x"]}');
    await loop.tick();
    expect((await loop.status()).stalled).toHaveLength(1);
    expect(spawned).toHaveLength(3);
    pend = new Set();
    t += 60_000;
    const ds = await loop.tick();
    expect(ds.find((x) => x.act === 'unstalled')).toMatchObject({ run: stall.run });
    expect(ds.at(-1)).toMatchObject({ act: 'launched' });
    expect(spawned).toHaveLength(4);
  });

  it('a failed 자동 수리 start does not make 다시 채점 look for a repair that never existed', async () => {
    const { loop } = mk();
    const stall = await stallOnly(loop);
    t += 61 * 60_000;
    spawnFail = true;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'failed' });
    spawnFail = false;
    answers.push('{"score":82,"issues":[],"fixes":[],"rules":[],"next":[]}');
    await expect(loop.regrade({ key: `stall:${stall.root}` })).resolves.toBeTruthy();
  });

  it('다시 채점 checks the newest repair: an owner repair after the 자동 수리 still waiting on its merge refuses', async () => {
    const { loop } = mk();
    const stall = await stallOnly(loop);
    t += 61 * 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'launched' });
    await finish('STATUS: DONE');
    t += 60_000;
    const r = path.join(home, 'jobs', 'r1');
    await fs.mkdir(r, { recursive: true });
    await fs.writeFile(path.join(r, 'BRIEF.md'), '# 고쳐서 다시\n');
    await fs.writeFile(path.join(r, 'REPORT.md'), '승인 대기: 20261109T0600Z-merge-w\nSTATUS: DONE');
    await touch(r);
    t += 60_000;
    repairs = { 'jobs:a': ['jobs:r1'] };
    pend = new Set(['20261109T0600Z-merge-w']);
    const err = await loop.regrade({ key: `stall:${stall.root}` }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(JobError);
    expect((err as JobError).status).toBe(409);
    expect((err as JobError).message).toContain('20261109T0600Z-merge-w');
  });

  it('the next step of a backend job is not read as screen work from the rules footer every brief carries (Codex critic)', async () => {
    const { jobs } = mk();
    await fs.mkdir(path.join(home, 'svc'), { recursive: true });
    const res = await jobs.create({ mode: 'msg', engine: 'claude', brief: '# 크론 로그 회전\n로그 회전 스크립트를 고친다.', title: '크론 로그 회전', cwd: '~/svc' });
    const raw = await fs.readFile(path.join(home, res.jobDir.replace(/^~\//, ''), 'BRIEF.md'), 'utf8');
    expect(raw).toMatch(/스크린샷|1440/); // the footer does talk about screens
    await finish('## 다음 단계\n- 회전 주기 문서화\nSTATUS: DONE');
    await jobs.nextDraft(res.run.id);
    const ctx = lessonCtx.at(-1)!;
    expect(ctx.text).toContain('로그 회전 스크립트를 고친다');
    expect(ctx.text).not.toMatch(/스크린샷|1440/);
  });

  it('a fix brief carries a family two runs repeated as 금지; the grader finding it again is counted and named (P1-5)', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    const weak = '{"score":40,"issues":["테스트 evidence 끝줄 불일치"],"fixes":["끝줄을 그대로 붙인다"],"rules":["테스트 줄에 evidence 끝줄을 그대로 적는다"],"next":[]}';
    for (const n of ['a', 'b']) {
      const d = path.join(home, 'jobs', n);
      await fs.mkdir(d, { recursive: true });
      await fs.writeFile(path.join(d, 'BRIEF.md'), `# ${n}\n작업 폴더: \`~/ai-msg-wt\`\n`);
      await fs.writeFile(path.join(d, 'REPORT.md'), 'Tests 3 passed\nSTATUS: DONE');
      await touch(d);
      t += 1000;
    }
    t += 60_000;
    answers.push(weak, weak);
    const ds = [...(await loop.tick()), ...(await loop.tick()), ...(await loop.tick())];
    expect(ds.filter((x) => x.act === 'sent-back')).toHaveLength(2);
    const brief = await newestBrief();
    expect(brief).toContain('## 같은 실수 반복 — 금지 (자동 포함)');
    expect(brief).toContain('- 금지: 테스트 evidence 끝줄 불일치 (2개 작업에서 반복)');
    expect(brief).toContain('마지막 줄 그대로');
    expect(brief.match(/<!-- msg-lessons: [^>]*-->/g)!.at(-1)).toBe('<!-- msg-lessons: test-evidence -->');
    // the warned fix comes back with the same mistake
    await finish('Tests 3 passed\nSTATUS: DONE');
    answers.push(weak);
    const g = (await loop.tick()).find((x) => x.act === 'graded')!;
    expect(g.why).toContain('금지했던 실수 다시 나옴: test-evidence');
    const st = await loop.status();
    expect(st.learn?.repeats).toMatchObject({ warned: { graded: 1, repeated: 1 } });
    expect(st.learn!.repeats!.repeats).toBeGreaterThan(0);
    expect(st.learn!.repeats!.top[0]).toMatchObject({ id: 'test-evidence' });
  });

  it('opens a 검증 미달 stall when the stalled run passes a re-grade after the owner\'s repair landed', async () => {
    const { loop } = mk();
    const stall = await stallThenRepair(loop);
    // a stalled run is usually older than the newest 80 the list holds
    hidden.add(stall.run);
    answers.push('{"score":82,"issues":["전 값 미기록"],"fixes":[],"rules":[],"next":[]}');
    const ds = await loop.tick();
    expect(ds[0]).toMatchObject({ act: 'graded', run: stall.run, score: 82 });
    expect(ds[0]!.why).toContain('수리(jobs:r1) 뒤 다시 채점');
    expect(ds[0]!.why).toContain('멈춤 풀림');
    expect((await loop.status()).stalled).toEqual([]);
    // opened, not restarted: no new job, and the next tick grades nothing more
    expect(spawned).toHaveLength(2);
    const n = prompts.length;
    await loop.tick();
    expect(prompts).toHaveLength(n);
  });

  it('keeps the stall with the new reason when the re-grade misses, and grades once per repair', async () => {
    const { loop } = mk();
    const stall = await stallThenRepair(loop);
    answers.push('{"score":50,"issues":["여전히 원인 미확정"],"fixes":["하기"],"rules":[],"next":[]}');
    const ds = await loop.tick();
    expect(ds[0]).toMatchObject({ act: 'graded', run: stall.run, score: 50 });
    const st = (await loop.status()).stalled;
    expect(st).toHaveLength(1);
    expect(st[0]!.reason).toBe('검증 미달 — 수리 뒤 다시 채점도 50점 — 여전히 원인 미확정');
    expect(st[0]!.regraded).toEqual(['jobs:r1']);
    const n = prompts.length;
    await loop.tick();
    expect(prompts).toHaveLength(n);
    expect(spawned).toHaveLength(2);
  });

  // the dex-sell-watch chain (2026-11-11): two repairs were both re-graded and still missed (52, 60); the stall stayed for good
  const REPAIR_MISS = '{"score":52,"issues":["원인 미확정"],"fixes":["코드를 읽고 원인을 확정"],"rules":[],"next":[]}';
  const secondRepair = async (id: string) => {
    const r = path.join(home, 'jobs', id);
    await fs.mkdir(r, { recursive: true });
    await fs.writeFile(path.join(r, 'BRIEF.md'), '# 고쳐서 다시\n');
    await fs.writeFile(path.join(r, 'REPORT.md'), '조사함.\nSTATUS: DONE');
    await touch(r);
    t += 60_000;
  };

  it('gives a read-only chain one more fix after a repair\'s re-grade still misses, once per chain', async () => {
    const { loop } = mk();
    const stall = await stallThenRepair(loop, '# a\nunit 상태를 읽기만 한다\n');
    answers.push(REPAIR_MISS);
    expect((await loop.tick())[0]).toMatchObject({ act: 'graded', run: stall.run, score: 52 });
    expect(spawned).toHaveLength(2);
    // next tick: the stall opens and the sent-back step (read-only brief) takes the run
    const ds = await loop.tick();
    expect(ds.map((d) => d.act)).toEqual(['graded', 'sent-back']);
    expect(ds[0]!.why).toContain('읽기 전용 수정 1회를 더');
    expect(ds[1]!.why).toContain('(읽기 전용)');
    expect(spawned).toHaveLength(3);
    expect(await fs.readFile(path.join(home, 'jobs', (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-')).sort().at(-1)!, 'BRIEF.md'), 'utf8')).toContain('읽기 전용 수정');
    expect((await loop.status()).stalled).toEqual([]);
    // the extra fix misses too: the chain stops again, and a second repair is re-graded but earns no third fix
    await finish('STATUS: DONE');
    answers.push(REPAIR_MISS);
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'stalled' });
    expect(spawned).toHaveLength(3);
    repairs = { 'jobs:a': ['jobs:r1', 'jobs:r2'] };
    await secondRepair('r2');
    answers.push('{"score":84,"issues":[],"fixes":[],"rules":[],"next":[]}'); // r2's own grade
    answers.push(REPAIR_MISS); // the re-grade
    for (let i = 0; i < 4; i++) await loop.tick();
    expect((await loop.status()).stalled).toHaveLength(1);
    expect((await loop.status()).stalled[0]!.reason).toContain('수리 뒤 다시 채점도 52점');
    expect(spawned).toHaveLength(3);
  });

  it('the extra fix reaches a run outside the listed runs, and stays owed until it really starts', async () => {
    const { loop } = mk();
    const stall = await stallThenRepair(loop, '# a\nunit 상태를 읽기만 한다\n');
    answers.push(REPAIR_MISS);
    await loop.tick();
    hidden.add(stall.run); // pushed out of the latest list
    const f = path.join(root, 'loop', 'state.json');
    spawnFail = true; // the launch does not happen this tick (a seat or cap wait looks the same to the state)
    const ds = await loop.tick();
    expect(ds.map((d) => d.act)).toEqual(['graded', 'failed']);
    expect(spawned).toHaveLength(2);
    expect(JSON.parse(await fs.readFile(f, 'utf8')).extraFix['jobs:a'].pending).toBe(true);
    // a later tick starts the owed fix although the run is not in the list, once
    spawnFail = false;
    t += 86_400_000;
    expect((await loop.tick()).map((d) => d.act)).toContain('sent-back');
    expect(spawned).toHaveLength(3);
    expect(JSON.parse(await fs.readFile(f, 'utf8')).extraFix['jobs:a'].pending).toBeUndefined();
    await loop.tick();
    expect(spawned).toHaveLength(3);
  });

  it('an unreadable approval list gives no extra fix (fail closed)', async () => {
    const { loop } = mk();
    const stall = await stallThenRepair(loop, '# a\nunit 상태를 읽기만 한다\n');
    pendFail = true;
    answers.push(REPAIR_MISS);
    await loop.tick();
    for (let i = 0; i < 3; i++) await loop.tick();
    expect(spawned).toHaveLength(2);
    expect((await loop.status()).stalled).toHaveLength(1);
    expect(stall.run).toBeTruthy();
    pendFail = false;
  });

  // an owed extra fix (run outside the list) that could not start: the state keeps it, a later tick decides again
  const owedExtra = async () => {
    const { loop } = mk();
    const stall = await stallThenRepair(loop, '# a\nunit 상태를 읽기만 한다\n');
    answers.push(REPAIR_MISS);
    await loop.tick();
    hidden.add(stall.run);
    spawnFail = true;
    expect((await loop.tick()).map((d) => d.act)).toEqual(['graded', 'failed']);
    spawnFail = false;
    t += 86_400_000;
    const owed = JSON.parse(await fs.readFile(path.join(root, 'loop', 'state.json'), 'utf8')).extraFix['jobs:a'].run as string;
    return { loop, stall, reportFile: path.join(home, 'jobs', owed.replace(/^jobs:/, ''), 'REPORT.md') };
  };
  const pendingOf = async () => JSON.parse(await fs.readFile(path.join(root, 'loop', 'state.json'), 'utf8')).extraFix['jobs:a'].pending;

  it('an owed extra fix waits while the approval list is unreadable, and starts once after it recovers', async () => {
    const { loop } = await owedExtra();
    const n = spawned.length;
    pendFail = true;
    try { for (let i = 0; i < 2; i++) await loop.tick(); } finally { pendFail = false; }
    expect(spawned).toHaveLength(n);
    expect(await pendingOf()).toBe(true);
    expect((await loop.tick()).map((d) => d.act)).toContain('sent-back');
    expect(spawned).toHaveLength(n + 1);
    await loop.tick();
    expect(spawned).toHaveLength(n + 1);
  });

  it('an owed extra fix waits on a current 승인 대기 in the REPORT even when the run is done', async () => {
    const { loop, reportFile } = await owedExtra();
    const n = spawned.length;
    await fs.writeFile(reportFile, '승인 대기: appr-1\nSTATUS: DONE');
    pend = new Set(['appr-1']);
    for (let i = 0; i < 2; i++) await loop.tick();
    expect(spawned).toHaveLength(n);
    expect(await pendingOf()).toBe(true);
    pend = new Set();
    expect((await loop.tick()).map((d) => d.act)).toContain('sent-back');
    expect(spawned).toHaveLength(n + 1);
  });

  it('an owed extra fix waits while its REPORT is unreadable, and starts once after it is back', async () => {
    const { loop, reportFile } = await owedExtra();
    const n = spawned.length;
    await fs.rename(reportFile, `${reportFile}.off`);
    await loop.tick();
    expect(spawned).toHaveLength(n);
    expect(await pendingOf()).toBe(true);
    await fs.rename(`${reportFile}.off`, reportFile);
    expect((await loop.tick()).map((d) => d.act)).toContain('sent-back');
    expect(spawned).toHaveLength(n + 1);
  });

  it('an owed extra fix waits while the full verdict is absent (no read-only instructions to give), then starts once', async () => {
    const { loop } = await owedExtra();
    const n = spawned.length;
    const vf = path.join(root, 'loop', 'verdicts.jsonl');
    await fs.rename(vf, `${vf}.off`);
    await loop.tick();
    expect(spawned).toHaveLength(n);
    expect(await pendingOf()).toBe(true);
    await fs.rename(`${vf}.off`, vf);
    expect((await loop.tick()).map((d) => d.act)).toContain('sent-back');
    expect(spawned).toHaveLength(n + 1);
    expect(await fs.readFile(path.join(home, 'jobs', (await fs.readdir(path.join(home, 'jobs'))).filter((n2) => n2.startsWith('20261109-')).sort().at(-1)!, 'BRIEF.md'), 'utf8')).toContain('읽기 전용 수정');
  });

  it('an owed extra fix stopped by the read-only cap launches once on the next KST day', async () => {
    const { loop } = await owedExtra();
    const f = path.join(root, 'loop', 'state.json');
    const st = JSON.parse(await fs.readFile(f, 'utf8'));
    t -= 86_400_000; // the cap day is today: fill it with read-only launches
    const at = new Date(t).toISOString();
    for (let i = 0; i < 24; i++) st.launches.push({ at, run: `jobs:x${i}`, job: `~/jobs/x${i}`, engine: 'claude', depth: 0, title: 'x', ro: true });
    await fs.writeFile(f, JSON.stringify(st));
    const n = spawned.length;
    await loop.tick();
    expect(spawned).toHaveLength(n);
    expect(await pendingOf()).toBe(true);
    t += 86_400_000;
    expect((await loop.tick()).map((d) => d.act)).toContain('sent-back');
    expect(spawned).toHaveLength(n + 1);
    await loop.tick();
    expect(spawned).toHaveLength(n + 1);
  });

  it('gives no extra fix to a chain that can write, nor while a repair runs, nor when the fix asks for a push', async () => {
    const w = mk();
    await stallThenRepair(w.loop); // ~/ai-msg-wt: writes
    answers.push(REPAIR_MISS);
    await w.loop.tick();
    for (let i = 0; i < 3; i++) await w.loop.tick();
    expect(spawned).toHaveLength(2);
    expect((await w.loop.status()).stalled).toHaveLength(1);
  });

  it('a read-only chain whose fix asks for a push stays stopped for the owner', async () => {
    const { loop } = mk();
    await stallThenRepair(loop, '# a\nunit 상태를 읽기만 한다\n');
    answers.push('{"score":52,"issues":["x"],"fixes":["git push origin main"],"rules":[],"next":[]}');
    await loop.tick();
    for (let i = 0; i < 3; i++) await loop.tick();
    expect(spawned).toHaveLength(2);
    expect((await loop.status()).stalled).toHaveLength(1);
  });

  // 같은 실패 2회 (BLOCKED) stalls open on a verified repair, too
  const blockedStall = async (loop: ReturnType<typeof mk>['loop']) => {
    await loop.setEnabled(true);
    t += 60_000;
    const f = path.join(root, 'loop', 'state.json');
    const st = JSON.parse(await fs.readFile(f, 'utf8'));
    st.stalled = [{ root: 'jobs:b', run: 'jobs:b2', reason: '서비스 시작 실패', at: new Date(t).toISOString() }];
    st.failures = { 'jobs:b': ['서비스 시작 실패', '서비스 시작 실패'] };
    st.handled = { 'jobs:b2': { at: new Date(t).toISOString(), act: 'stalled' } };
    await fs.writeFile(f, JSON.stringify(st));
    t += 60_000;
  };
  const readState = async () => JSON.parse(await fs.readFile(path.join(root, 'loop', 'state.json'), 'utf8')) as { stalled: { root: string }[]; failures: Record<string, string[]>; repaired?: Record<string, string[]> };

  it('opens a 같은 실패 2회 stall once the repair passed its grade, resets the count, and uses each repair once', async () => {
    const { loop } = mk();
    await blockedStall(loop);
    repairs = { 'jobs:b': ['jobs:r1'] };
    // the repair is still running: nothing opens
    await secondRepair('r1');
    for (const p of procs.values()) p.alive = true;
    pend = new Set();
    answers.push('{"score":84,"issues":[],"fixes":[],"rules":[],"next":[]}');
    const ds = await loop.tick();
    expect((await readState()).stalled).toHaveLength(0);
    expect(ds.some((d) => d.act === 'graded' && /같은 실패 멈춤 풀림/.test(d.why))).toBe(true);
    expect((await readState()).failures['jobs:b']).toBeUndefined();
    expect((await readState()).repaired).toEqual({ 'jobs:b': ['jobs:r1'] });
    // it stalls again later for a new reason: the same repair does not open it a second time
    const f = path.join(root, 'loop', 'state.json');
    const st = await readState();
    await fs.writeFile(f, JSON.stringify({ ...st, stalled: [{ root: 'jobs:b', run: 'jobs:b3', reason: '또 실패', at: new Date(t - 3600_000).toISOString() }] }));
    await loop.tick();
    expect((await readState()).stalled).toHaveLength(1);
  });

  it('does not open a 같은 실패 2회 stall for a repair that is blocked, ungraded, or whose merge waits in 승인함', async () => {
    const { loop } = mk();
    await blockedStall(loop);
    repairs = { 'jobs:b': ['jobs:r1', 'jobs:r2', 'jobs:r3'] };
    const mkRepair = async (id: string, report: string) => {
      const r = path.join(home, 'jobs', id);
      await fs.mkdir(r, { recursive: true });
      await fs.writeFile(path.join(r, 'BRIEF.md'), '# 고쳐서 다시\n');
      await fs.writeFile(path.join(r, 'REPORT.md'), report);
      await touch(r);
      t += 60_000;
    };
    await mkRepair('r1', '못 고침\nSTATUS: BLOCKED: 한도');
    await mkRepair('r2', '고침\n승인 대기: 20261111T000000Z-merge-y\nSTATUS: DONE');
    pend = new Set(['20261111T000000Z-merge-y']);
    answers.push('{"score":84,"issues":[],"fixes":[],"rules":[],"next":[]}');
    await loop.tick();
    expect((await readState()).stalled).toHaveLength(1);
    // the merge is decided: r2 opens it
    pend = new Set();
    await loop.tick();
    expect((await readState()).stalled).toHaveLength(0);
    expect((await readState()).repaired).toEqual({ 'jobs:b': ['jobs:r2'] });
  });

  it('a re-grade waits at the daily grade cap and happens the next day', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    // 3 gradings of the chain + the repair's own = 4 model gradings today
    await fs.writeFile(path.join(root, 'loop', 'config.json'), JSON.stringify({ ...JSON.parse(await fs.readFile(path.join(root, 'loop', 'config.json'), 'utf8')), gradeDailyCap: 4 }));
    const stall = await stallThenRepair(loop);
    const n = prompts.length;
    await loop.tick();
    expect(prompts).toHaveLength(n);
    expect((await loop.status()).stalled[0]).toMatchObject({ run: stall.run });
    expect((await loop.status()).stalled[0]!.regraded).toBeUndefined();
    t += 24 * 3600_000;
    answers.push('{"score":82,"issues":[],"fixes":[],"rules":[],"next":[]}');
    expect((await loop.tick())[0]).toMatchObject({ act: 'graded', run: stall.run, score: 82 });
    expect((await loop.status()).stalled).toEqual([]);
  });

  it('reads the repair runs of a stall card from hub-cards.json', async () => {
    const f = path.join(home, 'hub-cards.json');
    await fs.writeFile(f, JSON.stringify({ acts: [
      { card: 'stall:jobs:a', action: 'repair', runId: 'jobs:r1' }, { card: 'stall:jobs:a', action: 'mute' },
      { card: 'stall:jobs:b', action: 'repair', runId: 'jobs:r2' }, { card: 'stall:jobs:a', action: 'custom', runId: 'jobs:r3' },
      { card: 'stall:jobs:a', action: 'investigate', runId: 'jobs:r4' },
    ] }));
    expect(await cardRepairs(f, 'jobs:a')).toEqual(['jobs:r1', 'jobs:r3']);
    expect(await cardRepairs(path.join(home, 'none.json'), 'jobs:a')).toEqual([]);
  });

  it('cardRepairs: a missing file is [], a file that cannot be read or parsed throws (so the re-grade refuses)', async () => {
    const bad = path.join(home, 'bad-cards.json');
    await fs.writeFile(bad, '{ not json');
    await expect(cardRepairs(bad, 'jobs:a')).rejects.toThrow();
    const odd = path.join(home, 'odd-cards.json');
    await fs.writeFile(odd, JSON.stringify({ acts: 'x' }));
    await expect(cardRepairs(odd, 'jobs:a')).rejects.toThrow();
    await fs.writeFile(odd, JSON.stringify({}));
    expect(await cardRepairs(odd, 'jobs:a')).toEqual([]);
    // a directory where the file should be: EISDIR, not "no file"
    await expect(cardRepairs(home, 'jobs:a')).rejects.toThrow();
  });

  it('cardRepairs: a 막힘 card (blocked:<run>) and a retry with a runId count; investigate does not (P1-6)', async () => {
    const f = path.join(home, 'hub-cards.json');
    await fs.writeFile(f, JSON.stringify({ acts: [
      { card: 'blocked:jobs:x', action: 'retry', runId: 'jobs:r5' }, { card: 'blocked:jobs:x', action: 'investigate', runId: 'jobs:r6' },
      { card: 'blocked:jobs:y', action: 'repair', runId: 'jobs:r7' }, { card: 'stall:jobs:a', action: 'retry', runId: 'jobs:r8' },
      { card: 'blocked:jobs:x', action: 'retry' },
    ] }));
    expect(await cardRepairs(f, 'jobs:a')).toEqual(['jobs:r8']);
    expect(await cardRepairs(f, 'jobs:a', ['jobs:x'])).toEqual(['jobs:r5', 'jobs:r8']);
  });

  it('autopilotRepairs follows a fix of a fix; a missing file is [], a bad one throws', async () => {
    const f = path.join(home, 'ap-state.json');
    await fs.writeFile(f, JSON.stringify({ fixes: {
      'jobs:x': { run: 'jobs:f1', at: '2026-11-09T01:00:00Z' }, 'jobs:f1': { run: 'jobs:f2', at: '2026-11-09T02:00:00Z' },
      'jobs:f2': { run: 'jobs:x', at: '2026-11-09T03:00:00Z' }, 'jobs:z': { run: 'jobs:f9', at: '2026-11-09T01:00:00Z' }, 'branch:b@1': { run: 9 },
    } }));
    expect((await autopilotRepairs(f, ['jobs:x'])).map((r) => r.id)).toEqual(['jobs:f1', 'jobs:f2']);
    expect(await autopilotRepairs(f, [])).toEqual([]);
    expect(await autopilotRepairs(path.join(home, 'none.json'), ['jobs:x'])).toEqual([]);
    const bad = path.join(home, 'ap-bad.json');
    await fs.writeFile(bad, '{');
    await expect(autopilotRepairs(bad, ['jobs:x'])).rejects.toThrow();
  });

  it('stallRepairs merges the owner\'s presses and msg-autopilot\'s fixes, oldest first, once each', async () => {
    const cards = path.join(home, 'hub-cards.json');
    const ap = path.join(home, 'ap-state.json');
    await fs.writeFile(cards, JSON.stringify({ acts: [
      { card: 'stall:jobs:a', action: 'repair', runId: 'jobs:r1', at: '2026-11-09T02:30:00Z' },
      { card: 'blocked:jobs:x', action: 'retry', runId: 'jobs:f1', at: '2026-11-09T01:00:00Z' },
    ] }));
    await fs.writeFile(ap, JSON.stringify({ fixes: { 'jobs:x': { run: 'jobs:f1', at: '2026-11-09T01:00:00Z' }, 'jobs:f1': { run: 'jobs:f2', at: '2026-11-09T03:00:00Z' } } }));
    expect(await stallRepairs({ cards, autopilot: ap }, 'jobs:a', ['jobs:x'])).toEqual(['jobs:f1', 'jobs:r1', 'jobs:f2']);
    expect(await stallRepairs({ cards: path.join(home, 'n1'), autopilot: path.join(home, 'n2') }, 'jobs:a', ['jobs:x'])).toEqual([]);
  });

  it('a restart in the grader\'s words does not stop a fix; a push does; a job outside ai-msg is fixed read-only', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), '# a\n운영 유닛을 고치고 systemctl --user restart foo.service 로 재시작한다.\n');
    await fs.writeFile(path.join(d, 'REPORT.md'), '## 다음 단계\n- 더\nSTATUS: DONE');
    await touch(d);
    t += 60_000;
    answers.push('{"score":40,"issues":["재시작 후 확인 증거 없음"],"fixes":["재시작 결과를 조회해 REPORT 에 적는다"],"rules":[],"next":[]}');
    const ds = await loop.tick();
    expect(ds.at(-1)).toMatchObject({ act: 'sent-back' });
    expect(ds.at(-1)!.why).toContain('읽기 전용');
    const fixDir = path.join(home, 'jobs', (await fs.readdir(path.join(home, 'jobs'))).filter((n) => n.startsWith('20261109-')).sort().at(-1)!);
    expect(await fs.readFile(path.join(fixDir, 'BRIEF.md'), 'utf8')).toContain('**읽기 전용 수정**');
    await finish('## 다음 단계\n- 더\nSTATUS: DONE');
    answers.push('{"score":40,"issues":["안 함"],"fixes":["브랜치를 push 한다"],"rules":[],"next":[]}');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'to-approval' });
    expect(spawned).toHaveLength(1);
    // the owner can still answer it in the hub: the brief's own rules footer does not lock it
    const { pending } = await createApprovals({ root, now: () => new Date(t) }).list();
    expect(pending).toHaveLength(1);
    expect(pending[0]!.locked).toBeFalsy();
    expect(pending[0]!.detail).toContain('브랜치를 push 한다');
  });

  it('tries a failed start once more after 20 minutes, then leaves it', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), '# a\n작업 폴더: `~/ai-msg-wt`\n');
    await fs.writeFile(path.join(d, 'REPORT.md'), '## 다음 단계\n- 문서 보강\nSTATUS: DONE');
    await touch(d);
    t += 60_000;
    spawnFail = true;
    answers.push('{"score":90,"issues":[],"fixes":[],"rules":[],"next":[]}');
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'failed' });
    t += 5 * 60_000;
    expect((await loop.tick()).map((x) => x.act)).not.toContain('failed');
    t += 20 * 60_000;
    expect((await loop.tick()).at(-1)).toMatchObject({ act: 'failed' });
    t += 25 * 60_000;
    expect((await loop.tick()).map((x) => x.act)).not.toContain('failed');
    expect(spawned).toHaveLength(0);
  });

  it('writes the day summary once the day is over', async () => {
    const { loop } = mk();
    await loop.setEnabled(true);
    t += 60_000;
    const d = path.join(home, 'jobs', 'a');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), '# a\n작업 폴더: `~/ai-msg-wt`\n');
    await fs.writeFile(path.join(d, 'REPORT.md'), '## 다음 단계\n- 더\nSTATUS: DONE');
    await touch(d);
    t += 60_000;
    answers.push('{"score":90,"issues":[],"fixes":[],"rules":["UI 를 바꾸면 1440 샷을 찍는다"],"next":[]}');
    await loop.tick();
    t += 86_400_000;
    await loop.tick();
    const md = await fs.readFile(path.join(home, 'wiki', 'log', 'rsi', '2026-11-09.md'), 'utf8');
    expect(md).toContain('## 하루 요약');
    expect(md).toContain('1건 채점 → 통과 1');
    expect(md).toContain('UI 를 바꾸면 1440 샷을 찍는다');
  });
});

describe('fewer gradings: same result, small change, the cap', () => {
  let home: string, calls: number;
  const run = (name: string, o: Partial<RunItem> = {}) => ({ id: `jobs:${name}`, name, path: `~/jobs/${name}`, account: 'a', statusKind: 'done', startedAt: null, cwd: null, ...o }) as unknown as RunItem;
  const job = async (name: string, report: string) => {
    const d = path.join(home, 'jobs', name);
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), '# 같은 일\n');
    await fs.writeFile(path.join(d, 'REPORT.md'), report);
  };
  const mkVerify = (git: (cwd: string, args: string[]) => Promise<string | null> = async () => null) => createVerify({
    home, dir: path.join(home, '.msg', 'loop'), orgGrades: null, now: () => NOW, git,
    judges: () => [{ by: 'opus@b', run: async () => { calls++; return '{"score":80,"issues":[],"fixes":[],"rules":[],"next":[]}'; } }],
  });
  beforeEach(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), 'grade-less-')); calls = 0; });

  it('the same brief + report is graded once; the second run reuses the verdict as cache:<grader>', async () => {
    const v = mkVerify();
    await job('x1', '고침. Tests 4 passed\nSTATUS: DONE');
    await job('x2', '고침. Tests 4 passed\nSTATUS: DONE');
    const a = await v.grade(run('x1'));
    const b = await v.grade(run('x2'));
    expect(calls).toBe(1);
    expect(a).toMatchObject({ grader: 'opus@b', score: 80 });
    expect(b).toMatchObject({ grader: 'cache:opus@b', score: 80, run: 'jobs:x2', job: 'x2' });
    expect(b!.hash).toBe(a!.hash);
    expect(await v.today()).toMatchObject({ graded: 2, byModel: 1 });
  });

  it('the grader is Opus by default; only a brief that names -m fable on its own line is graded on Fable', async () => {
    expect(MODEL_TIER.grade).toBe('opus');
    const asked: (string | undefined)[] = [];
    const v = createVerify({
      home, dir: path.join(home, '.msg', 'loop'), orgGrades: null, now: () => NOW, git: async () => null,
      judges: (_w, model) => { asked.push(model); return [{ by: `${model ?? 'opus'}@b`, run: async () => '{"score":80,"issues":[],"fixes":[],"rules":[],"next":[]}' }]; },
    });
    await job('h1', '고침. Tests 4 passed\nSTATUS: DONE');
    await job('h2', '다른 보고. Tests 5 passed\nSTATUS: DONE');
    await fs.writeFile(path.join(home, 'jobs', 'h2', 'BRIEF.md'), '# 핵심 제품\n-m fable\n');
    const a = await v.grade(run('h1'));
    const b = await v.grade(run('h2'));
    expect(asked).toEqual([undefined, 'fable']);
    expect(a).toMatchObject({ grader: 'opus@b' });
    expect(b).toMatchObject({ grader: 'fable@b' });
  });

  it('noModel (cap reached): a new result is not graded and nothing is written', async () => {
    const v = mkVerify();
    await job('y1', '다른 결과\nSTATUS: DONE');
    expect(await v.grade(run('y1'), 0, { noModel: true })).toBeNull();
    expect(calls).toBe(0);
    expect(await v.verdicts()).toHaveLength(0);
  });

  it('a small committed change is graded by the rules alone', async () => {
    const wt = path.join(home, 'wt');
    await fs.mkdir(wt, { recursive: true });
    const git = async (_cwd: string, args: string[]) => args[0] === 'rev-parse' ? 'true\n' : args[0] === 'log' ? 'abc1234 오타 고침\n' : args[0] === 'diff' && args[1] === '--stat' ? ' a.ts | 4 ++--\n 1 file changed, 2 insertions(+), 2 deletions(-)\n' : args[0] === 'diff' ? '-x\n+y\n' : null;
    const v = mkVerify(git);
    await job('z1', '오타 고침 abc1234. Tests 9 passed\nSTATUS: DONE');
    const out = await v.grade(run('z1', { cwd: '~/wt' }), 0, { noModel: true });
    expect(calls).toBe(0);
    expect(out).toMatchObject({ grader: 'rules:small', pass: true });
    expect(out!.issues.join(' ')).not.toContain('채점 모델 응답 없음');
  });

  it('changedLines / isSmall read diff --stat', () => {
    expect(changedLines(' 2 files changed, 10 insertions(+), 3 deletions(-)')).toBe(13);
    expect(changedLines(' 1 file changed, 1 deletion(-)')).toBe(1);
    expect(changedLines(null)).toBeNull();
    expect(isSmall({ status: 'done', commits: ['a x'], diffStat: ' 1 file changed, 30 insertions(+)' })).toBe(true);
    expect(isSmall({ status: 'done', commits: ['a x'], diffStat: ' 1 file changed, 31 insertions(+)' })).toBe(false);
    expect(isSmall({ status: 'done', commits: [], diffStat: null })).toBe(false);
    expect(isSmall({ status: 'partial', commits: ['a x'], diffStat: ' 1 file changed, 1 insertion(+)' })).toBe(false);
  });

  it('explicitModel: only a model named on a line of its own', () => {
    expect(explicitModel('# 일\n-m fable\n')).toBe('fable');
    expect(explicitModel('- 모델: opus')).toBe('opus');
    expect(explicitModel('--model=sonnet')).toBe('sonnet');
    expect(explicitModel('Fable 은 브리프에 -m fable 명시한 것만')).toBeNull();
    expect(explicitModel('그냥 일')).toBeNull();
  });
});
