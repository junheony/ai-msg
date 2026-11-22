import { describe, expect, it } from 'vitest';
import { createStateCache } from './stateCache';

/** A load the test finishes by hand: `calls` counts them, `finish(i, v)` resolves the i-th. */
function manualLoad() {
  const pending: { resolve: (v: { n: number }) => void; reject: (e: Error) => void }[] = [];
  return {
    load: () => new Promise<{ n: number }>((resolve, reject) => { pending.push({ resolve, reject }); }),
    get calls() { return pending.length; },
    finish: (i: number, n: number) => pending[i]!.resolve({ n }),
    fail: (i: number) => pending[i]!.reject(new Error('boom')),
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('ctl/state cache (stateCache)', () => {
  it('first call waits; within the TTL the same value comes back without a load', async () => {
    let t = 0;
    const m = manualLoad();
    const c = createStateCache(m.load, { ttlMs: 2000, waitMs: 50, now: () => t });
    const first = c.get();
    await tick();
    m.finish(0, 1);
    expect(await first).toEqual({ n: 1 });
    t = 1999;
    expect(await c.get()).toEqual({ n: 1 });
    expect(m.calls).toBe(1);
  });

  it('past the TTL a slow rebuild gives the last value marked stale (with its age); the next call has the new one', async () => {
    let t = 0;
    const m = manualLoad();
    const c = createStateCache(m.load, { ttlMs: 2000, waitMs: 30, now: () => t });
    const p = c.get(); await tick(); m.finish(0, 1); await p;
    t = 2500;
    const started = Date.now();
    expect(await c.get()).toEqual({ n: 1, stale: { ageMs: 2500 } });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(m.calls).toBe(2);
    expect(await c.get()).toEqual({ n: 1, stale: { ageMs: 2500 } }); // still running: joined, not a third load
    expect(m.calls).toBe(2);
    m.finish(1, 2);
    await tick();
    expect(await c.get()).toEqual({ n: 2 });
  });

  it('a rebuild that beats the wait is served fresh', async () => {
    let t = 0;
    const m = manualLoad();
    const c = createStateCache(m.load, { ttlMs: 10, waitMs: 500, now: () => t });
    const p = c.get(); await tick(); m.finish(0, 1); await p;
    t = 20;
    const q = c.get();
    await wait(5);
    m.finish(1, 2);
    expect(await q).toEqual({ n: 2 });
  });

  it('a failed rebuild keeps the last value (stale); after a mutation the caller waits for a fresh build', async () => {
    let t = 0;
    const m = manualLoad();
    const c = createStateCache(m.load, { ttlMs: 10, waitMs: 20, now: () => t });
    const p = c.get(); await tick(); m.finish(0, 1); await p;
    t = 50;
    const q = c.get(); await tick(); m.fail(1);
    expect(await q).toEqual({ n: 1, stale: { ageMs: 50 } });
    c.invalidate();
    let done = false;
    const r = c.get().then((v) => { done = true; return v; });
    await wait(40); // longer than waitMs: a mutation's answer is never the old screen
    expect(done).toBe(false);
    m.finish(2, 3);
    expect(await r).toEqual({ n: 3 });
  });

  it('a mutation during a rebuild: that rebuild is not trusted, a new one runs after it', async () => {
    const m = manualLoad();
    const c = createStateCache(m.load, { ttlMs: 1000, waitMs: 20, now: () => 0 });
    const p = c.get(); await tick();
    c.invalidate();
    const q = c.get();
    m.finish(0, 1);
    expect(await p).toEqual({ n: 1 });
    await tick();
    expect(m.calls).toBe(2);
    m.finish(1, 2);
    expect(await q).toEqual({ n: 2 });
  });
});
