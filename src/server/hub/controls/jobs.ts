/**
 * 다음 작업 + 실행 관리: launch a brief as a detached job (`~/jobs/<date>-<slug>/`), file a task for a bot, and list /
 * stop / rerun the jobs on this server (`~/jobs/*`, `~/msg-hub-design`, the `~/ai-msg-*` worktrees).
 *
 * A job folder holds BRIEF.md (with the REPORT/STATUS rule appended), run.log, pid.txt, account.txt and — when MSG
 * launched it — msg-job.json (engine, account, cwd, pid and its /proc start time). Stop sends SIGTERM to one PID only,
 * and only to a PID MSG launched (start time matches) or one recorded in that job's pid file whose process still
 * belongs to the job (its cwd or command line points into the job folder). Nothing here touches a trading process
 * (guard.ts), a ledger, or a secret.
 */
import { execFile, spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readMarks } from './autopilot-marks';
import { importJobEvidence } from './job-evidence';
import { createJobWorktree, hasMainRepo, type JobWorktree } from './job-worktree';
import { screenFooter, touchesScreen } from './screen-check';
import { readSteps, revertToStep, StepsError, type RunSteps } from './job-steps';
import { DEFAULT_HUB_MODEL, engineArgv, explicitModel, isClaudeAccount, LIMIT_RE, pickArgv, usableAccount, retiredClaude, readFablePct, seatModel, type ClaudeAccount, type ClaudeModel, type EngineId, CLAUDE_ACCOUNTS } from './engines';
import type { RouteInput, RouteVerdict } from './router';
import { mergeActivity, readActivity } from './activity';
import { draftNext, type NextDraft } from './next';
import { isMainCheckout, MAIN_CHECKOUT_WARNING } from './approved-resume';
import { forbiddenAsk, forbiddenDir, forbiddenProcess, forbiddenReason, hasSecret, isLockedMode, isResearchMode, LOCKED_LABEL, redact } from './guard';
import { stripLessons } from './lesson-pick';

export class JobError extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** The marker the auto-appended rules start with; everything above it is the owner's brief. */
export const RULES_MARKER = '<!-- msg:rules -->';
export const MAX_BRIEF = 20_000;
export const SCAN_CONCURRENCY = 16;

/**
 * 조언자(advisor) 방식 (owner, 2026-11-15 10:38 "Fable advisor 방식 MSG 전체에 적용해"): Fable only advises — a plan, a
 * mid-way check and a final check (`~/.local/bin/fable-advise`, ~3 calls a job, each on a short input) — while the cheaper
 * model the job runs on writes the code. A job that asks for Fable runs on Opus with Fable as its advisor.
 * OFF BY DEFAULT since 2026-12-07 (owner "허브 Fable 조언 끄기 끄고", token burn): no header, no rules, the model as asked.
 * MSG_ADVISOR=fable or =opus turns it back on. (The game queue's own fable-advise.sh is separate and untouched.)
 */
export const ADVISOR_MARKER = '<!-- msg:advisor -->';
export const ADVISOR_END = '<!-- /msg:advisor -->';
export type AdvisorMode = 'fable' | 'opus' | 'none';
export const advisorMode = (env: NodeJS.ProcessEnv): AdvisorMode => (env.MSG_ADVISOR === 'fable' || env.MSG_ADVISOR === 'opus' ? env.MSG_ADVISOR : 'none');
/** The three policy lines at the very top of every BRIEF.md. */
export function advisorHeader(mode: AdvisorMode): string {
  if (mode === 'none') return '';
  return [
    ADVISOR_MARKER,
    `> 정책 1. ${mode === 'fable' ? 'Fable' : 'Opus'} 은 조언자(advisor)로만 쓴다 — 코드·파일은 이 잡의 실행 모델(Sonnet/Opus/Codex)이 직접 쓴다.`,
    '> 정책 2. 조언은 잡 하나에 약 3번: 계획 → 중간 검토 → 최종 검토. 매번 짧은 입력(브리프 요지, diff 요약, 테스트 끝줄)만 보낸다.',
    '> 정책 3. Fable 한도가 차면 조언자는 Opus 로 내려 계속한다 — 조언이 실패해도 일을 멈추지 않는다.',
    ADVISOR_END,
    '',
  ].join('\n');
}
/** The advisor rules in the footer: when and how to call `fable-advise`, and the REPORT line. */
export function advisorFooter(jobDir: string, home: string, mode: AdvisorMode): string[] {
  if (mode === 'none') return [];
  const j = tilde(home, jobDir);
  return [
    '',
    '## 조언자 호출 (정책: 계획·중간·최종 3번, 짧은 입력만)',
    `- 시작할 때: \`sed -n '1,80p' ${j}/BRIEF.md | fable-advise plan\` → 나온 계획을 따른다.`,
    '- 절반쯤 됐을 때 한 번: `{ echo "<브리프 요지 3줄>"; git diff --stat main... 2>/dev/null | tail -30; git log --oneline -5; echo "<막힌 점>"; } | fable-advise mid` → 첫 줄이 `방향 수정` 이면 고친다.',
    '- REPORT 를 닫기 전에: `{ echo "<요구 목록>"; git diff --stat main... | tail -30; echo "<테스트 끝줄>"; } | fable-advise final` → 첫 줄 `FIX` 면 지적만 고치고 다시 부르지 않는다(최대 1번 더).',
    `- 조언 호출 기록은 \`${j}/advisor.jsonl\` 에 자동으로 남는다(지우지 않는다). 조언이 비거나 실패해도 멈추지 말고 계속한다. 파일 전체·로그 전체를 넣지 않는다.`,
    '- REPORT 에 `조언: 계획/중간/최종 <횟수>번 (<모델>)` 한 줄.',
  ];
}

/** Runs after the job folder and BRIEF.md exist and before the worker starts; gets the absolute job folder. */
export type BeforeStart = (jobDir: string) => Promise<void>;

/** Default working dir per mode (relative to home); absent = the job folder itself. */
export const MODE_CWD: Record<string, string> = { msg: 'ai-msg', video: 'engineering-shorts', game: 'games', yapping: 'yapping-bot' };
/** Default bot queue per mode for 봇에게. */
export const MODE_BOT: Record<string, string> = { msg: 'msg', video: 'shorts', game: 'game-studio', yapping: 'yapping', nexus: 'nexus', ops: 'ops', updown: 'updown' };
export const BOT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export interface ProcInfo { pid: number; alive: boolean; startTime: string; cwd: string | null; cmdline: string; cgroup: string }

/** One row of the process table: enough to walk a job's descendants and read a `sleep N`. */
export interface ProcRow { pid: number; ppid: number; argv: string[]; startMs: number | null }

/** `sleep 38249`, `sleep 2h 30m`, `sleep 1.5d`: seconds (GNU sleep sums its operands); null when it is not that. */
export function sleepSeconds(argv: string[]): number | null {
  if (!argv.length || path.basename(argv[0]!) !== 'sleep' || argv.length < 2) return null;
  let total = 0;
  for (const a of argv.slice(1)) {
    const m = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(a);
    if (!m) return null;
    total += Number(m[1]) * ({ '': 1, s: 1, m: 60, h: 3600, d: 86400 } as const)[m[2] as '' | 's' | 'm' | 'h' | 'd'];
  }
  return Number.isFinite(total) && total > 0 ? total : null;
}

/**
 * A job whose processes are only sleeping until a set time (a night launcher: `sleep $((T-N)); claude -p …`): the latest
 * wake-up of a `sleep` among the descendants of `roots` (the sleep's own start + its seconds), if still ahead of `now`
 * and at most WAIT_MAX_MS away.
 * Only a tree of shells and sleeps counts: any other process in it (a worker, or a `claude` running `sleep` from a tool)
 * means work is under way, and that is judged by what it writes, not by its sleep (null).
 */
/** A wait further off than this is not a schedule MSG trusts (a `sleep 99999999` would hide a stall for good). */
export const WAIT_MAX_MS = 24 * 3600_000;
const WAIT_SHELL = new Set(['bash', 'sh', 'dash', 'zsh']);
export function scheduledWake(roots: number[], procs: ProcRow[], now: number): number | null {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const kids = new Map<number, ProcRow[]>();
  for (const p of procs) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  const seen = new Set<number>();
  const stack = [...roots];
  let wake: number | null = null;
  while (stack.length) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    const row = byPid.get(pid);
    const s = row ? sleepSeconds(row.argv) : null;
    if (s !== null) {
      if (row!.startMs === null) return null;
      const at = row!.startMs + s * 1000;
      if (at > now && at - now <= WAIT_MAX_MS && (wake === null || at > wake)) wake = at;
      continue;
    }
    // a root not in the table, or anything but a waiting shell: not a schedule
    if (!row || !WAIT_SHELL.has(path.basename(row.argv[0] ?? '').replace(/^-/, ''))) return null;
    for (const c of kids.get(pid) ?? []) stack.push(c.pid);
  }
  return wake;
}

