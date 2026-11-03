import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { carryGrokSession, grokCarryFallbackNotice, grokCarryFallbackPrompt, grokCarryNotice } from './grokCarry';

let base: string;
let x1: string;
let x2: string;
const ID = 'sess-1';
const GROUP = '%2Ftmp%2Fproj';
const chat = [
  { type: 'user', content: [{ type: 'text', text: '<user_query>ls 해줘</user_query>' }] },
  { type: 'assistant', content: '봤어요' },
].map((l) => JSON.stringify(l)).join('\n') + '\n';

async function seed(): Promise<string> {
  const dir = path.join(x1, 'sessions', GROUP, ID);
  await fs.mkdir(path.join(dir, 'sub'), { recursive: true });
  await fs.writeFile(path.join(dir, 'summary.json'), JSON.stringify({ id: ID, grok_home: x1, cwd: '/tmp/proj' }));
  await fs.writeFile(path.join(dir, 'chat_history.jsonl'), chat);
  await fs.writeFile(path.join(dir, 'session.lock'), 'pid');
  await fs.writeFile(path.join(dir, 'sub', 'a.txt'), 'A');
  await fs.writeFile(path.join(dir, 'sub', 'x.lock'), 'pid');
  return dir;
}
const listing = async (dir: string): Promise<string[]> => (await fs.readdir(dir, { recursive: true })).map(String).sort();

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'deck-grokcarry-')));
  x1 = path.join(base, 'grok');
  x2 = path.join(base, 'grok-x2');
  await fs.mkdir(x1);
  await fs.mkdir(x2, { mode: 0o700 });
});
afterEach(async () => { await fs.rm(base, { recursive: true, force: true }); });

describe('carryGrokSession', () => {
  it('copies to the same relative path, skips *.lock, 0700 dirs, rewrites grok_home, leaves the original as it was', async () => {
    const src = await seed();
    const before = await listing(src);
    const out = await carryGrokSession({ fromHome: x1, toHome: x2, sessionId: ID });
    expect(out).toBe(path.join(x2, 'sessions', GROUP, ID));
    expect(await listing(out)).toEqual(['chat_history.jsonl', 'sub', 'sub/a.txt', 'summary.json']);
    expect(await fs.readFile(path.join(out, 'chat_history.jsonl'), 'utf8')).toBe(chat);
    expect(await fs.readFile(path.join(out, 'sub', 'a.txt'), 'utf8')).toBe('A');
    expect(JSON.parse(await fs.readFile(path.join(out, 'summary.json'), 'utf8'))).toEqual({ id: ID, grok_home: x2, cwd: '/tmp/proj' });
    expect((await fs.stat(out)).mode & 0o777).toBe(0o700);
    expect((await fs.stat(path.join(out, 'sub'))).mode & 0o777).toBe(0o700);
    expect(await listing(src)).toEqual(before);
    expect(JSON.parse(await fs.readFile(path.join(src, 'summary.json'), 'utf8')).grok_home).toBe(x1);
    // No temp dir left beside it.
    expect(await fs.readdir(path.join(x2, 'sessions', GROUP))).toEqual([ID]);
  });

  it('replaces a stale copy already on the target seat', async () => {
    await seed();
    const stale = path.join(x2, 'sessions', GROUP, ID);
    await fs.mkdir(stale, { recursive: true });
    await fs.writeFile(path.join(stale, 'old.txt'), 'old');
    const out = await carryGrokSession({ fromHome: x1, toHome: x2, sessionId: ID });
    expect(await listing(out)).not.toContain('old.txt');
    expect(await fs.readdir(path.join(x2, 'sessions', GROUP))).toEqual([ID]);
  });

  it('refuses a symlink inside the session and leaves no partial copy', async () => {
    const src = await seed();
    await fs.writeFile(path.join(base, 'secret'), 's');
    await fs.symlink(path.join(base, 'secret'), path.join(src, 'sub', 'link'));
    await expect(carryGrokSession({ fromHome: x1, toHome: x2, sessionId: ID })).rejects.toThrow(/심볼릭 링크/);
    expect(await fs.readdir(path.join(x2, 'sessions', GROUP))).toEqual([]);
  });

  it('refuses a symlinked target sessions dir, a missing session, and an unreadable summary', async () => {
    await seed();
    await fs.mkdir(path.join(base, 'elsewhere'));
    await fs.symlink(path.join(base, 'elsewhere'), path.join(x2, 'sessions'));
    await expect(carryGrokSession({ fromHome: x1, toHome: x2, sessionId: ID })).rejects.toThrow(/디렉터리가 아님/);
    await fs.rm(path.join(x2, 'sessions'));
    await expect(carryGrokSession({ fromHome: x1, toHome: x2, sessionId: 'nope' })).rejects.toThrow(/원래 세션 폴더 없음/);
    await fs.writeFile(path.join(x1, 'sessions', GROUP, ID, 'summary.json'), '{half');
    await expect(carryGrokSession({ fromHome: x1, toHome: x2, sessionId: ID })).rejects.toThrow();
    expect(await fs.readdir(path.join(x2, 'sessions', GROUP))).toEqual([]);
  });
});

describe('grokCarry notices and fallback prompt', () => {
  it('names the seats', () => {
    expect(grokCarryNotice('x1', 'x2', 'limit')).toBe('X1 한도 → X2 로 이어서 진행');
    expect(grokCarryNotice('x2', 'x1', 'logout')).toBe('X2 로그인 없음 → X1 로 이어서 진행');
    expect(grokCarryFallbackNotice('x1', 'x2', 'limit', 'boom')).toBe('X1 한도 → X2 로 이어서 진행 — 세션을 옮기지 못해(boom) 새 세션에 이전 대화 발췌를 붙여 시작');
  });

  it('the fallback prompt carries the earlier conversation, then the request', async () => {
    await seed();
    const p = await grokCarryFallbackPrompt({ fromHome: x1, sessionId: ID, from: 'x1', to: 'x2', request: '계속해' });
    expect(p).toContain('Grok X1 세션을 X2 로 옮기지 못해');
    expect(p).toContain('**사용자:** ls 해줘\n\n**Grok:** 봤어요');
    expect(p.endsWith('이어서 할 요청:\n\n계속해')).toBe(true);
    // No readable history: still a prompt, with the empty-excerpt line.
    expect(await grokCarryFallbackPrompt({ fromHome: x1, sessionId: 'nope', from: 'x1', to: 'x2', request: 'r' })).toContain('(발췌할 이전 대화가 없습니다)');
  });
});
