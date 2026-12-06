import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { cookieValueFor } from '../../auth';
import { createRequestHandler } from '../../http';
import { SessionIndex } from '../../sessions/SessionIndex';
import { UsageService } from '../../usage/UsageService';
import { rootsOf, testRegistry } from '../../../shared/accounts.testkit';
import { HUB_MODE_IDS } from '../../../shared/hub-types';
import { createApprovals, gitMerged, gitOf, keyOf, parseRequest } from './approvals';
import { engineArgv, engineStates, parseLimitReset, scanOpenAiLimit, suggestEngine } from './engines';
import { approvalLock, forbiddenAsk, forbiddenDir, forbiddenProcess, forbiddenReason, hasSecret, LOCKED_LABEL, redact } from './guard';
import { approvalInput, createControls, csrfFor } from './http';
import { createHumanizer } from './human';
import { countsOf, crosspostArgv, liveCrosspostRunner, resultOf, type CrosspostAction } from './crosspost';
import { CROSSPOST, FACTORY, FACTORY_FAILED, STATUS } from '../__fixtures__/shorts';
import { factoryArgv, factoryResultOf, liveFactoryRunner, type FactoryAction } from './factory';
import { briefOnly, createBotTasks, createJobs, jobEnv, reportStatus, RULES_MARKER, type ProcInfo } from './jobs';

const TOKEN = 'f'.repeat(64);

/* ───────── guard ───────── */

describe('forbidden-action guard', () => {
  it.each([
    'ARMED 켜고 시작', 'disarm the book', 'set FSD on', 'go live tonight', 'switch to live trading', 'Cont live 재개', 'edit live.conf',
    '실거래 전환', '라이브 전환 해줘', 'rotate the api key', 'API 키 교체', 'nexus-engine reload', 'restart cblabx-sr.service',
    'systemctl restart :8830', 'fix port 8792 service', 'append to ledger.jsonl', 'anchors.jsonl rewrite', '원장 정리', 'quant 리포트', 'Trading room 버튼',
  ])('blocks %s', (t) => { expect(forbiddenReason(t)).not.toBeNull(); });

  it.each(['README 오타 고치기', 'Shorts 썸네일 3개 만들기', 'game build 0.4 배포 준비', 'harmless refactor of hub cards', 'port 9320 health check'])('allows %s', (t) => {
    expect(forbiddenReason(t)).toBeNull();
  });

  // owner 2026-11-15: the 개요 buttons may not do these either (the server checks, not only the screen)
  it.each([
    'trading-status 재시작', 'systemctl restart go-live-status.service', 'hermes-gateway 다시 켜기', 'kill hermes-agent',
    '강제 재시작 해줘', 'force restart ai-msg', 'kill -9 4242', '실주문 넣기', 'place an order on bithumb', '주문 넣어줘',
  ])('blocks %s', (t) => { expect(forbiddenReason(t)).not.toBeNull(); expect(forbiddenAsk(t)).not.toBeNull(); });

  it.each(['trading-status 화면 문구 읽기만', 'hermes 알림 문구 정리', '재시작 없이 문서만 고치기', '주문 내역 화면 글자 크기'])('allows %s as an ask', (t) => {
    expect(forbiddenAsk(t)).toBeNull();
  });

  it('locks trading/quant approvals by mode, kind or text', () => {
    expect(approvalLock({ mode: 'trading', title: 'x' })).toBe('mode trading');
    expect(approvalLock({ mode: 'quant', title: 'x' })).toBe('mode quant');
    expect(approvalLock({ mode: 'ops', kind: 'arm', title: 'x' })).not.toBeNull();
    expect(approvalLock({ mode: 'msg', kind: 'deploy', title: 'restart cblabx-lab' })).not.toBeNull();
    expect(approvalLock({ mode: 'msg', kind: 'pr-merge', title: 'Merge feat/hub-controls' })).toBeNull();
  });

  it('F1: "승인 요청" / "오너 승인" in the same sentence does not unlock a trading ask', () => {
    for (const title of ['라이브 전환 승인 요청', 'cblabx-v5 재시작 승인 요청', 'API 키 교체 승인 요청: 업비트', 'go live 승인 요청 (msg-approve)', '오너 승인 받았으니 실거래 전환을 켠다']) {
      expect(approvalLock({ mode: 'msg', title }), title).not.toBeNull();
    }
    expect(approvalLock({ mode: 'msg', title: '실거래 전환 금지 — 오너 승인 전까지' })).toBeNull();
    expect(approvalLock({ mode: 'msg', kind: 'pr-merge', title: 'feat/x 머지 승인 요청' })).toBeNull();
  });

  it('refuses trading dirs, protected folders and anything outside home', () => {
    const h = '/home/u';
    expect(forbiddenDir(h, '/home/u/ai-msg')).toBeNull();
    expect(forbiddenDir(h, '/home/u/arbitrage-nexus/src')).not.toBeNull();
    expect(forbiddenDir(h, '/home/u/cblabx-lab')).not.toBeNull();
    expect(forbiddenDir(h, '/home/u/.ssh')).not.toBeNull();
    expect(forbiddenDir(h, '/etc')).not.toBeNull();
    expect(forbiddenDir(h, '/home/u/../root')).not.toBeNull();
  });

  it('never signals protected units, trading commands or the server itself', () => {
    const base = { selfPid: 100, parentPid: 99, cgroup: '0::/user.slice/app.slice/x.scope', cmdline: 'node\0agent.js' };
    expect(forbiddenProcess({ ...base, pid: 500 })).toBeNull();
    expect(forbiddenProcess({ ...base, pid: 1 })).not.toBeNull();
    expect(forbiddenProcess({ ...base, pid: 100 })).not.toBeNull();
    expect(forbiddenProcess({ ...base, pid: 99 })).not.toBeNull();
    expect(forbiddenProcess({ ...base, pid: 500, cgroup: '0::/user.slice/user@1000.service/app.slice/cblabx-sr.service' })).not.toBeNull();
    expect(forbiddenProcess({ ...base, pid: 500, cmdline: 'python\0nexus_engine/main.py' })).not.toBeNull();
    expect(forbiddenProcess({ ...base, pid: 500, cmdline: 'uvicorn\0app\0--port\x008783' })).not.toBeNull();
  });

  it('detects and masks secrets', () => {
    expect(hasSecret('token=abcdef123456')).toBe(true);
    expect(hasSecret('sk-ant-abcdefghijklmnopqrstuv')).toBe(true);
    expect(hasSecret('plain words only')).toBe(false);
    const out = redact(`a ghp_${'x'.repeat(30)} b ${TOKEN} c api_key: hunter22secret`, [TOKEN]);
    expect(out).not.toContain('ghp_');
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain('hunter22');
  });
});

/* ───────── engines ───────── */

describe('engines', () => {
  it('parses the Codex limit reset as KST', () => {
    const d = parseLimitReset('ERROR: You’ve hit your usage limit. Visit … or try again at Nov 4th, 2026 3:41 PM.');
    expect(d?.toISOString()).toBe('2026-11-04T06:41:00.000Z');
  });

  it('greys out Codex and Hermes together and suggests Claude', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-eng-'));
    await fs.mkdir(path.join(home, 'jobs', 'w'), { recursive: true });
    await fs.writeFile(path.join(home, 'jobs', 'w', 'run.log'), 'x\nERROR: You’ve hit your usage limit. try again at Nov 4th, 2026 3:41 PM.\n');
    const now = Date.parse('2026-11-02T00:00:00Z');
    const limit = await scanOpenAiLimit({ home, now: () => now });
    expect(limit?.toISOString()).toBe('2026-11-04T06:41:00.000Z');
    const st = engineStates(limit, []);
    expect(st.find((e) => e.id === 'codex')).toMatchObject({ available: false, limitedUntil: '2026-11-04T06:41:00.000Z' });
    expect(st.find((e) => e.id === 'hermes')).toMatchObject({ available: false });
    expect(st.find((e) => e.id === 'codex')!.reason).toContain('2026-11-04 15:41 KST');
    expect(suggestEngine(st, 'codex')).toBe('claude');
    // after the reset it is free again
    expect(await scanOpenAiLimit({ home, now: () => Date.parse('2026-11-05T00:00:00Z') })).toBeNull();
  });

  it('builds the agreed command lines', () => {
    expect(engineArgv('/h', 'codex', 'P')).toEqual(['/h/.local/bin/codex', 'exec', '--dangerously-bypass-approvals-and-sandbox', 'P']);
    expect(engineArgv('/h', 'hermes', 'P')).toEqual(['/h/.local/bin/hermes', '-z', 'P']);
    expect(engineArgv('/h', 'claude', 'P')[0]).toBe('/h/.local/bin/claude');
  });
});

/* ───────── approvals ───────── */

