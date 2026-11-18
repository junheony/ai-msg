/**
 * 영상 › Shorts 공장: the read-only view of ~/shorts_status (status.json, channels.json, history.jsonl, reference_ledger.json;
 * schema in scripts/shorts-factory/SCHEMA.md) plus three host probes (df, claude-pick, codex). Attached to the 영상 mode as
 * `mode.shorts`; the engineering-shorts page stays exactly as collectVideo builds it.
 *
 * Honesty rules: a missing or malformed file is said so; a null count stays null (미공개/미수집), never 0; the bootstrap
 * status.json (placeholder) is never healthy. Nothing here writes, uploads or downloads.
 */
import type { HubAlert, HubKpi, HubState, SfBestVideo, SfBlocker, SfBreakout, SfBreakouts, SfChannelYpp, SfGoal, SfGoalDelta, SfYppMetric, SfLoopRule, SfOwnerItem, SfOwnerQueue, SfViralLoop, SfCrosspostCard, SfCrosspostGroup, SfCrosspostItem, SfCrosspostOp, SfCrosspostTodo, SfLongform, SfLongformItem, SfRoutineRow, SfCalendar, SfCalendarDay, SfCalendarItem, SfChannel, SfClaudeAccount, SfDistCell, SfDistChannel, SfDistShort, SfDistUpload, SfDistribution, SfFactoryBlockers, SfFactoryCard, SfFactoryItem, SfTrendRef, SfTrendRefs, SfUploadFlow, SfViewsPlan, SfViewsPlanChange, SfViewsPlanState, SfUploadState, SfWall, SfWallVideo, SfFile, SfFileState, SfLedger, SfLedgerItem, SfLedgerStatus, SfLedgerType, SfPipeline, SfPlatformId, SfPlatformStatus, SfRoutineStatus, SfVideo, ShortsFactoryView } from '../../shared/hub-types';
import { SF_ACCOUNT_STATES, SF_CROSSPOST_GROUPS, SF_CROSSPOST_OP_OF, SF_LEDGER_STATUSES, SF_PLATFORMS, SF_UPLOAD_STATES, SF_VIEWS_PLAN_STATES } from '../../shared/hub-types';
import { DAY_MS, HOUR_MS, HUB_TIMEOUTS, agoFrom, arr, fmtClock, fmtDate, fmtInt, isObj, kpi, num, objs, scrub, slowCache, sortAlerts, str, toIso, type HubDeps, type SlowResult } from './shared';

export const SF_DIR = 'shorts_status';
export const SF_PLANNED_TOTAL = 20;
/** status.json older than 6 h and channels.json older than 8 h (two missed 4-hourly runs) are 오래됨; a `running` routine older than 6 h is stuck. */
export const SF_STALE_MS = { status: 6 * HOUR_MS, channels: 8 * HOUR_MS, running: 6 * HOUR_MS } as const;
export const SF_LIMITS = { wall: 24, distPlatforms: 12, distShorts: 200, videos: 60, logLines: 40, lineChars: 200, historyBytes: 2 * 1024 * 1024, changelogBytes: 64 * 1024, snapshotBytes: 2 * 1024 * 1024, days: 14, sparkPoints: 40, items: 400, channelAlerts: 20, top: 5, rules: 8 } as const;
/** The 90-day goal the home page measures against (views across every channel's shorts). */
export const SF_GOAL = { target: 10_000_000, windowDays: 90 } as const;
/** YouTube Partner Program thresholds, measured per channel (never summed across channels). */
export const SF_YPP = { subscribers: 1_000, shortsViews: 10_000_000, shortsDays: 90, watchHours: 4_000, longformDays: 365 } as const;
/** The viral loop's own files (golf-shorts-automation): status.json is mirrored into shorts_status/status.json `viral_loop`; the changelog is read for the last run's changes. */
export const SF_LOOP_DIR = 'golf-shorts-automation/data/viral/loop';
/** Host probes once a minute; the first hub answer waits this long for them before saying 확인 중. */
export const SF_PROBE_MS = 60_000;
export const SF_PROBE_WAIT_MS = 2_500;
/** claude-pick writes its verdicts to stderr and exits 3/4 for "no account"; one fixed, literal argv folds both into stdout. */
const CLAUDE_PICK_ARGV = ['-c', 'claude-pick --verbose 2>&1; echo "claude-pick-exit=$?"'] as const;

/* ───────── raw file shapes (after parsing, before the view) ───────── */

interface SchedRow { channelId: string; videoId: string | null; title: string | null; at: string; atMs: number; thumb: string | null }
interface StatusRaw {
  generatedAt: string | null; placeholder: boolean;
  routine: { lastRunAt: string | null; status: SfRoutineStatus; logTail: string[] };
  lastRender: { file: string | null; at: string | null };
  /** null = the file does not carry a gate_failures array (nothing is known, not "none"). */
  gateFailures: string[] | null;
  /** Entries the file still carries but that are older than 24 h or than the last run (its ring buffer never empties). */
  gateCleared: number;
  queueDepth: number | null; scheduled: SchedRow[]; published: SchedRow[]; failed: SchedRow[]; notes: string[];
  uploadFlow: SfUploadFlow | null;
  distribution: SfDistribution | null;
  routines: SfRoutineRow[]; longform: SfLongform | null; blockers: SfBlocker[];
  /** undefined = the file has no crosspost_todo key. */
  crosspostTodo: SfCrosspostTodo | null | undefined;
  /** undefined = no factory_blockers / trend_refs key. */
  factoryBlockers: SfFactoryBlockers | null | undefined;
  trendRefs: SfTrendRefs | null | undefined;
  /** status.json `hits_top` (the collector's top videos) and `viral_loop`; undefined = key absent. */
  hitsTop: SfBreakout[] | undefined;
  viralLoop: SfViralLoop | null | undefined;
}
interface ChannelsRaw { generatedAt: string | null; plannedTotal: number; channels: SfChannel[] }
export interface HistRow { at: string; atMs: number; channelId: string | null; source: 'collector' | 'user_reference'; videos: { id: string; views: number | null }[]; mapping: string | null; /** The channel's public counts at that observation (null = hidden). */ subscribers: number | null; totalViews: number | null }

const ROUTINE_STATUS: readonly SfRoutineStatus[] = ['ok', 'failed', 'running', 'unknown'];
const PLATFORM_STATUS: readonly SfPlatformStatus[] = ['live', 'none', 'unknown'];
const validMs = (iso: string | null): number | null => { const ms = iso ? Date.parse(iso) : NaN; return Number.isFinite(ms) ? ms : null; };
const count = (v: unknown): number | null => { const n = num(v); return n !== null && n >= 0 ? Math.round(n) : null; };
/** Credential-looking values inside free text (log tails, verdict lines) are blanked; the key name stays so the line still reads. */
const SECRET_ASSIGN_RE = /\b((?:api[-_]?)?key|token|secret|password|passwd|cookie|authorization|credential)s?\b(\s*[=:]\s*)(?:(?:bearer|basic)\s+[^\s"']+|"[^"]*"|'[^']*'|[^\s"']+)/gi;
const AUTH_SCHEME_RE = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{4,}/gi;
const KEY_SHAPE_RE = /\b(?:sk|ghp|gho|ghs|ghu|github_pat|xox[abprs])[-_][A-Za-z0-9_.-]{8,}|\bAIza[A-Za-z0-9_-]{20,}|\bAKIA[A-Z0-9]{12,}|\bya29\.[A-Za-z0-9_.-]{10,}/g;
export function redact(s: string): string { return s.replace(SECRET_ASSIGN_RE, '$1$2…').replace(AUTH_SCHEME_RE, '$1 …').replace(KEY_SHAPE_RE, '…'); }
const line = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? scrub(redact(v.trim()), SF_LIMITS.lineChars) : null);
const lines = (v: unknown, max: number): string[] => (typeof v === 'string' ? v.split('\n') : arr(v)).map(line).filter((s): s is string => s !== null).slice(-max);
const baseName = (v: unknown): string | null => { const s = str(v, 200); return s ? (s.split('/').pop() ?? null) : null; };

/** Parses `text` as a JSON object; the file's state and a note when it is not one. */
function parseJsonFile(name: string, text: string | null): { obj: Record<string, unknown> | null; file: SfFile } {
  if (text === null) return { obj: null, file: { name, state: 'missing', at: null, note: '파일 없음' } };
  let v: unknown;
  try { v = JSON.parse(text); } catch (err) { return { obj: null, file: { name, state: 'malformed', at: null, note: 'JSON 해석 실패' } }; } // the parser's message quotes the raw source; a constant label leaks nothing
  if (!isObj(v)) return { obj: null, file: { name, state: 'malformed', at: null, note: '객체가 아님' } };
  return { obj: v, file: { name, state: 'fresh', at: toIso(v.generated_at), note: null } };
}
/** Freshness from generated_at: no usable time is malformed, older than `staleMs` is stale. */
function withAge(file: SfFile, staleMs: number, nowMs: number): SfFile {
  if (file.state !== 'fresh') return file;
  const ms = validMs(file.at);
  if (ms === null) return { ...file, state: 'malformed', note: 'generated_at 없음 또는 형식 오류' };
  if (nowMs - ms > staleMs) return { ...file, state: 'stale', note: `${agoFrom(file.at, nowMs)} 기록` };
  return file;
}

/** A thumbnail the hub can load itself (CSP img-src 'self'): an absolute same-origin path, nothing else. */
export function thumbPath(v: unknown): string | null {
  const s = str(v, 300);
  return s && /^\/(?!\/)[\w\-./%]+$/.test(s) && !s.includes('..') ? s : null;
}

function schedRows(v: unknown): SchedRow[] {
  const out: SchedRow[] = [];
  for (const r of objs(v).slice(0, SF_LIMITS.items)) {
    const channelId = str(r.channel_id, 64); const at = toIso(r.publish_at ?? r.published_at ?? r.at); const atMs = validMs(at);
    if (!channelId || !at || atMs === null) continue;
    out.push({ channelId, videoId: str(r.video_id, 64), title: line(r.title), at, atMs, thumb: thumbPath(r.thumb ?? r.thumbnail) });
  }
  return out;
}

/** gate_failures older than this are not shown (the factory's errors[-20:] ring buffer is never cleared). */
export const SF_GATE_WINDOW_MS = 24 * 3600_000;
/** A failure this close before the last run's stamp belongs to that run. */
const GATE_RUN_SLACK_MS = 10 * 60_000;

/**
 * status.json gate_failures, current only: within 24 h and from the latest run (a later run supersedes an earlier run's
 * rejects — retries get new slugs, so "the same item later passed" is not knowable). Entries without `at` are kept.
 */
export function gateFailuresOf(v: unknown, lastRunAt: string | null, nowMs: number): { gateFailures: string[] | null; gateCleared: number } {
  if (!Array.isArray(v)) return { gateFailures: null, gateCleared: 0 };
  const rows = arr(v).map((g) => ({ text: isObj(g) ? line([str(g.gate, 60), line(g.detail)].filter(Boolean).join(' · ')) : line(g), at: isObj(g) ? validMs(toIso(g.at)) : null })).filter((r) => r.text !== null);
  const stamped = rows.map((r) => r.at).filter((x): x is number => x !== null);
  const runMs = validMs(lastRunAt);
  const latest = Math.max(runMs ?? -Infinity, stamped.length ? Math.max(...stamped) : -Infinity);
  const from = Math.max(nowMs - SF_GATE_WINDOW_MS, Number.isFinite(latest) ? latest - GATE_RUN_SLACK_MS : -Infinity);
  const keep = rows.filter((r) => r.at === null || r.at >= from);
  return { gateFailures: keep.slice(0, 20).map((r) => r.text!), gateCleared: rows.length - keep.length };
}

/** pipeline_summary (dashboard.py) + server_factory.channels[*].token: how far today's videos got toward YouTube. */
export function parseUploadFlow(summary: unknown, factory: unknown): SfUploadFlow | null {
  const chans = isObj(factory) && isObj(factory.channels) ? Object.values(factory.channels).filter(isObj) : [];
  if (!isObj(summary) && !chans.length) return null;
  const sm = isObj(summary) ? summary : {};
  return {
    generatedToday: count(sm.generated_today), uploadWaiting: count(sm.upload_waiting),
    autoReady: chans.length ? chans.filter((c) => c.token === true).length : null, channels: chans.length || null,
    at: toIso(sm.source_status_at),
  };
}

