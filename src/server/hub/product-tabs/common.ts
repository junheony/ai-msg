/**
 * Shared readers for the product tabs (Payback, Stock Terminal). Everything here only reads: markdown files by a fixed
 * name, `git` and `systemctl --user` with fixed argv, and one loopback health URL per product. A missing file, an odd
 * table or a dead endpoint is never fatal; the value becomes null and the page says 미수집. Every line that reaches the
 * page passes `plain()`, which takes out code, paths, ports, addresses and agent tokens, or drops the line.
 */
import fs from 'node:fs/promises';
import type { CodeState, Job, JobState, SourceRead, SourceState } from '../../../shared/product-types';
import { sayOrNull } from '../../../shared/human-text';

export interface ProductDeps {
  /** A text file (bounded); null when missing or too big. */
  readText: (file: string) => Promise<string | null>;
  /** Fixed-argv, read-only command; stdout or null. */
  exec: (cmd: string, args: string[], timeoutMs: number) => Promise<string | null>;
  /** GET a loopback JSON health URL; rejects on any failure. */
  fetchJson: (url: string, timeoutMs: number) => Promise<unknown>;
  now: () => number;
  home: string;
}

const MAX_TEXT = 400_000;
export async function readTextCapped(file: string): Promise<string | null> {
  try {
    const st = await fs.stat(file);
    if (!st.isFile() || st.size > MAX_TEXT) return null;
    return await fs.readFile(file, 'utf8');
  } catch { return null; }
}

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Tracks which sources were read, for the page's footer (labels only, never a file name). */
export class Sources {
  private list: SourceRead[] = [];
  note(label: string, state: SourceState): void { this.list.push({ label, state }); }
  async text(deps: ProductDeps, label: string, file: string): Promise<string | null> {
    const t = await deps.readText(file).catch(() => null);
    this.note(label, t === null ? 'missing' : 'ok');
    return t;
  }
  all(): SourceRead[] { return this.list; }
}

/* ───────── text ───────── */

const PORTS = /\b(?:3000|3002|3011|3100|3201|3500|8000|8001|8002|8790|9399|55450)\b/g;
/**
 * A line for the owner, or null. Code spans, links, hosts, wallet-shaped hex, ports, env names and session counters go
 * first; then the shared agent-token scrub, which also gives up on a line with too little Korean left in it.
 */
export function plain(s: string | null | undefined, max = 140): string | null {
  if (!s) return null;
  let t = s
    .replace(/`[^`]*`/g, ' ')
    .replace(/\*\*|__/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\b[\w-]+\.(?:trade|io|com|xyz|co|net|org|dev)(?:\/\S*)?/gi, ' ')
    .replace(/\b0x[0-9a-fA-F]{4,}\b/g, ' ')
    .replace(/\b(?:127\.0\.0\.1|localhost)(?::\d+)?/g, ' ')
    .replace(/(^|\s):\d{2,5}\b/g, '$1')
    .replace(PORTS, ' ')
    .replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, ' ')
    .replace(/(^|[\s(])\d+차(?:\s*[:—-])?/g, '$1')
    .replace(/\bwave\s?\d+\b/gi, ' ')
    .replace(/\bpush\/merge\b/gi, '푸시·머지')
    .replace(/\s+[—–]\s+/g, ', ')
    .replace(/[—–]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  t = sayOrNull(t) ?? '';
  t = t.replace(/^[\s,:;·—–-]+|[\s,:;·.—–-]+$/g, '').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max).replace(/[\s,·]+\S*$/, '')}…` : t;
}

/** Parenthesised asides go (they are where the evidence and file names live), as do arrows to an output. */
export const dropAsides = (s: string): string => s.replace(/\s*\([^()]*\)/g, '').replace(/\s*\([^()]*\)/g, '').split(/\s*(?:→|=>)\s*/)[0]!;

