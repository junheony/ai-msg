import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDeployQueue, loginOpen, MAX_WAIT_BUSY_MS, MIN_GAP_MS, scheduleOf, WINDOW_MS, writeLoginMarker, type ServerActivity } from './deployQueue';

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
    expect(await s.q.flush()).toMatchObject({ action: 'wait', pending: 3 }); // collecting
    s.advance(WINDOW_MS);
    expect(await s.q.flush()).toMatchObject({ action: 'signaled', pending: 3, pid: 100 });
    // the unit is draining now: a flush (another tick, another job) never sends a second signal — that would force the drain
    s.setAct({ pid: 100, draining: true, running: 2 });
    await s.q.request('autopilot', 'd4');
    expect(await s.q.flush()).toMatchObject({ action: 'wait' });
    s.advance(MIN_GAP_MS + WINDOW_MS + 1);
    s.setAct({ pid: 100, draining: false, running: 0 }); // still the same pid: the drain has not finished
    expect(await s.q.flush()).toMatchObject({ action: 'wait' });
    expect(s.signals).toEqual([100]);
  });
  it('after the restart (new pid) the served requests are dropped and later ones wait out the window and the gap', async () => {
    const s = await setup();
    await s.q.request('a', '1');
    s.advance(WINDOW_MS);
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
    s.advance(WINDOW_MS);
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
    s.advance(WINDOW_MS);
    expect(await s.q.flush()).toMatchObject({ action: 'signaled' });
  });
  it('the same request twice is one; an empty queue is idle', async () => {
    const s = await setup();
    expect(await s.q.flush()).toEqual({ action: 'idle' });
    await s.q.request('a', '1');
    await s.q.request('a', '1');
    expect(await s.q.pending()).toHaveLength(1);
  });
  it('urgent (--now) skips the window and the gap, but still waits for a drain in progress', async () => {
    const s = await setup();
    await s.q.request('a', '1');
    await s.q.flush(); // (window not over: waits)
    expect(s.signals).toEqual([]);
    await s.q.request('a', '1', { urgent: true }); // same request, now urgent
    expect(await s.q.pending()).toHaveLength(1);
    expect(await s.q.flush()).toMatchObject({ action: 'signaled', pid: 100 });
    s.advance(60_000);
    s.setPid(200); s.setAct({ pid: 200, draining: false, running: 0 });
    await s.q.request('b', '2', { urgent: true }); // one minute after the last signal: no 30-min gap for urgent
    expect(await s.q.flush()).toMatchObject({ action: 'signaled', pid: 200 });
  });
  it('urgent ignores busy sessions and an open login (the owner asked for it now); a normal request waits for them', async () => {
    const s = await setup({ running: 1 });
    await s.q.request('a', '1', { urgent: true });
    expect(await s.q.flush()).toMatchObject({ action: 'signaled' });
  });
  it('schedule: due at oldest + window, not before the gap after the last signal', () => {
    const r = (at: number, urgent = false) => ({ id: String(at), by: 'a', ref: String(at), at, ...(urgent ? { urgent } : {}) });
    expect(scheduleOf([], { lastSignalAt: 0, signalPid: null }, 5)).toEqual({ pending: 0, applyAt: null, urgent: false });
    expect(scheduleOf([r(1000), r(2000)], { lastSignalAt: 0, signalPid: null }, 5000)).toEqual({ pending: 2, applyAt: 1000 + WINDOW_MS, urgent: false });
    expect(scheduleOf([r(1000)], { lastSignalAt: 900, signalPid: 1 }, 5000).applyAt).toBe(900 + MIN_GAP_MS);
    expect(scheduleOf([r(1000, true)], { lastSignalAt: 900, signalPid: 1 }, 5000)).toMatchObject({ applyAt: 5000, urgent: true });
  });
  it('an open login window (marker file) is a session that holds the restart; a stale marker is not', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deploy-login-'));
    expect(await loginOpen(dir)).toBe(false);
    writeLoginMarker(dir, 'g1', 1_000);
    expect(await loginOpen(dir, 1_000 + 60_000)).toBe(true);
    expect(await loginOpen(dir, 1_000 + 12 * 60_000)).toBe(false);
    writeLoginMarker(dir, null);
    expect(await loginOpen(dir, 1_000)).toBe(false);
  });
});