let bootMsCache: number | null = null;
/** The live process table (pid, ppid, argv, start time). */
export async function procTable(): Promise<ProcRow[]> {
  if (bootMsCache === null) {
    const m = /^btime\s+(\d+)/m.exec(await fs.readFile('/proc/stat', 'utf8').catch(() => ''));
    bootMsCache = m ? Number(m[1]) * 1000 : 0;
  }
  const names = await fs.readdir('/proc').catch(() => [] as string[]);
  const rows = await Promise.all(names.filter((n) => /^\d+$/.test(n)).map(async (n): Promise<ProcRow | null> => {
    try {
      const stat = await fs.readFile(`/proc/${n}/stat`, 'utf8');
      const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      const ticks = Number(rest[19]);
      const argv = (await fs.readFile(`/proc/${n}/cmdline`, 'utf8').catch(() => '')).split('\0').filter(Boolean);
      return { pid: Number(n), ppid: Number(rest[1]), argv, startMs: bootMsCache && Number.isFinite(ticks) ? bootMsCache + ticks * 10 : null };
    } catch { return null; }
  }));
  return rows.filter((r): r is ProcRow => r !== null);
}

/** Folders a worker's own edits never live in (dependencies, git internals, build output, caches). */
const DEEP_SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.nuxt', '.vite', '.cache', '.turbo', 'target', '__pycache__', '.venv', 'venv', '.pytest_cache', '.mypy_cache']);
export const DEEP_MAX_ENTRIES = 6000;
export const DEEP_MAX_DEPTH = 6;

/**
 * Newest mtime of any file or folder under `dir` (its subfolders too: a worker that edits `repo/src/x.ts` or `wt/…` is
 * moving even while run.log, which `claude -p` writes only at the end, is not). Skips DEEP_SKIP and symlinks; stops after
 * `maxEntries` entries or below `maxDepth`. `complete` = the whole tree was read (false = the bound was hit, so a quiet
 * answer is not proof of a stall).
 */