describe('approvals queue', () => {
  let root: string;
  const req = (o: Record<string, unknown>) => ({ from: 'bot', mode: 'msg', kind: 'generic', title: 'T', detail: '', links: [], createdAt: '2026-11-02T00:00:00Z', ...o });
  const put = async (o: Record<string, unknown>) => { await fs.mkdir(path.join(root, 'approvals', 'pending'), { recursive: true }); await fs.writeFile(path.join(root, 'approvals', 'pending', `${o.id as string}.json`), JSON.stringify(req(o))); };
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-appr-')); });

  it('rejects files whose id does not match their name, and http-only links', () => {
    expect(parseRequest(req({ id: 'a' }), 'b')).toBeNull();
    expect(parseRequest(req({ id: 'a', links: [{ label: 'x', href: 'javascript:alert(1)' }, { label: 'ok', href: 'https://x.y' }] }), 'a')!.links).toEqual([{ label: 'ok', href: 'https://x.y' }]);
  });

  it('moves a decided request to decided/ and appends one log line', async () => {
    await put({ id: 'r1', kind: 'pr-merge', pr: { url: 'https://github.com/a/b/pull/1', files: 2, additions: 5, deletions: 1 } });
    const ap = createApprovals({ root, now: () => new Date('2026-11-02T01:00:00Z') });
    expect((await ap.list()).pending.map((x) => x.id)).toEqual(['r1']);
    const out = await ap.decide('r1', 'approved', 'ok', 'owner(hub)');
    expect(out.decision).toMatchObject({ status: 'approved', by: 'owner(hub)', note: 'ok', hook: 'none' });
    await expect(fs.access(path.join(root, 'approvals', 'pending', 'r1.json'))).rejects.toThrow();
    const dec = JSON.parse(await fs.readFile(path.join(root, 'approvals', 'decided', 'r1.json'), 'utf8')) as { decision: { status: string }; pr: unknown };
    expect(dec.decision.status).toBe('approved');
    expect(dec.pr).toMatchObject({ files: 2 });
    const log = (await fs.readFile(path.join(root, 'msg-approvals.log'), 'utf8')).trim().split('\n');
    expect(log).toHaveLength(1);
    expect(JSON.parse(log[0]!)).toMatchObject({ id: 'r1', action: 'approved', by: 'owner(hub)' });
    // decided twice → 404 (no longer pending)
    await expect(ap.decide('r1', 'rejected', '', 'owner(hub)')).rejects.toMatchObject({ status: 404 });
    expect((await ap.list()).decided.map((x) => x.id)).toEqual(['r1']);
  });

  it('never decides a trading request (approve or reject) and logs the refusal', async () => {
    await put({ id: 't1', mode: 'trading', title: 'enable maker' });
    await put({ id: 't2', mode: 'msg', title: 'Go live with Cont' });
    await put({ id: 't3', mode: 'ops', kind: 'deploy', title: 'restart cblabx-lab on 8792' });
    const ap = createApprovals({ root });
    const list = await ap.list();
    expect(list.pending.every((x) => x.locked && x.lockedLabel === (x.mode === 'trading' ? '트레이딩 채팅에서만 승인' : LOCKED_LABEL))).toBe(true);
    expect(list.pending.every((x) => !x.lockedLabel!.includes('/'))).toBe(true);
    for (const id of ['t1', 't2', 't3']) {
      await expect(ap.decide(id, 'approved', '', 'owner(hub)')).rejects.toMatchObject({ status: 403 });
      await expect(ap.decide(id, 'rejected', '', 'owner(hub)')).rejects.toMatchObject({ status: 403 });
    }
    expect((await fs.readdir(path.join(root, 'approvals', 'pending'))).sort()).toEqual(['t1.json', 't2.json', 't3.json']);
    expect((await fs.readFile(path.join(root, 'msg-approvals.log'), 'utf8')).match(/refused/g)).toHaveLength(6);
  });

  it('runs an executor hook only when one is configured for the kind', async () => {
    await put({ id: 'd1', kind: 'deploy' });
    await put({ id: 'd2', kind: 'deploy' });
    const ran: string[] = [];
    const ap = createApprovals({ root, runHook: async (f, d) => { ran.push(`${path.basename(f)}:${path.basename(d)}`); } });
    await ap.decide('d1', 'approved', '', 'owner(hub)');
    expect(ran).toEqual([]);
    await fs.mkdir(path.join(root, 'approvals', 'hooks'), { recursive: true });
    await fs.writeFile(path.join(root, 'approvals', 'hooks', 'deploy'), '#!/bin/sh\n', { mode: 0o755 });
    expect((await ap.decide('d2', 'approved', '', 'owner(hub)')).decision!.hook).toBe('launched');
    expect(ran).toEqual(['deploy:d2.json']);
  });

  it('expires cards no longer the owner\'s into superseded/ — newer same key, supersedes, merged branch — and logs it', async () => {
    await put({ id: 'k-old', key: 'audit', createdAt: '2026-11-01T00:00:00Z' });
    await put({ id: 'k-new', key: 'audit', createdAt: '2026-11-02T00:00:00Z' });
    await put({ id: 'rc1', title: 'deploy rc1' });
    await put({ id: 'rc2', title: 'deploy rc2', supersedes: ['rc1', 'gone'] });
    await put({ id: 'm1', git: { repo: '/r', head: 'feat/done', base: 'main' } });
    await put({ id: 'm2', git: { repo: '/r', head: 'feat/open', base: 'main' } });
    await put({ id: 'lk', title: 'arm live trading', mode: 'quant', git: { repo: '/r', head: 'feat/done', base: 'main' } });
    const asked: string[] = [];
    const ap = createApprovals({ root, now: () => new Date('2026-11-02T01:00:00Z'), merged: async (g) => { asked.push(g.head); return g.head === 'feat/done'; } });
    expect((await ap.list()).pending.map((x) => x.id).sort()).toEqual(['k-new', 'm2', 'rc2']);
    expect(asked.sort()).toEqual(['feat/done', 'feat/open']); // one git answer per branch (cached); locked or not, merged is merged
    const sup = path.join(root, 'approvals', 'superseded');
    expect((await fs.readdir(sup)).sort()).toEqual(['k-old.json', 'lk.json', 'm1.json', 'rc1.json']);
    const m1 = JSON.parse(await fs.readFile(path.join(sup, 'm1.json'), 'utf8')) as { expired: { reason: string; by: string }; decision?: unknown };
    expect(m1.expired).toMatchObject({ reason: '머지됨: feat/done → main', by: 'msg-approvals' });
    expect(m1.decision).toBeUndefined(); // expiry is not a decision
    expect(JSON.parse(await fs.readFile(path.join(sup, 'k-old.json'), 'utf8')).expired.reason).toBe('대체됨: 같은 작업의 새 카드 k-new');
    expect(JSON.parse(await fs.readFile(path.join(sup, 'rc1.json'), 'utf8')).expired.reason).toBe('대체됨: 새 카드 rc2');
    const log = (await fs.readFile(path.join(root, 'msg-approvals.log'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { action: string });
    expect(log.map((l) => l.action)).toEqual(['expired', 'expired', 'expired', 'expired']);
    expect((await ap.list()).decided).toEqual([]);
    // the sweep runs at most once a minute: a new duplicate stays until the next one
    await put({ id: 'k-newer', key: 'audit', createdAt: '2026-11-02T00:30:00Z' });
    expect((await ap.list()).pending.map((x) => x.id)).toContain('k-new');
    expect((await ap.sweep()).map((x) => x.id)).toEqual(['k-new']);
  });

  it('reads an older msg-boss 머지 대기 card as its branch and key', () => {
    const r = { from: 'msg-boss', title: '머지 대기 31.2시간: feat/x-1', detail: '보스(규칙 a): …\n워크트리: /home/u/ai-msg-x\n승인하시면 …' };
    expect(gitOf(r)).toEqual({ repo: '/home/u/ai-msg-x', head: 'feat/x-1', base: 'main' });
    expect(keyOf(r)).toBe('msg-boss:merge:feat/x-1');
    expect(gitOf({ ...r, from: 'bot' })).toBeNull();
    expect(keyOf({ ...r, from: 'bot' })).toBeNull();
    expect(parseRequest(req({ id: 'g', git: { repo: '/r', head: '--upload-pack=x', base: 'main' } }), 'g')!.git).toBeUndefined();
  });

  it('gitMerged: an ancestor or every patch in base is merged; an open, missing or unknown branch is not', async () => {
    const { execFileSync } = await import('node:child_process');
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-git-'));
    const g = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'pipe' });
    g('init', '-q', '-b', 'main');
    await fs.writeFile(path.join(repo, 'a'), '1'); g('add', 'a'); g('commit', '-qm', 'a');
    g('branch', 'done'); g('checkout', '-qb', 'picked');
    await fs.writeFile(path.join(repo, 'b'), '1'); g('add', 'b'); g('commit', '-qm', 'b');
    g('checkout', '-qb', 'open', 'main');
    await fs.writeFile(path.join(repo, 'c'), '1'); g('add', 'c'); g('commit', '-qm', 'c');
    g('checkout', '-q', 'main');
    await fs.writeFile(path.join(repo, 'z'), '1'); g('add', 'z'); g('commit', '-qm', 'z');
    g('cherry-pick', 'picked');
    const merged = gitMerged(os.homedir());
    expect(await merged({ repo, head: 'done', base: 'main' })).toBe(true);
    expect(await merged({ repo, head: 'picked', base: 'main' })).toBe(true);
    expect(await merged({ repo, head: 'open', base: 'main' })).toBe(false);
    expect(await merged({ repo, head: 'nope', base: 'main' })).toBe(false);
    expect(await merged({ repo: path.join(repo, 'missing'), head: 'done', base: 'main' })).toBe(false);
    expect(await merged({ repo: 'relative', head: 'done', base: 'main' })).toBe(false);
  });
});

/* ───────── jobs ───────── */

