import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Account } from '../../shared/accounts';
import { AttachmentStore } from '../attachments/AttachmentStore';
import type { ServerMessage } from '../../shared/protocol';
import { StubEngine, failResult, okResult } from '../engine/StubEngine';
import type { CodexEngine, CodexTurnRequest } from '../engine/CodexEngine';
import type { GeminiTurnRequest } from '../engine/GeminiEngine';
import type { GeminiAccount, GrokAccount } from '../../shared/accounts';
import type { GrokTurnRequest } from '../engine/GrokEngine';
import type { EngineEvent, EngineResult } from '../engine/Engine';
import { chooseAutoModel } from '../routing/AutoModel';
import { readCooldownUntilMs, writeCooldown } from '../routing/cooldown';
import { COOLDOWN_MS } from '../engine/limitDetect';
import { hashInput } from '../audit';
import { CODEX_ARCHIVED_NOTICE } from '../sessions/CodexImports';
import { THREAD_LOCKED_MESSAGE } from '../../shared/handoff';
import { SessionIndex } from '../sessions/SessionIndex';
import { projectSlug } from '../sessions/slug';
import { UsageService } from '../usage/UsageService';
import { SessionStateStore, type ClaudeSessionState, type GrokSessionState } from './SessionState';
import { DEFAULT_EFFORT, DEFAULT_GROK_MODEL, GROK_CLI_ALIAS, type Effort, type GrokModel } from '../../shared/models';
import { FAST_FELL_BACK_NOTE, FAST_NOTE, FAST_OFF_NOTICE, fastTurn, GROK_MODE_NEXT_TURN_NOTICE, SHUTDOWN_ABORT, SHUTDOWN_ABORTED, TurnRunner, type AutoRouteSettings, type TurnRunnerDeps, type TurnSink } from './TurnRunner';
import { rootsOf, testRegistry } from '../../shared/accounts.testkit';

const NOW = Date.parse('2026-09-30T12:30:00Z');
const SID = '11111111-1111-4111-8111-111111111111';

function card(id: string, s: number, w: number, f: number, resetH: number) {
  const resetsAt = new Date(NOW + resetH * 3_600_000).toISOString();
  return { id, status: 'ok', fetchedAt: new Date(NOW - 10_000).toISOString(), rows: [
    { label: 'Session (5h)', used: s, resetsAt }, { label: 'Weekly (7d)', used: w, resetsAt }, { label: 'Fable (7d)', used: f, resetsAt } ] };
}

async function usageWith(a: [number, number, number], b: [number, number, number], c: [number, number, number]) {
  const state = { cards: [card('claude:main', ...a, 154), card('claude:second', ...b, 84), card('claude:third', ...c, 36)] };
  const u = new UsageService({ mode: 'usage-deck', accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => state }), now: () => new Date(NOW) });
  await u.pollOnce();
  return u;
}

type Ctx = { deps: TurnRunnerDeps; base: string; msgs: ServerMessage[]; sink: TurnSink; roots: Record<Account, string>; moves: unknown[] };

async function ctx(engine: StubEngine, over: Partial<TurnRunnerDeps> = {}, usage?: UsageService): Promise<Ctx> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-tr-'));
  const roots = { a: path.join(base, 'a'), b: path.join(base, 'b'), c: path.join(base, 'c') } as Record<Account, string>;
  for (const r of Object.values(roots)) await fs.mkdir(r, { recursive: true });
  const index = new SessionIndex({ roots: rootsOf(roots), pinnedFile: path.join(base, 'projects.json') });
  const store = new SessionStateStore(path.join(base, 'state.json'));
  await store.load();
  const moves: unknown[] = [];
  const deps: TurnRunnerDeps = {
    accounts: testRegistry(),
    engine,
    usage: usage ?? (await usageWith([13, 7, 0], [2, 3, 4], [0, 91, 27])),
    index,
    store,
    cooldownDir: path.join(base, 'cooldown'),
    protectedAccount: 'a',
    auditFile: path.join(base, 'audit.log'),
    projectsRoots: rootsOf(roots),
    codex: null,
    attachments: null,
    codexSessionsRoot: path.join(base, 'codex-sessions'),
    move: async (o) => { moves.push(o); return { ok: true, targetDir: path.join(o.targetProjectsRoot, path.basename(o.sourceProjectDir)), targetFile: '', copied: [] }; },
    now: () => NOW,
    maxRetries: 2,
    ...over,
  };
  const msgs: ServerMessage[] = [];
  const sink: TurnSink = { emit: (m) => msgs.push(m), askPermission: async () => 'once', askQuestion: async () => null, signal: new AbortController().signal };
  return { deps, base, msgs, sink, roots, moves };
}