export async function newestUnder(dir: string, o: { maxEntries?: number; maxDepth?: number; skip?: (name: string, depth: number) => boolean } = {}): Promise<{ ms: number | null; complete: boolean }> {
  const maxEntries = o.maxEntries ?? DEEP_MAX_ENTRIES, maxDepth = o.maxDepth ?? DEEP_MAX_DEPTH;
  let best = 0, seen = 0, complete = true;
  let level: string[] = [dir];
  for (let depth = 0; level.length && depth <= maxDepth; depth++) {
    const next: string[] = [];
    for (const d of level) {
      let ents: fsSync.Dirent[];
      // a folder that vanished mid-scan is fine; one that cannot be read leaves the answer unproven
      try { ents = await fs.readdir(d, { withFileTypes: true }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') complete = false; continue; }
      for (const e of ents) {
        if (++seen > maxEntries) return { ms: best || null, complete: false };
        if (e.isSymbolicLink() || DEEP_SKIP.has(e.name) || o.skip?.(e.name, depth)) continue;
        const f = path.join(d, e.name);
        const st = await fs.stat(f).catch((err: NodeJS.ErrnoException) => { if (err.code !== 'ENOENT') complete = false; return null; });
        if (!st) continue;
        if (st.mtimeMs > best) best = st.mtimeMs;
        if (e.isDirectory()) next.push(f);
      }
    }
    if (depth === maxDepth && next.length) complete = false;
    level = next;
  }
  return { ms: best || null, complete };
}

export interface JobsDeps {
  home: string;
  now?: () => number;
  /** 다 끝난 훑기 결과를 이 시간(ms, 실제 시계) 동안 다시 쓴다. 운영 서버만 켠다(live.ts); 기본 0 = 진행 중인 훑기만 같이 기다림. */
  listReuseMs?: number;
  /** listReuseMs 의 옛 이름(hotfix 2026-11-16). 둘 다 주면 listReuseMs 가 이긴다. */
  scanTtlMs?: number;
  /** Starts argv detached with stdout+stderr appended to `logFile`; resolves the child's PID. */
  spawnDetached?: (argv: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; logFile: string }) => Promise<number>;
  /** `claude-pick --allow-protected-last --exclude <retired,…>` → a|b|c (checked again by usableAccount). */
  pickClaude?: (o?: { exclude?: string[] }) => Promise<string>;
  /** Fable (7d) used % of an account (usage-deck); null = unknown. Default: ~/.local/state/usage-deck/state.json. */
  fablePct?: (account: ClaudeAccount) => Promise<number | null>;
  proc?: (pid: number) => Promise<ProcInfo | null>;
  kill?: (pid: number, sig: 'SIGTERM') => void;
  selfPid?: number;
  parentPid?: number;
  /** Exact values never shown (the login token). */
  secrets?: string[];
  /** The loop's lessons section for a 다음 작업 draft, picked for that run (loop-learn.ts lessonBrief); none when absent. */
  lessons?: (ctx?: { title: string; text?: string; cwd?: string | null; runs?: string[] }) => Promise<string>;
  /** The router's quick (rules-only) verdict for a draft (router.ts); none when absent. */
  route?: (input: RouteInput) => Promise<RouteVerdict>;
  env?: NodeJS.ProcessEnv;
  /** Makes the job's own worktree when its folder is the ~/ai-msg main checkout (job-worktree.ts). Default: real git; none when <home>/ai-msg is not a checkout. */
  makeWorktree?: (o: { jobDir: string }) => Promise<JobWorktree | null>;
  /** `~/.msg` (bot activity lines under activity/); default `<home>/.msg`. */
  msgRoot?: string;
  /** The process table, for a job that only sleeps until a set time (scheduledWake). Default: /proc. */
  procs?: () => Promise<ProcRow[]>;
  /** Newest mtime under a job's folder (newestUnder); default: the real tree. */
  deepMoved?: (dir: string) => Promise<{ ms: number | null; complete: boolean }>;
}

export interface MsgJobMeta {
  launchedBy: 'msg';
  engine: EngineId;
  account: string;
  mode: string;
  title: string;
  cwd: string;
  brief: string;
  pid: number;
  procStart: string | null;
  startedAt: string;
  rerunOf?: string;
  /** The Claude model the run got: the one asked for (the router's engine), the brief's `-m`, or Sonnet; Opus when a named Fable is spent. */
  model?: ClaudeModel;
  /** Why the model is not the one asked for (`Fable 100% 사용 → Opus`). */
  modelNote?: string;
  /** The advisor this job was told to use (none = the policy was off). */
  advisor?: AdvisorMode;
  /** 다음 작업: the finished run this one continues. */
  nextOf?: string;
  /** 자기개선 루프: the chain this run belongs to (the first run's id) and how many loop steps deep it is. */
  loop?: RunLoop;
  /** The job's own git worktree + branch (job-worktree.ts): its commits are the 단계 checkpoints. */
  worktree?: JobWorktree;
}

/** `fix`: this run is the n-th fix run the grader sent back (verify.ts); same depth as the run it fixes. */
export interface RunLoop { root: string; depth: number; from: string; fix?: number }

/** Who put the job on this server: MSG's 다음 작업, a Grok bot (a ~/jobs folder MSG did not launch), a worktree, a bot's activity line. */
export type RunSource = 'msg' | 'grok' | 'worktree' | 'design' | 'activity';

export type RunRoot = 'jobs' | 'wt' | 'design' | 'act';
/** `startTime` is /proc start time when seen alive, so a signal sent later can check it is still the same process. */
export interface RunPid { pid: number; alive: boolean; source: 'msg' | 'pidfile'; file: string; stoppable: boolean; why: string | null; startTime?: string }
export interface RunItem {
  /** 조언자 호출: advisor.jsonl in the job folder; absent when there is none. */
  advisor?: AdvisorUse;
  id: string;
  root: RunRoot;
  name: string;
  /** `~/jobs/x` form (never an absolute home path). */
  path: string;
  title: string;
  mode: string | null;
  engine: EngineId | null;
  account: string | null;
  launchedByMsg: boolean;
  pids: RunPid[];
  alive: boolean;
  startedAt: string | null;
  endedAt: string | null;
  elapsedMs: number | null;
  status: string | null;
  statusKind: 'done' | 'blocked' | 'partial' | 'other' | 'none';
  limitHit: boolean;
  hasReport: boolean;
  hasLog: boolean;
  /** Why stop/rerun are off (a trading job), or null. */
  locked: string | null;
  cwd: string | null;
  /** The deck session that holds this run's conversation (same id the terminal and chat open), when one is known. */
  sessionId?: string | null;
  updatedAt: string;
  /* Optional so an older server's list (and a test's fixture) still reads. */
  source?: RunSource;
  /** The bot that reported it (an activity line), when known. */
  bot?: string | null;
  /** Under way: a live worker (`live`), or no final STATUS yet while run.log / PROGRESS.md moved in the last WORKING_FRESH_MS. */
  working?: boolean;
  /**
   * The worker is really on it: a PID alive, no final STATUS for this run, and run.log / PROGRESS.md moved in the last
   * RUN_FRESH_MS. `alive` alone also holds for a dev server a finished job left behind, or a worker hung for days.
   */
  live?: boolean;
  /** A PID alive but not `live`: 'reported' = the report already has its final STATUS, 'quiet' = the log stopped moving. */
  stalled?: 'reported' | 'quiet' | null;
  /** When the worker last moved: run.log, PROGRESS.md, the folder's own files, or (when those are quiet) anything under it. */
  movedAt?: string | null;
  /** Its processes only sleep until this time (a scheduled launcher): `live`, not stalled — 예약 대기, not 멈춤. */
  waitUntil?: string;
  /** Quiet, but the folder was too big to read whole: not proof of a stall (msg-autopilot does not stop it). */
  quietUnsure?: boolean;
  /** BLOCKED/PARTIAL: the reason after the status word ("BLOCKED: codex limit" → "codex limit"). */
  reason?: string | null;
  /** The report's opening lines (secrets masked), or an activity line's detail. */
  summary?: string | null;
  loop?: RunLoop | null;
  /** What msg-autopilot did about it (autopilot-marks.ts); `hide` keeps it off 새는 곳. */
  autopilot?: { note: string; hide: boolean } | null;
  /** human.ts: the owner's words for it — the raw title/name/reason stay for 자세히(에이전트용). */
  humanTitle?: string;
  humanSummary?: string | null;
  humanBy?: 'model' | 'rule';
}

/** A job with no final STATUS whose log moved this recently is still being worked on. */
export const WORKING_FRESH_MS = 20 * 60_000;
/** A live PID whose job log has not moved for this long is a stalled worker, not a running one. */
export const RUN_FRESH_MS = 30 * 60_000;

const tilde = (home: string, p: string) => (p === home ? '~' : p.startsWith(home + path.sep) ? `~/${p.slice(home.length + 1)}` : p);

export function slugify(text: string): string {
  const ascii = text.toLowerCase().normalize('NFKD').replace(/[^\x00-\x7f]/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return ascii || 'task';
}

export const kstDate = (ms: number): string => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');

/** A brief that changes a screen: UI words, a UI path, or a viewport size. Footer text is not part of `brief`. */
export const UI_WORK_RE = /\bUI\b|\bUX\b|화면|스크린샷|리디자인|재디자인|redesign|레이아웃|반응형|\.css\b|src\/ui\/|studio\/[\w./-]*\.html|\b1440\b|\b390\b|프론트엔드|frontend/i;
export const isUiWork = (brief: string): boolean => UI_WORK_RE.test(briefOnly(brief));

/** 디자이너 역할 (wiki: design-gallery DESIGNER_ROLE): added to every UI brief — a check before the code and a verdict before the REPORT. */
export function designerFooter(jobDir: string, home: string): string[] {
  const shots = `${tilde(home, jobDir)}/shots`;
  return [
    '## 디자이너 역할 (화면을 바꾸는 작업이라 자동으로 붙음)',
    '- 도구: `frontend-design` 스킬이 방향, `unslop` 스킬(CC-BY-4.0, Damir Sokolovsky)이 AI 티 점검. 둘이 부딪치면 방향은 브리프 → frontend-design, 점검은 unslop. unslop 의 "오너 방향 확인" 단계는 브리프에 적힌 방향으로 대신한다.',
    '- 착수 전: 바꿀 화면을 지금 상태 그대로 1440·390 으로 찍는다(전 샷). 색 4~6개·글꼴·레이아웃 방향을 5줄로 적고, 흔한 기본값(보라 그라데이션, 크림+세리프+테라코타, 검정+산성 녹색, 같은 둥근 카드 반복)이 아닌지 본다.',
    `- 마무리 전: 마지막 커밋을 빌드한 뒤 같은 화면을 1440·390 으로 다시 찍는다(후 샷). 파일명에 커밋 해시를 넣고 \`${shots}/\` 에 둔다. 전·후 4장 이상.`,
    '- 점검표(통과/수정 필요, 수정 필요면 고치고 다시 찍기, 최대 2번): 그라데이션·글로우·색 그림자 없음 / 이모지 라벨 없음, 아이콘 한 세트 / 대문자 자간 라벨·가운뎃점 메타·항목마다 → 없음 / 간격 4px 배수, 같은 역할은 같은 크기 / 쉬운 한국어, 화면에 id·경로 없음 / 결정할 항목은 헤드라인 바로 아래, 같은 항목 두 번 안 보임 / 헤드라인 숫자와 목록이 같은 집합(테스트로 고정) / 가장 긴 실데이터로 1440·390 겹침 없음 / 포커스 보임, reduced-motion 존중, 자동 반복 모션 없음.',
    '- 점검표의 측정 항목(12px 미만 글자·칩 줄바꿈·고정 열·가로 넘침·개발자 글자·NaN/빈 칸·빈 패널·390 누르는 곳 44px·표 칸 한 줄)은 눈으로 채우지 않고 `npm run test:design` 결과(`violations.json`)로 채운다. 후 샷을 검수에 보내기 전에 돌린다.',
    '- REPORT 에 `디자이너 점검:` 표(항목별 통과/수정 필요), 전·후 샷 경로, 커밋 해시를 적는다. 이 셋이 없으면 `STATUS: DONE` 으로 닫지 않는다.',
  ];
}

/** 작업마다 독립 worktree + 단계 체크포인트: the rules every code job gets (the folder is its own worktree when it sits in the job folder). */
export function stepsFooter(jobDir: string, cwd: string, home: string): string[] {
  const own = path.resolve(cwd) === path.join(jobDir, 'wt');
  if (!own) return [];
  return [
    '- 이 폴더는 이 작업 전용 git worktree(전용 브랜치)입니다. `~/ai-msg` 메인 체크아웃과 다른 작업의 worktree 는 읽기만 하고 고치지 않는다. 메인에 직접 합치지 않는다 — 마지막 커밋 해시를 REPORT 에 적고 `msg-approve request` 로 머지 큐에 올린다.',
    `- 단계 체크포인트: 계획을 \`${tilde(home, jobDir)}/PROGRESS.md\` 에 \`- [ ] 쉬운 한국어 항목\` 체크리스트로 먼저 적는다. 항목 하나가 끝날 때마다 \`[x]\` 로 바꾸고 그 항목만 따로 커밋한다(커밋 제목도 쉬운 한국어). 이 커밋 하나하나가 오너가 MSG 에서 누르는 "이 단계로 되돌리기" 지점이다. 여러 항목을 한 커밋에 뭉치지 않는다.`,
  ];
}

/** 모든 작업 브리프에 붙는 기본 작업 원칙 (실측·재현·근본 원인). 테스트 생략·배포 사전 확인은 넣지 않는다. */
export function workPrinciples(): string[] {
  return [
    '## 작업 원칙 (모든 작업에 기본으로 붙음)',
    '- 코드를 쓰기 전에 목표와 가장 작은 변경을 쉬운 말로 다시 적는다.',
    '- 버그면 코드를 고치기 전에 먼저 재현한다. 재현이 안 되면 고치지 말고 그 사실을 보고한다.',
    '- 변경은 직접 실행해서 확인한다. "컴파일된다", "테스트가 초록색이다"만으로는 증거가 아니다. UI 를 바꿨으면 라이브 화면 샷이 있어야 한다.',
    '- 땜질(guard, retry, clamp, 에러 삼키기)이 아니라 근본 원인을 고친다.',
    '- 요청 범위 밖의 리팩터링이나 "하는 김에" 고치기는 하지 않는다. 발견한 문제는 보고만 한다.',
    '- 쓰일지 모르는 옵션, 설정 플래그, 확장 포인트를 미리 만들지 않는다.',
    '- 이유를 모르는 코드는 지우거나 바꾸지 않는다. 먼저 git log, git blame, 관련 PR 에서 왜 이렇게 됐는지 확인한다.',
    '- 같은 전제를 공유한 수정이 두 번 실패하면, 세 번째 수정 전에 그 전제를 한 문장으로 적고 직접 검증한다.',
    '- 새 주석을 추가하지 않는다. 코드가 불분명하면 이름·함수·타입·구조로 읽히게 만든다.',
    '- REPORT 는 이 순서로 쓴다: 목표, 변경, 검증(실행한 명령과 출력 핵심, 샷 경로), 판단 근거(측정/추론/추측), 남은 일. 아래 필수 형식도 함께 지킨다. 테스트는 루프 규칙대로 돌린다.',
  ];
}

export function rulesFooter(jobDir: string, cwd: string, home: string, brief = '', advisor: AdvisorMode = advisorMode(process.env)): string {
  return [
    '',
    RULES_MARKER,
    '## 작업 규칙 (MSG 다음 작업이 붙임)',
    `- 작업 폴더: \`${tilde(home, cwd)}\``,
    ...(isMainCheckout(cwd, home) ? [`- ${MAIN_CHECKOUT_WARNING}`] : []),
    ...stepsFooter(jobDir, cwd, home),
    ...workPrinciples(),
    `- 끝나면 \`${tilde(home, jobDir)}/REPORT.md\` 를 쓴다. 맨 위에 짧은 한국어 요약, 마지막 줄은 \`STATUS: DONE\` 또는 \`STATUS: BLOCKED: <이유>\`.`,
    '- 트레이딩 제어는 하지 않는다: 무장/해제, 라이브 전환, 키, 보호 서비스 재시작, 원장 쓰기 모두 금지.',
    '- push·merge·배포·서비스 재시작·파일이나 브랜치 삭제가 필요하면 하지 말고 `msg-approve request` 로 승인함에 올린다. 커밋은 작업 폴더의 로컬 브랜치에만.',
    '- 토큰·키 같은 비밀값을 파일·로그·리포트에 쓰지 않는다.',
    '- REPORT 필수 형식 (채점자가 git·로그와 대조한다. 아래가 빠지면 내용이 좋아도 형식 미달로 돌아온다):',
    '  - 마지막 줄: `STATUS: DONE` 또는 `STATUS: BLOCKED: <이유>` (이 줄이 없으면 30점 상한). 첫 줄 요약 바로 아래에는 읽을 사람이 바로 알 결론 한 줄.',
    '  - `요구 대조:` 이 BRIEF.md 의 요구 항목마다 한 줄 — `<항목> → 했다/안 했다 — <근거 경로·커밋·숫자>`. 안 한 항목은 이유를 적는다. 브리프 원문은 작업 폴더의 BRIEF.md 로 남긴다(지우지 않는다).',
    '  - `테스트: <돌린 명령> → <출력 끝줄 그대로>` (안 돌렸으면 `테스트: 안 돌림 — <이유>`. 분석·조사 작업도 "해당 없음" 대신 돌린 조회 명령과 그 끝줄 숫자를 적는다)',
    '  - `커밋: <해시> (<레포 경로>)` 또는 `커밋: 없음`',
    '  - `스크린샷: <경로>` (UI 를 바꿨으면 마지막 커밋을 빌드한 뒤) 또는 `스크린샷: 없음`',
    '  - `남긴 프로세스: 없음` 또는 PID·이유. 승인함에 올렸으면 `승인 대기: <id>`',
    `- 테스트·빌드·조회는 \`msg-evidence <이름> -- <명령>\` 으로 돌린다 (작업 폴더에서 그대로 부르면 출력·명령·종료 코드가 \`${tilde(home, jobDir)}/evidence/<이름>.txt(.command/.rc)\` 에 남고, 붙일 \`테스트:\` 줄을 찍어 준다). 그 줄을 REPORT 에 그대로 붙인다. PATH 에 없으면 \`python3 ~/ai-msg/scripts/msg-evidence …\`.`,
    `- msg-evidence 없이 직접 저장했다면 실제 실행 명령 전문을 \`<evidence파일>.command\`에 한 줄로 저장하고 \`msg-report-line test <evidence파일>\` 출력을 그대로 붙인다. 작업 폴더가 아니라 잡 폴더에서 실행한다: 먼저 \`cd ${tilde(home, jobDir)}\` 후 \`evidence/<이름>.txt\` 상대 경로로 부른다. PATH 에 없으면 \`python3 ~/ai-msg/scripts/msg-report-line test evidence/<이름>.txt\`.`,
    '- 채점 전에 하네스가 증거 파일·종료 코드·커밋(main 포함 여부)·산출물 크기/sha 를 REPORT 끝 `## 하네스 사실 (자동)` 에 붙인다. 채점은 실제 산출물이 먼저고 형식은 감점만 한다 — 그러니 산출물(`산출물: <경로>` 줄)과 커밋을 꼭 남긴다.',
    '- 끝줄을 직접 요약하거나 숫자를 덧붙이지 않는다. 실패 종료 코드는 통과로 쓰지 않는다.',
    ...advisorFooter(jobDir, home, advisor),
    ...(isUiWork(brief) ? ['', ...designerFooter(jobDir, home)] : []),
    ...(touchesScreen(briefOnly(brief)) ? screenFooter(jobDir, home) : []),
    '',
  ].join('\n');
}

export const briefOnly = (text: string): string => { const i = text.indexOf(RULES_MARKER); return stripAdvisorHeader(i >= 0 ? text.slice(0, i) : text).trim(); };
const stripAdvisorHeader = (text: string): string => { const a = text.indexOf(ADVISOR_MARKER), b = text.indexOf(ADVISOR_END); return a >= 0 && b > a ? text.slice(0, a) + text.slice(b + ADVISOR_END.length) : text; };

/** advisor.jsonl → calls per model (a failed Fable try that fell back to Opus counts as one call). */
export interface AdvisorUse { calls: number; byModel: Record<string, number>; stages: string[]; failed: number }
export function advisorUse(text: string): AdvisorUse | null {
  const u: AdvisorUse = { calls: 0, byModel: {}, stages: [], failed: 0 };
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    let r: { stage?: unknown; model?: unknown; ok?: unknown };
    try { r = JSON.parse(l) as typeof r; } catch { continue; }
    if (typeof r.model !== 'string' || r.model === 'none') continue;
    u.calls++;
    if (r.ok !== true) { u.failed++; continue; }
    u.byModel[r.model] = (u.byModel[r.model] ?? 0) + 1;
    if (typeof r.stage === 'string') u.stages.push(r.stage);
  }
  return u.calls ? u : null;
}

export function agentPrompt(jobDir: string, cwd: string): string {
  return `Read ${jobDir}/BRIEF.md and carry it out completely. Work in ${cwd}. When finished write ${jobDir}/REPORT.md (short Korean summary on top) whose last line is "STATUS: DONE" or "STATUS: BLOCKED: <reason>".`;
}

/** The last `STATUS: …` line of a report. */
export function reportStatus(text: string): { status: string | null; kind: RunItem['statusKind'] } {
  const all = [...text.matchAll(/^[\s>*_`#-]*STATUS:\s*([^\n]*?)[\s*_`]*$/gim)];
  const last = all[all.length - 1]?.[1]?.trim();
  if (!last) return { status: null, kind: 'none' };
  // DONE_WITH_CONCERNS / DONE_NEGATIVE / VALIDATED are finished too; RUNNING is a worker's "not yet"
  const k = /^(?:DONE|VALIDATED|VERIFIED)/i.test(last) ? 'done' : /^BLOCKED/i.test(last) ? 'blocked' : /^PARTIAL/i.test(last) ? 'partial' : /^(?:RUNNING|IN[\s_-]?PROGRESS|WIP)\b/i.test(last) ? 'none' : 'other';
  return { status: last.slice(0, 160), kind: k };
}

/** The words after a BLOCKED/PARTIAL status ("BLOCKED: codex limit" → "codex limit"), or null. */
export function statusReason(status: string | null): string | null {
  const m = /^(?:BLOCKED|PARTIAL)\w*\s*(?:([:—–-])|\()\s*(.+)$/i.exec(status ?? '');
  if (!m) return null;
  // "BLOCKED (x)" → x; "BLOCKED: a (b)" keeps its own parentheses
  const t = m[1] ? m[2]! : m[2]!.replace(/\)\s*$/, '');
  return t.trim() || null;
}

/** A report's opening: the first prose paragraph under the title, as one line (markdown marks dropped), or null. */
export function reportSummary(text: string, max = 280): string | null {
  const lines = text.split('\n');
  const out: string[] = [];
  let fence = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (/^```/.test(l)) { fence = !fence; if (out.length) break; continue; }
    if (fence) continue;
    if (!l) { if (out.length) break; continue; }
    if (/^#{1,6}\s/.test(l) || /^STATUS:/i.test(l) || /^[-=|]{3,}/.test(l) || /^\|/.test(l) || /^(?:updated|date|작성|날짜)\s*:/i.test(l)) { if (out.length) break; continue; }
    out.push(l.replace(/^[-*+>]\s+|^\d+[.)]\s+/, '').replace(/\*\*|__|`/g, ''));
    if (out.join(' ').length >= max) break;
  }
  const t = out.join(' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function engineOfAccount(acct: string | null): { engine: EngineId | null; account: string | null } {
  if (!acct) return { engine: null, account: null };
  const a = acct.trim().toLowerCase();
  if (/^codex/.test(a)) return { engine: 'codex', account: 'codex' };
  if (/^hermes/.test(a)) return { engine: 'hermes', account: 'hermes' };
  const m = /^([abc])\b/.exec(a);
  if (m) return { engine: 'claude', account: m[1]! };
  return { engine: null, account: acct.trim().slice(0, 20) };
}

