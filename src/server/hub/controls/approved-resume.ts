// Approved-but-not-continued work: a BLOCKED job whose REPORT says `승인 대기: <id>` is continued once when the card is
// decided (approved → one 이어서 job; rejected → a lesson only), never re-made while the card is pending. Also the
// small guards that go with it: a decided-approved card whose branch is not in main, a job folder that lost its
// BRIEF.md, and a job that would work in the main checkout.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalItem } from './approvals';
import { briefSections } from './brief-template';

/** The card ids a REPORT waits on: every id after `승인 대기:` (comma / space separated), first 60 lines. */
export function waitIds(report: string): string[] {
  const ids = new Set<string>();
  for (const line of report.split('\n').slice(0, 60)) {
    const m = /승인\s*대기\s*[:：]\s*(.+)$/.exec(line);
    if (!m) continue;
    for (const t of m[1]!.split(/[\s,，、;]+/)) {
      const id = t.replace(/^[`'"(\[]+|[`'"),.\]。]+$/g, '');
      if (/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/.test(id)) ids.add(id);
    }
  }
  return [...ids];
}

export type ResumeVerdict =
  | { kind: 'none' }
  | { kind: 'waiting'; ids: string[] }
  | { kind: 'approved'; ids: string[]; notes: string[] }
  | { kind: 'rejected'; ids: string[]; notes: string[] };

/**
 * What the cards a REPORT waits on say now. Any still pending → waiting (nothing is made). Otherwise every card that
 * was decided counts: one approved → approved (the work may go on); all rejected → rejected. Ids that are neither
 * pending nor decided (gone, expired) are ignored; none known → none.
 */
export function resumeVerdict(report: string, pending: ApprovalItem[], decided: ApprovalItem[]): ResumeVerdict {
  const ids = waitIds(report);
  if (!ids.length) return { kind: 'none' };
  const pend = ids.filter((id) => pending.some((a) => a.id === id));
  if (pend.length) return { kind: 'waiting', ids: pend };
  const dec = ids.map((id) => decided.find((a) => a.id === id)).filter((a): a is ApprovalItem & { decision: NonNullable<ApprovalItem['decision']> } => !!a?.decision);
  if (!dec.length) return { kind: 'none' };
  const notes = dec.map((a) => `${a.id}: ${a.decision.status === 'approved' ? '승인' : '거절'}${a.decision.note ? ` — ${a.decision.note.slice(0, 200)}` : ''}`);
  const ok = dec.filter((a) => a.decision.status === 'approved');
  return ok.length ? { kind: 'approved', ids: dec.map((a) => a.id), notes } : { kind: 'rejected', ids: dec.map((a) => a.id), notes };
}

/** The 이어서 brief for an approved card. `reportPath`: the blocked job's folder (`~/jobs/…`). */
export function resumeBrief(o: { title: string; path: string; cwd: string | null; notes: string[]; why: string }): string {
  return [
    `# 이어서: ${o.title}`.slice(0, 120), '',
    ...briefSections({
      goal: [`- \`${o.path}\` 작업의 승인으로 풀린 부분을 끝낸다 (BLOCKED 였고 그 카드가 승인됨, msg-autopilot 이 한 번 이어 보냄).`, ...o.notes.map((n) => `- 결정 ${n}`), `- 막혔던 이유 (보고 그대로): ${o.why}`],
      context: [`- \`${o.path}\` 의 BRIEF.md 와 REPORT.md 를 먼저 읽는다.`, ...(o.cwd ? [`- 작업 폴더: \`${o.cwd}\` (메인 체크아웃이면 새 git worktree 를 만들어 거기서 작업).`] : ['- 코드를 바꾸면 새 git worktree 의 로컬 브랜치에서.'])],
      done: ['- 승인으로 풀린 부분부터 이어서 끝낸다 (이미 한 일은 다시 하지 않는다).', '- REPORT.md 첫 줄 요약, 마지막 줄 `STATUS: DONE|BLOCKED: <이유>`.'],
      avoid: ['- 승인 범위 밖의 일(돈·키·삭제·공개 배포·서비스 재시작)은 하지 않고 `msg-approve request` 로 올린다.'],
      check: ['- 풀린 부분이 실제로 끝났는지 확인한 명령과 끝줄을 REPORT 에 적는다.'],
    }),
  ].join('\n').trimEnd();
}

/** Approved cards whose branch is not in its base: the owner said yes, the work never landed. */
export interface UnmergedApproval { id: string; title: string; branch: string; repo: string; base: string; approvedAt: string }
export async function unmergedApprovals(decided: ApprovalItem[], merged: (g: { repo: string; head: string; base: string }) => Promise<boolean>): Promise<UnmergedApproval[]> {
  const out: UnmergedApproval[] = [];
  for (const a of decided) {
    if (a.decision?.status !== 'approved' || !a.git) continue;
    if (await merged(a.git).catch(() => true)) continue;
    out.push({ id: a.id, title: a.title, branch: a.git.head, repo: a.git.repo, base: a.git.base, approvedAt: a.decision.at });
  }
  return out;
}

/** A finished job folder without BRIEF.md gets it back from msg-job.json's `brief` (+ the rules footer). True = restored. */
export async function restoreBrief(jobDir: string, footer: (cwd: string, brief: string) => string): Promise<boolean> {
  const file = path.join(jobDir, 'BRIEF.md');
  if (await fs.access(file).then(() => true, () => false)) return false;
  let meta: { brief?: unknown; cwd?: unknown };
  try { meta = JSON.parse(await fs.readFile(path.join(jobDir, 'msg-job.json'), 'utf8')) as typeof meta; } catch { return false; }
  if (typeof meta.brief !== 'string' || !meta.brief.trim()) return false;
  await fs.writeFile(file, meta.brief.trim() + '\n' + footer(typeof meta.cwd === 'string' ? meta.cwd : '', meta.brief), { mode: 0o644, flag: 'wx' }).catch(() => {});
  return true;
}

/** Pre-flight: working in the main checkout (`<home>/ai-msg`) collides with the hub's own build and other jobs. */
export const MAIN_CHECKOUT_WARNING = '⚠ 작업 폴더가 ~/ai-msg 메인 체크아웃입니다. 코드를 바꾸면 새 git worktree(예: ~/ai-msg-<이름>, 브랜치 feat/…)를 만들어 거기서 작업하세요. 메인 체크아웃은 수정하지 않습니다.';
export const isMainCheckout = (cwd: string, home: string): boolean => !!cwd && path.resolve(cwd) === path.join(home, 'ai-msg');
