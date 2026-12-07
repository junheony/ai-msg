/**
 * 개요 게이미피케이션의 기록기: after every status pass, `<configDir>/hub-history.json` (0600, written atomically)
 * keeps per KST day whether a mode was 장애 and the day's lowest 건강 점수 (90 days), the warn/bad 주의 open in the
 * last pass, and the last 20 해결 (a 주의 gone from the next pass while its mode still answers). An unreadable or
 * malformed file starts a fresh record; nothing is back-filled, so the first day reads 0–1일.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { HubFlap, HubGame, HubGameDay, HubGameLimit, HubModeId, HubRecord, HubResolved, HubStatus } from '../../shared/hub-types';
import { HUB_MODE_IDS } from '../../shared/hub-types';
import { achievementsOf, alertKey, dayBefore, DECIDE_WITHIN_MS, freezeCandidate, healthScore, kstDay, opsHealthOf, streakOf } from '../../shared/hub-game';
import type { HubRecords } from '../../shared/hub-types';
import { createJsonFile, emptyGame, emptyRecords, parseGameFile, parseRecordsFile, type HubGameFile, type HubRecordsFile } from './game-store';
import type { HubSelfSeat } from './shared';

export const HISTORY_DAYS = 90;
export const HISTORY_RESOLVED = 20;
/** A 주의 gone within this is a flap (a scan a few minutes late), not a fix: counted, kept out of 해결. */
export const FLAP_MS = 10 * 60_000;
/** Flap counts older than this are dropped. */
export const FLAP_KEEP_MS = 7 * 86_400_000;

interface OpenAlert { mode: HubModeId; modeName: string; text: string; level: 'warn' | 'bad'; since: string }
export interface HubHistoryFile {
  v: 1; days: HubGameDay[]; open: Record<string, OpenAlert>; resolved: HubResolved[]; flaps?: Record<string, HubFlap>;
  /** Runs finished / ended (done+blocked+partial) per KST day, counted from the pass-to-pass change of the server's run totals; nothing is back-filled. */
  done?: Record<string, number>; ended?: Record<string, number>;
  /** The run totals seen in the last pass (the baseline for the next change); null = not read yet. */
  totals?: { done: number; ended: number } | null;
  /** The one frozen day (얼림), see streakOf; null/absent = none used. */
  freezeUsedAt?: string | null;
  /** QUANT 7일 순익 as read on a Monday (it covers the Mon–Sun week just ended): Monday → won. */
  quantWeeks?: Record<string, number>;
}

const empty = (): HubHistoryFile => ({ v: 1, days: [], open: {}, resolved: [] });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MODES = new Set<string>(HUB_MODE_IDS);
const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** Strict read: anything off is dropped (a malformed entry), a file that is not ours at all starts over. */
export function parseHistory(raw: string | null): HubHistoryFile {
  if (!raw) return empty();
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return empty(); }
  if (!isObj(o) || o.v !== 1) return empty();
  const days = (Array.isArray(o.days) ? o.days : []).filter((d): d is HubGameDay => isObj(d) && typeof d.day === 'string' && DAY_RE.test(d.day) && typeof d.down === 'boolean'
    && typeof d.minScore === 'number' && Number.isFinite(d.minScore) && typeof d.maxAttention === 'number' && Number.isFinite(d.maxAttention));
  const open: Record<string, OpenAlert> = {};
  if (isObj(o.open)) for (const [k, a] of Object.entries(o.open)) {
    if (isObj(a) && typeof a.mode === 'string' && MODES.has(a.mode) && typeof a.modeName === 'string' && typeof a.text === 'string' && (a.level === 'warn' || a.level === 'bad') && isIso(a.since)) open[k] = a as unknown as OpenAlert;
  }
  const resolved = (Array.isArray(o.resolved) ? o.resolved : []).filter((r): r is HubResolved => isObj(r) && typeof r.mode === 'string' && MODES.has(r.mode) && typeof r.modeName === 'string'
    && typeof r.text === 'string' && (r.level === 'warn' || r.level === 'bad') && isIso(r.since) && isIso(r.resolvedAt) && typeof r.tookMs === 'number');
  const flaps: Record<string, HubFlap> = {};
  if (isObj(o.flaps)) for (const [k, f] of Object.entries(o.flaps)) {
    if (isObj(f) && typeof f.mode === 'string' && MODES.has(f.mode) && typeof f.modeName === 'string' && typeof f.text === 'string' && typeof f.count === 'number' && f.count > 0 && isIso(f.lastAt)) flaps[k] = f as unknown as HubFlap;
  }
  const counts = (v: unknown): Record<string, number> => {
    const r: Record<string, number> = {};
    if (isObj(v)) for (const [k, n] of Object.entries(v)) if (DAY_RE.test(k) && typeof n === 'number' && Number.isFinite(n) && n >= 0) r[k] = n;
    return r;
  };
  const t = o.totals;
  const totals = isObj(t) && typeof t.done === 'number' && typeof t.ended === 'number' && t.done >= 0 && t.ended >= 0 ? { done: t.done, ended: t.ended } : null;
  const weeks: Record<string, number> = {};
  if (isObj(o.quantWeeks)) for (const [k, n] of Object.entries(o.quantWeeks)) if (DAY_RE.test(k) && typeof n === 'number' && Number.isFinite(n)) weeks[k] = n;
  return {
    v: 1, days: dedupeDays(days), open, resolved: resolved.slice(0, HISTORY_RESOLVED), ...(Object.keys(flaps).length ? { flaps } : {}),
    done: counts(o.done), ended: counts(o.ended), totals, freezeUsedAt: typeof o.freezeUsedAt === 'string' && DAY_RE.test(o.freezeUsedAt) ? o.freezeUsedAt : null, quantWeeks: weeks,
  };
}

