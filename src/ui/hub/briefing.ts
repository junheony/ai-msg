import { alertKey, LIMIT_TICK } from '../../shared/hub-game';
import type { HubGame, HubMode } from '../../shared/hub-types';
import { HUB_MODES } from './modes';
import { isTechnical, plain, slugName } from './plain';
import { say, sayOrNull } from '../../shared/human-text';
import { type ApprovalItem, type ControlsState, type RunItem } from './controls/types';

/**
 * BRIEF21: the 개요 as three answers, derived from feeds the hub already reads — nothing estimated, nothing invented.
 *
 *  1. 한 일: what the agents finished since the owner last looked (worker runs from `~/jobs`, their STATUS line and the
 *     brief's title), tagged 배움 (looked into something) · 보완 (changed something) · 검증 (checked something), plus the
 *     problems that cleared in that window (health history). The tag is read off the run's own title/STATUS words.
 *  2. 새는 곳: where time is being lost now, worst and longest-standing first — open 주의 with how long each has stood
 *     (health history's first sighting), runs that stopped blocked (quota-blocked excluded),
 *     cap, and an alert that keeps flapping.
 *  3. 정할 일: the approvals only the owner can give, at most three, oldest first.
 *
 * An empty answer says so ("아직 없음"); a feed the server does not send (older server, no controls) is `null`, not zero.
 */

export const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** A run that stopped blocked longer ago than this is history, not a leak. */
export const BLOCKED_FRESH_MS = 3 * DAY_MS;
/** How many flaps in the kept week make the repeat itself a leak. */
export const FLAP_LEAK = 3;
export const DECIDE_MAX = 3;
export const LEAK_SHOWN = 4;

/** A mode's name; '' when the record names no mode (the row then shows no badge — never a stand-in like 기타). */
export const modeLabel = (m: string | null | undefined): string => HUB_MODES.find((d) => d.id === m)?.label ?? '';

/** The mode a run belongs to: its own record, else a mode id its job name or title says as a word (updown-analysis → UPDOWN). */
export function runMode(r: Pick<RunItem, 'mode' | 'name' | 'title'>): string | null {
  if (r.mode) return r.mode;
  const words = new Set(`${r.name} ${r.title}`.toLowerCase().split(/[^a-z0-9]+/));
  return HUB_MODES.find((d) => d.id !== 'home' && words.has(d.id))?.id ?? null;
}

/* ───────── 지난번: when the owner last looked ───────── */

export const SEEN_KEY = 'deck.hub.seen';
/** Two opens closer than this are one visit (a refresh is not "last time"). */
export const VISIT_GAP_MS = 30 * 60_000;

interface Seen { prev: number | null; last: number }

/**
 * The start of "지난번 이후": the visit before this one, at most a week back; a first visit reads the last 24 hours.
 * `mark` records this visit (once per 30-minute visit), so a refresh keeps the same window.
 */
export function sinceOf(seen: Seen | null, now: number): { since: number; first: boolean } {
  const prev = seen ? (now - seen.last > VISIT_GAP_MS ? seen.last : seen.prev) : null;
  if (prev === null || !Number.isFinite(prev) || prev > now) return { since: now - DAY_MS, first: true };
  return { since: Math.max(prev, now - 7 * DAY_MS), first: false };
}
export function markSeen(seen: Seen | null, now: number): Seen {
  if (!seen) return { prev: null, last: now };
  return now - seen.last > VISIT_GAP_MS ? { prev: seen.last, last: now } : seen;
}
export function readSeen(): Seen | null {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null') as Seen | null;
    return v && typeof v.last === 'number' && (v.prev === null || typeof v.prev === 'number') ? v : null;
  } catch { return null; }
}
export function writeSeen(s: Seen): void { try { localStorage.setItem(SEEN_KEY, JSON.stringify(s)); } catch { /* private mode: every open is a first */ } }

/* ───────── plain words for a collector's line ───────── */

const SLUG = /\b(?=[\w-]*[a-z])[a-z0-9]+(?:[-_][a-z0-9]+)+\b/g;
const PROPER = /^(?:Gemini|Grok|Claude|Codex|Hermes|NEXUS|QUANT|UPDOWN|OPS|MSG|X|API|PR|Primus|Vercel|YouTube|TikTok)$/;
const WORDS: [RegExp, string][] = [
  [/유닛 실패 (\d+) \(전체 (\d+)\)/g, '자동 작업 $2개 중 $1개 실패'],
  [/유닛/g, '자동 작업'],
  [/하트비트/g, '마지막 신호'],
  [/\(\s*(\d+)\s*h\s*\)/g, '($1시간)'],
  [/>\s*(\d+)\s*h\b/g, '($1시간 넘음)'],
  [/\b(\d+)\s*h\b/g, '$1시간'],
  [/\bDOWN\b/g, '멈춤'],
  [/\bstale\b|오래됨/g, '오래됨'],
];
/** A date or clock the duration column already says: "10-15 00:43", "11-06", "08:22". */
const STAMP = /\b(?:\d{4}-)?\d{1,2}-\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?(?:\s*KST)?\b|\b\d{1,2}:\d{2}(?:\s*KST)?\b/g;