export function parseStatus(text: string | null, nowMs: number): { raw: StatusRaw | null; file: SfFile } {
  const { obj, file } = parseJsonFile('status.json', text);
  if (!obj) return { raw: null, file };
  const routine = isObj(obj.routine) ? obj.routine : {};
  const statusText = str(routine.status, 20);
  const status: SfRoutineStatus = statusText === null ? 'unknown' : (ROUTINE_STATUS as readonly string[]).includes(statusText) ? (statusText as SfRoutineStatus) : 'invalid';
  const render = isObj(obj.last_render) ? obj.last_render : {};
  const raw: StatusRaw = {
    generatedAt: file.at,
    placeholder: obj.placeholder === true || status === 'unknown',
    routine: { lastRunAt: toIso(routine.last_run_at), status, logTail: lines(routine.log_tail, SF_LIMITS.logLines) },
    lastRender: { file: baseName(render.file), at: toIso(render.at) },
    ...gateFailuresOf(obj.gate_failures, toIso(routine.last_run_at), nowMs),
    queueDepth: count(obj.queue_depth),
    scheduled: schedRows(obj.scheduled),
    published: schedRows(obj.published),
    failed: schedRows(obj.failed),
    uploadFlow: parseUploadFlow(obj.pipeline_summary, obj.server_factory),
    notes: lines(obj.notes, 20),
    distribution: parseDistribution(obj.distribution),
    routines: parseRoutines(obj.routines),
    longform: parseLongform(obj.longform),
    blockers: parseBlockers(obj.blockers, nowMs),
    crosspostTodo: 'crosspost_todo' in obj ? parseCrosspostTodo(obj.crosspost_todo) : undefined,
    factoryBlockers: 'factory_blockers' in obj ? parseFactoryBlockers(obj.factory_blockers) : undefined,
    trendRefs: 'trend_refs' in obj ? parseTrendRefs(obj.trend_refs) : undefined,
    hitsTop: 'hits_top' in obj ? parseHitsTop(obj.hits_top) : undefined,
    viralLoop: 'viral_loop' in obj ? parseViralLoop(obj.viral_loop) : undefined,
  };
  let f = withAge(file, SF_STALE_MS.status, nowMs);
  if (raw.placeholder && f.state !== 'malformed') f = { ...f, state: 'placeholder', note: f.state === 'stale' ? `자리표시자 · ${f.note}` : '자리표시자 · 루틴이 아직 쓰지 않음' };
  return { raw, file: f };
}

/* ───────── routines · longform · blockers (golf-shorts scripts/push_dashboard_status.py) ───────── */

export function parseRoutines(v: unknown): SfRoutineRow[] {
  return objs(v).slice(0, 12).flatMap((r) => {
    const id = str(r.id, 40); const name = line(r.name) ?? id; if (!id || !name) return [];
    const s = str(r.status, 20);
    const status: SfRoutineStatus = s === null ? 'unknown' : (ROUTINE_STATUS as readonly string[]).includes(s) ? (s as SfRoutineStatus) : 'invalid';
    return [{ id, name, schedule: line(r.schedule), lastRunAt: toIso(r.last_run_at), status, note: line(r.note) }];
  });
}
function longformItems(v: unknown): SfLongformItem[] {
  return objs(v).slice(0, 60).flatMap((r) => {
    const id = str(r.id, 80); if (!id) return [];
    const d = num(r.duration_s);
    return [{ id, channelName: line(r.channel_name) ?? str(r.channel, 64), title: line(r.title), url: httpOrNull(r.url), state: str(r.state, 20), at: toIso(r.published_at ?? r.ready_at ?? r.at), durationS: d !== null && d >= 0 ? Math.round(d) : null, plan: line(r.plan) }];
  });
}
const DONE_RE = /^(done|완료|게시|posted|uploaded|ok|✅|x)$/i;
export function parseLongform(v: unknown): SfLongform | null {
  if (!isObj(v)) return null;
  const queue = objs(v.queue).slice(0, 60).flatMap((r) => {
    const text = typeof r.text === 'string' ? line(r.text) : line(Object.values(r).filter((x) => typeof x === 'string' && x.trim()).join(' · '));
    if (!text) return [];
    const done = r.done === true || Object.values(r).some((x) => typeof x === 'string' && DONE_RE.test(x.trim()));
    return [{ text, done }];
  });
  const p = isObj(v.progress) ? v.progress : null;
  return {
    targetPerDay: count(v.target_per_day), doneToday: count(v.done_today),
    published: longformItems(v.published), pending: longformItems(v.pending), queue,
    progress: p ? { file: baseName(p.file), updatedAt: toIso(p.updated_at), lines: lines(p.lines, 10) } : null,
  };
}
/** A blocker raised this long ago and never touched again is dropped as stale: the view shows only live, actionable ones. */
export const SF_BLOCKER_STALE_MS = 30 * 86_400_000;

export function parseBlockers(v: unknown, nowMs?: number): SfBlocker[] {
  return objs(v).slice(0, 40).flatMap((b) => {
    const text = line(b.text); if (!text || b.resolved_at) return [];
    const since = str(b.since, 25);
    const sinceMs = since ? Date.parse(since) : NaN;
    if (nowMs !== undefined && Number.isFinite(sinceMs) && nowMs - sinceMs > SF_BLOCKER_STALE_MS) return [];
    return [{ id: str(b.id, 60) ?? text.slice(0, 20), text, scope: line(b.scope), owner: str(b.owner, 12), since }];
  });
}

/* ───────── crosspost_todo (golf-shorts scripts/crosspost_todo.py, docs/CROSSPOST_TODO.md) ───────── */

export const SF_CROSSPOST_SCHEMA = 'crosspost_todo/1';
export const SF_CROSSPOST_LIMITS = { items: 120, options: 8, channels: 24, attempts: 9999 } as const;
/** Item ids as the script makes them: `{pattern}` or `{pattern}:{channel_id}`. Anything else is dropped (and so never reaches the ctl route). */
export const CROSSPOST_ID_RE = /^[a-z0-9][a-z0-9_.-]{0,59}(?::[a-z0-9][a-z0-9_.-]{0,59})?$/i;
const KEY_RE = /^[a-z0-9][a-z0-9_.-]{0,59}$/i;
const HANGUL_RE = /[가-힣]/;

/**
 * The script's last_error is for logs ("locked until 2026-11-08T00:00:00+09:00", tracebacks, HTTP codes). The owner sees
 * one plain Korean line: a known pattern's own words, a short Korean sentence as is, otherwise a safe fallback.
 */
export function crosspostErrorKo(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = v.trim();
  if (/locked until|lock(?:ed)?\b|잠금/i.test(t)) return '아직 잠금 중이에요 · 풀리면 다시 시도해요';
  if (/time(?:d)?\s*out|timeout|ETIMEDOUT/i.test(t)) return '응답이 늦어 중간에 멈췄어요';
  if (/\b429\b|rate.?limit|too many/i.test(t)) return '요청이 많아 잠시 막혔어요';
  if (/\b40[13]\b|login|log in|session|auth|unauthori[sz]ed|forbidden|로그인/i.test(t)) return '다시 로그인해야 해요';
  if (/ECONN|ENOTFOUND|EAI_AGAIN|network|connection|socket/i.test(t)) return '연결이 끊겨 실패했어요';
  if (/captcha|verify|verification|인증/i.test(t)) return '사람 확인(인증)이 필요해요';
  // A short Korean sentence from the script stays (minus anything credential-shaped, paths and stack-ish text refused).
  if (HANGUL_RE.test(t) && t.length <= 60 && !/[/\\{}<>]|Error|Traceback|\.py\b|\bat\s/.test(t)) return scrub(redact(t), 60);
  return '다시 시도가 필요해요';
}

function crosspostItem(x: Record<string, unknown>, group: SfCrosspostGroup): SfCrosspostItem | null {
  const id = str(x.id, 121);
  if (!id || !CROSSPOST_ID_RE.test(id)) return null;
  if (x.group !== undefined && x.group !== group) return null; // filed under the wrong bucket: not trusted
  if (x.done === true) return null;
  const pattern = str(x.pattern, 60) ?? id.split(':')[0]!;
  const mergeKey = str(x.merge_key, 60) ?? pattern;
  if (!KEY_RE.test(pattern) || !KEY_RE.test(mergeKey)) return null;
  const title = line(x.title);
  if (!title) return null;
  const allowed: SfCrosspostOp = SF_CROSSPOST_OP_OF[group];
  const ops = objs(x.actions).some((a) => a.id === allowed) ? [allowed] : [];
  const options = group === 'decision' && Array.isArray(x.options)
    ? [...new Set(arr(x.options).map((o) => (typeof o === 'string' && o.trim() ? scrub(o.trim(), 40) : null)).filter((o): o is string => o !== null))].slice(0, SF_CROSSPOST_LIMITS.options)
    : null;
  const channels = arr(x.channels).map(line).filter((c): c is string => c !== null).slice(0, SF_CROSSPOST_LIMITS.channels);
  const attempts = count(x.attempts);
  return {
    id, group, pattern, mergeKey, title,
    channelId: str(x.channel_id, 60),
    channel: line(x.channel),
    channels,
    platform: str(x.platform, 40),
    how: group === 'owner' ? line(x.how) : null,
    youtubeUrl: httpOrNull(x.youtube_url),
    blockedUntil: toIso(x.blocked_until),
    attempts: attempts === null ? 0 : Math.min(attempts, SF_CROSSPOST_LIMITS.attempts),
    lastError: crosspostErrorKo(x.last_error),
    ops,
    options: options && options.length ? options : group === 'decision' ? [] : null,
    choice: group === 'decision' ? (typeof x.choice === 'string' && x.choice.trim() ? scrub(x.choice.trim(), 40) : null) : null,
    decidedAt: group === 'decision' ? toIso(x.decided_at) : null,
    deferred: group === 'decision' && x.deferred === true,
  };
}

/**
 * status.json `crosspost_todo`. null = not an object. A block with another schema, or one the generator marked with `error`,
 * comes back empty with a plain Korean reason — the generator's own error text is never shown.
 * Counts are recomputed from the kept items (the file's own counts are not trusted); cards keep only known item ids, and an
 * item no card names gets a card of its own so nothing is lost.
 */
export function parseCrosspostTodo(v: unknown): SfCrosspostTodo | null {
  if (!isObj(v)) return null;
  const empty = (error: string): SfCrosspostTodo => ({ updatedAt: toIso(v.updated_at), counts: { bot: 0, owner: 0, decision: 0, total: 0 }, items: [], cards: [], error });
  if (v.schema !== SF_CROSSPOST_SCHEMA) return empty('할 일 목록 형식이 달라 보여 줄 수 없어요');
  if (v.error !== undefined && v.error !== null && v.error !== false) return empty('할 일 목록을 만들지 못했어요 · 다음 갱신 때 다시 시도해요');
  const items: SfCrosspostItem[] = [];
  const seen = new Set<string>();
  for (const g of SF_CROSSPOST_GROUPS) {
    for (const x of objs(v[g]).slice(0, SF_CROSSPOST_LIMITS.items)) {
      const it = crosspostItem(x, g);
      if (!it || seen.has(it.id)) continue;
      seen.add(it.id); items.push(it);
    }
  }
  const byId = new Map(items.map((it) => [it.id, it]));
  const cards: SfCrosspostCard[] = [];
  const carded = new Set<string>();
  for (const c of objs(v.cards).slice(0, SF_CROSSPOST_LIMITS.items)) {
    const mergeKey = str(c.merge_key, 60);
    if (!mergeKey || !KEY_RE.test(mergeKey)) continue;
    const itemIds = arr(c.item_ids).filter((id): id is string => typeof id === 'string' && byId.get(id)?.mergeKey === mergeKey && !carded.has(id));
    if (!itemIds.length) continue;
    const group = byId.get(itemIds[0]!)!.group;
    const ids = itemIds.filter((id) => byId.get(id)!.group === group);
    ids.forEach((id) => carded.add(id));
    cards.push({ mergeKey, group, title: line(c.title) ?? byId.get(ids[0]!)!.title, summary: line(c.summary), itemIds: ids });
  }
  for (const it of items) {
    if (carded.has(it.id)) continue;
    const card = cards.find((c) => c.mergeKey === it.mergeKey && c.group === it.group);
    if (card) card.itemIds.push(it.id);
    else cards.push({ mergeKey: it.mergeKey, group: it.group, title: it.title, summary: null, itemIds: [it.id] });
    carded.add(it.id);
  }
  const counts = { bot: 0, owner: 0, decision: 0, total: items.length };
  for (const it of items) counts[it.group]++;
  return { updatedAt: toIso(v.updated_at), counts, items, cards, error: null };
}

/* ───────── factory_blockers (golf-shorts scripts/factory_blockers.py, docs/FACTORY_BLOCKERS.md) ───────── */

export const SF_FACTORY_SCHEMA = 'factory_blockers/1';
export const SF_FACTORY_LIMITS = { items: 60, options: 8, blockedBy: 8, changes: 5, refs: 6 } as const;
/** Item ids as the script makes them (`mystery-test-package`, `paid-gen`). Anything else is dropped (and so never reaches the ctl route). */
export const FACTORY_ID_RE = /^[a-z0-9][a-z0-9_.-]{0,79}$/i;
export const SF_FACTORY_MSG = {
  unavailable: '막힌 작업을 불러오지 못했어요 · 다음 갱신 때 다시 시도해요',
  schema: '막힌 작업 목록 형식이 달라 보여 줄 수 없어요',
} as const;

const choiceOf = (o: unknown): string | null => (typeof o === 'string' && o.trim() ? scrub(o.trim(), 40) : null);
const uniq = (xs: (string | null)[], max: number): string[] => [...new Set(xs.filter((x): x is string => x !== null))].slice(0, max);

