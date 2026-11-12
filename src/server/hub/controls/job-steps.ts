/**
 * 단계 체크포인트 + 되돌리기. A job's checkpoints are the commits it made on its own branch (job-worktree.ts); its plan is a
 * checklist (`PROGRESS.md` in the job folder, else the brief's numbered items). 되돌리기 never rewrites history: it makes ONE new
 * revert commit on the job's branch that undoes everything after the chosen step. No reset, no force, no deletion.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { realGit, type Git } from './job-worktree';

export interface PlanItem { text: string; done: boolean }
export interface Checkpoint {
  /** Full hash — server side only; the screen shows the step number and the commit's own subject. */
  sha: string;
  /** 1-based, oldest first. */
  n: number;
  subject: string;
  at: string;
  /** The newest checkpoint: nothing after it to undo. */
  latest: boolean;
}
export interface RunSteps {
  /** False for a job that has no branch of its own (an older job, a non-code job) — the card shows no steps. */
  tracked: boolean;
  plan: PlanItem[];
  checkpoints: Checkpoint[];
  /** The plan source: a checklist the worker kept, or the brief's numbered items (done only once the job finished). */
  planFrom: 'progress' | 'brief' | null;
}

export class StepsError extends Error { constructor(readonly status: number, message: string) { super(message); } }

const CHECK_RE = /^\s*[-*]\s*\[( |x|X)\]\s+(.+?)\s*$/;
const NUM_RE = /^\s*(?:\d+[.)]|[①-⑩])\s+(.+?)\s*$/;
const clean = (t: string) => t.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);

/** Checklist lines of a PROGRESS.md; none = null. */
export function parseChecklist(text: string): PlanItem[] | null {
  const out: PlanItem[] = [];
  for (const line of text.split('\n')) {
    const m = CHECK_RE.exec(line);
    if (m) out.push({ text: clean(m[2]!), done: m[1] !== ' ' });
  }
  return out.length ? out.slice(0, 30) : null;
}

/** The brief's numbered items (3 lines in the LEVEL11 brief: `1. 작업마다 …`), without the rules footer. */
export function briefPlan(brief: string, finished: boolean): PlanItem[] {
  const out: PlanItem[] = [];
  for (const line of brief.split('\n')) {
    const m = NUM_RE.exec(line);
    if (m) out.push({ text: clean(m[1]!), done: finished });
  }
  return out.length >= 2 ? out.slice(0, 30) : [];
}

export interface StepsInput {
  /** The job's own worktree, or null when it has none. */
  worktree: { path: string; base: string } | null;
  jobDir: string;
  brief: string;
  finished: boolean;
  git?: Git;
}

export async function readSteps(i: StepsInput): Promise<RunSteps> {
  const git = i.git ?? realGit;
  const progress = await fs.readFile(path.join(i.jobDir, 'PROGRESS.md'), 'utf8').then(parseChecklist, () => null);
  const plan = progress ?? briefPlan(i.brief, i.finished);
  const planFrom = progress ? 'progress' : plan.length ? 'brief' : null;
  if (!i.worktree) return { tracked: false, plan, checkpoints: [], planFrom };
  let raw = '';
  try { raw = await git(i.worktree.path, ['log', '--reverse', '--format=%H%x1f%cI%x1f%s', `${i.worktree.base}..HEAD`]); } catch { return { tracked: false, plan, checkpoints: [], planFrom }; }
  const rows = raw.split('\n').filter(Boolean).map((l) => l.split('\x1f')).filter((p) => p.length >= 3);
  const checkpoints = rows.map((p, k): Checkpoint => ({ sha: p[0]!, n: k + 1, at: p[1]!, subject: p.slice(2).join(' ').slice(0, 120), latest: k === rows.length - 1 }));
  return { tracked: true, plan, checkpoints, planFrom };
}

/**
 * One revert commit that undoes every commit after `sha`. Refuses (StepsError) a hash that is not one of the job's
 * checkpoints, a checkpoint that is already the newest, a worktree with unsaved edits, and a revert that conflicts
 * (nothing is left half-done: the revert is aborted).
 */
export async function revertToStep(i: { worktree: { path: string; base: string }; sha: string; git?: Git; label?: string }): Promise<{ head: string; undone: number }> {
  const git = i.git ?? realGit;
  const wt = i.worktree.path;
  const list = (await git(wt, ['rev-list', '--reverse', `${i.worktree.base}..HEAD`]).catch(() => '')).split('\n').filter(Boolean);
  const at = list.indexOf(i.sha);
  if (at < 0) throw new StepsError(404, '이 작업의 단계가 아닙니다');
  const undone = list.length - at - 1;
  if (undone <= 0) throw new StepsError(409, '이미 가장 최근 단계입니다 — 되돌릴 것이 없어요');
  if (await git(wt, ['status', '--porcelain']).then((s) => s.length > 0, () => true)) throw new StepsError(409, '저장하지 않은 수정이 남아 있어 되돌릴 수 없어요 — 작업이 끝난 뒤에 다시 눌러 주세요');
  const msg = `revert: ${(i.label ?? `${at + 1}단계`).replace(/[\r\n]+/g, ' ').slice(0, 80)} 시점으로 되돌리기 (커밋 ${undone}개)`;
  try {
    await git(wt, ['revert', '--no-commit', `${i.sha}..HEAD`]);
    await git(wt, ['commit', '-m', msg]);
  } catch (err) {
    await git(wt, ['revert', '--abort']).catch(() => undefined);
    throw new StepsError(409, `되돌리다 겹치는 수정이 있어 멈췄어요 (${(err as Error).message.split('\n')[0]!.slice(0, 80)}) — 아무것도 바꾸지 않았습니다`);
  }
  return { head: await git(wt, ['rev-parse', 'HEAD']), undone };
}