/** The body of the first heading that matches, up to the next heading of the same or a higher level. */
export function section(md: string | null, heading: RegExp): string | null {
  if (!md) return null;
  const lines = md.split('\n');
  const at = lines.findIndex((l) => /^#{1,6}\s/.test(l) && heading.test(l));
  if (at < 0) return null;
  const level = /^(#+)/.exec(lines[at]!)![1]!.length;
  const end = lines.findIndex((l, i) => i > at && /^(#+)\s/.test(l) && /^(#+)/.exec(l)![1]!.length <= level);
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n');
}

/** Body rows of the first markdown table in `text` (header and divider left out); cells trimmed. */
export function tableRows(text: string | null): string[][] {
  if (!text) return [];
  const rows: string[][] = [];
  let seenDivider = false;
  for (const line of text.split('\n')) {
    if (!line.trim().startsWith('|')) { if (seenDivider && rows.length > 0) break; continue; }
    const cells = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) { seenDivider = true; continue; }
    if (seenDivider) rows.push(cells);
  }
  return rows;
}

/** `- item` / `1. item` lines right after a line matching `lead` (until the list ends). */
export function listAfter(md: string | null, lead: RegExp): string[] {
  if (!md) return [];
  const lines = md.split('\n');
  const at = lines.findIndex((l) => lead.test(l));
  if (at < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    const m = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(l);
    if (m) { out.push(m[1]!.trim()); continue; }
    if (!l.trim() && out.length === 0) continue;
    break;
  }
  return out;
}

/** A list's items, top level only. */
export const listItems = (text: string | null): string[] => (text ?? '').split('\n').map((l) => /^(?:[-*]|\d+\.)\s+(.*)$/.exec(l)?.[1]?.trim()).filter((x): x is string => !!x);

/** `2026-10-27`, or `(10-30` with the year taken from `now` (a month after now means last year). */
export function docDate(s: string | null | undefined, now: number): string | null {
  if (!s) return null;
  const full = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (full) return `${full[1]}-${full[2]}-${full[3]}`;
  const short = /(?:^|[\s(])(\d{2})-(\d{2})(?=[\s,)]|$)/.exec(s);
  if (!short) return null;
  const today = new Date(now);
  const month = Number(short[1]);
  if (month < 1 || month > 12) return null;
  const year = month > today.getUTCMonth() + 1 ? today.getUTCFullYear() - 1 : today.getUTCFullYear();
  return `${year}-${short[1]}-${short[2]}`;
}

/** Content words (2+ letters) for telling whether two lines say the same thing. */
export const words = (s: string): Set<string> => new Set((s.toLowerCase().match(/[가-힣a-z0-9]{2,}/g) ?? []).filter((w) => !['또는', '그리고', '여부', '확인', '결정'].includes(w)));
export function sameThing(a: string, b: string): boolean {
  const wa = words(a), wb = words(b);
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared >= 2;
}

/* ───────── systemd (state only: no unit files, no logs) ───────── */

export interface UnitDef { unit: string; label: string; cadence: string | null }

interface UnitRow { unit: string; active: string; sub: string }
interface TimerRow { unit: string; activates: string; last: number | null; next: number | null }

const usToIso = (v: unknown): string | null => {
  const n = numOf(v);
  return n !== null && n > 0 ? new Date(Math.floor(n / 1000)).toISOString() : null;
};

/** One read of the units and timers matching `patterns`; null when systemd did not answer. */
export async function readUnits(deps: ProductDeps, patterns: string[]): Promise<{ units: UnitRow[]; timers: TimerRow[] } | null> {
  const [u, t] = await Promise.all([
    deps.exec('systemctl', ['--user', 'list-units', '--all', '--no-legend', '--plain', '--no-pager', '-o', 'json', ...patterns], 5_000),
    deps.exec('systemctl', ['--user', 'list-timers', '--all', '--no-pager', '-o', 'json', ...patterns.map((p) => p.endsWith('*') ? p : `${p}`)], 5_000),
  ]);
  if (u === null) return null;
  const parse = (s: string | null): unknown[] => { try { const v = JSON.parse(s ?? '[]') as unknown; return Array.isArray(v) ? v : []; } catch { return []; } };
  const units = parse(u).filter(isObj).map((r) => ({ unit: String(r.unit ?? ''), active: String(r.active ?? ''), sub: String(r.sub ?? '') })).filter((r) => r.unit);
  const timers = parse(t).filter(isObj).map((r) => ({ unit: String(r.unit ?? ''), activates: String(r.activates ?? ''), last: numOf(r.last), next: numOf(r.next) })).filter((r) => r.unit);
  return { units, timers };
}

/** A timer's gap between runs, rounded the way a person says it ("10분", "1시간", "매일"). */
export function cadenceOf(sec: number): string | null {
  if (!Number.isFinite(sec) || sec <= 0) return null;
  if (sec >= 20 * 3600 && sec <= 28 * 3600) return '매일';
  if (sec >= 3000) return `${Math.round(sec / 3600)}시간`;
  if (sec >= 50) return `${Math.max(1, Math.round(sec / 60))}분`;
  return `${Math.round(sec)}초`;
}

/** The owner's view of one background job: a service, or a timer with the service it fires. */
export function jobsOf(defs: UnitDef[], read: { units: UnitRow[]; timers: TimerRow[] } | null): Job[] {
  return defs.map((d) => {
    if (read === null) return { label: d.label, cadence: d.cadence, state: 'unknown' as JobState, lastRun: null, nextRun: null };
    const svc = read.units.find((u) => u.unit === `${d.unit}.service`);
    const timerUnit = read.units.find((u) => u.unit === `${d.unit}.timer`);
    const timer = read.timers.find((t) => t.unit === `${d.unit}.timer` || t.activates === `${d.unit}.service`);
    let state: JobState = 'unknown';
    if (svc?.active === 'failed' || timerUnit?.active === 'failed') state = 'failed';
    else if (svc && (svc.active === 'active' || svc.active === 'activating') && svc.sub !== 'exited') state = 'running';
    else if (timerUnit && timerUnit.active === 'active') state = 'waiting';
    else if (svc || timerUnit) state = 'stopped';
    const every = timer && timer.last && timer.next && timer.next > timer.last ? cadenceOf((timer.next - timer.last) / 1e6) : null;
    return { label: d.label, cadence: d.cadence ?? every, state, lastRun: timer ? usToIso(timer.last) : null, nextRun: timer ? usToIso(timer.next) : null };
  });
}

/* ───────── git (state only) ───────── */

const GIT_MS = 5_000;
export async function gitState(deps: ProductDeps, repo: string, extraTrees: string[] = []): Promise<CodeState | null> {
  const refs = await deps.exec('git', ['-C', repo, 'for-each-ref', '--format=%(objectname)%09%(committerdate:iso-strict)%09%(upstream:short)%09%(upstream:track)', 'refs/heads'], GIT_MS);
  if (refs === null) return null;
  const rows = refs.split('\n').filter(Boolean).map((l) => { const [sha = '', date = '', up = '', track = ''] = l.split('\t'); return { sha, date, up, track }; });
  const tips = [...new Set(rows.map((r) => r.sha).filter((s) => /^[0-9a-f]{7,40}$/.test(s)))];
  const independent = tips.length > 1 ? await deps.exec('git', ['-C', repo, 'merge-base', '--independent', ...tips], GIT_MS) : tips.join('\n');
  const remotes = await deps.exec('git', ['-C', repo, 'remote'], GIT_MS);
  const trees = [repo, ...extraTrees];
  const dirty = await Promise.all(trees.map((t) => deps.exec('git', ['-C', t, 'status', '--porcelain=v1'], GIT_MS)));
  const dates = rows.map((r) => Date.parse(r.date)).filter(Number.isFinite);
  return {
    lines: independent === null ? null : independent.split('\n').filter(Boolean).length,
    unpushed: rows.filter((r) => !r.up || /ahead/.test(r.track)).length,
    uncommitted: dirty.every((d) => d === null) ? null : dirty.reduce((n, d) => n + (d ?? '').split('\n').filter(Boolean).length, 0),
    hasRemote: remotes === null ? null : remotes.trim().length > 0,
    lastCommit: dates.length ? new Date(Math.max(...dates)).toISOString() : null,
  };
}

/** Worktree folders of a repo (from `git worktree list`), for the uncommitted count only. Never shown. */
export async function worktreesOf(deps: ProductDeps, repo: string): Promise<string[]> {
  const out = await deps.exec('git', ['-C', repo, 'worktree', 'list', '--porcelain'], GIT_MS);
  if (!out) return [];
  return out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9).trim()).filter((p) => p && p !== repo);
}

export const emptyCode = (): CodeState => ({ lines: null, unpushed: null, uncommitted: null, hasRemote: null, lastCommit: null });

export const latest = (...v: (string | null | undefined)[]): string | null => {
  let best: string | null = null;
  for (const x of v) if (x && Number.isFinite(Date.parse(x)) && (!best || Date.parse(x) > Date.parse(best))) best = x;
  return best;
};
