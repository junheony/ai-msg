/**
 * 자가 개선 루프 (off by default): when a job ends DONE, read its REPORT.md, draft the next brief (next.ts) and start
 * it; when that one ends, do it again. One tick (scripts/msg-loop.ts, run by a systemd --user timer) makes at most one
 * decision that launches anything, and writes every decision — launched or not — to `~/.msg/loop/decisions.jsonl`.
 *
 * Safeguards, in the order a tick checks them:
 *   KILL file (`~/.msg/loop/KILL`)  → nothing starts, and every running loop job gets SIGTERM. Removing the file by hand
 *                                     is the only way back (the hub never deletes it).
 *   switch off                       → nothing starts (the default; the switch is config.json `enabled`).
 *   daily cap                        → at most this many launches that change things per KST day: `dailyCap` when the Claude
 *                                     accounts are tight, up to `dailyCapMax` when they have room (execCap). Read-only runs
 *                                     (a fix run that only gathers evidence) count apart, up to READ_ONLY_CAP; 목표 점검 jobs
 *                                     are outside both. Stalls, waits and asks are still decided at the cap.
 *   seats                            → Claude full, or better-class work waiting (seats.ts) → Codex (code) / Hermes (ops).
 *   approval wait                    → a run whose REPORT says `승인 대기: <id>` (still pending) waits; no next draft.
 *   goals                            → idle: one read-only 목표 점검 job per tab per KST day (goals.ts, ~/wiki/goals); the same open checklist item twice → a 목표 실행 job that does it.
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
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { forbiddenAsk, forbiddenDir } from './guard';
import { DEFAULT_HUB_MODEL, explicitModel, type EngineId } from './engines';
import { JobError, reportPathOf, type BeforeStart, type RunItem, type RunLoop } from './jobs';
import type { PrecheckService } from './precheck';
import type { LearnService, LoopHooks, LoopMetric } from './loop-learn';
import { lessonFamily, stripLessons, warnedFamilies, type RepeatStats } from './lesson-pick';
import { failureKey, ownerRisks, risksOf, RISK_LABEL, type NextDraft, type Risk } from './next';
import type { RsiLog } from './rsi-log';
import { goalPickRec, goalRank, itemTexts, goalReportLines, goalResultLine, goalWorkBrief, LOOP_SKIP_TABS, pickGoalItem, pickKey, settleGoalItem, type GoalGap, type GoalPickRec } from './goals';
import { outputsCited } from './harness-facts';
import { assignBrief, assignLine, assignSkip, assignState, familyOf, FAILS_TO_CARD, MAX_ALIVE, PROMOTE_AFTER, ruleFor, type AssignFamily, type AssignItem, type AssignPrev, type AssignRecord, type AssignView } from './assign';
import { fixBrief, MAX_FIXES, repairBrief, type Verdict, type VerifyService } from './verify';
import { fingerprint, gateUnchanged, GATE_TTL_H, type GateRecord } from './token-gate';
import { ENGINE_LABEL, launchFor, routeLine, routeRules, type RouteInput, type RouteVerdict } from './router';

export interface LoopConfig {
  enabled: boolean;
  /** When the switch was last turned on; only jobs that ended after it are continued. */
  enabledAt: string | null;
  /** Launches a KST day when the Claude accounts are tight (the floor of execCap). */
  dailyCap: number;
  /** Launches a KST day when they have room (the ceiling of execCap). */
  dailyCapMax: number;
  chainCap: number;
  /** Claude's weekly use (of the account claude-pick chooses) at or above this → Codex. */
  codexAtWeeklyPct: number;
  /** How often the timer ticks (minutes), for 다음 예정. Must match deploy/systemd/msg-loop.timer. */
  everyMin: number;
  /** Claude jobs alive on this server (any, not only the loop's) at or above this → wait. */
  maxClaude: number;
  /** Only runs that ended within this many hours are graded (an old backlog is not graded all at once). */
  verifyWindowH: number;
  /** Model gradings a KST day (cache hits and small changes by the rules do not count); past it only those are graded. */
  gradeDailyCap: number;
  /** 목표 실행 launches a KST day, all tabs (config `goalDailyCap`; GOAL_DAILY_CAP when absent). */
  goalDailyCap: number;
  /** 목표 실행 launches a KST day for one tab (config `goalPerTabDay`; GOAL_PER_TAB_DAY when absent). */
  goalPerTabDay: number;
  /** Tabs (run mode) graded before other non-loop runs; loop runs and their fixes always come first. */
  gradeTabs: string[];
  /** 입력이 지난번과 같고 그때 변화·이상이 없었으면 목표 실행·담당 점검 워커를 띄우지 않는다 (token-gate.ts). 기본 켜짐; `false` 로 끈다. */
  skipUnchanged: boolean;
  /** A fingerprint older than this many hours is asked again whatever it says (config `skipUnchangedTtlH`). */
  skipUnchangedTtlH: number;
}

export const LOOP_DEFAULTS: LoopConfig = { enabled: false, enabledAt: null, dailyCap: 18, dailyCapMax: 30, chainCap: 3, codexAtWeeklyPct: 85, everyMin: 10, maxClaude: 4, verifyWindowH: 24, gradeDailyCap: 40, goalDailyCap: 24, goalPerTabDay: 2, skipUnchanged: true, skipUnchangedTtlH: GATE_TTL_H, gradeTabs: ['msg', 'nexus', 'trading', 'quant', 'video', 'game', 'ops', 'yapping', 'blog', 'artist', 'research', 'home', 'design', 'products', 'payback', 'stock'] };
/** Grading takes a model call; at most this many per tick. */
export const GRADES_PER_TICK = 2;
/** The day's model gradings are released over the day: this many hours' worth are open at 00:00 KST, one more each hour. */
export const GRADE_HEAD_START_H = 6;

/**
 * Model gradings still allowed now: the cap minus what was used, but no more than the share of the day gone by (plus a head
 * start). Without the pacing a backlog at midnight used all 30 in the first hour and nothing was graded for the next 17.
 */
export function gradeRoom(o: { cap: number; used: number; nowMs: number }): number {
  const kstHour = new Date(o.nowMs + 9 * 3600_000).getUTCHours();
  const open = Math.min(o.cap, Math.ceil((o.cap * (kstHour + GRADE_HEAD_START_H + 1)) / 24));
  return Math.max(0, open - o.used);
}
/** Read-only runs (evidence only, nothing changed) a KST day: counted apart from the launches that change things. */
export const READ_ONLY_CAP = 12;

/**
 * The day's cap on launches that change things, from the Claude accounts' room: the lowest weekly use among the
 * accounts claude-pick may use (the protected one aside). ≤50% → `hi`, ≤70% → halfway, above or unknown → `lo`.
 */
export function execCap(p: Pick | null, lo: number, hi: number): number {
  const pct = p ? p.freeWeeklyPct ?? p.weeklyPct : null;
  if (pct === null || pct === undefined || !Number.isFinite(pct) || hi <= lo) return lo;
  if (pct <= 50) return hi;
  if (pct <= 70) return Math.round((lo + hi) / 2);
  return lo;
}

export type LoopAct = 'killed' | 'off' | 'daily-cap' | 'busy' | 'idle' | 'chain-cap' | 'stalled' | 'nothing-next' | 'to-approval' | 'not-worktree' | 'no-engine' | 'launched' | 'failed' | 'graded' | 'sent-back' | 'same-task' | 'waiting' | 'unstalled' | 'skipped-unchanged';

export interface LoopDecision { ts: string; act: LoopAct; run?: string; why: string; job?: string; engine?: EngineId; model?: string; approval?: string; depth?: number; route?: string; score?: number; learned?: number; goal?: string }

/** What the loop keeps of a verdict (verify.ts) to decide on the run. */
export interface LoopVerdict { at: string; score: number; pass: boolean; attempt: number; grader: string; next: string[] }

export interface LoopStall {
  root: string; run: string; reason: string; at: string;
  /** The owner's repair runs (개요 '고쳐서 다시') this stall was already graded again after: one re-grade per repair. */
  regraded?: string[];
}
/** How a stall the grader caused starts its reason (the only kind a re-grade can open). */
export const GRADE_STALL = '검증 미달';

interface LoopState {
  handled: Record<string, { at: string; act: LoopAct; tries?: number }>;
  launches: { at: string; run: string; job: string; engine: EngineId; depth: number; title?: string; goal?: string; ro?: boolean }[];
  /** chain root → failure keys of its BLOCKED runs, oldest first. */
  failures: Record<string, string[]>;
  stalled: LoopStall[];
  lastTickAt: string | null;
  last: LoopDecision | null;
  /** Loop jobs already written to metrics.jsonl (run → when). */
  measured: Record<string, string>;
  /** Drafts this loop filed to 승인함, by chain, so an owner rejection counts against that chain. */
  asked: { id: string; root: string; run: string }[];
  /** run → its grade (verify.ts). */
  verified: Record<string, LoopVerdict>;
  /** KST days whose 하루 요약 is written. */
  summarized: string[];
  /** tab → its last 목표 점검 job (one per tab per KST day). */
  goals: Record<string, { day: string; job: string; title: string; at: string; item?: string; same?: number; result?: { text: string; job: string; at: string } }>;
  /** goal chain root → its item at launch: only the loop ticks it, after a passing grade (settleGoalItem) */
  goalPicks?: Record<string, GoalPickRec>;
  /** The last tick's execCap (status shows it without calling claude-pick). */
  cap?: { day: string; n: number };
  /** run → the KST day it was left ungraded at the daily grade cap (graded again from the next day). */
  gradeSkip?: Record<string, string>;
  /** chain root → the owner's repair runs already used to open a stall of it (any stall of the chain): one open per repair. */
  repaired?: Record<string, string[]>;
  /** chain root → the one extra read-only fix a 수리-뒤-미달 stall was given (never a second). */
  extraFix?: Record<string, { at: string; run: string; pending?: boolean }>;
  /** The KST day the grade cap was last noted in decisions.jsonl. */
  gradeCapNoted?: string;
  /** 입력 지문 게이트 (token-gate.ts): `goal:<tab>` / `assign:<key>` → the inputs the last launched worker saw. */
  gateFp?: Record<string, GateRecord>;
  /** gate key → `<KST day>:<fp>` of the last 'skipped-unchanged' line (one line a day, not one a tick). */
  gateNoted?: Record<string, string>;
  /** chain root → when an owner's re-grade of its stalled run began (a claim: no second click and no tick grades it meanwhile). */
  regrading?: Record<string, string>;
  /** 운영 고리 자동 할당 (assign.ts): alert key → what was handed to its worker. */
  assigns?: Record<string, AssignRecord>;
  /** 같은 문제 묶음 (assign.ts familyOf): launches shared by every wording of one problem. */
  families?: Record<string, AssignFamily>;
  /** mode → when the owner pressed 담당에게 맡기기 (the next tick starts it, before anything else). */
  assignAsk?: Record<string, string>;
  /**
   * job → the 금지 families its brief carried (lesson-pick.ts marker), and once graded which of them the grader found again
   * (`back`): the repeat-despite-warning rate the status shows.
   */
  warned?: Record<string, { at: string; fams: string[]; checked?: string; back?: string[] }>;
  /** chain root → the loop's own 자동 수리 of its 검증 미달 stall (one per chain, ever): the stalled run and the repair job. */
  autoRepair?: Record<string, { run: string; at: string; job: string }>;
}

/** What the 'regrade' button hands back: the new grade and the sentence the card shows. */
export interface RegradeResult { pass: boolean; score: number; grader: string; say: string }

/** How long a re-grade claim holds (a model grading takes minutes; a crashed one frees itself). */
const CLAIM_MS = 20 * 60_000;
/** A 검증 미달 stall older than this is left to the owner (자동 수리 is for a chain that just stopped). */
export const AUTO_REPAIR_MAX_MS = 72 * 3600_000;
/** How long a fresh 검증 미달 stall waits for the owner's repair (or msg-autopilot's) before the loop sends its own. */
export const AUTO_REPAIR_AFTER_MS = 60 * 60_000;
/** A tick waits this long for state.lock, then skips itself. */
const TICK_LOCK_WAIT_MS = 3_000;
/** Linux start time of a process (field 22 of /proc/<pid>/stat), '0' when unreadable: tells a reused pid from the holder. */
const procStart = async (pid: number): Promise<string> => {
  const t = await fs.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
  return t.slice(t.lastIndexOf(')') + 2).split(' ')[19] ?? '0';
};

const QUIET = new Set<LoopAct>(['idle', 'busy', 'daily-cap', 'killed', 'no-engine', 'waiting']);

/** The cycle log's verb for each decision worth a line (rsi-log.ts); the waiting ones are not logged. */
const STEP: Partial<Record<LoopAct, string>> = {
  graded: '검증', 'sent-back': '돌려보냄', launched: '다음 작업 시작', stalled: '멈춤', 'chain-cap': '연쇄 한도', 'same-task': '같은 작업 반복 멈춤',
  unstalled: '멈춤 풀림', 'skipped-unchanged': '입력 같아 건너뜀', 'to-approval': '정하실 일', 'nothing-next': '다음 단계 없음', 'not-worktree': '건너뜀', failed: '시작 실패', killed: '정지', 'daily-cap': '오늘 한도',
};

/** `~/ai-msg` or one of its `~/ai-msg-*` worktrees. */
export const isAiMsg = (cwd: string | null | undefined): boolean => !!cwd && /^(?:~|\/home\/[^/]+)\/ai-msg(?:-[\w.-]+)?\/?$/.test(cwd);

/** How long a failed start waits before its one retry. */
export const RETRY_FAILED_MS = 20 * 60_000;
/** 목표 실행 limits (defaults; config.json `goalPerTabDay` / `goalDailyCap` override): a tab at most 2 a KST day, all tabs 24, two at once (inside the server's heavy-slot policy of 3). Owner 2026-12-07 "게임 줄이고 … MSG 루프도 개선해" (token burn). */
export const GOAL_PER_TAB_DAY = 2;
export const GOAL_DAILY_CAP = 24;
export const GOAL_ALIVE = 2;
/**
 * The order tabs are tried for a 목표 실행 (sorts `gaps` in place): a tab with a down alert and no job yet today first (a real
 * fault beats the revenue order), then the fewest jobs today, then GOAL_PRIORITY (revenue first), then the longest waiting.
 */
export function goalOrder(gaps: GoalGap[], nToday: (tab: string) => number, lastAt: (tab: string) => string): GoalGap[] {
  const urgent = (g: GoalGap) => (nToday(g.tab) === 0 && g.alerts.some((a) => a.level === 'down') ? 0 : 1);
  return gaps.sort((a, b) => urgent(a) - urgent(b) || nToday(a.tab) - nToday(b.tab) || goalRank(a.tab) - goalRank(b.tab) || lastAt(a.tab).localeCompare(lastAt(b.tab)));
}

