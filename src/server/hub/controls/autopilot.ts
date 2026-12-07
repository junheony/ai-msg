// msg-autopilot — the jobs nobody needs to look at, handled by a timer (scripts/msg-autopilot.ts, every 10 minutes).
//
// One tick, in order:
//   1. leftover  a job that reported but still has processes: SIGTERM the ones its own pid file proves it started
//   2. stalled   alive, no REPORT, nothing written for 60+ min: stop it and run the same brief again with a RESUME note
//                (at most 2 tries per chain; the same failure twice → BLOCKED with the reason written down)
//   3. ship      an ai-msg worktree branch whose job said DONE and main lacks: rebase → npm test → npm run typecheck → npm run build →
//                ff-merge main → build + build:server → restart ai-msg.service (the owner's standing MSG merge
//                approval). Any other repo: one approval request, never a merge.
//   4. blocked   read why; what an agent can fix (build, test, env, timer, conflict) gets one fix job through the
//                router; money, keys, live trading, deletion, public release and the owner's calls stay with the owner.
//                A branch whose ship was blocked gets one fix job within 24 hours (more only after those 24 hours, and
//                never past AP_MAX_TRIES): the job's brief carries the failing test files and names, not a log tail.
//                Fixes are counted by the original job (its root: the loop's chain root, or the run the first fix was
//                for): at most AP_MAX_TRIES (the loop's own 수정 runs count too), then one 정하실 일 card for the root and
//                no more fix jobs. A run that waits on a pending approval, or says the owner must decide, goes to the
//                owner at once (no fix job). Older blocked runs of one root fold into the newest (hidden from 새는 곳).
//   5. marks     replaced/fixed runs leave 새는 곳, merges it is shipping leave 정하실 일 (autopilot-marks.ts)
//   tidy         before ship: a 정하실 일 card whose branch/commit is on main or whose job is DONE goes to superseded/
//                (approvals-tidy.ts; state only, restorable). Metrics: ~/.msg/autopilot/metrics.json (24h merges, the 운영 고리).
//                A class the autopilot already logged for an item with the same reason is not logged again (`seen`).
//
// Caps: 12–24 launches a day (execCap: more when the Claude accounts have room), 4 of its own jobs alive at once.
// Kill switch: ~/.msg-autopilot.stop (checked first).
// Never: push, rm, keys, ledgers, a trading/locked job (guard.ts decides), service units, the protected ports.
import { createDeployQueue, type DeployQueue } from './deployQueue';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AUTO_BY, gitMerged, gitOf, keyOf, type ApprovalItem, type ApprovalsService } from './approvals';
import { readHeld } from './approvals-held';
import { readAutoApprove } from './auto-approve-config';
import { autoApproveOf } from '../../../shared/auto-approve';
import { heldMergeBranch } from '../../../shared/owner-share';
import { liveCommitFacts, tidyVerdicts, type TidyFacts } from './approvals-tidy';
import { readMarks, writeMarks, type AutopilotMarks } from './autopilot-marks';
import { holdMark, readHold, readReleased } from './autopilot-hold';
import { gitMergeFact, workTreeOf } from './boss';
import { DEFAULT_HUB_MODEL, explicitModel, scanOpenAiLimit, type ClaudeModel, type EngineId } from './engines';
import { createSeatQueue, liveSeats, overflowEngine, SEAT_PRIO_LABEL, seatPrio, type SeatPrio, type SeatQueue } from './seats';
import { forbiddenProcess, forbiddenReason, hasSecret, isLockedMode, PROTECTED_PORTS, redact } from './guard';
import { resumeBrief, resumeVerdict, restoreBrief, waitIds } from './approved-resume';
import { procInfo, rulesFooter, type JobsService, type ProcInfo, type RunItem } from './jobs';
import { execCap, kstDay, type Pick } from './loop';
import { failureKey } from './next';
import { launchFor, type RouteInput, type RouteVerdict } from './router';
import { shipHold } from './verify';
import { CHECKOUT_STALE_KEY, checkoutCard, checkoutStep, lookCheckout, type CheckoutStaleState } from './checkout-stale';
import { briefSections } from './brief-template';

/** Launches a day when the Claude accounts are tight; AP_DAILY_MAX when they have room (execCap). */
export const AP_DAILY_CAP = 12;
export const AP_DAILY_MAX = 24;
export const AP_ALIVE_CAP = 4;
/** No launch while this many headless Claude workers already run on the box (seats are shared with everyone). */
export const AP_BOX_CAP = 10;
export const AP_MAX_TRIES = 2;
export const STALL_MS = 60 * 60_000;
/** A worker still alive this long after its REPORT is a leftover, not a worker finishing up. */
export const REPORTED_GRACE_MS = 30 * 60_000;
export const BLOCKED_DAYS = 3;
/** A pid file's process must have started this close to the file's write (the job wrote it when it started it). */
export const PIDFILE_BEFORE_MS = 15 * 60_000;
export const PIDFILE_AFTER_MS = 60_000;
/** A run that ended with no report: retried once (another Claude account) after this quiet, never past this age. */
export const DEAD_GRACE_MS = 20 * 60_000;
export const DEAD_MAX_AGE_MS = 36 * 3600_000;
/** At most this many dead-run retries a day, and none while the account it would run on is past this weekly use (%). */
export const AP_DEAD_DAILY = 4;
export const DEAD_WEEKLY_MAX = 85;

export interface ShipEvent { at: string; branch: string; head: string; result: 'merged' | 'blocked'; why: string }

export type ApClass = 'running' | 'stalled' | 'done-unshipped' | 'blocked' | 'leftover' | 'done' | 'locked' | 'other';

export interface ApAction {
  /** 항목: the run, branch or approval. */
  item: string;
  cls: ApClass | 'approval';
  /** 조치 */
  act: string;
  /** 결과 */
  result: string;
  /** false = it did not go through (blocked, refused, deferred). */
  ok: boolean;
}

export interface ApState {
  day: string;
  dispatches: number;
  /** stall chains by their first run id */
  chains: Record<string, { tries: number; keys: string[]; blocked?: string }>;
  /** resumed run id → its chain's first run id */
  resumeOf: Record<string, string>;
  /** subject (run id, or `branch:<name>@<head>`) → the fix job launched for it */
  fixes: Record<string, { run: string; at: string }>;
  /** ai-msg branch → last ship attempt */
  ship: Record<string, { head: string; main: string; result: 'merged' | 'blocked'; why: string; at: string; /** failing test files › names, when the tests were why */ failed?: string[] }>;
  /** Every real ship result of the last 7 days (a noop is not one): the 24h auto-merge count reads this. */
  events: ShipEvent[];
  /** `<cls>:<item>` → the reason last logged for it: the same reason is not logged again while it holds. */
  seen: Record<string, { sig: string; at: string }>;
  /** `<repo>:<branch>` → approval id filed for it */
  filed: Record<string, string>;
  /** blocked run id → the 승인 대기 card(s) it waited on and what became of them: the 이어서 job (once) or the lesson of a no */
  resumed: Record<string, { cards: string[]; status: 'approved' | 'rejected'; run?: string; at: string }>;
  /** `<run id>:<pid>` → when it was stopped */
  killed: Record<string, string>;
  /** Today's launch cap (execCap at the last tick). */
  cap?: number;
  /** 자동 승인: card id → the job that carries it out (none when its blocked job resumes it), once each; `done` once its result is on the card. */
  auto?: Record<string, { run?: string; at: string; done?: boolean }>;
  /** Dead runs (ended, no report) by their chain's first run id: the one retry and, if that died too, the 확인 필요 card. */
  dead?: Record<string, DeadRecord>;
  /** Today's (KST) results by stage: what stages.json shows. */
  stages?: Record<string, { ok: number; held: number }>;
  checkout?: CheckoutStaleState;
}

export interface DeadRecord { cause: DeadCause; runs: string[]; retriedAt?: string; retry?: string; account?: string; card?: string; at: string }

const emptyState = (day: string): ApState => ({ day, dispatches: 0, chains: {}, resumeOf: {}, fixes: {}, ship: {}, events: [], seen: {}, filed: {}, resumed: {}, killed: {} });

/* ───────── pure rules (tested) ───────── */

/** `brawl-resume-1109`, `brawl-resume-1109b` … `1109f`: one chain of attempts. */
export const chainBase = (name: string) => name.replace(/(\d)[a-z]$/, '$1');

const endMs = (r: RunItem) => Date.parse(r.endedAt ?? r.updatedAt);

/** A blocked run some later run of the same chain (or title) finished: its blocker is history. */
export function supersededBy(r: RunItem, runs: RunItem[]): RunItem | null {
  if (r.root !== 'jobs') return null;
  const t = endMs(r);
  // the same second counts: a coordinator often writes the replacing report together with the old one
  return runs.find((x) => x !== r && x.root === 'jobs' && x.statusKind === 'done' && endMs(x) >= t - 60_000
    && (chainBase(x.name) === chainBase(r.name) || x.title === r.title)) ?? null;
}

export function classify(r: RunItem, now: number): ApClass {
  if (r.locked) return 'locked';
  const reported = r.hasReport && (r.statusKind === 'done' || r.statusKind === 'blocked' || r.statusKind === 'partial');
  if (reported && r.alive) return 'leftover';
  if (r.alive && !reported && r.stalled === 'quiet' && r.movedAt && now - Date.parse(r.movedAt) >= STALL_MS) return 'stalled';
  if (r.alive || r.working) return 'running';
  if (r.statusKind === 'blocked' || r.statusKind === 'partial') return 'blocked';
  if (r.statusKind === 'done') return 'done';
  return 'other';
}

/** Why a run ended with no report, from its run.log tail: a usage limit, a timeout, a login problem, or unknown. */
export type DeadCause = 'limit' | 'timeout' | 'auth' | 'unknown';
export function deadCause(log: string): DeadCause {
  const t = log.slice(-6000);
  if (/usage limit|rate[\s_-]?limit|limit reached|hit your limit|429|overloaded|quota|한도/i.test(t)) return 'limit';
  if (/timed? ?out|timeout|ETIMEDOUT|SIGTERM|killed|시간 초과/i.test(t)) return 'timeout';
  if (/401|unauthori[sz]ed|invalid api key|oauth|log ?in|credentials?|인증/i.test(t)) return 'auth';
  return 'unknown';
}
export const DEAD_CAUSE_LABEL: Record<DeadCause, string> = { limit: '사용 한도', timeout: '시간 초과·종료 신호', auth: '로그인·인증', unknown: '원인 미상' };

/** An MSG-launched job (not the loop's: msg-loop settles its own) that ended with no report, 20 min to 36 h ago. */
export function deadRun(r: RunItem, now: number): boolean {
  if (r.root !== 'jobs' || !r.launchedByMsg || r.loop || r.locked || r.alive || r.working || r.hasReport || r.statusKind !== 'none') return false;
  const end = Date.parse(r.endedAt ?? r.movedAt ?? r.updatedAt);
  return Number.isFinite(end) && now - end >= DEAD_GRACE_MS && now - end <= DEAD_MAX_AGE_MS;
}

/** Launches kept for repairs (stalled/dead resumes, fix jobs): new work (자동 처리 of approved cards) stops this short of the cap. */
export const repairReserve = (cap: number) => Math.max(4, Math.floor(cap / 4));
/**
 * The last launches of the day are for picking up work already paid for (a stalled or dead run resumed): fix jobs stop
 * this short of the cap. 2026-11-23: 15 자동 처리 + 9 fix/이어서 jobs used all 24 by 10:40 KST, and a run seen stalled at
 * 16:48 waited for midnight with 「하루 한도 24회 다 씀」.
 */
export const RESUME_RESERVE = 2;
/** `new` = 자동 처리 of an approved card; `repair` = a fix job or an 이어서 job; `resume` = a stalled/dead run picked up again. */
export type CapKind = 'new' | 'repair' | 'resume';
export function capReason(kind: CapKind, dispatches: number, cap: number): string | null {
  if (dispatches >= cap) return `하루 한도 ${cap}회 다 씀`;
  if (kind === 'new' && dispatches >= cap - repairReserve(cap)) return `하루 한도 ${cap}회 중 ${repairReserve(cap)}회는 수리·재시도 몫`;
  if (kind === 'repair' && dispatches >= cap - RESUME_RESERVE) return `하루 한도 ${cap}회 중 마지막 ${RESUME_RESERVE}회는 멈춘 작업 재개 몫`;
  return null;
}
/** When the day's cap starts again: the next 00:00 KST (ISO). */
export const nextKstMidnight = (nowMs: number): string => new Date(Math.floor((nowMs + 9 * 3600_000) / 86400_000 + 1) * 86400_000 - 9 * 3600_000).toISOString();

/** Retried dead runs today (KST day `day`). */
export const deadToday = (dead: Record<string, DeadRecord> | undefined, day: string) => Object.values(dead ?? {}).filter((x) => x.retriedAt && kstDay(Date.parse(x.retriedAt)) === day).length;

export function deadNote(o: { run: RunItem; cause: DeadCause; account: string | null; at: string }): string {
  return [
    '## RETRY (msg-autopilot)',
    `이전 실행 \`${o.run.path}\` 이 보고(REPORT.md) 없이 끝났습니다 (원인 추정: ${DEAD_CAUSE_LABEL[o.cause]}${o.account ? ` · 계정 ${o.account}` : ''}). 다른 계정으로 한 번만 다시 시도합니다 (${o.at.slice(0, 16).replace('T', ' ')} UTC).`,
    '그 폴더의 run.log·PROGRESS.md·작업 파일을 먼저 읽고, 이미 끝난 단계는 다시 하지 말고 남은 단계부터 이어서 하세요. 끝나면 REPORT.md 를 꼭 쓰세요.',
  ].join('\n');
}

/** The owner's: money, keys, live trading, deletion, public release, an account or a call only they can make. */
const OWNER_RE = /결제|구매|요금|가격|비용\s*승인|\$\d|api\s*key|키\s*(?:발급|교체|입력|필요)|시크릿|secret|토큰\s*(?:발급|필요|만료)|credential|라이브|실거래|live\s*trad|실계좌|삭제|delete|공개\s*(?:배포|출시)|public\s*release|스토어|store\s*submit|오너\s*(?:결정|확인|승인|판단)|owner\s*(?:decision|approval|call)|사람이\s*(?:직접|해야)|로그인|login|gh\s*auth|2fa|otp|계정|맥\s*화면|mac\b|코디네이터|업비트\s*문의|문의/i;
/** An agent's: the build, the tests, the environment, a timer, a conflict, a dependency that has since landed. */
const AGENT_RE = /빌드|build|테스트|test|vitest|tsc|타입\s*에러|type\s*error|lint|타이머|timer|systemd|환경|\benv\b|설치|install|모듈|module|의존|dependenc|충돌|conflict|rebase|경로|\bpath\b|ENOENT|EADDRINUSE|크래시|crash|에러|error|실패|fail|진행\s*중이|in\s*progress|기다리|대기|선행/i;

