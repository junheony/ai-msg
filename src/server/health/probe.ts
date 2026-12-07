/**
 * 헬스 워치의 눈: everything judge.ts needs, read-only — HTTP GETs to ai-msg on 127.0.0.1, /proc of its main pid,
 * `systemctl --user show`, the last 5 minutes of its journal, the deploy queue's pending.json, ~/jobs run logs, the
 * disk and the MSG timers' last result. Nothing is started, stopped or written here. Every read has its own timeout and
 * a failed one is a null fact, never a throw. The login cookie is derived in memory from ~/.config/deck/token and never
 * printed or logged.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DataFact, Facts, HttpFact, LocalStalled } from './judge';
import { scheduleOf, type DeployRequest } from '../hub/controls/deployQueue';

export const UNIT = 'ai-msg.service';
export const MSG_TIMERS = ['msg-autopilot', 'msg-loop', 'msg-org', 'msg-boss', 'msg-proposals-review', 'msg-usage-audit', 'msg-boss-weekly', 'msg-sr-refresh'];

const sh = (cmd: string, args: string[], timeout = 5000): Promise<string | null> => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? null : String(out)));
});

/** Long hex runs (tokens, cookies) out of anything that goes into latest.json. */
export const redactLine = (s: string): string => s.replace(/\b[0-9a-f]{32,}\b/gi, '…').replace(/(bot)\d+:[\w-]{20,}/g, '$1…').slice(0, 200);

export interface ProbeOpts {
  home: string;
  base?: string;
  /** systemd unit to watch (tests point it elsewhere). */
  unit?: string;
  now?: () => number;
  /** false: skip the two data reads this tick (they timed out last time; a slow server keeps computing an abandoned one). */
  data?: boolean;
  /** Jobs a person already looked at (ack-jobs.json): hidden from the 서버 작업 check until they run again. */
  acked?: Record<string, number>;
}

async function cookie(home: string): Promise<string | null> {
  try {
    const t = (await fs.readFile(path.join(home, '.config', 'deck', 'token'), 'utf8')).trim();
    return /^[0-9a-f]{64}$/.test(t) ? `deck_session=${createHash('sha256').update(`deck-cookie:${t}`).digest('hex')}` : null;
  } catch { return null; }
}

async function get(url: string, timeoutMs: number, headers: Record<string, string> = {}): Promise<HttpFact & { body: string | null }> {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    const body = await r.text();
    return { status: r.status, ms: Date.now() - t0, body };
  } catch (e) {
    const name = (e as Error).name;
    return { status: null, ms: Date.now() - t0, err: name === 'TimeoutError' || name === 'AbortError' ? `${Math.round(timeoutMs / 1000)}초 안에 답 없음` : redactLine((e as Error).message), body: null };
  }
}

function countOf(body: string | null, pick: (j: Record<string, unknown>) => unknown): number | null {
  if (!body) return null;
  try { const v = pick(JSON.parse(body) as Record<string, unknown>); return Array.isArray(v) ? v.length : null; } catch { return null; }
}