describe('jobs: launch, list, stop, rerun', () => {
  let home: string;
  let procs: Map<number, ProcInfo>;
  let spawned: { argv: string[]; cwd: string; env: NodeJS.ProcessEnv }[];
  let killed: number[];
  let nextPid: number;
  const mk = (fablePct: number | null = null, advisor?: 'none' | 'fable') => createJobs({
    home, now: () => Date.parse('2026-11-02T03:00:00Z'), selfPid: 10, parentPid: 9, secrets: [TOKEN],
    env: { PATH: '/bin', GITHUB_TOKEN: 'x', DECK_TOKEN_FILE: 'y', HOME: home, ...(advisor ? { MSG_ADVISOR: advisor } : {}) },
    // claude-pick hands out c (exit 3 prints it anyway): c is retired, so the job runs on b
    pickClaude: async () => 'c',
    fablePct: async () => fablePct,
    spawnDetached: async (argv, o) => { const pid = nextPid++; spawned.push({ argv, cwd: o.cwd, env: o.env }); procs.set(pid, { pid, alive: true, startTime: `st${pid}`, cwd: o.cwd, cmdline: argv.join('\0'), cgroup: '0::/user.slice/x.scope' }); await fs.writeFile(o.logFile, 'started\n'); return pid; },
    proc: async (pid) => procs.get(pid) ?? null,
    kill: (pid) => { killed.push(pid); const p = procs.get(pid); if (p) p.alive = false; },
  });
  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-jobs-'));
    await fs.mkdir(path.join(home, 'ai-msg'));
    procs = new Map(); spawned = []; killed = []; nextPid = 4000;
  });

  it('writes BRIEF.md with the rules, picks a Claude seat and launches detached', async () => {
    const jobs = mk();
    const { run, jobDir } = await jobs.create({ mode: 'msg', engine: 'claude', brief: 'Fix the README typo', title: 'README typo' });
    expect(jobDir).toBe('~/jobs/20261102-readme-typo');
    const dir = path.join(home, 'jobs', '20261102-readme-typo');
    const brief = await fs.readFile(path.join(dir, 'BRIEF.md'), 'utf8');
    expect(brief).toContain('Fix the README typo');
    expect(brief).toContain(RULES_MARKER);
    expect(brief).toContain('STATUS: DONE');
    expect(briefOnly(brief)).not.toContain('작업 규칙');
    expect(spawned[0]!.cwd).toBe(path.join(home, 'ai-msg'));
    expect(spawned[0]!.env.CLAUDE_CONFIG_DIR).toBe(path.join(home, '.claude-b'));
    expect(spawned[0]!.env.GITHUB_TOKEN).toBeUndefined();
    expect(spawned[0]!.env.DECK_TOKEN_FILE).toBeUndefined();
    // no model asked and none in the brief → Opus (owner, 2026-11-26; was Sonnet)
    expect(spawned[0]!.argv.slice(-3)).toEqual(['--dangerously-skip-permissions', '--model', 'opus']);
    expect(run).toMatchObject({ engine: 'claude', account: 'b', launchedByMsg: true, alive: true });
    expect(run.pids[0]).toMatchObject({ pid: 4000, source: 'msg', stoppable: true });
    expect(await fs.readFile(path.join(dir, 'pid.txt'), 'utf8')).toBe('4000\n');
    const meta = await fs.readFile(path.join(dir, 'msg-job.json'), 'utf8');
    expect(meta).not.toContain(TOKEN);
    expect(JSON.parse(meta)).toMatchObject({ model: 'opus' });
  });

  it('with the advisor off, a seat whose Fable week is spent runs Opus on that same seat (not another seat), and says why', async () => {
    const jobs = mk(100, 'none');
    await jobs.create({ mode: 'msg', engine: 'claude', brief: 'Fix the README typo\n-m fable', title: 'README typo' });
    expect(spawned[0]!.env.CLAUDE_CONFIG_DIR).toBe(path.join(home, '.claude-b'));
    expect(spawned[0]!.argv.slice(-2)).toEqual(['--model', 'opus']);
    const meta = JSON.parse(await fs.readFile(path.join(home, 'jobs', '20261102-readme-typo', 'msg-job.json'), 'utf8'));
    expect(meta).toMatchObject({ account: 'b', model: 'opus', modelNote: 'Fable 100% 사용 → Opus' });
    // under the 80 % line Fable stays; a model asked for (Sonnet) is never changed
    await mk(79, 'none').create({ mode: 'msg', engine: 'claude', brief: 'Fix the README typo\n-m fable', title: 'README typo' });
    expect(spawned[1]!.argv.slice(-1)[0]).toBe('claude-fable-5-2');
    await mk(100, 'none').create({ mode: 'msg', engine: 'claude', model: 'sonnet', brief: 'Fix the README typo', title: 'README typo' });
    expect(spawned[2]!.argv.slice(-1)[0]).toBe('sonnet');
    // the advisor on (MSG_ADVISOR=fable; off by default since 2026-12-07): Fable never runs the job, even with its week free — Opus writes, Fable advises
    await mk(10, 'fable').create({ mode: 'msg', engine: 'claude', brief: 'Fix the README typo\n-m fable', title: 'README typo' });
    expect(spawned[3]!.argv.slice(-2)).toEqual(['--model', 'opus']);
    expect(spawned[3]!.env.MSG_ADVISOR).toBe('fable');
  });

  it('refuses trading briefs, trading modes, trading dirs and secrets', async () => {
    const jobs = mk();
    await expect(jobs.create({ mode: 'trading', engine: 'claude', brief: 'look at charts' })).rejects.toMatchObject({ status: 403 });
    await expect(jobs.create({ mode: 'quant', engine: 'claude', brief: 'hello' })).rejects.toMatchObject({ status: 403 });
    await expect(jobs.create({ mode: 'msg', engine: 'claude', brief: 'set ARMED=1 and restart' })).rejects.toMatchObject({ status: 403 });
    await expect(jobs.create({ mode: 'msg', engine: 'codex', brief: 'systemctl --user restart cblabx-sr' })).rejects.toMatchObject({ status: 403 });
    await expect(jobs.create({ mode: 'msg', engine: 'claude', brief: 'tidy', cwd: '~/arbitrage-nexus' })).rejects.toMatchObject({ status: 403 });
    await expect(jobs.create({ mode: 'msg', engine: 'claude', brief: 'tidy', cwd: '/etc' })).rejects.toMatchObject({ status: 403 });
    await expect(jobs.create({ mode: 'msg', engine: 'claude', brief: `use token=${'a'.repeat(20)}` })).rejects.toMatchObject({ status: 422 });
    expect(spawned).toHaveLength(0);
  });

  it('stops only verified PIDs with SIGTERM', async () => {
    const jobs = mk();
    const { run } = await jobs.create({ mode: 'msg', engine: 'codex', brief: 'Do a thing' });
    await jobs.stop(run.id, 4000);
    expect(killed).toEqual([4000]);
    // a PID not recorded for this job
    await expect(jobs.stop(run.id, 12345)).rejects.toMatchObject({ status: 404 });

    // a foreign job with a pid file: its process belongs to the job dir → stoppable; a recycled pid → not
    const other = path.join(home, 'jobs', 'manual');
    await fs.mkdir(other, { recursive: true });
    await fs.writeFile(path.join(other, 'BRIEF.md'), '# Manual job\nwork');
    await fs.writeFile(path.join(other, 'pid.txt'), '5000\n');
    await fs.writeFile(path.join(other, 'soak.pid'), '5001\n');
    procs.set(5000, { pid: 5000, alive: true, startTime: 's', cwd: other, cmdline: 'claude\0-p', cgroup: '' });
    procs.set(5001, { pid: 5001, alive: true, startTime: 's', cwd: '/', cmdline: 'sshd', cgroup: '' });
    const it = await jobs.get('jobs:manual');
    expect(it.pids.find((p) => p.pid === 5000)!.stoppable).toBe(true);
    expect(it.pids.find((p) => p.pid === 5001)!.stoppable).toBe(false);
    await expect(jobs.stop('jobs:manual', 5001)).rejects.toMatchObject({ status: 403 });

    // a trading job is locked as a whole
    const tr = path.join(home, 'jobs', 'nexus-engine-fix');
    await fs.mkdir(tr);
    await fs.writeFile(path.join(tr, 'BRIEF.md'), '# reload\n');
    await fs.writeFile(path.join(tr, 'pid.txt'), '6000\n');
    procs.set(6000, { pid: 6000, alive: true, startTime: 's', cwd: tr, cmdline: 'x', cgroup: '' });
    await expect(jobs.stop('jobs:nexus-engine-fix', 6000)).rejects.toMatchObject({ status: 403 });
    await expect(jobs.rerun('jobs:nexus-engine-fix', 'claude')).rejects.toMatchObject({ status: 403 });

    // a process under a protected unit
    procs.set(5000, { pid: 5000, alive: true, startTime: 's', cwd: other, cmdline: 'python', cgroup: '0::/user.slice/user@1000.service/app.slice/cblabx-lab.service' });
    await expect(jobs.stop('jobs:manual', 5000)).rejects.toMatchObject({ status: 403 });
    expect(killed).toEqual([4000]);
  });

  it('does not signal a recycled MSG pid', async () => {
    const jobs = mk();
    const { run } = await jobs.create({ mode: 'msg', engine: 'claude', brief: 'x thing' });
    procs.get(4000)!.startTime = 'different';
    await expect(jobs.stop(run.id, 4000)).rejects.toMatchObject({ status: 403 });
    expect(killed).toEqual([]);
  });

  it('lists runs with STATUS, limit hits and engine; reruns with the same brief', async () => {
    const jobs = mk();
    const { run } = await jobs.create({ mode: 'video', engine: 'codex', brief: 'Render ep 4 thumbnails', cwd: '~/ai-msg' });
    const dir = path.join(home, 'jobs', run.name);
    procs.get(4000)!.alive = false;
    await fs.appendFile(path.join(dir, 'run.log'), 'ERROR: You’ve hit your usage limit. try again at Nov 4th, 2026 3:41 PM.\n');
    await fs.writeFile(path.join(dir, 'REPORT.md'), '# r\n요약\n\nSTATUS: BLOCKED: codex limit\n');
    await fs.mkdir(path.join(home, 'ai-msg-wt'));
    await fs.writeFile(path.join(home, 'ai-msg-wt', 'REPORT.md'), 'x\nSTATUS: DONE\n');
    await fs.writeFile(path.join(home, 'ai-msg-wt', 'account.txt'), 'b opus\n');
    const runs = await jobs.list();
    const r = runs.find((x) => x.id === run.id)!;
    expect(r).toMatchObject({ engine: 'codex', alive: false, limitHit: true, statusKind: 'blocked', status: 'BLOCKED: codex limit' });
    expect(runs.find((x) => x.id === 'wt:ai-msg-wt')).toMatchObject({ engine: 'claude', account: 'b', statusKind: 'done' });
    const again = await jobs.rerun(run.id, 'claude');
    expect(again.jobDir).toBe('~/jobs/20261102-render-ep-4-thumbnails-2');
    const b2 = await fs.readFile(path.join(home, 'jobs', '20261102-render-ep-4-thumbnails-2', 'BRIEF.md'), 'utf8');
    expect(b2.split(RULES_MARKER)).toHaveLength(2);
    expect(spawned[1]!.cwd).toBe(path.join(home, 'ai-msg'));
  });

  it('masks secrets in the log tail and report', async () => {
    const jobs = mk();
    const { run } = await jobs.create({ mode: 'msg', engine: 'claude', brief: 'x thing' });
    await fs.appendFile(path.join(home, 'jobs', run.name, 'run.log'), `leak ${TOKEN} and ghp_${'z'.repeat(30)}\n`);
    const { text } = await jobs.read(run.id, 'log');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('ghp_');
  });

  it('rejects path tricks in run ids', async () => {
    const jobs = mk();
    await expect(jobs.get('jobs:../x')).rejects.toMatchObject({ status: 400 });
    await expect(jobs.get('wt:ai-msg')).rejects.toMatchObject({ status: 400 });
    await expect(jobs.get('design:other')).rejects.toMatchObject({ status: 400 });
  });

  it('strips secret env vars', () => {
    expect(Object.keys(jobEnv({ PATH: 'x', OPENAI_API_KEY: 'k', DECK_X: 'd', MY_SECRET: 's', CLAUDECODE: '1', HOME: 'h' })).sort()).toEqual(['HOME', 'PATH']);
  });

  it('reads the last STATUS line', () => {
    expect(reportStatus('STATUS: BLOCKED: a\n...\n**STATUS: DONE**\n')).toEqual({ status: 'DONE', kind: 'done' });
    expect(reportStatus('nothing')).toEqual({ status: null, kind: 'none' });
  });
});

