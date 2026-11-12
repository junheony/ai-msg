import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Account } from '../../shared/accounts';
import { rootsOf, testRegistry } from '../../shared/accounts.testkit';
import type { ServerMessage } from '../../shared/protocol';
import { StubEngine } from '../engine/StubEngine';
import type { EngineEvent } from '../engine/Engine';
import { SessionIndex } from '../sessions/SessionIndex';
import { SessionStateStore } from './SessionState';
import { UsageService } from '../usage/UsageService';
import { TurnRunner, type TurnRunnerDeps, type TurnSink } from './TurnRunner';

const NOW = Date.UTC(2026, 10, 13, 3, 0, 0);
const okResult = (sid: string): EngineEvent => ({ kind: 'result', ok: true, sessionId: sid, text: 'ok', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }, costUsd: 0, numTurns: 1 } as never);

async function run(command: string, list: string[], over: { mode?: 'plan' | 'bypassPermissions' | 'default'; tool?: string } = {}) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'deck-allow-'));
  const roots = { a: path.join(base, 'a'), b: path.join(base, 'b'), c: path.join(base, 'c') } as Record<Account, string>;
  for (const r of Object.values(roots)) await fs.mkdir(r, { recursive: true });
  const store = new SessionStateStore(path.join(base, 'state.json'));
  await store.load();
  const usage = new UsageService({ accounts: testRegistry(), deckUrl: 'http://x', fetchFn: async () => ({ ok: true, json: async () => ({ cards: [] }) }) });
  const decisions: string[] = [];
  const eng = new StubEngine(async (req) => {
    decisions.push(await req.onPermission({ toolName: over.tool ?? 'Bash', input: { command }, toolUseId: 'tu1' }));
    return [{ kind: 'init', sessionId: 's1', model: 'claude-opus-5-5' }, okResult('s1')];
  });
  const deps: TurnRunnerDeps = {
    accounts: testRegistry(), engine: eng, usage, store, cooldownDir: path.join(base, 'cd'), protectedAccount: 'a', auditFile: path.join(base, 'audit.log'),
    index: new SessionIndex({ roots: rootsOf(roots), pinnedFile: path.join(base, 'p.json') }), projectsRoots: rootsOf(roots), codex: null, attachments: null,
    codexSessionsRoot: path.join(base, 'cs'), move: async () => ({ ok: true, targetDir: '', targetFile: '', copied: [] }), now: () => NOW, maxRetries: 0,
    commandAllowlist: () => list, ...(over.mode ? { defaultPermissionMode: () => over.mode! } : {}),
  };
  const asked: string[] = [];
  const msgs: ServerMessage[] = [];
  const sink: TurnSink = { emit: (m) => msgs.push(m), askPermission: async (r) => { asked.push(String(r.input.command)); return 'deny'; }, askQuestion: async () => null, signal: new AbortController().signal };
  await new TurnRunner(deps).run({ turnId: 't1', cwd: '/w/new', sessionId: null, text: 'hi' }, sink);
  const audit = (await fs.readFile(deps.auditFile, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
  return { decisions, asked, audit };
}

describe('명령 허용 목록 in a turn', () => {
  it('a listed command runs once without a card and is audited as allowlist', async () => {
    const r = await run('git status --short', ['git status']);
    expect(r.decisions).toEqual(['once']);
    expect(r.asked).toEqual([]);
    expect(r.audit[0]).toMatchObject({ toolName: 'Bash', decision: 'once', source: 'allowlist' });
    expect(JSON.stringify(r.audit)).not.toContain('--short');
  });
  it('a command outside the list gets the approval card (and the owner can still deny it)', async () => {
    const r = await run('git push origin main', ['git status']);
    expect(r.asked).toEqual(['git push origin main']);
    expect(r.decisions).toEqual(['deny']);
    expect(r.audit[0]).toMatchObject({ decision: 'deny', source: 'user' });
  });
  it('a chained command is not covered by its first word', async () => {
    const r = await run('git status && rm -rf ~', ['git status']);
    expect(r.asked).toHaveLength(1);
    expect(r.decisions).toEqual(['deny']);
  });
  it('only shell tools are covered', async () => {
    const r = await run('git status', ['git status'], { tool: 'Write' });
    expect(r.asked).toHaveLength(1);
  });
  it('an empty list changes nothing', async () => {
    const r = await run('ls', []);
    expect(r.asked).toEqual(['ls']);
  });
});