export async function systemdShow(unit: string): Promise<{ pid: number | null; activeSince: number | null; nRestarts: number | null }> {
  const out = await sh('systemctl', ['--user', 'show', unit, '-p', 'MainPID', '-p', 'NRestarts', '-p', 'ActiveEnterTimestampMonotonic']);
  if (out === null) return { pid: null, activeSince: null, nRestarts: null };
  const kv = Object.fromEntries(out.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const pid = Number(kv.MainPID);
  const mono = Number(kv.ActiveEnterTimestampMonotonic);
  // monotonic µs since boot → wall ms, via /proc/uptime
  let activeSince: number | null = null;
  if (mono > 0) {
    const up = Number((await fs.readFile('/proc/uptime', 'utf8').catch(() => '')).split(' ')[0]);
    if (up > 0) activeSince = Date.now() - (up * 1000 - mono / 1000);
  }
  return { pid: Number.isInteger(pid) && pid > 0 ? pid : null, activeSince, nRestarts: Number.isFinite(Number(kv.NRestarts)) && kv.NRestarts !== '' ? Number(kv.NRestarts) : null };
}

async function fdCount(pid: number): Promise<number | null> {
  try { return (await fs.readdir(`/proc/${pid}/fd`)).length; } catch { return null; }
}
async function rssKb(pid: number): Promise<number | null> {
  const m = /VmRSS:\s+(\d+)\s*kB/.exec(await fs.readFile(`/proc/${pid}/status`, 'utf8').catch(() => ''));
  return m ? Number(m[1]) : null;
}

export async function journal5(unit: string): Promise<Facts['aimsg']['journal']> {
  const out = await sh('journalctl', ['--user', '-u', unit, '--since', '-5min', '-o', 'cat', '--no-pager', '-q'], 8000);
  if (out === null) return null;
  let http500 = 0, errCodes = 0;
  const sample: string[] = [];
  for (const l of out.split('\n')) {
    const is500 = /\b500\b/.test(l) && /http/i.test(l);
    const isErr = /\bERR_[A-Z_]+\b/.test(l);
    if (is500) http500++;
    else if (isErr) errCodes++;
    if ((is500 || isErr) && sample.length < 3) sample.push(redactLine(l));
  }
  return { http500, errCodes, sample };
}

/** The queue's pending.json, and a restart already signalled (SIGUSR2 drain) whose new process has not served yet. */
async function deployPending(home: string, pid: number | null): Promise<Facts['deploy']> {
  const q = path.join(home, '.msg', 'deploy-queue');
  let pending: DeployRequest[];
  try {
    const v = JSON.parse(await fs.readFile(path.join(q, 'pending.json'), 'utf8')) as unknown;
    if (!Array.isArray(v)) return null;
    pending = v.filter((r): r is DeployRequest => !!r && typeof r.at === 'number').map((r) => ({ id: String(r.id), by: String(r.by), ref: String(r.ref), at: r.at, ...(r.urgent ? { urgent: true } : {}) }));
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null; pending = []; }
  const st = JSON.parse(await fs.readFile(path.join(q, 'state.json'), 'utf8').catch(() => '{}')) as { lastSignalAt?: number; signalPid?: number | null };
  pending = unserved(pending, st, pid);
  const applyAt = scheduleOf(pending, { lastSignalAt: typeof st.lastSignalAt === 'number' ? st.lastSignalAt : 0, signalPid: null }, Date.now()).applyAt;
  return { pending, drainingSince: await drainingSince(q, pid), applyAt };
}

/**
 * What the queue still has to restart for. Once ai-msg runs under another pid than the one signalled, the requests from
 * before that signal were served — the queue drops them only at its next flush (deployQueue.flush, same rule), and until
 * then they read as 배포 대기 and held the watch's own restart (11-16 15:44 → 15:59).
 */
export function unserved<T extends { at: number }>(pending: T[], st: { lastSignalAt?: number; signalPid?: number | null }, pid: number | null): T[] {
  if (!pid || typeof st.signalPid !== 'number' || st.signalPid === pid || typeof st.lastSignalAt !== 'number') return pending;
  return pending.filter((r) => r.at > st.lastSignalAt!);
}

/**
 * The last `signal` with no `served` after it (log.jsonl tail): a restart is under way since then — unless ai-msg already
 * runs under another pid than the one signalled. The queue writes `served` only at its next flush (12-minute batches), so
 * without the pid a finished restart read as 진행 중 until the next deploy and held every action (11-16 15:03 → 15:20+).
 */
export async function drainingSince(queueDir: string, pid: number | null = null): Promise<number | null> {
  try {
    const lines = (await fs.readFile(path.join(queueDir, 'log.jsonl'), 'utf8')).trim().split('\n').slice(-50).reverse();
    for (const l of lines) {
      const e = JSON.parse(l) as { ev?: string; ts?: string; pid?: number };
      if (e.ev === 'served') return null;
      if (e.ev === 'signal') return pid && typeof e.pid === 'number' && e.pid !== pid ? null : Date.parse(e.ts ?? '') || null;
    }
  } catch { /* no log: nothing under way */ }
  return null;
}

/** ~/jobs/* that ended on ask-claude's 시간 초과 in the last day without a REPORT.md. */
/** acked: name/run id → when a person (or `msg-health ack-jobs`) looked at it; a job is hidden only if it has not run since. */
export async function timedOutJobs(home: string, now: number, acked: Record<string, number> = {}): Promise<string[] | null> {
  const dir = path.join(home, 'jobs');
  let names: string[];
  try { names = await fs.readdir(dir); } catch { return null; }
  const out: string[] = [];
  await Promise.all(names.map(async (n) => {
    const log = path.join(dir, n, 'run.log');
    const st = await fs.stat(log).catch(() => null);
    if (!st || now - st.mtimeMs > 86_400_000 || (acked[n] ?? 0) >= st.mtimeMs) return;
    const fh = await fs.open(log, 'r').catch(() => null);
    if (!fh) return;
    let tail = '';
    try {
      const len = Math.min(st.size, 4096);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, st.size - len);
      tail = buf.toString('utf8');
    } finally { await fh.close(); }
    // the last run in the log (a resumed job appends): only its own end counts
    const last = tail.slice(tail.lastIndexOf('→ Claude') >= 0 ? tail.lastIndexOf('→ Claude') : 0);
    if (!/시간 초과\(timeout\)/.test(last)) return;
    const has = await Promise.all(['REPORT.md', 'out/REPORT.md'].map((f) => fs.access(path.join(dir, n, f)).then(() => true, () => false)));
    if (!has.some(Boolean)) out.push(n);
  }));
  return out.sort();
}

