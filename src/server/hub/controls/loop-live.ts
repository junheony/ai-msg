/** The loop as the server and the timer run it: claude-pick for the seat, the Codex limit from the logs. */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalsService } from './approvals';
import { isClaudeAccount, scanOpenAiLimit } from './engines';
import type { JobsService } from './jobs';
import { createLoop, loopPaths, type Pick } from './loop';
import { createLearn } from './loop-learn';
import { createBoss, type WeeklyHeadlines } from './boss';
import { createRouter, quotaFromDeck, sonnetJudge } from './router';
import { createUsageAudit } from './usageAudit';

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

/** metrics/lessons/hooks under `~/.msg/loop`; a run's REPORT.md is read from its own folder (`~/x` → home). */
export function createLearnLive(o: { home: string; root: string; approvals: ApprovalsService }) {
  return createLearn({
    dir: loopPaths(o.root).dir, home: o.home, now: Date.now, approvals: o.approvals,
    report: (r) => fs.readFile(path.join(r.path.startsWith('~/') ? path.join(o.home, r.path.slice(2)) : r.path, 'REPORT.md'), 'utf8').then((t) => t.slice(-256 * 1024), () => null),
  });
}

/** The router: rules, and Sonnet (no tools, no saved session) only when the rules are unsure. Quota from usage-deck. */
export function createRouterLive(o: { home: string; root: string; judge?: boolean }) {
  return createRouter({
    home: o.home, root: o.root,
    quota: async () => quotaFromDeck(JSON.parse(await fs.readFile(path.join(o.home, '.local', 'state', 'usage-deck', 'state.json'), 'utf8'))),
    judge: o.judge === false ? null : { by: 'sonnet', run: sonnetJudge({ home: o.home, timeoutMs: 60_000 }) },
  });
}

export function createBossLive(o: { home: string; root: string; jobs: JobsService; approvals: ApprovalsService }) {
  const learn = createLearnLive(o);
  return createBoss({ home: o.home, root: o.root, runs: () => o.jobs.list(), lessons: () => learn.lessons(), approvals: o.approvals });
}

export function createUsageAuditLive(o: { home: string; root: string; jobs: JobsService; approvals: ApprovalsService }) {
  return createUsageAudit({ home: o.home, root: o.root, runs: () => o.jobs.list(), approvals: o.approvals });
}

/** The overview's two weekly lines. */
export const weeklyLive = (o: { home: string; root: string; jobs: JobsService; approvals: ApprovalsService }) => async (): Promise<WeeklyHeadlines> => {
  const [boss, audit] = await Promise.all([createBossLive(o).headline(), createUsageAuditLive(o).headline()]);
  return { boss, audit };
};

export function createLoopLive(o: { home: string; root: string; jobs: JobsService; approvals: ApprovalsService; router?: ReturnType<typeof createRouterLive> }) {
  return createLoop({
    root: o.root, home: o.home, jobs: o.jobs, approvals: o.approvals,
    learn: createLearnLive(o),
    router: o.router ?? createRouterLive(o),
    pick: livePickVerbose(o.home),
    openAiLimited: async () => (await scanOpenAiLimit({ home: o.home, now: Date.now })) !== null,
  });
}