/**
 * One alert line in the owner's words, or null when nothing readable is left. The mode name is dropped (the row shows
 * it), anything after a "label:" tail (an error dump) goes, internal ids and lowercase English go, and segments left as
 * a lone word are dropped.
 */
export function humanize(text: string, modeName?: string): string | null {
  // a job brief's own label goes, and a "label:" cut inside a bracket leaves no open aside behind
  let t = text.replace(/^\s*BRIEF\s*[—:-]\s*/i, '').split(/:\s/)[0]!.replace(/\s*\([^)]*$/, '');
  t = plain(t);
  // the names plain() put in 「」 are kept whole through the word filter below
  const names: string[] = [];
  t = t.replace(/「[^」]*」/g, (n) => `〔${names.push(n) - 1}〕`);
  for (const [re, to] of WORDS) t = t.replace(re, to);
  if (modeName) for (const n of [modeName, modeName.split(/\s*·\s*/)[0]!]) if (n && t.startsWith(`${n} `)) t = t.slice(n.length + 1);
  const segs = t.split(/\s+[·—]\s+|\s+-\s+/).map((s) => s
    .replace(/\([^)]*[a-z]{3,}[^)]*\)/g, '')
    // an id in front of a bare outcome ("v9pp-ex 실패") is the name of what failed: kept, in 「」
    .replace(new RegExp(`^(${SLUG.source})\\s+(?=(?:실패|정지|멈춤|중단|차단))`), (_, id: string) => `〔${names.push(`「${id}」`) - 1}〕 `)
    .replace(SLUG, '')
    .replace(STAMP, '')
    .split(/\s+/).filter((w) => PROPER.test(w) || !(/^(?=[\w.]*[a-z])[a-z][\w.]*$/i.test(w) || /[\\/]|\.[a-z0-9]{2,4}$/i.test(w))).join(' ')
    .replace(/^[\s,·:]+|[\s,·:]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\(\s*(?:[,·]\s*)?/g, '(')
    .replace(/\(\s*\)/g, '')
    .trim()
    .replace(/〔(\d+)〕/g, (_, i: string) => names[Number(i)] ?? ''));
  const kept = segs.filter((s) => s.replace(/[^가-힯A-Za-z0-9]/g, '').length > 2 && !isTechnical(s));
  const out = kept.slice(0, 2).join(' · ').trim();
  if (!out) return null;
  return /^오래됨/.test(out) ? `자료가 ${out}` : out;
}

/** An alert line for the screen: humanize()'s words, with anything still agent-only taken out. */
export const alertText = (text: string, modeName?: string): string => say(humanize(text, modeName) ?? plain(text), modeName);

/* ───────── 1. 한 일 ───────── */

export type Verb = '배움' | '보완' | '검증';
export interface DoneItem {
  key: string; verb: Verb; who: string; text: string; at: string; partial: boolean; runId: string;
  /** The server's one-sentence summary (human.ts), when it has one. */
  sub: string | null;
  /** Where the record came from when no hub launch wrote it: "그록봇 · <job folder>", or the bot of an activity line. */
  src: string | null;
  /** A REPORT.md to continue from (다음 작업). */
  canNext: boolean;
}
export interface Cleared { key: string; who: string; text: string; at: string; tookMs: number }
export interface Did { done: DoneItem[]; working: { key: string; who: string; text: string; src: string | null }[]; cleared: Cleared[]; tally: Record<Verb, number> }

/** The source tag of a run nobody launched from the hub: the bot that did it (its job folder is for 자세히, not the row). */
export function srcOf(r: Pick<RunItem, 'source' | 'name' | 'bot'>): string | null {
  if (r.source === 'grok') return sayOrNull(r.bot) ?? '그록봇';
  if (r.source === 'activity') return sayOrNull(r.bot) ?? sayOrNull(slugName(r.bot ?? '')) ?? sayOrNull(slugName(r.name)) ?? '봇';
  return null;
}
/** A run 다음 작업 can continue: a job folder with a report (an activity line has none). */
export const canNextOf = (r: Pick<RunItem, 'root' | 'hasReport' | 'locked'>): boolean => r.root !== 'act' && r.hasReport && !r.locked;

const LEARN = /점검|조사|분석|원인|리서치|연구|찾기|읽기|파악|정리|비교|탐색|audit|research|investigat|analy/i;
const CHECK = /검증|테스트|확인|리뷰|검토|QA|감사|verify|validat|test|review/i;

