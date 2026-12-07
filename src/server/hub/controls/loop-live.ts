/** The loop as the server and the timer run it: claude-pick for the seat, the Codex limit from the logs. */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalsService } from './approvals';
import { isClaudeAccount, pickArgv, retiredClaude, scanOpenAiLimit } from './engines';
import { briefOnly, reportPathOf, type JobsService } from './jobs';
import { assignItems } from './assign';
import { autopilotPaths } from './autopilot';
import { goalGaps } from './goals';
import { createLoop, kstDay, loopPaths, type Pick } from './loop';
import { createSeatQueue } from './seats';
import { createLearn } from './loop-learn';
import { createBoss, type WeeklyHeadlines } from './boss';
import { createRouter, cheapJudge, judgeShape, quotaFromDeck } from './router';
import { viaLocalEx } from './localLlm';
import { createPrecheck } from './precheck';
import { createRsiLog } from './rsi-log';
import { createUsageAudit } from './usageAudit';
import { createVerify } from './verify';

/** `claude-pick --allow-protected-last --verbose` → the chosen account and its weekly use (from the stderr verdicts). */
export function parsePick(stdout: string, stderr: string, code: number): Pick {
  const a = stdout.trim().split(/\s+/)[0] ?? '';
  // a retired account is never a pick, even when claude-pick's exit 3 prints it
  const account = isClaudeAccount(a) && !retiredClaude().includes(a) ? a : null;
  const line = account ? new RegExp(`후보 ${account}:[^\\n]*?주간\\s*(\\d+(?:\\.\\d+)?)%`).exec(stderr) : null;
  // the room for the day's cap: the lowest weekly use among the candidates, the protected (last-resort) one aside
  const retired = retiredClaude();
  const free = [...stderr.matchAll(/후보 ([a-z]):[^\n]*?주간\s*(\d+(?:\.\d+)?)%[^\n]*/g)].filter((m) => !/보호/.test(m[0]) && !retired.includes(m[1] as never)).map((m) => Number(m[2]));
  return { account, weeklyPct: line ? Number(line[1]) : null, ok: code === 0 && account !== null, freeWeeklyPct: free.length ? Math.min(...free) : null };
}

export const livePickVerbose = (home: string) => (o: { exclude?: string[] } = {}): Promise<Pick> => new Promise((resolve) => {
  execFile(path.join(home, '.local', 'bin', 'claude-pick'), pickArgv({ ...o, verbose: true }), { timeout: 15_000 }, (err, stdout, stderr) => {
    const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0;
    resolve(parsePick(String(stdout ?? ''), String(stderr ?? ''), code));
  });
});

/** metrics/lessons/hooks under `~/.msg/loop`; a run's REPORT.md is read from its own folder (`~/x` → home). */
export function createLearnLive(o: { home: string; root: string; approvals: ApprovalsService }) {
  return createLearn({
    dir: loopPaths(o.root).dir, home: o.home, now: Date.now, approvals: o.approvals,
    report: async (r) => fs.readFile(await reportPathOf(r.path.startsWith('~/') ? path.join(o.home, r.path.slice(2)) : r.path), 'utf8').then((t) => t.slice(-256 * 1024), () => null),
  });
}

/** The router: rules, and Fable 5.2 (no tools, no saved session) only when the rules are unsure. Quota from usage-deck. */
export function createRouterLive(o: { home: string; root: string; judge?: boolean }) {
  return createRouter({
    home: o.home, root: o.root,
    quota: async () => quotaFromDeck(JSON.parse(await fs.readFile(path.join(o.home, '.local', 'state', 'usage-deck', 'state.json'), 'utf8'))),
    // the EVO box first (localLlm.ts); a reply that is not a usable verdict, or no reply in time, goes to Haiku as before. The verdict says who answered.
    judge: o.judge === false ? null : { by: 'haiku', run: async (prompt) => {
      const cheap = cheapJudge({ home: o.home, timeoutMs: 60_000 });
      const r = await viaLocalEx('route', prompt, judgeShape, () => cheap(prompt), { root: o.root });
      return r.by === 'local' ? { text: r.text, by: 'local' as const } : r.text;
    } },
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

const git = (args: string[], timeoutMs = 60_000): Promise<string> => new Promise((resolve, reject) => {
  execFile('git', args, { timeout: timeoutMs }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().slice(0, 200))) : resolve(String(stdout))));
});

/**
 * A fresh linked worktree of ~/ai-msg on a new `loop/<stamp>` branch from main, for a draft that names the main
 * checkout (the loop never works in it). node_modules is a link to the main checkout's, as the hand-made worktrees do.
 */