export const STALL_GRACE_MS = 10 * 60_000;
export const STALL_OVER_MS = 15 * 60_000;
const JOB_WINDOW_MS = 86_400_000;

export interface LocalStalledOpts {
  /** Job names whose process is still running (cwd or pid file). Tests inject this. */
  running?: Set<string>;
  /** job name → process start (ms). Tests inject this; live ticks read /proc. */
  startedAt?: Record<string, number>;
  /** job name → ask-claude -t seconds. Tests inject this. */
  tLimitSec?: Record<string, number>;
}

const hasReport = async (dir: string): Promise<boolean> => {
  const hits = await Promise.all(['REPORT.md', 'out/REPORT.md'].map((f) => fs.access(path.join(dir, f)).then(() => true, () => false)));
  return hits.some(Boolean);
};

/** Owner bot: BRIEF field first, then a well-known dir prefix. Not account.txt (that is the Claude seat). */
export function ownerOfJob(name: string, brief: string): string {
  const m = /^(?:owner|bot|담당(?:\s*봇)?|의뢰)\s*[:：]\s*(.+)$/im.exec(brief);
  if (m) return m[1]!.trim().slice(0, 80);
  const m2 = /담당(?: 점검)?:\s*([^\n—\-]+)/.exec(brief);
  if (m2) return m2[1]!.trim().slice(0, 80);
  if (name.startsWith('nox-')) return 'nox';
  if (name.startsWith('ioc-')) return 'ioc';
  if (name.startsWith('space-')) return 'space';
  if (name.startsWith('han-')) return 'han';
  if (name.startsWith('rwa-')) return 'rwa';
  if (name.startsWith('yeff-')) return 'yeff';
  if (name.startsWith('msg-')) return 'ai-msg';
  const dated = /^20\d{6}-(?:\d-\d-)?(.+)$/.exec(name);
  if (dated) return `msg-loop/${dated[1]}`;
  return 'unknown';
}

/** ask-claude -t <seconds> from a launch script, brief or run log. */
export function tLimitSecOf(text: string): number | null {
  const m = /(?:^|[\s])-t(?:\s+|=)(\d{2,})/.exec(text);
  return m ? Number(m[1]) : null;
}

function causeFrom(text: string, status: string): string {
  const src = `${status}\n${text}`;
  if (/시간 초과\(timeout\)|\bexit(?:ed)?(?: status)?\s*124\b|timed? out/i.test(src)) return '시간 초과로 끝났고 REPORT가 없습니다';
  if (/empty prompt|prompt is empty/i.test(src)) return '빈 프롬프트로 끝났고 REPORT가 없습니다';
  if (/rate limit|ratelimit|too many requests|\b429\b/i.test(src)) return '요청 한도에 걸렸고 REPORT가 없습니다';
  if (/not logged in|unauthorized|auth(?:entication)? (?:error|failed|required)|login required|\b401\b/i.test(src)) return '로그인 오류로 끝났고 REPORT가 없습니다';
  if (/\bKilled\b|SIGTERM|SIGKILL|signal 15|signal 9/i.test(src)) return '프로세스가 강제 종료됐고 REPORT가 없습니다';
  const blocked = /STATUS:\s*BLOCKED:\s*(.+)/.exec(status) ?? /STATUS:\s*BLOCKED:\s*(.+)/.exec(text);
  if (blocked) return `시작되지 않음: ${blocked[1]!.trim().slice(0, 160)}`;
  if (status.trim()) return `프로세스 없고 REPORT 없음 (${status.trim().slice(0, 160)})`;
  return '프로세스가 없고 REPORT가 없습니다';
}

