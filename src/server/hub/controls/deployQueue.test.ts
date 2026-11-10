import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDeployQueue, MAX_WAIT_BUSY_MS, MIN_GAP_MS, type ServerActivity } from './deployQueue';

async function setup(o: { running?: number; draining?: boolean } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deploy-queue-'));
  let now = 1_000_000_000;
  let pid: number | null = 100;
  let act: ServerActivity = { pid: 100, draining: o.draining ?? false, running: o.running ?? 0 };
  const signals: number[] = [];
  const q = createDeployQueue({ dir, now: () => now, mainPid: async () => pid, activity: async () => act, drainSignal: async (p) => { signals.push(p); } });
  return { q, signals, advance: (ms: number) => { now += ms; }, setAct: (a: ServerActivity) => { act = a; }, setPid: (p: number | null) => { pid = p; } };
}

describe('deploy queue', () => {
  it('three merges make one drain signal (SIGUSR2 once), not three restarts', async () => {
    const s = await setup();
    await s.q.request('autopilot', 'a1');
    await s.q.request('loop', 'b2');
    await s.q.request('job-x', 'c3');
    expect(await s.q.flush()).toMatchObject({ action: 'signaled', pending: 3, pid: 100 });
    // the unit is draining now: a flush (another tick, another job) never sends a second signal — that would force the drain
    s.setAct({ pid: 100, draining: true, running: 2 });
    await s.q.request('autopilot', 'd4');
    expect(await s.q.flush()).toMatchObject({ action: 'wait' });
    s.advance(MIN_GAP_MS + 1);
    s.setAct({ pid: 100, draining: false, running: 0 }); // still the same pid: the drain has not finished
    expect(await s.q.flush()).toMatchObject({ action: 'wait' });
    expect(s.signals).toEqual([100]);
  });
  it('after the restart (new pid) the served requests are dropped and later ones wait out the 20 minutes', async () => {
    const s = await setup();
    await s.q.request('a', '1');
    await s.q.flush();
    s.advance(60_000);
    s.setPid(200);
    s.setAct({ pid: 200, draining: false, running: 0 });
    await s.q.request('a', '2');
    expect(await s.q.flush()).toMatchObject({ action: 'wait', pending: 1 });
    s.advance(MIN_GAP_MS);
    expect(await s.q.flush()).toMatchObject({ action: 'signaled', pid: 200, pending: 1 });
    expect(s.signals).toEqual([100, 200]);
  });
  it('waits for sessions to be idle, but not forever', async () => {
    const s = await setup({ running: 2 });
    await s.q.request('a', '1');
    expect(await s.q.flush()).toMatchObject({ action: 'wait' });
    s.advance(MAX_WAIT_BUSY_MS);
    expect(await s.q.flush()).toMatchObject({ action: 'signaled' });
    expect(s.signals).toEqual([100]);
  });
  it('an unreadable activity file is not "idle"', async () => {
    const s = await setup();
    s.setAct(null);
    await s.q.request('a', '1');
    expect(await s.q.flush()).toMatchObject({ action: 'wait' });
  });
  it('an activity file from an earlier process says nothing about this one', async () => {
    const s = await setup();
    s.setAct({ pid: 99, draining: true, running: 3 });
    await s.q.request('a', '1');
    expect(await s.q.flush()).toMatchObject({ action: 'signaled' });
  });
  it('the same request twice is one; an empty queue is idle', async () => {
    const s = await setup();
    expect(await s.q.flush()).toEqual({ action: 'idle' });
    await s.q.request('a', '1');
    await s.q.request('a', '1');
    expect(await s.q.pending()).toHaveLength(1);
  });
});