/** A run's tag, from its own words: STATUS VALIDATED or a checking title is 검증, a looking-into title 배움, else 보완. */
export function verbOf(r: Pick<RunItem, 'title' | 'status'>): Verb {
  if (/VALIDATED|VERIFIED|PASS/i.test(r.status ?? '') || CHECK.test(r.title)) return '검증';
  if (LEARN.test(r.title)) return '배움';
  return '보완';
}

export const endOf = (r: RunItem): number => { const t = Date.parse(r.endedAt ?? r.updatedAt ?? ''); return Number.isFinite(t) ? t : 0; };
/**
 * A brief's heading as a title when humanize() keeps nothing of it (English words): the label, a "label:" tail, an aside
 * cut open by that tail and a leading job slug go. "BRIEF — ROT SIGNAL visual overhaul (milestone 1: LOCAL QA build)"
 * → "ROT SIGNAL visual overhaul", never "(milestone 1"; "scrap-synapse-p2 — Scrap Synapse: backend" → "Scrap Synapse".
 */
/** The worker is on it now (the server's `live`; an older server's list only has `alive`). */
export const isLive = (r: Pick<RunItem, 'alive' | 'live'>): boolean => r.live ?? r.alive;

export function briefTitle(title: string): string | null {
  const t = title.replace(/^\s*BRIEF\s*[—:-]\s*/i, '').split(/:\s/)[0]!.replace(/\s*\([^)]*$/, '').replace(/\s*\([^)]*\)/g, '')
    .replace(/^[a-z0-9]+(?:[-_][a-z0-9]+)+\s+[—–-]\s+/i, '').replace(/[\s—–·-]+$/, '').trim();
  if (t.replace(/[^가-힯A-Za-z0-9]/g, '').length < 3 || /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(t)) return null;
  return t.length > 48 ? `${t.slice(0, 47).trimEnd()}…` : t;
}
/** A run's line: the server's words (human.ts) when it has them, else its own title with the agent tokens taken out. */
export const runText = (r: RunItem): string => {
  if (r.humanTitle) return say(r.humanTitle, modeLabel(runMode(r)));
  return say(rawRunText(r), modeLabel(runMode(r)));
};
const rawRunText = (r: RunItem): string => {
  let t = r.title;
  // a mode id said as a word (not inside a job slug like updown-analysis)
  for (const d of HUB_MODES) t = t.replace(new RegExp(`(?<![\\w-])${d.id}(?![\\w-])`, 'gi'), d.label);
  // the row already names the mode: "NEXUS · NEXUS 유닛 실패 원인 조사" reads as a stutter
  const who = modeLabel(runMode(r));
  if (who && t.startsWith(`${who} `) && t.length >= who.length + 3) t = t.slice(who.length + 1);
  // a job with no readable title still has its job name (birb-deep-20261106 → birb deep), never 이름 없는 작업
  const h = humanize(t);
  return h ? h.replace(/^「([^」]+)」$/, '$1') : briefTitle(t) ?? (slugName(r.name) || r.title);
};

export function didOf(runs: RunItem[] | null, game: HubGame | null, since: number, now: number): Did {
  const done: DoneItem[] = [];
  const working: Did['working'] = [];
  for (const r of runs ?? []) {
    // a live worker, or no final STATUS yet with run.log / PROGRESS.md still moving (the server's `working`)
    if (isLive(r) || r.working) { working.push({ key: r.id, who: modeLabel(runMode(r)), text: runText(r), src: srcOf(r) }); continue; }
    if (r.statusKind !== 'done' && r.statusKind !== 'partial') continue;
    const t = endOf(r);
    if (t < since || t > now + 60_000) continue;
    done.push({ key: r.id, verb: verbOf(r), who: modeLabel(runMode(r)), text: runText(r), sub: sayOrNull(r.humanSummary), at: new Date(t).toISOString(), partial: r.statusKind === 'partial', runId: r.id, src: srcOf(r), canNext: canNextOf(r) });
  }
  done.sort((a, b) => b.at.localeCompare(a.at));
  const cleared = (game?.resolved ?? []).filter((x) => { const t = Date.parse(x.resolvedAt); return t >= since && t <= now + 60_000; })
    .map((x) => ({ key: `${x.mode}-${x.resolvedAt}-${x.text}`, who: x.modeName, text: alertText(x.text, x.modeName), at: x.resolvedAt, tookMs: x.tookMs }));
  const tally: Record<Verb, number> = { 배움: 0, 보완: 0, 검증: 0 };
  for (const d of done) tally[d.verb]++;
  return { done, working, cleared, tally };
}

/* ───────── 2. 새는 곳 ───────── */

