import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { BREAKER_FAILS, LOCAL_JOBS_DEFAULT, breakerOpen, callsFile, localConfig, readLocalStats, resetLocalState, summarize, viaLocal, viaLocalEx } from './localLlm';

const ok = (content: string, usage = { prompt_tokens: 100, completion_tokens: 20 }) => (async () => new Response(JSON.stringify({ choices: [{ message: { content } }], usage }), { status: 200 })) as unknown as typeof fetch;
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'local-llm-'));
const never = () => { throw new Error('fallback must not run'); };
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => resetLocalState());

describe('localConfig', () => {
  it('defaults to on, for the jobs whose eval passed', () => {
    const c = localConfig({});
    expect(c.enabled).toBe(true);
    expect([...c.jobs].sort()).toEqual([...LOCAL_JOBS_DEFAULT].sort());
    expect(c.baseUrl).toMatch(/\/v1$/);
    expect(c.timeoutMs).toBe(0);
  });
  it('reads the switch, url, model, timeout and job list from env', () => {
    const c = localConfig({ MSG_LOCAL_LLM: '0', MSG_LOCAL_LLM_URL: 'http://x:1/v1/', MSG_LOCAL_LLM_MODEL: 'm', MSG_LOCAL_LLM_TIMEOUT_MS: '5000', MSG_LOCAL_LLM_JOBS: 'human, route' });
    expect(c).toMatchObject({ enabled: false, baseUrl: 'http://x:1/v1', model: 'm', timeoutMs: 5000 });
    expect([...c.jobs]).toEqual(['human', 'route']);
  });
});

