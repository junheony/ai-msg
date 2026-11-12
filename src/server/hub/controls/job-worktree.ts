/**
 * 작업마다 독립 git worktree. A code job whose folder is the ~/ai-msg main checkout never works there: the launch makes
 * `<job folder>/wt` on a fresh branch `job/<job name>` cut from main and sends the worker into it. The main checkout stays
 * the one the hub is built from — no half-edited files, no two jobs on one working tree. Merging back is the 머지 큐
 * (승인함), never the worker.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface JobWorktree { path: string; branch: string; base: string }

/** Runs `git <args>` in `cwd`, resolving trimmed stdout. */
export type Git = (cwd: string, args: string[]) => Promise<string>;

export const realGit: Git = async (cwd, args) => (await exec('git', args, { cwd, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

export const jobBranch = (jobDir: string): string => `job/${path.basename(jobDir).replace(/[^A-Za-z0-9._-]/g, '-')}`.slice(0, 80);

/** True when `<home>/ai-msg` is a real git checkout (a test's fake home is not — no worktree is made there). */
export const hasMainRepo = (home: string): Promise<boolean> => fs.access(path.join(home, 'ai-msg', '.git')).then(() => true, () => false);

/** `git worktree add -b job/<name> <jobDir>/wt main` from the main checkout. Throws with git's own words when it fails. */
export async function createJobWorktree(o: { home: string; jobDir: string; git?: Git; baseRef?: string }): Promise<JobWorktree> {
  const git = o.git ?? realGit;
  const main = path.join(o.home, 'ai-msg');
  const dir = path.join(o.jobDir, 'wt');
  const branch = jobBranch(o.jobDir);
  const ref = o.baseRef ?? 'main';
  const base = await git(main, ['rev-parse', '--verify', `${ref}^{commit}`]);
  await git(main, ['worktree', 'add', '-b', branch, dir, base]);
  return { path: dir, branch, base };
}
