/**
 * The self-running org (BRIEF23 addendum): what `GET /api/hub/org` hands the 개요's 운영 고리, read off the org loop's own
 * state files. Every part is null when its file is missing or unreadable, so the map can say 연결 안 됨 for that role and
 * never guess. Text is already stripped of paths and process ids on the server.
 */

export type OrgVerdict = 'pass' | 'fail' | 'blocked_ok' | 'needs_owner';

export interface OrgPlan {
  /** When 참모장 wrote it. */
  at: string | null;
  date: string;
  /** 'script' = the plan was written by rules, not a model. */
  engine: string;
  summary: string;
  items: { goal: string; engine: string; autonomous: boolean }[];
  /** Drafts for the owner's 정하실 일; not in the 승인함. */
  ownerCards: { title: string; why: string }[];
}

export interface OrgJob {
  id: string;
  goal: string;
  engine: string;
  state: 'ready' | 'running' | 'done' | 'waiting_quota';
  queuedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  grade: OrgVerdict | null;
}

export interface OrgGradeRow { at: string; job: string; verdict: OrgVerdict; score: number | null; lessons: string[] }

export interface OrgSnapshot {
  /** The org's root exists and its state snapshot parsed. */
  linked: boolean;
  updatedAt: string | null;
  plan: OrgPlan | null;
  queue: { ready: number; running: number; done: number; waitingQuota: number } | null;
  budgets: { maxConcurrent: number | null; maxJobsPerDay: number | null; startedToday: number | null } | null;
  /** Newest first, at most 40. */
  jobs: OrgJob[];
  /** Newest first, at most 60. */
  grades: OrgGradeRow[] | null;
  /** The 교훈 the learning step wrote back for the next plan. */
  lessons: string[] | null;
  /** msg-autopilot's own numbers (~/.msg/autopilot/metrics.json): how many merges it made in the last 24 h. Absent = not read. */
  autopilot?: { at: string; merged: number; blocked: number; fixJobs: number } | null;
}

/** An org loop job id (`<yyyymmdd>-org-<slug>`): the only ids `POST /api/hub/org/act` takes. */
export const ORG_JOB_RE = /^[0-9]{8}-org-[a-z0-9-]{1,80}$/;

/** What the 운영 고리's buttons can ask of the org loop (`$ORG/bin/act.sh <action> [arg]`). */
export type OrgActBody =
  | { action: 'start' | 'drop' | 'stop'; id: string }
  | { action: 'cap-add'; n: number };

/** act.sh's one line: done or not, and a short Korean sentence for the owner. */
export interface OrgActResult { ok: boolean; msg: string }

export const ORG_EMPTY: OrgSnapshot ={ linked: false, updatedAt: null, plan: null, queue: null, budgets: null, jobs: [], grades: null, lessons: null };
