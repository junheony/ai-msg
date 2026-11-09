/**
 * 봇 활동 줄: any bot on this server can say what it did by appending one JSON line to `~/.msg/activity/<bot>.jsonl`:
 *
 *   {"ts":"2026-11-09T05:28:00+09:00","bot":"grok-nexus","title":"NEXUS 유닛 실패 원인 조사","status":"done",
 *    "detail":"v9pp-ex 재시작 루프 원인: …","job_dir":"~/jobs/20261109-nexus"}
 *
 * status: done | blocked | partial | running | info. `job_dir` ties the line to a `~/jobs/<name>` folder; the folder's
 * own REPORT.md STATUS still wins when it has one (the report is the record, the line is the bot's word). Read-only:
 * nothing here writes, moves or trims a bot's file. The full schema is docs/activity-feed.md.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { forbiddenReason, redact } from './guard';
import type { RunItem } from './jobs';

export const ACTIVITY_STATUSES = ['done', 'blocked', 'partial', 'running', 'info'] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export interface ActivityLine {
  ts: string;
  bot: string;
  title: string;
  status: ActivityStatus;
  detail: string | null;
  /** `<name>` of `~/jobs/<name>` when the line names a job folder there, else null. */
  job: string | null;
  file: string;
}

/** Lines older than this are history the overview does not read. */
export const ACTIVITY_DAYS = 7;
/** A `running` line with nothing newer for this long is not "under way" any more (shown as ended, no status). */
export const RUNNING_STALE_MS = 6 * 3600_000;
const MAX_FILE_TAIL = 512 * 1024;
const MAX_FILES = 40;

const BOT_OK = /^[\p{L}\p{N}][\p{L}\p{N}._ -]{0,39}$/u;
const JOB_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

/** `~/jobs/x`, `<home>/jobs/x`, `jobs/x` or `x` → `x`; anything outside ~/jobs → null. */
export function jobNameOf(home: string, raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let p = raw.trim().replace(/\/+$/, '');
  if (p.startsWith('~/')) p = path.join(home, p.slice(2));
  else if (!p.startsWith('/')) p = path.join(home, p.startsWith('jobs/') ? p : path.join('jobs', p));
  const rel = path.relative(path.join(home, 'jobs'), path.resolve(p));
  return rel && !rel.startsWith('..') && !rel.includes(path.sep) && JOB_NAME.test(rel) ? rel : null;
}

/** One line as an ActivityLine, or null when it is not one (bad JSON, no title, unknown status, a bad time). */
export function parseActivity(text: string, home: string, file: string): ActivityLine | null {
  let o: Record<string, unknown>;
  try { const v = JSON.parse(text) as unknown; if (!v || typeof v !== 'object' || Array.isArray(v)) return null; o = v as Record<string, unknown>; } catch { return null; }
  const ts = typeof o.ts === 'string' || typeof o.ts === 'number' ? new Date(o.ts) : null;
  if (!ts || Number.isNaN(ts.getTime())) return null;
  const bot = typeof o.bot === 'string' ? o.bot.trim() : '';
  const title = typeof o.title === 'string' ? o.title.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
  const status = typeof o.status === 'string' ? o.status.trim().toLowerCase() : '';
  if (!BOT_OK.test(bot) || !title || !(ACTIVITY_STATUSES as readonly string[]).includes(status)) return null;
  const detail = typeof o.detail === 'string' && o.detail.trim() ? o.detail.replace(/\s+/g, ' ').trim().slice(0, 1000) : null;
  return { ts: ts.toISOString(), bot, title, status: status as ActivityStatus, detail, job: jobNameOf(home, o.job_dir), file };
}

async function tail(file: string): Promise<string> {
  const fh = await fs.open(file, 'r');
  try {
    const st = await fh.stat();
    const start = Math.max(0, st.size - MAX_FILE_TAIL);
    const buf = Buffer.alloc(st.size - start);
    await fh.read(buf, 0, buf.length, start);
    const t = buf.toString('utf8');
    // a cut first line is half a record
    return start > 0 ? t.slice(t.indexOf('\n') + 1) : t;
  } finally { await fh.close(); }
}