const dedupeDays = (days: HubGameDay[]): HubGameDay[] => [...new Map(days.map((d) => [d.day, d])).values()].sort((a, b) => a.day.localeCompare(b.day));

export { alertKey };

/**
 * One pass folded into the record (pure). The day row keeps the worst of the day; a 주의 open last pass and gone now
 * is 해결 only while its mode still reports (`unknown` = collector failed; `down` replaces the mode's 주의 with its own
 * "응답 없음", so they are not 해결 either — they stay open until the mode is back).
 */
export function foldPass(h: HubHistoryFile, status: HubStatus, now: number): HubHistoryFile {
  const day = kstDay(now);
  // A mode the owner paused is out of the score (BRIEF22 §7): stopping it on purpose is not ill health.
  const score = healthScore(status.modes.filter((m) => !m.paused).map((m) => m.state)) ?? 100;
  const down = status.modes.some((m) => m.state === 'down');
  const openNow: Record<string, OpenAlert> = {};
  const answering = new Set<string>();
  const nowIso = new Date(now).toISOString();
  for (const m of status.modes) {
    // paused: its stop alerts went quiet because the owner stopped it, not because anything was fixed — not 해결
    if (m.state !== 'unknown' && m.state !== 'down' && !m.paused) answering.add(m.id);
    for (const a of m.alerts) {
      if (a.level !== 'warn' && a.level !== 'bad') continue;
      const k = alertKey(m.id, a.text);
      const prev = h.open[k];
      // The first wording is kept: a ticking "40분 전" must not rewrite the file every pass.
      openNow[k] = { mode: m.id, modeName: m.name, text: prev?.text ?? a.text, level: a.level === 'bad' || prev?.level === 'bad' ? 'bad' : 'warn', since: prev?.since ?? nowIso };
    }
  }
  const cleared: HubResolved[] = Object.entries(h.open).filter(([k, a]) => !(k in openNow) && answering.has(a.mode))
    .map(([, a]) => ({ mode: a.mode, modeName: a.modeName, text: a.text, level: a.level, since: a.since, resolvedAt: nowIso, tookMs: Math.max(0, now - Date.parse(a.since)) }));
  // Gone within minutes is a flap: counted per 주의 (numbers folded, like alertKey), not pushed into 해결 where it would
  // crowd out the real fixes.
  const flaps: Record<string, HubFlap> = {};
  for (const [k, f] of Object.entries(h.flaps ?? {})) if (now - Date.parse(f.lastAt) <= FLAP_KEEP_MS) flaps[k] = f;
  const gone = cleared.filter((r) => {
    if (r.tookMs >= FLAP_MS) return true;
    const k = alertKey(r.mode, r.text);
    flaps[k] = { mode: r.mode, modeName: r.modeName, text: flaps[k]?.text ?? r.text, count: (flaps[k]?.count ?? 0) + 1, lastAt: nowIso };
    return false;
  });
  // A mode that stopped answering keeps its 주의 open (neither lost nor 해결) until it reports again.
  // A paused mode's old 주의 are dropped outright: neither carried open nor counted 해결.
  const paused = new Set(status.modes.filter((m) => m.paused).map((m) => m.id));
  for (const [k, a] of Object.entries(h.open)) if (!(k in openNow) && !answering.has(a.mode) && !paused.has(a.mode)) openNow[k] = a;
  const attention = Object.keys(openNow).length;
  const days = h.days.filter((d) => d.day !== day);
  const was = h.days.find((d) => d.day === day);
  days.push(was ? { day, down: was.down || down, minScore: Math.min(was.minScore, score), maxAttention: Math.max(was.maxAttention, attention) } : { day, down, minScore: score, maxAttention: attention });
  return { ...h, v: 1, days: dedupeDays(days).slice(-HISTORY_DAYS), open: openNow, resolved: [...gone.reverse(), ...h.resolved].slice(0, HISTORY_RESOLVED), flaps: Object.keys(flaps).length ? flaps : undefined };
}