export type LeakKind = 'alert' | 'blocked' | 'engines' | 'limit' | 'flap' | 'stall';
export interface Leak {
  key: string;
  kind: LeakKind;
  tone: 'bad' | 'warn';
  /** Mode id, when the leak belongs to one. */
  mode: string | null;
  who: string;
  text: string;
  /** A second line: why it stopped, in a sentence (the server's summary, or the report's reason). */
  sub?: string | null;
  /** More of the same mode's alerts folded into this row. */
  more: number;
  /** Since when it has stood, when the record knows; null = not recorded (shown as such, never guessed). */
  since: string | null;
  runId?: string;
  src?: string | null;
  /** 다음 작업 can start from this row's report. */
  canNext?: boolean;
  /** A stall the grader caused (검증 미달): 'regrade' can open it. */
  regrade?: boolean;
  /** Stalls stopped for the same reason, one row (owner, 2026-11-15: four identical 자가 개선 루프 rows told nothing apart). */
  group?: StallItem[];
}

/** One stopped loop chain: what stopped, in the owner's words, its last grade and since when. */
export interface StallItem { key: string; root: string; name: string; score: number | null; since: string; runId: string | null; regrade: boolean }

const RANK = { bad: 0, warn: 1 } as const;

export function leaksOf(modes: HubMode[], game: HubGame | null, ctl: ControlsState | null, runs: RunItem[] | null, now: number): Leak[] {
  const out: Leak[] = [];
  const opened = new Map((game?.open ?? []).map((a) => [alertKey(a.mode, a.text), a.since]));
  for (const m of modes) {
    // a mode the owner paused is not a leak (BRIEF22 §7)
    if (m.paused) continue;
    const alerts = m.alerts.filter((a) => a.level === 'bad' || a.level === 'warn');
    if (alerts.length === 0) continue;
    const items = alerts.map((a) => ({ a, since: opened.get(alertKey(m.id, a.text)) ?? null }))
      .sort((x, y) => RANK[x.a.level as 'bad' | 'warn'] - RANK[y.a.level as 'bad' | 'warn'] || (x.since ?? '￿').localeCompare(y.since ?? '￿'));
    const top = items[0]!;
    out.push({
      key: `alert:${m.id}`, kind: 'alert', tone: top.a.level === 'bad' || m.state === 'down' ? 'bad' : 'warn', mode: m.id, who: m.name,
      text: alertText(top.a.text, m.name), more: items.length - 1, since: top.since,
    });
  }
  const rs = runs ?? [];
  for (const r of rs) {
    if (isLive(r) || r.working || r.statusKind !== 'blocked') continue;
    // msg-autopilot took it: a later run replaced it, or a fix job is live on it (shown under 고리 위의 일 instead)
    if (r.autopilot?.hide) continue;
    // quota-blocked runs are not actionable bottlenecks — reset time is on the limits chip
    if (r.limitHit || /limit|한도/i.test(r.status ?? '')) continue;
    const t = endOf(r);
    if (now - t > BLOCKED_FRESH_MS) continue;
    if (rs.some((x) => x !== r && x.title === r.title && x.mode === r.mode && (isLive(x) || endOf(x) > t))) continue;
    // the reason the report (or the bot's line) gives, in plain words when it has any
    const why = r.reason ? sayOrNull(humanize(r.reason) ?? (isTechnical(r.reason) ? null : r.reason.slice(0, 120))) : null;
    out.push({
      key: `blocked:${r.id}`, kind: 'blocked', tone: 'warn', mode: runMode(r), who: modeLabel(runMode(r)),
      text: runText(r), sub: sayOrNull(r.humanSummary) ?? (why ? `막힌 이유: ${why}` : '막혀서 멈췄어요'), more: 0, since: new Date(t).toISOString(), runId: r.id,
      src: srcOf(r), canNext: canNextOf(r) || (r.root !== 'act' && !r.locked),
    });
  }
  // the self-improvement loop stopped a chain: the same failure twice, or the grader's bar missed three times (loop.ts).
  // Each row names what stopped; stalls with the same reason are one row with the count, each chain listed under it.
  const byCause = new Map<string, { why: string | null; grade: boolean; items: StallItem[] }>();
  for (const x of ctl?.loop?.stalled ?? []) {
    if (now - Date.parse(x.at) > BLOCKED_FRESH_MS || hiddenCard(ctl, `stall:${x.root}`, now)) continue;
    const c = stallCause(x.reason);
    const g = byCause.get(c.key) ?? { why: c.why, grade: c.grade, items: [] };
    byCause.set(c.key, g);
    g.items.push({ key: `stall:${x.root}`, root: x.root, name: stallName(x.root, x.run, rs), score: c.score, since: x.at, runId: x.run || null, regrade: c.grade });
  }
  for (const [cause, g] of byCause) {
    const what = g.grade ? '채점 기준 미달로 멈춤' : '같은 실패가 두 번 나서 멈춤';
    const sub = g.why ? `${g.grade ? '채점 이유' : '이유'}: ${g.why}` : null;
    if (g.items.length === 1) {
      const x = g.items[0]!;
      out.push({ key: x.key, kind: 'stall', tone: 'warn', mode: null, who: x.name, text: `${what}${x.score === null ? '' : ` (마지막 ${x.score}점)`}`, sub, more: 0, since: x.since, runId: x.runId ?? undefined, canNext: false, ...(x.regrade ? { regrade: true } : {}) });
      continue;
    }
    const items = [...g.items].sort((a, b) => a.since.localeCompare(b.since));
    out.push({ key: `stalls:${hashKey(cause)}`, kind: 'stall', tone: 'warn', mode: null, who: '자가 개선 루프', text: `${items.length}건이 같은 이유로 ${what}`, sub, more: 0, since: items[0]!.since, canNext: false, group: items, ...(g.grade ? { regrade: true } : {}) });
  }
  // Exhausted weekly seats (100%) and "every engine limited" stay on the limits chip/popover
  // (with reset time) only — not 시간이 새는 곳, not the headline. A used-up quota is not actionable.
  for (const l of game?.limits ?? []) {
    if (l.weekly === null || l.weekly < LIMIT_TICK || l.weekly >= 100) continue;
    out.push({ key: `limit:${l.id}`, kind: 'limit', tone: l.weekly >= 95 ? 'bad' : 'warn', mode: null, who: l.label, text: `이번 주 한도 ${Math.min(100, Math.round(l.weekly))}% 사용`, more: 0, since: null });
  }

  // One card per mode: the alert that flapped most names it, the rest are "외 N종" (summing every alert under the
  // latest one's name read as "국내갭 자료 낡음 1386번" when 94% of it was 스캔 정체).
  const flapsBy = new Map<string, { who: string; mode: string; count: number; kinds: Map<string, number> }>();
  const paused = new Set(modes.filter((m) => m.paused).map((m) => m.id));
  for (const f of game?.flaps ?? []) {
    if (paused.has(f.mode)) continue;
    const g = flapsBy.get(f.mode) ?? { who: f.modeName, mode: f.mode, count: 0, kinds: new Map<string, number>() };
    flapsBy.set(f.mode, g);
    g.count += f.count;
    const name = alertText(f.text, f.modeName).replace(/\s*·.*$/, '');
    g.kinds.set(name, (g.kinds.get(name) ?? 0) + f.count);
  }
  for (const g of flapsBy.values()) {
    if (g.count < FLAP_LEAK) continue;
    const [first, ...rest] = [...g.kinds.entries()].sort((a, b) => b[1] - a[1]);
    const top = first?.[0] ?? '';
    out.push({ key: `flap:${g.mode}`, kind: 'flap', tone: 'warn', mode: g.mode, who: g.who, text: `${top}${rest.length ? ` 외 ${rest.length}종` : ''} 알림이 이번 주 ${g.count}번 떴다가 몇 분 만에 사라짐`, more: 0, since: null });
  }
  // a row only waiting on an open owner decision (hub-hold.json waits) is counted under 정하실 일, not here
  const waits = new Set((ctl?.waits ?? []).map((w) => w.key));
  const standing = (l: Leak) => (l.since ? now - Date.parse(l.since) : -1);
  // an agent stopped mid-run is the costliest leak after the engines: it is work already paid for, waiting
  const kindRank: Record<LeakKind, number> = { engines: 0, blocked: 1, stall: 1, alert: 2, limit: 3, flap: 3 };
  return out.filter((l) => !waits.has(l.key)).sort((a, b) => RANK[a.tone] - RANK[b.tone] || kindRank[a.kind] - kindRank[b.kind] || standing(b) - standing(a));
}