async function seedSession(c: Ctx, account: Account, cwd = '/w/one') {
  const dir = path.join(c.roots[account]!, '-w-one');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${SID}.jsonl`), JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'seed' } }) + '\n');
  await c.deps.index.refresh();
  return dir;
}

const ok = (sid: string, extra: EngineEvent[] = []): EngineEvent[] => [{ kind: 'init', sessionId: sid, model: 'claude-opus-5-5' }, { kind: 'delta', text: 'ok' }, ...extra, okResult(sid)];

describe('TurnRunner', () => {
  let msgsOf: (c: Ctx, t: ServerMessage['type']) => ServerMessage[];
  beforeEach(() => { msgsOf = (c, t) => c.msgs.filter((m) => m.type === t); });

  it('new session: routes to the best account, streams, stores state, applies usage', async () => {
    const eng = new StubEngine(() => ok('new1', [{ kind: 'rate_limit', info: { status: 'allowed', fiveHour: { usedPct: 9, resetsAt: null }, weekly: { usedPct: 4, resetsAt: null } } }]));
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(eng.calls[0]).toMatchObject({ account: 'b', resumeSessionId: null, model: 'fable', cwd: '/w/new', prompt: 'hi' });
    expect(msgsOf(c, 'turn_started')[0]).toMatchObject({ turnId: 't1', account: 'b', model: 'fable', attempt: 0 });
    expect(msgsOf(c, 'delta')).toEqual([{ type: 'delta', turnId: 't1', sessionId: 'new1', cwd: '/w/new', text: 'ok' }]);
    const res = msgsOf(c, 'turn_result')[0];
    expect(res).toMatchObject({ type: 'turn_result', ok: true, sessionId: 'new1', text: 'ok', badge: { account: 'b', model: 'fable', usage: { outputTokens: 4 } } });
    expect(c.deps.store.get('new1')).toMatchObject({ account: 'b', cwd: '/w/new', lastTurnAtMs: NOW, projectDir: path.join(c.roots.b!, '-w-new') });
    expect(c.deps.usage.snapshot().accounts.b).toMatchObject({ fiveHour: null, weekly: { usedPct: 4 } }); // Claude has no 5h limit: the turn's value is dropped
  });

  it('자동 routing policy: balance by default, drain from the setting; one route log line; a good turn lifts a down card', async () => {
    // a (protected, a normal candidate): weekly 30; b: weekly 7 (resets in 84h); c: weekly 40 (resets in 36h)
    // → balance picks b (runner-up a), drain picks c, whose reset comes first. The 5h values on the cards count for nothing.
    const usage = await usageWith([13, 30, 0], [20, 7, 4], [0, 40, 27]);
    const lines: string[] = [];
    const eng = new StubEngine(() => ok('new1'));
    const c = await ctx(eng, { routeLog: (l) => lines.push(l) }, usage);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(eng.calls[0]).toMatchObject({ account: 'b' });
    expect(msgsOf(c, 'turn_started')[0]).toMatchObject({ reason: '새 세션 · 분산: 주간 B 93% 남음 > A 70% 남음' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^deck: route 새 세션 → B \(새 세션 · 분산: 주간 B 93% 남음 > A 70% 남음\) · 후보 /);
    const eng2 = new StubEngine(() => ok('new2'));
    const d = await ctx(eng2, { routingPolicy: () => 'drain' }, usage);
    await new TurnRunner(d.deps).run({ turnId: 't2', cwd: '/w/new', sessionId: null, text: 'hi' }, d.sink);
    expect(eng2.calls[0]).toMatchObject({ account: 'c' });
    // setup_needed card for b (down) — deck's own successful turn on b lifts it for routing.
    const down = new UsageService({ mode: 'usage-deck', accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [card('claude:main', 13, 7, 0, 154), { ...card('claude:second', 2, 3, 4, 84), status: 'setup_needed' }, card('claude:third', 0, 91, 27, 36)] }) }), now: () => new Date(NOW) });
    await down.pollOnce();
    expect(down.snapshot().accounts.b!.status).toBe('down');
    // Pinned to b, so the turn runs there even though routing would skip a down card.
    const e = await ctx(new StubEngine(() => ok('new3')), {}, down);
    await new TurnRunner(e.deps).run({ turnId: 't3', cwd: '/w/new', sessionId: null, text: 'hi', accountPin: 'b' }, e.sink);
    expect(msgsOf(e, 'turn_result')[0]).toMatchObject({ ok: true, badge: { account: 'b' } });
    // Routing now takes b; the UI still shows b's real setup_needed (down) status.
    expect(down.routingSnapshot().accounts.b).toMatchObject({ status: 'ok', weekly: { usedPct: 3 } });
    expect(down.snapshot().accounts.b!.status).toBe('down');
    // An unpinned new session now routes to b (lowest weekly among safe: a 7 protected, b 3, c weekly 91 ≥ 85).
    const eng4 = new StubEngine(() => ok('new4'));
    const f = await ctx(eng4, {}, down);
    await new TurnRunner(f.deps).run({ turnId: 't4', cwd: '/w/new', sessionId: null, text: 'hi' }, f.sink);
    expect(eng4.calls[0]).toMatchObject({ account: 'b' });
  });

  it('a pin at the Fable cap: a Fable turn goes where Fable has room and says so; with no such account it stays and warns', async () => {
    // a: Fable 85% (cap 80); b: Fable 3%; c: Fable 20% → the pinned Fable turn runs on b, as a Fable turn, pin kept.
    const roomy = await usageWith([20, 15, 85], [0, 2, 3], [13, 13, 20]);
    const eng = new StubEngine(() => ok('pinned1'));
    const c = await ctx(eng, {}, roomy);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', accountPin: 'a' }, c.sink);
    expect(eng.calls[0]).toMatchObject({ account: 'b', model: 'fable' });
    expect(msgsOf(c, 'turn_started')[0]).toMatchObject({ account: 'b', reason: expect.stringMatching(/^고정 A Fable 15% 남음 → /) });
    expect(msgsOf(c, 'turn_notice').map((m) => (m as { message: string }).message)).toEqual(['A 계정 Fable 15% 남음 · 20% 이하 제외 — 이번 턴은 B 로 (고정은 유지 · 계정 칩에서 풀면 매 턴 자동으로 고릅니다)']);
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ badge: { account: 'b' } });
    expect((msgsOf(c, 'turn_result')[0] as { badge: { pinned?: boolean } }).badge.pinned).toBeUndefined();
    expect(c.deps.store.get('pinned1')).toMatchObject({ account: 'b', accountPin: 'a' });

    // Nobody else has Fable room: the pin holds, the user is told why, and the model follows a's own Fable value (Opus).
    const capped = await usageWith([20, 15, 85], [0, 2, 88], [13, 13, 90]);
    const eng2 = new StubEngine(() => ok('pinned2'));
    const d = await ctx(eng2, {}, capped);
    await new TurnRunner(d.deps).run({ turnId: 't2', cwd: '/w/new', sessionId: null, text: 'hi', accountPin: 'a' }, d.sink);
    expect(eng2.calls[0]).toMatchObject({ account: 'a', model: 'opus' });
    expect(msgsOf(d, 'turn_notice').map((m) => (m as { message: string }).message)).toEqual(['A 계정 고정 · Fable 15% 남음 · 20% 이하 제외 — 대신 쓸 계정이 없어 그대로 A 로']);
    expect(msgsOf(d, 'turn_result')[0]).toMatchObject({ badge: { account: 'a', pinned: true, model: 'opus', modelNote: 'Fable 15% 남음 → Opus 로 대체' } });
  });

  it('new session in a symlinked cwd: projectDir comes from the CLI-reported (real) cwd', async () => {
    let c!: Ctx;
    const eng = new StubEngine(async (req) => {
      const real = await fs.realpath(req.cwd); // what the CLI does before slugging
      const dir = path.join(c.roots[req.account]!, projectSlug(real));
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'sym1.jsonl'), '{}\n');
      return [{ kind: 'init', sessionId: 'sym1', model: 'm', cwd: real }, okResult('sym1')];
    });
    c = await ctx(eng);
    const realParent = path.join(c.base, 'real');
    await fs.mkdir(path.join(realParent, 'proj'), { recursive: true });
    await fs.symlink(realParent, path.join(c.base, 'link'));
    const linked = path.join(c.base, 'link', 'proj');
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: linked, sessionId: null, text: 'hi' }, c.sink);
    const expected = path.join(c.roots.b!, projectSlug(await fs.realpath(linked)));
    expect(projectSlug(linked)).not.toBe(projectSlug(await fs.realpath(linked)));
    expect((c.deps.store.get('sym1') as ClaudeSessionState | null)?.projectDir).toBe(expected);
  });

  it('new session: when the slugged dir has no jsonl, the account root is searched for it', async () => {
    let c!: Ctx;
    const eng = new StubEngine(async (req) => {
      // e.g. the CLI spelled 작업 in NFD while we hold NFC — simulate with an unrelated dir name
      const dir = path.join(c.roots[req.account]!, '-somewhere-else');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'far1.jsonl'), '{}\n');
      return [{ kind: 'init', sessionId: 'far1', model: 'm' }, okResult('far1')];
    });
    c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect((c.deps.store.get('far1') as ClaudeSessionState | null)?.projectDir).toBe(path.join(c.roots.b!, '-somewhere-else'));
  });

  it('imported session on a (cold) moves to b, then resumes there', async () => {
    const eng = new StubEngine(() => ok(SID));
    const c = await ctx(eng, {}, await usageWith([13, 40, 0], [2, 3, 4], [0, 91, 27])); // weekly a 40 vs b 3: past the 25-point gap
    const srcDir = await seedSession(c, 'a');
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/one', sessionId: SID, text: 'go' }, c.sink);
    expect(c.moves).toEqual([{ sessionId: SID, sourceProjectDir: srcDir, targetProjectsRoot: c.roots.b }]);
    expect(eng.calls[0]).toMatchObject({ account: 'b', resumeSessionId: SID });
    expect(c.deps.store.get(SID)).toMatchObject({ account: 'b', projectDir: path.join(c.roots.b!, '-w-one') });
    expect(msgsOf(c, 'turn_started')[0]).toMatchObject({ reason: expect.stringContaining('캐시 식음') });
  });

  it('warm session stays; a failed move cancels the switch', async () => {
    const eng = new StubEngine(() => ok(SID));
    const c = await ctx(eng, {}, await usageWith([13, 40, 0], [2, 3, 4], [0, 91, 27]));
    const srcDir = await seedSession(c, 'a');
    await c.deps.store.set({ sessionId: SID, cwd: '/w/one', account: 'a', projectDir: srcDir, lastTurnAtMs: NOW - 60_000, justCompacted: false, defaultModel: 'opus' });
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/one', sessionId: SID, text: 'go' }, c.sink);
    expect(c.moves).toEqual([]);
    expect(eng.calls[0]?.account).toBe('a');

    const eng2 = new StubEngine(() => ok(SID));
    const c2 = await ctx(eng2, { move: async () => ({ ok: false, error: 'disk full' }) }, await usageWith([13, 40, 0], [2, 3, 4], [0, 91, 27]));
    const src2 = await seedSession(c2, 'a');
    await c2.deps.store.set({ sessionId: SID, cwd: '/w/one', account: 'a', projectDir: src2, lastTurnAtMs: null, justCompacted: false, defaultModel: 'opus' });
    await new TurnRunner(c2.deps).run({ turnId: 't', cwd: '/w/one', sessionId: SID, text: 'go' }, c2.sink);
    expect(eng2.calls[0]?.account).toBe('a');
    expect(msgsOf(c2, 'turn_notice')[0]).toMatchObject({ turnId: 't', message: expect.stringContaining('B 계정으로 옮기지 못해 A 계정에서 이어가요') });
    expect(msgsOf(c2, 'error')).toEqual([]);
    expect(msgsOf(c2, 'turn_result')[0]).toMatchObject({ ok: true, badge: { account: 'a' } });
  });

  it('an engine notice carrying a token-shaped string arrives redacted (review finding 1)', async () => {
    const eng = new StubEngine(() => ok('new2', [{ kind: 'notice', message: 'sk-ant-abc123def456ghi789jkl secret leaked' }]));
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    const notice = msgsOf(c, 'turn_notice')[0];
    expect(notice).toMatchObject({ type: 'turn_notice', turnId: 't' });
    expect((notice as { message: string }).message).not.toContain('sk-ant-abc123def456ghi789jkl');
    expect((notice as { message: string }).message).toContain('[redacted]');
  });

  it('a system event (hook feedback…) becomes turn_system on the running turn (redacted), not a user message', async () => {
    const eng = new StubEngine(() => ok('new3', [{ kind: 'system', source: 'Stop', label: 'Stop 훅이 이어서 진행시킴', text: 'Stop hook feedback:\nsk-ant-abc123def456ghi789jkl 계속' }]));
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    const hook = msgsOf(c, 'turn_system')[0];
    expect(hook).toMatchObject({ type: 'turn_system', turnId: 't', source: 'Stop', label: 'Stop 훅이 이어서 진행시킴' });
    expect((hook as { text: string }).text).toContain('[redacted]');
    expect((hook as { text: string }).text).not.toContain('sk-ant-abc123def456ghi789jkl');
  });

  it('a secret split across thinking deltas arrives redacted; held text is flushed before the reply, no empty chunks', async () => {
    const key = 'sk-ant-api03-AbCdEf0123456789_xyzQRST';
    for (let i = 1; i < key.length; i++) {
      const eng = new StubEngine(() => [
        { kind: 'init', sessionId: 'th1', model: 'm' },
        { kind: 'thinking', text: '' },
        { kind: 'thinking', text: `키는 ${key.slice(0, i)}` },
        { kind: 'progress', outputTokens: 3, phase: 'thinking' },
        { kind: 'thinking', text: `${key.slice(i)} 입니다` },
        { kind: 'delta', text: 'ok' },
        okResult('th1'),
      ]);
      const c = await ctx(eng);
      await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
      const th = msgsOf(c, 'thinking') as { text: string }[];
      expect(th[0]?.text).toBe('');
      expect(th.slice(1).every((m) => m.text !== '')).toBe(true);
      expect(th.map((m) => m.text).join('')).toBe('키는 [redacted] 입니다');
      const order = c.msgs.map((m) => m.type).filter((t) => t === 'thinking' || t === 'delta');
      expect(order.lastIndexOf('thinking')).toBeLessThan(order.indexOf('delta'));
    }
  });

  it('an engine stream that throws mid-thinking still delivers the held tail, redacted', async () => {
    const eng = new StubEngine(() => (async function* () {
      yield { kind: 'init', sessionId: 'th2', model: 'm' } as const;
      yield { kind: 'thinking', text: '' } as const;
      yield { kind: 'thinking', text: '마지막 생각 sk-ant-api03-AbCdEf0123456789_xyz' } as const;
      throw new Error('stream broke');
    })());
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink).catch(() => undefined);
    const th = (msgsOf(c, 'thinking') as { text: string }[]).map((m) => m.text);
    expect(th.join('')).toBe('마지막 생각 [redacted]');
    expect(th.join('')).not.toContain('AbCdEf');
  });

  it('limit on first account → cooldown, move, retry on next; auth failure likewise; third failure ends', async () => {
    const eng = new StubEngine((req, call) => {
      if (call === 0) return [{ kind: 'init', sessionId: 'n1', model: 'm' }, { kind: 'rate_limit', info: { status: 'rejected', fiveHour: null, weekly: null } }, failResult('limit', { sessionId: 'n1' })];
      if (call === 1) return [{ kind: 'init', sessionId: 'n1', model: 'm' }, failResult('Failed to authenticate. API Error: 401 OAuth access token has been revoked.', { sessionId: 'n1' })];
      return ok('n1');
    });
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    // b limited → a (protected, but the one account with room; c is at weekly 91) → a's auth fails → c.
    expect(eng.calls.map((r) => r.account)).toEqual(['b', 'a', 'c']);
    expect(readCooldownUntilMs(c.deps.cooldownDir, 'b', NOW)).toBe(NOW + 3_600_000);
    expect(readCooldownUntilMs(c.deps.cooldownDir, 'a', NOW)).toBe(NOW + 6 * 3_600_000);
    expect(msgsOf(c, 'turn_retry')).toMatchObject([{ fromAccount: 'b', toAccount: 'a', attempt: 1 }, { fromAccount: 'a', toAccount: 'c', attempt: 2 }]);
    expect(c.moves.map((m) => (m as { targetProjectsRoot: string }).targetProjectsRoot)).toEqual([c.roots.a, c.roots.c]);
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ ok: true, badge: { account: 'c' } });

    const eng3 = new StubEngine(() => [failResult('usage limit reached')]);
    const c3 = await ctx(eng3);
    await new TurnRunner(c3.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c3.sink);
    expect(eng3.calls).toHaveLength(3);
    expect(msgsOf(c3, 'turn_result')[0]).toMatchObject({ ok: false, errorText: expect.stringContaining('usage limit') });
  });

  it('errorText shown to the UI is truncated and has token-shaped strings redacted', async () => {
    const secret = 'sk-ant-oat01-' + 'Ab3'.repeat(20);
    const eng = new StubEngine(() => [failResult(`boom Authorization: Bearer ${secret}`, { stderr: `token=${'9f'.repeat(30)}\n` + 'y'.repeat(10_000) })]);
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    const r = msgsOf(c, 'turn_result')[0] as Extract<ServerMessage, { type: 'turn_result' }>;
    expect(r.errorText).toContain('boom');
    expect(r.errorText).not.toContain(secret);
    expect(r.errorText).not.toContain('9f'.repeat(30));
    expect(r.errorText).toContain('[redacted]');
    expect(r.errorText!.length).toBeLessThan(3000);
  });

  it('retry: when the move to the next account is refused, that account is skipped and the one after is used', async () => {
    const eng = new StubEngine((req) => (req.account === 'a' ? [failResult('API Error: 429 rate limit reached', { sessionId: SID })] : ok(SID)));
    const c = await ctx(eng, {
      move: async (o) => {
        if (o.targetProjectsRoot === c.roots.b) return { ok: false, error: 'target busy' };
        return { ok: true, targetDir: path.join(o.targetProjectsRoot, path.basename(o.sourceProjectDir)), targetFile: '', copied: [] };
      },
    });
    const srcDir = await seedSession(c, 'a');
    await c.deps.store.set({ sessionId: SID, cwd: '/w/one', account: 'a', projectDir: srcDir, lastTurnAtMs: NOW - 60_000, justCompacted: false, defaultModel: 'opus' });
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/one', sessionId: SID, text: 'go' }, c.sink);
    expect(eng.calls.map((r) => r.account)).toEqual(['a', 'c']);
    expect(msgsOf(c, 'turn_retry')).toMatchObject([{ fromAccount: 'a', toAccount: 'c', attempt: 1 }]);
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ ok: true, badge: { account: 'c' } });
    expect(c.deps.store.get(SID)).toMatchObject({ account: 'c' });
  });

  it('other failures do not retry', async () => {
    const eng = new StubEngine(() => [failResult('error_max_turns: too many')]);
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(eng.calls).toHaveLength(1);
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ ok: false });
    expect(msgsOf(c, 'turn_retry')).toEqual([]);
  });

  it('relays permission requests to the sink and audits them without the input', async () => {
    const eng = new StubEngine(async (req) => {
      const d = await req.onPermission({ toolName: 'Write', input: { file_path: '/secret', content: 'TOKEN=abc' }, toolUseId: 'tu1' });
      return ok('p1', [{ kind: 'delta', text: d }]);
    });
    const c = await ctx(eng);
    const asked: unknown[] = [];
    c.sink.askPermission = async (r) => { asked.push(r); return 'deny'; };
    await new TurnRunner(c.deps).run({ turnId: 't9', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(asked).toEqual([{ turnId: 't9', sessionId: null, cwd: '/w/new', toolName: 'Write', input: { file_path: '/secret', content: 'TOKEN=abc' }, toolUseId: 'tu1' }]);
    expect(msgsOf(c, 'delta').map((m) => (m as { text: string }).text)).toEqual(['ok', 'deny']);
    const audit = await fs.readFile(c.deps.auditFile, 'utf8');
    expect(audit).toContain('"toolName":"Write"');
    expect(audit).toContain('"decision":"deny"');
    expect(audit).not.toContain('TOKEN=abc');
  });

  it('총사령탑 commanderHop: the engine gets the hop and a gate audit callback that logs a hash only; without it, neither', async () => {
    const eng = new StubEngine(async (req) => {
      await req.onCommanderGate?.({ toolName: 'Bash', input: { command: 'curl -d SECRET=1 x' }, toolUseId: 'g1', decision: 'ask' });
      await req.onCommanderGate?.({ toolName: 'mcp__x__y', input: { body: 'SECRET=2' }, toolUseId: 'g2', decision: 'ask' });
      return ok('cmd1');
    });
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', commanderHop: 3 }, c.sink);
    expect(eng.calls[0]!.commanderHop).toBe(3);
    const lines = (await fs.readFile(c.deps.auditFile, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toEqual([
      { kind: 'commander_gate', ts: new Date(NOW).toISOString(), turnId: 't1', sessionId: null, hop: 3, toolName: 'Bash', decision: 'ask', inputSha256: hashInput('curl -d SECRET=1 x') },
      { kind: 'commander_gate', ts: new Date(NOW).toISOString(), turnId: 't1', sessionId: null, hop: 3, toolName: 'mcp__x__y', decision: 'ask', inputSha256: hashInput({ body: 'SECRET=2' }) },
    ]);
    expect(await fs.readFile(c.deps.auditFile, 'utf8')).not.toContain('SECRET');

    const plain = new StubEngine(() => ok('p0'));
    await new TurnRunner((await ctx(plain)).deps).run({ turnId: 't2', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(plain.calls[0]).not.toHaveProperty('commanderHop');
    expect(plain.calls[0]).not.toHaveProperty('onCommanderGate');
  });

  it('보안 #8: gate audit lines of a turn gated only by DECK_DEV_COMMANDER_GATE carry dev: true; a real commanderHop does not', async () => {
    const eng = new StubEngine(async (req) => {
      await req.onCommanderGate?.({ toolName: 'Bash', input: { command: 'ls' }, toolUseId: 'g1', decision: 'allow' });
      return ok('dv1');
    });
    const c = await ctx(eng, { devCommanderGate: true });
    await new TurnRunner(c.deps).run({ turnId: 'u', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    await new TurnRunner(c.deps).run({ turnId: 'a', cwd: '/w/new', sessionId: null, text: 'hi', commanderHop: 2 }, c.sink);
    const lines = (await fs.readFile(c.deps.auditFile, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => [l.turnId, l.hop, l.dev])).toEqual([['u', 1, true], ['a', 2, undefined]]);
  });

  it('재검토 #2: an edit on an automatic turn is stored; the next automatic turn (new process) starts with it; a person\'s turn clears it', async () => {
    const eng = new StubEngine(async (req, call) => {
      if (call === 0) await req.onCommanderEdit?.();
      return ok(SID);
    });
    const c = await ctx(eng);
    await seedSession(c, 'b');
    const st: ClaudeSessionState = { sessionId: SID, cwd: '/w/one', account: 'b', projectDir: path.join(c.roots.b!, '-w-one'), lastTurnAtMs: null, justCompacted: false, defaultModel: 'opus' };
    await c.deps.store.set(st);
    const run = (turnId: string, extra: { commanderHop?: number; retryHop?: number } = {}) => new TurnRunner(c.deps).run({ turnId, cwd: '/w/one', sessionId: SID, text: 'go', ...extra }, c.sink);
    await run('a1', { commanderHop: 1 });
    expect(eng.calls[0]).not.toHaveProperty('commanderEdited');
    expect(c.deps.store.get(SID)?.commanderEdited).toBe(true);
    await run('a2', { commanderHop: 2 });
    expect(eng.calls[1]!.commanderEdited).toBe(true);
    // deck's own retry of a turn is not a person's turn: the flag stays
    await run('r', { retryHop: 1 });
    expect(c.deps.store.get(SID)?.commanderEdited).toBe(true);
    await run('h');
    expect(eng.calls[3]).not.toHaveProperty('commanderEdited');
    expect(c.deps.store.get(SID)).not.toHaveProperty('commanderEdited');
    await run('a3', { commanderHop: 3 });
    expect(eng.calls[4]).not.toHaveProperty('commanderEdited');
  });

  it('재검토 #2: a new session edited on its first automatic turn (no state yet when the hook fires) is recorded once the turn stores it', async () => {
    const eng = new StubEngine(async (req) => { await req.onCommanderEdit?.(); return ok('born1'); });
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi', commanderHop: 1 }, c.sink);
    expect(c.deps.store.get('born1')?.commanderEdited).toBe(true);
  });

  it('재검토 2차 #3: an edit flag on another session in the same folder holds automatic turns there too; a person\'s turn in the folder clears it', async () => {
    const born = ['', 'born2', 'born3', '', ''];
    const eng = new StubEngine(async (_req, call) => ok(born[call] || SID));
    const c = await ctx(eng);
    await seedSession(c, 'b');
    await c.deps.store.set({ sessionId: SID, cwd: '/w/one', account: 'b', projectDir: path.join(c.roots.b!, '-w-one'), lastTurnAtMs: null, justCompacted: false, defaultModel: 'opus' });
    const OTHER = '22222222-2222-4222-8222-222222222222';
    // same folder, written differently (the comparison is by realpath / resolved path)
    await c.deps.store.set({ sessionId: OTHER, cwd: '/w/x/../one/', account: 'b', projectDir: path.join(c.roots.b!, '-w-one'), lastTurnAtMs: null, justCompacted: false, defaultModel: 'opus' });
    await c.deps.store.setCommanderEdited(OTHER, true);
    const run = (turnId: string, cwd: string, sessionId: string | null, commanderHop?: number) =>
      new TurnRunner(c.deps).run({ turnId, cwd, sessionId, text: 'go', ...(commanderHop ? { commanderHop } : {}) }, c.sink);
    await run('a1', '/w/one', SID, 1);
    expect(eng.calls[0]!.commanderEdited).toBe(true);
    await run('a2', '/w/one', null, 1);
    expect(eng.calls[1]!.commanderEdited).toBe(true);
    await run('a3', '/w/two', null, 1);
    expect(eng.calls[2]).not.toHaveProperty('commanderEdited');
    await run('h', '/w/one', SID);
    expect(eng.calls[3]).not.toHaveProperty('commanderEdited');
    expect(c.deps.store.get(OTHER)).not.toHaveProperty('commanderEdited');
    await run('a4', '/w/one', SID, 2);
    expect(eng.calls[4]).not.toHaveProperty('commanderEdited');
  });

  it('개발용 devCommanderGate: a user turn runs as hop 1 of the gate', async () => {
    const eng = new StubEngine(() => ok('d1'));
    const c = await ctx(eng, { devCommanderGate: true });
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(eng.calls[0]!.commanderHop).toBe(1);
    expect(typeof eng.calls[0]!.onCommanderGate).toBe('function');
  });

  it('a failing audit write does not lose the permission decision', async () => {
    const eng = new StubEngine(async (req) => ok('p2', [{ kind: 'delta', text: await req.onPermission({ toolName: 'Bash', input: { command: 'ls' }, toolUseId: 'tu', signal: new AbortController().signal }) }]));
    const c = await ctx(eng);
    await fs.mkdir(c.deps.auditFile, { recursive: true }); // appendFile on a directory → EISDIR
    c.sink.askPermission = async () => 'once';
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(msgsOf(c, 'delta').map((m) => (m as { text: string }).text)).toEqual(['ok', 'once']);
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ ok: true });
  });

  it('an already-aborted turn never reaches the engine', async () => {
    const eng = new StubEngine(() => ok('x'));
    const c = await ctx(eng);
    const ac = new AbortController();
    ac.abort();
    c.sink.signal = ac.signal;
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(eng.calls).toHaveLength(0);
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ ok: false, errorText: expect.stringContaining('중단') });
  });

  it('allow-for-session on turn 1 pre-allows the same scoped action on turn 2; a different command still prompts', async () => {
    const ruleOf = (cmd: string) => `Bash(${cmd})`;
    // Emulates the CLI: prompt unless a pre-allowed rule matches this exact command.
    const eng = new StubEngine(async (req) => {
      const cmd = req.prompt;
      let d = 'preallowed';
      if (!(req.allowRules ?? []).includes(ruleOf(cmd))) {
        d = await req.onPermission({ toolName: 'Bash', input: { command: cmd }, toolUseId: 'tu', suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: cmd }], behavior: 'allow', destination: 'session' }] });
      }
      return ok('perm1', [{ kind: 'delta', text: d }]);
    });
    const c = await ctx(eng);
    const asked: string[] = [];
    c.sink.askPermission = async (r) => { asked.push(String(r.input.command)); return 'session'; };
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'git status' }, c.sink);
    expect((c.deps.store.get('perm1') as ClaudeSessionState | null)?.allowRules).toEqual(['Bash(git status)']);
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: 'perm1', text: 'git status' }, c.sink);
    expect(asked).toEqual(['git status']);
    expect(eng.calls[1]?.allowRules).toEqual(['Bash(git status)']);
    await runner.run({ turnId: 't3', cwd: '/w/new', sessionId: 'perm1', text: 'rm -rf build' }, c.sink);
    expect(asked).toEqual(['git status', 'rm -rf build']);
  });

  it('once, deny, or a suppressed session allow store nothing', async () => {
    const eng = new StubEngine(async (req) => {
      await req.onPermission({ toolName: 'Bash', input: { command: 'x' }, toolUseId: 'tu', suppressAlwaysAllowRule: true, suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' }] });
      return ok('perm2');
    });
    const c = await ctx(eng);
    c.sink.askPermission = async () => 'session';
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'x' }, c.sink);
    expect((c.deps.store.get('perm2') as ClaudeSessionState | null)?.allowRules ?? []).toEqual([]);
  });

  // Real CLI suggestion shapes (captured on account b with deck's buildOptions).
  const REAL_WRITE = [{ type: 'setMode' as const, mode: 'acceptEdits' as const, destination: 'session' as const }];
  const realBash = (cmd: string) => [
    { type: 'addRules' as const, rules: [{ toolName: 'Bash', ruleContent: cmd }], behavior: 'allow' as const, destination: 'localSettings' as const },
    { type: 'addDirectories' as const, directories: ['/w/new/sub'], destination: 'session' as const },
    { type: 'setMode' as const, mode: 'acceptEdits' as const, destination: 'session' as const },
  ];

  it('Write → 이 세션 (real setMode suggestion): stored as mode acceptEdits, later turns run in acceptEdits and do not prompt', async () => {
    // Emulates the CLI: Write prompts unless the session runs in acceptEdits.
    const eng = new StubEngine(async (req) => {
      if (req.permissionMode !== 'acceptEdits') await req.onPermission({ toolName: 'Write', input: { file_path: '/w/new/p.txt' }, toolUseId: 'tu', suggestions: REAL_WRITE });
      return ok('permW');
    });
    const c = await ctx(eng);
    let asked = 0;
    c.sink.askPermission = async () => { asked++; return 'session'; };
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'write' }, c.sink);
    expect(eng.calls[0]?.permissionMode).toBeUndefined();
    expect(c.deps.store.get('permW')).toMatchObject({ mode: 'acceptEdits' });
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: 'permW', text: 'write' }, c.sink);
    expect(eng.calls[1]?.permissionMode).toBe('acceptEdits');
    expect(asked).toBe(1);
  });

  it('Bash → 이 세션 (real addRules localSettings + addDirectories + setMode): rule, directory and mode are kept for later turns', async () => {
    let n = 0;
    const eng = new StubEngine(async (req) => {
      if (n++ === 0) await req.onPermission({ toolName: 'Bash', input: { command: 'touch s3.txt' }, toolUseId: 'tu', suggestions: realBash('touch s3.txt') });
      return ok('permB');
    });
    const c = await ctx(eng);
    c.sink.askPermission = async () => 'session';
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'x' }, c.sink);
    expect(c.deps.store.get('permB')).toMatchObject({ allowRules: ['Bash(touch s3.txt)'], allowDirs: ['/w/new/sub'], mode: 'acceptEdits' });
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: 'permB', text: 'x' }, c.sink);
    expect(eng.calls[1]).toMatchObject({ allowRules: ['Bash(touch s3.txt)'], allowDirs: ['/w/new/sub'], permissionMode: 'acceptEdits' });
  });

  it('bypassPermissions and unknown suggestion kinds are never persisted', async () => {
    const eng = new StubEngine(async (req) => {
      await req.onPermission({ toolName: 'Bash', input: { command: 'x' }, toolUseId: 'tu', suggestions: [
        { type: 'setMode', mode: 'bypassPermissions', destination: 'session' },
        { type: 'removeDirectories', directories: ['/'], destination: 'session' },
        { type: 'somethingNew', destination: 'userSettings' } as never,
      ] });
      return ok('permX');
    });
    const c = await ctx(eng);
    c.sink.askPermission = async () => 'session';
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'x' }, c.sink);
    const st = c.deps.store.get('permX') as ClaudeSessionState | null;
    expect(st?.mode).toBe('default');
    expect(st?.allowRules).toBeUndefined();
    expect(st?.allowDirs).toBeUndefined();
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: 'permX', text: 'x' }, c.sink);
    expect(eng.calls[1]?.permissionMode).toBeUndefined();
  });

  it('fable with no account having room is downgraded to opus with a note', async () => {
    const eng = new StubEngine(() => ok('f1'));
    const c = await ctx(eng, {}, await usageWith([13, 7, 85], [2, 3, 90], [0, 50, 80]));
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi', model: 'fable' }, c.sink);
    expect(eng.calls[0]?.model).toBe('opus');
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ badge: { model: 'opus', modelNote: expect.stringContaining('Fable') } });
  });

  it('a turn cut by the server shutting down says so (not 중단됨, which the UI hides) — mid-run and before its first attempt', async () => {
    const ac = new AbortController();
    const eng = new StubEngine(() => { ac.abort(SHUTDOWN_ABORT); return [{ kind: 'init', sessionId: 'y1', model: 'm' }, failResult('Claude Code process aborted by user', { sessionId: 'y1' })]; });
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, { ...c.sink, signal: ac.signal });
    expect(msgsOf(c, 'turn_result')).toMatchObject([{ ok: false, errorText: SHUTDOWN_ABORTED }]);
    const ac2 = new AbortController();
    ac2.abort(SHUTDOWN_ABORT);
    const eng2 = new StubEngine(() => ok('y2'));
    const c2 = await ctx(eng2);
    await new TurnRunner(c2.deps).run({ turnId: 't2', cwd: '/w/new', sessionId: null, text: 'hi' }, { ...c2.sink, signal: ac2.signal });
    expect(eng2.calls).toHaveLength(0);
    expect(msgsOf(c2, 'turn_result')).toMatchObject([{ ok: false, errorText: SHUTDOWN_ABORTED }]);
    expect(SHUTDOWN_ABORTED).not.toBe('중단됨');
  });

  it('a turn the user stopped reports 중단됨 (no SDK text, no stderr tail); a real failure keeps its error', async () => {
    const ac = new AbortController();
    const eng = new StubEngine(() => { ac.abort(); return [{ kind: 'init', sessionId: 'x1', model: 'm' }, failResult('Claude Code process aborted by user', { sessionId: 'x1', stderr: 'at Query.readMessages (sdk.mjs:1)\nError: aborted' })]; });
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, { ...c.sink, signal: ac.signal });
    expect(msgsOf(c, 'turn_result')).toMatchObject([{ ok: false, errorText: '중단됨' }]);
    const eng2 = new StubEngine(() => [{ kind: 'init', sessionId: 'x2', model: 'm' }, failResult('boom', { sessionId: 'x2' })]);
    const c2 = await ctx(eng2);
    await new TurnRunner(c2.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c2.sink);
    expect(msgsOf(c2, 'turn_result')).toMatchObject([{ ok: false, errorText: 'boom' }]);
  });

  it('default model: a new session with no model runs on Fable; Fable ≥80% everywhere → Opus, never a failure', async () => {
    const eng = new StubEngine(() => ok('d1'));
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(eng.calls[0]?.model).toBe('fable');
    expect(c.deps.store.get('d1')).toMatchObject({ defaultModel: 'fable' });
    const eng2 = new StubEngine(() => ok('d2'));
    const c2 = await ctx(eng2, {}, await usageWith([13, 7, 85], [2, 3, 90], [0, 50, 80]));
    await new TurnRunner(c2.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c2.sink);
    expect(eng2.calls[0]?.model).toBe('opus');
    expect(msgsOf(c2, 'turn_result')[0]).toMatchObject({ ok: true, badge: { model: 'opus', modelNote: expect.stringContaining('Fable') } });
    // The router still picked a usable account (not the protected one) though no account is Fable-eligible.
    expect(eng2.calls[0]?.account).toBe('b');
  });

  it('a session deck did not start (index only) defaults to Fable, like a new one', async () => {
    const eng = new StubEngine(() => ok(SID));
    const c = await ctx(eng);
    await seedSession(c, 'b');
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/one', sessionId: SID, text: 'hi' }, c.sink);
    expect(eng.calls[0]?.model).toBe('fable');
    expect(c.deps.store.get(SID)).toMatchObject({ defaultModel: 'fable' });
  });

  it('the picker\'s model sticks: a send with a model makes it the session\'s default; 자동 later keeps it', async () => {
    const eng = new StubEngine(() => ok(SID));
    const c = await ctx(eng);
    const srcDir = await seedSession(c, 'b');
    await c.deps.store.set({ sessionId: SID, cwd: '/w/one', account: 'b', projectDir: srcDir, lastTurnAtMs: null, justCompacted: false, defaultModel: 'opus' });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/one', sessionId: SID, text: 'hi', model: 'fable' }, c.sink);
    expect(eng.calls[0]?.model).toBe('fable');
    expect(c.deps.store.get(SID)).toMatchObject({ defaultModel: 'fable' });
    // Other panes and devices learn the new default from turn_started.
    expect(msgsOf(c, 'turn_started')[0]).toMatchObject({ model: 'fable', sessionModel: 'fable' });
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w/one', sessionId: SID, text: 'hi', model: 'auto' }, c.sink);
    expect(eng.calls[1]?.model).toBe('fable');
    expect(c.deps.store.get(SID)).toMatchObject({ defaultModel: 'fable' });
  });

  it('a Fable pick downgraded for one turn (Fable ≥80%) still sticks as Fable', async () => {
    const eng = new StubEngine(() => ok(SID));
    const c = await ctx(eng, {}, await usageWith([13, 7, 85], [2, 3, 90], [0, 50, 80]));
    const srcDir = await seedSession(c, 'b');
    await c.deps.store.set({ sessionId: SID, cwd: '/w/one', account: 'b', projectDir: srcDir, lastTurnAtMs: null, justCompacted: false, defaultModel: 'opus' });
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/one', sessionId: SID, text: 'hi', model: 'fable' }, c.sink);
    expect(eng.calls[0]?.model).toBe('opus');
    expect(c.deps.store.get(SID)).toMatchObject({ defaultModel: 'fable' });
  });

  it('a send without a model runs on the session\'s stored default (the pane picked none)', async () => {
    const eng = new StubEngine(() => ok(SID));
    const c = await ctx(eng);
    const srcDir = await seedSession(c, 'b');
    await c.deps.store.set({ sessionId: SID, cwd: '/w/one', account: 'b', projectDir: srcDir, lastTurnAtMs: null, justCompacted: false, defaultModel: 'sonnet' });
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/one', sessionId: SID, text: 'hi' }, c.sink);
    expect(eng.calls[0]?.model).toBe('sonnet');
  });

  it('audits every tool call once with its decision source (rule / user / auto)', async () => {
    const eng = new StubEngine(async (req) => {
      await req.onToolAudit?.({ toolName: 'Read', input: { file_path: '/x', secret: 'TOKEN=abc' }, toolUseId: 'r1', decision: 'allow', source: 'cli' });
      await req.onToolAudit?.({ toolName: 'Bash', input: { command: 'rm' }, toolUseId: 'r2', decision: 'deny', source: 'rule' });
      await req.onPermission({ toolName: 'Write', input: { file_path: '/y' }, toolUseId: 'u1' });
      return ok('au1');
    });
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 'tA', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    const raw = await fs.readFile(c.deps.auditFile, 'utf8');
    expect(raw).not.toContain('TOKEN=abc');
    const lines = raw.trim().split('\n').map((l) => JSON.parse(l) as { toolName: string; decision: string; source: string; turnId: string });
    expect(lines.map((l) => [l.toolName, l.decision, l.source, l.turnId])).toEqual([['Read', 'allow', 'cli', 'tA'], ['Bash', 'deny', 'rule', 'tA'], ['Write', 'once', 'user', 'tA']]);
  });

  it('effort travels to the Claude engine and survives a Fable → Opus downgrade; absent → no effort', async () => {
    const eng = new StubEngine(() => ok('e1'));
    const c = await ctx(eng, {}, await usageWith([13, 7, 85], [2, 3, 90], [0, 50, 80]));
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi', model: 'fable', effort: 'xhigh' }, c.sink);
    expect(eng.calls[0]).toMatchObject({ model: 'opus', effort: 'xhigh' });
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: null, text: 'hi', model: 'sonnet' }, c.sink);
    expect(eng.calls[1]).not.toHaveProperty('effort');
  });

  it('자동: the first turn picks the model and effort from the prompt; later 자동 turns keep the session model', async () => {
    const eng = new StubEngine(() => ok('auto1'));
    const c = await ctx(eng);
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: '이 함수 이름 뭐야?', model: 'auto' }, c.sink);
    expect(eng.calls[0]).toMatchObject({ model: 'fable', effort: 'high' });
    expect(msgsOf(c, 'turn_started')[0]).toMatchObject({ model: 'fable', reason: expect.stringMatching(/^자동 → Fable 5\.2 · 짧은 조회/) });
    expect(c.deps.store.get('auto1')).toMatchObject({ defaultModel: 'fable' });
    // A later 자동 turn with a "hard" prompt does not switch models mid-session.
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: 'auto1', text: '보안 취약점 검토해줘', model: 'auto' }, c.sink);
    expect(eng.calls[1]).toMatchObject({ model: 'fable', effort: 'high' });
    // An explicit effort wins over the automatic one.
    await runner.run({ turnId: 't3', cwd: '/w/new', sessionId: null, text: '버그 고쳐줘', model: 'auto', effort: 'low' }, c.sink);
    expect(eng.calls[2]).toMatchObject({ model: 'fable', effort: 'low' });
  });

  it('unknown session id → error, no engine call', async () => {
    const eng = new StubEngine(() => ok('x'));
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w', sessionId: 'nope', text: 'hi' }, c.sink);
    expect(eng.calls).toHaveLength(0);
    expect(msgsOf(c, 'error')[0]).toMatchObject({ turnId: 't', message: expect.stringContaining('세션') });
  });
});

function fakeCodex(events: EngineEvent[] | ((req: CodexTurnRequest) => EngineEvent[])): { engine: Pick<CodexEngine, 'runTurn'>; calls: CodexTurnRequest[] } {
  const calls: CodexTurnRequest[] = [];
  return { calls, engine: { async *runTurn(req) { calls.push(req); for (const e of typeof events === 'function' ? events(req) : events) yield e; } } };
}

const codexOk = (tid: string, text = 'ok'): EngineEvent[] => [
  { kind: 'init', sessionId: tid, model: 'gpt-6-sol' },
  { kind: 'notice', message: '`[features].codex_hooks` is deprecated.' },
  { kind: 'delta', text },
  { kind: 'result', sessionId: tid, ok: true, text, usage: { inputTokens: 15447, outputTokens: 5, cacheReadTokens: 11264, cacheCreationTokens: 0 }, errorText: null, stderr: null, errorKind: null, terminalReason: 'completed' },
];

async function usageWithGpt(gptWeekly: number | null) {
  const cards: unknown[] = [card('claude:main', 13, 70, 0, 154), card('claude:second', 2, 60, 4, 84), card('claude:third', 0, 91, 27, 36)];
  if (gptWeekly !== null) cards.push({ id: 'codex', status: 'ok', fetchedAt: new Date(NOW - 10_000).toISOString(), rows: [{ label: 'Weekly (7d)', used: gptWeekly }] });
  const u = new UsageService({ mode: 'usage-deck', accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards }) }), now: () => new Date(NOW) });
  await u.pollOnce();
  return u;
}

describe('TurnRunner: Codex sessions (D2–D5)', () => {
  it('a concurrent newer quota failure survives an earlier-started successful Codex turn', async () => {
    let release!: () => void;
    let started!: () => void;
    const waiting = new Promise<void>(r => { release = r; });
    const began = new Promise<void>(r => { started = r; });
    const codex: NonNullable<TurnRunnerDeps['codex']> = { async *runTurn(req) {
      if (req.prompt === 'slow-success') { started(); await waiting; yield* codexOk('slow'); }
      else { yield { kind: 'init', sessionId: 'limited', model: 'gpt-6-sol' }; yield failResult('usage limit reached', { sessionId: 'limited' }); }
    } };
    const c = await ctx(new StubEngine(async () => []), { codex, findRollout: async () => null });
    const runner = new TurnRunner(c.deps);
    const slow = runner.run({ turnId: 'slow', cwd: '/w', sessionId: null, text: 'slow-success', engine: 'codex' }, c.sink);
    await began;
    await runner.run({ turnId: 'limited', cwd: '/w', sessionId: null, text: 'limited', engine: 'codex' }, c.sink);
    release(); await slow;
    expect(runner.gptCooldownUntilMs()).toBe(NOW + 60 * 60_000);
  });

  it('successful Codex clears a prior cooldown without re-dating/reimporting old exhausted rollout', async () => {
    let failed = true;
    const codex = fakeCodex(() => failed ? [{ kind: 'init', sessionId: 'quota-test', model: 'gpt-6-sol' }, failResult('usage limit reached', { sessionId: 'quota-test' })] : codexOk('quota-test'));
    const u = await usageWithGpt(100);
    const oldAt = NOW - 60_000;
    const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => '/fake/rollout', readRateLimits: async () => ({ windows: { weekly: { usedPct: 100, resetsAt: null } }, atMs: oldAt }) }, u);
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 'failure', cwd: '/w', sessionId: null, text: 'x', engine: 'codex' }, c.sink);
    expect(runner.gptCooldownUntilMs()).toBe(NOW + 60 * 60_000);
    failed = false;
    await runner.run({ turnId: 'success', cwd: '/w', sessionId: null, text: 'x', engine: 'codex' }, c.sink);
    expect(runner.gptCooldownUntilMs()).toBeNull();
    expect(u.snapshot().gpt?.weekly).toBeNull();
    await u.pollOnce();
    expect(u.snapshot().gpt?.weekly).toBeNull();
  });

  it('engine codex: runs the codex engine sandboxed, stores a codex state with the rollout file, corrects GPT usage, badge says gpt', async () => {
    const codex = fakeCodex(codexOk('tid-1'));
    const c = await ctx(new StubEngine(async () => []), {
      codex: codex.engine,
      findRollout: async (root, tid) => path.join(root, '2026/09/30', `rollout-x-${tid}.jsonl`),
      readRateLimits: async () => ({ windows: { weekly: { usedPct: 40, resetsAt: null } }, atMs: NOW }),
    }, await usageWithGpt(null));
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'hello codex\nsecond line', engine: 'codex', sandbox: 'workspace-write' }, c.sink);
    expect(codex.calls[0]).toMatchObject({ cwd: '/w', resumeThreadId: null, model: 'gpt-6-sol', sandbox: 'workspace-write', prompt: 'hello codex\nsecond line' });
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'gpt', engine: 'codex', model: 'gpt-6-sol', reason: 'GPT 지정', sessionId: null });
    expect(c.msgs.find((m) => m.type === 'turn_notice')).toMatchObject({ sessionId: 'tid-1', message: expect.stringContaining('deprecated') });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, text: 'ok', sessionId: 'tid-1', badge: { account: 'gpt', model: 'gpt-6-sol', usage: { cacheReadTokens: 11264 } } });
    const st = c.deps.store.get('tid-1');
    expect(st).toMatchObject({ engine: 'codex', cwd: '/w', sandbox: 'workspace-write', defaultModel: 'gpt-6-sol', title: 'hello codex', rolloutFile: path.join(c.deps.codexSessionsRoot, '2026/09/30', 'rollout-x-tid-1.jsonl'), lastTurnAtMs: NOW });
    expect(c.deps.usage.snapshot().gpt?.weekly?.usedPct).toBe(40);
    expect(c.deps.store.codexEntries()[0]).toMatchObject({ sessionId: 'tid-1', account: 'gpt', title: 'hello codex' });
    expect((c.deps.engine as StubEngine).calls).toHaveLength(0);
  });

  it('a new codex thread is recorded at init, so its `codex exec` rollout never shows as an import mid-turn', async () => {
    const tid = '01a0f2d3-0000-7c92-aeea-0000000000f1';
    const c = await ctx(new StubEngine(async () => []), { findRollout: async () => null, readRateLimits: async () => null });
    const work = path.join(c.base, 'work');
    const root = path.join(c.base, 'codex-root');
    await fs.mkdir(work);
    await fs.mkdir(path.join(root, '2026', '10', '04'), { recursive: true });
    // What `codex exec --json` writes while deck's first turn runs.
    await fs.writeFile(path.join(root, '2026', '10', '04', `rollout-2026-10-04T00-00-00-${tid}.jsonl`),
      [{ type: 'session_meta', payload: { id: tid, cwd: work, originator: 'codex_exec', source: 'exec', thread_source: 'user' } }, { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi deck' }] } }].map((l) => JSON.stringify(l)).join('\n') + '\n');
    const index = new SessionIndex({ roots: rootsOf(c.roots), pinnedFile: path.join(c.base, 'p2.json'), codexRoot: root });
    let midTurn: { sessionId: string; imported?: boolean; codexExec?: boolean }[] = [];
    c.deps.codex = {
      async *runTurn() {
        yield { kind: 'init', sessionId: tid, model: 'gpt-6-sol' };
        await index.refresh();
        midTurn = index.projects(c.deps.store.codexEntries()).flatMap((p) => p.sessions).filter((e) => e.sessionId === tid);
        yield* codexOk(tid).slice(1);
      },
    };
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: work, sessionId: null, text: 'hi deck', engine: 'codex' }, c.sink);
    expect(midTurn).toHaveLength(1);
    expect(midTurn[0]?.imported).toBeUndefined();
    expect(midTurn[0]?.codexExec).toBeUndefined();
    expect(c.deps.store.get(tid)).toMatchObject({ engine: 'codex', cwd: work, title: 'hi deck', createdAtMs: NOW, lastTurnAtMs: NOW });
  });

  it('a deck Codex thread that Codex has since archived is refused (view only); nothing is spawned', async () => {
    const tid = '01a0f2d3-0000-7c92-aeea-0000000000f2';
    const codex = fakeCodex((req) => codexOk(req.resumeThreadId ?? 'x'));
    const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => null });
    const work = path.join(c.base, 'work');
    const arch = path.join(c.base, 'archived_sessions');
    await fs.mkdir(work);
    await fs.mkdir(arch);
    await fs.writeFile(path.join(arch, `rollout-2026-10-04T00-00-00-${tid}.jsonl`), [{ type: 'session_meta', payload: { id: tid, cwd: work, originator: 'codex_exec', source: 'exec', thread_source: 'user' } }].map((l) => JSON.stringify(l)).join('\n') + '\n');
    c.deps.index = new SessionIndex({ roots: rootsOf(c.roots), pinnedFile: path.join(c.base, 'p2.json'), codexRoot: path.join(c.base, 'codex-root'), codexArchivedRoot: arch });
    await c.deps.index.refresh();
    await c.deps.store.set({ engine: 'codex', sessionId: tid, cwd: work, lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gpt-6-sol', sandbox: 'read-only', rolloutFile: path.join(c.base, 'codex-root', 'gone.jsonl'), createdAtMs: 1 });
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: work, sessionId: tid, text: 'again' }, c.sink);
    expect(c.msgs).toEqual([expect.objectContaining({ type: 'error', message: CODEX_ARCHIVED_NOTICE })]);
    expect(codex.calls).toHaveLength(0);
  });

  it('resuming a codex session honours a per-turn Codex model; the badge shows it; the stored default is unchanged', async () => {
    const codex = fakeCodex((req) => codexOk(req.resumeThreadId ?? 'x'));
    const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => null });
    await c.deps.store.set({ engine: 'codex', sessionId: 'tid-2', cwd: '/w2', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gpt-6-astra', sandbox: 'read-only', rolloutFile: null, createdAtMs: 1 });
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w2', sessionId: 'tid-2', text: 'again', model: 'gpt-6-sol' }, c.sink);
    expect(codex.calls[0]).toMatchObject({ resumeThreadId: 'tid-2', model: 'gpt-6-sol', sandbox: 'read-only' });
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ model: 'gpt-6-sol' });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, badge: { account: 'gpt', model: 'gpt-6-sol' } });
    expect(c.deps.store.get('tid-2')).toMatchObject({ defaultModel: 'gpt-6-astra' });
  });

  it('a thread the desktop app holds: turn_result carries errorCode thread_locked; any other failure carries none', async () => {
    const fail = (tid: string, errorKind: string | null, errorText: string): EngineEvent[] => [
      { kind: 'result', sessionId: tid, ok: false, text: '', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }, errorText, stderr: null, errorKind, terminalReason: null },
    ];
    for (const [kind, text, code] of [['thread_locked', THREAD_LOCKED_MESSAGE, 'thread_locked'], [null, 'boom', undefined]] as const) {
      const codex = fakeCodex((req) => fail(req.resumeThreadId ?? 'x', kind, text));
      const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => null });
      await c.deps.store.set({ engine: 'codex', sessionId: 'tid-2', cwd: '/w2', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gpt-6-astra', sandbox: 'read-only', rolloutFile: null, createdAtMs: 1 });
      await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w2', sessionId: 'tid-2', text: 'again' }, c.sink);
      const res = c.msgs.find((m) => m.type === 'turn_result');
      expect(res).toMatchObject({ ok: false, errorText: expect.stringContaining(text) });
      expect(res && 'errorCode' in res ? res.errorCode : undefined).toBe(code);
    }
  });

  it('a per-turn effort reaches the codex engine', async () => {
    const codex = fakeCodex((req) => codexOk(req.resumeThreadId ?? 'x'));
    const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => null });
    await c.deps.store.set({ engine: 'codex', sessionId: 'tid-2', cwd: '/w2', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gpt-6-astra', sandbox: 'read-only', rolloutFile: null, createdAtMs: 1 });
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w2', sessionId: 'tid-2', text: 'again', model: 'gpt-6-sol', effort: 'high' }, c.sink);
    expect(codex.calls[0]).toMatchObject({ model: 'gpt-6-sol', effort: 'high' });
  });

  it('resuming a codex session keeps its engine, model and sandbox; the sent sandbox and a non-Codex model are ignored', async () => {
    const codex = fakeCodex((req) => codexOk(req.resumeThreadId ?? 'x'));
    const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => null });
    await c.deps.store.set({ engine: 'codex', sessionId: 'tid-2', cwd: '/w2', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gpt-6-astra', sandbox: 'read-only', rolloutFile: null, createdAtMs: 1 });
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/other', sessionId: 'tid-2', text: 'again', sandbox: 'workspace-write', model: 'opus', engine: 'claude' }, c.sink);
    expect(codex.calls[0]).toMatchObject({ cwd: '/w2', resumeThreadId: 'tid-2', model: 'gpt-6-astra', sandbox: 'read-only' });
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'gpt', reason: 'GPT 세션', sessionId: 'tid-2' });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, sessionId: 'tid-2' });
  });

  it('weekly 100% with credits: an explicit GPT turn still runs and sets no cooldown; auto stays on Claude', async () => {
    const codex = fakeCodex(codexOk('tid-cr'));
    const u = await usageWithGpt(100);
    u.applyTurn('gpt', { weekly: { usedPct: 100, resetsAt: null }, credits: { hasCredits: true, unlimited: false, balance: 49563.32 } });
    const c = await ctx(new StubEngine(async () => [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)]), {
      codex: codex.engine, findRollout: async () => null,
    }, u);
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 'tc1', cwd: '/w', sessionId: null, text: 'x', engine: 'codex' }, c.sink);
    expect(codex.calls).toHaveLength(1);
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'gpt', reason: 'GPT 지정' });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true });
    expect(runner.gptCooldownUntilMs()).toBeNull();
    c.msgs.length = 0;
    await runner.run({ turnId: 'tc2', cwd: '/w', sessionId: null, text: 'y', engine: 'auto' }, c.sink);
    expect(codex.calls).toHaveLength(1);
    // 자동 분배: GPT at 100 % is blocked, so the turn stays on Claude (the badge names the pick, not every engine's state).
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ engine: 'claude', reason: expect.stringMatching(/^자동 · .* → Claude /) });
  });

  it('a Codex turn.failed JSON blob with status 429 / usage_limit_reached sets the GPT cooldown', async () => {
    const blob = '{"type":"error","status":429,"error":{"type":"usage_limit_reached","message":"The usage limit has been reached","resets_in_seconds":3600}}';
    const codex = fakeCodex([{ kind: 'init', sessionId: 'tid-9', model: 'gpt-6-sol' }, failResult(blob, { sessionId: 'tid-9' })]);
    const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => null }, await usageWithGpt(10));
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't9', cwd: '/w', sessionId: null, text: 'x', engine: 'codex' }, c.sink);
    expect(runner.gptCooldownUntilMs()).toBe(NOW + 60 * 60_000);
  });

  it('a Codex limit failure sets a 1 h in-memory GPT cooldown that auto then honours; no retry, no account cooldown files', async () => {
    const codex = fakeCodex([{ kind: 'init', sessionId: 'tid-3', model: 'gpt-6-sol' }, failResult('usage limit reached for this week', { sessionId: 'tid-3' })]);
    const c = await ctx(new StubEngine(async () => [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)]), { codex: codex.engine, findRollout: async () => null }, await usageWithGpt(10));
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't3', cwd: '/w', sessionId: null, text: 'x', engine: 'codex' }, c.sink);
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, badge: { account: 'gpt' }, errorText: expect.stringContaining('usage limit') });
    expect(c.msgs.filter((m) => m.type === 'turn_retry')).toHaveLength(0);
    expect(runner.gptCooldownUntilMs()).toBe(NOW + 60 * 60_000);
    expect(readCooldownUntilMs(c.deps.cooldownDir, 'b', NOW)).toBeNull();
    c.msgs.length = 0;
    await runner.run({ turnId: 't4', cwd: '/w', sessionId: null, text: 'y', engine: 'auto' }, c.sink);
    // GPT has more weekly room than Claude here (the balance would pick it): only the cooldown keeps 자동 on Claude.
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'b', engine: 'claude', reason: expect.stringMatching(/^자동 · .* → Claude /) });
  });

  it('auto opens on GPT when it has the headroom; codex requested without a binary falls back to Claude with the reason', async () => {
    const codex = fakeCodex(codexOk('tid-5'));
    const c = await ctx(new StubEngine(async () => [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)]), { codex: codex.engine, findRollout: async () => null }, await usageWithGpt(10));
    await new TurnRunner(c.deps).run({ turnId: 't5', cwd: '/w', sessionId: null, text: 'x', engine: 'auto' }, c.sink);
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'gpt', reason: expect.stringContaining('→ GPT') });
    const d = await ctx(new StubEngine(async () => [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)]), { codex: null });
    await new TurnRunner(d.deps).run({ turnId: 't6', cwd: '/w', sessionId: null, text: 'x', engine: 'codex', model: 'gpt-6-astra' }, d.sink);
    expect(d.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'b', engine: 'claude', model: 'fable', reason: expect.stringContaining('codex CLI 없음 → Claude') });
  });
});

describe('TurnRunner: Codex session ids', () => {
  it('persists only a thread id the CLI reported (init), never a result-only id', async () => {
    const codex = fakeCodex([failResult('잘못된 세션 ID 형식', { sessionId: '--dangerously-bypass-approvals-and-sandbox' })]);
    const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => null });
    await new TurnRunner(c.deps).run({ turnId: 't7', cwd: '/w', sessionId: null, text: 'x', engine: 'codex' }, c.sink);
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, sessionId: null });
    expect(c.deps.store.get('--dangerously-bypass-approvals-and-sandbox')).toBeNull();
    expect(c.deps.store.codexEntries()).toEqual([]);
  });
});

describe('TurnRunner: attachments (D7)', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

  it('resolves ids to Attachment objects for Claude, and to imagePaths + path lines for Codex; unknown ids fail the turn before any engine runs', async () => {
    const stub = new StubEngine(async () => [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)]);
    const c = await ctx(stub);
    const store = new AttachmentStore(path.join(c.base, 'att'));
    await store.init();
    const img = await store.save('a.png', PNG);
    const doc = await store.save('notes.md', Buffer.from('# n'));
    c.deps.attachments = store;
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'look', attachments: [img.id, doc.id] }, c.sink);
    expect(stub.calls[0]?.attachments?.map((a) => a.id)).toEqual([img.id, doc.id]);
    expect(stub.calls[0]?.prompt).toBe('look');
    const codex = fakeCodex(codexOk('tid-a'));
    c.deps.codex = codex.engine; c.deps.findRollout = async () => null;
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w', sessionId: null, text: 'look', engine: 'codex', attachments: [img.id, doc.id] }, c.sink);
    expect(codex.calls[0]).toMatchObject({ imagePaths: [img.path], prompt: `look\n\n첨부 파일: ${doc.path}` });
    c.msgs.length = 0;
    await new TurnRunner(c.deps).run({ turnId: 't3', cwd: '/w', sessionId: null, text: 'x', attachments: ['11111111-1111-4111-8111-111111111111'] }, c.sink);
    expect(c.msgs).toEqual([{ type: 'error', turnId: 't3', message: expect.stringContaining('첨부를 찾을 수 없습니다') }]);
    expect(stub.calls).toHaveLength(1);
  });

  it('duplicate ids reach the engine once; with no store every id is missing (no crash)', async () => {
    const stub = new StubEngine(async () => [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)]);
    const c = await ctx(stub);
    const store = new AttachmentStore(path.join(c.base, 'att'));
    await store.init();
    const img = await store.save('a.png', PNG);
    const doc = await store.save('notes.md', Buffer.from('# n'));
    c.deps.attachments = store;
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'look', attachments: [img.id, doc.id, img.id, doc.id] }, c.sink);
    expect(stub.calls[0]?.attachments?.map((a) => a.id)).toEqual([img.id, doc.id]);
    c.deps.attachments = null;
    c.msgs.length = 0;
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w', sessionId: null, text: 'x', attachments: [img.id, img.id] }, c.sink);
    expect(c.msgs).toEqual([{ type: 'error', turnId: 't2', message: `첨부를 찾을 수 없습니다: ${img.id}` }]);
    expect(stub.calls).toHaveLength(1);
  });
});

describe('TurnRunner: questions (D8)', () => {
  it('relays onQuestion to the sink with turn scope and audits it as answered / deny', async () => {
    const stub = new StubEngine(async (req) => {
      const a = await req.onQuestion?.({ toolUseId: 'tu1', questions: [{ question: 'Which color?', header: 'Color', options: [{ label: 'red', description: '' }, { label: 'blue', description: '' }], multiSelect: false }] });
      return [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID, `answer=${a ? a['Which color?'] : 'none'}`)];
    });
    const c = await ctx(stub);
    const seen: unknown[] = [];
    c.sink.askQuestion = async (q) => { seen.push(q); return { 'Which color?': 'blue' }; };
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'ask' }, c.sink);
    expect(seen[0]).toMatchObject({ turnId: 't1', cwd: '/w', toolUseId: 'tu1', questions: [{ header: 'Color' }] });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, text: 'answer=blue' });
    const audit = (await fs.readFile(c.deps.auditFile, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { toolName: string; decision: string });
    expect(audit.at(-1)).toMatchObject({ toolName: 'AskUserQuestion', decision: 'answered' });
    c.sink.askQuestion = async () => null;
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w', sessionId: null, text: 'ask' }, c.sink);
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', text: 'answer=none' });
  });

  it('a malformed AskUserQuestion is never shown but still leaves a deny audit line', async () => {
    const stub = new StubEngine(async (req) => {
      await req.onQuestionMalformed?.({ questions: [{ question: 'dup' }, { question: 'dup' }] });
      return [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)];
    });
    const c = await ctx(stub);
    let asked = 0;
    c.sink.askQuestion = async () => { asked++; return null; };
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'ask' }, c.sink);
    expect(asked).toBe(0);
    const audit = (await fs.readFile(c.deps.auditFile, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { toolName: string; decision: string; turnId: string; inputSha256: string });
    expect(audit.at(-1)).toMatchObject({ toolName: 'AskUserQuestion', decision: 'deny', turnId: 't1', inputSha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
});

describe('TurnRunner: 자동 승인', () => {
  it('on: tool calls skip the card and are audited as auto', async () => {
    const eng = new StubEngine(async (req) => {
      expect(req.autoApprove?.()).toBe(true);
      await req.onAutoApproved?.({ toolName: 'Bash', input: { command: 'rm -rf build' }, toolUseId: 'tu1' });
      return ok('aa1');
    });
    const c = await ctx(eng, { defaultPermissionMode: () => 'bypassPermissions' });
    let asked = 0;
    c.sink.askPermission = async () => { asked++; return 'deny'; };
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(asked).toBe(0);
    const audit = (await fs.readFile(c.deps.auditFile, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { toolName: string; decision: string });
    expect(audit).toEqual([expect.objectContaining({ toolName: 'Bash', decision: 'auto' })]);
  });

  it('보안 #1: a commanderHop turn never auto-approves, even in 모두 자동 승인 or after switching to it mid-turn', async () => {
    const auto: boolean[] = [];
    let runner!: TurnRunner;
    const eng = new StubEngine(async (req) => {
      auto.push(req.autoApprove!());
      await runner.setPermissionMode(SID, 'bypassPermissions');
      auto.push(req.autoApprove!());
      return ok(SID);
    });
    const c = await ctx(eng, { defaultPermissionMode: () => 'bypassPermissions' });
    await seedSession(c, 'b');
    runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/one', sessionId: SID, text: 'x', commanderHop: 1 }, c.sink);
    expect(auto).toEqual([false, false]);
    // A turn without the hop in the same mode still auto-approves (unchanged).
    await runner.run({ turnId: 't2', cwd: '/w/one', sessionId: SID, text: 'y' }, c.sink);
    expect(auto).toEqual([false, false, true, true]);
  });

  it('new GPT session without an explicit sandbox: workspace-write whatever the Claude default (다 붙여); an explicit choice wins', async () => {
    for (const [auto, sent, want] of [[true, undefined, 'workspace-write'], [false, undefined, 'workspace-write'], [false, 'read-only', 'read-only']] as const) {
      const codex = fakeCodex(codexOk('tid-aa'));
      const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, defaultPermissionMode: () => (auto ? 'bypassPermissions' : 'default'), findRollout: async () => null }, await usageWithGpt(null));
      await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'codex', ...(sent ? { sandbox: sent } : {}) }, c.sink);
      expect(codex.calls[0]?.sandbox).toBe(want);
    }
  });

  it('setSandbox: a GPT session\'s next turn runs in the new sandbox; a change during a turn survives its end; Claude / Gemini / unknown refused', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let n = 0;
    const codex = { calls: [] as CodexTurnRequest[], engine: { async *runTurn(req: CodexTurnRequest) { codex.calls.push(req); if (n++ === 0) await gate; for (const e of codexOk('tid-sb')) yield e; } } };
    const c = await ctx(new StubEngine(async () => []), { codex: codex.engine, findRollout: async () => null }, await usageWithGpt(null));
    const runner = new TurnRunner(c.deps);
    await c.deps.store.set({ engine: 'codex', sessionId: 'tid-sb', cwd: '/w', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gpt-6-sol', sandbox: 'read-only', rolloutFile: null, createdAtMs: 1 });
    const running = runner.run({ turnId: 't1', cwd: '/w', sessionId: 'tid-sb', text: 'a' }, c.sink);
    await new Promise((r) => setTimeout(r, 10));
    expect(codex.calls[0]?.sandbox).toBe('read-only');
    expect(await runner.setSandbox('tid-sb', 'workspace-write')).toBe(true);
    release();
    await running;
    expect(c.deps.store.get('tid-sb')).toMatchObject({ engine: 'codex', sandbox: 'workspace-write' });
    await runner.run({ turnId: 't2', cwd: '/w', sessionId: 'tid-sb', text: 'b' }, c.sink);
    expect(codex.calls[1]?.sandbox).toBe('workspace-write');
    expect(await runner.setSandbox('tid-sb', 'read-only')).toBe(true);
    expect(c.deps.store.get('tid-sb')).toMatchObject({ sandbox: 'read-only' });
    await c.deps.store.set({ sessionId: 'claude-1', cwd: '/w', account: 'a', projectDir: '/p', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'opus' });
    await c.deps.store.set({ engine: 'gemini', account: 'g1', sessionId: 'gem-1', cwd: '/w', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gemini-pro', sandbox: 'read-only', createdAtMs: 1 });
    expect(await runner.setSandbox('claude-1', 'workspace-write')).toBe(false);
    expect(await runner.setSandbox('gem-1', 'workspace-write')).toBe(false);
    expect(await runner.setSandbox('nope', 'workspace-write')).toBe(false);
    expect(c.deps.store.get('gem-1')).toMatchObject({ sandbox: 'read-only' });
  });
});

const GSID = '4f1c2b9e-1111-4222-8333-944455556666';
const GSID2 = '4f1c2b9e-1111-4222-8333-944455550002';

function fakeGemini(loggedIn: GeminiAccount[], events: (req: GeminiTurnRequest) => EngineEvent[]) {
  const calls: GeminiTurnRequest[] = [];
  return { calls, dep: { loggedIn: (a: GeminiAccount) => loggedIn.includes(a), engine: { async *runTurn(req: GeminiTurnRequest) { calls.push(req); for (const e of events(req)) yield e; } } } };
}

const geminiOk = (sid: string, text = 'ok'): EngineEvent[] => [
  { kind: 'init', sessionId: sid, model: 'gemini-2.5-pro' },
  { kind: 'delta', text },
  { kind: 'result', sessionId: sid, ok: true, text, usage: { inputTokens: 60, outputTokens: 30, cacheReadTokens: 40, cacheCreationTokens: 0 }, errorText: null, stderr: null, errorKind: null, terminalReason: 'completed' },
];
const geminiQuota = (sid: string): EngineEvent[] => [
  { kind: 'init', sessionId: sid, model: 'gemini-2.5-pro' },
  { kind: 'result', sessionId: sid, ok: false, text: '', usage: ZERO, errorText: 'You have exhausted your daily quota on this model.', stderr: null, errorKind: null, terminalReason: null },
];
const ZERO = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };

describe('TurnRunner: Gemini sessions (explicit only)', () => {
  it('engine gemini: first logged-in account, read-only by default, stores a pinned gemini state and a sidebar entry', async () => {
    const g = fakeGemini(['g1', 'g2'], () => geminiOk(GSID));
    const c = await ctx(new StubEngine(async () => []), { gemini: g.dep });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'hello gemini\nmore', engine: 'gemini', model: 'gemini-flash', effort: 'high' }, c.sink);
    expect(g.calls[0]).toMatchObject({ account: 'g1', cwd: '/w', resumeSessionId: null, model: 'gemini-flash', effort: 'high', sandbox: 'read-only', prompt: expect.stringMatching(/^<system-reminder>[\s\S]*<\/system-reminder>\n\nhello gemini\nmore$/) });
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'g1', engine: 'gemini', model: 'gemini-flash', reason: 'Gemini 지정 · G1' });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, text: 'ok', sessionId: GSID, badge: { account: 'g1', model: 'gemini-flash', usage: { cacheReadTokens: 40 } } });
    expect(c.deps.store.get(GSID)).toMatchObject({ engine: 'gemini', account: 'g1', cwd: '/w', sandbox: 'read-only', defaultModel: 'gemini-flash', title: 'hello gemini', lastTurnAtMs: NOW });
    expect(c.deps.store.codexEntries()).toEqual([expect.objectContaining({ sessionId: GSID, account: 'g1', engine: 'gemini', title: 'hello gemini' })]);
    expect((c.deps.engine as StubEngine).calls).toHaveLength(0);
  });

  it('g1 logged in → g1; only g2 (removed) or none logged in → 로그인 필요 without running; no CLI → error', async () => {
    const g = fakeGemini(['g1'], () => geminiOk(GSID));
    const c = await ctx(new StubEngine(async () => []), { gemini: g.dep });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'gemini' }, c.sink);
    // No effort picked → DEFAULT_EFFORT.gemini.
    // g1 is the only remaining Gemini seat (usage-panel); default model is gemini-neon (live Gemini Neon).
    expect(g.calls[0]).toMatchObject({ account: 'g1', model: 'gemini-neon', effort: 'medium' });

    const none = fakeGemini(['g2'], () => geminiOk(GSID));
    const c2 = await ctx(new StubEngine(async () => []), { gemini: none.dep });
    await new TurnRunner(c2.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'gemini' }, c2.sink);
    expect(none.calls).toHaveLength(0);
    expect(c2.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, errorText: expect.stringContaining('로그인 필요') });

    const c3 = await ctx(new StubEngine(async () => []), { gemini: null });
    await new TurnRunner(c3.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'gemini' }, c3.sink);
    expect(c3.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, errorText: 'gemini CLI 를 찾을 수 없습니다' });
  });

  it('resume stays on the pinned account, cwd and sandbox; a Claude model is ignored', async () => {
    const g = fakeGemini(['g1', 'g2'], (req) => geminiOk(req.resumeSessionId ?? GSID));
    const c = await ctx(new StubEngine(async () => []), { gemini: g.dep });
    await c.deps.store.set({ engine: 'gemini', account: 'g2', sessionId: GSID, cwd: '/w2', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gemini-flash', sandbox: 'workspace-write', createdAtMs: 1, title: 't' });
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/elsewhere', sessionId: GSID, text: 'again', model: 'opus', sandbox: 'read-only' }, c.sink);
    expect(g.calls[0]).toMatchObject({ account: 'g2', cwd: '/w2', resumeSessionId: GSID, model: 'gemini-flash', sandbox: 'workspace-write' });
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'g2', reason: 'Gemini 세션 · G2' });
    expect(c.deps.store.get(GSID)).toMatchObject({ account: 'g2', title: 't', createdAtMs: 1, lastTurnAtMs: NOW });
  });

  it('a pinned account that lost its login fails the turn instead of switching accounts', async () => {
    const g = fakeGemini(['g1'], () => geminiOk(GSID));
    const c = await ctx(new StubEngine(async () => []), { gemini: g.dep });
    await c.deps.store.set({ engine: 'gemini', account: 'g2', sessionId: GSID, cwd: '/w2', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gemini-pro', sandbox: 'read-only', createdAtMs: 1 });
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w2', sessionId: GSID, text: 'x' }, c.sink);
    expect(g.calls).toHaveLength(0);
    expect(c.msgs.at(-1)).toMatchObject({ ok: false, errorText: 'Gemini G2 로그인 필요 — 사용량에서 재로그인' });
  });

  it('a quota failure never moves a new Gemini session to g2 (removed): g1 is the only seat', async () => {
    const g = fakeGemini(['g1', 'g2'], (req) => (req.account === 'g1' ? geminiQuota(GSID) : geminiOk(GSID2)));
    const c = await ctx(new StubEngine(async () => []), { gemini: g.dep });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'gemini' }, c.sink);
    expect(c.msgs.at(-1)).toMatchObject({ ok: false, errorText: expect.stringContaining('quota') });
    await runner.run({ turnId: 't2', cwd: '/w', sessionId: null, text: 'x', engine: 'gemini' }, c.sink);
    expect(g.calls.map((r) => r.account)).toEqual(['g1', 'g1']);
  });

  it('자동 (engine and model) never opens on Gemini without its external-transfer consent (default settings)', async () => {
    const g = fakeGemini(['g1', 'g2'], () => geminiOk(GSID));
    const eng = new StubEngine(() => ok('c1'));
    const c = await ctx(eng, { gemini: g.dep });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: '보안 취약점 검토해줘', engine: 'auto', model: 'auto' }, c.sink);
    expect(g.calls).toHaveLength(0);
    expect(eng.calls).toHaveLength(1);
  });
});

const XSID = 'grok-sess-0001';

function fakeGrok(events: (req: GrokTurnRequest) => EngineEvent[] | Promise<EngineEvent[]>) {
  const calls: GrokTurnRequest[] = [];
  return { calls, dep: { async *run(req: GrokTurnRequest) { calls.push(req); await req.onSessionId?.(req.resumeSessionId ?? XSID); for (const e of await events(req)) yield e; } } };
}

const grokOk = (sid: string, text = 'ok'): EngineEvent[] => [
  { kind: 'init', sessionId: sid, model: 'grok-4.6' },
  { kind: 'delta', text },
  { kind: 'result', sessionId: sid, ok: true, text, usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 }, errorText: null, stderr: null, errorKind: null, terminalReason: 'completed' },
];
const grokFail = (sid: string, errorText: string, errorKind: string): EngineEvent[] => [
  { kind: 'result', sessionId: sid, ok: false, text: '', usage: ZERO, errorText, stderr: null, errorKind, terminalReason: null } as EngineEvent,
];

describe('TurnRunner: Grok seats (x1 / x2)', () => {
  const XSID2 = 'grok-sess-0002';
  /** A fake grok with seat logins, a carry hook and a fallback prompt; a new session gets `newId` (default XSID). */
  function seats(o: { loggedIn: GrokAccount[]; carryFails?: boolean; newId?: string; fail?: (req: GrokTurnRequest) => boolean }) {
    const calls: GrokTurnRequest[] = [];
    const carries: unknown[] = [];
    const dep = {
      loggedIn: (a: GrokAccount) => o.loggedIn.includes(a),
      carry: async (c: { from: GrokAccount; to: GrokAccount; sessionId: string }) => { carries.push(c); if (o.carryFails) throw new Error('copy boom'); },
      fallbackPrompt: async (f: { request: string }) => `발췌\n\n${f.request}`,
      async *run(req: GrokTurnRequest) {
        calls.push(req);
        const sid = req.resumeSessionId ?? o.newId ?? XSID;
        await req.onSessionId?.(sid);
        for (const e of o.fail?.(req) ? grokFail(sid, 'rate limited', 'rate_limit') : grokOk(sid)) yield e;
      },
    };
    return { calls, carries, dep };
  }
  const notices = (c: Ctx) => c.msgs.filter((m) => m.type === 'turn_notice').map((m) => (m as { message: string }).message);
  const stateOn = (account: GrokAccount): GrokSessionState => ({ engine: 'grok', account, sessionId: XSID, grokSessionId: XSID, cwd: '/w2', canonicalCwd: '/real/w2', lastTurnAtMs: 1, justCompacted: false, model: 'grok-4.7', effort: 'high', permissionMode: 'default', createdAtMs: 1, title: 't' });

  it('a new session takes the first logged-in seat not in cooldown (x1 before x2); none logged in → refused', async () => {
    const only2 = seats({ loggedIn: ['x2'] });
    const c = await ctx(new StubEngine(async () => []), { grok: only2.dep });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: c.base, sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    expect(only2.calls[0]).toMatchObject({ account: 'x2' });
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'x2', reason: 'Grok 지정 · X2' });
    expect(c.deps.store.get(XSID)).toMatchObject({ account: 'x2' });

    // x1 hits its limit: the next new session goes to x2; a failed turn is not retried.
    const both = seats({ loggedIn: ['x1', 'x2'], fail: (req) => req.account === 'x1' });
    const d = await ctx(new StubEngine(async () => []), { grok: both.dep });
    const runner = new TurnRunner(d.deps);
    await runner.run({ turnId: 't1', cwd: d.base, sessionId: null, text: 'x', engine: 'grok' }, d.sink);
    expect(both.calls.map((r) => r.account)).toEqual(['x1']);
    await runner.run({ turnId: 't2', cwd: d.base, sessionId: null, text: 'y', engine: 'grok' }, d.sink);
    expect(both.calls.map((r) => r.account)).toEqual(['x1', 'x2']);

    const none = seats({ loggedIn: [] });
    const e = await ctx(new StubEngine(async () => []), { grok: none.dep });
    await new TurnRunner(e.deps).run({ turnId: 't1', cwd: e.base, sessionId: null, text: 'x', engine: 'grok' }, e.sink);
    expect(none.calls).toHaveLength(0);
    expect(e.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, errorText: expect.stringContaining('Grok 로그인 필요') });
  });

  it('a session whose seat is in cooldown is carried to the free seat: same id resumed there, account stored, notice', async () => {
    const g = seats({ loggedIn: ['x1', 'x2'], fail: (req) => req.account === 'x1' });
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    await c.deps.store.set(stateOn('x1'));
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w2', sessionId: XSID, text: 'a' }, c.sink);
    expect(c.msgs.at(-1)).toMatchObject({ ok: false });
    expect(g.carries).toEqual([]);
    await runner.run({ turnId: 't2', cwd: '/w2', sessionId: XSID, text: 'b' }, c.sink);
    expect(g.carries).toEqual([{ from: 'x1', to: 'x2', sessionId: XSID }]);
    expect(g.calls[1]).toMatchObject({ account: 'x2', resumeSessionId: XSID, prompt: 'b' });
    expect(notices(c)).toContain('X1 한도 → X2 로 이어서 진행');
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, sessionId: XSID, badge: { account: 'x2' } });
    expect(c.deps.store.get(XSID)).toMatchObject({ account: 'x2', title: 't' });
  });

  it('a logged-out seat is carried too; with no other free seat it is refused, never run', async () => {
    const g = seats({ loggedIn: ['x2'] });
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    await c.deps.store.set(stateOn('x1'));
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w2', sessionId: XSID, text: 'b' }, c.sink);
    expect(g.calls[0]).toMatchObject({ account: 'x2', resumeSessionId: XSID });
    expect(notices(c)).toContain('X1 로그인 없음 → X2 로 이어서 진행');

    const lone = seats({ loggedIn: [] });
    const d = await ctx(new StubEngine(async () => []), { grok: lone.dep });
    await d.deps.store.set(stateOn('x1'));
    await new TurnRunner(d.deps).run({ turnId: 't1', cwd: '/w2', sessionId: XSID, text: 'b' }, d.sink);
    expect(lone.calls).toHaveLength(0);
    expect(lone.carries).toEqual([]);
    expect(d.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, errorText: expect.stringContaining('Grok X1 로그인 필요') });
  });

  it('a failed copy starts a new session on the other seat with the excerpt-led prompt; the original is left as it was', async () => {
    const g = seats({ loggedIn: ['x2'], carryFails: true, newId: XSID2 });
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    await c.deps.store.set(stateOn('x1'));
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w2', sessionId: XSID, text: '계속' }, c.sink);
    expect(g.calls[0]).toMatchObject({ account: 'x2', resumeSessionId: null, prompt: '발췌\n\n계속', model: 'grok-4.7' });
    expect(notices(c).some((n) => n.startsWith('X1 로그인 없음 → X2 로 이어서 진행') && n.includes('copy boom') && n.includes('새 세션'))).toBe(true);
    expect(c.deps.store.get(XSID)).toMatchObject({ account: 'x1', lastTurnAtMs: 1 });
    expect(c.deps.store.get(XSID2)).toMatchObject({ engine: 'grok', account: 'x2', title: 't' });
  });
});

describe('TurnRunner: Grok sessions (explicit only)', () => {
  it('engine grok: seat x1, default model and effort, stores a grok state (before the prompt) and a sidebar entry', async () => {
    const stored: unknown[] = [];
    let c!: Ctx;
    const g = fakeGrok(() => { stored.push(c.deps.store.get(XSID)); return grokOk(XSID); });
    c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: c.base, sessionId: null, text: 'hello grok\nmore', engine: 'grok' }, c.sink);
    const real = await fs.realpath(c.base);
    expect(g.calls[0]).toMatchObject({ account: 'x1', cwd: real, resumeSessionId: null, model: 'grok-4.7', effort: 'high', permissionMode: 'default', prompt: 'hello grok\nmore' });
    expect(stored[0]).toMatchObject({ engine: 'grok', grokSessionId: XSID });
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ account: 'x1', engine: 'grok', model: 'grok-4.7', reason: 'Grok 지정' });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, text: 'ok', sessionId: XSID, badge: { account: 'x1', model: 'grok-4.7' } });
    expect(c.deps.store.get(XSID)).toMatchObject({ engine: 'grok', account: 'x1', model: 'grok-4.7', effort: 'high', permissionMode: 'default', canonicalCwd: real, title: 'hello grok', lastTurnAtMs: NOW });
    expect(c.deps.store.codexEntries()).toEqual([expect.objectContaining({ sessionId: XSID, account: 'x1', engine: 'grok', title: 'hello grok' })]);
  });

  it('resume keeps the stored session, model and effort; an explicit pick (grok-4.5 · low) wins; no grok CLI → refused', async () => {
    const g = fakeGrok((req) => grokOk(req.resumeSessionId ?? XSID));
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    await c.deps.store.set({ engine: 'grok', account: 'x1', sessionId: XSID, grokSessionId: XSID, cwd: '/w2', canonicalCwd: '/real/w2', lastTurnAtMs: 1, justCompacted: false, model: 'grok-4.5', effort: 'medium', permissionMode: 'acceptEdits', createdAtMs: 1, title: 't' });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/elsewhere', sessionId: XSID, text: 'x' }, c.sink);
    expect(g.calls[0]).toMatchObject({ account: 'x1', cwd: '/real/w2', resumeSessionId: XSID, model: 'grok-4.5', effort: 'medium', permissionMode: 'default' });
    expect(g.calls[0]?.editAuto?.()).toBe(true);
    expect(c.msgs.find((m) => m.type === 'turn_started')).toMatchObject({ reason: 'Grok 세션 · X1' });
    await runner.run({ turnId: 't2', cwd: '/w2', sessionId: XSID, text: 'x', model: 'grok-4.6', effort: 'xhigh' }, c.sink);
    expect(g.calls[1]).toMatchObject({ model: 'grok-4.6', effort: 'xhigh' });
    expect(c.deps.store.get(XSID)).toMatchObject({ model: 'grok-4.6', effort: 'xhigh' });
    const none = await ctx(new StubEngine(async () => []), { grok: null });
    await new TurnRunner(none.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'grok' }, none.sink);
    expect(none.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, errorText: 'grok CLI 를 찾을 수 없습니다' });
  });

  it('resume of a session whose stored model id is no longer listed: default model, effort clamped to its list, stored normalized', async () => {
    const g = fakeGrok((req) => grokOk(req.resumeSessionId ?? XSID));
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    await c.deps.store.set({ engine: 'grok', account: 'x1', sessionId: XSID, grokSessionId: XSID, cwd: '/w2', canonicalCwd: '/real/w2', lastTurnAtMs: 1, justCompacted: false, model: 'grok-4.1-retired' as unknown as GrokModel, effort: 'bogus' as unknown as Effort, permissionMode: 'default', createdAtMs: 1, title: 't' });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w2', sessionId: XSID, text: 'x' }, c.sink);
    expect(g.calls[0]).toMatchObject({ model: GROK_CLI_ALIAS[DEFAULT_GROK_MODEL], effort: DEFAULT_EFFORT.grok });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, badge: { model: DEFAULT_GROK_MODEL } });
    expect(c.deps.store.get(XSID)).toMatchObject({ model: DEFAULT_GROK_MODEL, effort: DEFAULT_EFFORT.grok });
    // A stored effort the stored (still listed) model does not offer is clamped too: grok-4.5 has no xhigh.
    const listed: GrokSessionState = { ...(c.deps.store.get(XSID) as GrokSessionState), model: 'grok-4.5', effort: 'xhigh' };
    await c.deps.store.set(listed);
    await new TurnRunner(c.deps).run({ turnId: 't2', cwd: '/w2', sessionId: XSID, text: 'x' }, c.sink);
    expect(g.calls[1]).toMatchObject({ model: 'grok-4.5', effort: 'high' });
  });

  it('a mode change during a Grok turn applies at once (live editAuto / autoApprove), no notice; plan is refused', async () => {
    let runner!: TurnRunner;
    const seen: Array<[boolean, boolean]> = [];
    const g = fakeGrok(async (req) => {
      seen.push([req.editAuto!(), req.autoApprove!()]);
      expect(await runner.setPermissionMode(XSID, 'acceptEdits')).toBe(true);
      seen.push([req.editAuto!(), req.autoApprove!()]);
      expect(await runner.setPermissionMode(XSID, 'bypassPermissions')).toBe(true);
      seen.push([req.editAuto!(), req.autoApprove!()]);
      expect(await runner.setPermissionMode(XSID, 'plan')).toBe(false);
      return grokOk(XSID);
    });
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    expect(seen).toEqual([[false, false], [true, false], [false, true]]);
    expect(c.msgs.filter((m) => m.type === 'turn_notice' && m.message === GROK_MODE_NEXT_TURN_NOTICE)).toEqual([]);
    expect(c.deps.store.get(XSID)).toMatchObject({ permissionMode: 'bypassPermissions' });
  });

  it('approvals go to the same permission cards and the audit log (no input); 모두 자동 승인 = Grok default + autoApprove', async () => {
    const g = fakeGrok(async (req) => {
      await req.onPermission({ toolName: 'grok:edit', input: { path: 'a.txt', secret: 'TOKEN=abc' }, toolUseId: 'tu1' });
      await req.onAutoApproved?.({ toolName: 'grok:read', input: { path: 'b' }, toolUseId: 'tu2' });
      await req.onToolAudit?.({ toolName: 'grok:execute', input: { cmd: 'ls' }, toolUseId: 'tu3', decision: 'deny', source: 'rule' });
      return grokOk(XSID);
    });
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep, defaultPermissionMode: () => 'bypassPermissions' });
    const asked: unknown[] = [];
    c.sink.askPermission = async (r) => { asked.push(r); return 'deny'; };
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    expect(asked).toEqual([expect.objectContaining({ turnId: 't1', toolName: 'grok:edit', toolUseId: 'tu1' })]);
    expect(g.calls[0]?.permissionMode).toBe('default');
    expect(g.calls[0]?.autoApprove?.()).toBe(true);
    const lines = (await fs.readFile(c.deps.auditFile, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toEqual([
      expect.objectContaining({ toolName: 'grok:edit', decision: 'deny', source: 'user' }),
      expect.objectContaining({ toolName: 'grok:read', decision: 'auto', source: 'auto' }),
      expect.objectContaining({ toolName: 'grok:execute', decision: 'deny', source: 'rule' }),
    ]);
    expect(JSON.stringify(lines)).not.toContain('TOKEN=abc');
    expect(c.deps.store.get(XSID)).toMatchObject({ permissionMode: 'bypassPermissions' });
  });

  it('steer reaches the running Grok turn and is confirmed by steer_delivered', async () => {
    let runner!: TurnRunner;
    const steered: string[] = [];
    const g = fakeGrok(async (req) => {
      req.onLive?.({ send: async () => true, steer: async (f, id) => { steered.push(`${id}:${f.text}`); return true; } });
      expect(await runner.steer('t1', { steerId: 's1', text: '이것도', prompt: { text: '이것도', attachments: [] } })).toBe(true);
      return [{ kind: 'steer_delivered', id: 's1' } as EngineEvent, ...grokOk(XSID)];
    });
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    expect(steered).toEqual(['s1:이것도']);
    expect(c.msgs.find((m) => m.type === 'steer_delivered')).toMatchObject({ steerId: 's1', sessionId: XSID });
  });

  it('rate_limit → x1 cooldown (later turns say so); login and other errors show the engine text', async () => {
    let fail: EngineEvent[] | null = grokFail(XSID, 'Grok 한도 — 잠시 뒤', 'rate_limit');
    const g = fakeGrok(() => fail ?? grokOk(XSID));
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, errorText: expect.stringContaining('Grok 한도') });
    fail = grokFail(XSID, 'Grok 로그인 필요 — 터미널에서 grok login', 'authentication_failed');
    await runner.run({ turnId: 't2', cwd: '/w', sessionId: XSID, text: 'x' }, c.sink);
    expect(c.msgs.filter((m) => m.type === 'turn_started').at(-1)).toMatchObject({ reason: 'Grok 세션 · X1 (한도 쿨다운 중)' });
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false, errorText: expect.stringContaining('grok login') });
  });

  it('grokUsage.noteTurn gets the turn outcome: rate_limit → cooldown time, a later success → null, a stopped turn → its kind', async () => {
    type Note = Parameters<NonNullable<TurnRunnerDeps['grokUsage']>['noteTurn']>;
    const notes: Note[] = [];
    let fail: EngineEvent[] | null = grokFail(XSID, 'Grok 한도 — 잠시 뒤', 'rate_limit');
    const ac = new AbortController();
    let abortNext = false;
    const g = fakeGrok(() => {
      if (abortNext) { ac.abort(); return grokFail(XSID, 'stopped', null as unknown as string); }
      return fail ?? grokOk(XSID);
    });
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep, grokUsage: { noteTurn: (...a: Note) => { notes.push(a); } } });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    expect(notes[0]).toEqual(['x1', { ok: false, errorKind: 'rate_limit', usage: ZERO, cooldownUntilMs: NOW + COOLDOWN_MS.limit }]);
    fail = null;
    await runner.run({ turnId: 't2', cwd: '/w', sessionId: XSID, text: 'x' }, c.sink);
    expect(notes[1]).toEqual(['x1', { ok: true, errorKind: null, usage: expect.objectContaining({ inputTokens: 10, outputTokens: 5 }), cooldownUntilMs: null }]);
    abortNext = true;
    await runner.run({ turnId: 't3', cwd: '/w', sessionId: XSID, text: 'x' }, { ...c.sink, signal: ac.signal });
    expect(notes[2]).toMatchObject(['x1', { ok: false, errorKind: null }]);
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: false });
  });

  it('a Grok result\'s grokBilling (the turn\'s `_x.ai/billing` read) goes on to grokUsage.noteTurn', async () => {
    type Note = Parameters<NonNullable<TurnRunnerDeps['grokUsage']>['noteTurn']>;
    const notes: Note[] = [];
    const billing = { usedPct: 1, windowStart: '2026-10-18T07:54:33.561Z', windowEnd: '2026-10-25T07:54:33.561Z', tier: 'SuperGrok Heavy', fetchedAt: '2026-10-18T08:00:00.000Z' };
    const ok = grokOk(XSID);
    const g = fakeGrok(() => [...ok.slice(0, -1), { ...(ok.at(-1) as EngineResult), grokBilling: billing }]);
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep, grokUsage: { noteTurn: (...a: Note) => { notes.push(a); } } });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    expect(notes[0]).toEqual(['x1', expect.objectContaining({ ok: true, billing })]);
  });

  it('a throwing grokUsage.noteTurn is logged and the turn_result still goes out', async () => {
    const g = fakeGrok(() => grokOk(XSID));
    const c = await ctx(new StubEngine(async () => []), { grok: g.dep, grokUsage: { noteTurn: () => { throw new Error('disk full'); } } });
    const logged: unknown[][] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { logged.push(a); };
    try {
      await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    } finally {
      console.error = orig;
    }
    expect(c.msgs.at(-1)).toMatchObject({ type: 'turn_result', ok: true, text: 'ok' });
    expect(logged.some((a) => String(a[0]).startsWith('deck: ') && a.includes('disk full'))).toBe(true);
  });

  it('자동 never opens on Grok without its consent (default settings); a Grok session refuses a cwd change', async () => {
    const g = fakeGrok(() => grokOk(XSID));
    const eng = new StubEngine(() => ok('c1'));
    const c = await ctx(eng, { grok: g.dep });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'auto', model: 'auto' }, c.sink);
    expect(g.calls).toHaveLength(0);
    expect(eng.calls).toHaveLength(1);
    await c.deps.store.set({ engine: 'grok', account: 'x1', sessionId: XSID, grokSessionId: XSID, cwd: '/w2', canonicalCwd: '/w2', lastTurnAtMs: 1, justCompacted: false, model: 'grok-4.6', effort: 'high', permissionMode: 'default', createdAtMs: 1 });
    expect(await runner.setCwd(XSID, '/w3')).toMatchObject({ ok: false });
  });
});

describe('TurnRunner: permission modes', () => {
  it('a new session starts in the mode its first send names, keeps it, and the default applies when absent', async () => {
    const sids = ['pmA', 'pmA', 'pmB'];
    let n = 0;
    const eng = new StubEngine(async () => ok(sids[n++]!));
    const c = await ctx(eng, { defaultPermissionMode: () => 'bypassPermissions' });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'x', permissionMode: 'plan' }, c.sink);
    expect(eng.calls[0]?.permissionMode).toBe('plan');
    expect(eng.calls[0]?.autoApprove?.()).toBe(false);
    expect(c.deps.store.get('pmA')).toMatchObject({ mode: 'plan' });
    expect(runner.permissionModeOf('pmA')).toBe('plan');
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: 'pmA', text: 'x', permissionMode: 'default' }, c.sink);
    expect(eng.calls[1]?.permissionMode).toBe('plan');
    // No mode named: the global default (모두 자동 승인 → canUseTool auto-allow, SDK mode stays default).
    await runner.run({ turnId: 't3', cwd: '/w/new', sessionId: null, text: 'x' }, c.sink);
    expect(eng.calls[2]?.permissionMode).toBeUndefined();
    expect(eng.calls[2]?.autoApprove?.()).toBe(true);
    expect(c.deps.store.get('pmB')).toMatchObject({ mode: 'bypassPermissions' });
  });

  it('setPermissionMode reaches a running turn at once (tool calls and Query.setPermissionMode) and is stored', async () => {
    const live: string[] = [];
    const auto: boolean[] = [];
    let runner!: TurnRunner;
    const eng = new StubEngine(async (req) => {
      req.onLive?.({ send: async () => true, setPermissionMode: async (m) => { live.push(m); return true; } });
      auto.push(req.autoApprove!());
      expect(await runner.setPermissionMode(SID, 'plan')).toBe(true);
      auto.push(req.autoApprove!());
      expect(runner.permissionModeOf(SID)).toBe('plan');
      await runner.setPermissionMode(SID, 'bypassPermissions');
      auto.push(req.autoApprove!());
      return ok(SID);
    });
    const c = await ctx(eng);
    await seedSession(c, 'b');
    runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/one', sessionId: SID, text: 'x' }, c.sink);
    expect(auto).toEqual([false, false, true]);
    expect(live).toEqual(['plan', 'default']);
    expect(c.deps.store.get(SID)).toMatchObject({ mode: 'bypassPermissions' });
    expect(runner.permissionModeOf(SID)).toBe('bypassPermissions');
  });

  it('the plan card: 승인 · 편집 자동 승인 stores acceptEdits and tells the clients; 계속 계획 stays in plan', async () => {
    const sids = ['plA', 'plB'];
    let n = 0;
    const eng = new StubEngine(async (req) => {
      await req.onPermission({ toolName: 'ExitPlanMode', input: { plan: '1. a' }, toolUseId: 'tu' });
      return ok(sids[n++] ?? SID);
    });
    const told: [string, string][] = [];
    const c = await ctx(eng, { onPermissionMode: (s, m) => told.push([s, m]) });
    const runner = new TurnRunner(c.deps);
    c.sink.askPermission = async () => 'session';
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'x', permissionMode: 'plan' }, c.sink);
    expect(c.deps.store.get('plA')).toMatchObject({ mode: 'acceptEdits' });
    c.sink.askPermission = async () => 'deny';
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: null, text: 'x', permissionMode: 'plan' }, c.sink);
    expect(c.deps.store.get('plB')).toMatchObject({ mode: 'plan' });
    // An existing session: the approval is broadcast at once; 승인 · 수동 승인 → back to 매번 묻기.
    await seedSession(c, 'b');
    await runner.setPermissionMode(SID, 'plan');
    c.sink.askPermission = async () => 'once';
    await runner.run({ turnId: 't3', cwd: '/w/one', sessionId: SID, text: 'x' }, c.sink);
    expect(eng.calls[2]?.permissionMode).toBe('plan');
    // New sessions: their mode follows their turn_result (the pane adopts the id then).
    expect(told).toEqual([['plA', 'acceptEdits'], ['plB', 'plan'], [SID, 'default']]);
    expect(c.deps.store.get(SID)).toMatchObject({ mode: 'default' });
  });

  it('a new session announces its mode right after the turn_result that names it', async () => {
    const eng = new StubEngine(async () => ok('newM'));
    const order: string[] = [];
    const c = await ctx(eng, { onPermissionMode: (s, m) => order.push(`mode ${s} ${m}`) });
    const emit = c.sink.emit;
    c.sink.emit = (m) => { if (m.type === 'turn_result') order.push(`result ${m.sessionId}`); emit(m); };
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'x', permissionMode: 'acceptEdits' }, c.sink);
    expect(order).toEqual(['result newM', 'mode newM acceptEdits']);
  });

  it('a new session takes a mode and a pin set once init named it (before it has stored state)', async () => {
    const live: string[] = [];
    let runner!: TurnRunner;
    let during: [boolean, boolean] | null = null;
    const eng = new StubEngine((req) => (async function* () {
      req.onLive?.({ send: async () => true, setPermissionMode: async (m) => { live.push(m); return true; } });
      yield { kind: 'init' as const, sessionId: 'bornM', model: 'claude-opus-5-5' };
      during = [await runner.setPermissionMode('bornM', 'plan'), await runner.setAccountPin('bornM', 'c')];
      expect(runner.permissionModeOf('bornM')).toBe('plan');
      yield okResult('bornM');
    })());
    const told: [string, string][] = [];
    const c = await ctx(eng, { onPermissionMode: (s, m) => told.push([s, m]) });
    runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'x', permissionMode: 'default' }, c.sink);
    expect(during).toEqual([true, true]);
    expect(live).toEqual(['plan']);
    expect(c.deps.store.get('bornM')).toMatchObject({ mode: 'plan', accountPin: 'c' });
    // The turn_result's re-announcement carries the new mode, not the one the turn started in.
    expect(told).toEqual([['bornM', 'plan']]);
  });

  it('이 세션 with a setMode acceptEdits suggestion while in plan: deck follows the SDK into acceptEdits and says so', async () => {
    const eng = new StubEngine(async (req) => {
      await req.onPermission({ toolName: 'Write', input: { file_path: '/w/one/p.txt' }, toolUseId: 'tu', suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] });
      return ok(SID);
    });
    const told: [string, string][] = [];
    const c = await ctx(eng, { onPermissionMode: (s, m) => told.push([s, m]) });
    await seedSession(c, 'b');
    const runner = new TurnRunner(c.deps);
    await runner.setPermissionMode(SID, 'plan');
    c.sink.askPermission = async () => 'session';
    await runner.run({ turnId: 't1', cwd: '/w/one', sessionId: SID, text: 'x' }, c.sink);
    expect(told).toEqual([[SID, 'acceptEdits']]);
    expect(c.deps.store.get(SID)).toMatchObject({ mode: 'acceptEdits' });
    expect(runner.permissionModeOf(SID)).toBe('acceptEdits');
  });

  it('a handoff-note turn is run without tools in every mode', async () => {
    const eng = new StubEngine(async () => ok(SID));
    const c = await ctx(eng);
    await seedSession(c, 'b');
    const runner = new TurnRunner(c.deps);
    for (const mode of ['bypassPermissions', 'acceptEdits', 'plan', 'default'] as const) {
      await runner.setPermissionMode(SID, mode);
      await runner.run({ turnId: `h-${mode}`, cwd: '/w/one', sessionId: SID, text: 'note', handoff: true }, c.sink);
      expect(eng.calls.at(-1)?.noTools).toBe(true);
    }
  });

  it('GPT sessions have no Claude mode', async () => {
    const c = await ctx(new StubEngine(async () => ok(SID)));
    await c.deps.store.set({ engine: 'codex', sessionId: 'gpt1', cwd: '/w', sandbox: 'read-only' } as never);
    expect(await new TurnRunner(c.deps).setPermissionMode('gpt1', 'plan')).toBe(false);
  });
});

describe('TurnRunner · 같은 벤더 계정 자동 순환 꺼짐', () => {
  const of = <T extends ServerMessage['type']>(c: Ctx, t: T) => c.msgs.filter((m): m is Extract<ServerMessage, { type: T }> => m.type === t);

  it('a new session runs on the home account; a limit is not retried on another Claude account; the retry waits for that account', async () => {
    const lines: string[] = [];
    const eng = new StubEngine(() => [{ kind: 'init', sessionId: 'n1', model: 'm' }, failResult('usage limit reached', { sessionId: 'n1' })]);
    const c = await ctx(eng, { sameVendorRotation: () => false, routeLog: (l) => lines.push(l) });
    // Another account's cooldown ends sooner: with rotation off it is not where the retry would run.
    writeCooldown(c.deps.cooldownDir, 'b', NOW + 10 * 60_000);
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(eng.calls.map((r) => r.account)).toEqual(['a']);
    expect(lines[0]).toMatch(/^deck: route 새 세션 → A \(같은 벤더 순환 꺼짐 · 새 세션/);
    expect(of(c, 'turn_retry')).toEqual([]);
    expect(c.moves).toEqual([]);
    expect(of(c, 'turn_result')[0]).toMatchObject({ ok: false, errorText: expect.stringContaining('대안 계정 없음(같은 벤더 순환 꺼짐)') });
    expect(readCooldownUntilMs(c.deps.cooldownDir, 'a', NOW)).toBe(NOW + 3_600_000);
    expect(c.deps.store.get('n1')?.pendingRetry).toMatchObject({ text: 'hi', hops: 1, atMs: NOW + 3_600_000 + 60_000 });
  });

  it('보안 #3: the retry booked for a commanderHop turn keeps the hop (a dev-gated turn books none)', async () => {
    const eng = new StubEngine(() => [{ kind: 'init', sessionId: 'n1', model: 'm' }, failResult('usage limit reached', { sessionId: 'n1' })]);
    const c = await ctx(eng, { sameVendorRotation: () => false });
    await new TurnRunner(c.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi', commanderHop: 3 }, c.sink);
    expect(c.deps.store.get('n1')?.pendingRetry).toMatchObject({ text: 'hi', hops: 1, commanderHop: 3 });
    const eng2 = new StubEngine(() => [{ kind: 'init', sessionId: 'n2', model: 'm' }, failResult('usage limit reached', { sessionId: 'n2' })]);
    const c2 = await ctx(eng2, { sameVendorRotation: () => false, devCommanderGate: true });
    await new TurnRunner(c2.deps).run({ turnId: 't', cwd: '/w/new', sessionId: null, text: 'hi' }, c2.sink);
    expect(c2.deps.store.get('n2')?.pendingRetry).not.toHaveProperty('commanderHop');
  });

  it('an existing session on another account stays there (no cold-cache move); a pin still moves it', async () => {
    const eng = new StubEngine(() => ok(SID));
    const c = await ctx(eng, { sameVendorRotation: () => false });
    const srcDir = await seedSession(c, 'c');
    await c.deps.store.set({ sessionId: SID, cwd: '/w/one', account: 'c', projectDir: srcDir, lastTurnAtMs: NOW - 3 * 3_600_000, justCompacted: false, defaultModel: 'opus' });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/one', sessionId: SID, text: 'go' }, c.sink);
    expect(eng.calls.map((r) => r.account)).toEqual(['c']);
    expect(c.moves).toEqual([]);
    await c.deps.store.setAccountPin(SID, 'b');
    await runner.run({ turnId: 't2', cwd: '/w/one', sessionId: SID, text: 'go' }, c.sink);
    expect(eng.calls.map((r) => r.account)).toEqual(['c', 'b']);
    expect(of(c, 'turn_result')[1]).toMatchObject({ ok: true, badge: { account: 'b', pinned: true } });
  });

  it('벤더 간 인계 stays on: 자동 weighs GPT against the home account alone', async () => {
    // a (home) weekly 80, b weekly 10, GPT weekly 40: with rotation on b's room keeps the session on Claude; off → GPT.
    const resetsAt = new Date(NOW + 100 * 3_600_000).toISOString();
    const cards = [card('claude:main', 10, 80, 0, 100), card('claude:second', 10, 10, 0, 100), card('claude:third', 10, 10, 0, 100), { id: 'codex', status: 'ok', fetchedAt: new Date(NOW - 10_000).toISOString(), rows: [{ label: 'Weekly (7d)', used: 40, resetsAt }] }];
    const mk = async () => { const u = new UsageService({ mode: 'usage-deck', accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards }) }), now: () => new Date(NOW) }); await u.pollOnce(); return u; };
    const on = fakeCodex(codexOk('tid-on'));
    const c1 = await ctx(new StubEngine(() => ok('n1')), { codex: on.engine, findRollout: async () => null, sameVendorRotation: () => true }, await mk());
    await new TurnRunner(c1.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'auto' }, c1.sink);
    expect(on.calls).toHaveLength(0);
    const offCodex = fakeCodex(codexOk('tid-off'));
    const c2 = await ctx(new StubEngine(() => ok('n2')), { codex: offCodex.engine, findRollout: async () => null, sameVendorRotation: () => false }, await mk());
    await new TurnRunner(c2.deps).run({ turnId: 't2', cwd: '/w', sessionId: null, text: 'x', engine: 'auto' }, c2.sink);
    expect(offCodex.calls).toHaveLength(1);
    expect(of(c2, 'turn_started')[0]).toMatchObject({ account: 'gpt', engine: 'codex' });
  });
});

describe('TurnRunner: 자동 분배 (chooseRoute)', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const auto = (o: Partial<AutoRouteSettings>): (() => AutoRouteSettings) => () => ({ autoEngines: ['claude', 'codex', 'gemini', 'grok'], autoConsent: [], grokFast: false, ...o });
  const started = (c: Ctx) => c.msgs.find((m) => m.type === 'turn_started');

  it('engine 자동 → Gemini (consented, the only engine on): the badge reason is the route', async () => {
    const g = fakeGemini(['g1'], () => geminiOk(GSID));
    const eng = new StubEngine(() => ok('c1'));
    const c = await ctx(eng, { gemini: g.dep, autoRoute: auto({ autoEngines: ['gemini'], autoConsent: ['gemini'] }) });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: '이 함수 뭐야?', engine: 'auto', model: 'auto' }, c.sink);
    expect(eng.calls).toHaveLength(0);
    expect(g.calls[0]).toMatchObject({ account: 'g1', model: 'gemini-neon', effort: 'low' });
    expect(started(c)).toMatchObject({ engine: 'gemini', model: 'gemini-neon', reason: '자동 · 설명 · 한도 불명 → Gemini Neon · G1' });
  });

  it('accountPin + engine 자동: stays on Claude even when only Gemini is on and consented (review #3)', async () => {
    const g = fakeGemini(['g1'], () => geminiOk(GSID));
    const eng = new StubEngine(() => ok('c1'));
    const c = await ctx(eng, { gemini: g.dep, autoRoute: auto({ autoEngines: ['gemini'], autoConsent: ['gemini'] }) });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: '이 함수 뭐야?', engine: 'auto', model: 'auto', accountPin: 'a' }, c.sink);
    expect(g.calls).toHaveLength(0);
    expect(eng.calls).toHaveLength(1);
    expect(started(c)).toMatchObject({ engine: 'claude', account: 'a' });
  });

  it('engine 자동 → Grok (consented); grokFast picks Grok 4.7 Build Fast', async () => {
    const g = fakeGrok((req) => grokOk(req.resumeSessionId ?? XSID));
    const c = await ctx(new StubEngine(() => ok('c1')), { grok: g.dep, autoRoute: auto({ autoEngines: ['grok'], autoConsent: ['grok'] }) });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: c.base, sessionId: null, text: '로그인 기능 구현해줘', engine: 'auto', model: 'auto' }, c.sink);
    expect(started(c)).toMatchObject({ engine: 'grok', model: 'grok-4.7', reason: expect.stringMatching(/^자동 · 구현.* → Grok 4\.7$/) });
    const f = fakeGrok((req) => grokOk(req.resumeSessionId ?? XSID));
    const d = await ctx(new StubEngine(() => ok('c1')), { grok: f.dep, autoRoute: auto({ autoEngines: ['grok'], autoConsent: ['grok'], grokFast: true }) });
    await new TurnRunner(d.deps).run({ turnId: 't1', cwd: d.base, sessionId: null, text: '로그인 기능 구현해줘', engine: 'auto' }, d.sink);
    expect(started(d)).toMatchObject({ engine: 'grok', model: 'grok-4.7-build-fast' });
  });

  it('no consent: Gemini / Grok are never used; with nothing else on, no_route answers an error naming every engine', async () => {
    const g = fakeGemini(['g1'], () => geminiOk(GSID));
    const x = fakeGrok(() => grokOk(XSID));
    const eng = new StubEngine(() => ok('c1'));
    const c = await ctx(eng, { gemini: g.dep, grok: x.dep, autoRoute: auto({ autoEngines: ['gemini', 'grok'] }) });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: '이 함수 뭐야?', engine: 'auto', model: 'auto' }, c.sink);
    expect(g.calls).toHaveLength(0);
    expect(x.calls).toHaveLength(0);
    expect(eng.calls).toHaveLength(0);
    expect(c.msgs).toEqual([{ type: 'error', turnId: 't1', message: expect.stringMatching(/^자동 분배: 쓸 수 있는 엔진 없음 — Claude: .+, GPT: .+, Gemini: .*외부 전송 동의 전.*, Grok: .*외부 전송 동의 전/) }]);
  });

  it('an engine turned off in autoEngines is skipped: GPT with more room stays unused', async () => {
    const codex = fakeCodex(codexOk('tid-1'));
    const c = await ctx(new StubEngine(() => ok('c1')), { codex: codex.engine, findRollout: async () => null, autoRoute: auto({ autoEngines: ['claude'] }) }, await usageWithGpt(10));
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'auto' }, c.sink);
    expect(codex.calls).toHaveLength(0);
    expect(started(c)).toMatchObject({ engine: 'claude' });
  });

  it('a commander turn routes to Claude only, whatever engines are on', async () => {
    const codex = fakeCodex(codexOk('tid-1'));
    const g = fakeGemini(['g1'], () => geminiOk(GSID));
    const eng = new StubEngine(() => ok('c1'));
    const c = await ctx(eng, { codex: codex.engine, gemini: g.dep, findRollout: async () => null, autoRoute: auto({ autoEngines: ['codex', 'gemini'], autoConsent: ['gemini'] }) }, await usageWithGpt(10));
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: '이 함수 뭐야?', engine: 'auto', model: 'auto', commanderHop: 1 }, c.sink);
    expect(codex.calls).toHaveLength(0);
    expect(g.calls).toHaveLength(0);
    expect(eng.calls).toHaveLength(1);
    expect(started(c)).toMatchObject({ engine: 'claude', reason: expect.stringContaining('총사령탑') });
  });

  it('engine Claude + model 자동 keeps chooseAutoModel (no chooseRoute badge)', async () => {
    const eng = new StubEngine(() => ok('c1'));
    const c = await ctx(eng, { autoRoute: auto({ autoEngines: ['gemini'], autoConsent: ['gemini'] }) });
    const text = '여러 파일에 걸친 결제 모듈 리팩터링';
    const want = chooseAutoModel({ text, attachmentCount: 0, usage: c.deps.usage.routingSnapshot(), nowMs: NOW, cooldownUntilMs: {}, protectedAccount: c.deps.protectedAccount, accounts: c.deps.accounts });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text, engine: 'claude', model: 'auto' }, c.sink);
    expect(eng.calls[0]).toMatchObject({ model: want.model });
    expect(started(c)).toMatchObject({ engine: 'claude', model: want.model, reason: expect.stringContaining(want.reason) });
  });

  it('engine Grok + model 자동 + an image → route_fit, nothing runs; ignoreFit sends it anyway', async () => {
    const g = fakeGrok((req) => grokOk(req.resumeSessionId ?? XSID));
    const c = await ctx(new StubEngine(() => ok('c1')), { grok: g.dep });
    const store = new AttachmentStore(path.join(c.base, 'att'));
    await store.init();
    const img = await store.save('a.png', PNG);
    c.deps.attachments = store;
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: c.base, sessionId: null, text: '이 화면 설명해줘', engine: 'grok', model: 'auto', attachments: [img.id] }, c.sink);
    expect(g.calls).toHaveLength(0);
    expect(c.msgs).toEqual([{ type: 'route_fit', turnId: 't1', sessionId: null, engine: 'grok', need: '이미지 입력' }]);
    c.msgs.length = 0;
    await runner.run({ turnId: 't2', cwd: c.base, sessionId: null, text: '이 화면 설명해줘', engine: 'grok', model: 'auto', attachments: [img.id], ignoreFit: true }, c.sink);
    expect(g.calls).toHaveLength(1);
    expect(started(c)).toMatchObject({ engine: 'grok', reason: expect.stringContaining('Grok 지정') });
  });

  it('an existing Gemini session: a shell cue → route_fit (every turn); ignoreFit runs it; an explain turn just runs', async () => {
    const g = fakeGemini(['g1'], (req) => geminiOk(req.resumeSessionId ?? GSID));
    const c = await ctx(new StubEngine(async () => []), { gemini: g.dep });
    await c.deps.store.set({ engine: 'gemini', account: 'g1', sessionId: GSID, cwd: '/w2', lastTurnAtMs: 1, justCompacted: false, defaultModel: 'gemini-pro', sandbox: 'read-only', createdAtMs: 1, title: 't' });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w2', sessionId: GSID, text: '테스트 돌려줘' }, c.sink);
    expect(g.calls).toHaveLength(0);
    expect(c.msgs).toEqual([{ type: 'route_fit', turnId: 't1', sessionId: GSID, engine: 'gemini', need: '셸 실행' }]);
    await runner.run({ turnId: 't2', cwd: '/w2', sessionId: GSID, text: '테스트 돌려줘', ignoreFit: true }, c.sink);
    await runner.run({ turnId: 't3', cwd: '/w2', sessionId: GSID, text: '이 함수 설명해줘' }, c.sink);
    expect(g.calls).toHaveLength(2);
  });

  it('Gemini effort: a picked xhigh becomes high', async () => {
    const g = fakeGemini(['g1'], () => geminiOk(GSID));
    const c = await ctx(new StubEngine(async () => []), { gemini: g.dep });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'gemini', model: 'gemini-pro', effort: 'xhigh' }, c.sink);
    expect(g.calls[0]).toMatchObject({ effort: 'high' });
  });

  it('#5 engine GPT + model 자동 without the codex CLI falls back to Claude and says why', async () => {
    const eng = new StubEngine(async () => [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)]);
    const c = await ctx(eng, { codex: null });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'codex', model: 'auto' }, c.sink);
    expect(eng.calls).toHaveLength(1);
    expect(started(c)).toMatchObject({ engine: 'claude', reason: expect.stringContaining('codex CLI 없음 → Claude') });
  });

  it('engine 자동 without the codex CLI: never GPT, the turn runs on Claude', async () => {
    const eng = new StubEngine(async () => [{ kind: 'init', sessionId: SID, model: 'm' }, okResult(SID)]);
    const c = await ctx(eng, { codex: null }, await usageWithGpt(10));
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w', sessionId: null, text: 'x', engine: 'auto', model: 'auto' }, c.sink);
    expect(eng.calls).toHaveLength(1);
    expect(started(c)).toMatchObject({ engine: 'claude' });
  });

  it('an existing Grok session + an image → route_fit (every turn), nothing runs', async () => {
    const g = fakeGrok((req) => grokOk(req.resumeSessionId ?? XSID));
    const c = await ctx(new StubEngine(() => ok('c1')), { grok: g.dep });
    const store = new AttachmentStore(path.join(c.base, 'att'));
    await store.init();
    const img = await store.save('a.png', PNG);
    c.deps.attachments = store;
    await c.deps.store.set({ engine: 'grok', account: 'x1', sessionId: XSID, grokSessionId: XSID, cwd: c.base, canonicalCwd: c.base, lastTurnAtMs: 1, justCompacted: false, model: 'grok-4.7', effort: 'high', permissionMode: 'default', createdAtMs: 1 });
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: c.base, sessionId: XSID, text: '이 화면 설명해줘', attachments: [img.id] }, c.sink);
    expect(g.calls).toHaveLength(0);
    expect(c.msgs).toEqual([{ type: 'route_fit', turnId: 't1', sessionId: XSID, engine: 'grok', need: '이미지 입력' }]);
  });

  it('a Grok auth failure blocks Grok in 자동 until a Grok turn succeeds', async () => {
    let fail = true;
    const g = fakeGrok((req) => (fail ? grokFail(req.resumeSessionId ?? XSID, 'not logged in', 'authentication_failed') : grokOk(req.resumeSessionId ?? XSID)));
    const c = await ctx(new StubEngine(() => ok('c1')), { grok: g.dep, autoRoute: auto({ autoEngines: ['grok'], autoConsent: ['grok'] }) });
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: c.base, sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    c.msgs.length = 0;
    await runner.run({ turnId: 't2', cwd: c.base, sessionId: null, text: '기능 구현해줘', engine: 'auto' }, c.sink);
    expect(c.msgs).toEqual([{ type: 'error', turnId: 't2', message: expect.stringContaining('Grok: Grok 인증 오류') }]);
    fail = false;
    await runner.run({ turnId: 't3', cwd: c.base, sessionId: null, text: 'x', engine: 'grok' }, c.sink);
    c.msgs.length = 0;
    await runner.run({ turnId: 't4', cwd: c.base, sessionId: null, text: '기능 구현해줘', engine: 'auto' }, c.sink);
    expect(started(c)).toMatchObject({ engine: 'grok' });
  });
});

describe('TurnRunner — ⚡ 빠르게', () => {
  const msgsOf = (c: Ctx, t: ServerMessage['type']) => c.msgs.filter((m) => m.type === t);
  it('a fast Claude turn runs on Opus with fast set; the badge says so', async () => {
    const eng = new StubEngine(() => ok('fast1'));
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', fast: true }, c.sink);
    expect(eng.calls[0]).toMatchObject({ model: 'opus', fast: true });
    expect(msgsOf(c, 'turn_started')[0]).toMatchObject({ model: 'opus' });
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ badge: { model: 'opus', modelNote: `${FAST_NOTE} → Opus` } });
  });
  it('without fast nothing changes', async () => {
    const eng = new StubEngine(() => ok('slow1'));
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi' }, c.sink);
    expect(eng.calls[0]!.fast).toBeUndefined();
    expect(eng.calls[0]).toMatchObject({ model: 'fable' });
  });
  it('only user turns: handoff, commander, cap and retry hops never carry it', () => {
    expect(fastTurn({ fast: true })).toBe(true);
    expect(fastTurn({})).toBe(false);
    expect(fastTurn({ fast: true, handoff: { fromSessionId: 's' } as never })).toBe(false);
    expect(fastTurn({ fast: true, commanderHop: 0 })).toBe(false);
    expect(fastTurn({ fast: true, bgCapHop: true as never })).toBe(false);
    expect(fastTurn({ fast: true, retryHop: true as never })).toBe(false);
  });
  it('a fast turn refused for fast mode is not a limit: no cooldown, no move, no retry — shown with 표준으로 다시 보내기', async () => {
    const eng = new StubEngine(() => [{ kind: 'init', sessionId: 'fr1', model: 'm' }, failResult('Fast mode is temporarily unavailable (cooldown)', { sessionId: 'fr1' })]);
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', fast: true }, c.sink);
    expect(eng.calls.length).toBe(1);
    expect(readCooldownUntilMs(c.deps.cooldownDir, eng.calls[0]!.account, NOW)).toBeNull();
    expect(msgsOf(c, 'turn_retry')).toEqual([]);
    expect(c.moves).toEqual([]);
    const r = msgsOf(c, 'turn_result')[0] as Extract<ServerMessage, { type: 'turn_result' }>;
    expect(r).toMatchObject({ ok: false, errorCode: 'fast_refused', errorText: expect.stringContaining('Fast mode is temporarily unavailable') });
    expect(r.fastOff).toBeUndefined();
    expect(c.deps.store.get('fr1')?.pendingRetry).toBeUndefined();
  });
  it.each([
    ['a plan-limit line naming fast mode', [failResult('API Error: 429 Fast mode rate limit exceeded', { sessionId: 'fl1' })]],
    ['a plain plan-limit line', [failResult('API Error: 429 usage limit reached', { sessionId: 'fl1' })]],
    ['a rejected rate limit', [{ kind: 'rate_limit', info: { status: 'rejected', fiveHour: null, weekly: null } }, failResult('Request failed', { sessionId: 'fl1' })]],
  ] as [string, EngineEvent[]][])('a fast turn failing on %s: no cooldown, no other account, no retry — 표준으로 다시 보내기', async (_what, tail) => {
    const eng = new StubEngine(() => [{ kind: 'init', sessionId: 'fl1', model: 'm' }, ...tail]);
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', fast: true }, c.sink);
    // No second call — and none that could carry fast onto another account's credits.
    expect(eng.calls.length).toBe(1);
    expect(eng.calls.slice(1).every((call) => !call.fast)).toBe(true);
    expect(readCooldownUntilMs(c.deps.cooldownDir, eng.calls[0]!.account, NOW)).toBeNull();
    expect(msgsOf(c, 'turn_retry')).toEqual([]);
    expect(c.moves).toEqual([]);
    expect(c.deps.store.get('fl1')?.pendingRetry).toBeUndefined();
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ ok: false, errorCode: 'fast_refused' });
  });
  it('a fast turn failing on auth keeps the usual handling (moves account), never fast_refused', async () => {
    const eng = new StubEngine((_r, call) => (call === 0 ? [{ kind: 'init', sessionId: 'fa1', model: 'm' }, failResult('Failed to authenticate (fast mode)', { sessionId: 'fa1' })] : ok('fa1')));
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', fast: true }, c.sink);
    expect(eng.calls.length).toBe(2);
    expect(msgsOf(c, 'turn_result').some((m) => (m as { errorCode?: string }).errorCode === 'fast_refused')).toBe(false);
  });
  it('stderr naming fast mode does not make a fast refusal: only the error text counts', async () => {
    const eng = new StubEngine(() => [{ kind: 'init', sessionId: 'fs1', model: 'm' }, failResult('API Error: 500 internal', { sessionId: 'fs1', stderr: 'warn: fast mode usage credits exhausted' })]);
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', fast: true }, c.sink);
    const r = msgsOf(c, 'turn_result')[0] as Extract<ServerMessage, { type: 'turn_result' }>;
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBeUndefined();
    expect(r.fastOff).toBeUndefined();
  });
  it('credits used up on a fast turn: the switch is turned off (fastOff) and the notice says so', async () => {
    const eng = new StubEngine(() => [{ kind: 'init', sessionId: 'fx1', model: 'm' }, failResult('Fast mode usage credits exhausted', { sessionId: 'fx1' })]);
    const c = await ctx(eng);
    await new TurnRunner(c.deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', fast: true }, c.sink);
    expect(msgsOf(c, 'turn_notice').map((m) => (m as { message: string }).message)).toContain(FAST_OFF_NOTICE);
    expect(msgsOf(c, 'turn_result')[0]).toMatchObject({ ok: false, errorCode: 'fast_refused', fastOff: true });
  });
  it('the CLI fell back to standard: the badge says 빠르게 → 표준으로 돎, the fast notice is said once per session and kind', async () => {
    const fell: EngineEvent = { kind: 'notice', message: '⚡ Fast mode cooldown — 쿨다운', fast: 'cooldown' };
    const eng = new StubEngine((req) => ok(req.resumeSessionId ?? 'fb1', [fell]));
    const c = await ctx(eng);
    const runner = new TurnRunner(c.deps);
    await runner.run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi', fast: true }, c.sink);
    await runner.run({ turnId: 't2', cwd: '/w/new', sessionId: 'fb1', text: 'again', fast: true }, c.sink);
    expect(msgsOf(c, 'turn_result').map((m) => (m as { badge: { modelNote: string | null } }).badge.modelNote)).toEqual([FAST_FELL_BACK_NOTE, FAST_FELL_BACK_NOTE]);
    expect(msgsOf(c, 'turn_notice').filter((m) => (m as { message: string }).message.startsWith('⚡ Fast mode')).length).toBe(1);
    expect(msgsOf(c, 'turn_result').every((m) => !(m as { fastOff?: boolean }).fastOff)).toBe(true);
  });
});
