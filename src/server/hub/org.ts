/**
 * The org loop's state, for the 개요's 운영 고리 (BRIEF23 addendum). The loop lives outside this repo and writes its own
 * files (its SCHEMA.md is the authority): a snapshot, today's plan, a disk queue, a grades log and a memory file. The GET
 * only reads them (the owner's buttons go through the org's own act.sh, below), on every GET, capped in size; a missing or broken file is null, never an error, so the map can say
 * 연결 안 됨 for that role. Paths and process ids are cut out of every line of text before it leaves the server.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { ORG_EMPTY, ORG_JOB_RE, type OrgActResult, type OrgGradeRow, type OrgJob, type OrgPlan, type OrgSnapshot, type OrgVerdict } from '../../shared/org-types';
import { jobEnv } from './controls/jobs';

export const ORG_PREFIX = '/api/hub/org';
const MAX_JSON = 256_000;
const MAX_TAIL = 512_000;
const QUEUES = ['ready', 'running', 'done', 'waiting_quota'] as const;
const VERDICTS: readonly OrgVerdict[] = ['pass', 'fail', 'blocked_ok', 'needs_owner'];

export const orgDir = (home: string): string => process.env.MSG_ORG_DIR ?? path.join(home, 'msg-org');

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const when = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

const SCRIPT = /\/[\w-]+\.(?:sh|py|ts|js|mjs|cjs)$/;

/** Words for the owner: a path becomes what it is (보고서, 지시서, 다른 디스크, 폴더), a pid goes, file words are said in Korean. */
export function clean(s: string): string {
  return s
    .replace(/`/g, '')
    .replace(/(?:~|\/home\/[^\s/]+|\/(?:mnt|tmp|var|etc|usr|opt|srv))\/[^\s,)」]*/g, (p) =>
      /REPORT\.md$/.test(p) ? '보고서' : /BRIEF\.md$/.test(p) ? '지시서' : /^\/mnt\//.test(p) ? '다른 디스크'
        // a script is named by its own name ("refresh.sh"), so the goal still says what fails ("폴더가 exit 1로…" did not)
        : SCRIPT.test(p) ? p.slice(p.lastIndexOf('/') + 1) : '폴더')
    // a script name and its particle are one word: "refresh.sh 가" → "refresh.sh가"
    .replace(/(\b[\w-]+\.(?:sh|py|ts|js|mjs|cjs)) (이|가|의|을|를|은|는|에|와|과)(?=\s|$)/g, '$1$2')
    .replace(/(^|\s)\/(?=\s)/g, '$1루트')
    .replace(/\s*\bpid\s*\d+/gi, '').replace(/\(\s*\)/g, '')
    .replace(/\bSTATUS 줄/g, '끝줄').replace(/\bDONE\/BLOCKED\b/g, '완료·막힘').replace(/\bREPORT\b/g, '보고서').replace(/\bBRIEF\b/g, '지시서')
    .replace(/(보고서|지시서|폴더|디스크) (의|에|를|은|는|가)(?=\s|$)/g, '$1$2')
    .replace(/폴더(?:, 폴더)+/g, '폴더 여러 곳')
    .replace(/\s+([,.)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function readJson(file: string): Promise<unknown> {
  try {
    const st = await fs.stat(file);
    if (!st.isFile() || st.size > MAX_JSON) return null;
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch { return null; }
}

async function readTail(file: string): Promise<string | null> {
  let fh: fs.FileHandle | null = null;
  try {
    fh = await fs.open(file, 'r');
    const { size } = await fh.stat();
    const len = Math.min(size, MAX_TAIL);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    const text = buf.toString('utf8');
    return size > len ? text.slice(text.indexOf('\n') + 1) : text;
  } catch { return null; } finally { await fh?.close(); }
}

const todayKst = (now: number) => new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);

function planOf(v: unknown): OrgPlan | null {
  const p = obj(v);
  if (!p || !Array.isArray(p.items)) return null;
  return {
    at: when(p.generated_at), date: str(p.date), engine: str(p.engine), summary: clean(str(p.summary)),
    items: p.items.map(obj).filter((x): x is Obj => !!x).slice(0, 20).map((x) => ({ goal: clean(str(x.goal)), engine: str(x.engine), autonomous: str(x.owner_gate) === '자율' })),
    ownerCards: (Array.isArray(p.owner_cards) ? p.owner_cards : []).map(obj).filter((x): x is Obj => !!x && !!str(x.title)).slice(0, 6).map((x) => ({ title: clean(str(x.title)), why: clean(str(x.why)) })),
  };
}

function jobOf(v: unknown, state: OrgJob['state']): OrgJob | null {
  const j = obj(v);
  if (!j || !str(j.id)) return null;
  const g = str(j.grade) as OrgVerdict;
  return {
    id: str(j.id), goal: clean(str(j.goal)), engine: str(j.engine) || str(j.engine_hint), state,
    queuedAt: when(j.queued_at), startedAt: when(j.started_at), finishedAt: when(j.finished_at), grade: VERDICTS.includes(g) ? g : null,
  };
}

function gradesOf(text: string): OrgGradeRow[] {
  const rows: OrgGradeRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const g = obj(JSON.parse(line));
      const verdict = str(g?.verdict) as OrgVerdict;
      const at = when(g?.ts);
      if (!g || !at || !VERDICTS.includes(verdict)) continue;
      rows.push({ at, job: str(g.job), verdict, score: num(g.score), lessons: (Array.isArray(g.lessons) ? g.lessons : []).map((l) => clean(str(l))).filter(Boolean).slice(0, 6) });
    } catch { /* a torn last line while the grader writes */ }
  }
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 60);
}

/** The bullets under `## 교훈` in the memory file; the "(아직 없음)" placeholder is none. */
export function lessonsOf(md: string): string[] {
  const m = /^##\s*교훈\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(md);
  if (!m) return [];
  return m[1]!.split('\n').map((l) => /^\s*[-*]\s+(.*)$/.exec(l)?.[1]?.trim() ?? '').filter((l) => l && !/^\(.*없음.*\)$/.test(l)).map(clean).filter(Boolean).slice(0, 20);
}

export interface OrgService { get(): Promise<OrgSnapshot> }

/** msg-autopilot's metrics.json, only while it is fresh (a tick writes it every 10 minutes): a stale number is not shown as today's. */
export function autopilotOf(v: unknown, nowMs: number): OrgSnapshot['autopilot'] {
  const o = obj(v);
  const at = o ? str(o.at) : '';
  const [merged, blocked, fixJobs] = o ? [num(o.merged), num(o.blocked), num(o.fixJobs)] : [null, null, null];
  if (!at || merged === null || blocked === null || fixJobs === null || nowMs - Date.parse(at) > 3 * 3600_000) return null;
  return { at, merged, blocked, fixJobs };
}

export function createOrgService(root: string, clock: () => number = Date.now, autopilotDir?: string): OrgService {
  return {
    async get() {
      const state = obj(await readJson(path.join(root, 'state.json')));
      if (!state) return ORG_EMPTY;
      const date = str(state.date) || todayKst(clock());
      const planFile = path.join(root, 'plan', `${date}.json`);
      const [plan, gradesText, memory, ...queues] = await Promise.all([
        readJson(planFile).then(planOf),
        readTail(path.join(root, 'memory', 'grades.jsonl')),
        readTail(path.join(root, 'memory', 'MEMORY.md')),
        ...QUEUES.map(async (q) => {
          const dir = path.join(root, 'queue', q);
          let names: string[];
          try { names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort().reverse(); } catch { return null; }
          const jobs = (await Promise.all(names.slice(0, 40).map((n) => readJson(path.join(dir, n))))).map((v) => jobOf(v, q)).filter((j): j is OrgJob => !!j);
          return { count: names.length, jobs };
        }),
      ]);
      const [ready, running, done, waiting] = queues;
      const b = obj(state.budgets);
      const t = (j: OrgJob) => Date.parse(j.finishedAt ?? j.startedAt ?? j.queuedAt ?? '') || 0;
      return {
        linked: true,
        updatedAt: when(state.updated_at),
        plan,
        queue: queues.every((q) => q === null) ? null : { ready: ready?.count ?? 0, running: running?.count ?? 0, done: done?.count ?? 0, waitingQuota: waiting?.count ?? 0 },
        budgets: b ? { maxConcurrent: num(b.max_concurrent), maxJobsPerDay: num(b.max_jobs_per_day), startedToday: num(b.jobs_started_today) } : null,
        jobs: queues.flatMap((q) => q?.jobs ?? []).sort((x, y) => t(y) - t(x)).slice(0, 40),
        grades: gradesText === null ? null : gradesOf(gradesText),
        lessons: memory === null ? null : lessonsOf(memory),
        autopilot: autopilotDir ? autopilotOf(await readJson(path.join(autopilotDir, 'metrics.json')), clock()) : null,
      };
    },
  };
}

/* ───────── POST /api/hub/org/act: the 운영 고리's buttons ───────── */

/**
 * The owner's one tap on a card of 지금 고리 위의 일 (or the PM station) — the tap is the approval. The org loop does the
 * work in its own `bin/act.sh <action> [arg]`, which answers one JSON line `{"ok":…,"msg":"…"}` and exits 0 (done),
 * 2 (bad arguments) or 1 (failed). Here: the hub's own gate (cookie and same origin in http.ts; the hub controls' CSRF
 * value, `x-msg-confirm: yes` and a JSON body here, exactly as /api/hub/ctl/* asks), a strict whitelist, then spawn —
 * no shell — with a timeout. The runner is injected so tests never start a process.
 */
export const ORG_ACT_PATH = `${ORG_PREFIX}/act`;
export const ORG_ACT_TIMEOUT_MS = 60_000;
const ORG_ACTIONS = ['start', 'drop', 'stop', 'cap-add'] as const;
type OrgAction = (typeof ORG_ACTIONS)[number];

export type OrgActRunner = (argv: string[]) => Promise<{ code: number; stdout: string }>;

export const ORG_ACT_MSG = {
  badAction: '할 수 없는 조치예요',
  badId: '조직 작업 id 가 아니에요',
  badN: '한도는 1에서 8건까지 늘릴 수 있어요',
  missing: '조직 쪽 조치 스크립트를 찾지 못했어요',
  timeout: '조치가 시간 안에 끝나지 않았어요 · 잠시 뒤 상태를 확인해 주세요',
  garbled: '조치 결과를 읽지 못했어요 · 새로고침해 상태를 확인해 주세요',
  failed: '조치를 하지 못했어요',
} as const;

export class OrgActError extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** The body → act.sh argv, or a 400. Nothing but the whitelist gets through: an id is `ORG_JOB_RE`, `n` an integer 1..8. */
export function orgActArgv(body: unknown): [OrgAction, string] {
  const b = obj(body) ?? {};
  const action = str(b.action) as OrgAction;
  if (!ORG_ACTIONS.includes(action)) throw new OrgActError(400, ORG_ACT_MSG.badAction);
  if (action === 'cap-add') {
    const n = b.n;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 8) throw new OrgActError(400, ORG_ACT_MSG.badN);
    return [action, String(n)];
  }
  const id = str(b.id);
  if (!ORG_JOB_RE.test(id)) throw new OrgActError(400, ORG_ACT_MSG.badId);
  return [action, id];
}

/** act.sh's last non-empty stdout line as `{ok, msg}`; null when it is not that. The msg is cleaned like any org text. */
export function orgActResultOf(stdout: string): OrgActResult | null {
  const last = stdout.trim().split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
  try {
    const o = obj(JSON.parse(last));
    if (!o || typeof o.ok !== 'boolean') return null;
    return { ok: o.ok, msg: clean(str(o.msg)).slice(0, 300) };
  } catch { return null; }
}

/** Grace between SIGTERM and SIGKILL for a timed-out act.sh's process group. */
export const ORG_ACT_KILL_GRACE_MS = 3_000;
const killGroup = (pid: number, sig: NodeJS.Signals) => { try { process.kill(-pid, sig); } catch { /* already gone */ } };

/** How long to wait for act.sh's stdout to drain once it has exited (a worker it started may hold the pipe open). */
export const ORG_ACT_DRAIN_MS = 500;
/** The tail of act.sh's stdout kept: its answer is the last line. */
const MAX_ACT_OUT = 64 * 1024;

/**
 * The real runner: `<root>/bin/act.sh` spawned with no shell, the server's env minus secrets, a 60 s timeout. The script
 * runs as its own process group (detached; execFile would drop that option), so a timeout stops everything it started —
 * SIGTERM, then SIGKILL after a grace — not only bash. Once act.sh itself has exited, nothing is ever killed: a worker it
 * launched keeps running, and the answer is read from what act.sh printed.
 */
export function liveOrgActRunner(o: {
  root: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; spawn?: typeof spawn; kill?: (pid: number, sig: NodeJS.Signals) => void;
}): OrgActRunner {
  const start = o.spawn ?? spawn;
  const kill = o.kill ?? killGroup;
  const env = { ...jobEnv(o.env ?? process.env), MSG_ORG_ROOT: o.root };
  return (argv) => new Promise((resolve, reject) => {
    let out = '';
    let settled = false;
    let timedOut = false;
    const timers: NodeJS.Timeout[] = [];
    const finish = (f: () => void) => { if (settled) return; settled = true; timers.forEach(clearTimeout); child?.stdout?.destroy(); f(); };
    const fail = (status: number, msg: string) => finish(() => reject(new OrgActError(status, msg)));
    let child: ChildProcess | null = null;
    try {
      child = start(path.join(o.root, 'bin', 'act.sh'), argv, { cwd: o.root, env, detached: true, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { fail(503, ORG_ACT_MSG.failed); return; }
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (c: string) => { out = (out + c).slice(-MAX_ACT_OUT); });
    child.on('error', (e: NodeJS.ErrnoException) => fail(503, e.code === 'ENOENT' || e.code === 'EACCES' ? ORG_ACT_MSG.missing : ORG_ACT_MSG.failed));
    let exitCode: number | null = null;
    const answer = () => finish(() => {
      if (timedOut) return reject(new OrgActError(504, ORG_ACT_MSG.timeout));
      if (exitCode === null) return reject(new OrgActError(503, ORG_ACT_MSG.failed));
      resolve({ code: exitCode, stdout: out });
    });
    child.on('exit', (code) => {
      exitCode = code;
      if (!timedOut) timers.forEach(clearTimeout);
      timers.push(setTimeout(answer, ORG_ACT_DRAIN_MS));
    });
    child.on('close', answer);
    const pid = child.pid;
    timers.push(setTimeout(() => {
      if (!pid || exitCode !== null) return;
      timedOut = true;
      kill(pid, 'SIGTERM');
      timers.push(setTimeout(() => { kill(pid, 'SIGKILL'); answer(); }, ORG_ACT_KILL_GRACE_MS));
    }, o.timeoutMs ?? ORG_ACT_TIMEOUT_MS));
  });
}

export interface OrgActDeps {
  run: OrgActRunner;
  /** The hub controls' per-login CSRF value (`csrfFor(token)`), the one `GET /api/hub/ctl/state` hands out. */
  csrf: string;
  /** One line per action, done or refused (the hub's `~/.msg/msg-actions.log`). */
  log?: (line: Record<string, unknown>) => Promise<void>;
}

const MAX_ACT_BODY = 4096;
function readActBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c: Buffer) => { data += c.toString('utf8'); if (data.length > MAX_ACT_BODY) { reject(new OrgActError(413, '요청이 너무 큽니다')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { reject(new OrgActError(400, 'JSON 이 아닙니다')); } });
    req.on('error', reject);
  });
}