/** Muted (until a time) or tidied on the 개요 — the same test as CardButtons' isHidden, for a stall inside a group. */
const hiddenCard = (ctl: ControlsState | null, key: string, now: number): boolean => {
  const until = ctl?.cards?.mutes[key];
  return (!!until && Date.parse(until) > now) || !!ctl?.cards?.tidied[key];
};

/** A short stable key for a group card (card keys allow letters, digits and `:._@/ -` only). */
const hashKey = (t: string): string => { let h = 5381; for (const ch of t) h = ((h * 33) ^ ch.codePointAt(0)!) >>> 0; return h.toString(36); };

/**
 * What a stall's reason says, apart from the one chain: "검증 미달 3회 (마지막 60점) — 테스트 evidence 끝줄 불일치" is the
 * cause "검증 미달 3회 — 테스트 evidence 끝줄 불일치" with score 60 (the score differs per chain, the cause does not).
 */
export function stallCause(reason: string): { key: string; why: string | null; score: number | null; grade: boolean } {
  const grade = reason.startsWith('검증 미달');
  const score = /\(마지막 (\d+)점\)/.exec(reason);
  const key = reason.replace(/\s*\(마지막 \d+점\)/, '').replace(/\s+/g, ' ').trim();
  const tail = grade ? key.replace(/^검증 미달[^—]*(?:—\s*)?/, '') : key;
  const why = tail ? sayOrNull(humanize(tail) ?? (isTechnical(tail) ? null : tail.slice(0, 120))) : null;
  return { key, why, score: score ? Number(score[1]) : null, grade };
}

