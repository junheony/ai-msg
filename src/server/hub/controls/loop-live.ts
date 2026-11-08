/** The loop as the server and the timer run it: claude-pick for the seat, the Codex limit from the logs. */
import { execFile } from 'node:child_process';
import path from 'node:path';
import type { ApprovalsService } from './approvals';
import { isClaudeAccount, scanOpenAiLimit } from './engines';
import type { JobsService } from './jobs';
import { createLoop, type Pick } from './loop';

/** `claude-pick --allow-protected-last --verbose` → the chosen account and its weekly use (from the stderr verdicts). */
export function parsePick(stdout: string, stderr: string, code: number): Pick {
  const a = stdout.trim().split(/\s+/)[0] ?? '';
  const account = isClaudeAccount(a) ? a : null;
  const line = account ? new RegExp(`후보 ${account}:[^\\n]*?주간\\s*(\\d+(?:\\.\\d+)?)%`).exec(stderr) : null;
  return { account, weeklyPct: line ? Number(line[1]) : null, ok: code === 0 && account !== null };
}

export const livePickVerbose = (home: string) => (): Promise<Pick> => new Promise((resolve) => {
  execFile(path.join(home, '.local', 'bin', 'claude-pick'), ['--allow-protected-last', '--verbose'], { timeout: 15_000 }, (err, stdout, stderr) => {
    const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0;
    resolve(parsePick(String(stdout ?? ''), String(stderr ?? ''), code));
  });
});

export function createLoopLive(o: { home: string; root: string; jobs: JobsService; approvals: ApprovalsService }) {
  return createLoop({
    root: o.root, home: o.home, jobs: o.jobs, approvals: o.approvals,
    pick: livePickVerbose(o.home),
    openAiLimited: async () => (await scanOpenAiLimit({ home: o.home, now: Date.now })) !== null,
  });
}