/** Internal names the generator writes into its prose → what the owner calls them; any other snake_case name is dropped. */
const FACTORY_TERMS_KO: Record<string, string> = { trend_refs: '참고 트렌드', factory_blockers: '막힌 작업', views_plan: '조회수 개선 계획', crosspost_todo: '크로스포스팅 할 일', status_json: '상태 기록' };
export function plainKo(s: string): string {
  return s.replace(/status\.json/gi, '상태 기록')
    .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi, (w) => FACTORY_TERMS_KO[w.toLowerCase()] ?? '')
    .replace(/\s*([·,])\s*(?=[·,;]|$)/g, '').replace(/(^|\s)[·,]\s*/g, '$1').replace(/\s{2,}/g, ' ').trim();
}
const plainLine = (v: unknown): string | null => { const l = line(v); const p = l === null ? '' : plainKo(l); return p || null; };

function factoryItem(x: Record<string, unknown>, group: SfCrosspostGroup): SfFactoryItem | null {
  const id = str(x.id, 81);
  if (!id || !FACTORY_ID_RE.test(id)) return null;
  if (x.group !== undefined && x.group !== group) return null; // filed under the wrong bucket: not trusted
  if (x.done === true) return null;
  const mergeKey = str(x.merge_key, 80) ?? id;
  if (!FACTORY_ID_RE.test(mergeKey)) return null;
  const title = plainLine(x.title);
  if (!title) return null;
  const allowed: SfCrosspostOp = SF_CROSSPOST_OP_OF[group];
  const acts = objs(x.actions);
  const ops = acts.some((a) => a.id === allowed) ? [allowed] : [];
  // The script checks `--choice` against `options`; `choices` and the buttons' own choice only stand in when options is absent.
  const options = group !== 'decision' ? null
    : [arr(x.options), arr(x.choices), acts.filter((a) => a.id === 'decide').map((a) => a.choice)].map((l) => uniq(l.map(choiceOf), SF_FACTORY_LIMITS.options)).find((l) => l.length) ?? [];
  const until = typeof x.blocked_until === 'string' ? x.blocked_until.trim() : '';
  const attempts = count(x.attempts);
  const waiting = count(x.waiting_count);
  return {
    id, group, mergeKey, title,
    why: plainLine(x.why),
    nextStep: plainLine(x.next_step),
    since: toIso(x.since),
    scope: plainLine(x.scope),
    blockedBy: uniq(arr(x.blocked_by).map((b) => (typeof b === 'string' && FACTORY_ID_RE.test(b) ? b : null)), SF_FACTORY_LIMITS.blockedBy),
    // A time is a lock the script keeps itself; a Korean condition is shown as what the item waits for.
    waitFor: until && !Number.isFinite(Date.parse(until)) && HANGUL_RE.test(until) ? scrub(redact(until), 60) : null,
    attempts: attempts === null ? 0 : Math.min(attempts, SF_CROSSPOST_LIMITS.attempts),
    lastError: crosspostErrorKo(x.last_error),
    ops,
    options,
    choice: group === 'decision' ? choiceOf(x.choice) : null,
    decidedAt: group === 'decision' ? toIso(x.decided_at) : null,
    deferred: group === 'decision' && x.deferred === true,
    targetKey: x.target_key === 'crosspost_todo' ? 'crosspost_todo' : null,
    reviewReady: typeof x.review_ready === 'boolean' ? x.review_ready : null,
    waitingCount: waiting,
  };
}

const viewsInt = (v: unknown): number | null => { const n = num(v); return n !== null && n >= 0 && Number.isSafeInteger(n) ? n : null; };
/** factory_blockers.views_plan: the headline, the collected numbers (null = 미수집, never 0) and the top five changes. */
export function parseViewsPlan(v: unknown): SfViewsPlan | null {
  if (!isObj(v)) return null;
  const changes: SfViewsPlanChange[] = [];
  for (const c of objs(v.changes)) {
    const id = str(c.id, 80); const title = plainLine(c.title);
    if (!id || !FACTORY_ID_RE.test(id) || !title || !(SF_VIEWS_PLAN_STATES as readonly unknown[]).includes(c.status) || changes.some((x) => x.id === id)) continue;
    changes.push({ id, title, status: c.status as SfViewsPlanState, why: plainLine(c.why) });
    if (changes.length >= SF_FACTORY_LIMITS.changes) break;
  }
  const top = isObj(v.top_video) ? v.top_video : null;
  const topTitle = top ? plainLine(top.title) : null;
  return {
    headline: plainLine(v.headline),
    collectedAt: toIso(v.collected_at),
    videos: viewsInt(v.videos), totalViews: viewsInt(v.total_views), maxViews: viewsInt(v.max_views),
    topVideo: top && topTitle ? { channel: line(top.channel), title: topTitle, views: viewsInt(top.views) } : null,
    changes,
    limitations: plainLine(v.limitations),
  };
}

/**
 * status.json `factory_blockers`. null = not an object. Another schema, an `error` from the generator, or `counts: null` comes back
 * with no items and a plain Korean reason (counts stay null — a failure is never 0건). Counts are recomputed from the kept items;
 * cards keep only known ids and an item no card names gets its own card.
 */
export function parseFactoryBlockers(v: unknown): SfFactoryBlockers | null {
  if (!isObj(v)) return null;
  const updatedAt = toIso(v.updated_at);
  if (v.schema !== SF_FACTORY_SCHEMA) return { updatedAt, counts: null, items: [], cards: [], viewsPlan: null, error: SF_FACTORY_MSG.schema };
  const viewsPlan = parseViewsPlan(v.views_plan);
  if ((v.error !== undefined && v.error !== null && v.error !== false) || !isObj(v.counts)) return { updatedAt, counts: null, items: [], cards: [], viewsPlan, error: SF_FACTORY_MSG.unavailable };
  const items: SfFactoryItem[] = [];
  const seen = new Set<string>();
  for (const g of SF_CROSSPOST_GROUPS) {
    for (const x of objs(v[g]).slice(0, SF_FACTORY_LIMITS.items)) {
      const it = factoryItem(x, g);
      if (!it || seen.has(it.id)) continue;
      seen.add(it.id); items.push(it);
    }
  }
  const byId = new Map(items.map((it) => [it.id, it]));
  const cards: SfFactoryCard[] = [];
  const carded = new Set<string>();
  for (const c of objs(v.cards).slice(0, SF_FACTORY_LIMITS.items)) {
    const mergeKey = str(c.merge_key, 80);
    if (!mergeKey || !FACTORY_ID_RE.test(mergeKey)) continue;
    const itemIds = arr(c.item_ids).filter((id): id is string => typeof id === 'string' && byId.get(id)?.mergeKey === mergeKey && !carded.has(id));
    if (!itemIds.length) continue;
    const group = byId.get(itemIds[0]!)!.group;
    const ids = itemIds.filter((id) => byId.get(id)!.group === group);
    ids.forEach((id) => carded.add(id));
    cards.push({ mergeKey, group, title: line(c.title) ?? byId.get(ids[0]!)!.title, summary: line(c.summary), itemIds: ids });
  }
  for (const it of items) {
    if (carded.has(it.id)) continue;
    const card = cards.find((c) => c.mergeKey === it.mergeKey && c.group === it.group);
    if (card) card.itemIds.push(it.id);
    else cards.push({ mergeKey: it.mergeKey, group: it.group, title: it.title, summary: it.why, itemIds: [it.id] });
    carded.add(it.id);
  }
  const counts = { bot: 0, owner: 0, decision: 0, total: items.length };
  for (const it of items) counts[it.group]++;
  return { updatedAt, counts, items, cards, viewsPlan, error: null };
}

/** trend_refs error codes → plain Korean (the code itself is never shown). */
export function trendErrorKo(code: unknown): string {
  const c = typeof code === 'string' ? code : '';
  if (/ytdlp|yt-dlp|fetch|network|http/i.test(c)) return '공개 영상 정보를 가져오지 못했어요';
  if (/stale|expired|old/i.test(c)) return '자료가 7일을 넘어 쓰지 않아요';
  if (/missing|no_cache|absent|not_found/i.test(c)) return '아직 수집한 자료가 없어요';
  if (/corrupt|invalid|malformed|parse|broken/i.test(c)) return '저장된 자료가 깨져 쓰지 않아요';
  if (/partial|topic/i.test(c)) return '일부 주제 수집이 실패해 이번엔 비워 뒀어요';
  return '다음 수집 때 다시 시도해요';
}

/** status.json `trend_refs`: reference-only public metadata. An error (or a per-topic error) is a failed collection, never "0개". */
export function parseTrendRefs(v: unknown): SfTrendRefs | null {
  if (!isObj(v)) return null;
  const generatedAt = toIso(v.generated_at);
  const errs = objs(v.errors);
  const failed = (v.error !== undefined && v.error !== null && v.error !== false && v.error !== '') || errs.length > 0;
  if (failed) return { generatedAt, error: trendErrorKo(typeof v.error === 'string' ? v.error : errs[0]?.code), refs: [], withheld: 0 };
  const refs: SfTrendRef[] = [];
  let withheld = 0;
  for (const r of objs(v.refs)) {
    if (r.topic_eligible === false) { withheld++; continue; }
    const id = str(r.id, 40); const title = line(r.title);
    if (!id || !/^[A-Za-z0-9_-]{6,40}$/.test(id) || !title || refs.some((x) => x.id === id)) continue;
    if (refs.length < SF_FACTORY_LIMITS.refs) refs.push({ id, title, views: viewsInt(r.views), channel: line(r.channel_title), publishedAt: toIso(r.published_at), topic: line(r.topic) });
  }
  return { generatedAt, error: null, refs, withheld };
}

/* ───────── distribution: status.json `distribution` (golf-shorts scripts/dist.py) ───────── */

const ID_RE = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;
const httpOrNull = (v: unknown): string | null => { const s = str(v, 500); return s && /^https?:\/\/\S+$/i.test(s) ? s : null; };
const pick = <T extends string>(v: unknown, allowed: readonly T[], dflt: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : dflt);
const zeroCounts = (): Record<SfUploadState, number> => ({ queued: 0, scheduled: 0, posted: 0, failed: 0 });
function countsOf(v: unknown): Record<SfUploadState, number> {
  const o = isObj(v) ? v : {}; const c = zeroCounts();
  for (const k of SF_UPLOAD_STATES) c[k] = count(o[k]) ?? 0;
  return c;
}
function setupOf(v: unknown): Record<string, boolean> | null {
  if (!isObj(v)) return null;
  const out: Record<string, boolean> = {};
  for (const [k, x] of Object.entries(v).slice(0, 20)) if (ID_RE.test(k) && typeof x === 'boolean') out[k] = x;
  return Object.keys(out).length ? out : null;
}
/** Tolerant: anything unexpected is dropped, never thrown. Platform ids are short slugs; text is scrubbed like every other line. */
export function parseDistribution(v: unknown): SfDistribution | null {
  if (!isObj(v)) return null;
  const platforms = objs(v.platforms).map((p) => ({ id: str(p.id, 40), name: line(p.label ?? p.name) ?? str(p.id, 40), status: str(p.status, 20), note: line(p.note) }))
    .filter((p): p is SfDistribution['platforms'][number] => p.id !== null && ID_RE.test(p.id)).slice(0, SF_LIMITS.distPlatforms);
  if (!platforms.length) return null;
  const pids = platforms.map((p) => p.id);
  const channels: SfDistChannel[] = objs(v.channels).slice(0, 50).flatMap((c) => {
    const id = str(c.id, 64); const name = line(c.name) ?? id; if (!id || !name) return [];
    const raw = isObj(c.cells) ? c.cells : {};
    const cells: Record<string, SfDistCell> = {};
    for (const pid of pids) {
      const x = isObj(raw[pid]) ? raw[pid] : {};
      cells[pid] = { accountState: pick(x.account_state, SF_ACCOUNT_STATES, 'none'), handle: str(x.handle, 80), url: httpOrNull(x.url), blockers: lines(x.blockers, 6), counts: countsOf(x.counts), views: count(x.views), setup: setupOf(x.setup), setupNote: line(x.setup_note) };
    }
    return [{ id, name, lang: str(c.lang, 8), youtubeChannelId: str(c.youtube_channel_id, 64), publishKst: str(c.publish_kst, 5), cells }];
  });
  const totals: Record<string, Record<SfUploadState, number>> = {};
  const rawTotals = isObj(v.totals) ? v.totals : {};
  for (const pid of pids) totals[pid] = countsOf(rawTotals[pid]);
  const shorts: SfDistShort[] = objs(v.shorts).slice(0, SF_LIMITS.distShorts).flatMap((r) => {
    const id = str(r.id, 80); const channel = str(r.channel, 64); if (!id || !channel) return [];
    const raw = isObj(r.platforms) ? r.platforms : {};
    const platformsOut: Record<string, SfDistUpload> = {};
    for (const pid of pids) {
      const x = raw[pid]; if (!isObj(x)) continue;
      platformsOut[pid] = { state: pick(x.state, SF_UPLOAD_STATES, 'queued'), url: httpOrNull(x.url), at: toIso(x.at), views: count(x.views), videoId: str(x.video_id, 64), error: line(x.error), derived: x.derived === true };
    }
    return [{ id, channel, title: line(r.title), batch: str(r.batch, 40), platforms: platformsOut }];
  });
  const blockers = objs(v.blockers).slice(0, 60).flatMap((b) => { const text = line(b.text); const platform = str(b.platform, 40); return text && platform ? [{ channel: line(b.channel) ?? '—', platform, text }] : []; });
  const setupFields = arr(v.setup_fields).map((k) => str(k, 40)).filter((k): k is string => k !== null && ID_RE.test(k)).slice(0, 20);
  return { platforms, channels, totals, shorts, shortsTotal: count(v.shorts_total) ?? shorts.length, blockers, setupFields, updatedAt: toIso(v.updated_at) };
}

