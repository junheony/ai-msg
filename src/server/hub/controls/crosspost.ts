/**
 * `POST /api/hub/ctl/shorts/crosspost` — the Shorts 공장 크로스포스팅 할 일 buttons. The route (http.ts) runs inside `mutate()`
 * (session + same-origin + CSRF + confirm + JSON); this module holds what is specific to it:
 *   - the request is checked against the CURRENT status.json `crosspost_todo` (re-read every time: a stale or unknown id is refused),
 *   - the golf-shorts CLI runs through `execFile` with an argv array — never a shell — and a minimal environment,
 *   - the script's exit code maps to a status: 0 ok/noop · 1 → 400 · 2 (retry locked) → 409 · anything else → 500.
 * The script's stdout/stderr never reach the response or the log; only id/op/result (and validated counts, response only) do.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import type { SfCrosspostItem, SfCrosspostOp, SfCrosspostTodo } from '../../../shared/hub-types';
import { SF_CROSSPOST_OPS } from '../../../shared/hub-types';
import { CROSSPOST_ID_RE, parseCrosspostTodo } from '../shorts';
import { JobError } from './jobs';

export interface CrosspostAction { id: string; op: SfCrosspostOp; choice?: string; by: 'msg' }
/** `code` is the script's exit code; a run that could not start or was killed rejects instead. */
export type RunCrosspostAction = (a: CrosspostAction) => Promise<{ code: number; stdout: string }>;

export interface CrosspostDeps {
  /** status.json text (null when missing). */
  readStatus: () => Promise<string | null>;
  run: RunCrosspostAction;
  now?: () => number;
}

/** The choices the script takes for `decide` besides an item's own options (scripts/crosspost_todo.py DEFER_CHOICES). */
export const CROSSPOST_DEFER_ALIASES = ['defer'] as const;
export const CROSSPOST_TIMEOUT_MS = 30_000;
export const PYTHON = '/usr/bin/python3';

export function crosspostArgv(a: CrosspostAction): string[] {
  return ['scripts/crosspost_todo.py', 'action', '--id', a.id, '--op', a.op, ...(a.choice !== undefined ? ['--choice', a.choice] : []), '--by', a.by];
}