async function readTail(file: string, max = 4096): Promise<string> {
  const fh = await fs.open(file, 'r').catch(() => null);
  if (!fh) return '';
  try {
    const st = await fh.stat();
    const len = Math.min(st.size, max);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, st.size - len);
    return buf.toString('utf8');
  } finally { await fh.close(); }
}

async function readHead(file: string, max = 8192): Promise<string> {
  const fh = await fs.open(file, 'r').catch(() => null);
  if (!fh) return '';
  try {
    const st = await fh.stat();
    const len = Math.min(st.size, max);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, 0);
    return buf.toString('utf8');
  } finally { await fh.close(); }
}

const btimeSec = async (): Promise<number | null> => {
  try {
    const t = await fs.readFile('/proc/stat', 'utf8');
    const m = /^btime (\d+)/m.exec(t);
    return m ? Number(m[1]) : null;
  } catch { return null; }
};

/** ~/jobs/<name> whose /proc cwd is that folder (or a pid file still points at a live process). */
export async function runningJobsOf(jobsDir: string): Promise<{ running: Set<string>; startedAt: Record<string, number> }> {
  const running = new Set<string>();
  const startedAt: Record<string, number> = {};
  const root = await fs.realpath(jobsDir).catch(() => jobsDir);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  const btime = await btimeSec();
  let names: string[] = [];
  try { names = await fs.readdir('/proc'); } catch { return { running, startedAt }; }
  const pids = names.filter((n) => /^\d+$/.test(n));
  for (let i = 0; i < pids.length; i += 200) {
    const chunk = pids.slice(i, i + 200);
    await Promise.all(chunk.map(async (pid) => {
      const cwd = await fs.readlink(`/proc/${pid}/cwd`).catch(() => '');
      if (!cwd || (cwd !== root && !cwd.startsWith(prefix))) return;
      const rel = cwd === root ? '' : cwd.slice(prefix.length);
      const name = rel.split(path.sep)[0];
      if (!name) return;
      running.add(name);
      if (btime && startedAt[name] == null) {
        try {
          const st = await fs.readFile(`/proc/${pid}/stat`, 'utf8');
          const rest = st.slice(st.lastIndexOf(')') + 1).trim().split(/\s+/);
          const startTicks = Number(rest[19]);
          if (Number.isFinite(startTicks)) startedAt[name] = (btime + startTicks / 100) * 1000;
        } catch { /* process vanished */ }
      }
    }));
  }
  const pidFiles = ["pid.txt", "claude.pid", "launch.pid", "codex.pid"];
  let jobNames: string[] = [];
  try { jobNames = await fs.readdir(jobsDir); } catch { return { running, startedAt }; }
  await Promise.all(jobNames.map(async (n) => {
    if (running.has(n)) return;
    for (const f of pidFiles) {
      const raw = await fs.readFile(path.join(jobsDir, n, f), "utf8").catch(() => "");
      const pid = raw.trim().split(/\s+/)[0] ?? "";
      if (!/^\d+$/.test(pid)) continue;
      try { await fs.access(`/proc/${pid}`); } catch { continue; }
      running.add(n);
      if (btime && startedAt[n] == null) {
        try {
          const st = await fs.readFile(`/proc/${pid}/stat`, "utf8");
          const rest = st.slice(st.lastIndexOf(")") + 1).trim().split(/\s+/);
          const startTicks = Number(rest[19]);
          if (Number.isFinite(startTicks)) startedAt[n] = (btime + startTicks / 100) * 1000;
        } catch { /* process vanished */ }
      }
      break;
    }
  }));
  return { running, startedAt };
}

/**
 * ~/jobs/* in the last day with a BRIEF/run.log/launch, no REPORT, and either
 * the process is gone (after a short launch grace) or it has run past -t + 15 minutes.
 */