const sameStr = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export async function serveOrgAct(deps: OrgActDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const log = async (line: Record<string, unknown>) => { try { await deps.log?.({ action: 'org.act', ...line }); } catch { /* the log never blocks the answer */ } };
  res.setHeader('Allow', 'POST');
  if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return; }
  const tok = req.headers['x-msg-csrf'];
  if (typeof tok !== 'string' || !tok || !sameStr(tok.slice(0, 128), deps.csrf)) { await log({ result: 'refused', reason: 'csrf' }); send(403, { error: 'CSRF 확인 실패 — 페이지를 새로고침하세요' }); return; }
  if (req.headers['x-msg-confirm'] !== 'yes') { await log({ result: 'refused', reason: 'no-confirm' }); send(428, { error: '확인 단계가 필요합니다' }); return; }
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) { send(415, { error: 'JSON 으로 보내세요' }); return; }
  let argv: [OrgAction, string] | null = null;
  try {
    argv = orgActArgv(await readActBody(req));
    const out = await deps.run(argv);
    const r = orgActResultOf(out.stdout);
    if (!r) throw new OrgActError(502, ORG_ACT_MSG.garbled);
    const ok = out.code === 0 && r.ok;
    const msg = r.msg || (ok ? '처리했어요' : ORG_ACT_MSG.failed);
    await log({ op: argv[0], arg: argv[1], result: ok ? 'ok' : 'failed', code: out.code, msg });
    // exit 2 = act.sh refused the arguments; anything else not ok = it tried and could not
    send(ok ? 200 : out.code === 2 ? 400 : 409, ok ? { ok, msg } : { ok, msg, error: msg });
  } catch (err) {
    const status = err instanceof OrgActError ? err.status : 500;
    const msg = err instanceof OrgActError ? err.message : '서버 내부 오류';
    if (status === 500) console.error('deck hub org act:', err);
    await log({ op: argv?.[0] ?? null, arg: argv?.[1] ?? null, result: 'refused', status, reason: msg });
    send(status, { ok: false, msg, error: msg });
  }
}

/** Appends one JSON line per action to the hub's action log (`~/.msg/msg-actions.log`), as the hub controls do. */
export function orgActLog(file: string, now: () => number = Date.now): (line: Record<string, unknown>) => Promise<void> {
  return async (line) => {
    try {
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await fs.appendFile(file, JSON.stringify({ ts: new Date(now()).toISOString(), by: 'owner(hub)', ...line }) + '\n', { mode: 0o600, flag: 'a' });
    } catch (err) { console.error('deck: hub action log write failed', err instanceof Error ? err.message : err); }
  };
}

export async function serveOrg(service: OrgService, method: string | undefined, res: ServerResponse): Promise<void> {
  res.setHeader('Allow', 'GET');
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  send(200, await service.get().catch(() => ORG_EMPTY));
}
