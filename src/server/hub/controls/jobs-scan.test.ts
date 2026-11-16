// 2026-11-16 hotfix: every poller (boss, usage audit, loop, autopilot, 개요) scanned all job folders at once and the server
// held 10k+ file handles and stopped answering. list() now shares one bounded scan, reused briefly, and frees its handles.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createJobs } from './jobs';

const openFds = () => fsSync.readdirSync('/proc/self/fd').length;
const N = 150;

describe('jobs.list scan', () => {
  let home: string;
  let t = Date.parse('2026-11-16T04:00:00Z');
  const mkJob = async (name: string) => {
    const d = path.join(home, 'jobs', name);
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'BRIEF.md'), `# ${name}\n\nbrief\n`);
    await fs.writeFile(path.join(d, 'REPORT.md'), '# r\n\nSTATUS: DONE\n');
    await fs.writeFile(path.join(d, 'account.txt'), 'b\n');
    await fs.writeFile(path.join(d, 'run.log'), 'log\n');
  };

  beforeAll(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'jobs-scan-'));
    for (let i = 0; i < N; i++) await mkJob(`20261116-job-${i}`);
  });
  afterAll(async () => { await fs.rm(home, { recursive: true, force: true }); });
  afterEach(() => { vi.restoreAllMocks(); });
  // jobs.ts stamps/compares cache age with performance.now(); drive only that clock so file IO and load can't move it.
  const fakeClock = () => {
    let ms = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => ms);
    return { advance: (d: number) => { ms += d; } };
  };

  it('callers at the same time share one scan; a finished scan is reused for listReuseMs, then rescanned', async () => {
    const clock = fakeClock();
    const jobs = createJobs({ home, now: () => t, listReuseMs: 150, msgRoot: path.join(home, '.msg') } as Parameters<typeof createJobs>[0]);
    const all = await Promise.all(Array.from({ length: 12 }, () => jobs.list(Number.MAX_SAFE_INTEGER)));
    for (const r of all) expect(r.length).toBe(N);
    await mkJob('20261116-job-new');
    expect((await jobs.list(Number.MAX_SAFE_INTEGER)).length).toBe(N);
    clock.advance(149);
    expect((await jobs.list(Number.MAX_SAFE_INTEGER)).length).toBe(N);
    clock.advance(1);
    try {
      expect((await jobs.list(Number.MAX_SAFE_INTEGER)).length).toBe(N + 1);
    } finally {
      await fs.rm(path.join(home, 'jobs', '20261116-job-new'), { recursive: true, force: true });
    }
  });

  it('listReuseMs 0 wins over scanTtlMs 60000 when both are given: no reuse', async () => {
    const clock = fakeClock();
    const jobs = createJobs({ home, now: () => t, listReuseMs: 0, scanTtlMs: 60_000, msgRoot: path.join(home, '.msg') } as Parameters<typeof createJobs>[0]);
    expect((await jobs.list(Number.MAX_SAFE_INTEGER)).length).toBe(N);
    await mkJob('20261116-job-new4');
    try {
      clock.advance(1);
      expect((await jobs.list(Number.MAX_SAFE_INTEGER)).length).toBe(N + 1);
    } finally {
      await fs.rm(path.join(home, 'jobs', '20261116-job-new4'), { recursive: true, force: true });
    }
  });

  it('listReuseMs 0 (default) scans every call; scanTtlMs is the same setting under its old name', async () => {
    const jobs = createJobs({ home, now: () => t, msgRoot: path.join(home, '.msg') } as Parameters<typeof createJobs>[0]);
    expect((await jobs.list(Number.MAX_SAFE_INTEGER)).length).toBe(N);
    await mkJob('20261116-job-new2');
    expect((await jobs.list(Number.MAX_SAFE_INTEGER)).length).toBe(N + 1);
    await fs.rm(path.join(home, 'jobs', '20261116-job-new2'), { recursive: true });
    const old = createJobs({ home, now: () => t, scanTtlMs: 60_000, msgRoot: path.join(home, '.msg') } as Parameters<typeof createJobs>[0]);
    await old.list(10);
    await mkJob('20261116-job-new3');
    expect((await old.list(Number.MAX_SAFE_INTEGER)).length).toBe(N);
    await fs.rm(path.join(home, 'jobs', '20261116-job-new3'), { recursive: true });
  });

  it('holds few file handles while scanning and leaves none open after hundreds of calls', async () => {
    const jobs = createJobs({ home, now: () => t, msgRoot: path.join(home, '.msg') } as Parameters<typeof createJobs>[0]);
    const before = openFds();
    let peak = before;
    const timer = setInterval(() => { peak = Math.max(peak, openFds()); }, 1);
    try {
      for (let round = 0; round < 10; round++) await Promise.all(Array.from({ length: 20 }, () => jobs.list(10)));
    } finally {
      clearInterval(timer);
    }
    // 200 scans of 150 folders ran 30k reads; bounded and shared, the peak stays near SCAN_CONCURRENCY folders' worth
    expect(peak - before).toBeLessThan(200);
    expect(openFds() - before).toBeLessThanOrEqual(2);
  });
});