/** What the controls know and the status pass does not (run totals, owner decisions); null = not readable this pass. */
export interface GameInputs {
  /** Runs finished (`done`) and runs ended (done + blocked + partial) over everything the server sees. */
  done: number | null; ended: number | null;
  /** Owner decisions (msg-auto excluded), newest first: when and how long they waited. */
  decisions: { at: string; waitMs: number }[] | null;
}

/** Weekday of a KST day, Monday = 0. */
const weekdayOf = (day: string): number => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/** The pass's QUANT figures from the status: today's sum across accounts, and the 7일 sum (null = the card did not give it). */
export function quantOf(status: HubStatus): { today: number | null; n7: number | null } {
  const walk = (secs: readonly import('../../shared/hub-types').HubSection[]): { today: number | null; n7: number | null } | null => {
    for (const sec of secs) {
      if (sec.kind === 'table' && sec.bots?.totals) return { today: sec.bots.totals.today, n7: sec.bots.totals.n7 };
      if (sec.kind === 'group') { const r = walk(sec.sections); if (r) return r; }
    }
    return null;
  };
  const q = status.modes.find((m) => m.id === 'quant');
  return (q?.page && walk(q.page.sections)) || { today: null, n7: null };
}

/** The pass's run totals folded into the per-day counts (pure). A total that went down (old runs removed) only resets the baseline. */
export function foldInputs(h: HubHistoryFile, input: GameInputs | null, status: HubStatus, now: number): HubHistoryFile {
  const day = kstDay(now);
  let next: HubHistoryFile = { ...h };
  if (input && input.done !== null && input.ended !== null) {
    const base = h.totals ?? null;
    const done = { ...(h.done ?? {}) }, ended = { ...(h.ended ?? {}) };
    if (base) {
      const dd = input.done - base.done, de = input.ended - base.ended;
      if (dd > 0 || de > 0) { done[day] = (done[day] ?? 0) + Math.max(0, dd); ended[day] = (ended[day] ?? 0) + Math.max(0, de); }
    }
    const keep = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).sort(([a], [b]) => a.localeCompare(b)).slice(-HISTORY_DAYS));
    next = { ...next, totals: { done: input.done, ended: input.ended }, done: keep(done), ended: keep(ended) };
  }
  const freeze = freezeCandidate(next.days, day, next.freezeUsedAt ?? null);
  if (freeze) next = { ...next, freezeUsedAt: freeze };
  const q = quantOf(status);
  if (q.n7 !== null && weekdayOf(day) === 0) next = { ...next, quantWeeks: { ...Object.fromEntries(Object.entries(next.quantWeeks ?? {}).slice(-26)), [day]: q.n7 } };
  return next;
}

/** Rate (%) of `done` over `ended` for the last 7 days; null with nothing ended (an empty week is not 100%). */
export function doneRate7(h: HubHistoryFile, today: string): { ratePct: number | null; finished: number } {
  let done = 0, ended = 0;
  for (let i = 0; i < 7; i++) { const d = dayBefore(today, i); done += h.done?.[d] ?? 0; ended += h.ended?.[d] ?? 0; }
  return { ratePct: ended > 0 ? (done / ended) * 100 : null, finished: ended };
}