/* ───────── live defaults (/proc, spawn, claude-pick) ───────── */

export async function procInfo(pid: number): Promise<ProcInfo | null> {
  try {
    const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8');
    const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const state = rest[0] ?? '';
    const startTime = rest[19] ?? '';
    const [cmdline, cgroup, cwd] = await Promise.all([
      fs.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => ''),
      fs.readFile(`/proc/${pid}/cgroup`, 'utf8').catch(() => ''),
      fs.readlink(`/proc/${pid}/cwd`).catch(() => null),
    ]);
    return { pid, alive: state !== 'Z' && state !== 'X', startTime, cwd, cmdline, cgroup };
  } catch { return null; }
}

/**
 * Under systemd (the hub's ai-msg.service, the autopilot/loop oneshots) a detached child still sits in the parent unit's
 * cgroup: the oneshot logs "Unit process … remains running after unit stopped" for every job it started, and the hub's
 * KillMode=mixed would end hub-started jobs on a restart. `systemd-run --user --scope` moves the job into its own
 * msg-job-<folder>-<time>.scope (same PID: the scope execs the command), so it outlives and is not counted in its
 * starter. Outside systemd (no INVOCATION_ID), with MSG_JOB_SCOPE=0, or without systemd-run the argv is unchanged.
 */
export function scopedArgv(argv: string[], o: { cwd: string; env: NodeJS.ProcessEnv; nowMs: number; systemdRun: string | null }): string[] {
  if (!o.systemdRun || !o.env.INVOCATION_ID || !o.env.XDG_RUNTIME_DIR || o.env.MSG_JOB_SCOPE === '0') return argv;
  const folder = path.basename(o.cwd).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'job';
  return [o.systemdRun, '--user', '--scope', '--quiet', '--collect', `--unit=msg-job-${folder}-${o.nowMs.toString(36)}`, '--', ...argv];
}

