import { describe, expect, it } from 'vitest';
import { scopedArgv } from './jobs';

const argv = ['/home/u/.local/bin/claude', '-p', 'Read BRIEF.md'];
const sd = '/usr/bin/systemd-run';
const unitEnv = { INVOCATION_ID: 'abc', XDG_RUNTIME_DIR: '/run/user/1000' };

describe('scopedArgv — a job leaves its starter unit', () => {
  it('under systemd the job runs in its own transient scope (same argv after --)', () => {
    const out = scopedArgv(argv, { cwd: '/home/u/jobs/20261111-Fix SR_refresh!', env: unitEnv, nowMs: 1_000_000, systemdRun: sd });
    expect(out.slice(0, 5)).toEqual([sd, '--user', '--scope', '--quiet', '--collect']);
    expect(out[5]).toBe(`--unit=msg-job-20261111-fix-sr-refresh-${(1_000_000).toString(36)}`);
    expect(out[5]).toMatch(/^--unit=[a-z0-9-]+$/);
    expect(out.slice(6)).toEqual(['--', ...argv]);
  });

  it('a folder name with no ascii still gets a valid unit name', () => {
    const out = scopedArgv(argv, { cwd: '/home/u/jobs/영상', env: unitEnv, nowMs: 5, systemdRun: sd });
    expect(out[5]).toBe('--unit=msg-job-job-5');
  });

  it('outside systemd, without systemd-run, or with MSG_JOB_SCOPE=0 the argv is unchanged', () => {
    expect(scopedArgv(argv, { cwd: '/x', env: {}, nowMs: 1, systemdRun: sd })).toBe(argv);
    expect(scopedArgv(argv, { cwd: '/x', env: { INVOCATION_ID: 'a' }, nowMs: 1, systemdRun: sd })).toBe(argv);
    expect(scopedArgv(argv, { cwd: '/x', env: unitEnv, nowMs: 1, systemdRun: null })).toBe(argv);
    expect(scopedArgv(argv, { cwd: '/x', env: { ...unitEnv, MSG_JOB_SCOPE: '0' }, nowMs: 1, systemdRun: sd })).toBe(argv);
  });
});