/** The live runner: python3 in the golf-shorts repo, argv only, no shell, nothing from the server's env but what python needs. */
export function liveCrosspostRunner(o: { home: string; repo?: string; timeoutMs?: number }): RunCrosspostAction {
  const cwd = o.repo ?? path.join(o.home, 'golf-shorts-automation');
  const env = { HOME: o.home, PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', PYTHONIOENCODING: 'utf-8' };
  return (a) => new Promise((resolve, reject) => {
    execFile(PYTHON, crosspostArgv(a), { cwd, env, timeout: o.timeoutMs ?? CROSSPOST_TIMEOUT_MS, maxBuffer: 256 * 1024, shell: false, windowsHide: true }, (err, stdout) => {
      if (!err) return resolve({ code: 0, stdout: String(stdout) });
      const e = err as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
      if (typeof e.code === 'number' && !e.killed) return resolve({ code: e.code, stdout: String(stdout) });
      reject(new Error(e.killed ? 'crosspost action timed out' : `crosspost action did not start (${String(e.code ?? 'unknown')})`));
    });
  });
}

export const CROSSPOST_MSG = {
  unavailable: '이 서버에서는 크로스포스팅 할 일을 처리할 수 없어요',
  noId: '어떤 항목인지 알 수 없어요',
  badOp: '할 수 없는 동작이에요',
  noTodo: '할 일 목록을 읽지 못했어요 · 잠시 뒤 다시 시도해 주세요',
  stale: '이미 처리됐거나 목록에 없는 항목이에요 · 새로고침해 주세요',
  wrongOp: '이 항목에는 맞지 않는 동작이에요',
  needChoice: '고를 수 있는 선택지 중 하나를 골라 주세요',
  noChoice: '선택지는 결정 항목에만 보낼 수 있어요',
  locked: '아직 잠금 중이에요 · 잠금이 풀린 뒤 다시 시도해 주세요',
  invalid: '요청을 처리하지 못했어요 · 새로고침 후 다시 시도해 주세요',
  failed: '처리 중 문제가 생겼어요 · 잠시 뒤 다시 시도해 주세요',
} as const;

const RESULTS = ['ok', 'noop'] as const;
export interface CrosspostCounts { bot: number; owner: number; decision: number; total: number }
/** The script's one JSON line on success (the last line), or null when it is not a JSON object. */
function lastJson(stdout: string): Record<string, unknown> | null {
  const last = stdout.trim().split('\n').at(-1) ?? '';
  try { const o = JSON.parse(last) as unknown; return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null; } catch { return null; }
}
/** → just its result word. */
export function resultOf(stdout: string): 'ok' | 'noop' {
  const r = lastJson(stdout)?.result;
  return (RESULTS as readonly unknown[]).includes(r) ? (r as 'ok' | 'noop') : 'ok';
}
/** → the rebuilt status.json's counts, only when all four are non-negative integers; nothing else from stdout is kept. */
export function countsOf(stdout: string): CrosspostCounts | null {
  const c = lastJson(stdout)?.counts;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const o = c as Record<string, unknown>;
  const n = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  return n(o.bot) && n(o.owner) && n(o.decision) && n(o.total) ? { bot: o.bot, owner: o.owner, decision: o.decision, total: o.total } : null;
}

/** Validates the body against the current todo; resolves to what the runner gets. Throws JobError with a Korean message. */
export function checkCrosspost(body: Record<string, unknown>, todo: SfCrosspostTodo | null, nowMs: number): { item: SfCrosspostItem; action: CrosspostAction } {
  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!id || id.length > 121 || !CROSSPOST_ID_RE.test(id)) throw new JobError(400, CROSSPOST_MSG.noId);
  const op = body.op;
  if (typeof op !== 'string' || !(SF_CROSSPOST_OPS as readonly string[]).includes(op)) throw new JobError(400, CROSSPOST_MSG.badOp);
  if (!todo || todo.error) throw new JobError(503, CROSSPOST_MSG.noTodo);
  const item = todo.items.find((it) => it.id === id);
  if (!item) throw new JobError(404, CROSSPOST_MSG.stale);
  if (!item.ops.includes(op as SfCrosspostOp)) throw new JobError(400, CROSSPOST_MSG.wrongOp);
  const raw = body.choice;
  const hasChoice = raw !== undefined && raw !== null && raw !== '';
  if (op !== 'decide') {
    // done/retry carry no choice: one sent anyway is a confused client, refused rather than silently dropped.
    if (hasChoice) throw new JobError(400, CROSSPOST_MSG.noChoice);
    if (op === 'retry' && item.blockedUntil && Date.parse(item.blockedUntil) > nowMs) throw new JobError(409, CROSSPOST_MSG.locked);
    return { item, action: { id, op: op as SfCrosspostOp, by: 'msg' } };
  }
  const choice = typeof raw === 'string' ? raw.trim() : '';
  if (!choice || !((item.options ?? []).includes(choice) || (CROSSPOST_DEFER_ALIASES as readonly string[]).includes(choice))) throw new JobError(400, CROSSPOST_MSG.needChoice);
  return { item, action: { id, op: 'decide', choice, by: 'msg' } };
}

/** The route's body: re-read, validate, run, map the exit code. */
export async function runCrosspost(deps: CrosspostDeps | undefined, body: Record<string, unknown>): Promise<{ body: unknown; log: Record<string, unknown> }> {
  if (!deps) throw new JobError(503, CROSSPOST_MSG.unavailable);
  let todo: SfCrosspostTodo | null = null;
  try {
    const text = await deps.readStatus();
    const obj = text === null ? null : (JSON.parse(text) as Record<string, unknown>);
    todo = obj && typeof obj === 'object' ? parseCrosspostTodo(obj.crosspost_todo) : null;
  } catch { todo = null; }
  const { action } = checkCrosspost(body, todo, (deps.now ?? Date.now)());
  let out: { code: number; stdout: string };
  try { out = await deps.run(action); } catch { throw new JobError(500, CROSSPOST_MSG.failed); }
  if (out.code === 2) throw new JobError(409, CROSSPOST_MSG.locked);
  if (out.code === 1) throw new JobError(400, CROSSPOST_MSG.invalid);
  if (out.code !== 0) throw new JobError(500, CROSSPOST_MSG.failed);
  const result = resultOf(out.stdout);
  const counts = countsOf(out.stdout);
  return { body: { ok: true, id: action.id, op: action.op, result, ...(action.choice !== undefined ? { choice: action.choice } : {}), ...(counts ? { counts } : {}) }, log: { id: action.id, op: action.op, result } };
}