const SYSTEMD_RUN = ['/usr/bin/systemd-run', '/bin/systemd-run'].find((f) => fsSync.existsSync(f)) ?? null;

const liveSpawn = (argv0: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; logFile: string }): Promise<number> => new Promise((resolve, reject) => {
  const argv = scopedArgv(argv0, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, nowMs: Date.now(), systemdRun: SYSTEMD_RUN });
  const fd = fsSync.openSync(opts.logFile, 'a', 0o600);
  try {
    const child = spawn(argv[0]!, argv.slice(1), { cwd: opts.cwd, env: opts.env, detached: true, stdio: ['ignore', fd, fd] });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); if (child.pid) resolve(child.pid); else reject(new Error('no pid')); });
  } finally { fsSync.closeSync(fd); }
});

const livePick = (home: string) => (o: { exclude?: string[] } = {}): Promise<string> => new Promise((resolve) => {
  execFile(path.join(home, '.local', 'bin', 'claude-pick'), pickArgv(o), { timeout: 15_000 }, (_err, stdout) => {
    resolve(String(stdout ?? '').trim().split(/\s+/)[0] ?? '');
  });
});

/**
 * A job's REPORT: `REPORT.md`, else `out/REPORT.md` (many briefs ask for the report there — 89 folders on 2026-11-23, which
 * read as 「보고 없음」 before, so the loop never graded them and they looked dead). The health watch reads both too.
 */
export async function reportPathOf(dir: string): Promise<string> {
  const top = path.join(dir, 'REPORT.md');
  if (await fs.access(top).then(() => true, () => false)) return top;
  const out = path.join(dir, 'out', 'REPORT.md');
  return (await fs.access(out).then(() => true, () => false)) ? out : top;
}