/** Share (%) of the owner's decisions of the last 7 days made within 12h; null with none. */
export function decideRate7(decisions: GameInputs['decisions'], now: number): number | null {
  if (!decisions) return null;
  const recent = decisions.filter((d) => now - Date.parse(d.at) <= 7 * 86_400_000);
  return recent.length ? (recent.filter((d) => d.waitMs <= DECIDE_WITHIN_MS).length / recent.length) * 100 : null;
}

/** The 개인 기록 after this pass (QUANT only): a new best/worst of the day's 합계 once ≥ 7 days are recorded. Returns the same object when nothing moved. */
export function foldRecords(r: HubRecordsFile, today: string, quantToday: number | null, recordedDays: number): HubRecordsFile {
  if (quantToday === null || recordedDays < 7) return r;
  const roll = (cur: HubRecord | null, beats: boolean): HubRecord | null => {
    if (!beats) return cur;
    return { value: quantToday, at: today, ...(cur && cur.at !== today ? { prev: { value: cur.value, at: cur.at } } : cur?.prev ? { prev: cur.prev } : {}) };
  };
  const best = roll(r.quantBest, quantToday > 0 && (!r.quantBest || quantToday > r.quantBest.value));
  const worst = roll(r.quantWorst, quantToday < 0 && (!r.quantWorst || quantToday < r.quantWorst.value));
  return best === r.quantBest && worst === r.quantWorst ? r : { ...r, quantBest: best, quantWorst: worst };
}

export interface GameExtras { inputs: GameInputs | null; game: HubGameFile; records: HubRecordsFile; status?: HubStatus }

/** The `game` block for the 개요 from the record and the seats' weekly limits. */
export function gameOf(h: HubHistoryFile, now: number, seats: readonly HubSelfSeat[], x: GameExtras = { inputs: null, game: emptyGame(), records: emptyRecords() }): HubGame & { next: HubGameFile } {
  const today = kstDay(now);
  const { streak, best, last7, last14, freezeUsedAt } = streakOf(h.days, today, h.freezeUsedAt ?? null);
  const resolvedToday = h.resolved.filter((r) => kstDay(Date.parse(r.resolvedAt)) === today).length;
  const limits: HubGameLimit[] = seats.filter((s) => s.status !== 'login').map((s) => ({ id: s.id, label: s.label, weekly: s.weekly, resetsAt: s.weeklyResetsAt }));
  const open = Object.values(h.open).sort((a, b) => a.since.localeCompare(b.since)).map(({ mode, modeName, text, level, since }) => ({ mode, modeName, text, level, since }));
  const flaps = Object.values(h.flaps ?? {}).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  const weeks = Object.values(h.quantWeeks ?? {});
  const waits = x.inputs?.decisions ? x.inputs.decisions.map((d) => d.waitMs) : null;
  const dw = doneRate7(h, today);
  const raw = achievementsOf({
    days: h.days, today, streak, best, resolvedToday, limits, decisionWaitsMs: waits, quantProfitWeek: weeks.length ? weeks.some((n) => n > 0) : null,
    doneByDay: h.done, doneWeek: { ratePct: dw.ratePct, finished: dw.finished },
  });
  // 얻은 업적은 회수하지 않는다: earned once → stays earned, with the day it was first earned.
  const earnedAt = { ...x.game.badgeEarnedAt };
  const achievements = raw.map((a) => {
    if (a.earned && !earnedAt[a.id]) earnedAt[a.id] = today;
    return earnedAt[a.id] && !a.locked ? { ...a, earned: true } : a;
  });
  const ops = opsHealthOf({ days: h.days, today, doneRatePct: dw.finished >= 1 ? dw.ratePct : null, decideRatePct: decideRate7(x.inputs?.decisions ?? null, now) });
  let stage = x.game.stage, stageChange = x.game.stageChange;
  if (ops.stage !== null && (!stage || stage.value !== ops.stage)) {
    if (stage) stageChange = { from: stage.value, to: ops.stage, at: today };
    stage = { value: ops.stage, at: today };
  }
  const next: HubGameFile = { ...x.game, badgeEarnedAt: earnedAt, stage, stageChange };
  const records: HubRecords = { quantBest: x.records.quantBest, quantWorst: x.records.quantWorst, quantNote: h.days.length < 7 ? '기록 7일 뒤부터 비교해요' : null };
  return {
    streak, best, last7, last14, freezeUsedAt, since: h.days[0]?.day ?? today, resolved: h.resolved, resolvedToday, achievements, limits, open, flaps,
    doneByDay: h.done ?? {}, endedByDay: h.ended ?? {}, today: ((d) => (d ? { minScore: d.minScore, down: d.down, maxAttention: d.maxAttention } : null))(h.days.find((x) => x.day === today)), badgeSeen: x.game.badgeSeen, badgeEarnedAt: earnedAt, ops, stageChange, records, next,
  };
}

