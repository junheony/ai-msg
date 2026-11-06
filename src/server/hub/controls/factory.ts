/**
 * `POST /api/hub/ctl/shorts/factory` — the Shorts 공장 막힌 작업 buttons (status.json `factory_blockers`). Same shape as crosspost.ts:
 * the route (http.ts) runs inside `mutate()` (session + same-origin + CSRF + confirm + JSON); this module
 *   - checks the request against the CURRENT status.json `factory_blockers` (re-read every time: a stale or unknown id is refused),
 *   - runs `scripts/factory_blockers.py action` through `execFile` with an argv array — never a shell — and a minimal environment,
 *   - maps the exit code: 0 ok/noop · 1 → 400 · 2 (전제조건) → 409 · 3 (원천·상태 오류) → 503 · anything else → 500.
 * `--by msg:owner` is an audit label only; the owner session behind mutate() is the authorization. A retry only queues a request
 * (the script has no consumer): nothing here renders, uploads, opens a browser or touches cron.
 * The script's stdout/stderr never reach the response or the log; only id/op/result (and validated counts, response only) do.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import type { SfCrosspostOp, SfFactoryBlockers, SfFactoryItem } from '../../../shared/hub-types';
import { SF_CROSSPOST_OPS } from '../../../shared/hub-types';
import { FACTORY_ID_RE, parseFactoryBlockers } from '../shorts';
import { countsOf, PYTHON, type CrosspostCounts } from './crosspost';
import { JobError } from './jobs';

export const FACTORY_BY = 'msg:owner' as const;
export interface FactoryAction { id: string; op: SfCrosspostOp; choice?: string; by: typeof FACTORY_BY }
/** `code` is the script's exit code; a run that could not start or was killed rejects instead. */
export type RunFactoryAction = (a: FactoryAction) => Promise<{ code: number; stdout: string }>;

export interface FactoryDeps {
  /** status.json text (null when missing). */
  readStatus: () => Promise<string | null>;
  run: RunFactoryAction;
}

/** scripts/factory_blockers.py checks `--choice` against the item's own options only: it takes no defer alias besides those. */
export const FACTORY_DEFER_ALIASES = [] as const;
export const FACTORY_TIMEOUT_MS = 30_000;

/** The live UI never sends `--dry-run`; it exists for QA helpers only. */
export function factoryArgv(a: FactoryAction, o: { dryRun?: boolean } = {}): string[] {
  return ['scripts/factory_blockers.py', 'action', '--id', a.id, '--op', a.op, ...(a.choice !== undefined ? ['--choice', a.choice] : []), '--by', a.by, ...(o.dryRun ? ['--dry-run'] : [])];
}

