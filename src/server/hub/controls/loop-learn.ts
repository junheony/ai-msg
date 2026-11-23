/**
 * What the 자가 개선 루프 learns from each round, so the next round needs the owner less:
 *  (a) metrics.jsonl: one line per loop job once it ends: its status, how long it ran, how long it sat blocked,
 *      the test pass rate its REPORT states, and how many of its chain's drafts the owner rejected or reverted.
 *  (b) lessons.jsonl: every loop/hub draft the owner rejected in 승인함, every `Revert "…"` commit in a loop job's
 *      worktree, and lessons written by hand (`msg-loop lesson "…"`). The ones that apply to a job go into its brief (the hub's
 *      다음 작업, the loop's own, its fixes and its goal jobs; lesson-pick.ts): a mistake repeated across runs as a 금지 rule.
 *  (c) hooks.json: the slots for the next stages (an auto preview of a reviewed UI change, one batched approval a day).
 *      Both are off and do nothing yet; the loop calls them at the points where they will plug in.
 * Everything here appends or reads under ~/.msg/loop; nothing is deleted, nothing leaves the machine.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalItem } from './approvals';
import type { RunItem } from './jobs';
import { lessonBriefSection, repeatStats, type LessonContext, type RepeatStats } from './lesson-pick';

export interface TestCount { passed: number; failed: number; total: number; passRate: number }

export interface LoopMetric {
  ts: string;
  run: string;
  /** The chain's first run and this job's depth in it. */
  root: string;
  depth: number;
  engine: string | null;
  status: RunItem['statusKind'];
  /** startedAt → endedAt. */
  durationMs: number | null;
  /** For a 막힘/일부 end: from its end until this measure (how long it has sat waiting); 0 for a clean end. */
  blockedMs: number;
  tests: TestCount | null;
  /** Of this chain so far: drafts the owner rejected in 승인함, and `Revert` commits in its worktree. */
  ownerRejected: number;
  ownerReverted: number;
}

export type LessonKind = 'rejected' | 'reverted' | 'manual' | 'graded';
export interface Lesson {
  ts: string; kind: LessonKind; /** approval id, commit sha, 'manual', or `<run>#<attempt>#<n>` for a grading */ ref: string; title: string; note: string;
  /** A grading's cause rule, which the boss writes into CLAUDE.md / AGENTS.md once it repeats across jobs. */
  rule?: string;
}

export interface LoopHooks {
  /** A reviewed UI change that could be previewed automatically (stage 2). */
  preview: { enabled: boolean };
  /** One combined approval a day instead of one per draft (on unless hooks.json says `false`); `at` is KST HH:MM. */
  batchApproval: { enabled: boolean; at: string };
}
export const HOOK_DEFAULTS: LoopHooks = { preview: { enabled: false }, batchApproval: { enabled: true, at: '09:00' } };

export function parseHooks(raw: unknown): LoopHooks {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, Record<string, unknown> | undefined>) : {};
  const at = typeof o.batchApproval?.at === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.batchApproval.at) ? o.batchApproval.at : HOOK_DEFAULTS.batchApproval.at;
  return { preview: { enabled: o.preview?.enabled === true }, batchApproval: { enabled: o.batchApproval?.enabled !== false, at } };
}

/**
 * The test count a REPORT states, newest form first: vitest's `Tests  2 failed | 5293 passed (5295)`,
 * `5295 passed`, `12 passed, 1 failed`, `통과 40/42`. The last such line in the report wins (the final run). Null = none stated.
 * When the report has `테스트:` lines, only the text after `→` of the last such line with a readable count counts (key=value
 * pairs like `pass=35` ignored); `테스트:` lines but no count (안 돌림 …) → null. Without `테스트:` lines the whole body is read.
 */