export interface HubHistory {
  record(status: HubStatus): Promise<HubGame>;
  /** The owner saw these 업적 toasts: saved in hub-game.json so another device does not repeat them. Unknown ids are ignored. */
  markSeen(ids: readonly string[]): Promise<string[]>;
}

/**
 * The recorder over one file. Passes are serialized; the file is read once, then kept in memory and rewritten only
 * when the record changed (tmp file 0600 + rename). A failed write is logged once per message and the pass goes on.
 */
export function createHubHistory({ file, now = Date.now, seats = () => [], inputs, gameFile, recordsFile }: {
  file: string; now?: () => number; seats?: () => readonly HubSelfSeat[]; inputs?: () => Promise<GameInputs | null>;
  gameFile?: string; recordsFile?: string;
}): HubHistory {
  let state: HubHistoryFile | null = null;
  let saved = '';
  let chain: Promise<unknown> = Promise.resolve();
  let lastErr = '';
  const gameStore = createJsonFile(gameFile ?? path.join(path.dirname(file), 'hub-game.json'), parseGameFile, 'game');
  const recStore = createJsonFile(recordsFile ?? path.join(path.dirname(file), 'hub-records.json'), parseRecordsFile, 'records');
  const load = async (): Promise<HubHistoryFile> => {
    if (state) return state;
    // Only a missing file starts over; any other read error fails this pass (no `game`) and the next pass reads again,
    // so a transient EACCES / EIO never overwrites the record with an empty one.
    const raw = await fs.readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => { if (err.code === 'ENOENT') return null; throw err; });
    state = parseHistory(raw);
    saved = raw ?? '';
    return state;
  };
  const write = async (h: HubHistoryFile): Promise<void> => {
    const text = `${JSON.stringify(h)}\n`;
    if (text === saved) return;
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await fs.writeFile(tmp, text, { mode: 0o600 });
      await fs.chmod(tmp, 0o600);
      await fs.rename(tmp, file);
      saved = text;
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== lastErr) { lastErr = msg; console.warn('[hub] history write failed', msg); }
    }
  };
  return {
    record(status) {
      const run = chain.then(async () => {
        const t = now();
        let inp: GameInputs | null = null;
        try { inp = inputs ? await inputs() : null; } catch { inp = null; }
        const next = foldInputs(foldPass(await load(), status, t), inp, status, t);
        state = next;
        await write(next);
        let s: readonly HubSelfSeat[] = [];
        try { s = seats(); } catch { s = []; }
        const [gf, rf] = await Promise.all([gameStore.get().catch(() => emptyGame()), recStore.get().catch(() => emptyRecords())]);
        const records = foldRecords(rf, kstDay(t), quantOf(status).today, next.days.length);
        if (records !== rf) await recStore.set(records);
        const { next: gnext, ...game } = gameOf(next, t, s, { inputs: inp, game: gf, records });
        await gameStore.set(gnext);
        return game;
      });
      chain = run.catch(() => undefined);
      return run;
    },
    markSeen(ids) {
      const run = chain.then(async () => {
        const g = await gameStore.get();
        const known = new Set(Object.keys(g.badgeEarnedAt));
        const add = ids.filter((i) => known.has(i) && !g.badgeSeen.includes(i));
        if (add.length) await gameStore.set({ ...g, badgeSeen: [...g.badgeSeen, ...add] });
        return [...g.badgeSeen, ...add];
      });
      chain = run.catch(() => undefined);
      return run;
    },
  };
}