/** A tab's next job waits this long for the last one's grade. */
export const GOAL_GRADE_WAIT_MS = 2 * 3600_000;
/** The same item picked this many times in a KST day without being checked off is passed over for the rest of the day. */
export const GOAL_SAME_MAX = 2;

const empty = (): LoopState => ({ handled: {}, launches: [], failures: {}, stalled: [], lastTickAt: null, last: null, measured: {}, asked: [], verified: {}, summarized: [], goals: {} });

/** A REPORT's own `승인 대기: <id>` (the CLAUDE.md rule puts it on line 2). */
export const approvalWaitOf = (report: string): string | null => /^\s*[-*>]?\s*\**승인 대기\**\s*:\s*`?([A-Za-z0-9][A-Za-z0-9._-]{0,79})/m.exec(report.split('\n').slice(0, 12).join('\n'))?.[1] ?? null;

export interface GoalProgress { tab: string; goal: string; source: string; alerts: number; now: string | null; next: string | null; job: string | null; at: string | null; result?: { text: string; job: string; at: string } | null }

export interface LoopStatus {
  enabled: boolean;
  killed: boolean;
  /** Today's cap on launches that change things (execCap, from the accounts' room at the last tick). */
  dailyCap: number;
  chainCap: number;
  today: number;
  /** Read-only runs today and their own cap (apart from `today`). */
  readOnly?: { today: number; cap: number };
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
  learn?: {
    lessons: number; lastMetric: LoopMetric | null; hooks: LoopHooks;
    /**
     * 반복률: of the last 7 days' (run, mistake) pairs the grader wrote, how many another run already had (lesson-pick.ts), and of
     * the graded jobs whose brief carried a 금지 section, how many got one of those mistakes again.
     */
    repeats?: RepeatStats & { warned: { graded: number; repeated: number } };
  };
  /** Today's (KST) gradings, when a verifier is wired. */
  verify?: { graded: number; passed: number; sentBack: number; byModel?: number; cap?: number };
  /** 탭별 목표: the goal, open alerts, and the last 목표 점검 job's `현재:`/`다음:`. Absent without a goals source. */
  goals?: GoalProgress[];
  /** 운영 고리 자동 할당: one entry per alert handed to a worker (or asked for), newest first. */
  assigns?: (AssignView & { line: string; asked?: boolean })[];
}

export interface Pick {
  account: string | null; weeklyPct: number | null; ok: boolean;
  /** The lowest weekly use among the accounts claude-pick may use (the protected one aside). */
  freeWeeklyPct?: number | null;
}

export interface LoopDeps {
  /** `~/.msg` */
  root: string;
  home: string;
  now?: () => number;
  jobs: {
    list(): Promise<RunItem[]>;
    /** One run by id, however old (list() is the newest 80; a stalled run may be older). */
    get?(id: string): Promise<RunItem>;
    nextDraft(id: string): Promise<NextDraft>;
    create(o: { mode: string; engine: EngineId; model?: 'sonnet' | 'opus' | 'fable'; brief: string; title?: string; cwd?: string; nextOf?: string; loop?: RunLoop; beforeStart?: BeforeStart }): Promise<{ run: RunItem; jobDir: string }>;
    stop(id: string, pid: number): Promise<unknown>;
    /** The run's own brief (what a fix run repeats). Optional: without it a fix run carries only the grader's fixes. */
    brief?(id: string): Promise<string | null>;
  };
  /** The grader (verify.ts). Without it the loop does not grade and decides exactly as before. */
  verify?: VerifyService;
  /** The cycle log (rsi-log.ts): wiki/log/rsi and the activity feed. */
  log?: RsiLog;
  /** A fresh linked worktree of the ai-msg checkout for a draft that names the main checkout; returns its path. */
  worktree?: (title: string) => Promise<string>;
  /** Extra kill switches (any one present stops the loop like KILL), e.g. ~/.msg-autopilot.stop. */
  stopFiles?: string[];
  /**
   * Whether a worktree's REPORT.md is that worktree's own (changed there or on its branch), not the copy every checkout
   * inherits from main. Default: yes. Without it a live session's worktree would look finished.
   */
  ownReport?: (r: RunItem) => Promise<boolean>;
  /** The boss's scan (boss.ts): after new graded lessons, so a repeated one becomes a CLAUDE.md / AGENTS.md rule. */
  boss?: { scan(): Promise<{ added?: string[] } | unknown> };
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
   * Stage 2: the plug points the hooks.json switches turn on. With a switch on but no plug, the loop behaves as before.
   * `batch` (loop-live.ts dailyBatch) files a draft into the day's one combined approval and returns its id (null = file it alone);
   * `preview` gets each 완료 loop job so a reviewed UI change can be previewed.
   */
  stage2?: { batch?: (req: { title: string; detail: string; root: string; run: string }) => Promise<string | null>; preview?: (run: RunItem) => Promise<void> };
  /** 탭별 목표와 그 차이 (goals.ts), worst first. With it an idle loop starts one read-only 목표 점검 job per tab per KST day. */
  goals?: () => Promise<GoalGap[]>;
  /**
   * 운영 고리 자동 할당 (assign.ts): the open alerts, and which fields are paused / waiting on the owner / hidden. With it an
   * idle loop hands each open alert to the field's own worker (one launch a tick), and the 개요 button can ask for one.
   */
  assignSource?: () => Promise<{ items: AssignItem[]; paused: string[]; waits: string[]; hidden: string[] }>;
  /** A run's REPORT.md (its `승인 대기: <id>`, a goal job's `현재:`/`다음:`). */
  report?: (r: RunItem) => Promise<string | null>;
  /** Ids pending in 승인함. With it a chain that waits on one of them waits, instead of drafting the next job. */
  pendingApprovals?: () => Promise<Set<string>>;
  /** Better-class work (장애·출하·수리) waiting for a Claude seat (seats.ts): while any waits, a loop launch does not take Claude. */
  seatsAhead?: () => Promise<{ title: string }[]>;
  /**
   * The runs the owner started from a stalled chain's 개요 card (고쳐서 다시 · 이렇게 해 줘), by chain root. With it a
   * 검증 미달 stall is graded again once such a run ended 완료 and passed, and the stall opens when that grade passes.
   * Without it a stall stays until someone edits state.json. `runIds` are the stalled runs (their `blocked:` cards and
   * msg-autopilot's 자동 수리 of them count too, loop-live.ts). The loop's own 자동 수리 (st.autoRepair) is added to these.
   */
  repairs?: (root: string, runIds?: string[]) => Promise<string[]>;
  /**
   * 작업 전 검사 (precheck.ts): a new job whose brief compares a value before and after gets that value saved to
   * evidence/before.txt before its worker starts. Without it a launch is exactly as before.
   */
  precheck?: PrecheckService;
  /** Test seam: how long anything waits for state.lock (default: tick 3 s, re-grade 15 s to claim and 2 min to file). */
  lockWaitMs?: number;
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
    dailyCapMax: Math.max(int(o.dailyCap, 0, 24, LOOP_DEFAULTS.dailyCap), int(o.dailyCapMax, 0, 48, LOOP_DEFAULTS.dailyCapMax)),
    chainCap: int(o.chainCap, 1, 10, LOOP_DEFAULTS.chainCap),
    codexAtWeeklyPct: int(o.codexAtWeeklyPct, 1, 100, LOOP_DEFAULTS.codexAtWeeklyPct),
    everyMin: int(o.everyMin, 1, 1440, LOOP_DEFAULTS.everyMin),
    maxClaude: int(o.maxClaude, 1, 8, LOOP_DEFAULTS.maxClaude),
    verifyWindowH: int(o.verifyWindowH, 1, 24 * 14, LOOP_DEFAULTS.verifyWindowH),
    gradeDailyCap: int(o.gradeDailyCap, 0, 200, LOOP_DEFAULTS.gradeDailyCap),
    goalDailyCap: int(o.goalDailyCap, 0, 200, LOOP_DEFAULTS.goalDailyCap),
    goalPerTabDay: int(o.goalPerTabDay, 0, 20, LOOP_DEFAULTS.goalPerTabDay),
    skipUnchanged: o.skipUnchanged !== false,
    skipUnchangedTtlH: int(o.skipUnchangedTtlH, 1, 24 * 14, LOOP_DEFAULTS.skipUnchangedTtlH),
    gradeTabs: Array.isArray(o.gradeTabs) && o.gradeTabs.every((t) => typeof t === 'string') ? (o.gradeTabs as string[]).slice(0, 20) : [...LOOP_DEFAULTS.gradeTabs],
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
  const exists = (f: string) => fs.access(f).then(() => true, () => false);
  const killed = async () => (await Promise.all([p.kill, ...(deps.stopFiles ?? [])].map(exists))).some(Boolean);
  const record = async (st: LoopState, d: Omit<LoopDecision, 'ts'>): Promise<LoopDecision> => {
    const full: LoopDecision = { ts: iso(), ...d };
    // a waiting state repeated tick after tick is one line, not 144 a day
    const repeat = !!st.last && QUIET.has(d.act) && st.last.act === d.act && st.last.run === d.run && st.last.why === d.why;
    if (!repeat) {
      await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
      await fs.appendFile(p.decisions, JSON.stringify(full) + '\n', { mode: 0o600, flag: 'a' });
    }
    st.last = full;
    if (d.run && d.act !== 'busy' && d.act !== 'no-engine' && d.act !== 'idle' && d.act !== 'graded' && d.act !== 'daily-cap' && d.act !== 'waiting') {
      const prev = st.handled[d.run];
      st.handled[d.run] = { at: full.ts, act: d.act, ...(d.act === 'failed' ? { tries: (prev?.act === 'failed' ? prev.tries ?? 1 : 0) + 1 } : {}) };
    }
    if (!repeat && deps.log && STEP[d.act]) {
      const name = d.run && /^jobs:/.test(d.run) ? d.run.slice(5) : null;
      const jobDir = d.job ?? (name ? `~/jobs/${name}` : undefined);
      await deps.log.line({ ts: full.ts, step: STEP[d.act]!, ...(d.run ? { run: d.run } : {}), ...(jobDir ? { jobDir } : {}), text: `${d.why}${d.job ? ` → ${d.job}` : ''}`, status: d.act === 'stalled' || d.act === 'failed' ? 'blocked' : d.act === 'launched' || d.act === 'sent-back' ? 'running' : 'info' }).catch(() => {});
    }
    return full;
  };
  // 목표 점검 jobs are not counted: they are bounded on their own (one per tab a day, read-only). Read-only runs count apart.
  const todays = (st: LoopState) => st.launches.filter((l) => !l.goal && kstDay(Date.parse(l.at)) === kstDay(now()));
  const todayCount = (st: LoopState) => todays(st).filter((l) => !l.ro).length;
  const readOnlyCount = (st: LoopState) => todays(st).filter((l) => l.ro).length;
  /** Remember an assignment: today's tries, the job, who has it. */
  const noteAssign = (st: LoopState, it: AssignItem, job: string) => {
    st.assigns ??= {};
    const day = kstDay(now());
    const old = st.assigns[it.key];
    st.assigns[it.key] = { ...(old ?? { fails: 0, counted: [] }), day, tries: old?.day === day ? old.tries + 1 : 1, at: iso(), job, owner: ruleFor(it.mode)?.owner ?? it.mode, text: it.text, mode: it.mode };
    st.families ??= {};
    const fk = familyOf(it);
    const fam = st.families[fk];
    st.families[fk] = { ...(fam ?? { launches: 0 }), mode: it.mode, launches: (fam?.launches ?? 0) + 1, day, today: fam?.day === day ? fam.today + 1 : 1, job, at: iso(), ...((fam?.launches ?? 0) >= PROMOTE_AFTER ? { promoted: true } : {}) };
    if (st.assignAsk) delete st.assignAsk[it.mode];
  };
  const capOf = (st: LoopState, cfg: LoopConfig) => (st.cap?.day === kstDay(now()) ? st.cap.n : cfg.dailyCap);
  const save = async (st: LoopState) => {
    // keep the state small: the last 500 handled runs, 60 launches, 20 stalls
    const h = Object.entries(st.handled).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 500);
    const m = Object.entries(st.measured).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 500);
    const v = Object.entries(st.verified).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 500);
    if (st.warned) st.warned = Object.fromEntries(Object.entries(st.warned).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 300));
    await writeJson(p.state, { ...st, handled: Object.fromEntries(h), launches: st.launches.slice(-150), stalled: st.stalled.slice(-20), measured: Object.fromEntries(m), asked: st.asked.slice(-200), verified: Object.fromEntries(v), summarized: st.summarized.slice(-30) });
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

  async function chooseEngine(cfg: LoopConfig, picked?: Pick): Promise<{ engine: EngineId | null; why: string }> {
    const pk = picked ?? await deps.pick().catch((): Pick => ({ account: null, weeklyPct: null, ok: false }));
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

  /**
   * Grades up to GRADES_PER_TICK finished runs (verify.ts), files their lessons, and lets the boss promote repeats.
   * Order: loop fix runs, loop runs, the gradeTabs, the rest (oldest first within each). Past gradeDailyCap model gradings
   * today only cache hits and small changes are graded; the others wait (a loop run's chain waits with it) for tomorrow's
   * room or age out of verifyWindowH. The cap is noted once a day.
   */
  async function verifyStep(verify: VerifyService, st: LoopState, runs: RunItem[], cfg: LoopConfig, since: number, done: (d: Omit<LoopDecision, 'ts'>) => Promise<void>): Promise<void> {
    const from = Math.max(since, now() - cfg.verifyWindowH * 3600_000);
    // a goal run that ended without a grade (BLOCKED, no STATUS): no pass, so an [x] it ticked itself is undone too
    for (const r of runs) {
      const rec = r.loop?.root.startsWith('goal:') ? st.goalPicks?.[r.loop.root] : undefined;
      if (!rec || r.alive || r.working || !r.endedAt || r.statusKind === 'done' || r.statusKind === 'partial' || rec.closed?.includes(r.id)) continue;
      rec.closed = [...(rec.closed ?? []), r.id].slice(-10);
      const set = await settleGoalItem(rec, false, null).catch(() => null);
      if (set?.unticked.length) await done({ act: 'graded', run: r.id, goal: r.loop!.root.split(':')[1], why: `채점 없이 끝남(${r.status || r.statusKind}) — 작업이 찍은 [x] 되돌림: ${set.unticked.join(', ')}` });
    }
    // a skip lasts the rest of the day when the cap is used up, only the current hour when the pacing was what held it back
    const hour = new Date(now() + 9 * 3600_000).toISOString().slice(0, 13);
    // (before 2026-11-12 the value was the bare day for both; those are dropped once so the shape-only verdicts get their turn)
    const capKey = `cap:${kstDay(now())}`;
    const skipped = (id: string) => st.gradeSkip?.[id] === capKey || st.gradeSkip?.[id] === hour;
    for (const [id, at] of Object.entries(st.gradeSkip ?? {})) if (at !== capKey && at !== hour) delete st.gradeSkip![id];
    const rank = (r: RunItem) => (r.loop?.fix ? 0 : r.loop ? 1 : r.mode && cfg.gradeTabs.includes(r.mode) ? 2 : 3);
    const all = runs.filter((r) => (r.root === 'jobs' || r.root === 'wt') && r.hasReport && !r.locked && !r.alive && !r.working && !st.verified[r.id] && !st.handled[r.id] &&
      r.endedAt !== null && Date.parse(r.endedAt) >= from && (r.statusKind === 'done' || r.statusKind === 'partial') && !skipped(r.id))
      .sort((a, b) => rank(a) - rank(b) || a.endedAt!.localeCompare(b.endedAt!));
    const byModelToday = (await verify.today().catch(() => null))?.byModel ?? 0;
    let modelLeft = gradeRoom({ cap: cfg.gradeDailyCap, used: byModelToday, nowMs: now() });
    // the cap is noted only when the whole day's cap is used; a pause for pacing is not the cap
    const capUsed = cfg.gradeDailyCap - byModelToday <= 0;
    let learned = 0;
    let graded = 0;
    for (const r of all) {
      if (graded >= GRADES_PER_TICK) break;
      const v = await verify.grade(r, r.loop?.fix ?? 0, { noModel: modelLeft <= 0, rulesAtCap: !!r.loop }).catch(() => null);
      if (!v) {
        // over the cap: a run the rules cannot grade waits; remembered for the day so the next ticks do not re-read it
        if (modelLeft <= 0) (st.gradeSkip ??= {})[r.id] = capUsed ? capKey : hour;
        continue;
      }
      graded++;
      if (!/^(?:rules|cache)/.test(v.grader)) modelLeft--;
      st.verified[r.id] = { at: v.ts, score: v.score, pass: v.pass, attempt: v.attempt, grader: v.grader, next: v.next };
      const ls = deps.learn ? await deps.learn.addGraded(v).catch(() => []) : [];
      learned += ls.length;
      // a mistake this run's brief banned (금지) that the grader found again: counted, and named in the decision
      const w = st.warned?.[r.id];
      let backNote = '';
      if (w && !w.checked) {
        const found = new Set([...v.rules, ...v.issues].map((t) => lessonFamily({ title: t })));
        w.checked = v.ts; w.back = w.fams.filter((f) => found.has(f));
        if (w.back.length) backNote = ` · 금지했던 실수 다시 나옴: ${w.back.join(', ')}`;
      }
      // a goal job that passed: its one-line 결과 goes to the RSI log and the overview's goal card
      const tab = r.loop?.root.startsWith('goal:') ? r.loop.root.split(':')[1] : undefined;
      const rep = tab && deps.report ? (await deps.report(r).catch(() => null)) ?? '' : '';
      const result = tab && v.pass ? goalResultLine(rep) : null;
      if (tab && result && st.goals?.[tab]) st.goals[tab]!.result = { text: result, job: r.path, at: v.ts };
      // the item's [x]: the loop's after a pass (first 산출물 as its 결과), and one the run ticked itself undone after a miss
      const rec = tab ? st.goalPicks?.[r.loop!.root] : undefined;
      const set = rec ? await settleGoalItem(rec, v.pass, outputsCited(rep)[0] ?? `${r.path}/out`).catch(() => null) : null;
      const mark = set?.ticked.length ? ` · 항목 [x]: ${set.ticked.join(', ')}` : set?.unticked.length ? ` · 작업이 찍은 [x] 되돌림: ${set.unticked.join(', ')}` : '';
      await done({ act: 'graded', run: r.id, score: v.score, learned: ls.length, ...(tab ? { goal: tab } : {}), why: `${v.grader} ${v.score}점 ${v.pass ? '통과' : '미달'}${result ? ` · 결과: ${result}` : v.issues[0] ? ` — ${v.issues[0]}` : ''}${mark}${ls.length ? ` · 교훈 ${ls.length}건` : ''}${backNote}` });
    }
    if (capUsed && st.gradeCapNoted !== kstDay(now())) {
      st.gradeCapNoted = kstDay(now());
      await done({ act: 'daily-cap', why: `오늘 모델 채점 ${cfg.gradeDailyCap}회 다 씀 — 남은 건 규칙으로 채점(산출물·종료 코드·커밋), 멈추지 않음` });
    }
    if (learned && deps.boss) await deps.boss.scan().catch(() => null);
  }

  /** An owner's re-grade of this chain is in flight (button, `regrade` below): the tick leaves its stall alone. */
  const claimed = (st: LoopState, root: string) => { const at = st.regrading?.[root]?.split(' ')[0]; return !!at && now() - Date.parse(at) < CLAIM_MS; };

  /** The grader had no model answer (every judge failed): the rules alone scored it, which says nothing about the run. */
  const noAnswer = (v: Verdict) => v.grader === 'rules' && v.issues.some((x) => x.startsWith('채점 모델 응답 없음'));

  /** The stalled run graded once more, the earlier verdict on the same result not reused. Null: no grader answer or no room today. */
  async function regradeOnce(verify: VerifyService, st: LoopState, target: RunItem, cfg: LoopConfig): Promise<Verdict | null> {
    const noModel = cfg.gradeDailyCap - ((await verify.today().catch(() => null))?.byModel ?? 0) <= 0; // a re-grade the owner asked for ignores the pacing, not the cap
    const v = await verify.grade(target, st.verified[target.id]?.attempt ?? MAX_FIXES, { fresh: true, noModel }).catch(() => null);
    return v && !noAnswer(v) ? v : null;
  }

  /** Files a re-grade: the verdict replaces the run's grade; a pass opens the stall, a miss keeps it with the new reason. Returns the top issue. */
  function settleRegrade(st: LoopState, s: LoopStall, v: Verdict, by: string): string | undefined {
    st.verified[s.run] = { at: v.ts, score: v.score, pass: v.pass, attempt: v.attempt, grader: v.grader, next: v.next };
    const top = v.issues[0]?.replace(/\s+/g, ' ').slice(0, 140);
    if (v.pass) st.stalled = st.stalled.filter((x) => x !== s);
    else s.reason = `${GRADE_STALL} — ${by} 다시 채점도 ${v.score}점${top ? ` — ${top}` : ''}`;
    return top;
  }
  /** The repair runs of this chain already used to open a stall (this stall's list and every earlier stall of the chain). */
  const usedRepairs = (st: LoopState, s: LoopStall) => new Set([...(s.regraded ?? []), ...(st.repaired?.[s.root] ?? [])]);
  const useRepair = (st: LoopState, s: LoopStall, id: string) => {
    (s.regraded ??= []).push(id);
    const l = ((st.repaired ??= {})[s.root] ??= []);
    l.push(id);
    st.repaired[s.root] = l.slice(-20);
  };

  /**
   * The owner's repair run that can act on this stall: ended 완료 after the stall, passed its own grade, not used before,
   * and its merge (the fix itself) does not wait in 승인함. `waiting` = one is still running or not yet graded.
   */
  async function readyRepair(st: LoopState, s: LoopStall, runOf: (id: string) => Promise<RunItem | null>, pending: Set<string> | null): Promise<{ fix?: RunItem; waiting: boolean }> {
    const used = usedRepairs(st, s);
    let waiting = false;
    const auto = st.autoRepair?.[s.root];
    const ids = [...(deps.repairs ? await deps.repairs(s.root, [s.run]).catch((): string[] => []) : []), ...(auto && auto.run === s.run && auto.job ? [auto.job] : [])];
    for (const id of [...new Set(ids)]) {
      const r = await runOf(id);
      if (!r || used.has(id)) continue;
      if (r.alive || r.working) { waiting = true; continue; }
      if (r.statusKind !== 'done' || (r.endedAt && Date.parse(r.endedAt) < Date.parse(s.at))) continue;
      if (!st.verified[id]?.pass) { waiting = true; continue; }
      // an unreadable approval list or REPORT is "don't know": wait, never open
      if (deps.pendingApprovals && !pending) { waiting = true; continue; }
      const rep = deps.report ? await deps.report(r).catch(() => null) : '';
      if (rep === null) { waiting = true; continue; }
      const own = pending ? approvalWaitOf(rep) : null;
      if (own && pending!.has(own)) { waiting = true; continue; }
      return { fix: r, waiting };
    }
    return { waiting };
  }

  /**
   * A stall whose run waits on an approval (its REPORT's `승인 대기:` line) that is no longer pending — decided,
   * superseded or expired — opens: the owner's answer is in, so the chain is not stuck on anything the loop can see.
   * (owner, 2026-11-11: a 22-hour 검증 미달 stall stayed after its fix was approved and the unit ran clean seven times,
   * and a 승인 필요 stall stayed after its card was closed.) A stall with no such line keeps waiting for a repair.
   */
  async function settleStep(st: LoopState, runs: RunItem[], done: (d: Omit<LoopDecision, 'ts'>) => Promise<void>): Promise<void> {
    if (!st.stalled.length || !deps.pendingApprovals || !deps.report) return;
    const pending = await deps.pendingApprovals().catch(() => null);
    if (!pending) return;
    for (const s of [...st.stalled]) {
      const r = runs.find((x) => x.id === s.run) ?? (deps.jobs.get ? await deps.jobs.get(s.run).catch(() => null) : null);
      if (!r || !r.hasReport || r.alive || r.working) continue;
      const own = approvalWaitOf((await deps.report(r).catch(() => null)) ?? '');
      if (!own || pending.has(own)) continue;
      st.stalled = st.stalled.filter((x) => x !== s);
      await done({ act: 'unstalled', run: r.id, why: `기다리던 승인(${own})이 처리돼 멈춤을 닫음` });
    }
  }

  /**
   * A stall after the owner's repair ('고쳐서 다시'): the repair run ended 완료, passed its own grade and waits on no approval.
   *   - 검증 미달: the stalled run is graded once more (the grader may have been what was wrong). A pass opens the stall
   *     (the card leaves the 개요); a miss keeps it with the new reason. The earlier verdict on the same result is not
   *     reused (it is the one in question); at the daily grade cap the re-grade waits for tomorrow's room.
   *   - 같은 실패 2회 (BLOCKED): nothing to grade; the verified repair opens the stall and the chain's failure count starts
   *     over, so the same two old failures do not stall it again at once.
   * One opening per repair run (st.repaired, across the chain's stalls), at most one a tick. An opened run is not
   * continued on its own: its next step is whatever its REPORT already filed.
   */
  async function unstallStep(verify: VerifyService, st: LoopState, runs: RunItem[], cfg: LoopConfig, done: (d: Omit<LoopDecision, 'ts'>) => Promise<void>): Promise<void> {
    if (!st.stalled.length || (!deps.repairs && !st.autoRepair)) return;
    const pending = deps.pendingApprovals ? await deps.pendingApprovals().catch(() => null) : null;
    const runOf = async (id: string) => runs.find((r) => r.id === id) ?? (deps.jobs.get ? await deps.jobs.get(id).catch(() => null) : null);
    for (const s of [...st.stalled]) {
      if (s.reason.startsWith(GRADE_STALL)) continue;
      const { fix } = await readyRepair(st, s, runOf, pending);
      if (!fix) continue;
      useRepair(st, s, fix.id);
      st.stalled = st.stalled.filter((x) => x !== s);
      delete st.failures[s.root];
      await done({ act: 'graded', run: s.run, why: `수리(${fix.id}) 검증 통과 — 같은 실패 멈춤 풀림, 실패 횟수는 처음부터` });
      return;
    }
    for (const s of st.stalled) {
      if (!s.reason.startsWith(GRADE_STALL) || claimed(st, s.root)) continue;
      const target = await runOf(s.run);
      if (!target || !target.hasReport || target.alive || target.working) continue;
      const { fix } = await readyRepair(st, s, runOf, pending);
      if (!fix) continue;
      // the loop's own 자동 수리 passed its own grade: it is the chain's new result (the stalled REPORT is unchanged, a
      // re-grade of it would only repeat the miss), so the stall opens and the chain goes on from the repair
      if (st.autoRepair?.[s.root]?.job === fix.id) {
        useRepair(st, s, fix.id);
        st.stalled = st.stalled.filter((x) => x !== s);
        // a repair that waited on its approval was held back as 'stalled' by the candidates: it may go on now
        if (st.handled[fix.id]?.act === 'stalled') delete st.handled[fix.id];
        await done({ act: 'unstalled', run: s.run, score: st.verified[fix.id]?.score, why: `자동 수리(${fix.id}) 채점 통과 — 검증 미달 멈춤 풀림, 연쇄는 수리 작업에서 이어감` });
        return;
      }
      const v = await regradeOnce(verify, st, target, cfg);
      if (!v) return; // no grader, today's gradings are used up, or the grader gave no answer: a later tick tries again
      useRepair(st, s, fix.id);
      const top = settleRegrade(st, s, v, '수리 뒤');
      await done({ act: 'graded', run: target.id, score: v.score, why: `수리(${fix.id}) 뒤 다시 채점: ${v.grader} ${v.score}점 ${v.pass ? '통과 — 멈춤 풀림' : `미달 — 계속 멈춤${top ? ` · ${top}` : ''}`}` });
      return;
    }
    await extraFixStep(verify, st, runOf, pending, done);
  }

  /**
   * 수리 뒤 다시 채점도 미달인 읽기 전용 연쇄(ai-msg 밖의 운영 작업)에 수정 1회를 더 준다. 멈춤을 풀고 그 실행의 시도 횟수를
   * MAX_FIXES-1 로 돌려, 같은 틱의 돌려보냄 단계(읽기 전용 수정 브리프, 위험·승인 검사 그대로)가 이어받게 한다. 연쇄당 한 번뿐:
   * 그 수정도 미달이면 다시 멈추고 st.extraFix 때문에 더 주지 않는다. 쓰기가 되는 연쇄(ai-msg), 수리가 아직 돌거나
   * 채점 전인 연쇄, 승인 대기·열쇠/트레이딩/push 지시가 있는 연쇄는 건드리지 않는다.
   */
  async function extraFixStep(verify: VerifyService, st: LoopState, runOf: (id: string) => Promise<RunItem | null>, pending: Set<string> | null, done: (d: Omit<LoopDecision, 'ts'>) => Promise<void>): Promise<void> {
    for (const s of st.stalled) {
      if (!s.reason.startsWith(GRADE_STALL) || !s.reason.includes('수리 뒤 다시 채점') || st.extraFix?.[s.root]) continue;
      const target = await runOf(s.run);
      const v = target ? st.verified[target.id] : undefined;
      if (!target || !v || v.pass || !target.hasReport || target.alive || target.working) continue;
      if (isAiMsg(target.root === 'wt' ? target.path : target.cwd)) continue; // a write-capable chain gets no extra try
      const { fix, waiting } = await readyRepair(st, s, runOf, pending);
      if (fix || waiting) continue;
      if (deps.pendingApprovals && !pending) continue; // approvals unreadable: do not give another try
      const trep = deps.report ? await deps.report(target).catch(() => null) : '';
      if (trep === null) continue;
      if (pending) {
        const own = approvalWaitOf(trep);
        if ((own && pending.has(own)) || st.asked.some((a) => a.root === s.root && pending.has(a.id))) continue;
      }
      const full = (await verify.verdicts().catch((): Verdict[] => [])).filter((x) => x.run === target.id).pop();
      if (risksOf((full?.fixes ?? []).join('\n')).some((k) => k === 'key' || k === 'trading' || k === 'push')) continue;
      (st.extraFix ??= {})[s.root] = { at: iso(), run: target.id, pending: true };
      st.stalled = st.stalled.filter((x) => x !== s);
      st.verified[target.id] = { ...v, attempt: MAX_FIXES - 1 };
      delete st.handled[target.id];
      await done({ act: 'graded', run: target.id, score: v.score, why: `수리 뒤에도 ${v.score}점 미달 — 읽기 전용 수정 1회를 더 보냄 (연쇄당 한 번, 쓰기 작업 아님)` });
      return;
    }
  }

  /** The day's numbers from decisions.jsonl, the lessons and the rule files (rsi-log.ts writes them). */
  async function daySummary(day: string): Promise<import('./rsi-log').DaySummary> {
    const txt = await fs.readFile(p.decisions, 'utf8').catch(() => '');
    const ds = txt.split('\n').flatMap((l) => { try { return l.trim() ? [JSON.parse(l) as LoopDecision] : []; } catch { return []; } }).filter((d) => kstDay(Date.parse(d.ts)) === day);
    const graded = ds.filter((d) => d.act === 'graded');
    const lessons = deps.learn ? (await deps.learn.lessons().catch(() => [])).filter((l) => kstDay(Date.parse(l.ts)) === day && l.kind === 'graded').map((l) => l.title) : [];
    const rules: string[] = [];
    for (const f of [path.join(deps.home, '.claude', 'CLAUDE.md'), path.join(deps.home, '.codex', 'AGENTS.md')]) {
      for (const l of (await fs.readFile(f, 'utf8').catch(() => '')).split('\n')) { const m = /<!-- boss:([\w-]+) -->/.exec(l); if (m && l.includes(`${day} 추가`) && !rules.includes(m[1]!)) rules.push(m[1]!); }
    }
    return {
      day, graded: graded.length, passed: graded.filter((d) => (d.score ?? 0) >= 70 && /통과/.test(d.why)).length, sentBack: ds.filter((d) => d.act === 'sent-back').length,
      launched: ds.filter((d) => d.act === 'launched' || d.act === 'sent-back').length, stopped: ds.filter((d) => d.act === 'stalled' || d.act === 'same-task' || d.act === 'chain-cap').length,
      toOwner: ds.filter((d) => d.act === 'to-approval').length, lessons: [...new Set(lessons)], rules,
      started: ds.filter((d) => d.act === 'launched' || d.act === 'sent-back').map((d) => `${d.job ?? ''} (${d.why.slice(0, 80)})`),
    };
  }

  /** 하루 요약: yesterday's once it is over, today's from 23:00 KST (rewritten in place, so once a day in effect). */
  async function summaryStep(st: LoopState): Promise<void> {
    if (!deps.log) return;
    const today = kstDay(now());
    const yesterday = kstDay(now() - 86_400_000);
    const hour = new Date(now() + 9 * 3600_000).getUTCHours();
    for (const day of [yesterday, ...(hour >= 23 ? [today] : [])]) {
      if (st.summarized.includes(day)) continue;
      const s = await daySummary(day);
      if (s.graded + s.launched + s.toOwner + s.stopped === 0 && day !== today) { st.summarized.push(day); continue; }
      await deps.log.summary(s).catch(() => null);
      st.summarized.push(day);
    }
  }

  const tilde = (f: string) => (f.startsWith(deps.home + path.sep) ? `~/${path.relative(deps.home, f)}` : f);
  const sameJob = (r: RunItem, job: string) => r.root === 'jobs' && path.basename(r.path) === path.basename(job);
  /** 운영 고리 자동 할당 on the overview: every handed-over alert with its worker's state; an asked-for one not yet started shows too. */
  const assignViews = (st: LoopState, runs: RunItem[]): NonNullable<LoopStatus['assigns']> => {
    const out: NonNullable<LoopStatus['assigns']> = [];
    for (const [key, a] of Object.entries(st.assigns ?? {})) {
      const run = runs.find((r) => sameJob(r, a.job));
      const view: AssignView = { key, mode: a.mode, owner: a.owner, at: a.at, state: assignState(run ?? null), tries: a.tries, stopped: a.fails >= FAILS_TO_CARD, ...(a.card ? { card: a.card } : {}) };
      out.push({ ...view, line: assignLine(view, now()) });
    }
    for (const [mode, at] of Object.entries(st.assignAsk ?? {})) {
      if (out.some((v) => v.mode === mode && Date.parse(v.at) >= Date.parse(at))) continue;
      const view: AssignView = { key: `ask:${mode}`, mode, owner: ruleFor(mode)?.owner ?? mode, at, state: 'running', tries: 0, stopped: false };
      out.push({ ...view, line: `담당: ${view.owner} · 맡기는 중 (다음 점검에 시작)`, asked: true });
    }
    return out.sort((x, y) => y.at.localeCompare(x.at));
  };
  /** An assignment's job ended BLOCKED/PARTIAL (or died without a report): one failure, counted once. A closed alert clears its record after a day. */
  const settleAssigns = (st: LoopState, runs: RunItem[], openKeys: Set<string> | null, openFamilies: Set<string> | null = null) => {
    // a problem no alert names any more and whose last job is a day old starts from one again next time
    for (const [fk, f] of Object.entries(st.families ?? {})) if (openFamilies && !openFamilies.has(fk) && now() - Date.parse(f.at) > 24 * 3600_000) delete st.families![fk];
    for (const [key, a] of Object.entries(st.assigns ?? {})) {
      const run = runs.find((r) => sameJob(r, a.job));
      if (run && !run.alive && !run.working && !a.counted.includes(a.job)) {
        const dead = run.statusKind === 'none' && run.endedAt !== null && now() - Date.parse(run.endedAt) > 60 * 60_000;
        if (run.statusKind === 'blocked' || run.statusKind === 'partial' || dead) { a.fails += 1; a.counted.push(a.job); } else if (run.statusKind === 'done') a.counted.push(a.job);
      }
      // the alert closed and the fix is a day old: the next time it opens it is a new item
      if (openKeys && !openKeys.has(key) && now() - Date.parse(a.at) > 24 * 3600_000) delete st.assigns![key];
    }
  };

  /** 탭별 목표 for the overview: the goal, its open alerts, and the last 목표 점검 job's 현재/다음 (from its REPORT). */
  async function goalProgress(st: LoopState, runs: RunItem[]): Promise<GoalProgress[]> {
    const gaps = await deps.goals!();
    return Promise.all(gaps.map(async (g): Promise<GoalProgress> => {
      const last = st.goals?.[g.tab];
      const run = last?.job ? runs.find((r) => sameJob(r, last.job)) : undefined;
      // without the run list (the overview's status pass) the REPORT is read from the job folder directly
      const rep = last?.job && deps.report && (run ? run.hasReport : true) ? await deps.report(run ?? ({ path: last.job } as RunItem)).catch(() => null) : null;
      const l = rep ? goalReportLines(rep) : { now: null, next: null };
      const live = !!run && (run.alive || !!run.working);
      return { tab: g.tab, goal: g.goals[0]!, source: g.source, alerts: g.alerts.filter((a) => a.level !== 'info').length, now: l.now, next: l.next ?? (live ? `${last!.title} (진행 중)` : null), job: last?.job || null, at: last?.at ?? null, result: last?.result ?? null };
    }));
  }

  /** Claude has no seat: code → Codex, ops/research → Hermes (one OpenAI quota); null when that is spent too. */
  async function overflow(full: string, cwd: string | null): Promise<{ engine: EngineId | null; why: string }> {
    if (await deps.openAiLimited().catch(() => true)) return { engine: null, why: `${full}, Codex·Hermes 한도 도달` };
    return cwd ? { engine: 'codex', why: `${full} → Codex` } : { engine: 'hermes', why: `${full} → Hermes` };
  }

  /**
   * state.json has two writers in two processes (the timer's tick, the hub's re-grade button). `state.lock` (created
   * exclusively, holder's pid inside) makes them take turns: a tick holds it from its read to its save; a re-grade holds it
   * only to claim and to file. Null = still held after `waitMs`. A dead holder's lock is taken over; a live holder's never is, however long it holds.
   */
  async function lockState(waitMs: number): Promise<(() => Promise<void>) | null> {
    const file = path.join(p.dir, 'state.lock');
    const guard = `${file}.reclaim`;
    await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
    const token = `${process.pid} ${await procStart(process.pid)} ${randomUUID()}`;
    const until = Date.now() + waitMs;
    // a holder is dead when its pid is gone or the pid now belongs to another process (start time differs)
    const dead = async (held: string): Promise<boolean> => {
      const [pidS, start] = held.split(' ');
      const pid = Number(pidS);
      if (!Number.isInteger(pid) || pid <= 0) return false;
      try { process.kill(pid, 0); } catch (e) { return (e as NodeJS.ErrnoException).code !== 'EPERM'; }
      const now0 = await procStart(pid);
      return !!start && start !== '0' && now0 !== '0' && start !== now0;
    };
    for (;;) {
      try {
        const fh = await fs.open(file, 'wx', 0o600);
        try { await fh.writeFile(token); } finally { await fh.close(); }
        return async () => { if ((await fs.readFile(file, 'utf8').catch(() => '')) === token) await fs.rm(file, { force: true }); };
      } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
      const [held, st] = await Promise.all([fs.readFile(file, 'utf8').catch(() => ''), fs.stat(file).catch(() => null)]);
      if (!st) continue; // released between our open and our read
      // Never taken by age alone: only a dead holder's lock (or one whose writer died before writing its token) is cleared,
      // under a short-lived guard so two waiters cannot both clear the same lock and the second delete the first one's new lock.
      const orphan = !held && Date.now() - st.mtimeMs > 10_000;
      if (orphan || (held && (await dead(held)))) {
        let g = false;
        try { const fh = await fs.open(guard, 'wx', 0o600); await fh.close(); g = true; } catch {
          if (Date.now() - ((await fs.stat(guard).catch(() => null))?.mtimeMs ?? Date.now()) > 10_000) await fs.rm(guard, { force: true }); // a crashed reclaimer (the guard is held for microseconds)
        }
        if (g) {
          try { if ((await fs.readFile(file, 'utf8').catch(() => null)) === held) await fs.rm(file, { force: true }); } finally { await fs.rm(guard, { force: true }); }
          continue;
        }
      }
      if (Date.now() >= until) return null;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /**
   * The 'regrade' button on a stall card (cardacts.ts): the chain's stalled run is graded once more with the code running
   * now (fresh: the earlier verdict is not reused), and the stall opens only if that grade passes. Everything about the stall
   * comes from state.json, never from the card: the card names the chain (`stall:<root>`), the stalled run is the one the
   * state says. Refused (the stall stays): no such stall, not a 검증 미달 one, a stale card, the run still going, the repair
   * still running or its merge still in 승인함, KILL, the loop busy. A grading that fails, gets no model answer or has no
   * room today leaves the stall exactly as it was. Phases: claim under state.lock → grade without it (minutes) → file under it.
   */
  async function regrade(card: { key: string; runId?: string | null }): Promise<RegradeResult> {
    const verify = deps.verify;
    if (!verify) throw new JobError(503, '채점기가 연결돼 있지 않아요');
    const root = /^stall:(.{1,200})$/.exec(card.key)?.[1];
    if (!root) throw new JobError(400, '멈춘 연쇄 카드가 아니에요');
    if (await killed()) throw new JobError(409, '루프가 정지돼 있어요 — 정지를 푼 뒤에 눌러 주세요');
    const cfg = await config();
    const busy = new JobError(409, '루프가 지금 일하는 중이에요 — 잠시 뒤에 다시 눌러 주세요');
    const runById = async (id: string) => (deps.jobs.get ? await deps.jobs.get(id).catch(() => null) : (await deps.jobs.list()).find((r) => r.id === id) ?? null);
    // 1) look and claim
    const rel1 = await lockState(deps.lockWaitMs ?? 15_000);
    if (!rel1) throw busy;
    let target: RunItem;
    let stall: LoopStall;
    let before: LoopState;
    let claim = '';
    try {
      before = await readState();
      const s = before.stalled.find((x) => x.root === root);
      if (!s) throw new JobError(404, '이미 풀렸거나 없는 멈춤이에요 — 화면을 새로 고쳐 주세요');
      if (card.runId && card.runId !== s.run) throw new JobError(409, '카드가 오래됐어요 — 화면을 새로 고쳐 주세요');
      if (!s.reason.startsWith(GRADE_STALL)) throw new JobError(409, '채점 때문에 멈춘 게 아니라서 다시 채점으로는 풀리지 않아요');
      if (claimed(before, root)) throw new JobError(409, '이미 다시 채점하는 중이에요');
      const t = await runById(s.run);
      if (!t) throw new JobError(404, '멈춘 작업 기록을 찾지 못했어요');
      if (!t.hasReport) throw new JobError(409, '멈춘 작업에 보고서가 없어서 채점할 수 없어요');
      if (t.alive || t.working) throw new JobError(409, '멈춘 작업이 아직 실행 중이에요');
      // the newest repair: still running, or its merge still waits in 승인함 → the new code is not in yet
      // a repair is recorded but cannot be read → whether its merge waits is unknown: stop (503), do not guess
      const repairs = deps.repairs ? await deps.repairs(root, [s.run]).catch((): null => null) : [];
      if (!repairs) throw new JobError(503, '수리 기록을 읽지 못해서 머지 대기를 확인할 수 없어요');
      let fixRun = repairs.length ? await runById(repairs[repairs.length - 1]!) : null;
      if (repairs.length && !fixRun) throw new JobError(503, '수리 작업 기록을 읽지 못해서 머지 대기를 확인할 수 없어요');
      // the loop's own 자동 수리 is the newest only when it started after the newest other one ('' = its start failed)
      const auto = before.autoRepair?.[root];
      if (auto?.run === s.run && auto.job && !repairs.includes(auto.job)) {
        const a = await runById(auto.job);
        if (!a) throw new JobError(503, '수리 작업 기록을 읽지 못해서 머지 대기를 확인할 수 없어요');
        const startOf = (r: RunItem, fb = '') => Date.parse(r.startedAt ?? fb) || 0;
        if (!fixRun || startOf(a, auto.at) > startOf(fixRun)) fixRun = a;
      }
      if (fixRun && (fixRun.alive || fixRun.working)) throw new JobError(409, '수리 작업이 아직 실행 중이에요 — 끝난 뒤에 눌러 주세요');
      if (fixRun && deps.pendingApprovals) {
        const pending = await deps.pendingApprovals().catch(() => null);
        if (!pending) throw new JobError(503, '승인함을 읽지 못해서 머지 대기를 확인할 수 없어요');
        const rep = deps.report ? await deps.report(fixRun).catch((): null => null) : '';
        if (rep === null) throw new JobError(503, '수리 보고서를 읽지 못해서 머지 대기를 확인할 수 없어요');
        const own = approvalWaitOf(rep);
        if (own && pending.has(own)) throw new JobError(409, `수리의 머지 승인이 아직 대기 중이에요 (${own}) — 합치고 재시작한 뒤에 눌러 주세요`);
      }
      (before.regrading ??= {})[root] = `${iso()} ${randomUUID()}`;
      claim = before.regrading[root]!;
      await save(before);
      target = t; stall = s;
    } finally { await rel1(); }
    // 2) grade (no lock: a model call takes minutes)
    let v: Verdict | null = null;
    let failed = '';
    try { v = await regradeOnce(verify, before, target, cfg); } catch (err) { failed = (err as Error).message.slice(0, 120); }
    // 3) file, or just release the claim
    const rel2 = await lockState(deps.lockWaitMs ?? 120_000);
    if (!rel2) throw new JobError(409, '루프가 오래 일하고 있어서 결과를 저장하지 못했어요 — 멈춤은 그대로예요. 잠시 뒤에 다시 눌러 주세요');
    try {
      const st = await readState();
      // our claim expired and a newer click took the stall over: that grading owns the stall and the claim, ours changes nothing
      if (st.regrading?.[root] !== claim) throw new JobError(409, '그 사이 다른 다시 채점이 시작돼서 이 결과는 버렸어요 — 화면을 새로 고쳐 주세요');
      delete st.regrading[root]; if (!Object.keys(st.regrading).length) delete st.regrading;
      const s = st.stalled.find((x) => x.root === root && x.run === stall.run);
      if (!v) {
        await save(st);
        throw new JobError(502, failed ? `채점이 오류로 끝났어요 (${failed}) — 멈춤은 그대로예요` : '채점 결과를 받지 못했어요(모델 응답 없음 또는 오늘 채점 한도) — 멈춤은 그대로예요');
      }
      if (!s) { await save(st); return { pass: v.pass, score: v.score, grader: v.grader, say: '그 사이 이 멈춤이 이미 바뀌었어요 — 화면을 새로 고쳐 주세요' }; }
      const top = settleRegrade(st, s, v, '새 코드로');
      await record(st, { act: 'graded', run: s.run, score: v.score, why: `오너가 새 코드로 다시 채점: ${v.grader} ${v.score}점 ${v.pass ? '통과 — 멈춤 풀림' : `미달 — 계속 멈춤${top ? ` · ${top}` : ''}`}` });
      await save(st);
      return { pass: v.pass, score: v.score, grader: v.grader, say: v.pass ? `새 코드로 다시 채점: ${v.score}점 통과 — 멈춤을 풀었어요` : `새 코드로 다시 채점해도 ${v.score}점이라 멈춤은 그대로예요${top ? ` (${top.slice(0, 60)})` : ''}` };
    } finally { await rel2(); }
  }

  /**
   * One finished run graded again with the code running now (`msg-loop regrade-run`), not only a stalled one: after a
   * grader fix, a run the old code passed gets its honest score (2026-11-20: a video run passed with four red checks the
   * old 10-by-name cut hid). The verdict replaces the run's grade; a miss drops the goal card's 결과 from that run and
   * unticks the run's goal item (the chain's launch record, or `item` = the goal file and line for a run from before it).
   * Nothing is sent back or launched here: the loop's next tick sees the new grade.
   */
  async function regradeRun(runId: string, item?: { file: string; text: string } | null): Promise<RegradeResult & { before: LoopVerdict | null; item: { ticked: string[]; unticked: string[] } | null }> {
    const verify = deps.verify;
    if (!verify) throw new JobError(503, '채점기가 연결돼 있지 않아요');
    const t = deps.jobs.get ? await deps.jobs.get(runId).catch(() => null) : (await deps.jobs.list()).find((r) => r.id === runId) ?? null;
    if (!t) throw new JobError(404, '작업 기록을 찾지 못했어요');
    if (!t.hasReport) throw new JobError(409, '보고서가 없어서 채점할 수 없어요');
    if (t.alive || t.working) throw new JobError(409, '아직 실행 중이에요');
    if (item && !itemTexts(await fs.readFile(item.file, 'utf8').catch(() => '')).includes(item.text.slice(0, 160))) throw new JobError(400, `${item.file} 에 그 항목이 없어요`);
    const cfg = await config();
    const v = await regradeOnce(verify, await readState(), t, cfg);
    if (!v) throw new JobError(502, '채점 결과를 받지 못했어요(모델 응답 없음 또는 오늘 채점 한도)');
    const rel = await lockState(deps.lockWaitMs ?? 120_000);
    if (!rel) throw new JobError(409, '루프가 일하는 중이라 저장하지 못했어요 — 잠시 뒤에 다시');
    try {
      const st = await readState();
      const before = st.verified[t.id] ?? null;
      st.verified[t.id] = { at: v.ts, score: v.score, pass: v.pass, attempt: v.attempt, grader: v.grader, next: v.next };
      const tab = t.loop?.root.startsWith('goal:') ? t.loop.root.split(':')[1] : undefined;
      const g = tab ? st.goals?.[tab] : undefined;
      if (!v.pass && g?.result?.job === t.path) delete g.result;
      const rec = (t.loop ? st.goalPicks?.[t.loop.root] : undefined) ?? (item ? { files: [item.file], text: item.text, before: {}, at: iso() } : undefined);
      const rep = deps.report ? (await deps.report(t).catch(() => null)) ?? '' : '';
      const set = rec ? await settleGoalItem(rec, v.pass, outputsCited(rep)[0] ?? `${t.path}/out`).catch(() => null) : null;
      const mark = set?.ticked.length ? ` · 항목 [x]: ${set.ticked.join(', ')}` : set?.unticked.length ? ` · 작업이 찍은 [x] 되돌림: ${set.unticked.join(', ')}` : '';
      const top = v.issues[0]?.replace(/\s+/g, ' ').slice(0, 140);
      await record(st, { act: 'graded', run: t.id, score: v.score, ...(tab ? { goal: tab } : {}), why: `새 코드로 다시 채점: ${before ? `${before.grader} ${before.score}점 ${before.pass ? '통과' : '미달'} → ` : ''}${v.grader} ${v.score}점 ${v.pass ? '통과' : '미달'}${top ? ` — ${top}` : ''}${mark}` });
      await save(st);
      return { pass: v.pass, score: v.score, grader: v.grader, say: `${before?.score ?? '?'}점 → ${v.score}점 ${v.pass ? '통과' : '미달'}`, before, item: set };
    } finally { await rel(); }
  }

  const service = {
    paths: p,
    config,
    daySummary,
    regrade,
    regradeRun,
    /** Writes the day's 하루 요약 now (the CLI's `summary`). */
    async writeSummary(day = kstDay(now())): Promise<string | null> { return deps.log ? deps.log.summary(await daySummary(day)) : null; },
    async status(runs?: RunItem[]): Promise<LoopStatus> {
      const [cfg, st, k] = await Promise.all([config(), readState(), killed()]);
      const last = st.lastTickAt ? Date.parse(st.lastTickAt) : null;
      const every = cfg.everyMin * 60_000;
      const quiet = cfg.enabled && !k && (last === null ? !!cfg.enabledAt && now() - Date.parse(cfg.enabledAt) > 3 * every : now() - last > 3 * every);
      const running = runs?.find((r) => r.loop && (r.alive || r.working))?.id ?? null;
      const learn = deps.learn ? await learnStatus(deps.learn, st, now()).catch(() => undefined) : undefined;
      const verify = deps.verify ? await deps.verify.today().then((t) => ({ ...t, cap: cfg.gradeDailyCap })).catch(() => undefined) : undefined;
      const goals = deps.goals ? await goalProgress(st, runs ?? []).catch(() => undefined) : undefined;
      const assigns = deps.assignSource ? assignViews(st, runs ?? []) : undefined;
      return {
        enabled: cfg.enabled, killed: k, dailyCap: capOf(st, cfg), chainCap: cfg.chainCap, today: todayCount(st),
        readOnly: { today: readOnlyCount(st), cap: READ_ONLY_CAP },
        lastTickAt: st.lastTickAt,
        nextAt: cfg.enabled && !k && last !== null && !quiet ? new Date(Math.max(now(), last + every)).toISOString() : null,
        // every kept stall (state keeps 20): the 개요 groups them by reason, so its count must be the whole list
        timerQuiet: quiet, last: st.last, stalled: st.stalled.slice().reverse(), running,
        ...(learn ? { learn } : {}),
        ...(verify ? { verify } : {}),
        ...(goals ? { goals } : {}),
        ...(assigns ? { assigns } : {}),
      };
    },
    /**
     * 담당에게 맡기기 (the overview's button): note that the owner wants this field's open alert handed to its worker. The next
     * tick (≤ everyMin) starts it ahead of other work; the same limits apply (2 a day per item, 3 at once, owner-only acts stay cards).
     */
    async askAssign(mode: string): Promise<{ say: string }> {
      const rule = ruleFor(mode);
      if (!rule) throw new JobError(400, '이 현장은 담당에게 맡기는 길이 아직 없어요');
      if (!deps.assignSource) throw new JobError(503, '자동 할당은 이 서버에서 쓸 수 없어요');
      const src = await deps.assignSource();
      if (!src.items.some((i) => i.mode === mode)) throw new JobError(409, '지금 열린 알림이 없어요');
      const rel = await lockState(deps.lockWaitMs ?? 15_000);
      if (!rel) throw new JobError(409, '루프가 지금 일하는 중이라 잠시 뒤에 다시 눌러 주세요');
      try {
        const st = await readState();
        (st.assignAsk ??= {})[mode] = iso();
        await save(st);
      } finally { await rel(); }
      return { say: `${rule.owner}에게 맡겼어요. 다음 점검(최대 ${Math.round((await config()).everyMin)}분 안)에 시작해요` };
    },
    /** The 켜기/끄기 switch. Turning it on starts the clock: only jobs that end from now on are continued. */
    async setEnabled(on: boolean): Promise<LoopConfig> {
      // state.json is read-modified-saved under state.lock like the tick's and the re-grade's; no lock → nothing changed (not even config)
      const rel = await lockState(deps.lockWaitMs ?? 15_000);
      if (!rel) throw new JobError(409, '루프가 지금 일하는 중이라 스위치를 바꾸지 못했어요 — 잠시 뒤에 다시 눌러 주세요');
      try {
        const cfg = await config();
        const next: LoopConfig = { ...cfg, enabled: on, enabledAt: on ? (cfg.enabled ? cfg.enabledAt : iso()) : cfg.enabledAt };
        await writeJson(p.config, next);
        const st = await readState();
        await record(st, { act: on ? 'idle' : 'off', why: on ? '루프 켬 (오너)' : '루프 끔 (오너)' });
        await save(st);
        return next;
      } finally { await rel(); }
    },
    /** 즉시 정지: writes KILL (the hub never removes it) and SIGTERMs the running loop jobs. The stop is immediate; only the log line waits for state.lock. */
    async kill(runs: RunItem[]): Promise<{ stopped: string[] }> {
      await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(p.kill, `${iso()} owner(hub)\n`, { mode: 0o600 });
      const stopped = await stopAll(runs);
      // the stop has happened either way; a lock that stays held only costs the state line (KILL itself is what every tick checks)
      const rel = await lockState(deps.lockWaitMs ?? 15_000);
      if (rel) {
        try {
          const st = await readState();
          await record(st, { act: 'killed', why: `KILL 파일 생성 · 멈춘 PID ${stopped.length}개` });
          await save(st);
        } finally { await rel(); }
      }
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
      /** One launch (a next run or a fix run): the seat check, then the router's engine and model. Ends the tick. */
      // set once the tick knows them: the caps gate a launch, not the bookkeeping (a chain still stops, waits or asks)
      let capped: string | null = null;
      let roCapped: string | null = null;
      let picked: Pick | undefined;
      let seatFull: string | null = null;
      let goalTurn = async (): Promise<boolean> => false;
      const launchStep = async (o: { r: { id: string; statusKind: RunItem['statusKind'] }; title: string; brief: string; cwd: string | null; loop: RunLoop; route?: RouteVerdict | null; act: 'launched' | 'sent-back'; note: string; goal?: string; ro?: boolean; assign?: AssignItem; goalItem?: { item: string | null; same: number; rec?: GoalPickRec }; prepare?: () => Promise<string | null>; onLaunched?: (job: string) => void }): Promise<LoopDecision[]> => {
        // at the cap a chain cannot start; a 목표 점검 and a 담당 점검 (outside the cap) take the tick instead. A read-only run has its own cap.
        const cap = o.goal || o.assign ? null : o.ro ? roCapped : capped;
        if (cap) { if (!(await goalTurn())) await done({ act: 'daily-cap', why: cap }); return out; }
        // a 담당 점검 is Sonnet on a free Claude seat (claude-pick) or it waits: never Codex, never the router's bigger model
        if (o.assign && seatFull) { await done({ act: 'busy', run: o.r.id, why: seatFull }); return out; }
        const eng = seatFull ? await overflow(seatFull, o.cwd) : await chooseEngine(cfg, picked);
        if (o.assign && eng.engine && eng.engine !== 'claude') { await done({ act: 'busy', run: o.r.id, why: `Claude 자리가 없어 기다림 (${eng.why})` }); return out; }
        if (!eng.engine) { await done({ act: seatFull ? 'busy' : 'no-engine', run: o.r.id, why: eng.why }); return out; }
        // the seat check wins (a full Claude week → Codex); otherwise the router's engine: Codex, or Claude with its model.
        // Sonnet by default, a run with no folder (ops, research, 목표 점검) too; Fable only when the brief says `-m fable` (jobs.launch).
        let engine: EngineId = eng.engine;
        let model: 'sonnet' | 'opus' | 'fable' | undefined = engine === 'claude' ? explicitModel(o.brief) ?? DEFAULT_HUB_MODEL : undefined;
        let why = eng.why;
        // a 목표 실행 is an output job of its own: never the router's read-only research verdict (2026-11-20: goal:video went 리서치)
        const route = o.assign || o.goal ? null : o.route ?? (deps.router ? await deps.router.route({ title: o.title, text: o.brief.slice(0, 2000), cwd: o.cwd, statusKind: o.r.statusKind }, { ref: o.r.id }).catch(() => null) : null);
        if (route && eng.engine === 'claude') {
          const l = launchFor(route.engine);
          if (l.engine === 'codex' && !(await deps.openAiLimited().catch(() => true))) engine = 'codex';
          model = engine === 'claude' ? l.model : undefined;
          why = `${eng.why} · 라우터 ${ENGINE_LABEL[route.engine]}${engine === 'claude' && route.engine === 'codex' ? '(Codex 한도 → Claude)' : ''}`;
        }
        // F3: the new worktree is made only now, after the cap, seat and engine checks (a launch that cannot start leaves no folder)
        let cwd = o.cwd;
        if (o.prepare) { cwd = await o.prepare(); if (!cwd) return out; }
        try {
          // 작업 전 검사: the brief's before-checks are run and saved by jobs.create after the folder exists and before the worker starts
          const pre: { r: Awaited<ReturnType<PrecheckService['capture']>> } = { r: null };
          const beforeStart: BeforeStart | undefined = deps.precheck ? async (jobDir) => { pre.r = await deps.precheck!.capture({ brief: o.brief, cwd, jobDir, fix: !!o.loop.fix }); } : undefined;
          const res = await deps.jobs.create({ mode: cwd ? 'msg' : 'ops', engine, ...(model ? { model } : {}), brief: o.brief, title: o.title, ...(cwd ? { cwd } : {}), ...(o.goal || o.assign ? {} : { nextOf: o.r.id }), loop: o.loop, ...(beforeStart ? { beforeStart } : {}) });
          if (o.loop.fix && st.extraFix?.[o.loop.root]?.run === o.r.id) delete st.extraFix[o.loop.root]!.pending;
          o.onLaunched?.(res.run.id);
          const fams = warnedFamilies(o.brief);
          if (fams.length) (st.warned ??= {})[res.run.id] = { at: iso(), fams };
          st.launches.push({ at: iso(), run: o.r.id, job: res.jobDir, engine, depth: o.loop.depth, title: o.title, ...(o.goal ? { goal: o.goal } : o.assign ? { goal: `assign:${o.assign.mode}` } : {}), ...(o.ro ? { ro: true } : {}) });
          if (o.goal) st.goals[o.goal] = { day: kstDay(now()), job: res.jobDir, title: o.title, at: iso(), ...(st.goals[o.goal]?.result ? { result: st.goals[o.goal]!.result } : {}), ...(o.goalItem?.item ? { item: o.goalItem.item, same: o.goalItem.same } : {}) };
          if (o.goalItem?.rec) {
            st.goalPicks = Object.fromEntries(Object.entries(st.goalPicks ?? {}).filter(([, x]) => now() - Date.parse(x.at) < 7 * 86400_000));
            st.goalPicks[o.loop.root] = o.goalItem.rec;
          }
          if (o.assign) noteAssign(st, o.assign, res.jobDir);
          await done({ act: o.act, run: o.r.id, job: res.jobDir, engine, ...(model ? { model } : {}), depth: o.loop.depth, why: `${o.note ? `${o.note} · ` : ''}${why}${pre.r ? ` · ${pre.r.note}` : ''}`.replace(/^ · /, ''), ...(route ? { route: routeLine(route) } : {}), ...(o.goal ? { goal: o.goal } : {}) });
        } catch (err) {
          await done({ act: 'failed', run: o.r.id, why: `시작 실패: ${(err as Error).message.slice(0, 160)}` });
        }
        return out; // at most one launch per tick
      };
      try {
        if (k) {
          // KILL stops the running loop jobs too; msg-autopilot's stop file only pauses (nothing new starts or is graded)
          if (!(await exists(p.kill))) { await done({ act: 'killed', why: `정지 파일 있음 (${(deps.stopFiles ?? []).map((f) => path.basename(f)).join(', ')}) — 새로 시작하지 않음` }); return out; }
          const stopped = await stopAll(await deps.jobs.list());
          await done({ act: 'killed', why: stopped.length ? `KILL 파일 · 멈춤 ${stopped.join(', ')}` : 'KILL 파일 있음' });
          return out;
        }
        const all = await deps.jobs.list();
        // a worktree whose REPORT.md is main's copy has not reported anything: not graded, not continued
        const inherited = new Set<string>();
        if (deps.ownReport) for (const r of all) if (r.root === 'wt' && r.hasReport && !(await deps.ownReport(r).catch(() => true))) inherited.add(r.id);
        const runs = all.filter((r) => !inherited.has(r.id));
        const extraIds = new Set<string>();
        const hooks = deps.learn ? await learnStep(deps.learn, st, runs) : null;
        const since = cfg.enabledAt ? Date.parse(cfg.enabledAt) : now();
        // 검증: grade what ended (another seat, verify.ts) before anything is continued or sent back
        if (deps.verify) await verifyStep(deps.verify, st, runs, cfg, since, done);
        // a stalled chain the owner had repaired is graded again; a pass opens it
        if (deps.verify) await unstallStep(deps.verify, st, runs, cfg, done);
        // a stall whose run waited on an approval that is no longer pending has nothing left to wait on
        await settleStep(st, runs, done);
        const src = deps.assignSource ? await deps.assignSource().catch(() => null) : null;
        settleAssigns(st, runs, src ? new Set(src.items.map((i) => i.key)) : null, src ? new Set(src.items.map(familyOf)) : null);
        // the extra read-only fix owed to a run outside the listed runs (or ended before the loop was turned on) stays owed
        // until it really starts: seat / cap waits carry it to the next tick
        for (const e of Object.values(st.extraFix ?? {})) {
          if (!e.pending) continue;
          extraIds.add(e.run);
          if (runs.some((r) => r.id === e.run)) continue;
          const t = deps.jobs.get ? await deps.jobs.get(e.run).catch(() => null) : null;
          if (t) runs.push(t); else extraIds.delete(e.run);
        }
        st.goals ??= {};
        // the cap follows the accounts' room (claude-pick, once a tick; the same pick chooses the engine below)
        picked = await deps.pick().catch((): Pick => ({ account: null, weeklyPct: null, ok: false }));
        const capN = execCap(picked, cfg.dailyCap, cfg.dailyCapMax);
        st.cap = { day: kstDay(now()), n: capN };
        capped = todayCount(st) >= capN ? `오늘 ${todayCount(st)}/${capN}회` : null;
        roCapped = readOnlyCount(st) >= READ_ONLY_CAP ? `읽기 전용 오늘 ${readOnlyCount(st)}/${READ_ONLY_CAP}회` : null;
        // the cap counts workers really on it (a PID whose log still moves); a PID left behind for days does not hold a seat.
        // Better-class work waiting for a seat (장애·출하·수리, seats.ts) goes first: the loop's new work overflows instead.
        const claudeAlive = runs.filter((r) => r.engine === 'claude' && (r.live !== undefined ? r.live || !!r.working : r.alive || !!r.working)).length;
        const ahead = deps.seatsAhead ? await deps.seatsAhead().catch(() => []) : [];
        seatFull = claudeAlive >= cfg.maxClaude ? `Claude 작업 ${claudeAlive}/${cfg.maxClaude}개 실행 중` : ahead.length ? `먼저 기다리는 일 ${ahead.length}건 (${ahead[0]!.title.slice(0, 40)})` : null;
        const pending = deps.pendingApprovals ? await deps.pendingApprovals().catch(() => null) : null;
        const waits: string[] = [];
        /** A draft or fix the owner must decide: the day's one card when batching is on, else a card of its own. */
        const ask = async (req: { title: string; detail: string; route?: RouteVerdict }, root: string, run: string): Promise<{ id: string; batched: boolean }> => {
          const b = hooks?.batchApproval.enabled !== false && deps.stage2?.batch ? await deps.stage2.batch({ title: req.title, detail: req.detail, root, run }).catch(() => null) : null;
          return { id: b ?? (await deps.approvals.request({ ...req, from: 'msg-loop', mode: 'msg' })), batched: !!b };
        };
        /** 입력 지문 게이트 (token-gate.ts): one line a day per key when a worker is skipped, never one a tick. */
        const noteSkip = async (key: string, fp: string, why: string, goal?: string): Promise<void> => {
          const mark = `${kstDay(now())}:${fp}`;
          st.gateNoted ??= {};
          if (st.gateNoted[key] === mark) return;
          st.gateNoted[key] = mark;
          await done({ act: 'skipped-unchanged', why, ...(goal ? { goal } : {}) });
        };
        const hashOf = async (file: string | null | undefined): Promise<string | null> => (file ? fingerprint([await fs.readFile(file, 'utf8').catch((): null => null)]) : null);
        const gateState = (key: string, runsOf: RunItem[]) => ({
          prev: st.gateFp?.[key] ?? null,
          prevEnded: runsOf.length > 0 && !runsOf.some((r) => r.alive || r.working),
          prevStatus: (runsOf.some((r) => r.statusKind === 'done') ? 'done' : runsOf.some((r) => r.statusKind === 'blocked') ? 'blocked' : 'none') as 'done' | 'blocked' | 'none',
        });
        /**
         * 목표 실행 (never idle): an output job for one tab — its next open item (the goal file's `## 루프가 할 일`, then its
         * launch checklist; owner and trading items skipped), or with none the next step closest to revenue, which the job
         * writes into the goal file and does. Tabs rotate (fewest today, then GOAL_PRIORITY, then the longest waiting), at most
         * GOAL_PER_TAB_DAY a tab and GOAL_DAILY_CAP a day, GOAL_ALIVE at once; a tab whose last job is still running or not
         * graded yet waits. True when it decided something (ends the tick).
         */
        const goalStep = async (): Promise<boolean> => {
          if (!deps.goals) return false;
          const day = kstDay(now());
          const goalRuns = (job: string) => runs.filter((r) => sameJob(r, job));
          const todayGoal = st.launches.filter((l) => l.goal && !l.goal.startsWith('assign:') && kstDay(Date.parse(l.at)) === day);
          if (todayGoal.length >= cfg.goalDailyCap) return false;
          const aliveGoal = runs.filter((r) => r.loop?.root.startsWith('goal:') && (r.alive || r.working)).length;
          if (aliveGoal >= GOAL_ALIVE) return false;
          const busyItems = new Set(Object.values(st.goals).filter((x) => x.job && goalRuns(x.job).some((r) => r.alive || r.working)).map((x) => x.item).filter((x): x is string => !!x));
          const gaps = (await deps.goals().catch((): GoalGap[] => [])).filter((g) => !LOOP_SKIP_TABS.has(g.tab));
          const nToday = (tab: string) => todayGoal.filter((l) => l.goal === tab).length;
          goalOrder(gaps, nToday, (t) => st.goals[t]?.at ?? '');
          for (const g of gaps) {
            const last = st.goals[g.tab];
            const n = nToday(g.tab);
            if (n >= cfg.goalPerTabDay) continue;
            if (last?.job) {
              const rs = goalRuns(last.job);
              if (rs.some((r) => r.alive || r.working)) continue;
              // its grade lands first (the next item may be the same one, done or not) — for at most GOAL_GRADE_WAIT_MS
              if (deps.verify && rs.some((r) => r.hasReport && !st.verified[r.id] && r.endedAt && now() - Date.parse(r.endedAt) < GOAL_GRADE_WAIT_MS)) continue;
            }
            const root = `goal:${g.tab}:${day}:${n + 1}`;
            // a start that failed is tried twice, not every tick (2026-11-11: goal:nexus failed 7 times in a row on the
            // go-live guard and, ending each tick, kept the other tabs from starting)
            const h = st.handled[root];
            if (h?.act === 'failed' && ((h.tries ?? 1) >= 2 || now() - Date.parse(h.at) < RETRY_FAILED_MS)) continue;
            // trading control, keys, payments and public launches are the owner's: such an item is never picked
            const unsafe = (t: string) => forbiddenAsk(t) ?? (ownerRisks(risksOf(t), false).length ? 'owner' : null);
            // the same item picked GOAL_SAME_MAX times today without being checked off is left for the next one (a failing item
            // would otherwise burn the tab's whole day)
            const stuck = (key: string) => busyItems.has(key) || (last?.item === key && last.day === day && (last.same ?? 1) >= GOAL_SAME_MAX);
            const pick = await pickGoalItem(g, unsafe, stuck).catch(() => null);
            const item = pick ? pickKey(pick) : null;
            const same = item && last?.item === item && last.day === day ? (last.same ?? 1) + 1 : 1;
            const prevRep = last?.job ? await fs.readFile(await reportPathOf(last.job.startsWith('~/') ? path.join(deps.home, last.job.slice(2)) : last.job), 'utf8').catch(() => null) : null;
            // 입력 지문 게이트: the goal file, its checklist, the picked item and the open alerts are what the worker reads; the
            // same fingerprint after a run that changed nothing and found nothing means another worker only re-reads them
            const gateKey = `goal:${g.tab}`;
            const fp = fingerprint([g.tab, item, await hashOf(g.file), await hashOf(g.launch?.file), ...g.alerts.map((a) => `${a.level}:${a.text}`)]);
            const gr = gateUnchanged({ enabled: cfg.skipUnchanged, fp, ...gateState(gateKey, last?.job ? goalRuns(last.job) : []), prevReport: prevRep, anomaly: g.alerts.some((a) => a.level !== 'info'), nowMs: now(), ttlH: cfg.skipUnchangedTtlH });
            if (gr.skip) { await noteSkip(gateKey, fp, `목표 실행 ${g.tab}: ${gr.why}`, g.tab); continue; }
            const recentNext = prevRep ? [goalReportLines(prevRep).next].filter((x): x is string => !!x) : [];
            // the lessons that apply to this item: its repeated mistakes as 금지 (lesson-pick.ts); none without a learner
            const lessons = deps.learn ? await deps.learn.lessonBrief({ title: pick?.item.text ?? `목표 실행: ${g.tab}`, text: [...g.goals, pick?.item.note ?? '', g.tab].join('\n'), cwd: null }).catch(() => '') : '';
            const { title, brief, actions } = goalWorkBrief(g, pick, tilde, { recentNext, lessons });
            const risks = ownerRisks(risksOf(actions), false);
            if (risks.length || forbiddenAsk(actions)) {
              const words = risks.length ? risks.map((k) => RISK_LABEL[k]).join('·') : '트레이딩 제어';
              const a = await ask({ title: `${title} (${words})`, detail: `탭 목표에서 만든 작업에 ${words} 가 들어 있어 실행하지 않았습니다.\n\n${brief}` }, root, root);
              st.asked.push({ id: a.id, root, run: root });
              st.goals[g.tab] = { day, job: '', title, at: iso(), ...(last?.result ? { result: last.result } : {}), ...(item ? { item, same } : {}) };
              st.launches.push({ at: iso(), run: root, job: '', engine: 'claude', depth: 0, title, goal: g.tab });
              await done({ act: 'to-approval', run: root, approval: a.id, goal: g.tab, why: `목표 실행 ${g.tab}: ${words} → 정하실 일${a.batched ? ' (묶음)' : ''}` });
              return true;
            }
            const alerts = g.alerts.filter((a) => a.level !== 'info').length;
            const what = pick ? `${pick.item.text.slice(0, 50)}${pick.skipped ? ` (오너 항목 ${pick.skipped}개 건너뜀)` : ''}` : '다음 한 걸음 만들기';
            const rec = await goalPickRec([pick ? pick.file : g.file], pick?.item.text ?? null, iso());
            await launchStep({ r: { id: root, statusKind: 'none' }, title, brief, cwd: null, loop: { root, depth: 0, from: root }, act: 'launched', note: `목표 실행 ${g.tab} ${n + 1}/${cfg.goalPerTabDay} · ${what}${same > 1 ? ` · 같은 항목 ${same}회째` : ''}${alerts ? ` · 열린 알림 ${alerts}건` : ''}`, goal: g.tab, goalItem: { item, same, rec } });
            if (out.some((d) => d.act === 'failed')) st.handled[root] = { at: iso(), act: 'failed', tries: (h?.tries ?? 0) + 1 };
            else if (out.some((d) => d.act === 'launched')) (st.gateFp ??= {})[gateKey] = { fp, at: iso() };
            return true;
          }
          return false;
        };
        goalTurn = goalStep;
        /**
         * 자동 수리 (P1-6, 2026-11-23: 11-20 이후 수리 0건 — 사슬은 오너가 '고쳐서 다시' 를 눌러야만 돌았다): a 검증 미달 stall
         * nobody repaired gets one repair job from the loop itself, in the stalled run's folder, with the grader's issues and
         * this work's lessons. Only a 완료 run (a 일부/막힘 one is msg-autopilot's 자동 수리, which repairs() already counts),
         * a stall between AUTO_REPAIR_AFTER_MS (the owner's press goes first) and AUTO_REPAIR_MAX_MS old, no re-grade claim, no repair of any kind yet, no 승인 대기 and no key ·
         * trading · push in the fixes. One per chain ever; a start that fails is not retried. True when it decided.
         */
        const autoRepairStep = async (): Promise<boolean> => {
          if (!deps.verify) return false;
          if (deps.pendingApprovals && !pending) return false; // approvals unreadable: do not start work that may wait on one
          for (const s of st.stalled) {
            if (!s.reason.startsWith(GRADE_STALL) || st.autoRepair?.[s.root] || claimed(st, s.root)) continue;
            const age = now() - Date.parse(s.at);
            if (!(age >= AUTO_REPAIR_AFTER_MS && age <= AUTO_REPAIR_MAX_MS)) continue;
            if (s.regraded?.length || st.repaired?.[s.root]?.length) continue;
            if (pending && st.asked.some((a) => a.root === s.root && pending.has(a.id))) continue;
            const t = runs.find((r) => r.id === s.run) ?? (deps.jobs.get ? await deps.jobs.get(s.run).catch(() => null) : null);
            if (!t || t.statusKind !== 'done' || !t.hasReport || t.alive || t.working || t.locked) continue;
            if (runs.some((r) => r.loop?.root === s.root && (r.alive || r.working))) continue;
            // a repair of any kind already (the owner's card, msg-autopilot's): that one is what the stall waits for
            const known = deps.repairs ? await deps.repairs(s.root, [s.run]).catch((): null => null) : [];
            if (known === null || known.length) continue;
            const rep = deps.report ? await deps.report(t).catch(() => null) : '';
            if (rep === null) continue;
            const own = pending ? approvalWaitOf(rep) : null;
            if (own && pending!.has(own)) continue;
            const full = (await deps.verify.verdicts().catch((): Verdict[] => [])).filter((x) => x.run === t.id).pop() ?? null;
            if (risksOf((full?.fixes ?? []).join('\n')).some((k) => k === 'key' || k === 'trading' || k === 'push')) continue;
            const original = deps.jobs.brief ? await deps.jobs.brief(t.id).catch(() => null) : null;
            const plain = t.title.replace(/^(?:\s*(?:자동 수리 —|수정 \d\/\d —|다음 작업 —)\s*)+/, '').trim() || t.title;
            const where = t.root === 'wt' ? t.path : t.cwd;
            let cwd = where ?? null;
            const abs = cwd ? (cwd.startsWith('~/') ? path.join(deps.home, cwd.slice(2)) : cwd) : null;
            if (abs && (forbiddenDir(deps.home, abs) || !(await isLinkedWorktree(abs)))) cwd = null;
            const readOnly = !isAiMsg(where) && !s.root.startsWith('goal:') && (full?.facts.commits ?? 0) === 0;
            const lessons = deps.learn ? await deps.learn.lessonBrief({ title: plain, text: [...(full?.issues ?? []), ...(full?.fixes ?? []), original ?? ''].join('\n'), cwd: where, runs: [t.id] }).catch(() => '') : '';
            const body = repairBrief({ title: plain, original: stripLessons(original ?? `# ${t.title}`), verdict: full, reason: s.reason, reportPath: t.path, readOnly });
            const title = `자동 수리 — ${plain}`.slice(0, 110);
            const root = s.root;
            const launched = await launchStep({
              r: t, title, brief: lessons ? `${body}\n\n${lessons}` : body, cwd, loop: { root, depth: (t.loop?.depth ?? 0) + 1, from: t.id }, act: 'launched',
              note: `멈춘 연쇄 자동 수리 (${s.reason.replace(/\s+/g, ' ').slice(0, 60)})${readOnly ? ' (읽기 전용)' : ''}`, ro: readOnly,
              onLaunched: (job) => { (st.autoRepair ??= {})[root] = { run: t.id, at: iso(), job }; },
            });
            // a start that failed is the one try (the next tick would only fail the same way)
            if (!st.autoRepair?.[root] && launched.some((d) => d.act === 'failed' && d.run === t.id)) (st.autoRepair ??= {})[root] = { run: t.id, at: iso(), job: '' };
            return true;
          }
          return false;
        };
        /**
         * 운영 고리 자동 할당 (assign.ts): the worst open alert nobody holds goes to its field's worker. `asked` = only fields the
         * owner pressed 담당에게 맡기기 on (any time); else every field (when idle). One launch or one card a tick; True when it decided.
         */
        /** The earlier job's 원인·고친 것·남은 일 lines (its REPORT), for the next job of the same problem to continue from. */
        const previousResult = async (job: string): Promise<AssignPrev | null> => {
          const dir = job.startsWith('~/') ? path.join(deps.home, job.slice(2)) : job;
          const t = await fs.readFile(path.join(dir, 'REPORT.md'), 'utf8').catch(() => null);
          if (t === null) return { job, lines: [] };
          const lines = t.split('\n').map((l) => l.trim().replace(/^[-*>\s]+/, '')).filter((l) => /^(?:원인|고친 것|남은 일|정하실 일)\s*[:：]/.test(l)).map((l) => l.slice(0, 240)).slice(0, 6);
          return { job, lines };
        };
        const assignStep = async (asked: boolean): Promise<boolean> => {
          if (!src) return false;
          st.assigns ??= {};
          const day = kstDay(now());
          const running = new Set(Object.values(st.assigns).filter((a) => runs.some((r) => sameJob(r, a.job) && (r.alive || r.working))).map((a) => a.job));
          const o = { day, paused: new Set(src.paused), waits: new Set(src.waits), hidden: new Set(src.hidden), running };
          for (const it of src.items) {
            if (asked && !st.assignAsk?.[it.mode]) continue;
            const rule = ruleFor(it.mode);
            if (!rule) continue;
            const rec = st.assigns[it.key];
            const fk = familyOf(it);
            const fam = st.families?.[fk];
            const skip = assignSkip(it, rec, o, fam);
            if (skip === 'family-stopped' && fam && !fam.card) {
              // the root-cause repair did not hold either: one 정하실 일 card for the whole family
              const a = await ask({ title: `같은 문제가 원인 수리 뒤에도 되풀이됨: ${rule.owner} — ${it.text.slice(0, 60)}`, detail: `${rule.owner}에게 '${fk.split('|')[1]}' 문제를 ${fam.launches}번 맡겼지만(원인 수리 포함) 계속 다시 생겨 더 보내지 않습니다.\n마지막 작업: ${fam.job}\n오너가 원인(또는 그대로 두기)을 정하면 그대로 이어서 맡깁니다.` }, `assign:${fk}`, fam.job);
              fam.card = a.id;
              st.asked.push({ id: a.id, root: `assign:${fk}`, run: fam.job });
              await done({ act: 'to-approval', approval: a.id, why: `담당 점검 ${it.mode}: 같은 문제 ${fam.launches}번째 → 정하실 일${a.batched ? ' (묶음)' : ''}` });
              return true;
            }
            if (skip === 'stopped' && rec && !rec.card) {
              // two failed jobs on one item: stop and ask the owner once, in the day's one combined card
              const a = await ask({ title: `담당 점검이 두 번 막힘: ${rule.owner} — ${it.text.slice(0, 60)}`, detail: `${rule.owner}에게 맡긴 '${it.text}' 점검이 두 번 막혀 더 보내지 않습니다.\n마지막 작업: ${rec.job}\n오너가 원인을 정하면 그대로 이어서 맡깁니다.` }, `assign:${it.key}`, rec.job);
              rec.card = a.id;
              st.asked.push({ id: a.id, root: `assign:${it.key}`, run: rec.job });
              await done({ act: 'to-approval', approval: a.id, why: `담당 점검 ${it.mode}: 두 번 막힘 → 정하실 일${a.batched ? ' (묶음)' : ''}` });
              return true;
            }
            if (skip) continue;
            if (running.size >= MAX_ALIVE) { await done({ act: 'busy', why: `담당 점검 ${running.size}/${MAX_ALIVE}개 실행 중` }); return true; }
            // a start that failed is retried after RETRY_FAILED_MS, twice at most (not every tick)
            const root = `assign:${it.key}:${day}:${(rec?.day === day ? rec.tries : 0) + 1}`;
            const h = st.handled[root];
            if (h?.act === 'failed' && ((h.tries ?? 1) >= 2 || now() - Date.parse(h.at) < RETRY_FAILED_MS)) continue;
            // 입력 지문 게이트: an open `down` alert always goes; a warn/info one whose text is unchanged since a worker that found nothing is left
            const gateKey = `assign:${it.key}`;
            const fp = fingerprint([it.mode, it.key, it.level, it.text]);
            const prevJob = rec?.job ?? null;
            const prevRuns = prevJob ? runs.filter((r) => sameJob(r, prevJob)) : [];
            const prevRepA = prevJob ? await fs.readFile(path.join(prevJob.startsWith('~/') ? path.join(deps.home, prevJob.slice(2)) : prevJob, 'REPORT.md'), 'utf8').catch((): null => null) : null;
            const gr = gateUnchanged({ enabled: cfg.skipUnchanged, fp, ...gateState(gateKey, prevRuns), prevReport: prevRepA, anomaly: it.level === 'down', nowMs: now(), ttlH: cfg.skipUnchangedTtlH });
            if (gr.skip) { await noteSkip(gateKey, fp, `담당 점검 ${rule.owner}: ${gr.why}`); continue; }
            const prev = fam ? await previousResult(fam.job) : null;
            const { title, brief, actions } = assignBrief(it, rule, (rec?.day === day ? rec.tries : 0) + 1, fam ? { launches: fam.launches, prev } : undefined);
            const risks = ownerRisks(risksOf(actions), false);
            if (risks.length) continue; // the fixed text above never asks; a rule edited into one would not run silently
            await launchStep({ r: { id: root, statusKind: 'none' }, title, brief, cwd: null, loop: { root, depth: 0, from: root }, act: 'launched', note: `담당 점검 ${rule.owner}${rule.readOnly ? ' (읽기 전용)' : ''} · ${it.text.slice(0, 50)}`, assign: it, ro: rule.readOnly });
            if (out.some((d) => d.act === 'failed')) st.handled[root] = { at: iso(), act: 'failed', tries: (h?.tries ?? 0) + 1 };
            else if (out.some((d) => d.act === 'launched')) (st.gateFp ??= {})[gateKey] = { fp, at: iso() };
            return true;
          }
          return false;
        };
        // a chain with a run still working waits for it (another chain may go)
        const aliveRoots = new Set(runs.filter((r) => r.loop && (r.alive || r.working)).map((r) => r.loop!.root));
        const stalledRoots = new Set(st.stalled.map((s) => s.root));
        // a start that failed (a refusal from an older guard, a spawn error) is tried once more after RETRY_FAILED_MS
        const open = (id: string) => { const h = st.handled[id]; return !h || (h.act === 'failed' && (h.tries ?? 1) < 2 && now() - Date.parse(h.at) >= RETRY_FAILED_MS); };
        const cands = runs.filter((r) =>
          (r.root === 'jobs' || r.root === 'wt') && r.hasReport && !r.locked && !r.alive && !r.working && open(r.id) &&
          r.endedAt !== null && (Date.parse(r.endedAt) >= since || extraIds.has(r.id)) &&
          (r.statusKind === 'done' || ((r.statusKind === 'blocked' || r.statusKind === 'partial') && !!r.loop)) &&
          // with a grader, a finished run goes on only once it is graded
          (!deps.verify || r.statusKind === 'blocked' || !!st.verified[r.id]) &&
          // an assignment's own result is settled by settleAssigns (2 a day, 2 failures → a card), not continued as a chain
          !r.loop?.root.startsWith('assign:') && !aliveRoots.has(r.loop?.root ?? r.id),
        ).sort((a, b) => a.endedAt!.localeCompare(b.endedAt!));
        // the router's urgency first (rules only, no model call), oldest first within the same urgency
        if (deps.router) {
          const urg = (r: RunItem) => routeRules({ title: r.title, text: `${r.reason ?? ''}\n${r.summary ?? ''}`, cwd: r.cwd, statusKind: r.statusKind }, []).urgency;
          cands.sort((a, b) => urg(b) - urg(a));
        }
        // fields the owner pressed 담당에게 맡기기 on go first, even while other work waits
        if (Object.keys(st.assignAsk ?? {}).length && (await assignStep(true))) return out;
        if (!cands.length) {
          if (await assignStep(false)) return out;
          if (await autoRepairStep()) return out;
          if (await goalStep()) return out;
          const busy = runs.find((r) => r.loop && (r.alive || r.working));
          await done(busy ? { act: 'busy', run: busy.id, why: '루프 작업이 아직 실행 중' } : { act: 'idle', why: '이어갈 완료 작업 없음' });
          return out;
        }
        for (const r of cands) {
          const depth = r.loop?.depth ?? 0;
          const root = r.loop?.root ?? r.id;
          const v = st.verified[r.id];
          if (stalledRoots.has(root)) { await done({ act: 'stalled', run: r.id, why: '이 연쇄는 같은 실패로 멈춰 있음' }); continue; }
          // the owed read-only fix fails closed at the moment it would really start: an unreadable approval list or REPORT, or a
          // current 승인 대기 (whatever the status), keeps the record and waits for a later tick
          if (extraIds.has(r.id)) {
            const rep = deps.report ? await deps.report(r).catch(() => null) : '';
            const own = rep === null ? null : approvalWaitOf(rep);
            const why = !pending ? '승인함 조회 불가' : rep === null ? 'REPORT 읽기 불가' : own && pending.has(own) ? own : null;
            if (why) { waits.push(why); continue; }
          }
          // a run (or its chain) that waits on an owner decision waits: no next draft, no failure counted, until it is decided
          if (pending) {
            const own = r.statusKind !== 'done' && deps.report ? approvalWaitOf((await deps.report(r).catch(() => null)) ?? '') : null;
            const wait = own && pending.has(own) ? own : st.asked.find((a) => a.root === root && pending.has(a.id))?.id;
            if (wait) { waits.push(wait); continue; }
          }
          // 돌려보냄: below the bar → a fix run in the same folder, at most MAX_FIXES times, then the chain stops with the reason
          if (v && !v.pass) {
            if (v.attempt >= MAX_FIXES) {
              // the grader's own top issue is the one-line reason (a long study below the bar stops here, with why)
              const top = deps.verify ? (await deps.verify.verdicts().catch((): Verdict[] => [])).filter((x) => x.run === r.id).pop()?.issues[0]?.replace(/\s+/g, ' ').slice(0, 140) : undefined;
              st.stalled.push({ root, run: r.id, reason: `${GRADE_STALL} ${v.attempt + 1}회 (마지막 ${v.score}점)${top ? ` — ${top}` : ''}`, at: iso() });
              await done({ act: 'stalled', run: r.id, score: v.score, why: `검증 미달 ${v.attempt + 1}회 — 수정 ${MAX_FIXES}번으로도 기준 미달, 여기서 멈춤${top ? ` · 이유: ${top}` : ''}` });
              continue;
            }
            const full = deps.verify ? (await deps.verify.verdicts().catch((): Verdict[] => [])).filter((x) => x.run === r.id).pop() : undefined;
            // the owed fix is a read-only one: without the full verdict it would lack its instructions, so it waits
            if (extraIds.has(r.id) && !full) { waits.push('채점 기록 읽기 불가'); continue; }
            const original = deps.jobs.brief ? await deps.jobs.brief(r.id).catch(() => null) : null;
            const title = `수정 ${v.attempt + 1}/${MAX_FIXES} — ${r.title.replace(/^수정 \d\/\d — /, '')}`.slice(0, 110);
            const aiMsgRun = isAiMsg(r.root === 'wt' ? r.path : r.cwd);
            // outside ai-msg a job changed live things (units, disks, data) the loop cannot test or undo: its fix only
            // gathers evidence and rewrites the REPORT; a change it still needs goes to 승인함 from inside the run
            // a goal job or a run that committed made output: its fix finishes that output instead of only rewriting the REPORT
            const producer = root.startsWith('goal:') || (full?.facts.commits ?? 0) > 0;
            const readOnly = !aiMsgRun && !producer;
            // the lessons for this fix: the grader's own words decide which apply, a repeated one is a 금지 rule
            const lessonText = deps.learn ? await deps.learn.lessonBrief({ title: r.title, text: [...(full?.issues ?? []), ...(full?.fixes ?? []), original ?? ''].join('\n'), cwd: r.root === 'wt' ? r.path : r.cwd, runs: [r.id] }).catch(() => '') : '';
            const fixText = full ? fixBrief({ original: stripLessons(original ?? `# ${r.title}`), verdict: full, reportPath: r.path, readOnly }) : `${stripLessons(original ?? `# ${r.title}`)}\n\n## 검증에서 돌려보냄\n${v.score}점 — 기준 미달. 이전 REPORT(${r.path}) 를 읽고 부족한 점을 고친다.`;
            const brief = lessonText ? `${fixText}\n\n${lessonText}` : fixText;
            // what the grader asks a fix to do: keys, trading or push in it are the owner's (the brief's own rules send a
            // restart, merge or delete to 승인함 from inside the run, so those do not stop it here)
            const fixRisks = risksOf((full?.fixes ?? []).join('\n')).filter((k) => k === 'key' || k === 'trading' || k === 'push');
            if (fixRisks.length) {
              const words = fixRisks.map((k) => RISK_LABEL[k]).join('·');
              const a = await ask({ title: `${title} (${words})`, detail: `검증 ${v.score}점으로 돌려보낼 수정 작업에 ${words} 가 들어 있어 실행하지 않았습니다.\n\n수정 지시:\n${(full?.fixes ?? []).map((f) => `- ${f}`).join('\n')}\n\n원래 작업: ${r.path}` }, root, r.id);
              st.asked.push({ id: a.id, root, run: r.id });
              await done({ act: 'to-approval', run: r.id, approval: a.id, score: v.score, why: `수정 지시에 ${words} → 정하실 일${a.batched ? ' (묶음)' : ''}` });
              continue;
            }
            // the same folder as the run it fixes (a job that never named one runs in its job folder); never the main checkout
            let fixCwd = r.root === 'wt' ? r.path : r.cwd ?? (await deps.jobs.nextDraft(r.id).catch(() => null))?.cwd ?? null;
            const fixAbs = fixCwd ? (fixCwd.startsWith('~/') ? path.join(deps.home, fixCwd.slice(2)) : fixCwd) : null;
            if (fixAbs && (forbiddenDir(deps.home, fixAbs) || !(await isLinkedWorktree(fixAbs)))) fixCwd = null;
            return await launchStep({ r, title, brief, cwd: fixCwd, loop: { root, depth, from: r.id, fix: v.attempt + 1 }, act: 'sent-back', note: `검증 ${v.score}점 → 돌려보냄 ${v.attempt + 1}/${MAX_FIXES}${readOnly ? ' (읽기 전용)' : ''}`, ro: readOnly });
          }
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
          let draft = await deps.jobs.nextDraft(r.id).catch(() => null);
          // no next step in the REPORT: the grader's own proposal is the next work
          if (draft && draft.empty && v?.next.length) {
            draft = { ...draft, items: v.next, from: ['검증 제안'], empty: false, risks: risksOf([draft.title, ...v.next].join('\n')), brief: draft.brief.replace('## 할 일\n', `## 할 일\n${v.next.map((t) => `- ${t} (채점자 제안)`).join('\n')}\n`) };
          }
          if (!draft || draft.empty) { await done({ act: 'nothing-next', run: r.id, why: 'REPORT 에 다음 단계가 없음' }); continue; }
          // the full verdict (the cheap model only when the rules are unsure); a router error keeps the old path
          const route = deps.router ? await deps.router.route({ title: draft.title, text: draft.items.join('\n'), cwd: draft.cwd, statusKind: r.statusKind }, { ref: r.id }).catch(() => draft!.route ?? null) : (draft.route ?? null);
          const all = [...new Set<Risk>([...draft.risks, ...(route?.risk.reasons ?? [])])];
          // ai-msg's merge + restart is the ship step (msg-autopilot, after the grade and the tests): not the owner's
          const aiMsg = isAiMsg(draft.cwd);
          const risks = ownerRisks(all, aiMsg);
          if (risks.length) {
            const words = risks.map((k) => RISK_LABEL[k]).join('·');
            const req = { title: `${draft.title} (${words})`, detail: `자가 개선 루프가 만든 다음 작업 초안입니다. ${words} 가 들어 있어 실행하지 않았습니다.${route ? `\n라우터: ${routeLine(route)} — ${route.why}` : ''}\n\n${draft.brief}`, ...(route ? { route } : {}) };
            const a = await ask(req, root, r.id);
            st.asked.push({ id: a.id, root, run: r.id });
            await done({ act: 'to-approval', run: r.id, approval: a.id, why: `${words} → 정하실 일${a.batched ? ' (묶음)' : ''}`, ...(route ? { route: routeLine(route) } : {}) });
            continue;
          }
          let cwd = draft.cwd;
          let abs = cwd ? (cwd.startsWith('~/') ? path.join(deps.home, cwd.slice(2)) : cwd) : null;
          // the main checkout is never worked in: a fresh worktree of it instead
          const wantsWorktree = !!abs && !!deps.worktree && path.resolve(abs) === path.join(deps.home, 'ai-msg');
          if (!wantsWorktree && abs && (forbiddenDir(deps.home, abs) || !(await isLinkedWorktree(abs)))) {
            await done({ act: 'not-worktree', run: r.id, why: `${cwd} 는 로컬 워크트리가 아님` });
            continue;
          }
          // created inside launchStep, once the caps and seats allow the launch (F3)
          const prepare = wantsWorktree ? async (): Promise<string | null> => {
            let made: string;
            try { made = await deps.worktree!(draft!.title); } catch (err) { await done({ act: 'not-worktree', run: r.id, why: `워크트리를 만들지 못함: ${(err as Error).message.slice(0, 120)}` }); return null; }
            const rel = made.startsWith(deps.home + path.sep) ? `~/${path.relative(deps.home, made)}` : made;
            if (forbiddenDir(deps.home, made) || !(await isLinkedWorktree(made))) { await done({ act: 'not-worktree', run: r.id, why: `${rel} 는 로컬 워크트리가 아님` }); return null; }
            return rel;
          } : undefined;
          // 같은 작업 연속 3회: the same title launched three times in a row stops here
          const norm = (t: string | undefined) => (t ?? '').replace(/^(?:다음 작업|수정 \d\/\d)\s*—\s*/g, '').trim();
          const lastN = st.launches.slice(-3);
          if (lastN.length === 3 && lastN.every((l) => norm(l.title) === norm(draft!.title))) { await done({ act: 'same-task', run: r.id, why: `같은 작업 3회 연속 — ${norm(draft.title).slice(0, 80)}` }); continue; }
          const merge = all.length > risks.length ? ' · 머지·재시작은 검증 통과 후 autopilot' : '';
          return await launchStep({ r, title: draft.title, brief: draft.brief, cwd, loop: { root, depth: depth + 1, from: r.id }, route, act: 'launched', note: merge, ...(prepare ? { prepare } : {}) });
        }
        if (await autoRepairStep()) return out;
        if (await goalStep()) return out;
        if (waits.length) await done({ act: 'waiting', why: `승인 대기 ${waits.length}건 (${waits[0]}) — 정해지면 이어감` });
        return out;
      } finally {
        await summaryStep(st).catch(() => {});
        await save(st);
      }
    },
  };
  const tickOnce = service.tick;
  return {
    ...service,
    /** Ticks (this process's, the timer's) run one at a time, and an owner's re-grade files its result between them (state.lock). */
    async tick(): Promise<LoopDecision[]> {
      // never switched on: no folder yet, and nothing to lock (an off tick touches nothing)
      if (!(await fs.access(p.dir).then(() => true, () => false))) return tickOnce();
      const release = await lockState(deps.lockWaitMs ?? TICK_LOCK_WAIT_MS);
      // another tick, or a re-grade filing its result, holds the state: this one is skipped and touches nothing
      if (!release) return [];
      try { return await tickOnce(); } finally { await release(); }
    },
  };
}