/** YouTube views the collector already has (channels.json videos) fill per-short and per-cell views the ledger left null. */
export function withYoutubeViews(d: SfDistribution | null, channels: SfChannel[]): SfDistribution | null {
  if (!d || !d.platforms.some((p) => p.id === 'youtube')) return d;
  const views = new Map<string, number>();
  for (const c of channels) for (const vid of c.videos) if (vid.views !== null) views.set(vid.id, vid.views);
  if (!views.size) return d;
  const shorts = d.shorts.map((s) => { const y = s.platforms.youtube; if (!y || y.views !== null || !y.videoId || !views.has(y.videoId)) return s; return { ...s, platforms: { ...s.platforms, youtube: { ...y, views: views.get(y.videoId)! } } }; });
  const chans = d.channels.map((c) => {
    const cell = c.cells.youtube; if (!cell || cell.views !== null) return c;
    const known = shorts.filter((s) => s.channel === c.id).map((s) => s.platforms.youtube?.views).filter((n): n is number => typeof n === 'number');
    return known.length ? { ...c, cells: { ...c.cells, youtube: { ...cell, views: known.reduce((a, b) => a + b, 0) } } } : c;
  });
  return { ...d, shorts, channels: chans };
}

function platformsOf(v: unknown): Record<SfPlatformId, SfPlatformStatus> {
  const p = isObj(v) ? v : {};
  const out = {} as Record<SfPlatformId, SfPlatformStatus>;
  for (const id of SF_PLATFORMS) {
    const s = isObj(p[id]) ? str((p[id] as Record<string, unknown>).status, 10) : null;
    out[id] = s !== null && (PLATFORM_STATUS as readonly string[]).includes(s) ? (s as SfPlatformStatus) : 'unknown';
  }
  return out;
}
function videosOf(v: unknown): SfVideo[] {
  const out: SfVideo[] = [];
  for (const r of objs(v).slice(0, SF_LIMITS.videos)) {
    const id = str(r.id, 64);
    if (!id) continue;
    out.push({ id, title: line(r.title), views: count(r.views), uploadedAt: toIso(r.uploaded_at) });
  }
  return out;
}

export function parseChannels(text: string | null, nowMs: number): { raw: ChannelsRaw | null; file: SfFile } {
  const { obj, file } = parseJsonFile('channels.json', text);
  if (!obj) return { raw: null, file };
  const channels: SfChannel[] = [];
  for (const c of objs(obj.channels).slice(0, 100)) {
    const id = str(c.id, 64);
    if (!id) continue;
    const videos = videosOf(c.videos);
    const lastSuccessAt = toIso(c.last_success_at); const okMs = validMs(lastSuccessAt);
    const publish = str(c.publish_kst, 5);
    const name = line(c.name) ?? id;
    channels.push({
      id, name, publishKst: publish && /^\d{2}:\d{2}$/.test(publish) ? publish : null, platforms: platformsOf(c.platforms),
      lang: str(c.lang, 8), accountEmail: accountOf(id, name),
      subscribers: count(c.subscribers), totalViews: count(c.total_views), videoCount: count(c.video_count), videos,
      latestViews: videos[0]?.views ?? null, spark: null,
      collection: { lastAttemptAt: toIso(c.last_attempt_at), lastSuccessAt, error: line(c.error), stale: okMs === null || nowMs - okMs > SF_STALE_MS.channels },
    });
  }
  const raw: ChannelsRaw = { generatedAt: file.at, plannedTotal: count(obj.planned_total) ?? SF_PLANNED_TOTAL, channels };
  return { raw, file: withAge(file, SF_STALE_MS.channels, nowMs) };
}

/** history.jsonl tail: one observation per line; a cut first line or any broken line is counted and skipped. */
export function parseHistory(text: string | null): { rows: HistRow[]; skipped: number } {
  if (text === null) return { rows: [], skipped: 0 };
  const rows: HistRow[] = []; let skipped = 0;
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    let v: unknown;
    try { v = JSON.parse(l); } catch { skipped++; continue; }
    if (!isObj(v)) { skipped++; continue; }
    const at = toIso(v.at); const atMs = validMs(at); const source = str(v.source, 20);
    if (!at || atMs === null || (source !== 'collector' && source !== 'user_reference')) { skipped++; continue; }
    const videos = objs(v.videos).slice(0, SF_LIMITS.videos).map((x) => ({ id: str(x.id, 64) ?? '', views: count(x.views) })).filter((x) => x.id);
    rows.push({ at, atMs, channelId: str(v.channel_id, 64), source, videos, mapping: str(v.mapping, 20), subscribers: count(v.subscribers), totalViews: count(v.total_views) });
  }
  rows.sort((a, b) => a.atMs - b.atMs);
  return { rows, skipped };
}

/** The newest video's views over time when the history has ≥2 points for it, else the per-run sum of the latest videos. */
export function sparkOf(ch: SfChannel, rows: HistRow[]): SfChannel['spark'] {
  const mine = rows.filter((r) => r.channelId === ch.id);
  const newest = ch.videos[0]?.id;
  if (newest) {
    const series = mine.map((r) => r.videos.find((v) => v.id === newest)?.views ?? null).filter((v): v is number => v !== null);
    if (series.length >= 2) return { label: '최신 영상 조회', values: series.slice(-SF_LIMITS.sparkPoints) };
  }
  const sums = mine.filter((r) => r.source === 'collector').map((r) => { const vs = r.videos.map((v) => v.views).filter((v): v is number => v !== null); return vs.length ? vs.reduce((a, b) => a + b, 0) : null; }).filter((v): v is number => v !== null);
  return sums.length >= 2 ? { label: '최신 영상 조회 합', values: sums.slice(-SF_LIMITS.sparkPoints) } : null;
}

/* ───────── 적용 현황: reference_ledger.json (hand-maintained; never stale, only present / missing / malformed) ───────── */

/** The five status labels the ledger may carry. Dashes (en/em dash or hyphen) and spacing around them are normalized before matching. */
const LEDGER_STATUS_BY_LABEL: Record<string, SfLedgerStatus> = { '적용됨-운영 중': 'applied', '구현됨-꺼짐': 'built_off', '문서만': 'docs_only', '검토 후 제외': 'rejected', '미착수': 'todo' };
const LEDGER_TYPES: readonly SfLedgerType[] = ['video', 'tool', 'post', 'tip'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HTTP_RE = /^https?:\/\/\S+$/i;
export const normalizeLedgerStatusLabel = (v: string): string => v.trim().replace(/\s*[-‐‑‒–—―−]\s*/g, '-').replace(/\s+/g, ' ');
export function ledgerStatusOf(v: unknown): SfLedgerStatus {
  const s = str(v, 60);
  return s === null ? 'unknown' : LEDGER_STATUS_BY_LABEL[normalizeLedgerStatusLabel(s)] ?? 'unknown';
}
const ledgerDate = (v: unknown): string | null => { const s = str(v, 10); return s !== null && DATE_RE.test(s) ? s : null; };
const ledgerUrl = (v: unknown): string | null => { const s = str(v, 500); return s !== null && HTTP_RE.test(s) ? s : null; };
const emptyCounts = (): Record<SfLedgerStatus, number> => Object.fromEntries(SF_LEDGER_STATUSES.map((k) => [k, 0])) as Record<SfLedgerStatus, number>;

/** Items newest first (added_at desc, then updated_at desc, dates missing last), capped at SF_LIMITS.items; counts per normalized status cover the whole file. */
export function parseLedger(text: string | null): SfLedger {
  const { obj, file } = parseJsonFile('reference_ledger.json', text);
  const counts = emptyCounts();
  if (!obj) return { file, items: [], counts, total: 0, truncated: 0, skipped: 0 };
  const items: SfLedgerItem[] = []; let skipped = 0;
  const entries = Array.isArray(obj.items) ? obj.items : [];
  for (const r of entries) {
    if (!isObj(r)) { skipped++; continue; }
    const id = str(r.id, 80); const title = line(r.title);
    if (!id || !title) { skipped++; continue; }
    const status = ledgerStatusOf(r.status);
    const type = str(r.type, 10);
    items.push({
      id, title, url: ledgerUrl(r.url), type: type !== null && (LEDGER_TYPES as readonly string[]).includes(type) ? (type as SfLedgerType) : 'other',
      whatWeTook: line(r.what_we_took), status, statusText: status === 'unknown' ? line(r.status) : null, statusReason: line(r.status_reason), evidence: line(r.evidence), nextAction: line(r.next_action),
      addedAt: ledgerDate(r.added_at), updatedAt: ledgerDate(r.updated_at),
    });
    counts[status]++;
  }
  const desc = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : b.localeCompare(a));
  items.sort((a, b) => desc(a.addedAt, b.addedAt) || desc(a.updatedAt, b.updatedAt) || a.title.localeCompare(b.title));
  const total = items.length;
  const f: SfFile = !Array.isArray(obj.items) ? { ...file, state: 'malformed', note: 'items 배열 없음' } : file;
  return { file: f, items: items.slice(0, SF_LIMITS.items), counts, total, truncated: Math.max(0, total - SF_LIMITS.items), skipped };
}

/* ───────── Google accounts (owner's map, 2026-11-10; login emails only — never a password, token or vault) ───────── */

/**
 * Which Google login each live channel is under. Keyed by YouTube channel id, with the channel name as a fallback for files
 * that carry another id. platform_accounts.json's google_account column is not trusted (it files two channels wrong).
 */
export const SF_ACCOUNT_OF: Readonly<Record<string, string>> = {
  UC3rtb2M3lZoKIkIZWR4saYQ: 'max190927@gmail.com', // 궁금한 1분
  UC6OpOfe_e7tS665qqZgmc8g: 'max190927@gmail.com', // Curious Minute
  UCWVedICiqdbRhLVt6avZmQQ: 'hwangmc88@gmail.com', // 썰 한 스푼
  UCpbGhmV6u0bdeyN4ATY6f6A: 'maxstand4444@gmail.com', // 동물 의외사전
  UCn2AmigSiQjID0z89Xe8vZQ: 'maxstand4444@gmail.com', // Animal Oddities
  UClRd6FJNY6CiGdq42Xjapdg: 'maxstandx89@gmail.com', // 역사 반전
  UCnwAUca9CUTxnWapE_R8D0A: 'maxstandx89@gmail.com', // History Flipped
  'UCP-RfVPSpQKIC5goJwKFwkw': 'cbmax1909@gmail.com', // 알바 반전극장
  'UCHyuReVpPt3G3ugDaPe-bHA': 'cbmax1909@gmail.com', // 건축 뜯어보기
  UCrIBdUosKJbsk38Rm0vTedg: 'miixxx467@gmail.com', // 중고거래 썰방
};
const ACCOUNT_BY_NAME: Readonly<Record<string, string>> = {
  '궁금한 1분': 'max190927@gmail.com', 'Curious Minute': 'max190927@gmail.com', '썰 한 스푼': 'hwangmc88@gmail.com',
  '동물 의외사전': 'maxstand4444@gmail.com', 'Animal Oddities': 'maxstand4444@gmail.com', '역사 반전': 'maxstandx89@gmail.com', 'History Flipped': 'maxstandx89@gmail.com',
  '알바 반전극장': 'cbmax1909@gmail.com', '건축 뜯어보기': 'cbmax1909@gmail.com', '중고거래 썰방': 'miixxx467@gmail.com',
};
export const accountOf = (id: string, name: string): string | null => SF_ACCOUNT_OF[id] ?? ACCOUNT_BY_NAME[name.trim()] ?? null;

/* ───────── 목표 진행: latest views per video and growth since a cutoff, from history.jsonl ───────── */

export interface VideoObs { channelId: string; views: number; atMs: number }
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
export const shortsUrl = (id: string): string => `https://www.youtube.com/shorts/${id}`;
export const thumbUrl = (id: string): string => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

/**
 * The newest observed views of every video tied to a channel: history rows (already sorted by time) overwrite in order, and
 * channels.json's own videos fill in what the history never saw. Observations without a channel stay out (참고 관측 미지정).
 */
export function latestViewsByVideo(rows: HistRow[], channels: SfChannel[]): Map<string, VideoObs> {
  const out = new Map<string, VideoObs>();
  for (const r of rows) {
    if (r.channelId === null) continue;
    for (const v of r.videos) if (v.views !== null && VIDEO_ID_RE.test(v.id)) { const cur = out.get(v.id); if (!cur || cur.atMs <= r.atMs) out.set(v.id, { channelId: r.channelId, views: v.views, atMs: r.atMs }); }
  }
  for (const c of channels) {
    const atMs = validMs(c.collection.lastSuccessAt) ?? 0;
    for (const v of c.videos) if (v.views !== null && VIDEO_ID_RE.test(v.id) && !out.has(v.id)) out.set(v.id, { channelId: c.id, views: v.views, atMs });
  }
  return out;
}

