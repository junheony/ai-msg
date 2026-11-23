import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createJobs, newestUnder, scheduledWake, sleepSeconds, type ProcInfo, type ProcRow } from './jobs';

/* 2026-11-23: two live runs read 「1시간째 그대로」 and queued for 종료 후 재개 while they were fine —
   msg-usage-tokens (claude -p writing repo/src/*, run.log empty until the end) and
   soh-night-1124 (a launcher sleeping until 02:30 KST before its DB job). */

const MIN = 60_000;
const old = new Date(Date.now() - 3 * 3600_000);

async function quietJob(files: Record<string, string> = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'jst-'));
  const dir = path.join(home, 'jobs', 'j1');
  await fs.mkdir(dir, { recursive: true });
  for (const [f, body] of Object.entries({ 'BRIEF.md': '# 작업\n', 'account.txt': 'b\n', 'claude.pid': '4242\n', 'run.log': '', ...files })) {
    await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true });
    await fs.writeFile(path.join(dir, f), body);
  }
  const ageAll = async (d: string) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) await ageAll(f);
      await fs.utimes(f, old, old);
    }
  };
  await ageAll(dir);
  await fs.utimes(dir, old, old);
  const proc = vi.fn(async (pid: number): Promise<ProcInfo> => ({ pid, alive: true, startTime: '1', cwd: dir, cmdline: 'claude -p x', cgroup: '0::/user.slice/session-1.scope' }));
  return { home, dir, proc };
}

describe('sleepSeconds', () => {
  it('reads GNU sleep operands and nothing else', () => {
    expect(sleepSeconds(['sleep', '38249'])).toBe(38249);
    expect(sleepSeconds(['/usr/bin/sleep', '2h', '30m'])).toBe(9000);
    expect(sleepSeconds(['sleep', '1.5d'])).toBe(129600);
    expect(sleepSeconds(['sleep', 'infinity'])).toBeNull();
    expect(sleepSeconds(['sleep'])).toBeNull();
    expect(sleepSeconds(['claude', '-p', '5'])).toBeNull();
  });
});

describe('scheduledWake', () => {
  const now = Date.parse('2026-11-23T07:00:00Z');
  const rows = (sleepStart: number, secs: number): ProcRow[] => [
    { pid: 9, ppid: 1, argv: ['bash', '-c', 'nohup setsid ./night-launch.sh &'], startMs: sleepStart },
    { pid: 10, ppid: 9, argv: ['/bin/bash', './night-launch.sh'], startMs: sleepStart },
    { pid: 11, ppid: 10, argv: ['sleep', String(secs)], startMs: sleepStart },
    { pid: 99, ppid: 1, argv: ['sleep', '99999'], startMs: sleepStart },
  ];
  it('is the sleep’s own start + its seconds, not now + seconds', () => {
    const start = now - 53 * MIN;
    expect(scheduledWake([10], rows(start, 38249), now)).toBe(start + 38249_000);
  });
  it('is null once the wake time has passed, and ignores sleeps outside the job', () => {
    expect(scheduledWake([10], rows(now - 2 * 3600_000, 60), now)).toBeNull();
    expect(scheduledWake([12345], rows(now, 600), now)).toBeNull();
    // further than a day off is not a schedule: the run can still be called stalled
    expect(scheduledWake([10], rows(now, 2 * 86400), now)).toBeNull();
  });
  it('counts only a tree of shells and sleeps: a worker beside the sleep, or a claude running sleep, is not a schedule', () => {
    const start = now - 53 * MIN;
    expect(scheduledWake([9], rows(start, 38249), now)).toBe(start + 38249_000);
    expect(scheduledWake([9], [...rows(start, 38249), { pid: 12, ppid: 10, argv: ['node', 'worker.js'], startMs: start }], now)).toBeNull();
    expect(scheduledWake([20], [{ pid: 20, ppid: 1, argv: ['claude', '-p', 'x'], startMs: start }, { pid: 21, ppid: 20, argv: ['sleep', '600'], startMs: now - MIN }], now)).toBeNull();
  });
});