/** Short tab names for a loop goal check (모드 label is long: "영상 스튜디오", "블로그 자동화"). */
const GOAL_TAB: Record<string, string> = { msg: 'MSG', yapping: 'X · Telegram', x: 'X', telegram: 'Telegram' };

/**
 * What a stalled loop chain was, in plain words: a goal check `goal:<tab>:<day>` is "영상 목표 점검 · 11/14"; a chain
 * from a run reads that run's title; nothing readable → the tab's name or 자동 작업 (never an id or a path).
 */
export function stallName(root: string, run: string | null | undefined, runs: RunItem[] | null): string {
  const goal = /^goal:([a-z0-9-]+):(\d{4})-(\d{2})-(\d{2})$/.exec(root);
  if (goal) {
    const tab = GOAL_TAB[goal[1]!] ?? HUB_MODES.find((d) => d.id === goal[1])?.short ?? '';
    return `${tab ? `${tab} ` : ''}목표 점검 · ${Number(goal[3])}/${Number(goal[4])}`;
  }
  const assign = /^assign:([a-z0-9-]+)/.exec(root);
  if (assign) return `${GOAL_TAB[assign[1]!] ?? HUB_MODES.find((d) => d.id === assign[1])?.short ?? ''} 알림 맡김`.trim();
  const r = runs?.find((x) => x.id === root) ?? runs?.find((x) => x.id === run);
  if (r) return runText(r);
  const tabOnly = tabWordOf(root);
  if (tabOnly && looksRawId(root)) return tabOnly;
  const named = sayOrNull(slugName(root.replace(/^[a-z]+:/, '')));
  return named && !isTechnical(named) && !looksRawId(named) ? named : (tabOnly || '자동 작업');
}

/** A raw job/loop id such as `yapping 12 04:2` or `goal:…`, not a human title. */
export function looksRawId(s: string | null | undefined): boolean {
  if (!s) return false;
  const t = s.trim();
  if (!t) return false;
  if (/^(?:goal:|jobs:|assign:)/i.test(t)) return true;
  if (/~\/|(?:^|\s)\d{8}(?:\s|$)/.test(t)) return true;
  if (/^[a-z][a-z0-9-]*[\s_:-]+\d/i.test(t) && !/[가-힣]/.test(t)) return true;
  return false;
}

const TAB_WORD: Record<string, string> = { ...GOAL_TAB, yapping: '야핑' };

function tabWordOf(s: string): string | null {
  const m = /^([a-z][a-z0-9-]*)/i.exec(s.trim());
  if (!m) return null;
  const id = m[1]!.toLowerCase();
  return TAB_WORD[id] ?? HUB_MODES.find((d) => d.id === id)?.short ?? HUB_MODES.find((d) => d.id === id)?.label ?? null;
}

/** Shorten a stall text already on the item (never invent a reason). */
export function stallCauseWord(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text.replace(/\s*\(마지막 \d+점\)\s*$/, '').trim();
  if (/채점 기준 미달/.test(t)) return '채점 기준 미달';
  if (!t || looksRawId(t) || isTechnical(t)) return null;
  return t;
}

/**
 * Human title for an attention/stall row, built only from the item's own fields.
 * Raw ids like `yapping 12 04:2` become e.g. `야핑 · 채점 기준 미달` when the cause is already on the item.
 */
export function humanAttnWho(who: string, src: string | null | undefined, text: string, mode: string | null | undefined): string {
  const srcText = (src ?? '').trim();
  const whoText = (who ?? '').trim();
  const rawWho = looksRawId(whoText);
  const rawSrc = looksRawId(srcText);
  const prefer = !rawSrc && srcText ? srcText : whoText;
  const tab = (mode && (TAB_WORD[mode] ?? HUB_MODES.find((d) => d.id === mode)?.short ?? HUB_MODES.find((d) => d.id === mode)?.label)) || tabWordOf(whoText) || tabWordOf(srcText);
  const cause = stallCauseWord(text);
  const tabOnly = !!(prefer && tab && (prefer === tab || Object.values(TAB_WORD).includes(prefer) || HUB_MODES.some((d) => d.short === prefer || d.label === prefer)));
  if (tab && cause && (rawWho || rawSrc || tabOnly || looksRawId(prefer) || !prefer)) return `${tab} · ${cause}`;
  if (prefer && !looksRawId(prefer)) return prefer;
  if (tab && cause) return `${tab} · ${cause}`;
  if (tab) return tab;
  if (cause) return cause;
  return '자동 작업';
}