describe('jobs: a live PID is not a running worker by itself', () => {
  const NOW = Date.parse('2026-11-09T05:00:00Z');
  let home: string;
  let procs: Map<number, ProcInfo>;
  const mk = () => createJobs({ home, now: () => NOW, selfPid: 10, parentPid: 9, secrets: [TOKEN], proc: async (pid) => procs.get(pid) ?? null, kill: () => undefined });
  const job = async (name: string, o: { report?: string; logAgoMin?: number; pids: number[] }) => {
    const dir = path.join(home, 'jobs', name);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'BRIEF.md'), `# ${name}\nwork`);
    if (o.report) await fs.writeFile(path.join(dir, 'REPORT.md'), o.report);
    if (o.logAgoMin !== undefined) {
      await fs.writeFile(path.join(dir, 'run.log'), 'x\n');
      const at = new Date(NOW - o.logAgoMin * 60_000);
      await fs.utimes(path.join(dir, 'run.log'), at, at);
    }
    for (const [i, pid] of o.pids.entries()) {
      await fs.writeFile(path.join(dir, i ? `p${i}.pid` : 'pid.txt'), `${pid}\n`);
      procs.set(pid, { pid, alive: true, startTime: 's', cwd: dir, cmdline: 'node', cgroup: '' });
    }
  };
  beforeEach(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-live-')); procs = new Map(); });

  it('requests that arrive together share one scan of the job folders (no pile-up)', async () => {
    await job('a', { logAgoMin: 5, pids: [7200] });
    await job('b', { logAgoMin: 5, pids: [7201] });
    let reads = 0;
    const jobs = createJobs({ home, now: () => NOW, selfPid: 10, parentPid: 9, secrets: [TOKEN], proc: async (pid) => { reads++; return procs.get(pid) ?? null; }, kill: () => undefined });
    const [one, two, three] = await Promise.all([jobs.list(), jobs.list(), jobs.list(1)]);
    expect(reads).toBe(2);
    expect(one.map((r) => r.id).sort()).toEqual(['jobs:a', 'jobs:b']);
    expect(two).toHaveLength(2);
    expect(three).toHaveLength(1);
    // once the scan is over the next request reads the folders again (a new job shows up)
    await job('c', { logAgoMin: 5, pids: [7202] });
    expect((await jobs.list()).map((r) => r.id).sort()).toEqual(['jobs:a', 'jobs:b', 'jobs:c']);
  });

  it('the live server reuses a finished scan for a few seconds (listReuseMs)', async () => {
    await job('a', { logAgoMin: 5, pids: [7300] });
    let reads = 0;
    const jobs = createJobs({ home, now: () => NOW, selfPid: 10, parentPid: 9, secrets: [TOKEN], listReuseMs: 60_000, proc: async (pid) => { reads++; return procs.get(pid) ?? null; }, kill: () => undefined });
    await jobs.list();
    await jobs.list();
    expect(reads).toBe(1);
  });

  it('a worker whose log moved in the last 30 minutes is live', async () => {
    await job('fresh', { logAgoMin: 5, pids: [7100] });
    expect(await mk().get('jobs:fresh')).toMatchObject({ alive: true, live: true, working: true, stalled: null, endedAt: null });
  });

  it('a log quiet for hours is stalled, not running', async () => {
    await job('hung', { logAgoMin: 14 * 60, pids: [7200] });
    const r = await mk().get('jobs:hung');
    expect(r).toMatchObject({ alive: true, live: false, working: false, stalled: 'quiet' });
    expect(Date.parse(r.movedAt!)).toBe(NOW - 14 * 60 * 60_000);
  });

  it('a finished report with its dev servers still up is not running either', async () => {
    await job('served', { report: '# R\n\nSTATUS: DONE\n', logAgoMin: 1, pids: [7300, 7301] });
    const r = await mk().get('jobs:served');
    expect(r).toMatchObject({ alive: true, live: false, working: false, stalled: 'reported', statusKind: 'done' });
    expect(r.endedAt).not.toBeNull();
    // the processes are still the job's to stop
    expect(r.pids.filter((p) => p.alive && p.stoppable)).toHaveLength(2);
  });
});

describe('bot tasks', () => {
  it('files a queued task and refuses trading bots and text', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-task-'));
    const t = createBotTasks({ root, now: () => Date.parse('2026-11-02T03:00:00Z') });
    const out = await t.file({ bot: 'shorts', mode: 'video', text: 'Make 3 hooks for ep 5', by: 'owner(hub)' });
    expect(out.file).toMatch(/^~\/\.msg\/tasks\/shorts\/20261102T030000Z-make-3-hooks-for-ep-5\.json$/);
    const files = await fs.readdir(path.join(root, 'tasks', 'shorts'));
    expect(files).toEqual([`${out.id}.json`]);
    await expect(t.file({ bot: 'cblabx-sr', mode: 'msg', text: 'x', by: 'o' })).rejects.toMatchObject({ status: 403 });
    await expect(t.file({ bot: 'shorts', mode: 'trading', text: 'x', by: 'o' })).rejects.toMatchObject({ status: 403 });
    await expect(t.file({ bot: 'shorts', mode: 'video', text: 'go live now', by: 'o' })).rejects.toMatchObject({ status: 403 });
    await expect(t.file({ bot: '../x', mode: 'video', text: 'x', by: 'o' })).rejects.toMatchObject({ status: 400 });
    expect(await t.bots()).not.toContain('trading');
  });
});

/* ───────── HTTP: auth, same-origin, CSRF, confirm, logging ───────── */

