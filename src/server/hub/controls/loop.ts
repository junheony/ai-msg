/**
 * 자가 개선 루프 (off by default): when a job ends DONE, read its REPORT.md, draft the next brief (next.ts) and start
 * it; when that one ends, do it again. One tick (scripts/msg-loop.ts, run by a systemd --user timer) makes at most one
 * decision that launches anything, and writes every decision — launched or not — to `~/.msg/loop/decisions.jsonl`.
 *
 * Safeguards, in the order a tick checks them:
 *   KILL file (`~/.msg/loop/KILL`)  → nothing starts, and every running loop job gets SIGTERM. Removing the file by hand
 *                                     is the only way back (the hub never deletes it).
 *   switch off                       → nothing starts (the default; the switch is config.json `enabled`).
 *   daily cap (6)                    → at most this many launches per KST day.
 *   one at a time                    → a loop job still running means wait.
 *   chain cap (3)                    → a chain of loop jobs grown from one job stops at this depth.
 *   same failure twice               → a chain whose runs end BLOCKED twice for the same reason stops, shown in 시간이 새는 곳.
 *   risky draft                      → merge / deploy / push / delete / restart / trading → 정하실 일 (승인함), never run.
 *   local worktree only              → the next run's folder must be a linked git worktree (`.git` is a file), not ~/ai-msg
 *                                     or any folder guard.ts forbids; otherwise skipped.
 *   engine                           → Claude via claude-pick; Codex when Claude's weekly use is high or no seat is free;
 *                                     wait when neither can run.
 *
 * Learning (loop-learn.ts, when a learn service is given): each tick first writes one metrics.jsonl line per loop job
 * that has ended, and files new lessons (owner rejections in 승인함, revert commits in loop worktrees); the newest
 * lessons go into every next brief. A learning error never stops or changes a decision.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { forbiddenDir } from './guard';
import type { EngineId } from './engines';
import type { RunItem, RunLoop } from './jobs';
import type { LearnService, LoopHooks, LoopMetric } from './loop-learn';
import { failureKey, RISK_LABEL, type NextDraft, type Risk } from './next';
import { ENGINE_LABEL, launchFor, routeLine, routeRules, type RouteInput, type RouteVerdict } from './router';

export interface LoopConfig {
  enabled: boolean;
  /** When the switch was last turned on; only jobs that ended after it are continued. */
  enabledAt: string | null;
  dailyCap: number;
  chainCap: number;
  /** Claude's weekly use (of the account claude-pick chooses) at or above this → Codex. */
  codexAtWeeklyPct: number;
  /** How often the timer ticks (minutes), for 다음 예정. Must match deploy/systemd/msg-loop.timer. */
  everyMin: number;
}

export const LOOP_DEFAULTS: LoopConfig = { enabled: false, enabledAt: null, dailyCap: 6, chainCap: 3, codexAtWeeklyPct: 85, everyMin: 10 };

export type LoopAct = 'killed' | 'off' | 'daily-cap' | 'busy' | 'idle' | 'chain-cap' | 'stalled' | 'nothing-next' | 'to-approval' | 'not-worktree' | 'no-engine' | 'launched' | 'failed';

export interface LoopDecision { ts: string; act: LoopAct; run?: string; why: string; job?: string; engine?: EngineId; model?: string; approval?: string; depth?: number; route?: string }

export interface LoopStall { root: string; run: string; reason: string; at: string }

interface LoopState {
  handled: Record<string, { at: string; act: LoopAct }>;
  launches: { at: string; run: string; job: string; engine: EngineId; depth: number }[];
  /** chain root → failure keys of its BLOCKED runs, oldest first. */
  failures: Record<string, string[]>;
  stalled: LoopStall[];
  lastTickAt: string | null;
  last: LoopDecision | null;
  /** Loop jobs already written to metrics.jsonl (run → when). */
  measured: Record<string, string>;
  /** Drafts this loop filed to 승인함, by chain, so an owner rejection counts against that chain. */
  asked: { id: string; root: string; run: string }[];
}