describe('newestUnder', () => {
  it('sees a file edited deep in the tree, skips dependency folders, and says when it stopped early', async () => {
    const { dir } = await quietJob({ 'repo/src/a.ts': 'x' });
    await fs.mkdir(path.join(dir, 'repo', 'node_modules', 'p'), { recursive: true });
    await fs.writeFile(path.join(dir, 'repo', 'node_modules', 'p', 'i.js'), 'x');
    await fs.utimes(path.join(dir, 'repo', 'node_modules', 'p', 'i.js'), new Date(), new Date());
    await fs.utimes(path.join(dir, 'repo'), old, old);
    let r = await newestUnder(dir);
    expect(r.complete).toBe(true);
    expect(r.ms!).toBeLessThan(Date.now() - 2 * 3600_000);
    await fs.writeFile(path.join(dir, 'repo', 'src', 'a.ts'), 'y');
    r = await newestUnder(dir);
    expect(r.ms!).toBeGreaterThan(Date.now() - MIN);
    expect((await newestUnder(dir, { maxEntries: 2 })).complete).toBe(false);
    // a folder it cannot read: not proof of quiet
    await fs.chmod(path.join(dir, 'repo', 'src'), 0o000);
    try { expect((await newestUnder(dir)).complete).toBe(process.getuid?.() === 0); } finally { await fs.chmod(path.join(dir, 'repo', 'src'), 0o755); }
  });
});

describe('a quiet run is looked at more closely before it is called stalled', () => {
  it('a coordinator whose claude -p edits repo/src is live, not 「로그가 1시간째 그대로」', async () => {
    const { home, dir, proc } = await quietJob({ 'repo/src/a.ts': 'x' });
    const jobs = createJobs({ home, proc, procs: async () => [], msgRoot: path.join(home, '.msg') });
    expect((await jobs.get('jobs:j1')).stalled).toBe('quiet');
    await fs.writeFile(path.join(dir, 'repo', 'src', 'a.ts'), 'edited');
    const r = await jobs.get('jobs:j1');
    expect(r.stalled).toBeNull();
    expect(r.live).toBe(true);
    expect(Date.parse(r.movedAt!)).toBeGreaterThan(Date.now() - MIN);
  });

  it('a launcher sleeping until a set time is waiting (waitUntil), not stalled', async () => {
    const { home, proc } = await quietJob();
    const start = Date.now() - 53 * MIN;
    const procs = async (): Promise<ProcRow[]> => [{ pid: 4242, ppid: 1, argv: ['/bin/bash', './night-launch.sh'], startMs: start }, { pid: 5000, ppid: 4242, argv: ['sleep', '38249'], startMs: start }];
    const r = await createJobs({ home, proc, procs, msgRoot: path.join(home, '.msg') }).get('jobs:j1');
    expect(r.stalled).toBeNull();
    expect(r.live).toBe(true);
    expect(r.waitUntil).toBe(new Date(start + 38249_000).toISOString());
  });

  it('a tree too big to read whole stays quiet but is flagged unsure (nothing may stop it)', async () => {
    const { home, proc } = await quietJob();
    const r = await createJobs({ home, proc, procs: async () => [], deepMoved: async () => ({ ms: null, complete: false }), msgRoot: path.join(home, '.msg') }).get('jobs:j1');
    expect(r.stalled).toBe('quiet');
    expect(r.quietUnsure).toBe(true);
  });

  it('a STALLED.md or STALLED.resolved.md written about the job is not the job moving', async () => {
    const { home, dir, proc } = await quietJob();
    await fs.writeFile(path.join(dir, 'STALLED.md'), '# 멈춘 작업\n');
    await fs.writeFile(path.join(dir, 'STALLED.resolved-20261123T0800Z.md'), '# 멈춘 작업\n');
    const r = await createJobs({ home, proc, procs: async () => [], msgRoot: path.join(home, '.msg') }).get('jobs:j1');
    expect(r.stalled).toBe('quiet');
  });
});