describe('/api/hub/ctl over HTTP', () => {
  let server: http.Server;
  let base = '';
  let home: string;
  let spawnedN = 0;
  const cookie = `deck_session=${cookieValueFor(TOKEN)}`;
  const csrf = csrfFor(TOKEN);
  const post = (p: string, body: unknown, h: Record<string, string> = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes', ...h }, body: JSON.stringify(body) });

  beforeAll(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-http-'));
    const root = path.join(home, '.msg');
    await fs.mkdir(path.join(root, 'approvals', 'pending'), { recursive: true });
    await fs.mkdir(path.join(home, 'ai-msg'));
    const w = (id: string, o: Record<string, unknown>) => fs.writeFile(path.join(root, 'approvals', 'pending', `${id}.json`), JSON.stringify({ id, from: 'bot', mode: 'msg', kind: 'generic', title: 'T', createdAt: '2026-11-02T00:00:00Z', ...o }));
    await w('ok1', { title: 'Merge docs' });
    await w('tr1', { mode: 'trading', title: 'enable' });
    const procs = new Map<number, ProcInfo>();
    const controls = createControls({
      root, home, token: TOKEN, modes: HUB_MODE_IDS, seats: () => [], sessionOf: (cwd) => (cwd.startsWith(home) ? 'sess-of-run' : null),
      approvals: createApprovals({ root }),
      tasks: createBotTasks({ root }),
      jobs: createJobs({ home, secrets: [TOKEN], pickClaude: async () => 'b', proc: async (p) => procs.get(p) ?? null, kill: () => undefined, spawnDetached: async (argv, o) => { spawnedN++; const pid = 7000 + spawnedN; procs.set(pid, { pid, alive: true, startTime: 's', cwd: o.cwd, cmdline: argv.join('\0'), cgroup: '' }); return pid; } }),
    });
    const roots = { a: path.join(home, 'a'), b: path.join(home, 'b'), c: path.join(home, 'c') };
    const index = new SessionIndex({ roots: rootsOf(roots), pinnedFile: path.join(home, 'p.json') });
    const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
    server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: home, usage, index, hub: { status: { status: async () => ({ host: 'h', generated_at: 'x', modes: [] }) }, controls } }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => server.close());

  it('GET state needs the session and never carries the token', async () => {
    expect((await fetch(`${base}/api/hub/ctl/state`)).status).toBe(401);
    const res = await fetch(`${base}/api/hub/ctl/state`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    const body = JSON.parse(text) as { csrf: string; approvals: { pending: { id: string; locked: string | null }[] }; modes: Record<string, { locked: boolean }> };
    expect(body.csrf).toBe(csrf);
    expect(body.approvals.pending.find((x) => x.id === 'tr1')!.locked).not.toBeNull();
    expect(body.modes.trading!.locked).toBe(true);
  });

  it('refuses mutations without cookie, same origin, CSRF or confirm', async () => {
    const path_ = '/api/hub/ctl/approvals/ok1/decide';
    expect((await post(path_, { decision: 'approve' }, { cookie: '' })).status).toBe(401);
    expect((await post(path_, { decision: 'approve' }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(path_, { decision: 'approve' }, { 'x-msg-csrf': 'nope' })).status).toBe(403);
    expect((await post(path_, { decision: 'approve' }, { 'x-msg-confirm': '' })).status).toBe(428);
    expect((await post(path_, { decision: 'approve' }, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await fetch(`${base}${path_}`, { headers: { cookie } })).status).toBe(405);
  });

  it('approves a normal request and refuses a trading one, logging both', async () => {
    const ok = await post('/api/hub/ctl/approvals/ok1/decide', { decision: 'approve', note: 'lgtm' });
    expect(ok.status).toBe(200);
    const tr = await post('/api/hub/ctl/approvals/tr1/decide', { decision: 'approve' });
    expect(tr.status).toBe(403);
    expect(((await tr.json()) as { error: string }).error).toContain(LOCKED_LABEL);
    const log = await fs.readFile(path.join(home, '.msg', 'msg-actions.log'), 'utf8');
    expect(log).toContain('"action":"approval.decide","result":"ok"');
    expect(log).toContain('"result":"refused"');
    expect(log).not.toContain(TOKEN);
  });

  it('launches a job, refuses a trading brief, and never logs the brief text', async () => {
    const res = await post('/api/hub/ctl/jobs', { mode: 'msg', engine: 'claude', brief: 'Polish the hub cards copy', title: 'hub copy' });
    expect(res.status).toBe(201);
    const bad = await post('/api/hub/ctl/jobs', { mode: 'msg', engine: 'claude', brief: 'disarm all books' });
    expect(bad.status).toBe(403);
    const badMode = await post('/api/hub/ctl/jobs', { mode: 'trading', engine: 'claude', brief: 'hello' });
    expect(badMode.status).toBe(403);
    expect(spawnedN).toBe(1);
    const log = await fs.readFile(path.join(home, '.msg', 'msg-actions.log'), 'utf8');
    expect(log).not.toContain('Polish the hub cards copy');
    expect(log).toContain('briefSha');
  });

  it('탭 버튼: GET tab/<mode> 는 보기, tab/run·tab/act·tab/decide 는 POST (act/run 을 탭 이름으로 읽지 않음)', async () => {
    const v = await fetch(`${base}/api/hub/ctl/tab/video`, { headers: { cookie } });
    expect(v.status).toBe(200);
    expect(Array.isArray(((await v.json()) as { recs: unknown[] }).recs)).toBe(true);
    expect((await fetch(`${base}/api/hub/ctl/tab/run`, { headers: { cookie } })).status).toBe(405);
    const run = await post('/api/hub/ctl/tab/run', { mode: 'msg', key: 'test:x', title: '버튼 시험', brief: '- 아무것도 바꾸지 않는다' });
    expect(run.status).toBe(201);
    const dec = await post('/api/hub/ctl/tab/decide', { mode: 'msg', key: 'q1', question: '고를까?', choice: '그대로' });
    expect(dec.status).toBe(200);
    const act = await post('/api/hub/ctl/tab/act', { mode: 'msg', id: 'nope', action: 'hold' });
    expect(act.status).toBe(200);
  });

  it('serves runs, a log tail, and refuses stop for a PID that is not the job\'s', async () => {
    const res = await fetch(`${base}/api/hub/ctl/runs`, { headers: { cookie } });
    const { runs } = (await res.json()) as { runs: { id: string; pids: { pid: number }[] }[] };
    const r = runs[0]!;
    expect(runs.some((x) => (x as { sessionId?: string }).sessionId === 'sess-of-run')).toBe(true);
    expect((await post(`/api/hub/ctl/runs/${r.id}/stop`, { pid: 1 })).status).toBe(404);
    expect((await post(`/api/hub/ctl/runs/${r.id}/stop`, { pid: r.pids[0]!.pid })).status).toBe(200);
    expect((await fetch(`${base}/api/hub/ctl/runs/jobs:..%2Fetc/log`, { headers: { cookie } })).status).toBe(404);
    // The UI encodes the id: `jobs%3A<name>` must reach the same run, and an encoded slash must still be refused.
    expect((await fetch(`${base}/api/hub/ctl/runs/${encodeURIComponent(r.id)}/brief`, { headers: { cookie } })).status).toBe(200);
    expect((await fetch(`${base}/api/hub/ctl/runs/${encodeURIComponent('jobs:../etc')}/log`, { headers: { cookie } })).status).toBe(404);
  });
});

/* ───────── msg-approve CLI → the queue the hub reads ───────── */

describe('scripts/msg-approve', () => {
  it('files a request the hub lists, and reports the decision', async () => {
    const { execFileSync } = await import('node:child_process');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-cli-'));
    const cli = path.resolve('scripts/msg-approve.mjs');
    const env = { ...process.env, MSG_HOME: root };
    const id = execFileSync(process.execPath, [cli, 'request', '--title', 'Merge feat/x', '--kind', 'pr-merge', '--from', 'test-bot', '--pr-url', 'https://github.com/o/r/pull/1', '--files', '3', '--additions', '10', '--deletions', '2'], { env, encoding: 'utf8' }).trim();
    expect(execFileSync(process.execPath, [cli, 'status', id], { env, encoding: 'utf8' }).trim()).toBe('pending');
    const ap = createApprovals({ root });
    const [item] = (await ap.list()).pending;
    expect(item).toMatchObject({ id, kind: 'pr-merge', from: 'test-bot', pr: { files: 3, additions: 10, deletions: 2 }, locked: null });
    await ap.decide(id, 'rejected', 'not yet', 'owner(hub)');
    expect(execFileSync(process.execPath, [cli, 'status', id], { env, encoding: 'utf8' }).trim()).toBe('rejected\tnot yet');
    expect(() => execFileSync(process.execPath, [cli, 'request', '--title', 'x', '--link', 'javascript:alert(1)'], { env, stdio: 'pipe' })).toThrow();
  });

  it('files key/git/supersedes, and reports an expired card as superseded (wait exits 4)', async () => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-cli-'));
    const cli = path.resolve('scripts/msg-approve.mjs');
    const env = { ...process.env, MSG_HOME: root };
    const a = execFileSync(process.execPath, [cli, 'request', '--title', 'Merge feat/y', '--kind', 'pr-merge', '--pr-head', 'feat/y', '--repo', '~/r', '--key', 'y'], { env, encoding: 'utf8' }).trim();
    const b = execFileSync(process.execPath, [cli, 'request', '--title', 'Deploy', '--id', 'b2', '--supersedes', a], { env, encoding: 'utf8' }).trim();
    const ap = createApprovals({ root, merged: async () => false });
    const items = (await ap.list()).pending;
    expect(items.map((x) => x.id)).toEqual([b]);
    const fileA = JSON.parse(await fs.readFile(path.join(root, 'approvals', 'superseded', `${a}.json`), 'utf8')) as Record<string, unknown>;
    expect(fileA).toMatchObject({ key: 'y', git: { repo: '~/r', head: 'feat/y', base: 'main' } });
    expect(execFileSync(process.execPath, [cli, 'status', a], { env, encoding: 'utf8' }).trim()).toBe(`superseded\t대체됨: 새 카드 ${b}`);
    expect(spawnSync(process.execPath, [cli, 'wait', a, '--timeout', '5'], { env }).status).toBe(4);
    expect(() => execFileSync(process.execPath, [cli, 'request', '--title', 'x', '--repo', '~/r'], { env, stdio: 'pipe' })).toThrow();
  });

  it("files the owner's words with --human-title/--human-summary, refuses agent text in them, and the hub shows them", async () => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-cli-'));
    const cli = path.resolve('scripts/msg-approve.mjs');
    const env = { ...process.env, MSG_HOME: root };
    const id = execFileSync(process.execPath, [cli, 'request', '--title', 'watch-any-token.timer 사후 승인', '--mode', 'ops', '--human-title', '토큰 감시 켜기', '--human-summary', '토큰이 바뀌면 알려 주는 감시를 켰어요. 승인하면 계속 켜 둬요.'], { env, encoding: 'utf8' }).trim();
    const [item] = (await createApprovals({ root }).list()).pending;
    expect(item).toMatchObject({ id, humanTitle: '토큰 감시 켜기', humanSummary: '토큰이 바뀌면 알려 주는 감시를 켰어요. 승인하면 계속 켜 둬요.' });
    const human = createHumanizer({ file: path.join(root, 'h.json'), model: null });
    expect(human.text(approvalInput(item!))).toMatchObject({ humanTitle: '토큰 감시 켜기', humanBy: 'model' });
    for (const bad of ['watch-any-token.timer 켜기', 'gh auth login 하기', 'SDK 2.3.5 배포', 'english only']) {
      expect(spawnSync(process.execPath, [cli, 'request', '--title', 'x', '--human-title', bad], { env }).status, bad).toBe(2);
    }
  });
});

/* ───────── POST /api/hub/ctl/shorts/crosspost (runner mocked: the real script never runs here) ───────── */

describe('/api/hub/ctl/shorts/crosspost', () => {
  let server: http.Server;
  let base = '';
  let home: string;
  let status: string | null = null;
  let next: { code: number; stdout: string } | Error = { code: 0, stdout: '{"result":"ok","detail":"x"}\n' };
  const calls: CrosspostAction[] = [];
  const cookie = `deck_session=${cookieValueFor(TOKEN)}`;
  const csrf = csrfFor(TOKEN);
  const NOW_MS = Date.parse('2026-11-06T18:40:00+09:00');
  const post = (body: unknown, h: Record<string, string> = {}) => fetch(`${base}/api/hub/ctl/shorts/crosspost`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes', ...h }, body: JSON.stringify(body) });
  const err = async (r: Response) => ((await r.json()) as { error: string }).error;

  beforeAll(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-xp-'));
    const root = path.join(home, '.msg');
    status = JSON.stringify({ ...STATUS, crosspost_todo: CROSSPOST });
    const controls = createControls({
      root, home, token: TOKEN, modes: HUB_MODE_IDS, seats: () => [],
      approvals: createApprovals({ root }), tasks: createBotTasks({ root }), jobs: createJobs({ home, secrets: [TOKEN] }),
      crosspost: {
        readStatus: async () => status,
        now: () => NOW_MS,
        run: async (a) => { calls.push(a); if (next instanceof Error) throw next; return next; },
      },
    });
    const index = new SessionIndex({ roots: rootsOf({ a: path.join(home, 'a'), b: path.join(home, 'b'), c: path.join(home, 'c') }), pinnedFile: path.join(home, 'p.json') });
    const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
    server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: home, usage, index, hub: { status: { status: async () => ({ host: 'h', generated_at: 'x', modes: [] }) }, controls } }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => server.close());
  beforeEach(() => { calls.length = 0; next = { code: 0, stdout: '{"result":"ok","detail":"x"}\n' }; });

  it('still needs the session, same origin, CSRF, confirm and JSON — and runs nothing when refused', async () => {
    const b = { id: 'ig-youtube-link:sseol', op: 'done' };
    expect((await post(b, { cookie: '' })).status).toBe(401);
    expect((await post(b, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(b, { 'x-msg-csrf': 'nope' })).status).toBe(403);
    expect((await post(b, { 'x-msg-confirm': '' })).status).toBe(428);
    expect((await post(b, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await fetch(`${base}/api/hub/ctl/shorts/crosspost`, { headers: { cookie } })).status).toBe(405);
    expect(calls).toEqual([]);
  });

  it('done / retry / decide reach the runner as an argv array with --by msg', async () => {
    const done = await post({ id: 'ig-youtube-link:sseol', op: 'done' });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, id: 'ig-youtube-link:sseol', op: 'done', result: 'ok' });
    next = { code: 0, stdout: '{"result":"ok"}' };
    expect((await post({ id: 'tiktok-name-save:gunggeum-1min', op: 'retry' })).status).toBe(200);
    next = { code: 0, stdout: '{"result":"noop"}' };
    const dec = await post({ id: 'x-fb-accounts', op: 'decide', choice: '개설 진행' });
    expect(dec.status).toBe(200);
    expect(await dec.json()).toMatchObject({ result: 'noop', choice: '개설 진행' });
    expect((await post({ id: 'en-google-account', op: 'decide', choice: 'defer' })).status).toBe(200);
    expect(calls).toEqual([
      { id: 'ig-youtube-link:sseol', op: 'done', by: 'msg' },
      { id: 'tiktok-name-save:gunggeum-1min', op: 'retry', by: 'msg' },
      { id: 'x-fb-accounts', op: 'decide', choice: '개설 진행', by: 'msg' },
      { id: 'en-google-account', op: 'decide', choice: 'defer', by: 'msg' },
    ]);
    expect(crosspostArgv(calls[2]!)).toEqual(['scripts/crosspost_todo.py', 'action', '--id', 'x-fb-accounts', '--op', 'decide', '--choice', '개설 진행', '--by', 'msg']);
    expect(crosspostArgv(calls[0]!)).toEqual(['scripts/crosspost_todo.py', 'action', '--id', 'ig-youtube-link:sseol', '--op', 'done', '--by', 'msg']);
    const log = await fs.readFile(path.join(home, '.msg', 'msg-actions.log'), 'utf8');
    expect(log).toContain('"action":"shorts.crosspost","result":"ok","id":"ig-youtube-link:sseol","op":"done"');
    expect(log).not.toContain(TOKEN);
    expect(log).not.toContain('detail');
  });

  it('passes validated counts from the script line through; never the rest of stdout', async () => {
    next = { code: 0, stdout: 'rebuilt status.json\n{"result":"ok","detail":"secret-ish","counts":{"bot":2,"owner":3,"decision":1,"total":6}}\n' };
    const r = await post({ id: 'ig-youtube-link:sseol', op: 'done' });
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(JSON.parse(text)).toEqual({ ok: true, id: 'ig-youtube-link:sseol', op: 'done', result: 'ok', counts: { bot: 2, owner: 3, decision: 1, total: 6 } });
    expect(text).not.toContain('detail');
    expect(text).not.toContain('rebuilt');
    next = { code: 0, stdout: '{"result":"ok"}' };
    expect(await (await post({ id: 'ig-youtube-link:sseol', op: 'done' })).json()).not.toHaveProperty('counts');
  });

  it.each([
    [{ op: 'done' }, 400, '어떤 항목'],
    [{ id: '', op: 'done' }, 400, '어떤 항목'],
    [{ id: 'ig-youtube-link:sseol; rm -rf ~', op: 'done' }, 400, '어떤 항목'],
    [{ id: 'ig-youtube-link:sseol', op: 'delete' }, 400, '할 수 없는 동작'],
    [{ id: 'ig-youtube-link:nobody', op: 'done' }, 404, '목록에 없는'],
    [{ id: 'tiktok-name-save:sseol', op: 'retry' }, 404, '목록에 없는'], // done in the state file: not open
    [{ id: 'ig-youtube-link:sseol', op: 'retry' }, 400, '맞지 않는 동작'],
    [{ id: 'x-fb-accounts', op: 'done' }, 400, '맞지 않는 동작'],
    [{ id: 'x-fb-accounts', op: 'decide' }, 400, '선택지 중 하나'],
    [{ id: 'x-fb-accounts', op: 'decide', choice: '새 계정 만들기' }, 400, '선택지 중 하나'], // another item's option
    [{ id: 'ig-youtube-link:sseol', op: 'done', choice: '보류' }, 400, '결정 항목에만'],
    [{ id: 'tiktok-name-lock:sseol', op: 'retry' }, 409, '잠금'], // blocked_until in the future: refused before the script
  ])('refuses %j with %i', async (body, code, words) => {
    const r = await post(body);
    expect(r.status).toBe(code);
    expect(await err(r)).toContain(words);
    expect(calls).toEqual([]);
  });

  it('maps the exit code: 2 → 409 잠금, 1 → 400, other / a failed start → 500 without the script output', async () => {
    next = { code: 2, stdout: '' };
    const locked = await post({ id: 'tiktok-name-save:yeoksa-banjeon', op: 'retry' });
    expect(locked.status).toBe(409);
    expect(await err(locked)).toContain('아직 잠금 중');
    next = { code: 1, stdout: 'error: unknown id' };
    const bad = await post({ id: 'ig-youtube-link:sseol', op: 'done' });
    expect(bad.status).toBe(400);
    expect(await err(bad)).not.toContain('unknown id');
    next = { code: 3, stdout: `token=${TOKEN}` };
    const boom = await post({ id: 'ig-youtube-link:sseol', op: 'done' });
    expect(boom.status).toBe(500);
    expect(await boom.text()).not.toContain(TOKEN);
    next = new Error('spawn /usr/bin/python3 ENOENT');
    const gone = await post({ id: 'ig-youtube-link:sseol', op: 'done' });
    expect(gone.status).toBe(500);
    expect(await gone.text()).not.toContain('ENOENT');
  });

  it('re-reads status.json every time: an id gone from the current file is stale, a broken file is 503', async () => {
    const keep = status;
    status = JSON.stringify({ ...STATUS, crosspost_todo: { ...CROSSPOST, owner: [] } });
    expect((await post({ id: 'ig-youtube-link:sseol', op: 'done' })).status).toBe(404);
    status = '{ nope';
    expect((await post({ id: 'ig-youtube-link:sseol', op: 'done' })).status).toBe(503);
    status = null;
    expect((await post({ id: 'ig-youtube-link:sseol', op: 'done' })).status).toBe(503);
    status = keep;
    expect(calls).toEqual([]);
  });
});

describe('resultOf / countsOf', () => {
  it('reads the last line only and keeps counts only when all four are non-negative integers', () => {
    expect(resultOf('{"result":"noop"}')).toBe('noop');
    expect(resultOf('garbage')).toBe('ok');
    expect(resultOf('{"result":"weird"}')).toBe('ok');
    expect(countsOf('{"result":"ok","counts":{"bot":0,"owner":1,"decision":2,"total":3}}')).toEqual({ bot: 0, owner: 1, decision: 2, total: 3 });
    expect(countsOf('{"result":"ok"}')).toBeNull();
    expect(countsOf('{"counts":{"bot":0,"owner":1,"decision":2,"total":3}}\n{"result":"ok"}')).toBeNull();
    expect(countsOf('{"counts":{"bot":-1,"owner":1,"decision":2,"total":3}}')).toBeNull();
    expect(countsOf('{"counts":{"bot":1.5,"owner":1,"decision":2,"total":3}}')).toBeNull();
    expect(countsOf('{"counts":{"bot":"1","owner":1,"decision":2,"total":3}}')).toBeNull();
    expect(countsOf('{"counts":{"bot":1,"owner":1,"decision":2}}')).toBeNull();
    expect(countsOf('{"counts":[1,2,3,4]}')).toBeNull();
    expect(countsOf('not json')).toBeNull();
  });
});

describe('liveCrosspostRunner (a stand-in script in a temp repo, never the real one)', () => {
  it('passes argv verbatim through execFile — no shell — and maps exit codes', async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'xp-repo-'));
    await fs.mkdir(path.join(repo, 'scripts'));
    // Echoes its argv and cwd; exits with the code named in --id (code-N) so the mapping can be driven.
    await fs.writeFile(path.join(repo, 'scripts', 'crosspost_todo.py'), [
      'import json, os, sys',
      'a = sys.argv[1:]',
      'i = a[a.index("--id") + 1]',
      'print(json.dumps({"result": "ok", "argv": a, "cwd": os.getcwd(), "env": sorted(os.environ)}))',
      'sys.exit(int(i.split("-")[1]) if i.startswith("code-") else 0)',
    ].join('\n'));
    const run = liveCrosspostRunner({ home: os.tmpdir(), repo, timeoutMs: 10_000 });
    const tricky = '개설 진행; touch /tmp/xp-pwned $(id)';
    const ok = await run({ id: 'x-fb-accounts', op: 'decide', choice: tricky, by: 'msg' });
    expect(ok.code).toBe(0);
    const out = JSON.parse(ok.stdout) as { argv: string[]; cwd: string; env: string[] };
    expect(out.argv).toEqual(['action', '--id', 'x-fb-accounts', '--op', 'decide', '--choice', tricky, '--by', 'msg']);
    expect(await fs.realpath(out.cwd)).toBe(await fs.realpath(repo));
    expect(out.env.filter((k) => !['LC_CTYPE'].includes(k))).toEqual(['HOME', 'LANG', 'PATH', 'PYTHONIOENCODING']);
    await expect(fs.stat('/tmp/xp-pwned')).rejects.toThrow();
    expect((await run({ id: 'code-2', op: 'retry', by: 'msg' })).code).toBe(2);
    expect((await run({ id: 'code-1', op: 'done', by: 'msg' })).code).toBe(1);
  });
});