const QUIET = new Set<LoopAct>(['idle', 'busy', 'daily-cap', 'killed', 'no-engine']);

const empty = (): LoopState => ({ handled: {}, launches: [], failures: {}, stalled: [], lastTickAt: null, last: null, measured: {}, asked: [] });

export interface LoopStatus {
  enabled: boolean;
  killed: boolean;
  dailyCap: number;
  chainCap: number;
  today: number;
  lastTickAt: string | null;
  /** The next timer tick, when the timer has been ticking; null when off, killed, or no tick seen yet. */
  nextAt: string | null;
  /** The switch is on but no tick for 3× the interval: the timer is probably not installed. */
  timerQuiet: boolean;
  last: LoopDecision | null;
  stalled: LoopStall[];
  /** The loop job running now, if any. */
  running: string | null;
  /** What it has learned: lessons on file, the last metrics line, and the stage-2 hook switches. Absent without a learn service. */
  learn?: { lessons: number; lastMetric: LoopMetric | null; hooks: LoopHooks };
}

export interface Pick { account: string | null; weeklyPct: number | null; ok: boolean }

export interface LoopDeps {
  /** `~/.msg` */
  root: string;
  home: string;
  now?: () => number;
  jobs: {
    list(): Promise<RunItem[]>;
    nextDraft(id: string): Promise<NextDraft>;
    create(o: { mode: string; engine: EngineId; model?: 'sonnet' | 'opus' | 'fable'; brief: string; title?: string; cwd?: string; nextOf?: string; loop?: RunLoop }): Promise<{ run: RunItem; jobDir: string }>;
    stop(id: string, pid: number): Promise<unknown>;
  };
  approvals: { request(o: { title: string; detail: string; from: string; mode?: string; route?: RouteVerdict }): Promise<string> };
  /**
   * The router (router.ts): its verdict on each draft decides the engine and model, orders the candidates by urgency, and
   * a verdict that needs the owner sends the draft to 승인함. Without it the loop decides exactly as before.
   */
  router?: { route(input: RouteInput, o?: { ref?: string }): Promise<RouteVerdict> };
  /** claude-pick's choice and that account's weekly use. */
  pick: () => Promise<Pick>;
  /** OpenAI (Codex/Hermes) limit hit right now. */
  openAiLimited: () => Promise<boolean>;
  /** metrics.jsonl, lessons.jsonl and hooks.json (loop-learn.ts). Optional: without it the loop decides exactly as before. */
  learn?: LearnService;
  /**
   * Stage 2 (not built yet): the plug points the hooks.json switches turn on. With a switch on but no plug, the loop
   * behaves as today. `batch` files a draft into the day's one combined approval and returns its id (null = file it alone);
   * `preview` gets each 완료 loop job so a reviewed UI change can be previewed.
   */
  stage2?: { batch?: (req: { title: string; detail: string; root: string; run: string }) => Promise<string | null>; preview?: (run: RunItem) => Promise<void> };
}

export const kstDay = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);

export function loopPaths(root: string) {
  const dir = path.join(root, 'loop');
  return { dir, config: path.join(dir, 'config.json'), state: path.join(dir, 'state.json'), decisions: path.join(dir, 'decisions.jsonl'), kill: path.join(dir, 'KILL') };
}

const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : d);

export function parseConfig(raw: unknown): LoopConfig {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    enabled: o.enabled === true,
    enabledAt: typeof o.enabledAt === 'string' && !Number.isNaN(Date.parse(o.enabledAt)) ? o.enabledAt : null,
    dailyCap: int(o.dailyCap, 0, 24, LOOP_DEFAULTS.dailyCap),
    chainCap: int(o.chainCap, 1, 10, LOOP_DEFAULTS.chainCap),
    codexAtWeeklyPct: int(o.codexAtWeeklyPct, 1, 100, LOOP_DEFAULTS.codexAtWeeklyPct),
    everyMin: int(o.everyMin, 1, 1440, LOOP_DEFAULTS.everyMin),
  };
}