/**
 * Views gained since `cutoffMs`: for each video, its latest views minus the last observation at or before the cutoff; a video
 * first seen after the cutoff counts from 0 (it is new). When the whole history starts after the cutoff the delta is from
 * the first observation and flagged partial. null = nothing observed at all (never 0).
 */
export function viewsSince(rows: HistRow[], latest: Map<string, VideoObs>, cutoffMs: number, channelId?: string): { views: number | null; since: string | null; partial: boolean } {
  const first = rows.find((r) => r.channelId !== null);
  // no time series at all: a delta would be a from-zero count dressed as growth
  if (!latest.size || !first) return { views: null, since: null, partial: false };
  const partial = !first || first.atMs > cutoffMs;
  const since = partial && first ? first.at : new Date(cutoffMs).toISOString();
  const base = new Map<string, number>();
  for (const r of rows) {
    if (r.atMs > cutoffMs || r.channelId === null) continue;
    for (const v of r.videos) if (v.views !== null) base.set(v.id, v.views);
  }
  let sum = 0; let n = 0;
  for (const [id, o] of latest) {
    if (channelId !== undefined && o.channelId !== channelId) continue;
    n++; sum += o.views - (base.get(id) ?? 0);
  }
  return { views: n ? Math.max(0, sum) : null, since: first ? since : null, partial: partial && !!first };
}

/** Subscribers gained since `cutoffMs`, summed over channels that have a count both now and at the cutoff; null when none does. */
export function subscribersSince(rows: HistRow[], channels: SfChannel[], cutoffMs: number): number | null {
  let sum = 0; let n = 0;
  for (const c of channels) {
    const mine = rows.filter((r) => r.channelId === c.id && r.subscribers !== null);
    const now = mine.at(-1)?.subscribers ?? c.subscribers;
    const base = mine.filter((r) => r.atMs <= cutoffMs).at(-1)?.subscribers ?? null;
    if (now === null || base === null) continue;
    n++; sum += now - base;
  }
  return n ? sum : null;
}

const median = (xs: number[]): number | null => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
/** Per channel: the collected-views sum, the best video and the median (for breakout ratios). */
export function channelViewStats(ch: SfChannel, latest: Map<string, VideoObs>, titles: Map<string, string | null>): { collectedViews: number | null; collectedVideos: number; bestVideo: SfBestVideo | null; median: number | null } {
  const mine = [...latest].filter(([, o]) => o.channelId === ch.id);
  if (!mine.length) return { collectedViews: null, collectedVideos: 0, bestVideo: null, median: null };
  const views = mine.map(([, o]) => o.views);
  const [bestId, best] = mine.reduce((a, b) => (b[1].views > a[1].views ? b : a));
  return { collectedViews: views.reduce((a, b) => a + b, 0), collectedVideos: mine.length, bestVideo: { id: bestId, title: titles.get(bestId) ?? ch.videos.find((v) => v.id === bestId)?.title ?? null, views: best.views, url: shortsUrl(bestId), thumbnailUrl: thumbUrl(bestId) }, median: median(views) };
}

/** KST midnight of the day `nowMs` falls in. */
export const kstMidnight = (nowMs: number): number => dateMs(kstDate(nowMs)) - 9 * HOUR_MS;

/** The 90-day goal from what was observed: never a hidden channel total, never a made-up 0. */
export function buildGoal(rows: HistRow[], channels: SfChannel[], latest: Map<string, VideoObs>, nowMs: number): SfGoal {
  const all = [...latest.values()];
  const collectedViews = all.length ? all.reduce((a, o) => a + o.views, 0) : null;
  const first = rows.find((r) => r.source === 'collector' && r.channelId !== null) ?? rows.find((r) => r.channelId !== null) ?? null;
  const elapsedMs = first ? Math.max(0, nowMs - first.atMs) : null;
  const daysElapsed = elapsedMs === null ? null : Math.floor(elapsedMs / DAY_MS) + 1;
  const daysLeft = first === null ? null : Math.max(0, Math.ceil((first.atMs + SF_GOAL.windowDays * DAY_MS - nowMs) / DAY_MS));
  const exactDays = elapsedMs === null ? null : elapsedMs / DAY_MS;
  const projected = collectedViews !== null && exactDays !== null && exactDays >= 1 && exactDays < SF_GOAL.windowDays ? Math.round((collectedViews / exactDays) * SF_GOAL.windowDays) : null;
  const delta = (cutoffMs: number): SfGoalDelta => { const v = viewsSince(rows, latest, cutoffMs); return { views: v.views, subscribers: subscribersSince(rows, channels, cutoffMs), since: v.since, partial: v.partial }; };
  const subs = sumOf(channels.map((c) => c.subscribers));
  const totals = sumOf(channels.map((c) => c.totalViews));
  const observed = new Set(all.map((o) => o.channelId));
  const note = !channels.length ? 'channels.json 없음 · 채널 기록이 없어요' : collectedViews === null ? '아직 관측된 조회가 없어요 · 수집기가 돌면 채워져요' : totals.sum === null ? '유튜브가 채널 총조회를 숨겨 수집된 영상의 최신 조회를 더했어요' : null;
  return {
    target: SF_GOAL.target, windowDays: SF_GOAL.windowDays, label: '수집된 쇼츠 조회',
    collectedViews, collectedVideos: all.length, channelsObserved: channels.filter((c) => observed.has(c.id)).length, channelsTotal: channels.length,
    channelTotalViews: totals.sum, subscribers: subs.sum, subscribersPublic: subs.n,
    startAt: first?.at ?? null, daysElapsed, daysLeft,
    pct: collectedViews === null ? null : Math.round((collectedViews / SF_GOAL.target) * 10_000) / 100,
    remaining: collectedViews === null ? null : Math.max(0, SF_GOAL.target - collectedViews),
    projected,
    today: delta(kstMidnight(nowMs)), week: delta(nowMs - 7 * DAY_MS),
    note,
  };
}

/* ───────── per-channel YPP progress ───────── */

const yppPct = (v: number | null, target: number): number | null => (v === null ? null : Math.min(100, Math.round((v / target) * 10_000) / 100));
const yppMetric = (value: number | null, target: number, partial: boolean, note: string | null): SfYppMetric => ({ value, target, pct: yppPct(value, target), partial, note });
/** Channels we do not run for the factory never get a YPP row. */
const NOT_FACTORY_RE = /한강\s*펜트뷰/;

/**
 * Per factory channel: 구독자 / 쇼츠 90일 조회 / 롱폼 365일 시청시간(추정). Unknown stays null (미공개 / 미수집), never 0.
 * Sorted by score = min(subPct, max(shortsPct, hoursPct)) with unknown as 0, then subscribers, then name.
 */
export function buildYpp(channels: SfChannel[], latest: Map<string, VideoObs>, longform: SfLongform | null, nowMs: number): SfChannelYpp[] {
  const longIds = new Set((longform?.published ?? []).map((i) => i.id));
  const out = channels.filter((c) => !NOT_FACTORY_RE.test(c.name)).map((c): SfChannelYpp => {
    const subscribers = yppMetric(c.subscribers, SF_YPP.subscribers, false, c.subscribers === null ? '미공개' : null);
    // 쇼츠: dated videos inside the window; undated ones are kept but make the window partial
    const uploaded = new Map(c.videos.map((v) => [v.id, v.uploadedAt]));
    const mine = [...latest].filter(([id, o]) => o.channelId === c.id && !longIds.has(id));
    let shortsViews: number | null = null; let undated = 0;
    const cutoff = nowMs - SF_YPP.shortsDays * DAY_MS;
    for (const [id, o] of mine) {
      const up = validMs(uploaded.get(id) ?? null);
      if (up === null) undated++;
      else if (up < cutoff) continue;
      shortsViews = (shortsViews ?? 0) + o.views;
    }
    const shorts = yppMetric(shortsViews, SF_YPP.shortsViews, undated > 0, shortsViews === null ? '미수집' : undated > 0 ? '업로드일 없는 영상 포함 · 90일 창 부분적' : '수집된 영상 기준');
    // 롱폼: Σ views × duration ÷ 3600, an estimate (no Analytics API)
    const pubs = (longform?.published ?? []).filter((i) => i.channelName === c.name && (validMs(i.at) === null || validMs(i.at)! >= nowMs - SF_YPP.longformDays * DAY_MS));
    let seconds = 0; let counted = 0;
    for (const i of pubs) { const o = latest.get(i.id); if (o && i.durationS !== null) { seconds += o.views * i.durationS; counted++; } }
    const hours = counted ? Math.round((seconds / 3600) * 10) / 10 : null;
    const longNote = !longform ? '추정치 미수집' : !pubs.length ? '게시한 롱폼 없음 · 추정치(조회×길이, API 없음)' : counted === 0 ? '추정치 미수집 · 롱폼 조회·길이 없음' : counted < pubs.length ? `추정치(조회×길이, API 없음) · ${pubs.length}편 중 ${counted}편만 계산` : '추정치(조회×길이, API 없음)';
    const long = yppMetric(!longform ? null : !pubs.length ? 0 : hours, SF_YPP.watchHours, true, longNote);
    const subPct = subscribers.pct ?? 0;
    const watchPct = Math.max(shorts.pct ?? 0, long.pct ?? 0);
    const score = Math.round(Math.min(subPct, watchPct) * 100) / 100;
    const subOk = subPct >= 100; const watchOk = watchPct >= 100;
    const bottleneck = subOk && watchOk ? 'none' : !subOk && !watchOk ? 'both' : !subOk ? 'sub' : 'watch';
    const bottleneckText = { none: '세 조건을 채웠어요', both: '구독도 시청도 남음', sub: '구독이 남음', watch: '쇼츠·롱폼 시청이 남음' }[bottleneck];
    return { channelId: c.id, name: c.name, accountEmail: c.accountEmail ?? null, subscribers, shorts, longform: long, score, bottleneck, bottleneckText };
  });
  const subsOf = (y: SfChannelYpp) => y.subscribers.value ?? -1;
  return out.sort((a, b) => b.score - a.score || subsOf(b) - subsOf(a) || a.name.localeCompare(b.name, 'ko'));
}

/* ───────── video titles: the loop's daily snapshot (viral/loop/snapshots/YYYYMMDD.json) names every video we ever observed ───────── */
/** `videos[].id → title` from a loop snapshot; empty on anything unparseable. channels.json only keeps the latest five titles. */
export function parseSnapshotTitles(text: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!text) return out;
  let v: unknown; try { v = JSON.parse(text); } catch { return out; }
  if (!isObj(v)) return out;
  for (const x of objs(v.videos).slice(0, 2000)) { const id = str(x.id, 64); const t = line(x.title); if (id && t && VIDEO_ID_RE.test(id)) out.set(id, t); }
  return out;
}
/** The newest `YYYYMMDD.json` among snapshot file names; null when the folder has none. */
export function newestSnapshot(names: string[] | null): string | null {
  return (names ?? []).filter((n) => /^\d{8}\.json$/.test(n)).sort().at(-1) ?? null;
}

/* ───────── 돌파: status.json hits_top (ours) and viral_loop.latest_breakouts (competitors) ───────── */

function breakoutOf(x: Record<string, unknown>, channelId: string | null): SfBreakout | null {
  const videoId = str(x.video_id ?? x.id, 64); const views = viewsInt(x.views);
  if (!videoId || !VIDEO_ID_RE.test(videoId) || views === null) return null;
  const ratio = num(x.ratio_vs_median ?? x.ratio);
  return { videoId, channel: line(x.channel ?? x.channel_title) ?? '—', channelId, title: line(x.title), views, ratio: ratio !== null && ratio > 0 ? Math.round(ratio * 10) / 10 : null, url: httpOrNull(x.url) ?? shortsUrl(videoId), thumbnailUrl: httpOrNull(x.thumbnail_url) ?? thumbUrl(videoId) };
}
/** status.json `hits_top`: the collector's top videos, views descending (ratios are filled from history later). */
export function parseHitsTop(v: unknown): SfBreakout[] {
  const out: SfBreakout[] = [];
  for (const x of objs(v).slice(0, 40)) { const b = breakoutOf(x, str(x.channel_id, 64)); if (b && !out.some((o) => o.videoId === b.videoId)) out.push(b); }
  return out.sort((a, b) => b.views - a.views);
}