/* ───────── POST /api/hub/ctl/shorts/factory (runner mocked: the real factory_blockers.py never runs here) ───────── */

describe('/api/hub/ctl/shorts/factory', () => {
  let server: http.Server;
  let base = '';
  let home: string;
  let status: string | null = null;
  const OK = '{"ok": true, "id": "x", "op": "done", "dry_run": false, "executed": false, "queued": false, "noop": false}\n';
  let next: { code: number; stdout: string } | Error = { code: 0, stdout: OK };
  const calls: FactoryAction[] = [];
  const cookie = `deck_session=${cookieValueFor(TOKEN)}`;
  const csrf = csrfFor(TOKEN);
  const post = (body: unknown, h: Record<string, string> = {}) => fetch(`${base}/api/hub/ctl/shorts/factory`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes', ...h }, body: JSON.stringify(body) });
  const err = async (r: Response) => ((await r.json()) as { error: string }).error;

  beforeAll(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-fb-'));
    const root = path.join(home, '.msg');
    status = JSON.stringify({ ...STATUS, crosspost_todo: CROSSPOST, factory_blockers: FACTORY });
    const controls = createControls({
      root, home, token: TOKEN, modes: HUB_MODE_IDS, seats: () => [],
      approvals: createApprovals({ root }), tasks: createBotTasks({ root }), jobs: createJobs({ home, secrets: [TOKEN] }),
      factory: {
        readStatus: async () => status,
        run: async (a) => { calls.push(a); if (next instanceof Error) throw next; return next; },
      },
    });
    const index = new SessionIndex({ roots: rootsOf({ a: path.join(home, 'a'), b: path.join(home, 'b'), c: path.join(home, 'c') }), pinnedFile: path.join(home, 'p.json') });
    const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
    server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: home, usage, index, hub: { status: { status: async () => ({ host: 'h', generated_at: 'x', modes: [] }) }, controls } }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => server.close());
  beforeEach(() => { calls.length = 0; next = { code: 0, stdout: OK }; });

  it('still needs the session, same origin, CSRF, confirm and JSON — and runs nothing when refused', async () => {
    const b = { id: 'unpushed-commits', op: 'done' };
    expect((await post(b, { cookie: '' })).status).toBe(401);
    expect((await post(b, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(b, { 'x-msg-csrf': 'nope' })).status).toBe(403);
    expect((await post(b, { 'x-msg-confirm': '' })).status).toBe(428);
    expect((await post(b, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await fetch(`${base}/api/hub/ctl/shorts/factory`, { headers: { cookie } })).status).toBe(405);
    expect(calls).toEqual([]);
  });

  it('done / retry / decide reach the runner as factory_blockers.py argv with --by msg:owner and no --dry-run', async () => {
    const done = await post({ id: 'unpushed-commits', op: 'done' });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, id: 'unpushed-commits', op: 'done', result: 'ok' });
    next = { code: 0, stdout: '{"ok": true, "queued": true, "noop": false, "already_queued": true}' };
    const retry = await post({ id: 'mystery-cron-split', op: 'retry' });
    expect(await retry.json()).toMatchObject({ op: 'retry', result: 'noop' });
    next = { code: 0, stdout: OK };
    const dec = await post({ id: 'blender-vs-higgsfield', op: 'decide', choice: 'Blender(무료, 직접 제작)' });
    expect(dec.status).toBe(200);
    expect(await dec.json()).toMatchObject({ result: 'ok', choice: 'Blender(무료, 직접 제작)' });
    expect((await post({ id: 'motion-test', op: 'decide', choice: '합격' })).status).toBe(200);
    expect(calls).toEqual([
      { id: 'unpushed-commits', op: 'done', by: 'msg:owner' },
      { id: 'mystery-cron-split', op: 'retry', by: 'msg:owner' },
      { id: 'blender-vs-higgsfield', op: 'decide', choice: 'Blender(무료, 직접 제작)', by: 'msg:owner' },
      { id: 'motion-test', op: 'decide', choice: '합격', by: 'msg:owner' },
    ]);
    expect(factoryArgv(calls[2]!)).toEqual(['scripts/factory_blockers.py', 'action', '--id', 'blender-vs-higgsfield', '--op', 'decide', '--choice', 'Blender(무료, 직접 제작)', '--by', 'msg:owner']);
    expect(factoryArgv(calls[0]!)).toEqual(['scripts/factory_blockers.py', 'action', '--id', 'unpushed-commits', '--op', 'done', '--by', 'msg:owner']);
    expect(calls.map((c) => factoryArgv(c)).flat()).not.toContain('--dry-run');
    expect(factoryArgv(calls[0]!, { dryRun: true }).at(-1)).toBe('--dry-run'); // QA helpers only
    const log = await fs.readFile(path.join(home, '.msg', 'msg-actions.log'), 'utf8');
    expect(log).toContain('"action":"shorts.factory","result":"ok","id":"unpushed-commits","op":"done"');
    expect(log).not.toContain('dry_run');
    expect(log).not.toContain(TOKEN);
  });

  it('passes validated counts from the script line through; never the rest of stdout', async () => {
    next = { code: 0, stdout: 'rebuilt\n{"ok": true, "noop": false, "executed": false, "counts": {"bot": 4, "owner": 3, "decision": 9, "total": 16}}\n' };
    const r = await post({ id: 'unpushed-commits', op: 'done' });
    const text = await r.text();
    expect(JSON.parse(text)).toEqual({ ok: true, id: 'unpushed-commits', op: 'done', result: 'ok', counts: { bot: 4, owner: 3, decision: 9, total: 16 } });
    expect(text).not.toMatch(/rebuilt|executed/);
  });

  it.each([
    [{ op: 'done' }, 400, '어떤 항목'],
    [{ id: 'unpushed-commits; rm -rf ~', op: 'done' }, 400, '어떤 항목'],
    [{ id: 'unpushed-commits', op: 'render' }, 400, '할 수 없는 동작'],
    [{ id: 'nobody-here', op: 'done' }, 404, '목록에 없는'],
    [{ id: 'already-done', op: 'retry' }, 404, '목록에 없는'],
    [{ id: 'unpushed-commits', op: 'retry' }, 400, '맞지 않는 동작'],
    [{ id: 'mystery-test-package', op: 'done' }, 400, '맞지 않는 동작'],
    [{ id: 'paid-gen', op: 'done' }, 400, '맞지 않는 동작'],
    [{ id: 'paid-gen', op: 'decide' }, 400, '선택지 중 하나'],
    [{ id: 'paid-gen', op: 'decide', choice: '합격' }, 400, '선택지 중 하나'], // another item's option
    [{ id: 'paid-gen', op: 'decide', choice: 'defer' }, 400, '선택지 중 하나'], // the script takes no alias
    [{ id: 'unpushed-commits', op: 'done', choice: '보류' }, 400, '결정 항목에만'],
  ])('refuses %j with %i before the script runs', async (body, code, words) => {
    const r = await post(body);
    expect(r.status).toBe(code);
    expect(await err(r)).toContain(words);
    expect(calls).toEqual([]);
  });

  it('maps the exit code: 1 → 400, 2 → 409 전제 조건, 3 → 503 원본, other / a failed start → 500 — never the script output', async () => {
    next = { code: 1, stdout: 'error: unknown or resolved item id' };
    const bad = await post({ id: 'unpushed-commits', op: 'done' });
    expect(bad.status).toBe(400);
    expect(await err(bad)).not.toContain('resolved');
    next = { code: 2, stdout: 'error: test render and contact sheet required before owner review' };
    const pre = await post({ id: 'mystery-test-review', op: 'done' });
    expect(pre.status).toBe(409);
    expect(await err(pre)).toContain('전제 조건');
    next = { code: 3, stdout: `/home/alice/state.json token=${TOKEN}` };
    const src = await post({ id: 'unpushed-commits', op: 'done' });
    expect(src.status).toBe(503);
    const srcText = await src.text();
    expect(srcText).toContain('원본 상태 기록');
    expect(srcText).not.toMatch(/alice|token=/);
    next = { code: 9, stdout: 'boom' };
    const other = await post({ id: 'unpushed-commits', op: 'done' });
    expect(other.status).toBe(500);
    expect(await other.text()).not.toContain('boom');
    next = new Error('spawn /usr/bin/python3 ENOENT');
    const gone = await post({ id: 'unpushed-commits', op: 'done' });
    expect(gone.status).toBe(500);
    expect(await gone.text()).not.toContain('ENOENT');
  });

  it('re-reads status.json every time: a gone id is stale, a failed block (counts null) or broken file is 503', async () => {
    const keep = status;
    status = JSON.stringify({ ...STATUS, factory_blockers: { ...FACTORY, owner: [] } });
    expect((await post({ id: 'unpushed-commits', op: 'done' })).status).toBe(404);
    status = JSON.stringify({ ...STATUS, factory_blockers: FACTORY_FAILED });
    expect((await post({ id: 'unpushed-commits', op: 'done' })).status).toBe(503);
    status = JSON.stringify(STATUS);
    expect((await post({ id: 'unpushed-commits', op: 'done' })).status).toBe(503);
    status = '{ nope';
    expect((await post({ id: 'unpushed-commits', op: 'done' })).status).toBe(503);
    status = keep;
    expect(calls).toEqual([]);
  });
});

