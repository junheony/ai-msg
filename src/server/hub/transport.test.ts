import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { errorText, loopBudgetSignal, withLastGood } from './shared';
import { createSpawnGate, createSystemdShow, fetchJsonWithTimeout, parseSystemdBlocks } from './status';

/* The hub's false 시간 초과: a pass starts dozens of children, and each spawn blocks the event loop. A stall longer than a
   probe's budget used to abort every probe in flight the moment it ended, because timers run before socket reads. */

const SERVER = `
  const http = require('node:http');
  http.createServer((req, res) => {
    if (req.url === '/silent') return;
    setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); }, 150);
  }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });
`;
const block = (ms: number): void => { const end = Date.now() + ms; while (Date.now() < end); };
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('probes on a stalled event loop', () => {
  let child: ChildProcess, base = '';
  beforeAll(async () => {
    child = spawn(process.execPath, ['-e', SERVER], { stdio: ['ignore', 'pipe', 'inherit'] });
    const port = await new Promise<string>((resolve) => child.stdout!.once('data', (d: Buffer) => resolve(d.toString().trim())));
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(() => { child.kill(); });

  it('a stall longer than the budget costs the budget at most two ticks: the answer already in hand is read, not aborted (fake clock, controlled fetch)', async () => {
    // Deterministic: no server, no wall clock. A stub fetch stands in for "the answer is in the socket buffer" and the fake
    // clock jumps 1.5 s inside one loop turn, i.e. the stall. AbortSignal.timeout(600) would be spent by that jump.
    vi.useFakeTimers();
    try {
      const realFetch = globalThis.fetch;
      let answer: (r: Response) => void = () => {};
      let signal: AbortSignal | null | undefined;
      globalThis.fetch = ((_url: unknown, init?: RequestInit) => {
        signal = init?.signal;
        return new Promise<Response>((resolve, reject) => { answer = resolve; init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)); });
      }) as typeof fetch;
      try {
        const pending = fetchJsonWithTimeout('http://hub.test/ok', 600).then((v) => ({ v }), (err: unknown) => ({ err }));
        vi.setSystemTime(Date.now() + 1_500); // the stall: the clock jumps, no timer ran in between
        await vi.advanceTimersByTimeAsync(100); // the first tick after the stall is charged at most two ticks (200 ms) of the 600
        expect(signal!.aborted).toBe(false);
        answer(new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }));
        expect(await pending).toEqual({ v: { ok: true } });
      } finally { globalThis.fetch = realFetch; }
    } finally { vi.useRealTimers(); }
  });
  it('loopBudgetSignal: a stall is charged two ticks, ordinary time is charged in full, and three budgets of wall time end it regardless (fake clock)', async () => {
    vi.useFakeTimers();
    try {
      let now = 0;
      const b = loopBudgetSignal(600, () => now);
      now = 1_500; await vi.advanceTimersByTimeAsync(100); // one stalled tick: 600 - 200 = 400 left, hard stop is 1800
      expect(b.signal.aborted).toBe(false);
      now = 1_700; await vi.advanceTimersByTimeAsync(100); // 200 more -> 200 left
      expect(b.signal.aborted).toBe(false);
      now = 1_900; await vi.advanceTimersByTimeAsync(100); // 200 more -> spent (and past the hard stop)
      expect(b.signal.aborted).toBe(true);
      expect(errorText(b.signal.reason)).toBe('시간 초과');
      b.clear();
      let t2 = 0;
      const c = loopBudgetSignal(600, () => t2);
      for (let i = 0; i < 6; i++) { t2 += 100; await vi.advanceTimersByTimeAsync(100); } // unstalled: 6 x 100 ms = 600 ms ends it
      expect(c.signal.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it('still times out on a server that really stays silent', async () => {
    const started = Date.now();
    const err = await fetchJsonWithTimeout(`${base}/silent`, 300).catch((e: unknown) => e);
    expect(errorText(err)).toBe('시간 초과');
    expect(Date.now() - started).toBeLessThan(5_000);
  });
  it('cuts a silent source off at three budgets even if every tick stalls', async () => {
    const pending = fetchJsonWithTimeout(`${base}/silent`, 400).catch((e: unknown) => e);
    const started = Date.now();
    while (Date.now() - started < 1_300) { block(250); await sleep(1); }
    expect(errorText(await pending)).toBe('시간 초과');
  });
});

describe('createSpawnGate', () => {
  it('keeps at most `limit` children alive and yields to the loop between starts', async () => {
    const gate = createSpawnGate(2);
    let alive = 0, peak = 0, startsSinceYield = 0, maxBurst = 0;
    const yielder = setInterval(() => { startsSinceYield = 0; }, 0);
    const loop = (): void => { startsSinceYield = 0; if (running) setImmediate(loop); };
    let running = true;
    loop();
    const out = await Promise.all(Array.from({ length: 12 }, (_, i) => gate<number>((done) => {
      alive++; startsSinceYield++;
      peak = Math.max(peak, alive); maxBurst = Math.max(maxBurst, startsSinceYield);
      setTimeout(() => { alive--; done(i); }, 2);
    })));
    running = false;
    clearInterval(yielder);
    expect(out).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(peak).toBe(2);
    expect(maxBurst).toBe(1);
  });
});

describe('systemctl batching', () => {
  const block1 = 'LoadState=loaded\nActiveState=active\nResult=success\n', block2 = 'LoadState=not-found\nActiveState=inactive\n';
  it('maps blank-line separated blocks to the units in order, and refuses a count mismatch', () => {
    const m = parseSystemdBlocks(`${block1}\n${block2}\n`, ['a.service', 'b.service'])!;
    expect(m.get('a.service')).toEqual({ LoadState: 'loaded', ActiveState: 'active', Result: 'success' });
    expect(m.get('b.service')!.LoadState).toBe('not-found');
    expect(parseSystemdBlocks(block1, ['a.service', 'b.service'])).toBeNull();
  });
  it('one child answers every unit asked for in the same moment, duplicates included', async () => {
    const calls: string[][] = [];
    const show = createSystemdShow(async (units) => { calls.push(units); return units.map(() => block1).join('\n'); });
    const [a, b, a2] = await Promise.all([show('a.service'), show('b.service'), show('a.service')]);
    expect(calls).toEqual([['a.service', 'b.service']]);
    expect(a!.ActiveState).toBe('active');
    expect(b!.ActiveState).toBe('active');
    expect(a2).toEqual(a);
  });
  it('a flaky user bus is retried, then answered from the last good reading, and only then from nothing', async () => {
    let now = 1_000_000, mode: 'ok' | 'flake-once' | 'down' = 'ok', calls = 0;
    const show = createSystemdShow(async () => {
      calls++;
      if (mode === 'down' || (mode === 'flake-once' && calls === 1)) return null;
      return block1;
    }, () => now);
    expect((await show('a.service'))!.ActiveState).toBe('active');
    mode = 'flake-once'; calls = 0;
    expect((await show('a.service'))!.ActiveState).toBe('active');
    expect(calls).toBe(2);
    mode = 'down';
    expect((await show('a.service'))!.ActiveState).toBe('active'); // last good
    expect(await show('never-seen.service')).toBeNull();
    now += 6 * 60_000;
    expect(await show('a.service')).toBeNull(); // too old to stand in
  });
});

describe('withLastGood', () => {
  it('stands in on a timeout within the limit, never on a refused connection or an HTTP error', async () => {
    let now = 0, next: unknown = { n: 1 };
    const f = withLastGood(async () => { if (next instanceof Error) throw next; return next; }, () => now);
    await expect(f('u', 1)).resolves.toEqual({ n: 1 });
    next = new DOMException('probe budget spent', 'TimeoutError');
    now = 4 * 60_000;
    await expect(f('u', 1)).resolves.toEqual({ n: 1 });
    next = new Error('HTTP 503');
    await expect(f('u', 1)).rejects.toThrow('HTTP 503');
    next = new Error('fetch failed');
    await expect(f('u', 1)).rejects.toThrow('fetch failed');
    next = new DOMException('probe budget spent', 'TimeoutError');
    now = 6 * 60_000;
    await expect(f('u', 1)).rejects.toThrow('probe budget spent');
    await expect(f('other', 1)).rejects.toThrow('probe budget spent');
  });
});