/** Our top videos (hits_top, else the history's best) with views ÷ channel median, and the competitors' breakouts. */
export function buildBreakouts(hits: SfBreakout[] | undefined, loop: SfViralLoop | null | undefined, competitors: SfBreakout[], channels: SfChannel[], latest: Map<string, VideoObs>, medians: Map<string, number | null>, known?: Map<string, string | null>): SfBreakouts {
  const names = new Map(channels.map((c) => [c.id, c.name]));
  const titles = known ?? new Map(channels.flatMap((c) => c.videos.map((v) => [v.id, v.title] as const)));
  const fromHistory = [...latest].map(([videoId, o]): SfBreakout => ({ videoId, channel: names.get(o.channelId) ?? o.channelId, channelId: o.channelId, title: titles.get(videoId) ?? null, views: o.views, ratio: null, url: shortsUrl(videoId), thumbnailUrl: thumbUrl(videoId) })).sort((a, b) => b.views - a.views);
  const base = hits?.length ? hits : fromHistory;
  const ours = base.slice(0, SF_LIMITS.top).map((b) => {
    const cid = b.channelId ?? channels.find((c) => c.name === b.channel)?.id ?? latest.get(b.videoId)?.channelId ?? null;
    const m = cid ? medians.get(cid) ?? null : null;
    const views = latest.get(b.videoId)?.views ?? b.views;
    return { ...b, channelId: cid, channel: (cid && names.get(cid)) || b.channel, views, ratio: b.ratio ?? (m ? Math.round((views / m) * 10) / 10 : null) };
  });
  const ourBreakoutCount = loop?.counts.breakouts ?? null;
  const note = !ours.length ? '아직 관측된 우리 영상이 없어요' : ourBreakoutCount === 0 ? `우리 돌파 0 · 성숙 영상 ${loop?.counts.mature ?? '—'}편 중` : ourBreakoutCount === null ? '루프가 돌파를 아직 세지 않았어요' : null;
  return { ours, ourBreakoutCount, competitors: competitors.slice(0, SF_LIMITS.top), note };
}

/* ───────── 영상 벽: our uploads with their thumbnails (status.json published + scheduled, views from history) ───────── */

/**
 * Recent uploads newest first and upcoming ones soonest first. A scheduled row whose time has passed is published (the
 * factory does not move it); the same video id is shown once. Views are the latest observation or null, never 0.
 */
export function buildWall(raw: StatusRaw | null, channels: SfChannel[], latest: Map<string, VideoObs>, titles: Map<string, string | null>, viewsAt: string | null, nowMs: number): SfWall {
  const names = new Map(channels.map((c) => [c.id, c.name]));
  const seen = new Set<string>();
  const card = (r: SchedRow, kind: SfWallVideo['kind']): SfWallVideo => {
    const id = r.videoId && VIDEO_ID_RE.test(r.videoId) ? r.videoId : null;
    return { videoId: id, channelId: r.channelId, channel: names.get(r.channelId) ?? r.channelId, title: r.title ?? (id ? titles.get(id) ?? null : null), kind, at: r.at, views: id ? latest.get(id)?.views ?? null : null, url: id ? shortsUrl(id) : null, thumbnailUrl: id ? thumbUrl(id) : null };
  };
  const rows = [...(raw?.scheduled ?? []).map((r) => ({ r, kind: r.atMs > nowMs ? 'scheduled' as const : 'published' as const })), ...(raw?.published ?? []).map((r) => ({ r, kind: 'published' as const }))]
    .filter(({ r }) => { if (!r.videoId) return true; if (seen.has(r.videoId)) return false; seen.add(r.videoId); return true; });
  const published = rows.filter((x) => x.kind === 'published').sort((a, b) => b.r.atMs - a.r.atMs);
  return {
    recent: published.slice(0, SF_LIMITS.wall).map((x) => card(x.r, 'published')),
    scheduled: rows.filter((x) => x.kind === 'scheduled').sort((a, b) => a.r.atMs - b.r.atMs).slice(0, SF_LIMITS.wall).map((x) => card(x.r, 'scheduled')),
    publishedTotal: published.length,
    viewsAt,
  };
}

/* ───────── 바이럴 루프: viral_loop status (mirrored into status.json) + the loop's changelog ───────── */

const LOOP_COUNT_KEYS = { scored: 'scored', mature: 'mature', breakouts: 'breakouts', flops: 'flops', competitorBreakouts: 'competitor_breakouts', rules: 'rules', hypotheses: 'hypotheses', tagged: 'tagged_videos' } as const;
export const SF_LOOP_WINDOWS = { h72: 72 * HOUR_MS, d7: 7 * DAY_MS } as const;

/** `viral_loop` as the loop writes it; null when not an object. A failed run keeps its errors (plain Korean), never a blank card. */
export function parseViralLoop(v: unknown): SfViralLoop | null {
  if (!isObj(v)) return null;
  const updatedAt = toIso(v.updated_at);
  const c = isObj(v.counts) ? v.counts : {};
  const counts = Object.fromEntries(Object.entries(LOOP_COUNT_KEYS).map(([k, raw]) => [k, viewsInt(c[raw])])) as SfViralLoop['counts'];
  const topRules: SfLoopRule[] = objs(v.top_rules).slice(0, 20).flatMap((r) => {
    const id = str(r.id, 80); if (!id) return [];
    const action: SfLoopRule['action'] = r.action === 'boost' || r.action === 'demote' ? r.action : 'other';
    const d = num(r.weight_delta);
    return [{ id, action, weightDelta: d === null ? null : Math.round(d * 100) / 100, rationale: plainLine(r.rationale) }];
  }).sort((a, b) => Math.abs(b.weightDelta ?? 0) - Math.abs(a.weightDelta ?? 0)).slice(0, SF_LIMITS.rules);
  const names = (x: unknown): string[] => objs(x).map((e) => line(e.hypothesis_id ?? e.id ?? e.name)).filter((s): s is string => s !== null).slice(0, 10);
  const errors = lines(v.errors, 5);
  const status = str(v.status, 20);
  const ms = validMs(updatedAt);
  const testing = viewsInt(v.testing);
  return {
    updatedAt, status, summary: plainLine(v.summary_ko ?? v.summary), counts,
    explorePct: (() => { const p = num(v.next_explore_pct); return p === null ? null : Math.round(p * 100); })(),
    topRules, changes: [],
    experiments: { testing, winning: names(v.winning_experiments), losing: names(v.losing_experiments), nextScore72h: ms === null ? null : new Date(ms + SF_LOOP_WINDOWS.h72).toISOString(), nextScore7d: ms === null ? null : new Date(ms + SF_LOOP_WINDOWS.d7).toISOString() },
    errors,
    error: status !== null && status !== 'ok' && !errors.length ? `루프 상태 ${scrub(status, 20)}` : null,
  };
}
/** The loop's latest_breakouts: competitors' hits (never shown as ours). */
export function parseCompetitorBreakouts(v: unknown): SfBreakout[] {
  if (!isObj(v)) return [];
  const out: SfBreakout[] = [];
  for (const x of objs(v.latest_breakouts).slice(0, 20)) { const b = breakoutOf(x, null); if (b && !out.some((o) => o.videoId === b.videoId)) out.push(b); }
  return out.sort((a, b) => b.views - a.views);
}
const fmtW = (s: string): string => s.replace(/(\d+\.\d{3,})/g, (m) => String(Math.round(Number(m) * 100) / 100));
/** changelog.jsonl tail → the last run's changes in plain Korean (file names and English step words are translated, not shown). */
export function parseLoopChangelog(text: string | null): { at: string | null; changes: string[] } {
  if (text === null) return { at: null, changes: [] };
  const rows: { atMs: number; at: string; what: string; why: string | null; changes: string[] }[] = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    let v: unknown; try { v = JSON.parse(l); } catch { continue; }
    if (!isObj(v) || v.dry_run === true) continue;
    const at = toIso(v.at); const atMs = validMs(at); const what = str(v.what, 200);
    if (!at || atMs === null || !what) continue;
    rows.push({ atMs, at, what, why: line(v.why), changes: arr(v.changes).map((c) => str(c, 80)).filter((c): c is string => c !== null) });
  }
  if (!rows.length) return { at: null, changes: [] };
  const lastMs = Math.max(...rows.map((r) => r.atMs));
  const last = rows.filter((r) => r.atMs === lastMs);
  const changes = last.map((r) => {
    let m: RegExpExecArray | null;
    if ((m = /^hook_weights\.json: (\d+) weight changes?/.exec(r.what))) { const ex = r.changes.slice(0, 3).map((c) => fmtW(c.replace(':', ' ').replace('->', '→'))); return `훅 가중치 ${m[1]}건 변경${ex.length ? ` (${ex.join(', ')}${r.changes.length > 3 ? ' …' : ''})` : ''}`; }
    if ((m = /^topic_backlog\.json: (\d+) rows? moved, (\d+) exploration slots?/.exec(r.what))) return `주제 백로그 ${m[1]}줄 재정렬 · 탐색 슬롯 ${m[2]}`;
    if ((m = /^hypotheses\.json: (\d+) hypotheses/.exec(r.what))) return `가설 ${m[1]}개 갱신`;
    if ((m = /^gate_override\.json: VF_BREAKOUT_MIN=(\d+) apply=(True|False)/i.exec(r.what))) return m[2]!.toLowerCase() === 'true' ? `돌파 게이트 ${m[1]} 적용` : `돌파 게이트 ${m[1]} 보류${r.why ? ` · ${plainKo(r.why)}` : ''}`;
    const p = plainKo(scrub(redact(r.what), 120)); return p || null;
  }).filter((s): s is string => s !== null);
  return { at: last[0]?.at ?? null, changes: [...new Set(changes)].slice(0, 8) };
}

/* ───────── 확인할 일: what only the owner can do ───────── */

/** Factory owner items that are the agents' own chores (pushing, repo wiring, listing setup work): never the owner's count. */
export const SF_OWNER_INTERNAL: ReadonlySet<string> = new Set(['unpushed-commits', 'github-cloud-agents', 'crosspost-setup', 'mystery-test-review']);
/** Crosspost patterns paused with crossposting itself (IG/TikTok profile chores). */
export const SF_OWNER_PAUSED: ReadonlySet<string> = new Set(['ig-youtube-link', 'tiktok-name-save', 'tiktok-name-lock']);

/**
 * Owner-only tasks (keys, deploys, phone verification) are the headline count; unanswered decisions sit second-tier; agent chores,
 * paused crosspost chores and answered decisions are set aside (counted in `excluded`). Blockers only add what no list already carries.
 */
export function ownerQueueOf(factory: SfFactoryBlockers | null | undefined, todo: SfCrosspostTodo | null | undefined, blockers: SfBlocker[]): SfOwnerQueue {
  const items: SfOwnerItem[] = []; const decisions: SfOwnerItem[] = []; let excluded = 0;
  const covered = new Set<string>();
  for (const it of factory?.items ?? []) {
    covered.add(it.id); covered.add(it.mergeKey);
    if (it.group === 'bot') continue;
    if (it.group === 'decision') { if (it.choice !== null || it.deferred) { excluded++; continue; } decisions.push({ id: it.id, title: it.title, detail: it.why, source: 'factory', kind: 'decision', channel: null, url: null, since: it.since }); continue; }
    if (SF_OWNER_INTERNAL.has(it.id) || SF_OWNER_INTERNAL.has(it.mergeKey) || it.targetKey !== null || it.reviewReady === false) { excluded++; continue; }
    items.push({ id: it.id, title: it.title, detail: it.nextStep ?? it.why, source: 'factory', kind: 'task', channel: null, url: null, since: it.since });
  }
  for (const it of todo?.items ?? []) {
    covered.add(it.id); covered.add(it.pattern); covered.add(it.mergeKey);
    if (it.group === 'bot') continue;
    if (it.group === 'decision') { if (it.choice !== null || it.deferred) { excluded++; continue; } decisions.push({ id: it.id, title: it.title, detail: it.channels.length ? it.channels.join(', ') : it.channel, source: 'crosspost', kind: 'decision', channel: it.channel, url: it.youtubeUrl, since: null }); continue; }
    if (SF_OWNER_PAUSED.has(it.pattern) || SF_OWNER_PAUSED.has(it.mergeKey) || (it.platform !== null && it.platform !== 'youtube')) { excluded++; continue; }
    items.push({ id: it.id, title: it.channel ? `${it.channel} · ${it.title}` : it.title, detail: it.how, source: 'crosspost', kind: 'task', channel: it.channel, url: it.youtubeUrl, since: null });
  }
  for (const b of blockers) {
    if (b.owner !== 'user' || covered.has(b.id)) continue;
    if (SF_OWNER_PAUSED.has(b.id)) { excluded++; continue; }
    items.push({ id: b.id, title: b.text, detail: b.scope, source: 'blocker', kind: 'task', channel: null, url: null, since: b.since });
  }
  const broken = [factory?.error ? '막힌 작업' : null, todo?.error ? '크로스포스팅 할 일' : null].filter((s): s is string => s !== null);
  return { items, decisions, excluded, note: broken.length ? `${broken.join(' · ')} 목록을 읽지 못해 빠졌을 수 있어요` : null };
}

/* ───────── KST calendar ───────── */

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const kstDate = (ms: number): string => fmtDate(new Date(ms).toISOString());
const dateMs = (date: string): number => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
const addDays = (date: string, n: number): string => new Date(dateMs(date) + n * DAY_MS).toISOString().slice(0, 10);
const dowOf = (date: string): string => DOW[new Date(dateMs(date)).getUTCDay()] ?? '';
/** `YYYY-MM-DD` of tomorrow in Seoul. */
export const kstTomorrow = (nowMs: number): string => addDays(kstDate(nowMs), 1);