export const loopWorktree = (home: string, now: () => number = Date.now) => async (_title: string): Promise<string> => {
  const stamp = new Date(now() + 9 * 3600_000).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const repo = path.join(home, 'ai-msg');
  let dir = path.join(home, `ai-msg-loop-${stamp}`);
  for (let i = 2; await fs.access(dir).then(() => true, () => false); i++) dir = path.join(home, `ai-msg-loop-${stamp}-${i}`);
  await git(['-C', repo, 'worktree', 'add', '-b', `loop/${path.basename(dir).slice('ai-msg-loop-'.length)}`, dir, 'main']);
  await fs.symlink(path.join(repo, 'node_modules'), path.join(dir, 'node_modules')).catch(() => {});
  return dir;
};

/**
 * The loop's approvals as one card a day: each draft the owner must decide becomes a section of today's
 * `자가 개선 루프 묶음 <day>` card while it fits (4000 chars), else a new card for the rest of the day.
 */
export const dailyBatch = (approvals: Pick2<ApprovalsService, 'list' | 'request' | 'append'>, now: () => number = Date.now) =>
  async (req: { title: string; detail: string; root: string; run: string }): Promise<string> => {
    const head = `자가 개선 루프 묶음 ${kstDay(now())}`;
    const sec = `### ${req.title}\n원래 작업: ${req.run}\n${req.detail}`.slice(0, 1400);
    for (const a of (await approvals.list()).pending.filter((x) => x.from === 'msg-loop' && x.title.startsWith(head))) {
      const n = Number(/· (\d+)건/.exec(a.title)?.[1] ?? 1);
      if (await approvals.append(a.id, { title: `${head} · ${n + 1}건`, detail: sec })) return a.id;
    }
    return approvals.request({ title: `${head} · 1건`, detail: `오늘 루프가 실행하지 않고 멈춘 초안을 한 장에 모읍니다. 승인 = 이 묶음 전부 진행, 거절 = 전부 버림 (각 연쇄의 교훈으로 남음).\n\n${sec}`, from: 'msg-loop', mode: 'msg' });
  };
type Pick2<T, K extends keyof T> = { [P in K]: T[P] };

/**
 * 운영 고리 자동 할당's source: the open alerts (hub-history.json), the fields the owner paused or put on hold (hub-hold.json:
 * `modes`, and `waits` still in the future) and the cards the owner muted/tidied (hub-cards.json). A file that cannot be read
 * counts as empty, never as a reason to assign everything twice (the per-item limits still hold).
 */
export const assignSourceLive = (o: { home: string; root: string; now?: () => number }) => async () => {
  const json = (f: string) => fs.readFile(f, 'utf8').then((t) => JSON.parse(t) as Record<string, unknown>, () => ({} as Record<string, unknown>));
  const now = (o.now ?? Date.now)();
  const [hist, hold, cards] = await Promise.all([json(path.join(o.home, '.config', 'deck', 'hub-history.json')), json(path.join(o.root, 'hub-hold.json')), json(path.join(o.root, 'hub-cards.json'))]);
  const waits = (Array.isArray(hold.waits) ? hold.waits : []) as { key?: unknown; until?: unknown }[];
  const mutes = (cards.mutes && typeof cards.mutes === 'object' ? cards.mutes : {}) as Record<string, string>;
  const tidied = (cards.tidied && typeof cards.tidied === 'object' ? cards.tidied : {}) as Record<string, unknown>;
  return {
    items: assignItems(hist),
    paused: Object.keys((hold.modes && typeof hold.modes === 'object' ? hold.modes : {}) as object),
    waits: waits.filter((w) => typeof w.key === 'string' && (typeof w.until !== 'string' || Date.parse(w.until) > now)).map((w) => w.key as string),
    hidden: [...Object.keys(mutes).filter((k) => Date.parse(mutes[k]!) > now), ...Object.keys(tidied)],
  };
};

/**
 * The jobs the owner started from a stalled chain's 개요 cards (cardacts.ts keeps the presses in hub-cards.json), oldest first:
 * the chain's own card (`stall:<root>`) and the `blocked:<run>` card of each stalled run in `runIds`; 고쳐서 다시, 이렇게 해 줘
 * and 다시 시도 (a rerun, or the repair a card without a run starts) count, 원인 조사 does not (it changes nothing).
 */
export async function cardRepairs(file: string, root: string, runIds: string[] = []): Promise<string[]> {
  return (await cardRepairActs(file, root, runIds)).map((a) => a.id);
}