/** "17일째" / "5시간째" / "40분째" for a standing leak. */
export function standText(since: string | null, now: number): string | null {
  if (!since) return null;
  const ms = now - Date.parse(since);
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)}일째`;
  if (ms >= HOUR_MS) return `${Math.floor(ms / HOUR_MS)}시간째`;
  return `${Math.max(1, Math.floor(ms / 60_000))}분째`;
}

/* ───────── 3. 정할 일 ───────── */

export const DECIDE_HELD_KEY = 'deck.hub.decideHeld';
export type DecideHeld = Record<string, true>;
export function readDecideHeld(): DecideHeld {
  try { const v = JSON.parse(localStorage.getItem(DECIDE_HELD_KEY) ?? '{}') as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? (v as DecideHeld) : {}; } catch { return {}; }
}
export function writeDecideHeld(h: DecideHeld): void { try { localStorage.setItem(DECIDE_HELD_KEY, JSON.stringify(h)); } catch { /* private mode: 보류 lasts the page */ } }

export interface Decide {
  item: ApprovalItem;
  who: string;
  text: string;
  detail: string | null;
  /** Approving starts something (an executor hook) or is a merge/deploy: it goes through the confirm, never one press. */
  weighty: boolean;
}

/** What pressing 승인 does, in one sentence on the card (owner, 2026-11-10). */
export function approveWhat(d: Decide): string {
  if (d.item.hook) return '승인하면 요청한 쪽이 바로 실행을 시작해요.';
  if (d.item.kind === 'pr-merge') return '승인하면 이 변경을 main 에 합쳐도 된다는 결정이 남고, 요청한 작업이 이어서 합쳐요.';
  if (d.item.kind === 'deploy') return '승인하면 배포해도 된다는 결정이 남고, 요청한 작업이 이어서 배포해요.';
  return '승인하면 결정이 기록되고, 기다리던 작업이 그 결정대로 이어서 진행해요.';
}

/** A card's line: the server's words (human.ts), else its own title with the agent tokens taken out. */
export const approvalText = (a: Pick<ApprovalItem, 'title' | 'mode' | 'humanTitle'>): string =>
  a.humanTitle ? say(a.humanTitle, modeLabel(a.mode)) : say(humanize(a.title) ?? a.title, modeLabel(a.mode));

/** A merge or deploy request: the agent that asked ships it after review, it is not the owner's to decide (owner, 2026-11-11). */
export const isMergeAsk = (a: Pick<ApprovalItem, 'id' | 'kind' | 'title' | 'humanTitle' | 'detail'>): boolean =>
  a.kind === 'pr-merge' || a.kind === 'deploy' || /-main$/.test(a.id) || /(?:^|-)merge-|머지|합치기|병합/i.test(`${a.id} ${a.humanTitle ?? a.title}`)
  // a stopped job's card: its report's own reason says it only waits on 병합·배포
  || /^막힌 이유[^\n]*(?:병합|머지|배포) 승인/.test(a.detail ?? '');

/**
 * 정하실 일 is the owner's own work only (owner, 2026-11-11: sudo, logins, delete lists): merges and deploys are counted
 * apart in `merges`, and an owner request stays listed whatever its age — a login asked two days ago is still the owner's.
 */
/** One request as the 개요 shows it (정하실 일 and 한눈에 read the same words). */
export const decideOf = (a: ApprovalItem): Decide => ({
  item: a,
  who: modeLabel(a.mode) || '요청',
  text: approvalText(a),
  detail: sayOrNull(a.humanSummary) ?? (a.detail && !isTechnical(a.detail) ? sayOrNull(humanize(a.detail.replace(/\s+/g, ' '))) : null),
  weighty: a.hook || a.kind === 'pr-merge' || a.kind === 'deploy',
});

export function decisionsOf(ctl: ControlsState | null, held: DecideHeld, _now = Date.now()): { items: Decide[]; held: ApprovalItem[]; locked: ApprovalItem[]; merges: ApprovalItem[] } | null {
  if (!ctl) return null;
  // newest first (owner, 2026-11-10: the 20:08 requests were cut off behind older ones); every open one is listed, the
  // first DECIDE_MAX up front and the rest folded with the same buttons
  const pending = [...ctl.approvals.pending].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // a merge msg-autopilot ships under the owner's standing MSG approval is not the owner's to decide
  const open = pending.filter((a) => !a.locked && !a.autopilot && !isMergeAsk(a));
  const one = decideOf;
  return { items: open.filter((a) => !held[a.id]).map(one), held: open.filter((a) => held[a.id]), locked: pending.filter((a) => a.locked), merges: pending.filter((a) => !a.locked && !a.autopilot && isMergeAsk(a)) };
}

/* ───────── the sentence on top ───────── */

/** The numbers the sentence on top and the 정하실 일 card both read, so they cannot disagree. */
export function decideTally(d: ReturnType<typeof decisionsOf>): { open: number; held: number; locked: number; merges: number } | null {
  return d ? { open: d.items.length, held: d.held.length, locked: d.locked.length, merges: d.merges.length } : null;
}

/** '지금 상태' on top: the same leaks and the same 정하실 일 count the cards below read, so the line cannot disagree with them. */
export function nowLine(o: { modes: HubMode[]; leaks: Leak[]; decide: number | null }): string {
  const live = o.modes.filter((m) => !m.paused);
  const down = live.filter((m) => m.state === 'down').length;
  const held = o.modes.length - live.length;
  return [
    down ? `장애 ${down}곳` : `${live.length}곳 정상`,
    held ? `보류 ${held}곳` : '',
    `새는 곳 ${o.leaks.length}곳`,
    o.decide === null ? '' : `정하실 일 ${o.decide}건`,
  ].filter(Boolean).join(' · ');
}

const kstDay = (t: number): string => new Date(t + 9 * HOUR_MS).toISOString().slice(0, 10);
// only a run whose own summary says it went in (머지·반영·배포·재시작 했다) counts; one that ends waiting (승인 대기,
// 머지 준비) or half done does not — the owner asked for "고쳐서 머지한 것", not "고쳐 둔 것"
const SHIPPED = /머지(?:했|함|하고|까지|를 마쳤)|합쳤|합치고|반영했|반영하고|배포(?:했|하고|까지)|재시작(?:했|하고|까지)|main ?에 (?:넣|올)/;
const NOT_SHIPPED = /승인(?:을|하면|\s*대기|\s*기다)|기다리|기다려|대기|아직|일부|못\s|금지|준비/;

/** 오늘 루프가 한 일: runs MSG launched itself that finished today (KST) and say they went in — newest first, one line each. */
export function loopFixesOf(runs: RunItem[] | null, now: number, max = 3): { key: string; who: string; text: string; at: string; runId: string }[] {
  const today = kstDay(now);
  const seen = new Set<string>();
  const out: { key: string; who: string; text: string; at: string; runId: string }[] = [];
  for (const r of [...(runs ?? [])].sort((a, b) => endOf(b) - endOf(a))) {
    if (!r.launchedByMsg || r.statusKind !== 'done' || isLive(r) || !endOf(r) || kstDay(endOf(r)) !== today) continue;
    const said = `${r.humanSummary ?? ''} ${r.status ?? ''}`;
    if (!SHIPPED.test(said) || NOT_SHIPPED.test(said)) continue;
    const text = runText(r);
    if (seen.has(text)) continue;
    seen.add(text);
    out.push({ key: r.id, who: srcOf(r) ?? modeLabel(runMode(r)), text, at: new Date(endOf(r)).toISOString(), runId: r.id });
    if (out.length >= max) break;
  }
  return out;
}

export function headlineOf(o: { decide: number | null; leaks: Leak[]; old?: number; held?: number; locked?: number }): string {
  const bad = o.leaks.filter((l) => l.tone === 'bad');
  if (o.decide) return `정하실 일 ${o.decide}건만 보시면 돼요`;
  if (o.old && !o.held && !o.locked && !bad.length) return `새로 정하실 일은 없고, 24시간 넘은 요청 ${o.old}건이 승인함에 접혀 있어요`;
  const rest = [o.old ? `24시간 넘은 요청 ${o.old}건` : '', o.held ? `보류한 일 ${o.held}건` : '', o.locked ? `다른 곳에서 정하는 일 ${o.locked}건` : ''].filter(Boolean);
  if (rest.length && !bad.length) return `새로 정하실 일은 없고, ${rest.join(' · ')}이 승인함에 따로 있어요`;
  if (bad.length) return bad[0]!.who ? `${bad[0]!.who}에서 시간이 가장 많이 새고 있어요` : `${bad[0]!.text}, 여기서 시간이 가장 많이 새고 있어요`;
  if (o.leaks.length) return `정하실 일은 없고, 새는 곳 ${o.leaks.length}곳을 에이전트가 맡을 수 있어요`;
  return '정하실 일도, 막힌 곳도 없어요';
}

export function sinceLabel(since: number, first: boolean, now: number): string {
  if (first) return '최근 24시간';
  const h = Math.round((now - since) / HOUR_MS);
  if (h < 1) return '지난번 이후';
  return h < 48 ? `지난번(${h}시간 전) 이후` : `지난번(${Math.round(h / 24)}일 전) 이후`;
}