describe('factoryResultOf', () => {
  it('noop when the script says noop or the retry was already queued; ok otherwise', () => {
    expect(factoryResultOf('{"ok": true, "noop": true}')).toBe('noop');
    expect(factoryResultOf('{"ok": true, "noop": false, "already_queued": true}')).toBe('noop');
    expect(factoryResultOf('{"ok": true, "noop": false}')).toBe('ok');
    expect(factoryResultOf('garbage')).toBe('ok');
  });
});

describe('liveFactoryRunner (a stand-in script in a temp repo, never the real one)', () => {
  it('passes argv verbatim through execFile — no shell, minimal env — and maps exit codes', async () => {
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'fb-repo-'));
    await fs.mkdir(path.join(repo, 'scripts'));
    await fs.writeFile(path.join(repo, 'scripts', 'factory_blockers.py'), [
      'import json, os, sys',
      'a = sys.argv[1:]',
      'i = a[a.index("--id") + 1]',
      'print(json.dumps({"ok": True, "noop": False, "argv": a, "cwd": os.getcwd(), "env": sorted(os.environ)}))',
      'sys.exit(int(i.split("-")[1]) if i.startswith("code-") else 0)',
    ].join('\n'));
    const run = liveFactoryRunner({ home: os.tmpdir(), repo, timeoutMs: 10_000 });
    const tricky = '진행; touch /tmp/fb-pwned $(id)';
    const ok = await run({ id: 'paid-gen', op: 'decide', choice: tricky, by: 'msg:owner' });
    expect(ok.code).toBe(0);
    const out = JSON.parse(ok.stdout) as { argv: string[]; cwd: string; env: string[] };
    expect(out.argv).toEqual(['action', '--id', 'paid-gen', '--op', 'decide', '--choice', tricky, '--by', 'msg:owner']);
    expect(await fs.realpath(out.cwd)).toBe(await fs.realpath(repo));
    expect(out.env.filter((k) => !['LC_CTYPE'].includes(k))).toEqual(['HOME', 'LANG', 'PATH', 'PYTHONIOENCODING']);
    await expect(fs.stat('/tmp/fb-pwned')).rejects.toThrow();
    expect((await run({ id: 'code-2', op: 'done', by: 'msg:owner' })).code).toBe(2);
    expect((await run({ id: 'code-3', op: 'retry', by: 'msg:owner' })).code).toBe(3);
  });
});