export function parseTests(report: string | null): TestCount | null {
  if (!report) return null;
  const testLines = report.split('\n').filter((l) => /^\s*[-*]?\s*`?테스트:/.test(l));
  if (!testLines.length) return countTests(report);
  const counts = testLines.filter((l) => l.includes('→')).map((l) => countTests(l.split('→').slice(1).join('→').replace(/\b\w+=\S+/g, ''))).filter((c): c is TestCount => !!c);
  return counts.at(-1) ?? null;
}

function countTests(report: string): TestCount | null {
  let best: { passed: number; failed: number } | null = null;
  for (const line of report.split('\n')) {
    const passed = /(\d[\d,]*)\s*(?:passed|pass(?:ing)?|통과)\b/i.exec(line);
    const failed = /(\d[\d,]*)\s*(?:failed|fail(?:ing|ures?)?|실패)\b/i.exec(line);
    const ratio = /(?:통과|pass(?:ed)?)\s*[:：]?\s*(\d+)\s*\/\s*(\d+)/i.exec(line) ?? /\b(\d+)\s*\/\s*(\d+)\s*(?:통과|pass(?:ed|ing)?\b|ok\b)/i.exec(line);
    const n = (m: RegExpExecArray | null) => (m ? Number(m[1]!.replace(/,/g, '')) : 0);
    if (ratio) best = { passed: Number(ratio[1]), failed: Math.max(0, Number(ratio[2]) - Number(ratio[1])) };
    else if (passed) best = { passed: n(passed), failed: n(failed) };
  }
  if (!best) return null;
  const total = best.passed + best.failed;
  return { ...best, total, passRate: total ? Math.round((best.passed / total) * 1000) / 1000 : 0 };
}

/** The brief section the next run reads: the newest lessons, one line each. Empty string when there are none. */
export function lessonsSection(lessons: Lesson[], max = 8): string {
  const pick = lessons.slice(-max).reverse();
  if (!pick.length) return '';
  const word: Record<LessonKind, string> = { rejected: '오너가 거절', reverted: '오너가 되돌림', manual: '오너 메모', graded: '채점 지적' };
  return ['## 지난 거절·되돌림·채점 지적 (자동 포함)', '같은 방향을 다시 제안하지 말고, 같은 지적을 다시 받지 않게 한다. 피할 수 없으면 왜 다른지 REPORT 에 적는다.',
    ...pick.map((l) => `- ${word[l.kind]}: ${l.title}${l.note ? ` — ${l.note}` : ''}`.slice(0, 300))].join('\n');
}

/** `Revert "x"` commits in `cwd` since `since` (ISO), read-only (`git log`). Any git error → none. */
export const gitReverts = (cwd: string, since: string): Promise<{ sha: string; subject: string }[]> => new Promise((resolve) => {
  execFile('git', ['-C', cwd, 'log', `--since=${since}`, '--grep=^Revert', '--format=%h%x09%s', '-n', '20'], { timeout: 10_000 }, (err, stdout) => {
    if (err) return resolve([]);
    resolve(String(stdout).split('\n').filter(Boolean).map((l) => { const [sha, ...s] = l.split('\t'); return { sha: sha!, subject: s.join('\t') }; }));
  });
});

/** Where the loop's learning files live (beside loop.ts's config/state/decisions). */
export function learnPaths(dir: string) {
  return { metrics: path.join(dir, 'metrics.jsonl'), lessons: path.join(dir, 'lessons.jsonl'), hooks: path.join(dir, 'hooks.json') };
}

const readLines = async <T>(f: string, max = 512 * 1024): Promise<T[]> => {
  const t = await fs.readFile(f, 'utf8').catch(() => '');
  return t.slice(-max).split('\n').flatMap((l) => { try { return l.trim() ? [JSON.parse(l) as T] : []; } catch { return []; } });
};

export interface LearnDeps {
  dir: string;
  home: string;
  now: () => number;
  approvals: { list(): Promise<{ pending: ApprovalItem[]; decided: ApprovalItem[] }> };
  reverts?: (cwd: string, since: string) => Promise<{ sha: string; subject: string }[]>;
  report?: (run: RunItem) => Promise<string | null>;
}

/** The drafts the loop and the hub file to 승인함 carry these `from` values (next.ts / loop.ts). */
const OURS = new Set(['msg-loop', 'owner(hub)']);

export function createLearn(d: LearnDeps) {
  const p = learnPaths(d.dir);
  const reverts = d.reverts ?? gitReverts;
  const iso = () => new Date(d.now()).toISOString();
  const append = async (f: string, v: unknown) => {
    await fs.mkdir(d.dir, { recursive: true, mode: 0o700 });
    await fs.appendFile(f, JSON.stringify(v) + '\n', { mode: 0o600, flag: 'a' });
  };
  const abs = (cwd: string) => (cwd.startsWith('~/') ? path.join(d.home, cwd.slice(2)) : cwd);

  const lessons = () => readLines<Lesson>(p.lessons);

  return {
    paths: p,
    lessons,
    /** The newest lessons as brief lines (for jobs.nextDraft). */
    async lessonLines(max = 8): Promise<string> { return lessonsSection(await lessons(), max); },
    /** The lessons for one job's brief: its repeated mistakes as 금지, the related rest, the owner's own (lesson-pick.ts). */
    async lessonBrief(ctx: LessonContext): Promise<string> { return lessonBriefSection(await lessons(), ctx); },
    /** How often a mistake comes back in another run, over the lessons since `since` (ms). */
    async repeats(since?: number): Promise<RepeatStats> { return repeatStats(await lessons(), since === undefined ? {} : { since }); },
    async hooks(): Promise<LoopHooks> {
      try { return parseHooks(JSON.parse(await fs.readFile(p.hooks, 'utf8'))); } catch { return HOOK_DEFAULTS; }
    },
    async addLesson(title: string, note = ''): Promise<Lesson> {
      const l: Lesson = { ts: iso(), kind: 'manual', ref: 'manual', title: title.trim().slice(0, 200), note: note.trim().slice(0, 400) };
      if (!l.title) throw new Error('lesson title is empty');
      await append(p.lessons, l);
      return l;
    },
    /**
     * A grading's lessons: each cause rule, and on a fail its first issues. Written once per (run, attempt, n). Returns the
     * ones added (the loop counts them as 학습).
     */
    async addGraded(v: { run: string; path: string; attempt: number; pass: boolean; score: number; grader: string; issues: string[]; rules: string[]; ts: string }): Promise<Lesson[]> {
      const have = new Set((await lessons()).map((l) => `${l.kind}:${l.ref}`));
      const items = [...v.rules.map((r) => ({ title: r, rule: r })), ...(v.pass ? [] : v.issues.filter((t) => !/^채점 모델 응답 없음/.test(t)).slice(0, 2).map((t) => ({ title: t, rule: undefined as string | undefined })))];
      const out: Lesson[] = [];
      for (const [n, it] of items.entries()) {
        const l: Lesson = { ts: v.ts, kind: 'graded', ref: `${v.run}#${v.attempt}#${n}`, title: it.title.slice(0, 200), note: `${v.path} ${v.grader} ${v.score}점${v.pass ? '' : ' 돌려보냄'}`, ...(it.rule ? { rule: it.rule.slice(0, 300) } : {}) };
        if (have.has(`graded:${l.ref}`)) continue;
        await append(p.lessons, l); out.push(l);
      }
      return out;
    },
    /**
     * New lessons since the last sync: owner rejections of our drafts in 승인함, and revert commits in loop worktrees.
     * Each is written once (by its ref). Returns the ones added.
     */
    async sync(runs: RunItem[]): Promise<Lesson[]> {
      const have = new Set((await lessons()).map((l) => `${l.kind}:${l.ref}`));
      const out: Lesson[] = [];
      const add = async (l: Lesson) => { const k = `${l.kind}:${l.ref}`; if (have.has(k)) return; have.add(k); out.push(l); await append(p.lessons, l); };
      const { decided } = await d.approvals.list().catch(() => ({ decided: [] as ApprovalItem[], pending: [] }));
      for (const a of decided) {
        // a request the loop withdrew itself (decided by msg-loop) is not the owner's rejection
        if (a.decision?.status !== 'rejected' || !OURS.has(a.from) || a.decision.by === 'msg-loop') continue;
        await add({ ts: a.decision.at, kind: 'rejected', ref: a.id, title: a.title.slice(0, 200), note: a.decision.note.slice(0, 400) });
      }
      for (const r of runs) {
        if (!r.loop || !r.cwd || !r.startedAt) continue;
        for (const c of await reverts(abs(r.cwd), r.startedAt)) await add({ ts: iso(), kind: 'reverted', ref: c.sha, title: c.subject.slice(0, 200), note: `${r.path} 이후 ${r.cwd} 에서` });
      }
      return out;
    },
    /** One metrics line per loop job that has ended and was not measured yet (`measured` is the loop state's set). */
    async measure(runs: RunItem[], measured: Record<string, string>, rejectedByRoot: (root: string) => number): Promise<LoopMetric[]> {
      const all = await lessons();
      const out: LoopMetric[] = [];
      for (const r of runs) {
        if (!r.loop || measured[r.id] || r.alive || r.working || !r.endedAt) continue;
        const end = Date.parse(r.endedAt);
        const start = r.startedAt ? Date.parse(r.startedAt) : NaN;
        const m: LoopMetric = {
          ts: iso(), run: r.id, root: r.loop.root, depth: r.loop.depth, engine: r.engine, status: r.statusKind,
          durationMs: Number.isFinite(start) ? Math.max(0, end - start) : null,
          blockedMs: r.statusKind === 'blocked' || r.statusKind === 'partial' ? Math.max(0, d.now() - end) : 0,
          tests: parseTests(d.report ? await d.report(r).catch(() => null) : null),
          ownerRejected: rejectedByRoot(r.loop.root),
          ownerReverted: all.filter((l) => l.kind === 'reverted' && l.note.startsWith(`${r.path} `)).length,
        };
        await append(p.metrics, m);
        measured[r.id] = m.ts;
        out.push(m);
      }
      return out;
    },
  };
}

export type LearnService = ReturnType<typeof createLearn>;