export async function localStalledJobs(home: string, now: number, acked: Record<string, number> = {}, opts: LocalStalledOpts = {}): Promise<LocalStalled[]> {
  const dir = path.join(home, 'jobs');
  let names: string[];
  try { names = await fs.readdir(dir); } catch { return []; }
  let live = opts.running;
  let started = opts.startedAt;
  if (!live || !started) {
    const scanned = opts.running && opts.startedAt ? { running: opts.running, startedAt: opts.startedAt } : await runningJobsOf(dir);
    live = opts.running ?? scanned.running;
    started = opts.startedAt ?? scanned.startedAt;
  }
  const liveJobs = live ?? new Set<string>();
  const startedAt = started ?? {};
  const out: LocalStalled[] = [];
  await Promise.all(names.map(async (n) => {
    if (n.startsWith('_')) return;
    const job = path.join(dir, n);
    const st = await fs.stat(job).catch(() => null);
    if (!st?.isDirectory()) return;
    const briefP = path.join(job, 'BRIEF.md');
    const logP = path.join(job, 'run.log');
    const launchP = path.join(job, 'launch.sh');
    const statusP = path.join(job, 'STATUS.txt');
    const [briefSt, logSt, launchSt, statusSt] = await Promise.all([briefP, logP, launchP, statusP].map((f) => fs.stat(f).catch(() => null)));
    const isJob = !!(briefSt || logSt || launchSt);
    if (!isJob) return;
    const newest = Math.max(st.mtimeMs, briefSt?.mtimeMs ?? 0, logSt?.mtimeMs ?? 0, launchSt?.mtimeMs ?? 0, statusSt?.mtimeMs ?? 0);
    if (now - newest > JOB_WINDOW_MS) return;
    if ((acked[n] ?? 0) >= newest) return;
    if (await hasReport(job)) return;

    const brief = briefSt ? await readHead(briefP, 8_000) : '';
    const logTail = logSt ? await readTail(logP) : '';
    const logHead = logSt ? await readHead(logP, 8_000) : '';
    const launch = launchSt ? await readHead(launchP, 8_000) : '';
    const status = statusSt ? (await readHead(statusP, 2_000)) : '';
    const owner = ownerOfJob(n, brief);
    const tLim = opts.tLimitSec?.[n] ?? tLimitSecOf(`${launch}\n${brief}\n${logHead}\n${logTail}`);

    if (liveJobs.has(n)) {
      const start = startedAt[n];
      if (tLim && start && now - start > tLim * 1000 + STALL_OVER_MS) {
        out.push({ name: n, owner, cause: `제한 시간 ${tLim}초+15분을 넘겼고 REPORT가 없습니다`, kind: 'overtime' });
      }
      return;
    }

    const ended = /시간 초과\(timeout\)|STATUS:\s*BLOCKED:|empty prompt|prompt is empty/i.test(`${status}\n${logTail}`);
    if (!ended && now - newest < STALL_GRACE_MS) return;
    out.push({ name: n, owner, cause: causeFrom(logTail, status), kind: 'died-without-report' });
  }));
  return out.sort((a, b) => a.name.localeCompare(b.name));
}


