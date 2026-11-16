/**
 * 목표가 도달 시간 1분봉 읽기 (측정 줄, 2026-11-16) — keeps one record a paper trade (hitTime.ts HitRec) in its own folder
 * (default ~/.local/state/ai-msg/paperbook-hittime/hit-times.json, 0600), derived from the book's trades and public 1m klines.
 * It never writes the book's folder, a ledger or a dashboard file, and the book never reads it: the scorecard only shows it.
 *
 * PAPER ONLY, public GETs only: 1m klines through the same pool as the book (`fetchJson` = poolFetchJson(egress, …)), so a
 * call on this box's IP takes the shared budget's reservation (ipBudget.ts) like every other; a few calls a minute
 * (HIT_PER_TICK × weight 5), and a rate-limit answer pauses it. No candle is stored, only how far each record has read.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isRateLimited } from './entryPlan';
import { advanceHit, hitKey, M1_MS, newHitRec, sameTrade, watchedMin, type HitRec, type HitTrade, type M1 } from './hitTime';

export const HITTIME_DIR = 'paperbook-hittime';
export const HIT_FILE = 'hit-times.json';
export const HIT_TICK_MS = 60_000;
/** 1m reads a tick (limit 1000 = weight 5 each). */
export const HIT_PER_TICK = 4;
export const HIT_LIMIT = 1000;
/** A record that has caught up to now is read again at most this often. */
export const HIT_TOPUP_MS = 5 * 60_000;
/** An empty answer this far behind now ends the path as a gap (no candles for that coin then). */
const EMPTY_GAP_MS = 2 * 3_600_000;
const PAUSE_MS = 5 * 60_000;
const FAPI = 'https://fapi.binance.com';

export interface HitTimeDeps { dir: string; fetchJson: (url: string, timeoutMs: number) => Promise<unknown>; now?: () => number }
export interface HitTimeService {
  /** The book's trades as of its last rebuild: new ones get a record, a closed one its exit, a moved fill starts over. */
  observe(trades: readonly HitTrade[]): void;
  recs(): ReadonlyMap<string, HitRec>;
  tick(): Promise<void>;
  start(): void; stop(): void;
}

/** One trade into the records (pure): a new record, the book's exit set, or a fresh record when the fill moved. */
export function observeTrade(recs: Map<string, HitRec>, t: HitTrade): boolean {
  const k = hitKey(t.rule, t.card), r = recs.get(k);
  if (!r || !sameTrade(r, t)) { recs.set(k, newHitRec(t)); return true; }
  if (r.exitAt === t.exitAt) return false;
  // the path read past the book's exit (it closed while being read): read it again up to the exit
  if (t.exitAt !== null && r.end === 'open' && r.through > t.exitAt) { recs.set(k, newHitRec(t)); return true; }
  recs.set(k, { ...r, exitAt: t.exitAt, ...(r.end === 'open' && t.exitAt !== null && r.through >= t.exitAt ? { end: 'exit' as const } : {}) });
  return true;
}

/** The records to read now: still open, with candles to read; the least watched first (so every trade reaches 24 hours soon). */
export function dueHits(recs: ReadonlyMap<string, HitRec>, fetchedAt: ReadonlyMap<string, number>, now: number, max = HIT_PER_TICK): HitRec[] {
  return [...recs.entries()]
    .filter(([k, r]) => {
      if (r.end !== 'open') return false;
      const to = Math.min(r.exitAt ?? Infinity, now);
      if (r.through + M1_MS > to) return false;
      // behind by more than one read: go on now; caught up (an open trade): every HIT_TOPUP_MS
      return to - r.through > HIT_TOPUP_MS || now - (fetchedAt.get(k) ?? 0) >= HIT_TOPUP_MS;
    })
    .sort(([, a], [, b]) => watchedMin(a) - watchedMin(b) || a.fillAt - b.fillAt)
    .slice(0, max).map(([, r]) => r);
}

export function createHitTimeService(deps: HitTimeDeps): HitTimeService {
  const now = deps.now ?? Date.now;
  const file = path.join(deps.dir, HIT_FILE);
  const recs = new Map<string, HitRec>(), fetchedAt = new Map<string, number>();
  let loaded: Promise<void> | null = null, timer: ReturnType<typeof setInterval> | null = null, busy = false, dirty = false, pausedUntil = 0;
  const load = () => (loaded ??= (async () => {
    try {
      const x = JSON.parse(await readFile(file, 'utf8')) as Record<string, HitRec>;
      for (const [k, r] of Object.entries(x)) if (r?.v === 1 && typeof r.card === 'string') recs.set(k, r);
    } catch { /* none yet */ }
  })());
  const save = async () => {
    await mkdir(deps.dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(recs)), { mode: 0o600 });
    await rename(tmp, file);
  };
  const read = async (r: HitRec, t: number): Promise<M1[]> => {
    const q = await deps.fetchJson(`${FAPI}/fapi/v1/klines?symbol=${r.sym}USDT&interval=1m&startTime=${r.through}&limit=${HIT_LIMIT}`, 20_000) as unknown[][];
    return q.map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])] as M1).filter((b) => b.every(Number.isFinite) && b[0] + M1_MS <= t);
  };
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await load();
      for (const r of dueHits(recs, fetchedAt, now())) {
        if (now() < pausedUntil) break;
        const t = now(), k = hitKey(r.rule, r.card);
        try {
          const m1 = await read(r, t);
          fetchedAt.set(k, t);
          const cur = recs.get(k);
          if (!cur || !sameTrade(cur, r)) continue; // observed anew while reading
          let next = advanceHit(cur, m1, t);
          if (!m1.length && Math.min(cur.exitAt ?? t, t) - cur.through > EMPTY_GAP_MS) next = { ...next, end: 'gap' };
          recs.set(k, next); dirty = true;
        } catch (e) {
          if (isRateLimited(e instanceof Error ? e.message : String(e))) pausedUntil = now() + PAUSE_MS;
          break; // a busy pool or a failed read: the next tick tries again
        }
      }
      if (dirty) { await save(); dirty = false; }
    } catch { /* a failed save is retried next tick */ }
    finally { busy = false; }
  };
  return {
    observe(trades) { for (const t of trades) if (observeTrade(recs, t)) dirty = true; },
    recs: () => recs,
    tick,
    start() { if (timer) return; void load(); timer = setInterval(() => void tick(), HIT_TICK_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}