export function triage(text: string): 'owner' | 'agent' | 'unclear' {
  if (OWNER_RE.test(text)) return 'owner';
  if (AGENT_RE.test(text)) return 'agent';
  return 'unclear';
}

/** A REPORT that says the owner must decide, in the words the fix brief asks for (`오너: …`) or an approval it waits on. */
const OWNER_WAIT_RE = /(?:^|[\s(—-])오너\s*[:：]|오너\s*(?:결정|확인|승인|판단|몫)|승인\s*(?:대기|필요|요청)|사후\s*승인/;

/** A blocked run waits on the owner: its REPORT names a pending approval, or says so in words. */
export function ownerWait(text: string, pendingIds: string[]): { ids: string[]; owner: boolean } {
  const ids = pendingIds.filter((id) => id && text.includes(id));
  return { ids, owner: ids.length > 0 || OWNER_WAIT_RE.test(text) || triage(text) === 'owner' };
}

/** A REPORT that says no owner step is needed (`오너 조치 필요 없음`, `추가 승인 없이`, `새 승인 요청·대기 없음`). */
const NO_OWNER_RE = /오너\s*(?:조치|승인|결정|확인)\s*(?:(?:은|는|이|가)\s*)?(?:필요\s*(?:없|하지\s*않)|불필요)|추가\s*(?:오너\s*)?승인\s*없이|새\s*승인\s*(?:요청\s*[·,/]?\s*)?(?:대기\s*)?없음/;
/** …and that it only waits for another process to finish (a lock it holds, a merge scheduled after it). */
const WAITS_RE = /(?:끝나|종료|풀리|반환)[^\n]{0,40}(?:후|뒤|면)|기다리|대기\s*중|flock|잠금|\block\b/i;

/**
 * A blocked run that is only waiting on another live process (owner 2026-11-16 x-1116 chain: produce held a flock, the
 * automerge.sh it scheduled merges afterwards, and every 「오너 몫」 card was auto-approved into one more job that blocked
 * the same way). Its REPORT says no owner step is needed, names the PIDs, and one of them is still alive → wait: no card,
 * no fix job, until the process ends. A dead PID or no such words → null (the old path).
 */
export async function waitsOnLiveProcess(text: string, isAlive: (pid: number) => Promise<boolean>): Promise<number | null> {
  if (!NO_OWNER_RE.test(text) || !WAITS_RE.test(text)) return null;
  const pids = [...new Set([...text.matchAll(/\bPID\s*[:=]?\s*(\d{2,8})\b/gi)].map((m) => Number(m[1])))].slice(0, 8);
  for (const pid of pids) if (pid > 1 && await isAlive(pid).catch(() => false)) return pid;
  return null;
}

/** A run's title without the prefixes each fix adds (`자동 수리: `, `수정 2/2 — `), for the owner's card. */
/** An ai-msg merge card (msg-autopilot's 「머지 승인 필요」 or one naming an ai-msg checkout): the ship loop's, never a job's. */
export const shipsHere = (a: ApprovalItem): boolean => (a.from === 'msg-autopilot' && !!heldMergeBranch(a)) || /(?:^|\/)ai-msg(?:-[^/]+)?\/?$/.test(gitOf(a)?.repo ?? '');

/** The 이어서 brief for a card 자동 승인 approved: do what the card asks, within the safe kinds, and say how it went. */
export function autoBrief(a: { id: string; title: string; humanTitle?: string | null; detail: string }, label: string): string {
  return [
    `# 자동 처리: ${a.humanTitle || a.title}`.slice(0, 120), '',
    ...briefSections({
      goal: [`- 승인함 카드 \`${a.id}\` 가 요청한 일을 하고 결과를 한 줄로 남긴다 (오너가 2026-11-16 에 정한 자동 승인 규칙으로 msg-autopilot 이 승인함: ${label}).`],
      context: [`- 카드 제목: ${a.title}`.slice(0, 224), '- 카드 내용 (그대로):', redact(a.detail.slice(0, 1500)), '- 카드가 가리키는 작업 폴더·REPORT 를 먼저 읽는다.'],
      done: ['- 카드가 요청한 일만 한다. 이미 끝나 있으면 확인만 하고 끝낸다.', '- 재시작은 MSG 자신의 서비스(ai-msg, msg-*)만, 일반 재시작으로. 파일 정리는 옮기기(mv)만 한다.', '- REPORT.md 첫 줄은 한 줄 결과, 마지막 줄은 `STATUS: DONE|BLOCKED`.'],
      avoid: ['- 카드 밖의 일(돈이 오가는 일, 비밀 값, 지우기, 보호된 서비스·포트)이 필요하면 하지 않고 `STATUS: BLOCKED — 오너: <무엇을>` 으로 끝낸다.', '- push 금지. ai-msg 코드는 새 git worktree 브랜치에서만 (main 머지·재시작은 msg-autopilot 이 테스트 후).', '- rm 으로 파일 삭제 금지. 키·시크릿 출력 금지.'],
      check: ['- 머지라면 그 레포의 테스트·빌드를 돌려 통과할 때만 로컬 main 에 머지한다. 실패하면 머지하지 않고 BLOCKED.', '- 띄운 dev/preview 서버는 끝날 때 끄고 REPORT 에 `남긴 프로세스:` 를 적는다.'],
    }),
  ].join('\n').trimEnd();
}

export const plainTitle = (t: string) => t.replace(/^(?:\s*(?:자동 수리:|수정 \d+\/\d+ —|다음 작업 —)\s*)+/, '').trim() || t;

/**
 * The original job each run belongs to: a fix run → the subject it was sent for (st.fixes), followed back to the first;
 * that run's loop chain root if it has one; a branch fix → `branch:<name>` (every head of the branch is one root).
 */
export function fixRoots(fixes: ApState['fixes'], runs: RunItem[]): (id: string) => string {
  const parent = new Map<string, string>();
  for (const [subject, f] of Object.entries(fixes)) if (f.run !== subject) parent.set(f.run, subject);
  const byId = new Map(runs.map((r) => [r.id, r]));
  return (id: string) => {
    let cur = id;
    const seen = new Set<string>();
    while (parent.has(cur) && !seen.has(cur)) { seen.add(cur); cur = parent.get(cur)!; }
    if (cur.startsWith('branch:')) return cur.replace(/@[0-9a-f]+$/i, '');
    return byId.get(cur)?.loop?.root ?? byId.get(id)?.loop?.root ?? cur;
  };
}

/** The pid file proves the job started that process: the file sits in the job folder and was written when it started. */
export function pidfileOwns(o: { fileMtimeMs: number; procStartMs: number }): boolean {
  return o.procStartMs >= o.fileMtimeMs - PIDFILE_BEFORE_MS && o.procStartMs <= o.fileMtimeMs + PIDFILE_AFTER_MS;
}

export function resumeNote(o: { run: RunItem; movedAt: string; tries: number; at: string }): string {
  return [
    '## RESUME (msg-autopilot)',
    `이전 실행 \`${o.run.path}\` 이 ${o.movedAt.slice(0, 16).replace('T', ' ')} UTC 이후 60분 넘게 아무것도 쓰지 않아 멈춘 것으로 보고 종료했습니다 (${o.at.slice(0, 16).replace('T', ' ')} UTC, 재개 ${o.tries}회째).`,
    `그 폴더의 run.log·PROGRESS.md·작업 파일을 먼저 읽고, 이미 끝난 단계는 다시 하지 말고 남은 단계부터 이어서 하세요.`,
    '오래 기다리는 단계가 있으면 기다리는 동안에도 PROGRESS.md 에 한 줄씩 남기세요 (멈춤으로 오인되지 않게).',
  ].join('\n');
}

/** Lines that are noise, not a verdict: Node/SQLite warnings and their hints (they must never read as a test failure). */
const WARNING_LINE = /sqlite|ExperimentalWarning|DeprecationWarning|\(node:\d+\)|--trace-(?:warnings|deprecation)|^\s*Warning:/i;
const plain = (t: string) => t.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
const tail = (t: string, n = 300) => plain(t).trim().split('\n').filter((l) => !WARNING_LINE.test(l)).slice(-6).join(' ').slice(-n);

/** vitest's `FAIL  file.test.ts > suite > test` lines: the failing test files and names, once each, in order. */
export function parseTestFailures(out: string): { file: string; name: string | null }[] {
  const seen = new Set<string>();
  const list: { file: string; name: string | null }[] = [];
  for (const line of plain(out).split('\n')) {
    const m = /^\s*FAIL\s+(\S+?\.(?:test|spec)\.[cm]?[jt]sx?)(?:\s*>\s*(.+?))?\s*(?:\[[^\]]*\])?\s*$/.exec(line);
    if (!m) continue;
    const name = m[2]?.replace(/\s*\(retry x\d+\)\s*$/, '').trim() || null;
    const key = `${m[1]}\0${name ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ file: m[1]!, name });
  }
  return list;
}

/**
 * Why the test step failed, from its exit code and the failing test names only (a warning line proves nothing):
 * `테스트 실패 2건: a.test.ts › 이름; b.test.ts › 이름`. A nonzero exit with no failing test named says so.
 */
export function testFailureWhy(code: number, out: string): { why: string; failed: string[] } {
  const fails = parseTestFailures(out);
  const failed = fails.map((f) => (f.name ? `${f.file} › ${f.name}` : f.file));
  if (!failed.length) return { why: `테스트 명령이 종료 코드 ${code} 로 끝남 (실패한 테스트 이름은 없음): ${tail(out, 160)}`, failed };
  const shown = failed.slice(0, 4).join('; ');
  return { why: `테스트 실패 ${failed.length}건: ${shown}${failed.length > 4 ? ` 외 ${failed.length - 4}건` : ''}`.slice(0, 420), failed };
}

export const FIX_WINDOW_MS = 24 * 60 * 60_000;

/** The newest fix job sent for this branch (any head) inside the window: a blocked branch gets one per 24 hours, not one per rebase. */
export function recentBranchFix(fixes: ApState['fixes'], branch: string, nowMs: number): { subject: string; run: string; at: string } | null {
  let best: { subject: string; run: string; at: string } | null = null;
  for (const [subject, f] of Object.entries(fixes)) {
    if (!subject.startsWith(`branch:${branch}@`) || !/^[0-9a-f]+$/i.test(subject.slice(`branch:${branch}@`.length))) continue;
    if (nowMs - Date.parse(f.at) > FIX_WINDOW_MS) continue;
    if (!best || f.at > best.at) best = { subject, ...f };
  }
  return best;
}

/** The loop's own numbers for the 운영 고리 (written to metrics.json each tick). `merged`: ai-msg merges the autopilot made in the last 24 h. */
export interface LoopMetrics { at: string; windowHours: 24; merged: number; blocked: number; fixJobs: number }

export function loopMetrics(st: { events: ShipEvent[]; fixes: ApState['fixes'] }, nowMs: number): LoopMetrics {
  const recent = st.events.filter((e) => nowMs - Date.parse(e.at) <= FIX_WINDOW_MS);
  const last = new Map<string, ShipEvent>();
  for (const e of recent) last.set(e.branch, e);
  return {
    at: new Date(nowMs).toISOString(), windowHours: 24,
    merged: recent.filter((e) => e.result === 'merged').length,
    blocked: [...last.values()].filter((e) => e.result === 'blocked').length,
    fixJobs: Object.values(st.fixes).filter((f) => nowMs - Date.parse(f.at) <= FIX_WINDOW_MS).length,
  };
}

/** The stage of an action: leftover, stalled, dead (retry/확인 필요), approval, ship, blocked, other. */
export function stageOf(a: ApAction): string {
  if (/보고 없이|확인 필요 카드/.test(a.act)) return 'dead';
  if (a.cls === 'done-unshipped' || /머지|출하|ship/i.test(a.act)) return 'ship';
  return a.cls === 'other' || a.cls === 'locked' || a.cls === 'running' || a.cls === 'done' ? 'other' : a.cls;
}
export function tallyStages(prev: Record<string, { ok: number; held: number }>, acts: ApAction[]): Record<string, { ok: number; held: number }> {
  const out: Record<string, { ok: number; held: number }> = Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, { ...v }]));
  for (const a of acts) { const s = (out[stageOf(a)] ??= { ok: 0, held: 0 }); if (a.ok) s.ok++; else s.held++; }
  return out;
}
export function stagesView(st: ApState, cap: number, at: string) {
  const dead = Object.entries(st.dead ?? {});
  return {
    at, day: st.day, cap, reserve: repairReserve(cap), dispatches: st.dispatches,
    stages: st.stages ?? {},
    dead: { retriedToday: deadToday(st.dead, st.day), dailyMax: AP_DEAD_DAILY, open: dead.filter(([, v]) => v.retry && !v.card).map(([k, v]) => ({ chain: k, retry: v.retry, cause: v.cause })), cards: dead.filter(([, v]) => v.card).map(([k, v]) => ({ chain: k, card: v.card })) },
  };
}

/* ───────── the service ───────── */

export interface Sh { code: number; out: string }

export interface AutopilotDeps {
  home: string;
  /** `~/.msg` */
  root: string;
  jobs: JobsService;
  approvals: ApprovalsService;
  route?: (i: RouteInput) => Promise<RouteVerdict>;
  now?: () => number;
  proc?: (pid: number) => Promise<ProcInfo | null>;
  /** When the process started (epoch ms), from /proc/<pid>/stat and the boot time. */
  procStartMs?: (info: ProcInfo) => Promise<number | null>;
  /** pid → its listening TCP ports. */
  listening?: () => Promise<Map<number, number[]>>;
  kill?: (pid: number, sig: 'SIGTERM') => void;
  /** Runs argv (no shell); resolves the exit code and the combined output. */
  sh?: (argv: string[], o: { cwd: string; timeoutMs: number }) => Promise<Sh>;
  /** Headless Claude workers holding a seat on the box (seats.ts: finished/dead/grader processes do not). */
  claudeCount?: () => Promise<number>;
  /** OpenAI (Codex/Hermes) limit hit right now: no overflow when true. */
  openAiLimited?: () => Promise<boolean>;
  /** The shared waiting queue (seats.ts, ~/.msg/seats/queue.json). */
  seats?: SeatQueue;
  mergeFact?: typeof gitMergeFact;
  sleep?: (ms: number) => Promise<void>;
  selfPid?: number;
  parentPid?: number;
  /** `~/ai-msg`: the main checkout the hub is built from. */
  aiMsg?: string;
  wikiDir?: string;
  stopFile?: string;
  /** The unit restarted after a merge. */
  unit?: string;
  /** The deploy queue (deployQueue.ts): the only way a merge gets the unit restarted. */
  deploy?: { request: DeployQueue['request']; flush: DeployQueue['flush'] };
  /** Facts for the 정하실 일 tidy (approvals-tidy.ts): default is git on this box. */
  tidyFacts?: { merged?: TidyFacts['merged']; commits?: TidyFacts['commits'] };
  /** claude-pick's view of the accounts (loop-live.ts livePickVerbose): the day's cap grows with their room. */
  pick?: (o?: { exclude?: string[] }) => Promise<Pick>;
}

/** The kill switch: `~/.msg-autopilot.stop` exists (the 자가 개선 루프 treats it as a second KILL). */
export const autopilotStopped = (home: string): Promise<boolean> => fs.access(path.join(home, '.msg-autopilot.stop')).then(() => true, () => false);

export function autopilotPaths(home: string, root: string) {
  const dir = path.join(root, 'autopilot');
  return { dir, state: path.join(dir, 'state.json'), metrics: path.join(dir, 'metrics.json'), stages: path.join(dir, 'stages.json'), lock: path.join(dir, 'lock'), log: path.join(dir, 'ticks.jsonl'), stop: path.join(home, '.msg-autopilot.stop'), activity: path.join(root, 'activity', 'msg-autopilot.jsonl'), wiki: path.join(home, 'wiki', 'log', 'autopilot') };
}

const defaultSh = (argv: string[], o: { cwd: string; timeoutMs: number }): Promise<Sh> => new Promise((resolve) => {
  execFile(argv[0]!, argv.slice(1), { cwd: o.cwd, timeout: o.timeoutMs, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CI: '1', FORCE_COLOR: '0' } }, (err, stdout, stderr) => {
    const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
    resolve({ code, out: `${stdout ?? ''}${stderr ?? ''}` });
  });
});

let bootMs: number | null = null;
const defaultStartMs = async (info: ProcInfo): Promise<number | null> => {
  if (bootMs === null) {
    const m = /^btime\s+(\d+)/m.exec(await fs.readFile('/proc/stat', 'utf8').catch(() => ''));
    bootMs = m ? Number(m[1]) * 1000 : 0;
  }
  const ticks = Number(info.startTime);
  // CLK_TCK is 100 on Linux x86/arm
  return bootMs && Number.isFinite(ticks) ? bootMs + ticks * 10 : null;
};

const defaultListening = async (): Promise<Map<number, number[]>> => {
  const { out } = await defaultSh(['ss', '-Htlnp'], { cwd: '/', timeoutMs: 10_000 });
  const map = new Map<number, number[]>();
  for (const line of out.split('\n')) {
    const port = Number(/:(\d+)\s/.exec(line.split(/\s+/).slice(3, 4).join(' ') + ' ')?.[1]);
    for (const m of line.matchAll(/pid=(\d+)/g)) { const pid = Number(m[1]); map.set(pid, [...(map.get(pid) ?? []), port]); }
  }
  return map;
};

/** Headless Claude workers (`claude -p …`) holding a seat: a grader call, a stopped/zombie one, or one whose REPORT is long final does not. */
export const countClaudeWorkers = async (): Promise<number> => (await liveSeats()).busy;

export function createAutopilot(d: AutopilotDeps) {
  const p = autopilotPaths(d.home, d.root);
  const now = d.now ?? Date.now;
  const proc = d.proc ?? procInfo;
  const startMs = d.procStartMs ?? defaultStartMs;
  const listening = d.listening ?? defaultListening;
  const kill = d.kill ?? ((pid: number, sig: 'SIGTERM') => process.kill(pid, sig));
  const sh = d.sh ?? defaultSh;
  const claudeCount = d.claudeCount ?? countClaudeWorkers;
  const openAiLimited = d.openAiLimited ?? (async () => (await scanOpenAiLimit({ home: d.home, now: () => (d.now ?? Date.now)() })) !== null);
  const seats = d.seats ?? createSeatQueue({ root: d.root, ...(d.now ? { now: d.now } : {}) });
  const mergeFact = d.mergeFact ?? gitMergeFact;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const selfPid = d.selfPid ?? process.pid;
  const parentPid = d.parentPid ?? process.ppid;
  const aiMsg = d.aiMsg ?? path.join(d.home, 'ai-msg');
  const stopFile = d.stopFile ?? p.stop;
  const wikiDir = d.wikiDir ?? p.wiki;
  const unit = d.unit ?? 'ai-msg.service';
  // default: requests are only written (no pid to signal); the real queue is passed by scripts/msg-autopilot.ts
  const deploy = d.deploy ?? createDeployQueue({ dir: path.join(d.root, 'deploy-queue'), mainPid: async () => null, activity: async () => null, drainSignal: async () => {} });
  const expand = (t: string) => (t === '~' ? d.home : t.startsWith('~/') ? path.join(d.home, t.slice(2)) : t);
  const tilde = (t: string) => (t.startsWith(d.home + '/') ? `~/${t.slice(d.home.length + 1)}` : t);
  const git = async (dir: string, args: string[], timeoutMs = 60_000) => sh(['git', '-C', dir, ...args], { cwd: dir, timeoutMs });

  async function loadState(): Promise<ApState> {
    const day = kstDay(now());
    try {
      const raw = JSON.parse(await fs.readFile(p.state, 'utf8')) as Partial<ApState>;
      const s = { ...emptyState(day), ...raw };
      // state files from before `events`: seed it from the last ship per branch (a noop is not a merge)
      if (!raw.events) s.events = Object.entries(s.ship).filter(([, v]) => !/이미 main 에 같은 변경/.test(v.why)).map(([branch, v]) => ({ at: v.at, branch, head: v.head, result: v.result, why: v.why }));
      return s.day === day ? s : { ...s, day, dispatches: 0, stages: {} };
    } catch { return emptyState(day); }
  }
  async function saveState(s: ApState) {
    await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(`${p.state}.tmp`, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
    await fs.rename(`${p.state}.tmp`, p.state);
  }

  /** The engine and model for a launch: the router's pick, else the model the brief names, else the hub default (Opus). */
  async function pick(title: string, text: string, cwd: string | null): Promise<{ engine: 'claude' | 'codex'; model?: ClaudeModel; why: string }> {
    const v = d.route ? await d.route({ title, text, cwd }).catch(() => null) : null;
    const l = v ? launchFor(v.engine) : { engine: 'claude' as const, model: explicitModel(text) ?? DEFAULT_HUB_MODEL };
    // fix and resume work: the hub default, Opus (owner, 2026-11-26; was Sonnet); Fable only when the brief says `-m fable`
    const model = l.engine === 'claude' ? l.model : undefined;
    return { engine: l.engine, ...(model ? { model } : {}), why: v ? `${v.kind}·${v.engine}` : `기본 ${l.model}` };
  }

  return {
    paths: p,
    async status() {
      const s = await loadState();
      const stop = await fs.access(stopFile).then(() => true, () => false);
      return { stop, stopFile, day: s.day, dispatches: s.dispatches, dailyCap: s.cap ?? AP_DAILY_CAP, aliveCap: AP_ALIVE_CAP, chains: s.chains, ship: s.ship, fixes: s.fixes, filed: s.filed, loop: loopMetrics(s, now()) };
    },

    /** One pass. `dry`: decide and report, change nothing (no kill, no launch, no git write, no file). */
    async tick(o: { dry?: boolean } = {}): Promise<ApAction[]> {
      const dry = !!o.dry;
      const acts: ApAction[] = [];
      if (await fs.access(stopFile).then(() => true, () => false)) {
        acts.push({ item: 'msg-autopilot', cls: 'other', act: '멈춤 스위치 확인', result: `${tilde(stopFile)} 있음 — 아무것도 하지 않음`, ok: false });
        return acts;
      }
      const st = await loadState();
      const at = new Date(now()).toISOString();
      const runs = await d.jobs.list(400);
      const marks: AutopilotMarks = { runs: {}, approvals: {}, owner: {} };
      const priorMarks = await readMarks(d.root); // a hide already on file is not news: log it once, not every tick
      const mine = new Set([...Object.keys(st.resumeOf), ...Object.values(st.fixes).map((f) => f.run)]);
      const box = await claudeCount().catch(() => 0);
      let launched = 0;
      let launchedClaude = 0;
      // the day's cap follows the Claude accounts' room (12 when tight or unknown, up to 24)
      const dailyCap = execCap(d.pick ? await d.pick().catch(() => null) : null, AP_DAILY_CAP, AP_DAILY_MAX);
      st.cap = dailyCap;
      /** null = may launch; else why not (autopilot's own caps; the box's Claude seats are seatFor's). */
      const capWhy = (kind: CapKind = 'repair'): string | null => {
        const c = capReason(kind, st.dispatches, dailyCap);
        if (c) return c;
        const own = runs.filter((r) => mine.has(r.id) && r.alive).length + launched;
        if (own >= AP_ALIVE_CAP) return `autopilot 작업 ${own}개 실행 중 (최대 ${AP_ALIVE_CAP})`;
        return null;
      };
      /**
       * A Claude seat for one piece of work, by class (장애 > 출하 > 수리 > 신규): free seats minus those kept for better-class
       * work already waiting. No seat → Codex (code) or Hermes (ops) while OpenAI has quota; else it waits in the queue.
       */
      const seatFor = async (o: { key: string; prio: SeatPrio; title: string; code: boolean }): Promise<{ engine: EngineId | null; why: string }> => {
        const ahead = await seats.ahead(o.prio, o.key).catch(() => []);
        const used = box + launchedClaude;
        const full = used >= AP_BOX_CAP ? `서버의 Claude 작업 ${used}개 (최대 ${AP_BOX_CAP})` : used + ahead.length >= AP_BOX_CAP ? `남은 Claude 자리는 먼저 기다리는 일 ${ahead.length}건 몫` : null;
        if (!full) { if (!dry) await seats.done(o.key).catch(() => {}); return { engine: 'claude', why: '' }; }
        const ov = overflowEngine({ code: o.code, openAiLimited: await openAiLimited().catch(() => true) });
        if (ov) { if (!dry) await seats.done(o.key).catch(() => {}); return { engine: ov, why: `${full} → ${ov === 'codex' ? 'Codex' : 'Hermes'}` }; }
        const pos = dry ? 0 : await seats.wait({ key: o.key, prio: o.prio, title: o.title, by: 'msg-autopilot' }).catch(() => 0);
        return { engine: null, why: `${full}, Codex·Hermes 한도 — 대기열${pos ? ` ${pos}번` : ''} (${SEAT_PRIO_LABEL[o.prio]})` };
      };
      /** The router's pick on a Claude seat; the overflow engine (no model) otherwise. */
      const onSeat = (pk: { engine: 'claude' | 'codex'; model?: ClaudeModel; why: string }, seat: { engine: EngineId | null; why: string }): { engine: EngineId; model?: ClaudeModel; why: string } =>
        seat.engine === 'claude' || seat.engine === null ? pk : { engine: seat.engine, why: `${pk.why} · ${seat.why}` };
      /** True when this class of note for this item is new or its reason changed; false = logged before with the same reason. */
      const seenNow = new Set<string>();
      const fresh = (item: string, cls: ApClass, sig: string): boolean => {
        const k = `${cls}:${item}`;
        seenNow.add(k);
        if (st.seen[k]?.sig === sig) return false;
        if (!dry) st.seen[k] = { sig, at };
        return true;
      };
      const counted = (id: string, engine: EngineId) => { st.dispatches++; launched++; if (engine === 'claude') launchedClaude++; mine.add(id); };

      const waitDead = async (pids: number[]) => {
        for (let i = 0; i < 15; i++) {
          const alive = (await Promise.all(pids.map((x) => proc(x)))).some((x) => x?.alive);
          if (!alive) return true;
          await sleep(1000);
        }
        return false;
      };

      /** The PIDs of `r` that are still the process the run list saw (alive, same /proc start time). */
      const stillSame = async (r: RunItem, pids: number[]): Promise<number[]> => {
        const out: number[] = [];
        for (const pid of pids) {
          const info = await proc(pid);
          const seenStart = r.pids.find((x) => x.pid === pid)?.startTime;
          if (info?.alive && (!seenStart || info.startTime === seenStart)) out.push(pid);
        }
        return out;
      };

      /* 1. leftover processes of jobs that already reported */
      const ports = runs.some((r) => classify(r, now()) === 'leftover') ? await listening().catch(() => new Map<number, number[]>()) : new Map<number, number[]>();
      for (const r of runs) {
        if (r.root !== 'jobs' || !r.hasReport || !r.alive) continue;
        if (r.statusKind !== 'done' && r.statusKind !== 'blocked' && r.statusKind !== 'partial') continue;
        if (r.locked) { if (fresh(r.id, 'locked', r.locked)) acts.push({ item: r.id, cls: 'locked', act: '분류만 (잠김)', result: `보고 후 프로세스 ${r.pids.filter((x) => x.alive).length}개 남음 · ${r.locked} — 손대지 않음`, ok: false }); continue; }
        const dir = expand(r.path);
        const stopped: string[] = [], kept: string[] = [];
        for (const x of r.pids.filter((y) => y.alive)) {
          const info = await proc(x.pid);
          if (!info?.alive) continue;
          let why: string | null = forbiddenProcess({ pid: x.pid, cmdline: info.cmdline, cgroup: info.cgroup, selfPid, parentPid });
          // a job the autopilot or the loop started lives in their oneshot unit's cgroup or its own msg-job-*.scope; any
          // other unit is a service (user@<uid>.service is the user manager every user unit sits under, not a unit)
          if (!why && /\.service\b/.test(info.cgroup.replace(/user@\d+\.service|msg-(?:autopilot|loop)\.service/g, ''))) why = '서비스 유닛 소속';
          if (!why && (ports.get(x.pid) ?? []).some((port) => PROTECTED_PORTS.includes(port))) why = '보호 포트';
          if (!why && x.source === 'pidfile') {
            const fm = (await fs.stat(path.join(dir, x.file)).catch(() => null))?.mtimeMs ?? null;
            const sm = await startMs(info);
            if (fm === null || sm === null || !pidfileOwns({ fileMtimeMs: fm, procStartMs: sm })) why = 'pid 파일과 시작 시각이 안 맞음 (재사용된 PID 일 수 있음)';
          }
          if (!why && x.source === 'msg') {
            if (!x.stoppable) why = x.why ?? '멈출 수 없음';
            else if (now() - endMs(r) < REPORTED_GRACE_MS) why = '보고 직후 — 마무리 중일 수 있음';
          }
          if (why) { kept.push(`${x.pid} (${why})`); continue; }
          if (!dry) { try { kill(x.pid, 'SIGTERM'); st.killed[`${r.id}:${x.pid}`] = at; } catch (e) { kept.push(`${x.pid} (신호 실패 ${(e as NodeJS.ErrnoException).code ?? ''})`); continue; } }
          stopped.push(`${x.pid}${(ports.get(x.pid) ?? []).length ? ` :${ports.get(x.pid)!.join(',')}` : ''}`);
        }
        // a service unit's own process is not the job's leftover: one line on the run (and one log line), not one per tick
        if (!stopped.length && kept.length && kept.every((k) => /서비스 유닛/.test(k))) {
          marks.runs[r.id] = { note: `msg-autopilot: 서비스 유닛 소속 프로세스 ${kept.length}개가 남아 있음 — 서비스 몫이라 건드리지 않음`, hide: false, at };
          if (fresh(r.id, 'leftover', `service:${kept.length}`)) acts.push({ item: r.id, cls: 'leftover', act: '남은 프로세스 (서비스 유닛 소속)', result: `${kept.length}개 — 서비스 몫이라 건드리지 않고, 같은 이유로는 다시 적지 않음`, ok: false });
          continue;
        }
        if ((stopped.length || kept.length) && (stopped.length || fresh(r.id, 'leftover', kept.join(',')))) acts.push({ item: r.id, cls: 'leftover', act: `보고(${r.statusKind}) 뒤 남은 프로세스 종료`, result: [stopped.length ? `${dry ? '종료 예정' : 'SIGTERM'} ${stopped.join(', ')}` : '', kept.length ? `남김 ${kept.join(', ')}` : ''].filter(Boolean).join(' · '), ok: stopped.length > 0 });
      }

      /* 2. stalled: alive, no report, 60+ min silent */
      for (const r of runs) {
        if (r.root !== 'jobs' || r.hasReport || !r.alive || r.stalled !== 'quiet' || !r.movedAt || now() - Date.parse(r.movedAt) < STALL_MS) continue;
        const quiet = `${Math.round((now() - Date.parse(r.movedAt)) / 60_000)}분`;
        if (r.locked) { if (fresh(r.id, 'locked', r.locked)) acts.push({ item: r.id, cls: 'locked', act: '분류만 (잠김)', result: `${quiet} 조용함 · ${r.locked} — 해당 채팅 몫, 손대지 않음`, ok: false }); continue; }
        // the folder was too big to read whole: quiet is not proven, so nothing is stopped (shown as 멈춤 의심 only)
        if (r.quietUnsure) { marks.runs[r.id] = { note: `msg-autopilot: ${quiet} 조용함 — 폴더가 커서 끝까지 못 읽어 멈춤인지 확실하지 않음, 종료하지 않음`, hide: false, at }; if (fresh(r.id, 'stalled', 'unsure')) acts.push({ item: r.id, cls: 'stalled', act: '분류만 (확실하지 않음)', result: `${quiet} 조용함 · 작업 폴더가 커서 다 못 읽음 — 종료·재개 안 함`, ok: false }); continue; }
        // a run MSG did not launch (a coordinator's own claude -p, a launcher script) has no brief MSG can run again and may
        // be waiting on purpose (soh-night-1124: sleep until 02:30 then a DB job) — it is shown, never stopped (fail-closed)
        if (!r.launchedByMsg) { marks.runs[r.id] = { note: `msg-autopilot: ${quiet} 조용함 — MSG 가 띄운 작업이 아니라 자동으로 멈추거나 다시 보내지 않음, 띄운 쪽 확인 필요`, hide: false, at }; if (fresh(r.id, 'stalled', 'not-msg')) acts.push({ item: r.id, cls: 'stalled', act: '분류만 (MSG 밖 작업)', result: `${quiet} 조용함 · MSG 가 띄운 작업이 아님 — 종료·재개 안 함`, ok: false }); continue; }
        const pids = r.pids.filter((x) => x.alive && x.stoppable).map((x) => x.pid);
        if (!pids.length) { marks.runs[r.id] = { note: `msg-autopilot: ${quiet} 조용함 — 이 작업이 띄운 것으로 확인되는 프로세스가 없어 손대지 않음`, hide: false, at }; if (fresh(r.id, 'stalled', 'no-pid')) acts.push({ item: r.id, cls: 'stalled', act: '분류만', result: `${quiet} 조용함 · 이 작업의 PID 로 확인되는 프로세스가 없음`, ok: false }); continue; }
        const chain = st.resumeOf[r.id] ?? r.id;
        const ch = st.chains[chain] ?? { tries: 0, keys: [] };
        const key = failureKey('stalled quiet no report');
        if (ch.blocked) continue;
        if (ch.keys.includes(key) || ch.tries >= AP_MAX_TRIES) {
          const why = ch.keys.includes(key) ? `같은 실패 2회: 재개 뒤에도 ${quiet} 동안 아무것도 쓰지 않음` : `재시도 ${AP_MAX_TRIES}회 다 씀`;
          if (!dry) {
            for (const x of await stillSame(r, pids)) { try { kill(x, 'SIGTERM'); } catch { /* gone */ } }
            const report = path.join(expand(r.path), 'REPORT.md');
            if (!(await fs.access(report).then(() => true, () => false))) await fs.writeFile(report, `STATUS: BLOCKED — msg-autopilot: ${why}\n\n원래 작업: ${r.path}\n체인 첫 실행: ${chain}\n기록: ${at}\n`, { mode: 0o644 });
            ch.blocked = why;
            st.chains[chain] = ch;
          }
          acts.push({ item: r.id, cls: 'blocked', act: '막힘으로 옮김', result: why, ok: false });
          continue;
        }
        const cap = capWhy('resume');
        // the run says what is being done about it (개요: 멈춤 감지 → 재개 대기, and until when), and the log says it once
        const deferred = (why: string, until: string | null) => {
          marks.runs[r.id] = { note: `msg-autopilot: ${quiet} 조용함 — 종료 후 재개 대기 (${why})${until ? ` · 다음 시도 ${until}` : ''}`, hide: false, at };
          if (fresh(r.id, 'stalled', `defer:${why}`)) acts.push({ item: r.id, cls: 'stalled', act: '종료 후 재개', result: `미룸 — ${why}${until ? ` (다음 시도 ${until})` : ' (다음 주기)'}`, ok: false });
        };
        if (cap) { deferred(cap, /하루 한도/.test(cap) ? nextKstMidnight(now()) : null); continue; }
        const brief = (await d.jobs.read(r.id, 'brief').catch(() => ({ text: '' }))).text;
        const seat = await seatFor({ key: `resume:${r.id}`, prio: seatPrio({ kind: 'repair', text: `${r.title}\n${brief.slice(0, 400)}` }), title: r.title, code: !!r.cwd });
        if (!seat.engine) { deferred(seat.why, null); continue; }
        const pk = onSeat(await pick(r.title, brief.slice(0, 4000), r.cwd), seat);
        if (dry) { acts.push({ item: r.id, cls: 'stalled', act: `종료 후 재개 (${pk.engine}${pk.model ? ` ${pk.model}` : ''})`, result: `예정 · ${quiet} 조용함`, ok: true }); continue; }
        // the PIDs are read again right before the signal: one that ended, or whose start time changed (a recycled PID), is left alone
        const sure = await stillSame(r, pids);
        if (!sure.length) { acts.push({ item: r.id, cls: 'stalled', act: '종료 후 재개', result: '프로세스가 이미 끝났거나 다른 프로세스가 됨 — 다음 주기에 다시 봄', ok: false }); continue; }
        for (const x of sure) { try { kill(x, 'SIGTERM'); } catch { /* gone */ } }
        if (!(await waitDead(sure))) { acts.push({ item: r.id, cls: 'stalled', act: 'SIGTERM', result: '15초 안에 끝나지 않음 — 다음 주기에 다시 봄', ok: false }); continue; }
        try {
          const res = await d.jobs.rerun(r.id, pk.engine, { ...(pk.model ? { model: pk.model } : {}), note: resumeNote({ run: r, movedAt: r.movedAt, tries: ch.tries + 1, at }) });
          ch.tries++; ch.keys.push(key); st.chains[chain] = ch; st.resumeOf[res.run.id] = chain; counted(res.run.id, pk.engine);
          acts.push({ item: r.id, cls: 'stalled', act: `종료 후 재개 (${pk.engine}${pk.model ? ` ${pk.model}` : ''}, ${pk.why})`, result: `${res.jobDir} 시작 · 재개 ${ch.tries}/${AP_MAX_TRIES}`, ok: true });
        } catch (e) {
          acts.push({ item: r.id, cls: 'stalled', act: '재개', result: `실패: ${(e as Error).message.slice(0, 160)}`, ok: false });
        }
      }

      /* 2b. dead: an MSG job that ended with no report — once more on another account, then 확인 필요 */
      st.dead ??= {};
      for (const r of runs) {
        if (!deadRun(r, now())) continue;
        const chain = st.resumeOf[r.id] ?? r.id;
        const rec: DeadRecord = st.dead[chain] ?? { cause: 'unknown', runs: [], at };
        if (rec.runs.includes(r.id) || st.chains[chain]?.blocked) continue;
        // someone already ran it again (or it was finished elsewhere): not dead work any more
        if (supersededBy(r, runs) || runs.some((x) => x !== r && x.root === 'jobs' && (x.alive || x.working || x.hasReport) && chainBase(x.name) === chainBase(r.name) && endMs(x) >= endMs(r))) continue;
        const cause = deadCause((await d.jobs.read(r.id, 'log').catch(() => ({ text: '' }))).text);
        const acct = r.engine === 'claude' && r.account ? r.account : null;
        if (rec.retry) {
          // the retry died too: one 확인 필요 card, no third run
          const title = `확인 필요: ${plainTitle(r.title)}`.slice(0, 200);
          const detail = `이 작업이 보고 없이 두 번 끝났습니다 (${DEAD_CAUSE_LABEL[rec.cause]} → ${DEAD_CAUSE_LABEL[cause]}).\n첫 실행: ${chain}\n재시도: ${r.path}${acct ? ` (계정 ${acct})` : ''}\nrun.log 를 보고 다시 보낼지·접을지 정해 주세요. 자동 재시도는 더 하지 않습니다.`;
          const id = dry ? null : await d.approvals.request({ title, detail: detail.slice(0, 4000), from: 'msg-autopilot', mode: r.mode ?? 'msg', kind: 'generic', key: `msg-autopilot:dead:${chain}`.slice(0, 120) }).catch(() => null);
          if (!dry) { rec.runs.push(r.id); if (id) rec.card = id; st.dead[chain] = rec; }
          marks.runs[r.id] = { note: `msg-autopilot: 보고 없이 두 번 끝남 — 확인 필요${id ? ` (${id})` : ''}`, hide: false, at };
          acts.push({ item: r.id, cls: 'blocked', act: '확인 필요 카드', result: id ? `${id} · 재시도도 보고 없이 끝남 (${DEAD_CAUSE_LABEL[cause]})` : dry ? '예정' : '카드 실패 — 다음 주기', ok: !!id || dry });
          continue;
        }
        const n = deadToday(st.dead, st.day);
        if (n >= AP_DEAD_DAILY) { if (fresh(r.id, 'other', 'dead-daily')) acts.push({ item: r.id, cls: 'other', act: '보고 없이 끝남 → 재시도', result: `미룸 — 오늘 재시도 ${n}/${AP_DEAD_DAILY}회 다 씀`, ok: false }); continue; }
        const cap = capWhy('resume');
        if (cap) { if (fresh(r.id, 'other', `dead-cap:${cap}`)) acts.push({ item: r.id, cls: 'other', act: '보고 없이 끝남 → 재시도', result: `미룸 — ${cap}`, ok: false }); continue; }
        // the account it would run on: claude-pick without the one that just failed (and without the retired ones)
        const exclude = acct ? [acct] : [];
        const room = d.pick ? await d.pick({ exclude }).catch(() => null) : null;
        const roomWhy = !room ? '계정 사용량을 모름' : !room.ok || !room.account ? '쓸 수 있는 다른 Claude 계정 없음' : (room.weeklyPct ?? 100) >= DEAD_WEEKLY_MAX ? `계정 ${room.account} 주간 ${room.weeklyPct ?? '?'}% (최대 ${DEAD_WEEKLY_MAX}%)` : null;
        if (roomWhy) { if (fresh(r.id, 'other', `dead-room:${roomWhy}`)) acts.push({ item: r.id, cls: 'other', act: '보고 없이 끝남 → 재시도', result: `미룸 — ${roomWhy}`, ok: false }); continue; }
        const brief = (await d.jobs.read(r.id, 'brief').catch(() => ({ text: '' }))).text;
        if (!brief.trim()) { if (fresh(r.id, 'other', 'dead-nobrief')) acts.push({ item: r.id, cls: 'other', act: '보고 없이 끝남', result: '브리프가 없어 재시도 안 함', ok: false }); continue; }
        const seat = await seatFor({ key: `dead:${r.id}`, prio: seatPrio({ kind: 'repair', text: `${r.title}\n${brief.slice(0, 400)}` }), title: r.title, code: !!r.cwd });
        if (!seat.engine) { acts.push({ item: r.id, cls: 'other', act: '보고 없이 끝남 → 재시도', result: `미룸 — ${seat.why}`, ok: false }); continue; }
        const pk = onSeat(await pick(r.title, brief.slice(0, 4000), r.cwd), seat);
        if (dry) { acts.push({ item: r.id, cls: 'other', act: `보고 없이 끝남 → 재시도 (${pk.engine}, 계정 ${room!.account})`, result: `예정 · ${DEAD_CAUSE_LABEL[cause]}`, ok: true }); continue; }
        try {
          const res = await d.jobs.rerun(r.id, pk.engine, { ...(pk.model ? { model: pk.model } : {}), note: deadNote({ run: r, cause, account: acct, at }), exclude });
          Object.assign(rec, { cause, retriedAt: at, retry: res.run.id, ...(res.run.account ? { account: res.run.account } : {}) });
          rec.runs.push(r.id); st.dead[chain] = rec; st.resumeOf[res.run.id] = chain; counted(res.run.id, pk.engine);
          acts.push({ item: r.id, cls: 'other', act: `보고 없이 끝남 → 재시도 1회 (${pk.engine}${pk.model ? ` ${pk.model}` : ''}${res.run.account ? ` · 계정 ${res.run.account}` : ''})`, result: `${res.jobDir} 시작 · ${DEAD_CAUSE_LABEL[cause]}${acct ? ` · 실패 계정 ${acct} 제외` : ''}`, ok: true });
        } catch (e) {
          acts.push({ item: r.id, cls: 'other', act: '보고 없이 끝남 → 재시도', result: `실패: ${(e as Error).message.slice(0, 160)}`, ok: false });
        }
      }
      // records of chains past the retry window are history
      for (const [k, v] of Object.entries(st.dead)) if (now() - Date.parse(v.at) > 7 * 86400_000) delete st.dead[k];

      /* 3. ship: DONE work main does not have */
      const cards = await d.approvals.list().catch(() => ({ pending: [] as ApprovalItem[], decided: [] as ApprovalItem[] }));
      const decidedCards = cards.decided ?? [];
      // 정하실 일 that the disk already answers (branch/commit on main, job DONE): superseded/, restorable, nothing deleted
      const tidied = await this.tidy({ dry, cards: cards.pending });
      for (const t of tidied.closed) acts.push({ item: t.id, cls: 'approval', act: dry ? '정하실 일 정리 예정 (superseded)' : '정하실 일 정리 (superseded)', result: `${t.reason} · ${t.title.slice(0, 60)}`, ok: true });
      const pending = cards.pending.filter((a) => !tidied.closed.some((t) => t.id === a.id));
      // 자동 승인 (owner 2026-11-16 "이런거 그냥 다 승인해"): a card shared/auto-approve.ts calls safe is approved here and
      // carried out by one 이어서 job a tick; the switch and the card's class are read again right before acting. A held
      // 「머지 승인 필요」 is the ship loop's (its diff is read too). A job that fails stays a 새는 곳 like any other.
      const autoOn = await readAutoApprove(d.root).catch(() => false);
      const setResult = (id: string, line: string) => Promise.resolve().then(() => d.approvals.setResult(id, line)).catch(() => undefined);
      const ownerHeld = await readHeld(d.root).catch(() => ({} as Record<string, unknown>));
      st.auto ??= {};
      for (const [id, x] of Object.entries(st.auto)) {
        const r = x.run && !x.done ? runs.find((y) => y.id === x.run) : undefined;
        if (!r || r.alive || r.working || !r.hasReport || dry) continue;
        const how = r.statusKind === 'done' ? '끝남' : '막힘 — 새는 곳에서 수리';
        await setResult(id, `${how} · ${(r.summary ?? r.status ?? '').slice(0, 160)}`.trim());
        x.done = true;
      }
      if (autoOn) {
        const waited = new Set<string>();
        for (const r of runs) if ((r.statusKind === 'blocked' || r.statusKind === 'partial') && r.hasReport && !r.alive && !r.working) {
          for (const id of waitIds((await d.jobs.read(r.id, 'report').catch(() => ({ text: '' }))).text.slice(0, 64 * 1024))) waited.add(id);
        }
        let sent = 0;
        const approved: string[] = [];
        for (const a of pending) {
          // an ai-msg branch is merged by the ship loop below (test → build → ff), never by a second job
          if (!a.autoOk || a.locked || a.hook || ownerHeld[a.id] || st.auto[a.id] || shipsHere(a)) continue;
          // toOwner's card (msg-autopilot:owner:…) is a job this loop already gave up on: approving it here sent a new job
          // that blocked and filed the next one (11-16: X 팁 1116 ×6, 브롤 r11·r12, 「자동 처리: 정하실 일: 자동 처리: …」)
          if (keyOf(a)?.startsWith('msg-autopilot:owner:') || /자동\s*처리:/.test(`${a.title}\n${a.humanTitle ?? ''}`)) { marks.owner![a.id] = '자동 처리로 안 풀려 오너에게 넘긴 일'; continue; }
          const v = autoApproveOf(a);
          if (!v.auto) { marks.owner![a.id] = v.why; continue; }
          if (!(await readAutoApprove(d.root).catch(() => false))) break;
          const note = `자동 승인: ${v.label} (오너 2026-11-16 정책)`;
          if (waited.has(a.id)) {
            // the job that asked for it is BLOCKED on it: 승인 후 이어서 (below) continues that job, once
            if (dry) { acts.push({ item: a.id, cls: 'approval', act: '자동 승인 예정', result: `${v.label} · 기다리던 작업이 이어감`, ok: true }); continue; }
            await d.approvals.decide(a.id, 'approved', note, AUTO_BY);
            await setResult(a.id, '기다리던 작업이 이어서 진행');
            st.auto[a.id] = { at }; approved.push(a.id);
            acts.push({ item: a.id, cls: 'approval', act: '자동 승인', result: `${v.label} · 기다리던 작업이 이어감`, ok: true });
            continue;
          }
          if (sent) continue; // one 이어서 job a tick; the rest wait for the next
          const cap = capWhy('new');
          if (cap) { acts.push({ item: a.id, cls: 'approval', act: '자동 처리 보내기', result: `미룸 — ${cap}`, ok: false }); continue; }
          const title = `자동 처리: ${plainTitle(a.humanTitle || a.title)}`.slice(0, 120);
          const brief = autoBrief(a, v.label);
          if (forbiddenReason(title, brief) || hasSecret(brief)) { marks.owner![a.id] = '브리프가 가드에 걸림'; acts.push({ item: a.id, cls: 'locked', act: '분류만', result: '브리프가 가드에 걸림 — 오너 몫', ok: false }); continue; }
          const seat = await seatFor({ key: `auto:${a.id}`, prio: seatPrio({ kind: 'repair', text: `${a.title}\n${a.detail}` }), title, code: true });
          if (!seat.engine) { acts.push({ item: a.id, cls: 'approval', act: '자동 처리 보내기', result: `미룸 — ${seat.why}`, ok: false }); continue; }
          if (dry) { acts.push({ item: a.id, cls: 'approval', act: '자동 승인·처리 예정', result: v.label, ok: true }); sent++; continue; }
          const pk = onSeat(await pick(title, brief, null), seat);
          try {
            const res = await d.jobs.create({ mode: a.mode ?? 'msg', engine: pk.engine, ...(pk.model ? { model: pk.model } : {}), brief, title, cwd: d.home, worktreeOnly: true });
            // approved only once a job carries it: a refused launch leaves the card in 정하실 일
            await d.approvals.decide(a.id, 'approved', note, AUTO_BY);
            await setResult(a.id, `${v.label} · ${res.jobDir} 에서 진행 중`);
            st.auto[a.id] = { run: res.run.id, at }; counted(res.run.id, pk.engine); sent++; approved.push(a.id);
            acts.push({ item: a.id, cls: 'approval', act: `자동 승인 → 처리 보냄 (${pk.engine}${pk.model ? ` ${pk.model}` : ''})`, result: `${v.label} · ${res.jobDir}`, ok: true });
          } catch (e) {
            acts.push({ item: a.id, cls: 'approval', act: '자동 처리 보내기', result: `거절: ${(e as Error).message.slice(0, 160)}`, ok: false });
          }
        }
        for (const id of approved) { const i = pending.findIndex((a) => a.id === id); if (i >= 0) pending.splice(i, 1); }
      }
      // a finished job folder that lost its BRIEF.md gets it back from msg-job.json
      if (!dry) for (const r of runs) {
        if (r.root !== 'jobs' || r.alive || r.working || !r.hasReport) continue;
        if (await restoreBrief(expand(r.path), (cwd, brief) => rulesFooter(expand(r.path), cwd, d.home, brief)).catch(() => false)) acts.push({ item: r.id, cls: 'other', act: 'BRIEF.md 복원', result: 'msg-job.json 의 brief 로 되살림', ok: true });
      }
      const doneByDir = new Map<string, RunItem>();
      const busyDirs = new Set<string>();
      for (const r of runs) {
        if (r.alive || r.working) { busyDirs.add(expand(r.path)); if (r.cwd) busyDirs.add(expand(r.cwd)); continue; }
        if (r.statusKind !== 'done' || !r.hasReport || now() - endMs(r) > 14 * 86400_000) continue;
        if (r.root === 'wt') { doneByDir.set(expand(r.path), r); continue; }
        if (r.root !== 'jobs') continue;
        const text = (await d.jobs.read(r.id, 'report').catch(() => ({ text: '' }))).text;
        const wt = workTreeOf(text);
        if (wt && !doneByDir.has(expand(wt))) doneByDir.set(expand(wt), r);
      }
      const wts: { dir: string; branch: string }[] = [];
      {
        const { code, out } = await git(aiMsg, ['worktree', 'list', '--porcelain']);
        let cur: string | null = null;
        if (code === 0) for (const line of out.split('\n')) {
          if (line.startsWith('worktree ')) cur = line.slice(9).trim();
          else if (line.startsWith('branch refs/heads/') && cur && cur !== aiMsg) wts.push({ dir: cur, branch: line.slice(18).trim() });
        }
      }
      const aiMsgDirs = new Set([aiMsg, ...wts.map((w) => w.dir)]);
      const mentions = (a: ApprovalItem, branch: string, dir: string) => `${a.title}\n${a.detail}`.includes(branch) || `${a.title}\n${a.detail}`.includes(tilde(dir));
      let shipped = false;
      /** F2: a card is closed only if it is a pr-merge for exactly this branch (its own git.head or key) — a mention in the text is not enough. */
      const closesFor = (a: ApprovalItem, branch: string) => a.kind === 'pr-merge' && (gitOf(a)?.head === branch || keyOf(a) === `msg-boss:merge:${branch}` || (a.from === 'msg-autopilot' && heldMergeBranch(a) === branch));
      const closed = new Set<string>();
      /** ai-msg branches main already has: a blocked fix for one of them is done with. */
      const onMain = new Set<string>();
      const shipBlocked: { branch: string; dir: string; head: string; why: string; run: RunItem }[] = [];
      for (const w of wts) {
        const run = doneByDir.get(w.dir);
        if (!run || w.branch === 'main') continue;
        const ahead = (await git(w.dir, ['rev-list', '--count', `main..${w.branch}`])).out.trim();
        const related = pending.filter((a) => !a.locked && mentions(a, w.branch, w.dir));
        if (ahead === '0') {
          onMain.add(w.branch);
          // already on main: the merge requests for it are done with
          for (const a of related) {
            if (!closesFor(a, w.branch)) continue;
            if (dry) { acts.push({ item: a.id, cls: 'approval', act: '정리 예정', result: `${w.branch} 는 이미 main 에 있음`, ok: true }); continue; }
            if (a.hook) continue;
            if (await d.approvals.close(a.id, `msg-autopilot: ${w.branch} 가 이미 main 에 들어가 있어 닫음 (승인 아님)`, 'msg-autopilot').catch(() => false)) closed.add(a.id);
            acts.push({ item: a.id, cls: 'approval', act: '승인함 정리', result: `${w.branch} 는 이미 main 에 있음`, ok: true });
          }
          continue;
        }
        if (busyDirs.has(w.dir)) { acts.push({ item: w.branch, cls: 'running', act: '배포 보류', result: '이 워크트리에서 작업이 아직 돌고 있음', ok: false }); for (const a of related) marks.approvals[a.id] = 'msg-autopilot: 수리 작업이 끝나면 테스트 후 자동 머지'; continue; }
        // A brief that lists the protected units ("go-live-status 건드리지 말 것") locks its run; what ships is the
        // branch, so the lock for a merge is read off what the branch changes: its files and its commit subjects.
        const lock = await this.shipLock(w.dir, w.branch, run);
        if (lock) { if (fresh(w.branch, 'locked', lock)) acts.push({ item: w.branch, cls: 'locked', act: '분류만 (잠김)', result: `${lock} — 해당 채팅 몫`, ok: false }); continue; }
        // the owner's hold (hold.json, a 머지 금지 mark, WIP): never merged here; one 「머지 승인 필요」 card, no repeats
        let held = await this.shipHeld(w.dir, w.branch, run);
        // 자동 승인: a mark (BRIEF·REPORT·WIP) hold — never a hold.json one — ships through the usual test → build path
        // once its 「머지 승인 필요」 card is on file and the branch's files and commit subjects read safe too
        let autoCard: ApprovalItem | undefined;
        if (held && !held.startsWith('hold.json') && autoOn) {
          const asked = pending.find((a) => a.from === 'msg-autopilot' && !a.locked && !a.hook && heldMergeBranch(a) === w.branch);
          if (asked && !ownerHeld[asked.id]) {
            const why = await this.autoMergeWhy(w.dir, w.branch, run, asked, related.filter((a) => a.id !== asked.id));
            // the branch is the owner's: so is every card that would ship it
            if (why) for (const a of [asked, ...related]) { if (a.autoOk || a.id === asked.id) marks.owner![a.id] = why; }
            else if (await readAutoApprove(d.root).catch(() => false)) { held = null; autoCard = asked; marks.approvals[asked.id] = 'msg-autopilot: 자동 승인 — 테스트·빌드 후 머지'; }
          }
        }
        if (held) {
          for (const a of related) marks.approvals[a.id] = `msg-autopilot: 보류 — ${held.slice(0, 60)}`;
          const asked = pending.find((a) => a.title.includes('머지 승인 필요') && `${a.title}\n${a.detail}`.includes(w.branch));
          if (asked) st.filed[`hold:${w.branch}`] = asked.id;
          if (!asked && !st.filed[`hold:${w.branch}`] && !dry) {
            const id = await d.approvals.request({
              title: `머지 승인 필요: ${w.branch}`.slice(0, 200),
              detail: `msg-autopilot: ${w.branch} 는 ${held} 라 자동 머지하지 않습니다. 워크트리: ${tilde(w.dir)}\n머지해도 되면 승인해 주세요. 풀려면 ~/.msg/autopilot/hold.json 의 항목을 지우고 표식을 정리하면 됩니다.`.slice(0, 1500),
              from: 'msg-autopilot', mode: run.mode ?? 'msg', kind: 'pr-merge',
            }).catch((e: Error) => `실패: ${e.message}`);
            if (!id.startsWith('실패')) st.filed[`hold:${w.branch}`] = id; // a failed request is tried again next tick
            acts.push({ item: w.branch, cls: 'done-unshipped', act: '머지 보류 · 승인함 1건', result: `${held} → ${id}`, ok: !id.startsWith('실패') });
          } else if (fresh(w.branch, 'done-unshipped', held)) acts.push({ item: w.branch, cls: 'done-unshipped', act: '머지 보류', result: held, ok: false });
          continue;
        }
        const head = (await git(w.dir, ['rev-parse', w.branch])).out.trim();
        const mainHead = (await git(aiMsg, ['rev-parse', 'main'])).out.trim();
        const prev = st.ship[w.branch];
        if (prev && prev.result === 'blocked' && prev.head === head && prev.main === mainHead) {
          shipBlocked.push({ branch: w.branch, dir: w.dir, head, why: prev.why, run });
          for (const a of related) marks.approvals[a.id] = `msg-autopilot: 막힘(${prev.why.slice(0, 60)}) — 수리 작업으로 넘김`;
          continue;
        }
        const hold = await shipHold({ dir: path.join(d.root, 'loop'), run, now: now() }).catch(() => null);
        if (hold) { acts.push({ item: w.branch, cls: 'done-unshipped', act: '배포 보류 (루프 검증)', result: hold, ok: false }); for (const a of related) marks.approvals[a.id] = `msg-autopilot: 루프 검증 대기 — ${hold.slice(0, 60)}`; continue; }
        if (dry) { acts.push({ item: w.branch, cls: 'done-unshipped', act: 'rebase → test → build → 머지 → 재시작', result: `예정 · main 보다 ${ahead}커밋 앞섬`, ok: true }); continue; }
        if (shipped) { acts.push({ item: w.branch, cls: 'done-unshipped', act: '배포', result: '다음 주기 (한 번에 하나씩)', ok: false }); for (const a of related) marks.approvals[a.id] = 'msg-autopilot: 다음 주기에 테스트 후 자동 머지'; continue; }
        const res = await this.ship(w.dir, w.branch);
        // the one real ship of this tick (test + build + restart); an already-on-main branch does not use it up
        if (!res.noop) shipped = true;
        // a retry (nothing wrong with the branch) is not a result; a noop (same patches already on main) is not a merge
        if (!res.retry || res.ok) st.ship[w.branch] = { head: res.head ?? head, main: res.main ?? mainHead, result: res.ok ? 'merged' : 'blocked', why: res.why, at, ...(res.failed?.length ? { failed: res.failed } : {}) };
        if (!res.noop && (!res.retry || res.ok)) st.events.push({ at, branch: w.branch, head: res.head ?? head, result: res.ok ? 'merged' : 'blocked', why: res.why.slice(0, 300) });
        acts.push({ item: w.branch, cls: 'done-unshipped', act: 'rebase → test → build → 머지 → 재시작', result: res.why, ok: res.ok });
        if (res.ok && autoCard) {
          await d.approvals.decide(autoCard.id, 'approved', `자동 승인: 머지 (오너 2026-11-16 정책) — ${res.why}`.slice(0, 500), AUTO_BY).catch(() => undefined);
          await setResult(autoCard.id, `main 에 머지 · 테스트·빌드 통과${res.noop ? '' : ` · ${unit} 재시작`}`);
          st.auto ??= {}; st.auto[autoCard.id] = { at, done: true };
          acts.push({ item: autoCard.id, cls: 'approval', act: '자동 승인 (머지)', result: `${w.branch} 머지됨`, ok: true });
        }
        if (res.ok) {
          for (const a of related) {
            if (a.hook || a.id === autoCard?.id || !closesFor(a, w.branch)) continue;
            await d.approvals.close(a.id, `msg-autopilot: ${w.branch} 를 테스트·빌드 후 main 에 머지하고 ${unit} 재시작 (승인 아님)`, 'msg-autopilot').catch(() => false);
            acts.push({ item: a.id, cls: 'approval', act: '승인함 정리', result: `${w.branch} 머지됨`, ok: true });
          }
        } else if (res.retry) {
          for (const a of related) marks.approvals[a.id] = 'msg-autopilot: 다음 주기에 다시 머지 시도';
          delete st.ship[w.branch];
        } else {
          shipBlocked.push({ branch: w.branch, dir: w.dir, head: res.head ?? head, why: res.why, run });
          for (const a of related) marks.approvals[a.id] = `msg-autopilot: 막힘(${res.why.slice(0, 60)}) — 수리 작업으로 넘김`;
        }
      }
      const look = await lookCheckout(git, aiMsg).catch(() => null);
      const step = checkoutStep(st.checkout, look, now());
      if (step.act === 'file' && look) {
        const card = checkoutCard(tilde(aiMsg), look, step.next.since);
        const id = dry ? '예정' : await d.approvals.request({ ...card, from: 'msg-autopilot', mode: 'msg', kind: 'generic', key: CHECKOUT_STALE_KEY }).catch((e: unknown) => `실패: ${String(e).slice(0, 80)}`);
        acts.push({ item: tilde(aiMsg), cls: 'other', act: '체크아웃 정체 · 승인함 1건', result: `인덱스가 main 과 파일 ${look.files.length}개 다름 → ${id}`, ok: !id.startsWith('실패') });
        if (!dry) st.checkout = id.startsWith('실패') ? step.next : { ...step.next, card: id };
      } else if (step.act === 'close') {
        if (!dry) await d.approvals.close(step.card, 'msg-autopilot: ~/ai-msg 인덱스가 main 과 같아짐', 'msg-autopilot').catch(() => false);
        acts.push({ item: tilde(aiMsg), cls: 'other', act: '체크아웃 정체 해소', result: step.card, ok: true });
        if (!dry) st.checkout = undefined;
      } else if (!dry) st.checkout = step.next;
      // 자동 승인: an ai-msg card this loop did not take (no worktree, no finished run, locked) is not left reading
      // 「자동 승인 대기」 with nothing acting on it — it is the owner's, with the reason. A 보류 mark (the job's BRIEF·REPORT
      // says 머지 금지·오너 승인) is not taken either: it waits on the owner, so it is listed as the owner's
      if (autoOn) for (const a of pending) {
        const mark = marks.approvals[a.id];
        const heldMark = !!mark && /보류 —/.test(mark);
        if (!a.autoOk || a.locked || a.hook || !shipsHere(a) || closed.has(a.id) || marks.owner![a.id] || (mark && !heldMark) || st.auto?.[a.id]) continue;
        marks.owner![a.id] = heldMark ? `MSG 배포 루프가 보류함 (${mark!.replace(/^msg-autopilot:\s*보류 —\s*/, '')})` : 'MSG 배포 루프가 맡지 않은 브랜치 (작업 폴더·끝난 기록이 없거나 잠김)';
      }
      // other repos: one approval, never a merge
      for (const [dir, run] of doneByDir) {
        if (aiMsgDirs.has(dir) || [...aiMsgDirs].some((x) => dir.startsWith(x + '/'))) continue;
        const fact = await mergeFact(dir).catch(() => null);
        if (!fact || fact.mergedAt) continue;
        const key = `${tilde(fact.repo)}:${fact.branch}`;
        if (st.filed[key]) continue;
        const have = pending.find((a) => `${a.title}\n${a.detail}`.includes(fact.branch));
        if (have) { st.filed[key] = have.id; acts.push({ item: key, cls: 'done-unshipped', act: '승인함 (이미 있음)', result: have.id, ok: true }); continue; }
        if (run.locked || forbiddenReason(fact.branch, fact.repo)) { if (fresh(key, 'locked', 'chat')) acts.push({ item: key, cls: 'locked', act: '분류만 (잠김)', result: '해당 채팅 몫', ok: false }); continue; }
        if (dry) { acts.push({ item: key, cls: 'done-unshipped', act: '승인함 1건', result: '예정 (ai-msg 밖 레포는 머지하지 않음)', ok: true }); continue; }
        const id = await d.approvals.request({
          title: `머지·공개 결정: ${path.basename(fact.repo)} ${fact.branch}`.slice(0, 200),
          detail: `msg-autopilot: ${run.path} 가 STATUS: DONE 으로 끝났는데 ${fact.branch} 가 ${tilde(fact.repo)} 의 main 에 없습니다. 워크트리: ${tilde(dir)}\nai-msg 밖 레포라 autopilot 은 머지·배포하지 않습니다. 보고 요약: ${run.summary ?? run.status ?? ''}`.slice(0, 4000),
          from: 'msg-autopilot', mode: run.mode ?? 'msg', kind: 'pr-merge',
        }).catch((e: Error) => `실패: ${e.message}`);
        if (!id.startsWith('실패')) st.filed[key] = id; // a failed request is tried again next tick
        acts.push({ item: key, cls: 'done-unshipped', act: '승인함 1건 (머지 안 함)', result: id, ok: !id.startsWith('실패') });
      }

      /* 4. blocked: who can fix it */
      const handled = new Set<string>();
      const rootOf = fixRoots(st.fixes, runs);
      /** Fix runs already spent on a root: autopilot's own, and the loop's 수정 runs of the same chain. */
      const fixesFor = (root: string) => Object.keys(st.fixes).filter((sj) => rootOf(sj) === root).length
        + Math.max(0, ...runs.filter((x) => x.loop?.root === root).map((x) => x.loop?.fix ?? 0));
      const pendingIds = pending.map((a) => a.id);
      let cardsFiled = 0;
      /** The one 정하실 일 card a root gets (never a second one), then the run leaves 새는 곳. */
      const toOwner = async (r: RunItem, root: string, why: string, detail: string): Promise<void> => {
        const key = `owner:${root}`;
        const have = st.filed[key];
        const shown = priorMarks.runs[r.id]?.hide && /정하실 일/.test(priorMarks.runs[r.id]?.note ?? '');
        if (!have && !dry && cardsFiled < 3) {
          const title = `정하실 일: ${plainTitle(r.title)}`.slice(0, 200);
          const id = await d.approvals.request({ title, detail: `${detail}\n\n원래 작업: ${r.path}\n자동 수리는 더 보내지 않습니다. 정하시면 그대로 이어집니다.`.slice(0, 4000), from: 'msg-autopilot', mode: r.mode ?? 'msg', kind: 'generic', key: `msg-autopilot:owner:${root}`.slice(0, 120) }).catch(() => null);
          if (id) { st.filed[key] = id; cardsFiled++; }
        }
        const id = st.filed[key];
        if (id) marks.runs[r.id] = { note: `msg-autopilot: 정하실 일로 보냄 (${id}) — ${why}`, hide: true, at };
        if (!shown || !id) acts.push({ item: r.id, cls: 'blocked', act: '오너 몫으로 보냄', result: id ? `정하실 일 1건 · ${why}` : dry ? `예정 · ${why}` : `다음 주기에 정하실 일로 · ${why}`, ok: !!id || dry });
      };
      for (const b of shipBlocked) {
        handled.add(b.run.id);
        // one fix job per branch per 24 hours (a rebase gives the branch a new head each time: the head is not the key)
        let subject = `branch:${b.branch}@${b.head.slice(0, 12)}`;
        for (let i = 0; st.fixes[subject]; i++) subject = `branch:${b.branch}@${b.head.slice(0, 12)}${'abcdef'[i % 6]}${i >= 6 ? i : ''}`;
        const fx = recentBranchFix(st.fixes, b.branch, now());
        if (!fx && fixesFor(`branch:${b.branch}`) >= AP_MAX_TRIES) {
          await toOwner(b.run, `branch:${b.branch}`, `자동 수리 ${AP_MAX_TRIES}번으로도 main 에 못 올림`, `${b.branch} 를 main 에 올리려다 막혔습니다: ${redact(b.why)}. 자동 수리 ${AP_MAX_TRIES}번으로도 풀리지 않았습니다.`);
          continue;
        }
        if (fx) {
          const f = runs.find((x) => x.id === fx.run);
          if (f && (f.alive || f.working)) marks.runs[b.run.id] = { note: `msg-autopilot: 수리 작업 ${f.path} 진행 중`, hide: true, at };
          acts.push({ item: b.branch, cls: 'blocked', act: '수리 작업 (이미 보냄)', result: `${fx.run}${f ? ` · ${f.statusKind === 'none' ? (f.alive ? '실행 중' : '끝남') : f.statusKind}` : ''}`, ok: true });
          continue;
        }
        const cap = capWhy();
        if (cap) { acts.push({ item: b.branch, cls: 'blocked', act: '수리 작업 보내기', result: `미룸 — ${cap}`, ok: false }); continue; }
        const title = `자동 수리: ${b.branch} main 위로 다시 올리기`;
        const seat = await seatFor({ key: subject, prio: seatPrio({ kind: 'ship', text: `${b.run.title}\n${b.run.summary ?? ''}` }), title, code: true });
        if (!seat.engine) { acts.push({ item: b.branch, cls: 'blocked', act: '수리 작업 보내기', result: `미룸 — ${seat.why}`, ok: false }); continue; }
        const brief = [
          `# ${title}`, '',
          `msg-autopilot 이 \`${tilde(b.dir)}\` (브랜치 \`${b.branch}\`) 를 main 에 머지하려다 막혔습니다: ${redact(b.why)}`,
          `이 작업의 보고: ${b.run.path}/REPORT.md`, '',
          '## 할 일',
          `1. \`${tilde(b.dir)}\` 에서 \`git rebase main\` — 충돌은 양쪽 의도를 모두 살려 해결 (main 쪽 최근 변경을 지우지 말 것).`,
          '2. `npm test`, `npm run typecheck`, `npm run build` 가 모두 통과할 때까지 고치고 커밋. (테스트가 이유라면 위에 적힌 실패 파일·이름부터 — 경고 줄이 아니라 종료 코드와 실패한 테스트가 기준입니다.)',
          '3. REPORT.md 첫 줄 `STATUS: DONE` (또는 `STATUS: BLOCKED — 이유`). 머지·재시작은 msg-autopilot 이 다음 주기에 테스트 후 합니다.', '',
          '## 규칙',
          '- push 금지. main 에 머지 금지. ~/ai-msg 메인 체크아웃과 다른 워크트리는 수정 금지.',
          '- rm 으로 파일 삭제 금지. 서비스 유닛 재시작 금지.',
          '- 띄운 dev/preview 서버는 끝날 때 끄고 REPORT 에 `남긴 프로세스:` 를 적기.',
        ].join('\n');
        if (dry) { acts.push({ item: b.branch, cls: 'blocked', act: '수리 작업 보내기', result: '예정', ok: true }); continue; }
        const pk = onSeat(await pick(title, brief, tilde(b.dir)), seat);
        try {
          const res = await d.jobs.create({ mode: 'msg', engine: pk.engine, ...(pk.model ? { model: pk.model } : {}), brief, title, cwd: tilde(b.dir) });
          st.fixes[subject] = { run: res.run.id, at }; counted(res.run.id, pk.engine);
          marks.runs[b.run.id] = { note: `msg-autopilot: 수리 작업 ${res.jobDir} 진행 중`, hide: true, at };
          acts.push({ item: b.branch, cls: 'blocked', act: `수리 작업 보냄 (${pk.engine}${pk.model ? ` ${pk.model}` : ''})`, result: res.jobDir, ok: true });
        } catch (e) {
          acts.push({ item: b.branch, cls: 'blocked', act: '수리 작업 보내기', result: `거절: ${(e as Error).message.slice(0, 160)}`, ok: false });
        }
      }
      // 오너 체감 장애 first (seats.ts), then oldest-listed order as before
      const repairPrio = (r: RunItem) => seatPrio({ kind: 'repair', text: [r.title, r.status, r.reason].filter(Boolean).join('\n') });
      const isBlocked = (r: RunItem) => !handled.has(r.id) && !r.alive && !r.working && (r.statusKind === 'blocked' || r.statusKind === 'partial')
        && (r.root === 'jobs' || r.root === 'wt') && now() - endMs(r) <= BLOCKED_DAYS * 86400_000;
      // one root, one entry: the newest blocked run speaks for its chain, the older ones fold into it
      const newest = new Map<string, RunItem>();
      for (const r of runs) if (isBlocked(r)) { const k = rootOf(r.id); const n = newest.get(k); if (!n || endMs(r) > endMs(n)) newest.set(k, r); }
      for (const r of [...runs].sort((a, b) => repairPrio(a) - repairPrio(b))) {
        if (!isBlocked(r)) continue;
        const root = rootOf(r.id);
        const head = newest.get(root)!;
        if (head !== r) {
          marks.runs[r.id] = { note: `msg-autopilot: 같은 원래 작업의 앞선 실행 — 최신 ${head.path} 하나로 봄`, hide: true, at };
          if (!priorMarks.runs[r.id]?.hide) acts.push({ item: r.id, cls: 'blocked', act: '같은 작업으로 합침', result: `최신 ${head.id} 하나만 남김`, ok: true });
          continue;
        }
        const branch = root.startsWith('branch:') ? root.slice(7) : null;
        if (branch && onMain.has(branch)) {
          marks.runs[r.id] = { note: `msg-autopilot: ${branch} 는 이미 main 에 있음 — 지난 막힘`, hide: true, at };
          if (!priorMarks.runs[r.id]?.hide) acts.push({ item: r.id, cls: 'blocked', act: '새는 곳에서 뺌', result: `${branch} 가 이미 main 에 있음`, ok: true });
          continue;
        }
        const by = supersededBy(r, runs);
        if (by) { marks.runs[r.id] = { note: `msg-autopilot: 나중 실행 ${by.path} 가 끝내서 지난 막힘`, hide: true, at }; if (!priorMarks.runs[r.id]?.hide) acts.push({ item: r.id, cls: 'blocked', act: '새는 곳에서 뺌', result: `${by.id} 가 DONE 으로 대신함`, ok: true }); continue; }
        if (r.limitHit) { if (fresh(r.id, 'blocked', 'limit')) acts.push({ item: r.id, cls: 'blocked', act: '분류만', result: '한도 걸림 — 리셋 후 다시', ok: false }); continue; }
        if (r.locked) { if (fresh(r.id, 'locked', r.locked)) acts.push({ item: r.id, cls: 'locked', act: '분류만 (잠김)', result: `${r.locked} — 해당 채팅 몫`, ok: false }); continue; }
        const text = [r.status, r.reason, r.summary].filter(Boolean).join('\n');
        const report = (await d.jobs.read(r.id, 'report').catch(() => ({ text: '' }))).text.slice(0, 64 * 1024);
        // waits on the owner (a pending card it names, or `오너: …`): theirs at once, no fix job
        // the card it waited on was decided: continue once (approved) or keep the lesson (rejected); never twice
        const rv = resumeVerdict(report, pending, decidedCards);
        const done = st.resumed[r.id];
        if (done) {
          marks.runs[r.id] = { note: `msg-autopilot: 승인함 ${done.cards.join(', ')} ${done.status === 'approved' ? `승인 → 이어서 ${done.run ?? ''}` : '거절 — 이어가지 않음'}`.trim(), hide: true, at };
          continue;
        }
        // only waiting on another live process (its REPORT says no owner step is needed): no card, no fix job until it ends
        // a day at most: past that a PID may be someone else's, and the run goes the old way
        const waitPid = now() - endMs(r) <= 86400_000 && await waitsOnLiveProcess(`${text}\n${report.slice(0, 16 * 1024)}`, async (pid) => !!(await proc(pid))?.alive);
        if (waitPid) {
          marks.runs[r.id] = { note: `msg-autopilot: 다른 프로세스 PID ${waitPid} 가 끝나길 기다림 — 오너 몫 아님`, hide: true, at };
          if (!priorMarks.runs[r.id]?.hide) acts.push({ item: r.id, cls: 'blocked', act: '기다림 (다른 프로세스)', result: `PID ${waitPid} 실행 중 · 카드·자동 수리 안 보냄`, ok: true });
          continue;
        }
        if (rv.kind === 'rejected') {
          st.resumed[r.id] = { cards: rv.ids, status: 'rejected', at };
          marks.runs[r.id] = { note: `msg-autopilot: 승인함 ${rv.ids.join(', ')} 거절 — 이어가지 않음`, hide: true, at };
          acts.push({ item: r.id, cls: 'blocked', act: '거절됨 — 교훈만 남김', result: rv.notes.join(' · ').slice(0, 300), ok: true });
          continue;
        }
        if (rv.kind === 'approved') {
          const cap = capWhy();
          if (cap) { acts.push({ item: r.id, cls: 'blocked', act: '승인 후 이어서 보내기', result: `미룸 — ${cap}`, ok: false }); continue; }
          const cwd = r.root === 'wt' ? r.path : r.cwd && expand(r.cwd) !== aiMsg ? r.cwd : r.path;
          const title = `이어서: ${plainTitle(r.title)}`.slice(0, 120);
          const brief = resumeBrief({ title: plainTitle(r.title), path: r.path, cwd: r.cwd ? tilde(expand(r.cwd)) : null, notes: rv.notes, why: redact((r.reason ?? r.status ?? '').slice(0, 300)) });
          if (forbiddenReason(title, brief) || hasSecret(brief)) { acts.push({ item: r.id, cls: 'locked', act: '분류만', result: '브리프가 가드에 걸림 — 오너/해당 채팅 몫', ok: false }); continue; }
          const seat = await seatFor({ key: `resume:${r.id}`, prio: repairPrio(r), title, code: r.root === 'wt' || !!r.cwd });
          if (!seat.engine) { acts.push({ item: r.id, cls: 'blocked', act: '승인 후 이어서 보내기', result: `미룸 — ${seat.why}`, ok: false }); continue; }
          if (dry) { acts.push({ item: r.id, cls: 'blocked', act: '승인 후 이어서 보내기', result: `예정 · ${rv.ids.join(', ')}`, ok: true }); continue; }
          const pk = onSeat(await pick(title, brief, cwd), seat);
          try {
            const res = await d.jobs.create({ mode: r.mode ?? 'msg', engine: pk.engine, ...(pk.model ? { model: pk.model } : {}), brief, title, cwd, worktreeOnly: true });
            st.resumed[r.id] = { cards: rv.ids, status: 'approved', run: res.run.id, at }; counted(res.run.id, pk.engine);
            marks.runs[r.id] = { note: `msg-autopilot: 승인함 ${rv.ids.join(', ')} 승인 → 이어서 ${res.jobDir}`, hide: true, at };
            acts.push({ item: r.id, cls: 'blocked', act: `승인 후 이어서 보냄 (${pk.engine}${pk.model ? ` ${pk.model}` : ''})`, result: res.jobDir, ok: true });
          } catch (e) {
            acts.push({ item: r.id, cls: 'blocked', act: '승인 후 이어서 보내기', result: `거절: ${(e as Error).message.slice(0, 160)}`, ok: false });
          }
          continue;
        }
        const ow = ownerWait(`${text}\n${report.split('\n').slice(0, 40).join('\n')}`, pendingIds);
        const why = (r.reason ?? r.status ?? '').replace(/^STATUS:\s*BLOCKED\s*[:—-]?\s*/i, '').slice(0, 140);
        if (ow.ids.length) {
          marks.runs[r.id] = { note: `msg-autopilot: 승인함 카드 ${ow.ids.join(', ')} 를 기다림 — 정해지면 이어감`, hide: true, at };
          if (!priorMarks.runs[r.id]?.hide) acts.push({ item: r.id, cls: 'blocked', act: '오너 몫 (승인함에 이미 있음)', result: `${ow.ids.join(', ')} 를 기다림 · 자동 수리 안 보냄`, ok: true });
          continue;
        }
        if (ow.owner) { await toOwner(r, root, why || '오너 결정 필요', `막힌 이유 (보고 그대로): ${redact(why)}`); continue; }
        if (triage(text) === 'unclear') { if (fresh(r.id, 'blocked', `unclear:${why}`)) acts.push({ item: r.id, cls: 'blocked', act: '분류만 (이유가 불분명)', result: why, ok: false }); continue; }
        const fx = st.fixes[r.id];
        if (fx) {
          const f = runs.find((x) => x.id === fx.run);
          if (f && (f.alive || f.working)) marks.runs[r.id] = { note: `msg-autopilot: 수리 작업 ${f.path} 진행 중`, hide: true, at };
          else if (f?.statusKind === 'done') marks.runs[r.id] = { note: `msg-autopilot: 수리 작업 ${f.path} 가 끝냄`, hide: true, at };
          if (!marks.runs[r.id] || !priorMarks.runs[r.id]?.hide) acts.push({ item: r.id, cls: 'blocked', act: '수리 작업 (이미 보냄)', result: `${fx.run}${f ? ` · ${f.alive || f.working ? '실행 중' : f.statusKind}` : ''}`, ok: true });
          continue;
        }
        // the root's fixes are spent: one card for the owner, no third fix job
        const used = fixesFor(root);
        if (used >= AP_MAX_TRIES) { await toOwner(r, root, `자동 수리 ${used}번으로도 안 풀림`, `막힌 이유 (보고 그대로): ${redact(why)}\n같은 원래 작업에 수리를 ${used}번 보냈는데도 풀리지 않았습니다.`); continue; }
        const cap = capWhy();
        if (cap) { acts.push({ item: r.id, cls: 'blocked', act: '수리 작업 보내기', result: `미룸 — ${cap}`, ok: false }); continue; }
        const cwd = r.root === 'wt' ? r.path : r.cwd && expand(r.cwd) !== aiMsg ? r.cwd : r.path;
        const reason = redact((r.reason ?? r.status ?? '').slice(0, 600));
        const title = `자동 수리: ${r.title}`.slice(0, 120);
        const brief = [
          `# ${title}`, '',
          `msg-autopilot 이 막힌 작업을 넘깁니다. 원래 작업 폴더: \`${r.path}\` — 그 REPORT.md 와 BRIEF.md 를 먼저 읽으세요.`,
          `막힌 이유 (보고 그대로): ${reason}`, '',
          '## 할 일',
          '1. 막힌 이유가 아직 유효한지 확인 (이미 풀렸을 수 있음: 선행 작업이 끝났거나 환경이 바뀜).',
          '2. 빌드·테스트·환경·타이머·충돌처럼 에이전트가 고칠 수 있는 것이면 고치고, 원래 작업의 완료 조건을 다시 확인.',
          '3. 돈·키·삭제·공개 배포·오너 결정이 필요하면 고치지 말고 `STATUS: BLOCKED — 오너: <무엇을>` 으로 끝내기.',
          '4. REPORT.md 첫 줄 `STATUS: DONE|BLOCKED`.', '',
          '## 규칙',
          '- push 금지. main 머지·서비스 재시작 금지 (ai-msg 브랜치는 msg-autopilot 이 테스트 후 머지).',
          '- rm 으로 파일 삭제 금지. 키·시크릿 출력 금지.',
          '- 띄운 dev/preview 서버는 끝날 때 끄고 REPORT 에 `남긴 프로세스:` 를 적기.',
        ].join('\n');
        if (forbiddenReason(title, brief) || hasSecret(brief)) { acts.push({ item: r.id, cls: 'locked', act: '분류만', result: '브리프가 가드에 걸림 — 오너/해당 채팅 몫', ok: false }); continue; }
        const seat = await seatFor({ key: `fix:${r.id}`, prio: repairPrio(r), title, code: r.root === 'wt' || !!r.cwd });
        if (!seat.engine) { acts.push({ item: r.id, cls: 'blocked', act: '수리 작업 보내기', result: `미룸 — ${seat.why}`, ok: false }); continue; }
        if (dry) { acts.push({ item: r.id, cls: 'blocked', act: '수리 작업 보내기', result: `예정 · ${reason.slice(0, 100)}`, ok: true }); continue; }
        const pk = onSeat(await pick(title, brief, cwd), seat);
        try {
          const res = await d.jobs.create({ mode: r.mode ?? 'msg', engine: pk.engine, ...(pk.model ? { model: pk.model } : {}), brief, title, cwd });
          st.fixes[r.id] = { run: res.run.id, at }; counted(res.run.id, pk.engine);
          marks.runs[r.id] = { note: `msg-autopilot: 수리 작업 ${res.jobDir} 진행 중`, hide: true, at };
          acts.push({ item: r.id, cls: 'blocked', act: `수리 작업 보냄 (${pk.engine}${pk.model ? ` ${pk.model}` : ''})`, result: res.jobDir, ok: true });
        } catch (e) {
          acts.push({ item: r.id, cls: 'blocked', act: '수리 작업 보내기', result: `거절: ${(e as Error).message.slice(0, 160)}`, ok: false });
        }
      }

      /* 5. what the hub shows, and the record */
      if (!dry) {
        // a fix job that is still live keeps its blocked run off 새는 곳 even when this tick did not touch it
        const prevMarks = await readMarks(d.root);
        for (const [id, m] of Object.entries(prevMarks.runs)) if (!marks.runs[id] && /수리 작업/.test(m.note)) {
          const fx = Object.entries(st.fixes).find(([s]) => s === id)?.[1];
          const f = fx ? runs.find((x) => x.id === fx.run) : undefined;
          if (f && (f.alive || f.working)) marks.runs[id] = m;
        }
        await writeMarks(d.root, marks);
        // an item that was not classified this tick is logged afresh if it comes back
        for (const k of Object.keys(st.seen)) if (!seenNow.has(k)) delete st.seen[k];
        const cutoff = now() - 7 * 86400_000;
        st.events = st.events.filter((e) => Date.parse(e.at) >= cutoff).slice(-300);
        st.stages = tallyStages(st.stages ?? {}, acts);
        await saveState(st);
        await fs.writeFile(`${p.metrics}.tmp`, JSON.stringify(loopMetrics(st, now()), null, 2) + '\n', { mode: 0o600 });
        await fs.rename(`${p.metrics}.tmp`, p.metrics);
        // one file every loop stage writes into: what each stage did today (stages.json, read-only for the hub)
        await fs.writeFile(`${p.stages}.tmp`, JSON.stringify(stagesView(st, dailyCap, at), null, 2) + '\n', { mode: 0o600 });
        await fs.rename(`${p.stages}.tmp`, p.stages);
        await this.record(acts, at);
        // the queue's one drain signal for everything merged since the last one (this tick's and other jobs')
        const fl = await deploy.flush().catch((e: unknown) => ({ action: 'error', why: String(e) }));
        if (fl.action === 'signaled') acts.push({ item: 'deploy-queue', cls: 'other', act: '재시작 신호 1회', result: `${unit} drain 시작 (요청 ${(fl as { pending: number }).pending}건 묶음)`, ok: true });
      }
      return acts;
    },

    /**
     * 정하실 일 tidy: pending cards the disk already answers go to superseded/ with the reason (approvals.close: state only,
     * restorable with unshelve). `dry` decides and changes nothing. Returns the cards closed (or that would be).
     */
    async tidy(o: { dry?: boolean; cards?: ApprovalItem[]; runs?: RunItem[] } = {}): Promise<{ closed: { id: string; title: string; reason: string }[]; kept: ApprovalItem[] }> {
      const cards = o.cards ?? (await d.approvals.list().catch(() => ({ pending: [] as ApprovalItem[] }))).pending;
      // the cards are days old: their jobs fell out of the tick's 400 newest runs
      const runs = o.runs ?? await d.jobs.list(3000);
      const verdicts = await tidyVerdicts(cards, {
        merged: d.tidyFacts?.merged ?? gitMerged(d.home), commits: d.tidyFacts?.commits ?? liveCommitFacts(d.home),
        runs, replacedBy: supersededBy, aiMsg: '~/ai-msg',
      });
      const closed: { id: string; title: string; reason: string }[] = [];
      for (const a of cards) {
        const reason = verdicts.get(a.id);
        if (!reason) continue;
        if (!o.dry && !(await d.approvals.close(a.id, `msg-autopilot: ${reason} — 정하실 일 자동 정리 (승인 아님, 되돌릴 수 있음)`, 'msg-autopilot').catch(() => false))) continue;
        closed.push({ id: a.id, title: a.title, reason });
      }
      return { closed, kept: cards.filter((a) => !closed.some((c) => c.id === a.id)) };
    },

    /**
     * Ship one finished run's ai-msg worktree branch (the run's own worktree, or the one its REPORT names). Refuses
     * locked runs, runs still going, and anything that is not an ai-msg worktree. Same pipeline as the tick's ship step.
     */
    async shipRun(run: RunItem): Promise<{ ok: boolean; why: string; merged?: string }> {
      if (await fs.access(stopFile).then(() => true, () => false)) return { ok: false, why: '멈춤 스위치' };
      if (run.alive || run.working) return { ok: false, why: '아직 실행 중' };
      const dir = run.root === 'wt' ? expand(run.path) : (() => { const w = workTreeOf(run.summary ?? ''); return w ? expand(w) : null; })()
        ?? (run.root === 'jobs' ? await d.jobs.read(run.id, 'report').then((r) => { const w = workTreeOf(r.text); return w ? expand(w) : null; }, () => null) : null);
      if (!dir) return { ok: false, why: '워크트리를 찾지 못함' };
      const { out } = await git(aiMsg, ['worktree', 'list', '--porcelain']);
      const block = out.split('\n\n').find((b) => b.startsWith(`worktree ${dir}\n`));
      const branch = block ? /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] : null;
      if (!branch || branch === 'main' || dir === aiMsg) return { ok: false, why: 'ai-msg 워크트리 브랜치가 아님' };
      const lock = await this.shipLock(dir, branch, run);
      if (lock) return { ok: false, why: `잠김 · ${lock}` };
      const held = await this.shipHeld(dir, branch, run);
      if (held) return { ok: false, why: `머지 보류 · ${held}` };
      const hold = await shipHold({ dir: path.join(d.root, 'loop'), run, now: now() }).catch(() => null);
      if (hold) return { ok: false, why: `루프 검증 보류 · ${hold}` };
      const res = await this.ship(dir, branch);
      return res.ok ? { ok: true, why: res.why, merged: res.head } : { ok: false, why: res.why };
    },

    /** Why this branch may not be merged by the hub: a locked mode, a trading word in the title, files or commits. */
    async shipLock(dir: string, branch: string, run: RunItem): Promise<string | null> {
      if (run.mode && isLockedMode(run.mode)) return `mode ${run.mode}`;
      const files = (await git(dir, ['diff', '--name-only', `main...${branch}`])).out;
      const subjects = (await git(dir, ['log', '--format=%s', `main..${branch}`])).out;
      const why = forbiddenReason(run.title, branch, files, subjects);
      return why ? `브랜치 내용: ${why}` : null;
    },

    /** Why a mark-held branch still needs the owner under 자동 승인: what it changes (files, commit subjects, added lines) or another open card about it, or null. */
    async autoMergeWhy(dir: string, branch: string, run: RunItem, card: ApprovalItem, others: ApprovalItem[] = []): Promise<string | null> {
      // another open card about the same branch that is the owner's keeps the merge the owner's too
      for (const o of others) { const v = autoApproveOf(o); if (!v.auto && v.why !== '자동 처리 목록에 없는 일') return `같은 브랜치의 다른 카드: ${v.why}`; }
      const files = (await git(dir, ['diff', '--name-only', `main...${branch}`])).out;
      const subjects = (await git(dir, ['log', '--format=%s', `main..${branch}`])).out;
      const v = autoApproveOf({ kind: 'pr-merge', title: card.title, humanTitle: run.title, humanSummary: run.summary ?? null, detail: card.detail, extra: `${files}\n${subjects}` });
      if (!v.auto) return v.why;
      const added = (await git(dir, ['diff', '-U0', `main...${branch}`])).out.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).join('\n');
      return hasSecret(added) ? '바뀐 줄에 비밀 값처럼 보이는 것' : null;
    },

    /** Why the owner (not a rule of the box) keeps this branch out of an auto-merge: hold.json, a mark in its job's texts, WIP. */
    async shipHeld(dir: string, branch: string, run: RunItem): Promise<string | null> {
      const listed = (await readHold(d.home))[branch];
      if (listed) return `hold.json · ${listed}`;
      // the owner's 「머지 승인」 on the 개요 clears the marks — for the head they approved, not a later one
      const released = (await readReleased(d.home))[branch];
      if (released && (await git(dir, ['rev-parse', branch])).out.trim() === released.head) return null;
      const text = (what: 'brief' | 'report') => d.jobs.read(run.id, what).then((r) => r.text, () => '');
      const subjects = (await git(dir, ['log', '--format=%s', `main..${branch}`])).out;
      return holdMark({ brief: await text('brief'), report: await text('report'), subjects });
    },

    /** rebase → test → build → ff-merge → build + build:server → restart. `retry`: nothing went wrong with the branch. */
    async ship(dir: string, branch: string): Promise<{ ok: boolean; retry?: boolean; noop?: boolean; why: string; failed?: string[]; head?: string; main?: string }> {
      const dirty = (await git(dir, ['status', '--porcelain', '--untracked-files=no'])).out.trim();
      if (dirty) return { ok: false, why: '워크트리에 커밋 안 된 변경이 있음' };
      const top = (await git(aiMsg, ['rev-parse', '--abbrev-ref', 'HEAD'])).out.trim();
      if (top !== 'main') return { ok: false, retry: true, why: `~/ai-msg 메인 체크아웃이 ${top} 브랜치 — 다음 주기` };
      // the main checkout may carry someone's uncommitted files (studio/games/*.json): fine unless the branch touches them
      const mainDirty = (await git(aiMsg, ['status', '--porcelain', '--untracked-files=no'])).out.split('\n').map((l) => l.slice(3).trim()).filter(Boolean);
      const touches = new Set((await git(dir, ['diff', '--name-only', `main...${branch}`])).out.split('\n').filter(Boolean));
      const overlap = mainDirty.filter((f) => touches.has(f));
      if (overlap.length) return { ok: false, retry: true, why: `~/ai-msg 메인 체크아웃의 커밋 안 된 파일과 겹침 (${overlap.slice(0, 3).join(', ')}) — 다음 주기` };
      const rb = await git(dir, ['rebase', 'main'], 120_000);
      if (rb.code !== 0) {
        const files = (await git(dir, ['diff', '--name-only', '--diff-filter=U'])).out.trim().split('\n').filter(Boolean);
        await git(dir, ['rebase', '--abort']);
        const head = (await git(dir, ['rev-parse', branch])).out.trim();
        return { ok: false, why: `main 충돌: 파일 ${files.length || '?'}개 (${files.slice(0, 4).map((f) => path.basename(f)).join(', ')})`, head };
      }
      const head = (await git(dir, ['rev-parse', branch])).out.trim();
      const mainHead = (await git(aiMsg, ['rev-parse', 'main'])).out.trim();
      // the same patches were already put on main (cherry-picked): the rebase dropped them, nothing to ship
      if ((await git(dir, ['rev-list', '--count', `main..${branch}`])).out.trim() === '0') return { ok: true, noop: true, why: '이미 main 에 같은 변경이 있음 (rebase 뒤 남은 커밋 0) — 재시작 안 함', head, main: mainHead };
      const test = await sh(['npm', 'test', '--silent', '--', '--retry=2'], { cwd: dir, timeoutMs: 20 * 60_000 });
      // pass = exit code 0, whatever else the output says (SQLite/Node warnings are noise); a failure names its tests
      if (test.code !== 0) { const f = testFailureWhy(test.code, test.out); return { ok: false, why: f.why, failed: f.failed, head, main: mainHead }; }
      // vitest does not type-check: main sat broken under tsc for a day with every job green (audit M-typecheck)
      const types = await sh(['npm', 'run', 'typecheck', '--silent'], { cwd: dir, timeoutMs: 10 * 60_000 });
      if (types.code !== 0) return { ok: false, why: `타입 검사 실패: ${tail(types.out, 200)}`, head, main: mainHead };
      const build = await sh(['npm', 'run', 'build', '--silent'], { cwd: dir, timeoutMs: 15 * 60_000 });
      if (build.code !== 0) return { ok: false, why: `빌드 실패: ${tail(build.out, 200)}`, head, main: mainHead };
      const merge = await git(aiMsg, ['merge', '--ff-only', branch]);
      if (merge.code !== 0) return { ok: false, retry: true, why: `ff 머지 안 됨 (main 이 그 사이 움직임): ${tail(merge.out, 120)}` };
      const b1 = await sh(['npm', 'run', 'build', '--silent'], { cwd: aiMsg, timeoutMs: 15 * 60_000 });
      const b2 = b1.code === 0 ? await sh(['npm', 'run', 'build:server', '--silent'], { cwd: aiMsg, timeoutMs: 10 * 60_000 }) : b1;
      if (b2.code !== 0) return { ok: false, why: `머지 후 ~/ai-msg 빌드 실패 (재시작 안 함): ${tail(b2.out, 160)}`, head, main: mainHead };
      // never `systemctl restart` here: a second signal while the unit drains forces it and cuts the owner's running turns
      const short = head.slice(0, 7);
      await deploy.request('msg-autopilot', short);
      return { ok: true, why: `main ${short} 머지 · 빌드 · ${unit} 재시작은 배포 큐에 요청 (최대 20분에 1번 모아서, drain)`, head, main: mainHead };
    },

    /** ~/wiki/log/autopilot/<day>.md, the activity feed line, ~/.msg/autopilot/ticks.jsonl. Only ticks that did something. */
    async record(acts: ApAction[], at: string) {
      const did = acts.filter((a) => a.ok || a.cls === 'blocked' || a.cls === 'stalled' || a.cls === 'leftover');
      await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
      await fs.appendFile(p.log, JSON.stringify({ ts: at, acts }) + '\n', { mode: 0o600 });
      if (!did.length) return;
      const day = kstDay(Date.parse(at));
      const hhmm = new Date(Date.parse(at) + 9 * 3600_000).toISOString().slice(11, 16);
      const file = path.join(wikiDir, `${day}.md`);
      await fs.mkdir(wikiDir, { recursive: true });
      const head = await fs.access(file).then(() => '', () => `# msg-autopilot ${day}\n\n| 시각 | 항목 | 조치 | 결과 |\n|---|---|---|---|\n`);
      const cell = (t: string) => redact(t).replace(/\|/g, '/').replace(/\n/g, ' ');
      await fs.appendFile(file, head + did.map((a) => `| ${hhmm} | ${cell(a.item)} | ${cell(a.act)} | ${cell(a.result)} |`).join('\n') + '\n');
      const okN = did.filter((a) => a.ok).length;
      const line = { ts: at, bot: 'msg-autopilot', title: '자동 처리 (msg-autopilot)', status: 'done', detail: `${hhmm} 처리 ${okN}건 · 남김 ${did.length - okN}건 — ${did.slice(0, 4).map((a) => `${a.act}: ${a.item.replace(/^jobs:/, '')}`).join(' · ')}`.slice(0, 600) };
      await fs.mkdir(path.dirname(p.activity), { recursive: true, mode: 0o700 });
      await fs.appendFile(p.activity, JSON.stringify(line) + '\n', { mode: 0o600 });
    },
  };
}

export type AutopilotService = ReturnType<typeof createAutopilot>;