export type LoopService = ReturnType<typeof createLoop>;

async function learnStatus(learn: LearnService, st: LoopState, nowMs: number): Promise<NonNullable<LoopStatus['learn']>> {
  const [lessons, hooks, metrics, rs] = await Promise.all([learn.lessons(), learn.hooks(), fs.readFile(learn.paths.metrics, 'utf8').catch(() => ''), learn.repeats(nowMs - 7 * 86400_000)]);
  const lastLine = metrics.trimEnd().split('\n').pop();
  let lastMetric: LoopMetric | null = null;
  try { lastMetric = lastLine ? (JSON.parse(lastLine) as LoopMetric) : null; } catch { lastMetric = null; }
  const checked = Object.values(st.warned ?? {}).filter((w) => w.checked);
  return { lessons: lessons.length, lastMetric, hooks, repeats: { ...rs, warned: { graded: checked.length, repeated: checked.filter((w) => w.back?.length).length } } };
}

/** The one-line Korean for a decision, for the overview and the CLI. */
export function decisionText(d: LoopDecision): string {
  const what: Record<LoopAct, string> = {
    killed: '정지됨', off: '꺼짐', 'daily-cap': '오늘 한도', busy: '대기', idle: '대기', 'chain-cap': '연쇄 한도', stalled: '같은 실패로 멈춤',
    'nothing-next': '다음 단계 없음', 'to-approval': '정하실 일로', 'not-worktree': '건너뜀', 'no-engine': '엔진 없음', launched: '시작', failed: '시작 실패',
    graded: '검증', 'sent-back': '돌려보냄', 'same-task': '같은 작업 반복', waiting: '승인 대기', unstalled: '멈춤 풀림', 'skipped-unchanged': '입력 같아 건너뜀',
  };
  return `${what[d.act]} · ${d.why}`;
}