/** A linked git worktree: `.git` is a file (`gitdir: …`), not the main checkout's directory. */
async function isLinkedWorktree(dir: string): Promise<boolean> {
  try {
    const st = await fs.lstat(path.join(dir, '.git'));
    if (!st.isFile()) return false;
    return /^gitdir:\s*\S+\/worktrees\//m.test(await fs.readFile(path.join(dir, '.git'), 'utf8'));
  } catch { return false; }
}

export function createLoop(deps: LoopDeps) {
  const now = deps.now ?? Date.now;
  const p = loopPaths(deps.root);
  const iso = () => new Date(now()).toISOString();

  const readJson = async (f: string): Promise<unknown> => { try { return JSON.parse(await fs.readFile(f, 'utf8')) as unknown; } catch { return null; } };
  const writeJson = async (f: string, v: unknown) => {
    await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
    const tmp = `${f}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(v, null, 2) + '\n', { mode: 0o600 });
    await fs.rename(tmp, f);
  };
  const config = async () => parseConfig(await readJson(p.config));
  const readState = async (): Promise<LoopState> => {
    const o = (await readJson(p.state)) as Partial<LoopState> | null;
    return { ...empty(), ...(o && typeof o === 'object' ? o : {}) } as LoopState;
  };
  const killed = () => fs.access(p.kill).then(() => true, () => false);
  const record = async (st: LoopState, d: Omit<LoopDecision, 'ts'>): Promise<LoopDecision> => {
    const full: LoopDecision = { ts: iso(), ...d };
    // a waiting state repeated tick after tick is one line, not 144 a day
    const repeat = !!st.last && QUIET.has(d.act) && st.last.act === d.act && st.last.run === d.run && st.last.why === d.why;
    if (!repeat) {
      await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
      await fs.appendFile(p.decisions, JSON.stringify(full) + '\n', { mode: 0o600, flag: 'a' });
    }
    st.last = full;
    if (d.run && d.act !== 'busy' && d.act !== 'no-engine' && d.act !== 'idle') st.handled[d.run] = { at: full.ts, act: d.act };
    return full;
  };
  const todayCount = (st: LoopState) => st.launches.filter((l) => kstDay(Date.parse(l.at)) === kstDay(now())).length;
  const save = async (st: LoopState) => {
    // keep the state small: the last 500 handled runs, 60 launches, 20 stalls
    const h = Object.entries(st.handled).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 500);
    const m = Object.entries(st.measured).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 500);
    await writeJson(p.state, { ...st, handled: Object.fromEntries(h), launches: st.launches.slice(-60), stalled: st.stalled.slice(-20), measured: Object.fromEntries(m), asked: st.asked.slice(-200) });
  };

  /** Every loop job still running gets SIGTERM (stoppable PIDs only; guard.ts still decides). */
  async function stopAll(runs: RunItem[]): Promise<string[]> {
    const out: string[] = [];
    for (const r of runs) {
      if (!r.loop || !r.alive) continue;
      for (const pid of r.pids) if (pid.alive && pid.stoppable) { try { await deps.jobs.stop(r.id, pid.pid); out.push(`${r.id}#${pid.pid}`); } catch { /* gone meanwhile */ } }
    }
    return out;
  }

  async function chooseEngine(cfg: LoopConfig): Promise<{ engine: EngineId | null; why: string }> {
    const pk = await deps.pick().catch((): Pick => ({ account: null, weeklyPct: null, ok: false }));
    if (pk.ok && (pk.weeklyPct ?? 0) < cfg.codexAtWeeklyPct) return { engine: 'claude', why: `Claude ${pk.account ?? ''} 주간 ${pk.weeklyPct ?? '—'}%` };
    const claudeWhy = pk.ok ? `Claude 주간 ${pk.weeklyPct}% ≥ ${cfg.codexAtWeeklyPct}%` : 'Claude 쓸 계정 없음';
    if (await deps.openAiLimited().catch(() => true)) return { engine: null, why: `${claudeWhy}, Codex 한도 도달` };
    return { engine: 'codex', why: `${claudeWhy} → Codex` };
  }

  /** Metrics for ended loop jobs, then new lessons; stage-2 preview for 완료 ones. Never throws. Returns the hook switches. */
  async function learnStep(learn: LearnService, st: LoopState, runs: RunItem[]): Promise<LoopHooks | null> {
    try {
      await learn.sync(runs);
      const rejected = new Set((await learn.lessons()).filter((l) => l.kind === 'rejected').map((l) => l.ref));
      const ms = await learn.measure(runs, st.measured, (root) => st.asked.filter((a) => a.root === root && rejected.has(a.id)).length);
      const hooks = await learn.hooks();
      if (hooks.preview.enabled && deps.stage2?.preview) {
        for (const m of ms) { const r = runs.find((x) => x.id === m.run); if (r && m.status === 'done') await deps.stage2.preview(r).catch(() => {}); }
      }
      return hooks;
    } catch { return null; }
  }

  return {
    paths: p,
    config,
    async status(runs?: RunItem[]): Promise<LoopStatus> {
      const [cfg, st, k] = await Promise.all([config(), readState(), killed()]);
      const last = st.lastTickAt ? Date.parse(st.lastTickAt) : null;
      const every = cfg.everyMin * 60_000;
      const quiet = cfg.enabled && !k && (last === null ? !!cfg.enabledAt && now() - Date.parse(cfg.enabledAt) > 3 * every : now() - last > 3 * every);
      const running = runs?.find((r) => r.loop && (r.alive || r.working))?.id ?? null;
      const learn = deps.learn ? await learnStatus(deps.learn).catch(() => undefined) : undefined;
      return {
        enabled: cfg.enabled, killed: k, dailyCap: cfg.dailyCap, chainCap: cfg.chainCap, today: todayCount(st),
        lastTickAt: st.lastTickAt,
        nextAt: cfg.enabled && !k && last !== null && !quiet ? new Date(Math.max(now(), last + every)).toISOString() : null,
        timerQuiet: quiet, last: st.last, stalled: st.stalled.slice(-5).reverse(), running,
        ...(learn ? { learn } : {}),
      };
    },
    /** The 켜기/끄기 switch. Turning it on starts the clock: only jobs that end from now on are continued. */
    async setEnabled(on: boolean): Promise<LoopConfig> {
      const cfg = await config();
      const next: LoopConfig = { ...cfg, enabled: on, enabledAt: on ? (cfg.enabled ? cfg.enabledAt : iso()) : cfg.enabledAt };
      await writeJson(p.config, next);
      const st = await readState();
      await record(st, { act: on ? 'idle' : 'off', why: on ? '루프 켬 (오너)' : '루프 끔 (오너)' });
      await save(st);
      return next;
    },
    /** 즉시 정지: writes KILL (the hub never removes it) and SIGTERMs the running loop jobs. */
    async kill(runs: RunItem[]): Promise<{ stopped: string[] }> {
      await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(p.kill, `${iso()} owner(hub)\n`, { mode: 0o600 });
      const stopped = await stopAll(runs);
      const st = await readState();
      await record(st, { act: 'killed', why: `KILL 파일 생성 · 멈춘 PID ${stopped.length}개` });
      await save(st);
      return { stopped };
    },
    /** One tick. Returns the decisions it made (each also appended to decisions.jsonl). */
    async tick(): Promise<LoopDecision[]> {
      const cfg = await config();
      const k = await killed();
      // off (and not killed): touch nothing, not even state.json
      if (!cfg.enabled && !k) return [];
      const st = await readState();
      st.lastTickAt = iso();
      const out: LoopDecision[] = [];
      const done = async (d: Omit<LoopDecision, 'ts'>) => { out.push(await record(st, d)); };
      try {
        if (k) {
          const stopped = await stopAll(await deps.jobs.list());
          await done({ act: 'killed', why: stopped.length ? `KILL 파일 · 멈춤 ${stopped.join(', ')}` : 'KILL 파일 있음' });
          return out;
        }
        const runs = await deps.jobs.list();
        const hooks = deps.learn ? await learnStep(deps.learn, st, runs) : null;
        if (todayCount(st) >= cfg.dailyCap) { await done({ act: 'daily-cap', why: `오늘 ${todayCount(st)}/${cfg.dailyCap}회` }); return out; }
        const busy = runs.find((r) => r.loop && (r.alive || r.working));
        if (busy) { await done({ act: 'busy', run: busy.id, why: '루프 작업이 아직 실행 중' }); return out; }
        const since = cfg.enabledAt ? Date.parse(cfg.enabledAt) : now();
        const stalledRoots = new Set(st.stalled.map((s) => s.root));
        const cands = runs.filter((r) =>
          (r.root === 'jobs' || r.root === 'wt') && r.hasReport && !r.locked && !r.alive && !r.working && !st.handled[r.id] &&
          r.endedAt !== null && Date.parse(r.endedAt) >= since &&
          (r.statusKind === 'done' || ((r.statusKind === 'blocked' || r.statusKind === 'partial') && !!r.loop)),
        ).sort((a, b) => a.endedAt!.localeCompare(b.endedAt!));
        // the router's urgency first (rules only, no model call), oldest first within the same urgency
        if (deps.router) {
          const urg = (r: RunItem) => routeRules({ title: r.title, text: `${r.reason ?? ''}\n${r.summary ?? ''}`, cwd: r.cwd, statusKind: r.statusKind }, []).urgency;
          cands.sort((a, b) => urg(b) - urg(a));
        }
        if (!cands.length) { await done({ act: 'idle', why: '이어갈 완료 작업 없음' }); return out; }
        for (const r of cands) {
          const depth = r.loop?.depth ?? 0;
          const root = r.loop?.root ?? r.id;
          if (stalledRoots.has(root)) { await done({ act: 'stalled', run: r.id, why: '이 연쇄는 같은 실패로 멈춰 있음' }); continue; }
          if (r.statusKind !== 'done') {
            const key = failureKey(r.reason ?? r.status);
            const seen = (st.failures[root] ??= []);
            seen.push(key);
            if (seen.filter((k) => k === key).length >= 2) {
              st.stalled.push({ root, run: r.id, reason: r.reason ?? r.status ?? '막힘', at: iso() });
              await done({ act: 'stalled', run: r.id, why: `같은 실패 2회: ${(r.reason ?? r.status ?? '').slice(0, 160)}` });
              continue;
            }
          }
          if (depth >= cfg.chainCap) { await done({ act: 'chain-cap', run: r.id, depth, why: `연쇄 ${depth}/${cfg.chainCap} — 여기서 멈춤` }); continue; }
          const draft = await deps.jobs.nextDraft(r.id).catch(() => null);
          if (!draft || draft.empty) { await done({ act: 'nothing-next', run: r.id, why: 'REPORT 에 다음 단계가 없음' }); continue; }
          // the full verdict (the cheap model only when the rules are unsure); a router error keeps the old path
          const route = deps.router ? await deps.router.route({ title: draft.title, text: draft.items.join('\n'), cwd: draft.cwd, statusKind: r.statusKind }, { ref: r.id }).catch(() => draft.route ?? null) : (draft.route ?? null);
          const risks = [...new Set<Risk>([...draft.risks, ...(route?.risk.reasons ?? [])])];
          if (risks.length) {
            const words = risks.map((k) => RISK_LABEL[k]).join('·');
            const req = { title: `${draft.title} (${words})`, detail: `자가 개선 루프가 만든 다음 작업 초안입니다. ${words} 가 들어 있어 실행하지 않았습니다.${route ? `\n라우터: ${routeLine(route)} — ${route.why}` : ''}\n\n${draft.brief}`, ...(route ? { route } : {}) };
            // stage 2: with batchApproval on and a plug, the draft joins the day's one approval; otherwise it is filed alone
            const batched = hooks?.batchApproval.enabled && deps.stage2?.batch ? await deps.stage2.batch({ ...req, root, run: r.id }).catch(() => null) : null;
            const id = batched ?? (await deps.approvals.request({ ...req, from: 'msg-loop', mode: 'msg' }));
            st.asked.push({ id, root, run: r.id });
            await done({ act: 'to-approval', run: r.id, approval: id, why: `${words} → 정하실 일${batched ? ' (묶음)' : ''}`, ...(route ? { route: routeLine(route) } : {}) });
            continue;
          }
          const abs = draft.cwd ? (draft.cwd.startsWith('~/') ? path.join(deps.home, draft.cwd.slice(2)) : draft.cwd) : null;
          if (!abs || forbiddenDir(deps.home, abs) || !(await isLinkedWorktree(abs))) {
            await done({ act: 'not-worktree', run: r.id, why: abs ? `${draft.cwd} 는 로컬 워크트리가 아님` : '작업 폴더가 정해지지 않음' });
            continue;
          }
          const eng = await chooseEngine(cfg);
          if (!eng.engine) { await done({ act: 'no-engine', run: r.id, why: eng.why }); return out; }
          // the seat check wins (a full Claude week → Codex); otherwise the router's engine: Codex, or Claude with its model
          let engine: EngineId = eng.engine;
          let model: 'sonnet' | 'opus' | 'fable' | undefined;
          let why = eng.why;
          if (route && eng.engine === 'claude') {
            const l = launchFor(route.engine);
            if (l.engine === 'codex' && !(await deps.openAiLimited().catch(() => true))) engine = 'codex';
            model = engine === 'claude' ? l.model : undefined;
            why = `${eng.why} · 라우터 ${ENGINE_LABEL[route.engine]}${engine === 'claude' && route.engine === 'codex' ? '(Codex 한도 → Claude)' : ''}`;
          }
          try {
            const res = await deps.jobs.create({ mode: 'msg', engine, ...(model ? { model } : {}), brief: draft.brief, title: draft.title, cwd: draft.cwd!, nextOf: r.id, loop: { root, depth: depth + 1, from: r.id } });
            st.launches.push({ at: iso(), run: r.id, job: res.jobDir, engine, depth: depth + 1 });
            await done({ act: 'launched', run: r.id, job: res.jobDir, engine, ...(model ? { model } : {}), depth: depth + 1, why, ...(route ? { route: routeLine(route) } : {}) });
          } catch (err) {
            await done({ act: 'failed', run: r.id, why: `시작 실패: ${(err as Error).message.slice(0, 160)}` });
          }
          return out; // at most one launch per tick
        }
        return out;
      } finally {
        await save(st);
      }
    },
  };
}