async function cardRepairActs(file: string, root: string, runIds: string[]): Promise<{ id: string; at: string }[]> {
  // no file = no presses yet; a file that cannot be read or parsed throws (loop.regrade then refuses instead of guessing)
  const text = await fs.readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
  if (text === null) return [];
  const acts = (JSON.parse(text) as { acts?: { card?: unknown; action?: unknown; runId?: unknown; at?: unknown }[] } | null)?.acts;
  if (acts === undefined) return [];
  if (!Array.isArray(acts)) throw new Error('hub-cards.json: acts is not a list');
  const cards = new Set([`stall:${root}`, ...runIds.map((id) => `blocked:${id}`)]);
  return acts.flatMap((a) => (typeof a?.card === 'string' && cards.has(a.card) && (a.action === 'repair' || a.action === 'custom' || a.action === 'retry') && typeof a.runId === 'string'
    ? [{ id: a.runId, at: typeof a.at === 'string' ? a.at : '' }] : []));
}

/**
 * msg-autopilot's 자동 수리 of the stalled runs (its state.json `fixes`: subject run → fix run), followed fix of fix, oldest
 * first. A missing file is none; one that cannot be read or parsed throws, as cardRepairs does.
 */
export async function autopilotRepairs(file: string, runIds: string[]): Promise<{ id: string; at: string }[]> {
  const text = await fs.readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
  if (text === null || !runIds.length) return [];
  const fixes = (JSON.parse(text) as { fixes?: Record<string, { run?: unknown; at?: unknown }> } | null)?.fixes ?? {};
  const out: { id: string; at: string }[] = [];
  const seen = new Set<string>(runIds);
  for (let q = [...runIds]; q.length;) {
    const f = fixes[q.shift()!];
    if (!f || typeof f.run !== 'string' || seen.has(f.run)) continue;
    seen.add(f.run); out.push({ id: f.run, at: typeof f.at === 'string' ? f.at : '' }); q.push(f.run);
  }
  return out;
}

/** Every repair of a stall the loop can see (the owner's card presses and msg-autopilot's 자동 수리), oldest first. */
export async function stallRepairs(o: { cards: string; autopilot: string }, root: string, runIds: string[] = []): Promise<string[]> {
  const [a, b] = await Promise.all([cardRepairActs(o.cards, root, runIds), autopilotRepairs(o.autopilot, runIds)]);
  return [...new Set([...a, ...b].sort((x, y) => x.at.localeCompare(y.at)).map((x) => x.id))];
}

export function createLoopLive(o: { home: string; root: string; jobs: JobsService; approvals: ApprovalsService; router?: ReturnType<typeof createRouterLive>; boss?: { scan(): Promise<unknown> }; secrets?: string[] }) {
  const dir = loopPaths(o.root).dir;
  return createLoop({
    root: o.root, home: o.home, jobs: { ...o.jobs, brief: async (id: string) => briefOnly((await o.jobs.read(id, 'brief')).text ?? '') || null }, approvals: o.approvals,
    learn: createLearnLive(o),
    router: o.router ?? createRouterLive(o),
    // 검증 on another seat (Fable 5.2 or Opus, then hermes); every verdict also lands in the org grades log the 개요 counts
    verify: createVerify({ home: o.home, dir, secrets: o.secrets ?? [] }),
    log: createRsiLog({ home: o.home, root: o.root, secrets: o.secrets ?? [] }),
    worktree: loopWorktree(o.home),
    // msg-autopilot's switch stops this loop too (one kill switch for both)
    stopFiles: [path.join(o.home, '.msg-autopilot.stop')],
    ownReport: async (r) => {
      const dir = r.path.startsWith('~/') ? path.join(o.home, r.path.slice(2)) : r.path;
      const dirty = await git(['-C', dir, 'status', '--porcelain', '--', 'REPORT.md']).catch(() => 'x');
      if (dirty.trim()) return true;
      return !!(await git(['-C', dir, 'diff', '--name-only', 'main...HEAD', '--', 'REPORT.md']).catch(() => 'x')).trim();
    },
    ...(o.boss ? { boss: o.boss } : {}),
    pick: livePickVerbose(o.home),
    openAiLimited: async () => (await scanOpenAiLimit({ home: o.home, now: Date.now })) !== null,
    stage2: { batch: dailyBatch(o.approvals) },
    assignSource: assignSourceLive({ home: o.home, root: o.root }),
    goals: () => goalGaps({ goalsDir: path.join(o.home, 'wiki', 'goals'), historyFile: path.join(o.home, '.config', 'deck', 'hub-history.json') }),
    report: async (r) => fs.readFile(await reportPathOf(r.path.startsWith('~/') ? path.join(o.home, r.path.slice(2)) : r.path), 'utf8').then((t) => t.slice(0, 64 * 1024), () => null),
    pendingApprovals: async () => new Set((await o.approvals.list()).pending.map((a) => a.id)),
    seatsAhead: () => createSeatQueue({ root: o.root }).ahead(3),
    repairs: (root, runIds) => stallRepairs({ cards: path.join(o.root, 'hub-cards.json'), autopilot: autopilotPaths(o.home, o.root).state }, root, runIds),
    precheck: createPrecheck({ home: o.home, secrets: o.secrets ?? [] }),
  });
}