/** Every readable line of the last ACTIVITY_DAYS, newest first. A missing folder is no activity, not an error. */
export async function readActivity(o: { root: string; home: string; now: number }): Promise<ActivityLine[]> {
  const dir = path.join(o.root, 'activity');
  let names: string[] = [];
  try { names = (await fs.readdir(dir)).filter((n) => n.endsWith('.jsonl') && !n.startsWith('.')); } catch { return []; }
  const cutoff = o.now - ACTIVITY_DAYS * 86_400_000;
  const out: ActivityLine[] = [];
  await Promise.all(names.slice(0, MAX_FILES).map(async (n) => {
    const f = path.join(dir, n);
    try {
      const st = await fs.stat(f);
      if (!st.isFile() || st.mtimeMs < cutoff) return;
      for (const line of (await tail(f)).split('\n')) {
        if (!line.trim()) continue;
        const a = parseActivity(line, o.home, n);
        if (a && Date.parse(a.ts) >= cutoff && Date.parse(a.ts) <= o.now + 5 * 60_000) out.push(a);
      }
    } catch { /* unreadable: skip */ }
  }));
  return out.sort((a, b) => b.ts.localeCompare(a.ts));
}

const KIND: Record<ActivityStatus, RunItem['statusKind']> = { done: 'done', blocked: 'blocked', partial: 'partial', running: 'none', info: 'other' };

/**
 * Folds the activity lines into the run list: a line naming a listed job folder tags that run with its bot (and, when
 * the folder has no final STATUS yet, says done/blocked/under way for it); the latest line per bot+title that names no
 * listed folder becomes a row of its own (`act:` id, no report or log to open, its detail shown instead).
 */
export function mergeActivity(runs: RunItem[], lines: ActivityLine[], o: { now: number; secrets?: string[] }): RunItem[] {
  const byName = new Map(runs.filter((r) => r.root === 'jobs').map((r) => [r.name, r]));
  const out = runs.map((r) => ({ ...r }));
  const index = new Map(out.map((r, i) => [r.id, i]));
  const own = new Map<string, ActivityLine>();
  const seen = new Set<string>();
  for (const a of lines) {
    const r = a.job ? byName.get(a.job) : undefined;
    if (r) {
      const i = index.get(r.id)!;
      const cur = out[i]!;
      if (seen.has(cur.id)) continue; // newest line per job wins
      seen.add(cur.id);
      const fresh = o.now - Date.parse(a.ts) < RUNNING_STALE_MS;
      out[i] = {
        ...cur,
        bot: a.bot,
        ...(cur.statusKind === 'none' && !cur.alive ? {
          statusKind: KIND[a.status], status: cur.status ?? a.status.toUpperCase(),
          working: cur.working || (a.status === 'running' && fresh),
          reason: a.status === 'blocked' || a.status === 'partial' ? (a.detail ? redact(a.detail, o.secrets) : null) : cur.reason ?? null,
          endedAt: a.status === 'running' && fresh ? null : cur.endedAt ?? a.ts,
        } : {}),
        summary: cur.summary ?? (a.detail ? redact(a.detail, o.secrets) : null),
      };
      continue;
    }
    const k = `${a.bot}\n${a.title}`;
    if (!own.has(k)) own.set(k, a);
  }
  for (const a of own.values()) {
    const fresh = o.now - Date.parse(a.ts) < RUNNING_STALE_MS;
    const working = a.status === 'running' && fresh;
    const detail = a.detail ? redact(a.detail, o.secrets) : null;
    const id = createHash('sha256').update(`${a.bot}\n${a.title}`).digest('hex').slice(0, 12);
    out.push({
      id: `act:${id}`, root: 'act', name: a.bot, path: `~/.msg/activity/${a.file}`, title: redact(a.title, o.secrets), mode: null,
      engine: null, account: null, launchedByMsg: false, pids: [], alive: false,
      startedAt: a.ts, endedAt: working ? null : a.ts, elapsedMs: null,
      status: a.status.toUpperCase(), statusKind: KIND[a.status], limitHit: false, hasReport: false, hasLog: false,
      locked: forbiddenReason(a.title, a.detail), cwd: null, updatedAt: a.ts,
      source: 'activity', bot: a.bot, working,
      reason: a.status === 'blocked' || a.status === 'partial' ? detail : null, summary: detail, loop: null,
    });
  }
  return out;
}
