// 정하실 일 자동 정리: a pending card whose ask is already answered by what is on disk moves to superseded/ (state only,
// nothing deleted; `unshelve` or moving the file back restores it). Three facts close a card, nothing else does:
//   1. its branch (`git`, or an old msg-boss 머지 대기 card's title) is already in its base
//   2. a commit the card names is already in its base (the ref's follow-up landed on main)
//   3. the job it waits on is DONE: an msg-autopilot 정하실 일 card for a run that finished DONE, for a run a later DONE
//      run replaced, or for a branch main now has
// Locked cards (guard.ts) and cards with no such fact are the owner's and stay.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { gitOf, type ApprovalGit, type ApprovalItem } from './approvals';
import type { RunItem } from './jobs';

export interface TidyFacts {
  /** `head` is in `base` (ancestor, or every patch already there). */
  merged: (g: ApprovalGit) => Promise<boolean>;
  /** Of the commits the card names: which exist in the repo, and whether each is in `base`. */
  commits: (repo: string, shas: string[], base: string) => Promise<{ known: string[]; inBase: string[] }>;
  runs: RunItem[];
  /** A later DONE run of the same chain or title (autopilot.ts supersededBy). */
  replacedBy: (r: RunItem, runs: RunItem[]) => RunItem | null;
  /** `~/ai-msg` as the card's repo for the autopilot's own branch cards. */
  aiMsg: string;
}

/** 7–40 hex digits with at least one digit and one letter: a commit, not a word like `defaced`. */
export const shasIn = (text: string): string[] => [...new Set((text.match(/\b[0-9a-f]{7,40}\b/g) ?? []).filter((s) => /\d/.test(s) && /[a-f]/.test(s)))].slice(0, 6);

/** A run's topic: its name without date and counter tokens (`20261110-2-2-watch-all-tokens-20261109` → `watch-all-tokens`). */
export const topicOf = (name: string): string => name.split('-').filter((t) => !/^\d+$/.test(t)).join('-');
const endOf = (r: RunItem) => Date.parse(r.endedAt ?? r.updatedAt);

const OWNER_KEY = /^msg-autopilot:owner:(.+)$/;
const BRANCH_TITLE = /^정하실 일: (\S+) main 위로 다시 올리기$/;

/** card id → the one-line reason it is no longer the owner's. Cards that stay are absent. */
export async function tidyVerdicts(cards: ApprovalItem[], f: TidyFacts): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const a of cards) {
    if (a.locked || a.decision) continue;
    const reason = await verdict(a, f).catch(() => null);
    if (reason) out.set(a.id, reason);
  }
  return out;
}

async function verdict(a: ApprovalItem, f: TidyFacts): Promise<string | null> {
  const g = gitOf(a);
  if (g) {
    if (await f.merged(g)) return `머지됨: ${g.head} 는 이미 ${g.base} 에 있음`;
    const shas = shasIn(`${a.title}\n${a.detail}`);
    if (shas.length) {
      const c = await f.commits(g.repo, shas, g.base);
      if (c.known.length && c.known.every((s) => c.inBase.includes(s))) return `후속 커밋이 ${g.base} 에 있음: ${c.inBase.slice(0, 2).map((s) => s.slice(0, 9)).join(', ')}`;
    }
  }
  const root = OWNER_KEY.exec(a.key ?? '')?.[1];
  if (a.from !== 'msg-autopilot' || !root) return null;
  const branch = root.startsWith('branch:') ? root.slice(7) : BRANCH_TITLE.exec(a.title)?.[1];
  if (branch && await f.merged({ repo: f.aiMsg, head: branch, base: 'main' })) return `머지됨: ${branch} 는 이미 main 에 있음`;
  if (root.startsWith('jobs:')) {
    // the card key is cut at 120 chars: a run id may be longer than the root it carries
    const r = f.runs.find((x) => x.id === root) ?? f.runs.find((x) => x.id.startsWith(root));
    if (r && r.statusKind === 'done') return `대상 작업이 DONE 으로 끝남: ${r.name}`;
    const by = r ? f.replacedBy(r, f.runs) : null;
    if (by) return `대상 작업을 나중 실행 ${by.name} 이 DONE 으로 대신함`;
    // a retry named differently (`…-2-2-<topic>-<date>` then `<date>-<topic>`): same topic, DONE, and it ended later
    const topic = r ? topicOf(r.name) : '';
    const later = r && topic.length >= 8 ? f.runs.find((x) => x !== r && x.root === 'jobs' && x.statusKind === 'done' && endOf(x) >= endOf(r) && topicOf(x.name) === topic) : null;
    if (later) return `같은 주제의 나중 실행 ${later.name} 이 DONE 으로 끝남`;
  }
  return null;
}

const git = (cwd: string, args: string[]): Promise<{ code: number; out: string }> => new Promise((resolve) => {
  execFile('git', ['-C', cwd, ...args], { timeout: 8000, maxBuffer: 1 << 20 }, (err, stdout) => {
    resolve({ code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1) : 0, out: String(stdout) });
  });
});

/** Read-only git facts for tidyVerdicts. A repo that is gone answers "unknown" (the card stays). */
export function liveCommitFacts(home: string): TidyFacts['commits'] {
  return async (repo, shas, base) => {
    const dir = repo.startsWith('~/') ? path.join(home, repo.slice(2)) : repo;
    if (!path.isAbsolute(dir)) return { known: [], inBase: [] };
    const known: string[] = [], inBase: string[] = [];
    for (const s of shas) {
      if ((await git(dir, ['cat-file', '-e', `${s}^{commit}`])).code !== 0) continue;
      known.push(s);
      if ((await git(dir, ['merge-base', '--is-ancestor', s, `refs/heads/${base}`])).code === 0) inBase.push(s);
    }
    return { known, inBase };
  };
}
