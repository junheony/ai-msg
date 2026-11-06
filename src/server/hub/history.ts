/**
 * 개요 게이미피케이션의 기록기: after every status pass, `<configDir>/hub-history.json` (0600, written atomically)
 * keeps per KST day whether a mode was 장애 and the day's lowest 건강 점수 (90 days), the warn/bad 주의 open in the
 * last pass, and the last 20 해결 (a 주의 gone from the next pass while its mode still answers). An unreadable or
 * malformed file starts a fresh record; nothing is back-filled, so the first day reads 0–1일.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { HubFlap, HubGame, HubGameDay, HubGameLimit, HubModeId, HubResolved, HubStatus } from '../../shared/hub-types';
import { HUB_MODE_IDS } from '../../shared/hub-types';
import { achievementsOf, alertKey, healthScore, kstDay, streakOf } from '../../shared/hub-game';
import type { HubSelfSeat } from './shared';

export const HISTORY_DAYS = 90;
export const HISTORY_RESOLVED = 20;
/** A 주의 gone within this is a flap (a scan a few minutes late), not a fix: counted, kept out of 해결. */
export const FLAP_MS = 10 * 60_000;
/** Flap counts older than this are dropped. */
export const FLAP_KEEP_MS = 7 * 86_400_000;

interface OpenAlert { mode: HubModeId; modeName: string; text: string; level: 'warn' | 'bad'; since: string }
export interface HubHistoryFile { v: 1; days: HubGameDay[]; open: Record<string, OpenAlert>; resolved: HubResolved[]; flaps?: Record<string, HubFlap> }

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
  return { v: 1, days: dedupeDays(days), open, resolved: resolved.slice(0, HISTORY_RESOLVED), ...(Object.keys(flaps).length ? { flaps } : {}) };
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
  return { v: 1, days: dedupeDays(days).slice(-HISTORY_DAYS), open: openNow, resolved: [...gone.reverse(), ...h.resolved].slice(0, HISTORY_RESOLVED), ...(Object.keys(flaps).length ? { flaps } : {}) };
}

/** The `game` block for the 개요 from the record and the seats' weekly limits. */
export function gameOf(h: HubHistoryFile, now: number, seats: readonly HubSelfSeat[]): HubGame {
  const today = kstDay(now);
  const { streak, best, last7 } = streakOf(h.days, today);
  const resolvedToday = h.resolved.filter((r) => kstDay(Date.parse(r.resolvedAt)) === today).length;
  const limits: HubGameLimit[] = seats.filter((s) => s.status !== 'login').map((s) => ({ id: s.id, label: s.label, weekly: s.weekly, resetsAt: s.weeklyResetsAt }));
  const open = Object.values(h.open).sort((a, b) => a.since.localeCompare(b.since)).map(({ mode, modeName, text, level, since }) => ({ mode, modeName, text, level, since }));
  const flaps = Object.values(h.flaps ?? {}).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return { streak, best, last7, since: h.days[0]?.day ?? today, resolved: h.resolved, resolvedToday, achievements: achievementsOf({ days: h.days, today, streak, best, resolvedToday, limits }), limits, open, flaps };
}

export interface HubHistory { record(status: HubStatus): Promise<HubGame> }

/**
 * The recorder over one file. Passes are serialized; the file is read once, then kept in memory and rewritten only
 * when the record changed (tmp file 0600 + rename). A failed write is logged once per message and the pass goes on.
 */
export function createHubHistory({ file, now = Date.now, seats = () => [] }: { file: string; now?: () => number; seats?: () => readonly HubSelfSeat[] }): HubHistory {
  let state: HubHistoryFile | null = null;
  let saved = '';
  let chain: Promise<unknown> = Promise.resolve();
  let lastErr = '';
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
        const next = foldPass(await load(), status, t);
        state = next;
        await write(next);
        let s: readonly HubSelfSeat[] = [];
        try { s = seats(); } catch { s = []; }
        return gameOf(next, t, s);
      });
      chain = run.catch(() => undefined);
      return run;
    },
  };
}