async function disk(home: string): Promise<Facts['disk']> {
  try { const s = await fs.statfs(home); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}

export async function buildFact(home: string): Promise<Facts['build']> {
  const repo = path.join(home, 'ai-msg');
  const dist = await fs.stat(path.join(repo, 'dist', 'server', 'bin.js')).catch(() => null);
  const out = await sh('git', ['-C', repo, 'log', '-1', '--format=%ct %h', 'main']);
  const [ct, h] = (out ?? '').trim().split(' ');
  if (!dist || !ct || !h) return null;
  return { distAt: dist.mtimeMs, mainAt: Number(ct) * 1000, main: h };
}

async function timers(): Promise<Facts['timers']> {
  const out = await sh('systemctl', ['--user', 'show', ...MSG_TIMERS.map((t) => `${t}.service`), '-p', 'Id', '-p', 'Result', '-p', 'LoadState']);
  if (out === null) return null;
  const rows: { unit: string; result: string }[] = [];
  for (const block of out.trim().split(/\n\n+/)) {
    const kv = Object.fromEntries(block.split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    if (kv.LoadState !== 'loaded' || !kv.Id) continue;
    rows.push({ unit: kv.Id.replace(/\.service$/, ''), result: kv.Result ?? 'unknown' });
  }
  return rows;
}

const SKIP = Promise.resolve({ status: null, ms: 0, body: null } as { status: number | null; ms: number; err?: string; body: string | null });

export interface Probed { facts: Omit<Facts, 'prevNRestarts'>; ctlState: unknown | null }

/** One look at everything. Runs the reads side by side; the slowest (the data API right after a start) bounds it. */
export async function probe(o: ProbeOpts): Promise<Probed> {
  const now = o.now ?? Date.now;
  const base = o.base ?? 'http://127.0.0.1:9320';
  const unit = o.unit ?? UNIT;
  const ck = await cookie(o.home);
  const h: Record<string, string> = ck ? { cookie: ck } : {};
  const sd = await systemdShow(unit);
  // the light pages first, so their time is the server's own and not the data reads' below
  const [healthz, root] = await Promise.all([get(`${base}/healthz`, 10_000), get(`${base}/`, 10_000)]);
  const [state, runs, fd, rss, jr, dep, tj, ls, dk, tm, bf] = await Promise.all([
    o.data === false ? SKIP : get(`${base}/api/hub/ctl/state`, 25_000, h), o.data === false ? SKIP : get(`${base}/api/hub/ctl/runs`, 25_000, h),
    sd.pid ? fdCount(sd.pid) : null, sd.pid ? rssKb(sd.pid) : null,
    journal5(unit), deployPending(o.home, sd.pid || null), timedOutJobs(o.home, now(), o.acked), localStalledJobs(o.home, now(), o.acked), disk(o.home), timers(), buildFact(o.home),
  ]);
  const data = (r: typeof state, pick: (j: Record<string, unknown>) => unknown): DataFact => ({ status: r.status, ms: r.ms, ...(r.err ? { err: r.err } : {}), count: ok(r.status) ? countOf(r.body, pick) : null, ...(o.data === false ? { skipped: true } : {}) });
  let ctlState: unknown = null;
  if (ok(state.status) && state.body) { try { ctlState = JSON.parse(state.body); } catch { /* counted as 빈 값 */ } }
  let stalled: string[] = [];
  if (ok(runs.status) && runs.body) {
    try {
      const rs = (JSON.parse(runs.body) as { runs?: { id?: string; stalled?: string }[] }).runs ?? [];
      stalled = rs.filter((r) => r.stalled === 'quiet' && typeof r.id === 'string' && !o.acked?.[r.id]).map((r) => r.id!);
    } catch { /* runs unreadable: data check says so */ }
  }
  const strip = ({ body: _b, ...f }: HttpFact & { body: string | null }): HttpFact => f;
  return {
    ctlState,
    facts: {
      now: now(),
      aimsg: {
        pid: sd.pid, activeSince: sd.activeSince, nRestarts: sd.nRestarts, fd, rssKb: rss,
        healthz: strip(healthz), root: strip(root),
        state: data(state, (j) => (j.approvals as { pending?: unknown } | undefined)?.pending),
        runs: data(runs, (j) => j.runs),
        journal: jr,
      },
      deploy: dep,
      jobs: tj === null ? null : { timedOutNoReport: tj, stalled, localStalled: ls },
      disk: dk,
      host: { load1: os.loadavg()[0] ?? 0, cores: os.cpus().length },
      timers: tm,
      build: bf,
    },
  };
}

const ok = (s: number | null) => s !== null && s >= 200 && s < 300;

/** The commit ai-msg serves now: the ref of the deploy-queue signal whose restart started this pid, else ~/ai-msg HEAD. */
export async function servingRef(home: string, pid: number | null): Promise<string | null> {
  try {
    const lines = (await fs.readFile(path.join(home, '.msg', 'deploy-queue', 'log.jsonl'), 'utf8')).trim().split('\n').slice(-400);
    // flush logs `served` with the NEW pid once a signal's restart happened: the signal before it named what it serves
    let found = false;
    for (let i = lines.length - 1; i >= 0; i--) {
      let e: { ev?: string; pid?: number; requests?: string[] };
      try { e = JSON.parse(lines[i]!) as typeof e; } catch { continue; }
      if (!found) { if (e.ev === 'served' && pid !== null && e.pid === pid) found = true; continue; }
      if (e.ev === 'signal' && Array.isArray(e.requests)) {
        const ref = e.requests.map((r) => r.split(':').slice(1).join(':')).reverse().find((r) => /^[0-9a-f]{7,40}$/.test(r));
        if (ref) return ref;
        break;
      }
    }
  } catch { /* no queue log */ }
  const head = await sh('git', ['-C', path.join(home, 'ai-msg'), 'rev-parse', '--short=8', 'HEAD']);
  return head && /^[0-9a-f]{7,40}$/.test(head.trim()) ? head.trim() : null;
}