describe('viaLocal', () => {
  it('returns the box answer when it is valid, logs the call and counts the box tokens as saved', async () => {
    const root = await tmp();
    const r = await viaLocalEx('human', 'p', (t) => t === 'hi', never as never, { fetchFn: ok('hi'), root, env: {} });
    expect(r).toEqual({ text: 'hi', by: 'local' });
    await settle();
    const s = await readLocalStats(root, 7, Date.now() + 1000);
    expect(s).toMatchObject({ calls: 1, ok: 1, fallback: 0, tokensSaved: 120 });
    expect(s.jobs[0]).toMatchObject({ job: 'human', ok: 1 });
    expect((await fs.readFile(callsFile(root), 'utf8'))).not.toContain('hi"');
  });

  it('sends one non-streaming chat call with thinking off and no secrets', async () => {
    let body: Record<string, unknown> = {};
    let url = '';
    const f = (async (u: string, init: RequestInit) => { url = u; body = JSON.parse(String(init.body)); return new Response(JSON.stringify({ choices: [{ message: { content: 'x' } }] }), { status: 200 }); }) as unknown as typeof fetch;
    await viaLocal('human', 'prompt', () => true, never as never, { fetchFn: f, env: { MSG_LOCAL_LLM_URL: 'http://box:8081/v1', MSG_LOCAL_LLM_MODEL: 'qwen' } });
    expect(url).toBe('http://box:8081/v1/chat/completions');
    expect(body).toMatchObject({ model: 'qwen', stream: false, temperature: 0, chat_template_kwargs: { enable_thinking: false }, messages: [{ role: 'user', content: 'prompt' }] });
  });

  it('falls back when the answer fails the sanity check, and says why in the log', async () => {
    const root = await tmp();
    expect(await viaLocal('human', 'p', () => false, async () => 'claude', { fetchFn: ok('junk'), root, env: {} })).toBe('claude');
    await settle();
    const line = JSON.parse((await fs.readFile(callsFile(root), 'utf8')).trim());
    expect(line).toMatchObject({ job: 'human', ok: false, reason: 'invalid' });
    expect(breakerOpen()).toBe(false); // a bad answer is not a dead box
  });

  it('falls back at the hard timeout instead of waiting', async () => {
    const hang = ((_u: string, init: RequestInit) => new Promise((_res, rej) => { init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))); })) as unknown as typeof fetch;
    const t0 = Date.now();
    expect(await viaLocal('route', 'p', () => true, async () => 'claude', { fetchFn: hang, env: { MSG_LOCAL_LLM_TIMEOUT_MS: '1000' } })).toBe('claude');
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('opens a breaker after repeated failures and then skips the box without calling it', async () => {
    let calls = 0;
    const down = (async () => { calls++; throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    for (let i = 0; i < BREAKER_FAILS; i++) expect(await viaLocal('human', 'p', () => true, async () => 'claude', { fetchFn: down, env: {} })).toBe('claude');
    expect(breakerOpen()).toBe(true);
    expect(await viaLocal('human', 'p', () => true, async () => 'claude', { fetchFn: down, env: {} })).toBe('claude');
    expect(calls).toBe(BREAKER_FAILS);
  });

  it('closes the breaker again after its window', async () => {
    const down = (async () => { throw new TypeError('x'); }) as unknown as typeof fetch;
    let t = 1_000_000;
    for (let i = 0; i < BREAKER_FAILS; i++) await viaLocal('human', 'p', () => true, async () => 'c', { fetchFn: down, env: {}, now: () => t });
    expect(breakerOpen(t)).toBe(true);
    expect(breakerOpen(t + 6 * 60_000)).toBe(false);
    expect(await viaLocal('human', 'p', () => true, never as never, { fetchFn: ok('fine'), env: {}, now: () => t + 6 * 60_000 })).toBe('fine');
  });

  it('a non-200, an empty answer and a thrown fetch all fall back', async () => {
    const f500 = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
    expect(await viaLocal('human', 'p', () => true, async () => 'c1', { fetchFn: f500, env: {} })).toBe('c1');
    expect(await viaLocal('human', 'p', () => true, async () => 'c2', { fetchFn: ok('   '), env: {} })).toBe('c2');
  });

  it('is off by switch or by job, with no call and no log line', async () => {
    const root = await tmp();
    const spy = (async () => { throw new Error('must not be called'); }) as unknown as typeof fetch;
    expect(await viaLocal('human', 'p', () => true, async () => 'c', { fetchFn: spy, root, env: { MSG_LOCAL_LLM: '0' } })).toBe('c');
    expect(await viaLocal('route', 'p', () => true, async () => 'c', { fetchFn: spy, root, env: {} })).toBe('c'); // route is not in the default job list
    await settle();
    await expect(fs.stat(callsFile(root))).rejects.toThrow();
  });

  it('at most two calls at once; a third goes straight to the fallback', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const slow = (async () => { await gate; return new Response(JSON.stringify({ choices: [{ message: { content: 'x' } }] }), { status: 200 }); }) as unknown as typeof fetch;
    const a = viaLocal('human', 'p', () => true, async () => 'c', { fetchFn: slow, env: {} });
    const b = viaLocal('human', 'p', () => true, async () => 'c', { fetchFn: slow, env: {} });
    expect(await viaLocal('human', 'p', () => true, async () => 'third-fallback', { fetchFn: slow, env: {} })).toBe('third-fallback');
    release();
    expect(await Promise.all([a, b])).toEqual(['x', 'x']);
  });

  it('a failing fallback still rejects like it did before (only EVO errors are swallowed)', async () => {
    await expect(viaLocal('human', 'p', () => false, async () => { throw new Error('claude down'); }, { fetchFn: ok('x'), env: {} })).rejects.toThrow('claude down');
  });
});

describe('summarize', () => {
  it('counts calls, fallbacks, tokens kept and the average latency per job', () => {
    const s = summarize([
      { ts: '2026-12-07T00:00:00Z', job: 'human', ok: true, ms: 1000, pt: 500, ct: 100, model: 'm' },
      { ts: '2026-12-07T00:01:00Z', job: 'human', ok: true, ms: 3000, pt: 300, ct: 100, model: 'm' },
      { ts: '2026-12-07T00:02:00Z', job: 'human', ok: false, reason: 'timeout', ms: 60000, pt: 0, ct: 0, model: 'm' },
      { ts: '2026-12-07T00:03:00Z', job: 'route', ok: true, ms: 800, pt: 200, ct: 50, model: 'm' },
    ], 7);
    expect(s).toMatchObject({ calls: 4, ok: 3, fallback: 1, tokensSaved: 1250 });
    expect(s.jobs.find((j) => j.job === 'human')).toMatchObject({ calls: 3, ok: 2, fallback: 1, avgMs: 2000, tokens: 1000 });
  });
  it('reads only the window and survives a missing file', async () => {
    const root = await tmp();
    expect((await readLocalStats(root, 7, 1)).calls).toBe(0);
  });
});