/** Two weeks from the Monday of the current Seoul week; items from status.json's scheduled and published lists. */
export function buildCalendar(status: StatusRaw | null, statusFile: SfFile, channels: SfChannel[], nowMs: number): SfCalendar {
  const today = kstDate(nowMs); const tomorrow = addDays(today, 1);
  const start = addDays(today, -((new Date(dateMs(today)).getUTCDay() + 6) % 7));
  const names = new Map(channels.map((c) => [c.id, c.name]));
  const publicIds = new Set(channels.flatMap((c) => c.videos.map((v) => v.id)));
  const days: SfCalendarDay[] = Array.from({ length: SF_LIMITS.days }, (_, i) => { const date = addDays(start, i); return { date, dow: dowOf(date), today: date === today, tomorrow: date === tomorrow, items: [] }; });
  const byDate = new Map(days.map((d) => [d.date, d]));
  const unavailable = !status ? `status.json ${statusFile.state === 'missing' ? '없음' : '형식 오류'}` : statusFile.state === 'placeholder' ? '자리표시자 · 예약 정보 없음' : null;
  if (status) {
    const put = (kind: SfCalendarItem['kind'], rows: SchedRow[]) => {
      for (const r of rows) {
        const day = byDate.get(kstDate(r.atMs));
        if (!day) continue;
        // status.json is written once a day (end of the produce run); the channel collector runs every 4 h. A booked video
        // the collector already lists on its channel has gone public, whatever the older status.json still says.
        const seen = kind === 'scheduled' && r.videoId !== null && r.atMs <= nowMs && publicIds.has(r.videoId);
        day.items.push({ kind: seen ? 'published' : kind, channelId: r.channelId, channelName: names.get(r.channelId) ?? r.channelId, time: fmtClock(r.at), title: r.title, videoId: r.videoId, ...(seen ? { confirmed: 'channel' as const } : {}), ...(r.thumb ? { thumb: r.thumb } : {}) });
      }
    };
    put('scheduled', status.scheduled); put('published', status.published); put('failed', status.failed ?? []);
    for (const d of days) d.items.sort((a, b) => a.time.localeCompare(b.time) || a.channelName.localeCompare(b.channelName));
  }
  return { days, unavailable };
}

/* ───────── host probes: df, claude-pick, codex ───────── */

export function parseDf(out: string | null): SfPipeline['disk'] {
  if (out === null) return { usedPct: null, note: 'df 실행 실패' };
  const last = out.trim().split('\n').pop() ?? '';
  const pct = last.split(/\s+/).find((t) => /^\d{1,3}%$/.test(t));
  return pct ? { usedPct: Number(pct.slice(0, -1)), note: null } : { usedPct: null, note: 'df 출력 해석 실패' };
}

const URL_RE = /https?:\/\/\S+/g;
const VERDICT_RE = /^claude-pick: (제외|후보) ([^:]+): (.+)$/;
/** Keeps only claude-pick's own verdict/message lines and the picked account; anything else on the stream is dropped. */
export function parseClaudePick(out: string | null): SfPipeline['claude'] {
  if (out === null) return { state: 'unknown', summary: 'claude-pick 실행 불가', picked: null, accounts: [] };
  const accounts: SfClaudeAccount[] = []; const messages: string[] = []; let exit: number | null = null; let picked: string | null = null;
  for (const raw of out.split('\n')) {
    const l = raw.trim();
    const m = VERDICT_RE.exec(l);
    if (m) { accounts.push({ id: scrub(m[2] ?? '', 16), verdict: m[1] === '후보' ? 'candidate' : 'excluded', detail: redact(scrub(m[3] ?? '', 120)).replace(URL_RE, '…') }); continue; }
    const e = /^claude-pick-exit=(\d+)$/.exec(l);
    if (e) { exit = Number(e[1]); continue; }
    if (l.startsWith('claude-pick: ')) { messages.push(redact(scrub(l.slice(13), 120)).replace(URL_RE, '…')); continue; }
    if (/^[a-z0-9_-]{1,16}$/.test(l)) picked = l;
  }
  const cand = accounts.filter((a) => a.verdict === 'candidate').length;
  const tally = accounts.length ? ` · 후보 ${cand}/${accounts.length}` : '';
  if (exit === 0 && picked) return { state: 'ok', summary: `계정 ${picked} 선택${tally}`, picked, accounts };
  if (exit === 3) return { state: 'warn', summary: `자격 있는 계정 없음${picked ? ` · 최소 사용 ${picked}` : ''}${tally}`, picked: null, accounts };
  if (exit === 4) return { state: 'warn', summary: `대시보드 조회 실패${picked ? ` · 대체 ${picked}` : ''}`, picked: null, accounts };
  if (exit === null) return { state: 'unknown', summary: messages[0] ?? '응답 해석 불가', picked: null, accounts };
  return { state: 'warn', summary: messages[0] ?? `종료 코드 ${exit}`, picked: null, accounts };
}

export function parseCodex(out: string | null): SfPipeline['codex'] {
  if (out === null) return { available: false, version: null, note: 'codex --version 실패 · 미설치 또는 시간 초과' };
  const v = scrub(out.trim().split('\n')[0] ?? '', 40);
  return v ? { available: true, version: v, note: null } : { available: true, version: null, note: '버전 출력 없음' };
}

interface Probes { disk: SfPipeline['disk']; claude: SfPipeline['claude']; codex: SfPipeline['codex'] }
async function runProbes(deps: HubDeps): Promise<Probes> {
  if (!deps.exec) return { disk: { usedPct: null, note: '측정 불가 · exec 없음' }, claude: { state: 'unknown', summary: '확인 불가 · exec 없음', picked: null, accounts: [] }, codex: { available: null, version: null, note: '확인 불가 · exec 없음' } };
  const [df, pick, codex] = await Promise.all([
    deps.exec('df', ['-P', '/'], { timeoutMs: HUB_TIMEOUTS.default }),
    deps.exec('bash', [...CLAUDE_PICK_ARGV], { timeoutMs: 10_000 }),
    deps.exec('codex', ['--version'], { timeoutMs: HUB_TIMEOUTS.py }),
  ]);
  return { disk: parseDf(df), claude: parseClaudePick(pick), codex: parseCodex(codex) };
}
const PENDING: Probes = { disk: { usedPct: null, note: '측정 중' }, claude: { state: 'unknown', summary: '확인 중', picked: null, accounts: [] }, codex: { available: null, version: null, note: '확인 중' } };
const probeCaches = new WeakMap<HubDeps, () => Promise<SlowResult<Probes>>>();
function probesCached(deps: HubDeps): Promise<SlowResult<Probes>> {
  let c = probeCaches.get(deps);
  if (!c) { c = slowCache(SF_PROBE_MS, () => runProbes(deps), deps.now, { waitMs: SF_PROBE_WAIT_MS }); probeCaches.set(deps, c); }
  return c();
}

/* ───────── the view ───────── */

const ROUTINE_KO: Record<SfRoutineStatus, string> = { ok: '정상', failed: '실패', running: '실행 중', unknown: '미보고', invalid: '형식 오류' };
const fileAlert = (f: SfFile, what: string): HubAlert | null => {
  if (f.state === 'missing') return { level: 'warn', text: `${f.name} 없음`, hint: what };
  if (f.state === 'malformed') return { level: 'warn', text: `${f.name} 형식 오류`, hint: f.note ?? undefined };
  if (f.state === 'stale') return { level: 'warn', text: `${f.name} 오래됨`, at: f.at ?? undefined, hint: f.note ?? undefined };
  return null;
};
const sumOf = (vs: (number | null)[]): { sum: number | null; n: number } => { const k = vs.filter((v): v is number => v !== null); return { sum: k.length ? k.reduce((a, b) => a + b, 0) : null, n: k.length }; };