export type LoopService = ReturnType<typeof createLoop>;

async function learnStatus(learn: LearnService): Promise<NonNullable<LoopStatus['learn']>> {
  const [lessons, hooks, metrics] = await Promise.all([learn.lessons(), learn.hooks(), fs.readFile(learn.paths.metrics, 'utf8').catch(() => '')]);
  const lastLine = metrics.trimEnd().split('\n').pop();
  let lastMetric: LoopMetric | null = null;
  try { lastMetric = lastLine ? (JSON.parse(lastLine) as LoopMetric) : null; } catch { lastMetric = null; }
  return { lessons: lessons.length, lastMetric, hooks };
}

/** The one-line Korean for a decision, for the overview and the CLI. */
export function decisionText(d: LoopDecision): string {
  const what: Record<LoopAct, string> = {
    killed: '정지됨', off: '꺼짐', 'daily-cap': '오늘 한도', busy: '대기', idle: '대기', 'chain-cap': '연쇄 한도', stalled: '같은 실패로 멈춤',
    'nothing-next': '다음 단계 없음', 'to-approval': '정하실 일로', 'not-worktree': '건너뜀', 'no-engine': '엔진 없음', launched: '시작', failed: '시작 실패',
  };
  return `${what[d.act]} · ${d.why}`;
}