/** The live runner: python3 in the golf-shorts repo, argv only, no shell, nothing from the server's env but what python needs. */
export function liveFactoryRunner(o: { home: string; repo?: string; timeoutMs?: number; dryRun?: boolean }): RunFactoryAction {
  const cwd = o.repo ?? path.join(o.home, 'golf-shorts-automation');
  const env = { HOME: o.home, PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', PYTHONIOENCODING: 'utf-8' };
  return (a) => new Promise((resolve, reject) => {
    execFile(PYTHON, factoryArgv(a, { dryRun: o.dryRun }), { cwd, env, timeout: o.timeoutMs ?? FACTORY_TIMEOUT_MS, maxBuffer: 256 * 1024, shell: false, windowsHide: true }, (err, stdout) => {
      if (!err) return resolve({ code: 0, stdout: String(stdout) });
      const e = err as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
      if (typeof e.code === 'number' && !e.killed) return resolve({ code: e.code, stdout: String(stdout) });
      reject(new Error(e.killed ? 'factory action timed out' : `factory action did not start (${String(e.code ?? 'unknown')})`));
    });
  });
}

export const FACTORY_MSG = {
  unavailable: '이 서버에서는 막힌 작업을 처리할 수 없어요',
  noId: '어떤 항목인지 알 수 없어요',
  badOp: '할 수 없는 동작이에요',
  noList: '막힌 작업을 불러오지 못했어요 · 잠시 뒤 다시 시도해 주세요',
  stale: '이미 처리됐거나 목록에 없는 항목이에요 · 새로고침해 주세요',
  wrongOp: '이 항목에는 맞지 않는 동작이에요',
  needChoice: '고를 수 있는 선택지 중 하나를 골라 주세요',
  noChoice: '선택지는 결정 항목에만 보낼 수 있어요',
  invalid: '요청을 처리하지 못했어요 · 새로고침 후 다시 시도해 주세요',
  precondition: '아직 전제 조건이 갖춰지지 않았어요 · 필요한 자료가 준비된 뒤 다시 눌러 주세요',
  source: '원본 상태 기록을 읽지 못해 처리하지 못했어요 · 잠시 뒤 다시 시도해 주세요',
  failed: '처리 중 문제가 생겼어요 · 잠시 뒤 다시 시도해 주세요',
} as const;

/** The script's last stdout line → ok | noop (`noop: true`, or a retry already waiting in the queue). Nothing else is kept. */
export function factoryResultOf(stdout: string): 'ok' | 'noop' {
  const last = stdout.trim().split('\n').at(-1) ?? '';
  try {
    const o = JSON.parse(last) as Record<string, unknown> | null;
    return o && typeof o === 'object' && (o.noop === true || o.already_queued === true || o.result === 'noop') ? 'noop' : 'ok';
  } catch { return 'ok'; }
}

/** Validates the body against the current block; resolves to what the runner gets. Throws JobError with a Korean message. */
export function checkFactory(body: Record<string, unknown>, block: SfFactoryBlockers | null): { item: SfFactoryItem; action: FactoryAction } {
  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!id || id.length > 81 || !FACTORY_ID_RE.test(id)) throw new JobError(400, FACTORY_MSG.noId);
  const op = body.op;
  if (typeof op !== 'string' || !(SF_CROSSPOST_OPS as readonly string[]).includes(op)) throw new JobError(400, FACTORY_MSG.badOp);
  if (!block || block.error || !block.counts) throw new JobError(503, FACTORY_MSG.noList);
  const item = block.items.find((it) => it.id === id);
  if (!item) throw new JobError(404, FACTORY_MSG.stale);
  if (!item.ops.includes(op as SfCrosspostOp)) throw new JobError(400, FACTORY_MSG.wrongOp);
  const raw = body.choice;
  const hasChoice = raw !== undefined && raw !== null && raw !== '';
  if (op !== 'decide') {
    if (hasChoice) throw new JobError(400, FACTORY_MSG.noChoice);
    return { item, action: { id, op: op as SfCrosspostOp, by: FACTORY_BY } };
  }
  const choice = typeof raw === 'string' ? raw.trim() : '';
  if (!choice || !((item.options ?? []).includes(choice) || (FACTORY_DEFER_ALIASES as readonly string[]).includes(choice))) throw new JobError(400, FACTORY_MSG.needChoice);
  return { item, action: { id, op: 'decide', choice, by: FACTORY_BY } };
}

/** The route's body: re-read, validate, run, map the exit code. */
export async function runFactory(deps: FactoryDeps | undefined, body: Record<string, unknown>): Promise<{ body: unknown; log: Record<string, unknown> }> {
  if (!deps) throw new JobError(503, FACTORY_MSG.unavailable);
  let block: SfFactoryBlockers | null = null;
  try {
    const text = await deps.readStatus();
    const obj = text === null ? null : (JSON.parse(text) as Record<string, unknown>);
    block = obj && typeof obj === 'object' ? parseFactoryBlockers(obj.factory_blockers) : null;
  } catch { block = null; }
  const { action } = checkFactory(body, block);
  let out: { code: number; stdout: string };
  try { out = await deps.run(action); } catch { throw new JobError(500, FACTORY_MSG.failed); }
  if (out.code === 1) throw new JobError(400, FACTORY_MSG.invalid);
  if (out.code === 2) throw new JobError(409, FACTORY_MSG.precondition);
  // 503, not 500: mutate() replaces a 500's message with a generic one, and this one says what went wrong.
  if (out.code === 3) throw new JobError(503, FACTORY_MSG.source);
  if (out.code !== 0) throw new JobError(500, FACTORY_MSG.failed);
  const result = factoryResultOf(out.stdout);
  const counts: CrosspostCounts | null = countsOf(out.stdout);
  return { body: { ok: true, id: action.id, op: action.op, result, ...(action.choice !== undefined ? { choice: action.choice } : {}), ...(counts ? { counts } : {}) }, log: { id: action.id, op: action.op, result } };
}