/** Builds the view from already-read inputs (pure; the tests drive this directly). */
export function buildShortsView(input: { status: string | null; channels: string | null; history: string | null; /** reference_ledger.json; undefined (older callers) reads as missing. */ ledger?: string | null; /** The viral loop's own status.json (fallback when status.json has no viral_loop) and changelog tail. */ loopStatus?: string | null; loopChangelog?: string | null; /** The loop's newest daily snapshot (titles for videos older than channels.json's latest five). */ loopSnapshot?: string | null; probes: Probes; probeNote: string | null }, nowMs: number): ShortsFactoryView {
  const st = parseStatus(input.status, nowMs);
  const ledger = parseLedger(input.ledger ?? null);
  const ch = parseChannels(input.channels, nowMs);
  const hist = parseHistory(input.history);
  const calendarBase = buildCalendar(st.raw, st.file, ch.raw?.channels ?? [], nowMs);
  const tomorrow = kstTomorrow(nowMs); const tmLabel = tomorrow.slice(5);
  const bookedBy = new Map<string, number>();
  if (!calendarBase.unavailable) for (const r of st.raw?.scheduled ?? []) if (kstDate(r.atMs) === tomorrow) bookedBy.set(r.channelId, (bookedBy.get(r.channelId) ?? 0) + 1);
  const obs = latestViewsByVideo(hist.rows, ch.raw?.channels ?? []);
  // titles: the loop snapshot knows every video; channels.json (latest five) and hits_top are fresher where they overlap
  const titles: Map<string, string | null> = parseSnapshotTitles(input.loopSnapshot ?? null);
  for (const c of ch.raw?.channels ?? []) for (const v of c.videos) if (v.title) titles.set(v.id, v.title);
  for (const h of st.raw?.hitsTop ?? []) if (h.title) titles.set(h.videoId, h.title);
  const ownerQueue = ownerQueueOf(st.raw?.factoryBlockers, st.raw?.crosspostTodo, st.raw?.blockers ?? []);
  const medians = new Map<string, number | null>();
  const channels = (ch.raw?.channels ?? []).map((c): SfChannel => {
    const stats = channelViewStats(c, obs, titles);
    medians.set(c.id, stats.median);
    const tomorrowScheduled = calendarBase.unavailable ? null : bookedBy.get(c.id) ?? 0;
    const auth = ownerQueue.items.find((it) => it.channel === c.name && /인증|로그인|비밀번호/.test(it.title));
    const reason = c.collection.error ? '수집 실패 · 이전 값 유지' : auth ? auth.title.replace(`${c.name} · `, '') : tomorrowScheduled === 0 ? `내일(${tmLabel}) 예약 없음` : c.collection.stale ? '수집 오래됨' : null;
    return { ...c, spark: sparkOf(c, hist.rows), collectedViews: stats.collectedViews, collectedVideos: stats.collectedVideos, views7d: viewsSince(hist.rows, obs, nowMs - 7 * DAY_MS, c.id).views, bestVideo: stats.bestVideo, tomorrowScheduled, status: { level: reason ? 'warn' : 'ok', reason } };
  });
  const plannedTotal = ch.raw?.plannedTotal ?? SF_PLANNED_TOTAL;
  const liveCount = channels.filter((c) => c.platforms.youtube === 'live').length;
  const calendar = calendarBase;
  const goal = buildGoal(hist.rows, channels, obs, nowMs);
  const ypp = buildYpp(channels, obs, st.raw?.longform ?? null, nowMs);
  const loopFile = st.raw?.viralLoop === undefined && input.loopStatus ? (() => { try { return parseViralLoop(JSON.parse(input.loopStatus)); } catch { return null; } })() : undefined;
  const loopBase = st.raw?.viralLoop !== undefined ? st.raw.viralLoop : loopFile;
  const changelog = parseLoopChangelog(input.loopChangelog ?? null);
  const viralLoop: SfViralLoop | null | undefined = loopBase ? { ...loopBase, changes: changelog.at && loopBase.updatedAt && Math.abs((validMs(changelog.at) ?? 0) - (validMs(loopBase.updatedAt) ?? 0)) <= HOUR_MS ? changelog.changes : loopBase.changes } : loopBase;
  const competitors = (() => { try { return parseCompetitorBreakouts(st.raw?.viralLoop !== undefined ? JSON.parse(input.status ?? 'null')?.viral_loop : input.loopStatus ? JSON.parse(input.loopStatus) : null); } catch { return []; } })();
  const breakouts = buildBreakouts(st.raw?.hitsTop, viralLoop, competitors, channels, obs, medians, titles);
  const wall = buildWall(st.raw, channels, obs, titles, ch.file.at, nowMs);
  const { disk, claude, codex } = input.probes;
  const routine = st.raw?.routine ?? { lastRunAt: null, status: 'unknown' as const, logTail: [] };
  const pipeline: SfPipeline = { routine, lastRender: st.raw?.lastRender ?? { file: null, at: null }, gateFailures: st.raw && st.file.state !== 'placeholder' ? st.raw.gateFailures : null, queueDepth: st.raw?.queueDepth ?? null, disk, claude, codex };
  const unmappedReference = hist.rows.filter((r) => r.source === 'user_reference' && r.channelId === null).flatMap((r) => r.videos.map((v) => ({ at: r.at, videoId: v.id, views: v.views }))).slice(0, 20);

  const alerts: HubAlert[] = [];
  const sa = fileAlert(st.file, '루틴이 아직 status.json 을 쓰지 않았다'); if (sa) alerts.push(sa);
  if (st.file.state === 'placeholder') alerts.push({ level: 'warn', text: '루틴 상태 미보고 · status.json 자리표시자', hint: 'SCHEMA.md 의 routine 블록부터 채운다' });
  const ca = fileAlert(ch.file, 'collect_youtube.py 를 한 번 실행하면 채워진다'); if (ca) alerts.push(ca);
  const mainNote = st.raw?.routines?.[0]?.note ?? null;
  if (routine.status === 'failed') alerts.push({ level: 'bad', text: '루틴 실패', at: routine.lastRunAt ?? undefined, hint: routine.logTail.at(-1) ?? mainNote ?? '로그 꼬리 없음' });
  else if (routine.status === 'invalid') alerts.push({ level: 'warn', text: 'routine.status 형식 오류', hint: 'ok · failed · running 중 하나여야 한다' });
  else if (routine.status === 'running') { const ms = validMs(routine.lastRunAt); if (ms === null || nowMs - ms > SF_STALE_MS.running) alerts.push({ level: 'warn', text: '루틴 실행 중 표시가 6시간 넘게 그대로', at: routine.lastRunAt ?? undefined }); }
  const routines = st.raw?.routines ?? [];
  for (const r of routines.slice(1)) {
    if (r.status === 'failed') alerts.push({ level: 'bad', text: `${r.name} 루틴 실패`, at: r.lastRunAt ?? undefined, hint: r.note ?? undefined });
    else if (r.status === 'running') { const ms = validMs(r.lastRunAt); if (ms !== null && nowMs - ms > SF_STALE_MS.running) alerts.push({ level: 'warn', text: `${r.name} 실행 중 표시가 6시간 넘게 그대로`, at: r.lastRunAt ?? undefined }); }
  }
  const blockers = st.raw?.blockers ?? [];
  const todo = st.raw?.crosspostTodo;
  const mine = blockers.filter((b) => b.owner === 'user');
  if (todo && !todo.error) { if (todo.counts.owner + todo.counts.decision) alerts.push({ level: 'info', text: `오너가 할 일 ${todo.counts.owner}건 · 결정 대기 ${todo.counts.decision}건`, hint: todo.cards.find((c) => c.group === 'owner')?.title }); }
  else if (mine.length) alerts.push({ level: 'info', text: `사람 손이 필요한 막힘 ${mine.length}건`, hint: mine[0]?.text });
  if (pipeline.gateFailures === null) { if (st.raw && st.file.state !== 'placeholder') alerts.push({ level: 'warn', text: '게이트 실패 미보고', hint: 'status.json 에 gate_failures 배열이 없다' }); }
  // the last run's rejects in a run that still made videos are the normal reject rate, not a fault
  else if (pipeline.gateFailures.length) alerts.push({ level: routine.status === 'ok' ? 'info' : 'warn', text: `게이트 실패 ${pipeline.gateFailures.length}건 · 마지막 실행`, hint: pipeline.gateFailures[0] });
  for (const c of channels.filter((c) => c.collection.error).slice(0, SF_LIMITS.channelAlerts)) alerts.push({ level: 'warn', text: `${c.name} 수집 실패 · 이전 값 유지`, at: c.collection.lastAttemptAt ?? undefined, hint: c.collection.error ?? undefined });
  let tomorrowOk = 0;
  if (channels.length) {
    if (calendar.unavailable) alerts.push({ level: 'warn', text: `내일(${tmLabel}) 예약 확인 불가 · ${calendar.unavailable}` });
    else {
      for (const c of channels) {
        if (bookedBy.has(c.id)) { tomorrowOk++; continue; }
        if (alerts.length < 60) alerts.push({ level: 'warn', text: `${c.name} 내일(${tmLabel}) 예약 없음`, hint: c.publishKst ? `계획 ${c.publishKst} KST` : undefined });
      }
    }
  }
  if (disk.usedPct === null) alerts.push({ level: 'warn', text: `디스크 사용률 ${disk.note ?? '측정 불가'}` });
  else if (disk.usedPct > 95) alerts.push({ level: 'bad', text: `디스크 ${disk.usedPct}% · 95% 초과`, hint: '렌더/업로드 전에 공간 확보' });
  if (claude.state === 'warn') alerts.push({ level: 'warn', text: `Claude · ${claude.summary}` });
  else if (claude.state === 'unknown') alerts.push({ level: 'warn', text: `Claude ${claude.summary}` });
  if (codex.available === false) alerts.push({ level: 'warn', text: 'Codex 실행 불가', hint: codex.note ?? undefined });
  else if (codex.available === null) alerts.push({ level: 'warn', text: `Codex ${codex.note ?? '확인 불가'}` });
  if (hist.skipped) alerts.push({ level: 'info', text: `history.jsonl 깨진 줄 ${hist.skipped}개 건너뜀` });
  if (ledger.file.state === 'malformed') alerts.push({ level: 'warn', text: 'reference_ledger.json 형식 오류', hint: ledger.file.note ?? undefined });
  if (ledger.skipped) alerts.push({ level: 'info', text: `reference_ledger.json 항목 ${ledger.skipped}개 건너뜀`, hint: 'id 또는 title 없음' });
  if (ledger.counts.unknown) alerts.push({ level: 'info', text: `적용 현황 미분류 ${ledger.counts.unknown}건`, hint: 'status 가 다섯 가지 중 하나가 아님' });
  if (unmappedReference.length) alerts.push({ level: 'info', text: `참고 관측 ${unmappedReference.length}건 채널 미지정`, hint: '수집기가 공개 조회로 채널을 찾으면 자동으로 매핑된다' });
  if (input.probeNote) alerts.push({ level: 'info', text: input.probeNote });
  const sorted = sortAlerts(alerts);

  const subs = sumOf(channels.map((c) => c.subscribers)); const views = sumOf(channels.map((c) => c.totalViews)); const latest = sumOf(channels.map((c) => c.latestViews));
  const n = channels.length;
  const pub = (s: { sum: number | null; n: number }, none: string): HubKpi['hint'] => (n === 0 ? 'channels.json 없음' : s.sum === null ? none : `${s.n}/${n} 채널 공개`);
  const kpis: HubKpi[] = [
    kpi('개설 채널', n === 0 ? '—' : String(liveCount), { unit: `/${plannedTotal}`, status: n === 0 ? 'warn' : liveCount === 0 ? 'warn' : ch.file.state === 'fresh' ? 'ok' : 'warn', hint: ch.file.state === 'fresh' ? `${n}개 기록 · ${agoFrom(ch.file.at, nowMs)} 수집` : `channels.json ${ch.file.state === 'missing' ? '없음' : ch.file.state === 'stale' ? '오래됨' : '형식 오류'}` }),
    kpi('구독자 합', subs.sum === null ? '미공개' : fmtInt(subs.sum), { status: subs.sum === null ? 'info' : undefined, hint: pub(subs, '공개 수집 응답에 없음') }),
    // Not a combined 10M race: YPP is per channel, so show the channel closest to monetization.
    kpi('가장 가까운 채널', ypp.length ? ypp[0]!.name : '—', { status: 'info', hint: !ypp.length ? 'channels.json 없음' : `수익화 조건 ${ypp[0]!.score}% · ${ypp[0]!.bottleneckText}` }),
    kpi('최신 영상 조회 합', latest.sum === null ? '미수집' : fmtInt(latest.sum), { status: latest.sum === null ? 'info' : undefined, hint: n === 0 ? 'channels.json 없음' : `${latest.n}/${n} 채널 · 채널당 최신 1편` }),
    kpi('루틴', ROUTINE_KO[routine.status], { status: routine.status === 'ok' ? 'ok' : routine.status === 'failed' ? 'bad' : 'warn', hint: routine.lastRunAt ? `${agoFrom(routine.lastRunAt, nowMs)} 실행` : '실행 기록 없음' }),
    ...(st.raw?.longform ? [kpi('롱폼 오늘', st.raw.longform.doneToday === null ? '미보고' : String(st.raw.longform.doneToday), { unit: st.raw.longform.targetPerDay ? `/${st.raw.longform.targetPerDay}` : undefined, status: st.raw.longform.doneToday !== null && st.raw.longform.targetPerDay !== null && st.raw.longform.doneToday >= st.raw.longform.targetPerDay ? 'ok' : 'info', hint: `게시 ${st.raw.longform.published.length} · 대기 ${st.raw.longform.pending.length}` })] : []),
    kpi('대기열', pipeline.queueDepth === null ? '미보고' : String(pipeline.queueDepth), { status: pipeline.queueDepth === null ? 'warn' : undefined, hint: pipeline.lastRender.file ? `마지막 렌더 ${agoFrom(pipeline.lastRender.at, nowMs)}` : '렌더 기록 없음' }),
    kpi('디스크 /', disk.usedPct === null ? '측정 불가' : String(disk.usedPct), { unit: disk.usedPct === null ? undefined : '%', status: disk.usedPct === null ? 'warn' : disk.usedPct > 95 ? 'bad' : disk.usedPct > 90 ? 'warn' : 'ok', hint: disk.note ?? (disk.usedPct !== null && disk.usedPct > 90 ? '95% 넘으면 주의' : undefined) }),
    kpi('Claude', claude.picked ? `계정 ${claude.picked}` : claude.state === 'ok' ? '선택됨' : claude.state === 'warn' ? '후보 없음' : '확인 불가', { status: claude.state === 'ok' ? 'ok' : 'warn', hint: claude.summary }),
    kpi('Codex', codex.available ? (codex.version ?? '있음') : codex.available === false ? '실행 불가' : '확인 불가', { status: codex.available ? 'ok' : 'warn', hint: codex.note ?? undefined }),
  ];

  const worst = sorted[0];
  const state: HubState = worst?.level === 'bad' ? 'down' : n === 0 && !st.raw ? 'unknown' : worst?.level === 'warn' ? 'warn' : 'ok';
  const headline = worst && worst.level !== 'info' ? worst.text : `채널 ${liveCount}/${plannedTotal} 개설 · 내일 예약 ${tomorrowOk}/${n}`;
  const decision = !st.raw || st.file.state === 'placeholder' ? '루틴이 status.json 을 쓰게 한다' : n === 0 ? '수집기를 한 번 실행한다' : worst && worst.level !== 'info' ? (worst.hint ?? '주의 항목 확인') : '조치 없음';
  return {
    state, headline, decision, kpis, alerts: sorted,
    files: { status: st.file, channels: ch.file, history: { name: 'history.jsonl', state: input.history === null ? 'missing' : 'fresh', at: hist.rows.at(-1)?.at ?? null, note: input.history === null ? '파일 없음' : null, rows: hist.rows.length, skipped: hist.skipped } },
    plannedTotal, liveCount, channels, calendar, uploadFlow: st.raw && st.file.state !== 'placeholder' ? st.raw.uploadFlow : null, pipeline, notes: st.raw?.notes ?? [], unmappedReference, ledger, distribution: withYoutubeViews(st.raw?.distribution ?? null, channels), routines, longform: st.raw?.longform ?? null, blockers, ...(todo !== undefined ? { crosspostTodo: todo } : {}), ...(st.raw?.factoryBlockers !== undefined ? { factoryBlockers: st.raw.factoryBlockers } : {}), ...(st.raw?.trendRefs !== undefined ? { trendRefs: st.raw.trendRefs } : {}),
    goal, ypp, breakouts, wall, ...(viralLoop !== undefined ? { viralLoop } : {}), ownerQueue, generatedAt: new Date(nowMs).toISOString(),
  };
}

export async function collectShorts(deps: HubDeps): Promise<ShortsFactoryView> {
  const dir = `${deps.home}/${SF_DIR}`;
  const loop = `${deps.home}/${SF_LOOP_DIR}`;
  const snapDir = `${loop}/snapshots`;
  // the newest daily snapshot, skipped when oversized; any failure here only costs titles
  const snapshot = deps.listDir(snapDir).then(async (names) => {
    const n = newestSnapshot(names); if (!n) return null;
    const size = deps.fileSize ? await deps.fileSize(`${snapDir}/${n}`) : null;
    return size !== null && size > SF_LIMITS.snapshotBytes ? null : deps.readText(`${snapDir}/${n}`);
  }).catch(() => null);
  const [status, channels, history, ledger, loopStatus, loopChangelog, loopSnapshot, probes] = await Promise.all([
    deps.readText(`${dir}/status.json`), deps.readText(`${dir}/channels.json`), deps.readTail(`${dir}/history.jsonl`, SF_LIMITS.historyBytes), deps.readText(`${dir}/reference_ledger.json`),
    deps.readText(`${loop}/status.json`), deps.readTail(`${loop}/changelog.jsonl`, SF_LIMITS.changelogBytes), snapshot, probesCached(deps),
  ]);
  const probeNote = probes.pending ? '호스트 점검(df · claude-pick · codex) 진행 중' : probes.error ? `호스트 점검 오류 · ${scrub(probes.error, 80)}` : probes.stale ? '호스트 점검 값은 이전 측정' : null;
  return buildShortsView({ status, channels, history, ledger, loopStatus, loopChangelog, loopSnapshot, probes: probes.value ?? PENDING, probeNote }, deps.now());
}
