import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * Vitest global setup: while `scripts/npm-ci-locked` holds the install lock, wait for it (shared lock, up to 15 min)
 * instead of importing modules that are being deleted (audit M9). No lock file or no `flock` = no wait.
 */
export default function waitForInstall(): void {
  const lock = process.env.MSG_INSTALL_LOCK ?? path.join(homedir(), '.msg/locks/npm-ci.lock');
  if (!existsSync(lock)) return;
  spawnSync('flock', ['-s', '-w', '900', lock, 'true'], { stdio: 'ignore' });
}