describe('/api/hub/ctl/cards/act regrade routing', () => {
  it('sends the regrade button to the loop with the card key and run, answers 200 with the loop\'s words, and 503 without a loop', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'ctl-regrade-'));
    const csrf = csrfFor(TOKEN);
    const cookie = `deck_session=${cookieValueFor(TOKEN)}`;
    const seen: unknown[] = [];
    const make = async (loop: unknown) => {
      const root = path.join(home, '.msg');
      await fs.mkdir(path.join(root, 'approvals', 'pending'), { recursive: true });
      const controls = createControls({ root, home, token: TOKEN, modes: HUB_MODE_IDS, seats: () => [], approvals: createApprovals({ root }), tasks: createBotTasks({ root }), jobs: createJobs({ home, secrets: [TOKEN], pickClaude: async () => 'b', proc: async () => null, kill: () => undefined, spawnDetached: async () => { throw new Error('a regrade starts no job'); } }), ...(loop ? { loop: loop as never } : {}) });
      const index = new SessionIndex({ roots: rootsOf({ a: path.join(home, 'a'), b: path.join(home, 'b'), c: path.join(home, 'c') }), pinnedFile: path.join(home, 'p.json') });
      const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
      const server = http.createServer(createRequestHandler({ token: TOKEN, uiDir: home, usage, index, hub: { status: { status: async () => ({ host: 'h', generated_at: 'x', modes: [] }) }, controls } }));
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      return { server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
    };
    const press = (base: string) => fetch(`${base}/api/hub/ctl/cards/act`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes' }, body: JSON.stringify({ action: 'regrade', card: { key: 'stall:jobs:a', runId: 'jobs:a' } }) });
    const a = await make({ regrade: async (c: unknown) => { seen.push(c); return { pass: true, score: 80, grader: 'sonnet', say: '새 코드로 다시 채점: 80점 통과' }; } });
    try {
      const res = await press(a.base);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { say: string }).say).toContain('80점');
      expect(seen).toEqual([{ key: 'stall:jobs:a', runId: 'jobs:a' }]);
    } finally { a.server.close(); }
    const b = await make(null);
    try { expect((await press(b.base)).status).toBe(503); } finally { b.server.close(); await fs.rm(home, { recursive: true, force: true }); }
  });
});