/** The server's environment minus anything secret-looking, for a launched agent. */
export function jobEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (/TOKEN|SECRET|PASSW|API_KEY|PRIVATE|CREDENTIAL|^DECK_|^CLAUDECODE$|^CLAUDE_CODE_|^CLAUDE_CONFIG_DIR$/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

/** PATH for a launched agent: the systemd --user unit's PATH lacks ~/.local/bin and the repo's scripts/,
 *  so msg-report-line / msg-evidence were "command not found" inside loop jobs. Prepend both once. */
export function jobPath(cur: string | undefined, home: string): string {
  const parts = (cur ?? '').split(':').filter(Boolean);
  const add = [path.join(home, '.local', 'bin'), path.join(home, 'ai-msg', 'scripts')].filter((d) => !parts.includes(d));
  return [...add, ...parts].join(':');
}

/* ───────── the service ───────── */

export function createJobs(deps: JobsDeps) {
  const home = path.resolve(deps.home);
  const now = deps.now ?? Date.now;
  const spawnDetached = deps.spawnDetached ?? liveSpawn;
  const pickClaude = deps.pickClaude ?? livePick(home);
  const fablePct = deps.fablePct ?? (async (a: ClaudeAccount) => (await readFablePct(home))[a]);
  const proc = deps.proc ?? procInfo;
  const kill = deps.kill ?? ((pid: number, sig: 'SIGTERM') => { process.kill(pid, sig); });
  const selfPid = deps.selfPid ?? process.pid;
  const parentPid = deps.parentPid ?? process.ppid;
  const secrets = deps.secrets ?? [];
  const jobsDir = path.join(home, 'jobs');

  const readText = (f: string, max = 512 * 1024) => fs.readFile(f, 'utf8').then((t) => t.slice(0, max), () => null);
  const mtime = (f: string) => fs.stat(f).then((s) => s.mtimeMs, () => null);

  function resolveRun(id: string): { root: RunRoot; name: string; dir: string } {
    const m = /^(jobs|wt|design):([A-Za-z0-9][A-Za-z0-9._-]{0,120})$/.exec(id);
    if (!m) throw new JobError(400, '잘못된 실행 id');
    const root = m[1] as RunRoot, name = m[2]!;
    if (name.includes('..')) throw new JobError(400, '잘못된 실행 id');
    if (root === 'jobs') return { root, name, dir: path.join(jobsDir, name) };
    if (root === 'wt') { if (!name.startsWith('ai-msg-')) throw new JobError(400, '잘못된 실행 id'); return { root, name, dir: path.join(home, name) }; }
    if (name !== 'msg-hub-design') throw new JobError(400, '잘못된 실행 id');
    return { root, name, dir: path.join(home, name) };
  }

  async function readMeta(dir: string): Promise<MsgJobMeta | null> {
    const t = await readText(path.join(dir, 'msg-job.json'), 64 * 1024);
    if (!t) return null;
    try { const o = JSON.parse(t) as MsgJobMeta; return o && o.launchedBy === 'msg' && Number.isInteger(o.pid) ? o : null; } catch { return null; }
  }

  async function pidFiles(dir: string): Promise<{ pid: number; file: string }[]> {
    let names: string[] = [];
    try { names = (await fs.readdir(dir)).filter((n) => n === 'pid.txt' || /^[\w.-]+\.pid$/.test(n)); } catch { return []; }
    const out: { pid: number; file: string }[] = [];
    for (const n of names.slice(0, 8)) {
      const t = await readText(path.join(dir, n), 64);
      const pid = Number((t ?? '').trim());
      if (Number.isInteger(pid) && pid > 1) out.push({ pid, file: n });
    }
    return out;
  }

  /** Not the worker's own output: the brief, setup, pid files, the report and leftover dev/preview server logs. */
  const WORK_SKIP_RE = /^(?:BRIEF[\w-]*\.md|REPORT\.md|STALLED(?:\.resolved[\w-]*)?\.md|account\.txt|msg-job\.json|pid\.txt|[\w.-]+\.pid|(?:dev|preview|backend|server|vite)[\w.-]*\.log)$|^\./;
  /** Deeper down only dev/preview server logs are not the worker's (a leftover server writes them on its own). */
  const DEEP_LOG_RE = /^(?:dev|preview|backend|server|vite)[\w.-]*\.log$/;
  const deepMoved = deps.deepMoved ?? ((dir: string) => newestUnder(dir, { skip: (n, depth) => (depth === 0 ? WORK_SKIP_RE.test(n) : DEEP_LOG_RE.test(n)) }));
  /** One process-table read shared by every run of one list (5 s). */
  let procMemo: { at: number; rows: Promise<ProcRow[]> } | null = null;
  const procRows = (): Promise<ProcRow[]> => {
    if (!procMemo || Date.now() - procMemo.at > 5_000) procMemo = { at: Date.now(), rows: (deps.procs ?? procTable)().catch(() => []) };
    return procMemo.rows;
  };

  const inside = (p: string | null, dir: string) => !!p && (p === dir || p.startsWith(dir + path.sep));

  /** Every PID this job owns, each with whether the hub may SIGTERM it and why not. */
  async function runPids(dir: string, meta: MsgJobMeta | null, locked: string | null): Promise<RunPid[]> {
    const seen = new Set<number>();
    const out: RunPid[] = [];
    const judge = (info: ProcInfo | null): string | null => {
      if (!info || !info.alive) return '종료됨';
      if (locked) return `${LOCKED_LABEL} · ${locked}`;
      return forbiddenProcess({ pid: info.pid, cmdline: info.cmdline, cgroup: info.cgroup, selfPid, parentPid });
    };
    if (meta) {
      seen.add(meta.pid);
      const info = await proc(meta.pid);
      let why = judge(info);
      // A recycled PID is somebody else's process now.
      if (!why && meta.procStart && info!.startTime !== meta.procStart) why = 'PID 가 재사용됨 (다른 프로세스)';
      out.push({ pid: meta.pid, alive: !!info?.alive, source: 'msg', file: 'msg-job.json', stoppable: !why, why, ...(info?.alive ? { startTime: info.startTime } : {}) });
    }
    for (const { pid, file } of await pidFiles(dir)) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      const info = await proc(pid);
      let why = judge(info);
      if (!why && !inside(info!.cwd, dir) && !info!.cmdline.includes(dir) && !(meta && inside(info!.cwd, meta.cwd))) why = '이 작업의 프로세스인지 확인할 수 없음';
      out.push({ pid, alive: !!info?.alive, source: 'pidfile', file, stoppable: !why, why, ...(info?.alive ? { startTime: info.startTime } : {}) });
    }
    return out;
  }

  /**
   * Newest mtime among the job folder's own work files (run-opus-c.log, SYNTHESIS.md, notes …), so a worker that logs
   * somewhere other than run.log is not called stalled. Setup files and leftover dev-server logs do not count.
   */
  async function workMoved(dir: string): Promise<number | null> {
    let names: string[] = [];
    try { names = (await fs.readdir(dir)).filter((n) => !WORK_SKIP_RE.test(n)).slice(0, 200); } catch { return null; }
    const ms = await Promise.all(names.map(async (n) => {
      try { const st = await fs.stat(path.join(dir, n)); return st.isFile() ? st.mtimeMs : 0; } catch { return 0; }
    }));
    const best = Math.max(0, ...ms);
    return best || null;
  }

  async function runItem(root: RunRoot, name: string, dir: string): Promise<RunItem | null> {
    const reportP = await reportPathOf(dir);
    const [brief, report, acct, meta, logM, reportM, briefM, dirM, progM, advLog] = await Promise.all([
      readText(path.join(dir, 'BRIEF.md'), 16 * 1024).then(async (t) => t ?? (await firstBrief(dir))),
      readText(reportP),
      readText(path.join(dir, 'account.txt'), 64),
      readMeta(dir),
      mtime(path.join(dir, 'run.log')),
      mtime(reportP),
      mtime(path.join(dir, 'BRIEF.md')),
      mtime(dir),
      mtime(path.join(dir, 'PROGRESS.md')),
      readText(path.join(dir, 'advisor.jsonl'), 64 * 1024),
    ]);
    const advisor = advLog ? advisorUse(advLog) : null;
    const workM = root === 'jobs' ? await workMoved(dir) : null;
    if (brief === null && report === null && logM === null && !meta) return null;
    const title = (meta?.title ?? (brief ? /^#\s+(.+)$/m.exec(brief)?.[1] : null) ?? name).trim().slice(0, 160);
    const { engine, account } = meta ? { engine: meta.engine, account: meta.account } : engineOfAccount(acct);
    // the folder name by the broad words; the title and brief by what they ask for ("트레이딩 금지" is a constraint, not a lock)
    const locked = (isLockedMode(meta?.mode) ? `mode ${meta!.mode}` : null) ?? forbiddenReason(name) ?? forbiddenAsk(title, meta ? meta.brief : brief ? briefOnly(brief).slice(0, 4000) : null);
    const pids = await runPids(dir, meta, locked);
    const alive = pids.some((p) => p.alive);
    const st = report ? reportStatus(report) : { status: null, kind: 'none' as const };
    let limitHit = false;
    if (logM !== null && now() - logM < 14 * 24 * 3600_000) {
      const t = await tailOf(path.join(dir, 'run.log'), 64 * 1024);
      limitHit = LIMIT_RE.test(t);
    }
    const startMs = meta ? Date.parse(meta.startedAt) : briefM ?? dirM;
    // No final STATUS yet and the log (or PROGRESS.md) still moving: a worker without a pid file is still on it.
    let moved = Math.max(logM ?? 0, progM ?? 0, workM ?? 0);
    // A report left from an earlier run is not this run's last word (a hub rerun starts after it).
    const reported = (st.kind === 'done' || st.kind === 'blocked' || st.kind === 'partial') && !(meta && (reportM ?? 0) < (startMs ?? 0));
    // Alive, no report, and the folder's own files quiet: look deeper before calling it stalled — the worker may be
    // editing repo/ or wt/ (claude -p writes run.log only at the end; 2026-11-23 msg-usage-tokens read 「1시간째 그대로」
    // while it wrote code every few minutes), or only sleeping until a set time (soh-night-1124: `sleep` to 02:30).
    let waitUntil: number | null = null;
    let deepComplete = true;
    if (alive && !reported && now() - (moved || startMs || 0) >= RUN_FRESH_MS) {
      const deep = await deepMoved(dir).catch(() => ({ ms: null, complete: false }));
      const deepCwd = meta && !inside(meta.cwd, dir) && meta.cwd !== home && !isMainCheckout(meta.cwd, home)
        ? await deepMoved(meta.cwd).catch(() => ({ ms: null, complete: false })) : { ms: null, complete: true };
      deepComplete = deep.complete && deepCwd.complete;
      // a mtime ahead of the clock is somebody's touch, not work
      moved = Math.max(moved, ...[deep.ms, deepCwd.ms].map((x) => (x && x <= now() + 60_000 ? x : 0)));
      if (now() - (moved || startMs || 0) >= RUN_FRESH_MS) {
        const roots = pids.filter((p) => p.alive).map((p) => p.pid);
        waitUntil = scheduledWake(roots, await procRows(), now());
      }
    }
    const movedMs = moved || startMs || 0;
    const live = alive && !reported && ((movedMs > 0 && now() - movedMs < RUN_FRESH_MS) || waitUntil !== null);
    const stalled = alive && !live ? (reported ? 'reported' as const : 'quiet' as const) : null;
    const working = live || (st.kind === 'none' && moved > 0 && now() - moved < WORKING_FRESH_MS);
    const endMs = working ? null : (reportM ?? logM ?? null);
    const updated = Math.max(logM ?? 0, reportM ?? 0, briefM ?? 0, dirM ?? 0, progM ?? 0);
    const source: RunSource = root === 'wt' ? 'worktree' : root === 'design' ? 'design' : meta ? 'msg' : 'grok';
    return {
      id: `${root}:${name}`, root, name, path: tilde(home, dir), title, mode: meta?.mode ?? null, engine, account,
      launchedByMsg: !!meta, pids, alive,
      startedAt: startMs ? new Date(startMs).toISOString() : null,
      endedAt: endMs ? new Date(endMs).toISOString() : null,
      elapsedMs: startMs ? Math.max(0, (endMs ?? now()) - startMs) : null,
      status: st.status, statusKind: st.kind, limitHit, hasReport: report !== null, hasLog: logM !== null, locked,
      cwd: meta ? tilde(home, meta.cwd) : null,
      updatedAt: new Date(updated || now()).toISOString(),
      source, bot: null, working, live, stalled, movedAt: movedMs ? new Date(movedMs).toISOString() : null,
      ...(waitUntil !== null ? { waitUntil: new Date(waitUntil).toISOString() } : {}),
      ...(stalled === 'quiet' && !deepComplete ? { quietUnsure: true } : {}),
      reason: st.kind === 'blocked' || st.kind === 'partial' ? (() => { const t = statusReason(st.status); return t ? redact(t, secrets) : null; })() : null,
      summary: report ? (() => { const t = reportSummary(report); return t ? redact(t, secrets) : null; })() : null,
      loop: meta?.loop ?? null,
      ...(advisor ? { advisor } : {}),
    };
  }

  async function firstBrief(dir: string): Promise<string | null> {
    try {
      const n = (await fs.readdir(dir)).filter((x) => /^BRIEF[\w-]*\.md$/.test(x)).sort()[0];
      return n ? readText(path.join(dir, n), 16 * 1024) : null;
    } catch { return null; }
  }

  async function tailOf(file: string, bytes: number): Promise<string> {
    try {
      const fh = await fs.open(file, 'r');
      try {
        const st = await fh.stat();
        const start = Math.max(0, st.size - bytes);
        const buf = Buffer.alloc(st.size - start);
        await fh.read(buf, 0, buf.length, start);
        return buf.toString('utf8');
      } finally { await fh.close(); }
    } catch { return ''; }
  }

  const listReuseMs = deps.listReuseMs ?? deps.scanTtlMs ?? 0;
  let scanning: Promise<RunItem[]> | null = null;
  let scanned: { at: number; items: RunItem[] } | null = null;
  const forgetScan = () => { scanning = null; scanned = null; };
  async function scanAll(): Promise<RunItem[]> {
    // 한 번에 SCAN_CONCURRENCY 폴더만 읽는다 — 1,200여 개를 한꺼번에 열면 파일 핸들 1만 개 넘게 잡혀 서버가 멈췄다(2026-11-16).
    const cands = await candidates();
    const out: (RunItem | null)[] = new Array(cands.length).fill(null);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, cands.length) }, async () => {
      while (next < cands.length) { const i = next++; const c = cands[i]!; out[i] = await runItem(c.root, c.name, c.dir).catch(() => null); }
    }));
    const found = out.filter((x): x is RunItem => !!x);
    const lines = await readActivity({ root: deps.msgRoot ?? path.join(home, '.msg'), home, now: now() }).catch(() => []);
    const marks = await readMarks(deps.msgRoot ?? path.join(home, '.msg'));
    const items = mergeActivity(found, lines, { now: now(), secrets }).map((r) => { const m = marks.runs[r.id]; return m ? { ...r, autopilot: { note: m.note, hide: m.hide } } : r; });
    items.sort((a, b) => Number(!!b.working) - Number(!!a.working) || Number(b.alive) - Number(a.alive) || b.updatedAt.localeCompare(a.updatedAt));
    return items;
  }

  async function candidates(): Promise<{ root: RunRoot; name: string; dir: string }[]> {
    const out: { root: RunRoot; name: string; dir: string }[] = [];
    const dirs = async (d: string) => { try { return (await fs.readdir(d, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
    for (const n of await dirs(jobsDir)) if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(n)) out.push({ root: 'jobs', name: n, dir: path.join(jobsDir, n) });
    for (const n of await dirs(home)) {
      if (/^ai-msg-[A-Za-z0-9._-]{1,100}$/.test(n)) out.push({ root: 'wt', name: n, dir: path.join(home, n) });
      if (n === 'msg-hub-design') out.push({ root: 'design', name: n, dir: path.join(home, n) });
    }
    return out;
  }

  async function launch(o: { mode: string; engine: EngineId; model?: ClaudeModel; brief: string; title: string; cwd: string; rerunOf?: string; /** Claude accounts this launch must not use (a retry after a run died on one) */ exclude?: string[]; nextOf?: string; loop?: RunLoop; beforeStart?: BeforeStart }): Promise<{ run: RunItem; jobDir: string }> {
    const date = kstDate(now());
    const slug = slugify(o.title);
    await fs.mkdir(jobsDir, { recursive: true });
    let jobDir = '';
    for (let i = 1; i < 100; i++) {
      const cand = path.join(jobsDir, `${date}-${slug}${i > 1 ? `-${i}` : ''}`);
      try { await fs.mkdir(cand); jobDir = cand; break; } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
    }
    if (!jobDir) throw new JobError(409, '작업 폴더 이름을 정하지 못했습니다');
    let cwd = o.cwd || jobDir;
    let worktree: JobWorktree | undefined;
    // a code job never works in the ~/ai-msg main checkout: it gets its own worktree + branch cut from main
    if (isMainCheckout(cwd, home)) {
      try { worktree = (deps.makeWorktree ? await deps.makeWorktree({ jobDir }) : (await hasMainRepo(home)) ? await createJobWorktree({ home, jobDir }) : null) ?? undefined; }
      catch (err) { throw new JobError(409, `작업 전용 폴더(git worktree)를 만들지 못했습니다 — 메인 체크아웃에서는 시작하지 않아요 (${(err as Error).message.split('\n')[0]!.slice(0, 120)})`); }
      if (worktree) cwd = worktree.path;
    }
    const evidenceSource = o.loop?.fix ? o.loop.from : o.rerunOf;
    if (evidenceSource) await importJobEvidence(resolveRun(evidenceSource).dir, jobDir);
    const heading = /^#\s/m.test(o.brief) ? '' : `# ${o.title}\n\n`;
    const advisor = advisorMode(deps.env ?? process.env);
    await fs.writeFile(path.join(jobDir, 'BRIEF.md'), advisorHeader(advisor) + heading + o.brief.trim() + '\n' + rulesFooter(jobDir, cwd, home, o.brief, advisor), { mode: 0o644 });
    let account: string = o.engine;
    let model: ClaudeModel | undefined;
    let modelNote: string | null = null;
    const env = jobEnv(deps.env ?? process.env);
    env.PATH = jobPath(env.PATH, home);
    env.MSG_JOB_DIR = jobDir;
    env.MSG_ADVISOR = advisor;
    if (advisor !== 'fable') env.ADVISOR_MODEL = advisor;
    if (o.engine === 'claude') {
      const acct = usableAccount(await pickClaude(o.exclude?.length ? { exclude: o.exclude } : {}), o.exclude?.length ? { exclude: o.exclude } : {});
      if (!acct) throw new JobError(409, `쓸 수 있는 Claude 계정이 없습니다 (제외: ${[...retiredClaude(), ...(o.exclude ?? [])].join(', ')})`);
      account = acct;
      env.CLAUDE_CONFIG_DIR = path.join(home, CLAUDE_ACCOUNTS[acct]);
      // the model asked for, else the one the brief names (`-m fable`), else Sonnet; a named Fable on a seat whose Fable
      // is spent → Opus on the same seat (engines.seatModel)
      const wanted = o.model ?? explicitModel(o.brief) ?? DEFAULT_HUB_MODEL;
      // 조언자 방식: Fable only advises — a job that asks for Fable writes its code on Opus
      if (wanted === 'fable' && advisor !== 'none') { model = 'opus'; modelNote = 'Fable 은 조언만 → 실행 Opus'; }
      else ({ model, note: modelNote } = seatModel(wanted, await fablePct(acct).catch(() => null)));
    }
    await fs.writeFile(path.join(jobDir, 'account.txt'), account + '\n');
    // the caller's last word before the worker exists (the loop's 작업 전 검사). Awaited, so it ends before the worker starts;
    // it may not stop the launch.
    if (o.beforeStart) await o.beforeStart(jobDir).catch(() => undefined);
    const pid = await spawnDetached(engineArgv(home, o.engine, agentPrompt(jobDir, cwd), model), { cwd, env, logFile: path.join(jobDir, 'run.log') });
    const info = await proc(pid);
    const meta: MsgJobMeta = { launchedBy: 'msg', engine: o.engine, account, mode: o.mode, title: o.title, cwd, brief: o.brief.trim(), pid, procStart: info?.startTime ?? null, startedAt: new Date(now()).toISOString(), ...(model ? { model } : {}), ...(modelNote ? { modelNote } : {}), advisor, ...(o.rerunOf ? { rerunOf: o.rerunOf } : {}), ...(o.nextOf ? { nextOf: o.nextOf } : {}), ...(o.loop ? { loop: o.loop } : {}), ...(worktree ? { worktree } : {}) };
    await fs.writeFile(path.join(jobDir, 'msg-job.json'), JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 });
    await fs.writeFile(path.join(jobDir, 'pid.txt'), `${pid}\n`);
    const run = await runItem('jobs', path.basename(jobDir), jobDir);
    forgetScan();
    return { run: run!, jobDir };
  }

  function checkBrief(mode: string, title: string, brief: string, research = false): void {
    if (isLockedMode(mode) && !(research && isResearchMode(mode))) throw new JobError(403, `${LOCKED_LABEL} · mode ${mode}`);
    // only a clause that asks for a trading control refuses the brief; one that forbids it is kept as a constraint
    const why = forbiddenAsk(title, brief);
    if (why) throw new JobError(403, `${LOCKED_LABEL} · 트레이딩 제어로 보이는 내용 (${why})`);
    if (hasSecret(title) || hasSecret(brief)) throw new JobError(422, '비밀값처럼 보이는 문자열이 있습니다 — 빼고 다시 보내세요');
  }

  function resolveCwd(mode: string, cwd: string | undefined): string {
    const raw = (cwd ?? '').trim();
    if (!raw) { const d = MODE_CWD[mode]; return d ? path.join(home, d) : ''; }
    const abs = raw.startsWith('~/') ? path.join(home, raw.slice(2)) : raw === '~' ? home : path.resolve(raw);
    const why = forbiddenDir(home, abs);
    if (why) throw new JobError(403, `이 폴더에서는 시작할 수 없습니다 (${why})`);
    return abs;
  }

  return {
    defaultCwd: (mode: string): string | null => (MODE_CWD[mode] ? `~/${MODE_CWD[mode]}` : null),
    async list(limit = 80): Promise<RunItem[]> {
      // 동시에 들어온 요청(상태 · 실행 목록 · 탭 다음 할 일 · 자동 루프)은 진행 중인 훑기 하나를 같이 기다린다.
      // 예전엔 요청마다 작업 폴더 1,200여 개를 따로 훑어서, 브라우저 몇 개가 20초마다 물으면 훑기가 쌓여 응답이 1분 넘게 멈췄다(2026-11-16).
      // 끝난 결과도 listReuseMs 동안은 다시 쓴다 — 순서대로 오는 요청이 매번 2~3초씩 다시 훑지 않게. 새 작업을 띄우면 바로 버린다.
      if (scanned && performance.now() - scanned.at < listReuseMs) return scanned.items.slice(0, limit);
      if (!scanning) {
        const p = scanAll();
        scanning = p;
        void p.then((items) => { if (scanning === p) scanned = { at: performance.now(), items }; }, () => undefined).finally(() => { if (scanning === p) scanning = null; });
      }
      return (await scanning).slice(0, limit);
    },
    async get(id: string): Promise<RunItem> {
      const r = resolveRun(id);
      const it = await runItem(r.root, r.name, r.dir);
      if (!it) throw new JobError(404, '실행을 찾을 수 없습니다');
      return it;
    },
    /** 진행 단계: the plan checklist and the job's own commits (nothing for a job without a branch of its own). */
    async steps(id: string): Promise<RunSteps> {
      const r = resolveRun(id);
      const it = await this.get(id);
      if (it.locked) throw new JobError(403, `${LOCKED_LABEL} · ${it.locked}`);
      const meta = await readMeta(r.dir);
      const brief = meta?.brief ?? briefOnly((await readText(path.join(r.dir, 'BRIEF.md'), 64 * 1024)) ?? '');
      return readSteps({ worktree: meta?.worktree ?? null, jobDir: r.dir, brief, finished: !it.alive && it.statusKind === 'done' });
    },
    /** 이 단계로 되돌리기: one new revert commit on the job's own branch (job-steps.ts). Never while the worker runs. */
    async revertTo(id: string, step: number): Promise<{ head: string; undone: number; label: string }> {
      const r = resolveRun(id);
      const it = await this.get(id);
      if (it.locked) throw new JobError(403, `${LOCKED_LABEL} · ${it.locked}`);
      if (it.alive) throw new JobError(409, '작업이 아직 돌고 있어요 — 끝난 뒤에 되돌릴 수 있어요');
      const meta = await readMeta(r.dir);
      if (!meta?.worktree) throw new JobError(404, '이 작업은 단계별 기록이 없어요');
      const cp = (await readSteps({ worktree: meta.worktree, jobDir: r.dir, brief: '', finished: true })).checkpoints.find((c) => c.n === step);
      if (!cp) throw new JobError(404, '이 작업에 없는 단계예요');
      const label = `${cp.n}단계 ${cp.subject}`;
      try { return { ...(await revertToStep({ worktree: meta.worktree, sha: cp.sha, label })), label }; }
      catch (err) { if (err instanceof StepsError) throw new JobError(err.status, err.message); throw err; }
    },
    /** run.log's last `bytes`, or REPORT.md — both with secrets masked. */
    async read(id: string, what: 'log' | 'report' | 'brief'): Promise<{ text: string; truncated: boolean }> {
      const r = resolveRun(id);
      if (what === 'log') {
        const t = await tailOf(path.join(r.dir, 'run.log'), 48 * 1024);
        const st = await fs.stat(path.join(r.dir, 'run.log')).catch(() => null);
        if (!st) throw new JobError(404, 'run.log 이 없습니다');
        return { text: redact(t, secrets), truncated: st.size > 48 * 1024 };
      }
      const t = what === 'report' ? await readText(await reportPathOf(r.dir), 256 * 1024) : (await readText(path.join(r.dir, 'BRIEF.md'), 64 * 1024)) ?? (await firstBrief(r.dir));
      if (t === null) throw new JobError(404, `${what === 'report' ? 'REPORT.md' : 'BRIEF.md'} 가 없습니다`);
      return { text: redact(t, secrets), truncated: t.length >= 256 * 1024 };
    },
    /** `research`: a read-only research job a locked tab may start (guard.ts RESEARCH_MODES); trading words still refuse it. */
    async create(o: { mode: string; engine: EngineId; model?: ClaudeModel; brief: string; title?: string; cwd?: string; nextOf?: string; loop?: RunLoop; research?: boolean; /** pre-flight: refuse (409) a job that would work in the ~/ai-msg main checkout; without it the brief only carries a warning */ worktreeOnly?: boolean; beforeStart?: BeforeStart }): Promise<{ run: RunItem; jobDir: string }> {
      const brief = o.brief.trim();
      if (!brief) throw new JobError(400, '할 일을 적어 주세요');
      if (brief.length > MAX_BRIEF) throw new JobError(413, '브리프가 너무 깁니다');
      const title = (o.title?.trim() || brief.split('\n').find((l) => l.trim())!.replace(/^#+\s*/, '')).slice(0, 120);
      checkBrief(o.mode, title, brief, o.research === true);
      const cwd = resolveCwd(o.mode, o.cwd);
      if (o.worktreeOnly && isMainCheckout(cwd, home)) throw new JobError(409, '작업 폴더가 ~/ai-msg 메인 체크아웃입니다 — 새 git worktree 를 만들어 그 폴더로 보내세요');
      if (cwd) { const st = await fs.stat(cwd).catch(() => null); if (!st?.isDirectory()) throw new JobError(400, '작업 폴더가 없습니다'); }
      const res = await launch({ mode: o.mode, engine: o.engine, ...(o.model ? { model: o.model } : {}), brief, title, cwd, ...(o.nextOf ? { nextOf: o.nextOf } : {}), ...(o.loop ? { loop: o.loop } : {}), ...(o.beforeStart ? { beforeStart: o.beforeStart } : {}) });
      return { ...res, jobDir: tilde(home, res.jobDir) };
    },
    /** 다음 작업: the next brief drafted from the run's REPORT.md (next.ts). Its folder: where the run worked, unless that was its own job folder. */
    async nextDraft(id: string): Promise<NextDraft> {
      const r = resolveRun(id);
      const it = await this.get(id);
      if (it.locked) throw new JobError(403, `${LOCKED_LABEL} · ${it.locked}`);
      const [report, briefT, meta] = await Promise.all([readText(await reportPathOf(r.dir), 256 * 1024), readText(path.join(r.dir, 'BRIEF.md'), 64 * 1024).then(async (t) => t ?? (await firstBrief(r.dir))), readMeta(r.dir)]);
      if (report === null && it.statusKind !== 'blocked') throw new JobError(404, 'REPORT.md 가 없습니다');
      const cwd = r.root === 'wt' ? r.dir : meta ? (path.resolve(meta.cwd) === path.resolve(r.dir) ? null : meta.cwd) : null;
      // the lessons for this run's next step: its own and its chain's last run's always, the rest when they relate to it
      const lessons = deps.lessons ? await deps.lessons({ title: it.title, text: [stripLessons(briefOnly(briefT ?? '')), report ?? ''].join('\n').slice(0, 8000), cwd, runs: [it.id, ...(it.loop?.from ? [it.loop.from] : [])] }).catch(() => '') : '';
      const draft = draftNext({ run: { ...it, cwd: cwd ? tilde(home, cwd) : null }, report: report === null ? null : redact(report, secrets), brief: briefT === null ? null : redact(briefT, secrets), lessons: redact(lessons, secrets) });
      if (!deps.route) return draft;
      const route = await deps.route({ title: draft.title, text: draft.items.join('\n'), cwd: draft.cwd, statusKind: it.statusKind }).catch(() => null);
      return route ? { ...draft, route } : draft;
    },
    async stop(id: string, pid: number): Promise<RunItem> {
      const it = await this.get(id);
      const p = it.pids.find((x) => x.pid === pid);
      if (!p) throw new JobError(404, '이 작업에 기록된 PID 가 아닙니다');
      if (!p.stoppable) throw new JobError(403, `멈출 수 없습니다 · ${p.why ?? ''}`);
      try { kill(pid, 'SIGTERM'); } catch (err) { throw new JobError(409, `신호를 보내지 못했습니다 (${(err as NodeJS.ErrnoException).code ?? 'error'})`); }
      forgetScan();
      return it;
    },
    /** Run the same brief again. `o.note` is appended (an autopilot RESUME note), `o.model` picks the Claude model, `o.exclude` keeps accounts out. */
    async rerun(id: string, engine: EngineId, o: { model?: ClaudeModel; note?: string; exclude?: string[] } = {}): Promise<{ run: RunItem; jobDir: string }> {
      const r = resolveRun(id);
      const it = await this.get(id);
      if (it.locked) throw new JobError(403, `${LOCKED_LABEL} · ${it.locked}`);
      if (it.alive) throw new JobError(409, '아직 실행 중입니다 — 먼저 멈추세요');
      const meta = await readMeta(r.dir);
      const raw = meta?.brief ?? briefOnly((await readText(path.join(r.dir, 'BRIEF.md'), 64 * 1024)) ?? (await firstBrief(r.dir)) ?? '');
      if (!raw.trim()) throw new JobError(404, 'BRIEF.md 가 없습니다');
      const mode = meta?.mode ?? 'msg';
      checkBrief(mode, it.title, raw);
      // a job that had its own worktree reruns in a new one (cut from main), never inside the old branch
      const cwd = meta?.worktree ? path.join(home, 'ai-msg') : meta ? meta.cwd : r.dir;
      if (forbiddenDir(home, cwd)) throw new JobError(403, '이 폴더에서는 다시 실행할 수 없습니다');
      const note = o.note?.trim() ?? '';
      if (note) checkBrief(mode, it.title, note);
      const res = await launch({ mode, engine, ...(o.model ? { model: o.model } : {}), ...(o.exclude?.length ? { exclude: o.exclude } : {}), brief: note ? `${raw.trim()}\n\n${note}` : raw, title: it.title, cwd, rerunOf: id });
      return { ...res, jobDir: tilde(home, res.jobDir) };
    },
  };
}

export type JobsService = ReturnType<typeof createJobs>;

/* ───────── 봇에게: a task file in the bot's queue (no outbound message) ───────── */

export function createBotTasks(o: { root: string; now?: () => number }) {
  const now = o.now ?? Date.now;
  const dir = path.join(o.root, 'tasks');
  return {
    async bots(): Promise<string[]> {
      let have: string[] = [];
      try { have = (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && BOT_RE.test(e.name)).map((e) => e.name); } catch { /* none yet */ }
      return [...new Set([...have, ...Object.values(MODE_BOT)])].filter((b) => !forbiddenReason(b)).sort();
    },
    async file(t: { bot: string; mode: string; text: string; by: string }): Promise<{ id: string; file: string }> {
      if (!BOT_RE.test(t.bot)) throw new JobError(400, '봇 이름은 영문 소문자·숫자·- 로 적어 주세요');
      if (isLockedMode(t.mode)) throw new JobError(403, `${LOCKED_LABEL} · mode ${t.mode}`);
      const text = t.text.trim();
      if (!text) throw new JobError(400, '할 일을 적어 주세요');
      if (text.length > MAX_BRIEF) throw new JobError(413, '내용이 너무 깁니다');
      const why = forbiddenReason(t.bot, text);
      if (why) throw new JobError(403, `${LOCKED_LABEL} · 트레이딩 제어로 보이는 내용 (${why})`);
      if (hasSecret(text)) throw new JobError(422, '비밀값처럼 보이는 문자열이 있습니다 — 빼고 다시 보내세요');
      const q = path.join(dir, t.bot);
      await fs.mkdir(q, { recursive: true, mode: 0o700 });
      const ts = new Date(now()).toISOString();
      const id = `${ts.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${slugify(text.split('\n')[0]!)}`;
      const body = { id, bot: t.bot, mode: t.mode, text, createdAt: ts, by: t.by, status: 'queued' };
      const tmp = path.join(q, `.${id}.tmp`);
      await fs.writeFile(tmp, JSON.stringify(body, null, 2) + '\n', { mode: 0o600 });
      await fs.rename(tmp, path.join(q, `${id}.json`));
      return { id, file: `~/.msg/tasks/${t.bot}/${id}.json` };
    },
  };
}
