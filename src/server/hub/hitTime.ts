/**
 * 목표가 도달 시간 (측정 줄, 2026-11-16 owner 11:36) — how long a paper trade took, on public 1m candles, from its fill minute
 * to the first touch of 1R, 2R, the final target (t1) and the stop. Measurement only: nothing here is read by the book's
 * entry, exit or fill rules (cardEval.ts / paperbook.ts simulateBook), and its record lives in its own folder.
 *
 *   - start: the fill minute. A limit filled at its own price inside a 5m candle (zone_touch) starts at the first 1m candle of
 *     that 5m candle whose range holds the fill price, and in that minute only the stop counts (the order inside it is not
 *     known — the book's own rule for its fill candle); a fill at a close or an open starts at `fillAt` and counts in full.
 *   - every 1m candle: the stop first, then 1R, 2R, t1 (a candle touching both a target and the stop = stop first, and the
 *     targets of that candle are not counted). The path ends at the first of t1 / stop, or at the book's exit (`exitAt`).
 *   - minutes = to the end of the touching 1m candle (a touch in the first minute = 1).
 *   - a missing 1m candle ends the path as 'gap': what was not reached by then is unknown, not "not reached".
 * Pure.
 */
import type { FrozenDir } from '../../shared/entry-plan';
import { CLOSED_OUTCOMES, EXCLUDED_DAY, HIT_LEVELS, HIT_WITHIN_H, type CardEval, type CardInput, type HitLevel, type HitSegment, type HitTimeRow } from '../../shared/paperbook';
import { M5_MS } from './cardEval';

export const M1_MS = 60_000;
/** `[openMs, open, high, low, close]`, closed 1m candles, oldest first. */
export type M1 = [number, number, number, number, number];
export type HitRule = HitTimeRow['key'];
/** How a path ended: still watched, t1 / stop touched, the book's exit reached, a 1m candle missing. */
export type HitEnd = 'open' | 'target' | 'stop' | 'exit' | 'gap';

/** One trade to watch: a rule set's fill of one card. `exitAt` = the book's exit (null while the trade is open). */
export interface HitTrade { rule: HitRule; card: string; sym: string; dir: FrozenDir; fillAt: number; fillPx: number; sl: number; t1: number; intrabar: boolean; exitAt: number | null }
export interface HitRec extends HitTrade {
  v: 1;
  /** The fill minute's open (null until the candles of the fill's 5m candle are in). */ startAt: number | null;
  /** The next 1m candle to read (ms). */ through: number;
  end: HitEnd;
  /** Minutes from `startAt` to the end of the first 1m candle touching each level. */ hits: Partial<Record<HitLevel, number>>;
  first: 'target' | 'stop' | null;
}
export const hitKey = (rule: HitRule, card: string): string => `${rule}:${card}`;
/** A level's state for one trade: touched, not yet (still watched), not touched before the path ended, or unknown (gap). */
export type HitStatus = 'hit' | 'open' | 'exited' | 'unknown';
export const hitStatus = (r: HitRec, l: HitLevel): HitStatus => (r.hits[l] !== undefined ? 'hit' : r.end === 'open' ? 'open' : r.end === 'gap' ? 'unknown' : 'exited');
/** Minutes watched so far (to the last 1m candle read). */
export const watchedMin = (r: HitRec): number => (r.startAt === null ? 0 : Math.max(0, (r.through - r.startAt) / M1_MS));

export function newHitRec(t: HitTrade): HitRec {
  return { ...t, v: 1, startAt: t.intrabar ? null : t.fillAt, through: t.fillAt, end: 'open', hits: {}, first: null };
}
/** The same trade (a re-run may move a fill only while it is not final; then the record starts over). */
export const sameTrade = (r: HitRec, t: HitTrade): boolean => r.fillAt === t.fillAt && r.fillPx === t.fillPx && r.sl === t.sl && r.t1 === t.t1 && r.dir === t.dir;

const sign = (dir: FrozenDir): 1 | -1 => (dir === 'LONG' ? 1 : -1);
export function levelsOf(r: Pick<HitTrade, 'dir' | 'fillPx' | 'sl' | 't1'>): Record<Exclude<HitLevel, 'sl'>, number> {
  const risk = Math.abs(r.fillPx - r.sl), s = sign(r.dir);
  return { r1: r.fillPx + s * risk, r2: r.fillPx + 2 * s * risk, t1: r.t1 };
}

/** Read `m1` (any range; candles before `through` are skipped) into the record up to `now`. Returns a new record. */
export function advanceHit(rec: HitRec, m1: readonly M1[], now: number): HitRec {
  const r: HitRec = { ...rec, hits: { ...rec.hits } };
  if (r.end !== 'open') return r;
  const closed = m1.filter((b) => b[0] + M1_MS <= now);
  if (r.startAt === null) {
    const win = closed.filter((b) => b[0] >= r.fillAt && b[0] < r.fillAt + M5_MS);
    const touch = win.find((b) => b[3] <= r.fillPx && r.fillPx <= b[2]);
    // the whole fill candle is in and none holds the price (rounding): the fill candle's first minute
    if (touch) r.startAt = touch[0];
    else if (win.length && closed.some((b) => b[0] >= r.fillAt + M5_MS - M1_MS)) r.startAt = r.fillAt;
    else return r;
    r.through = r.startAt;
  }
  const lv = levelsOf(r), s = sign(r.dir);
  const touches = (h: number, l: number, px: number) => (s > 0 ? h >= px : l <= px);
  const stopped = (h: number, l: number) => (s > 0 ? l <= r.sl : h >= r.sl);
  for (const [open, , h, l] of closed) {
    if (open < r.through) continue;
    if (r.exitAt !== null && open >= r.exitAt) { r.end = 'exit'; break; }
    if (open !== r.through) { r.end = 'gap'; break; }
    const m = (open + M1_MS - r.startAt!) / M1_MS;
    r.through = open + M1_MS;
    if (stopped(h, l)) { r.hits.sl = m; r.first = 'stop'; r.end = 'stop'; break; }
    if (r.intrabar && open === r.startAt) continue; // the fill minute: only the stop is known to come after the fill
    for (const k of ['r1', 'r2', 't1'] as const) if (r.hits[k] === undefined && touches(h, l, lv[k])) r.hits[k] = m;
    if (r.hits.t1 !== undefined) { r.first = 'target'; r.end = 'target'; break; }
  }
  if (r.end === 'open' && r.exitAt !== null && r.through >= r.exitAt) r.end = 'exit';
  return r;
}

/** The trade a rule set's eval holds for this card (filled, open or closed), or null. */
export function hitTradeOf(rule: HitRule, c: CardInput, e: CardEval | undefined): HitTrade | null {
  if (!e || e.fillAt === null || e.fillPx === null) return null;
  if (e.outcome !== 'open' && !CLOSED_OUTCOMES.includes(e.outcome)) return null;
  const closed = e.outcome !== 'open' && e.exitAt !== null;
  // a limit at its own price inside a 5m candle; a fill at the open (past the limit), at a 4H close or at a 5m open is not
  const intrabar = c.triggerType === 'zone_touch' && e.fillPx === c.entry;
  return { rule, card: c.id, sym: c.sym, dir: c.dir, fillAt: e.fillAt, fillPx: e.fillPx, sl: c.sl, t1: c.t1, intrabar, exitAt: closed ? e.exitAt : null };
}

/** Linear-interpolated quantile of sorted values. */
export function quantile(sorted: readonly number[], q: number): number | null {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}

/**
 * One set of trades. `n` = every trade of the set; only `measured` ones (a record whose fill minute is known; a closed trade's
 * path must have reached its end) are in the numbers. Within N hours: a trade counts when it touched the level by then, or
 * when its outcome by then is known — the path ended (stop, target, the book's exit) or it was watched N hours; a trade still
 * watched for less is left out (its N-hour answer is not known yet), and so is one whose path broke on a gap before N hours.
 */
export function hitSegment(recs: readonly (HitRec | undefined)[], closedOnly: boolean): HitSegment {
  const ms = recs.filter((r): r is HitRec => !!r && r.startAt !== null && (!closedOnly || r.end !== 'open'));
  const levels = {} as HitSegment['levels'], within = {} as HitSegment['within'];
  for (const l of HIT_LEVELS) {
    const xs = ms.flatMap((r) => (r.hits[l] !== undefined ? [r.hits[l]!] : [])).sort((a, b) => a - b);
    levels[l] = { n: ms.length, hit: xs.length, median: quantile(xs, 0.5), p75: quantile(xs, 0.75) };
    within[l] = HIT_WITHIN_H.map((hours) => {
      const lim = hours * 60;
      let n = 0, hit = 0, left = 0;
      for (const r of ms) {
        const m = r.hits[l];
        if (m !== undefined && m <= lim) { n++; hit++; continue; }
        const known = m !== undefined || r.end === 'stop' || r.end === 'target' || r.end === 'exit' || watchedMin(r) >= lim;
        if (known) n++; else left++;
      }
      return { hours, n, hit, rate: n ? hit / n : null, left };
    });
  }
  const targetFirst = ms.filter((r) => r.first === 'target').length, stopFirst = ms.filter((r) => r.first === 'stop').length;
  const ends = { target: 0, stop: 0, exit: 0, gap: 0, open: 0 };
  for (const r of ms) ends[r.end]++;
  return { n: recs.length, measured: ms.length, levels, within, targetFirst, stopFirst, neither: ms.length - targetFirst - stopFirst, ends };
}

const KST_MS = 9 * 3_600_000;
const kstDay = (ms: number): string => new Date(ms + KST_MS).toISOString().slice(0, 10);

/**
 * A rule set's row: `final` = the very trades its scorecard row counts (`counted`, closed and the same fill once), `withOpen` =
 * those plus the open ones (`withOpen`, as the 미확정 포함 count), `noDay` = `final` without the fills on EXCLUDED_DAY (KST).
 */
export function hitTimeRow(key: HitRule, counted: readonly { c: CardInput; e: CardEval }[], withOpen: readonly { c: CardInput; e: CardEval }[], recs: ReadonlyMap<string, HitRec>, pending: number): HitTimeRow {
  const recOf = ({ c, e }: { c: CardInput; e: CardEval }): HitRec | undefined => {
    // ①′ is ① for a limit card: one record (the v2 one) for both
    const rule = key === 'nextOpen' && c.triggerType === 'zone_touch' ? 'v2' : key;
    const r = recs.get(hitKey(rule, c.id)), t = hitTradeOf(rule, c, e);
    return r && t && sameTrade(r, t) ? r : undefined;
  };
  const fin = pending ? [] : counted, open = pending ? [] : withOpen;
  const row: HitTimeRow = {
    key, day: EXCLUDED_DAY,
    final: hitSegment(fin.map(recOf), true),
    // an open trade counts with what was read so far; a closed one only once its path reached its end
    withOpen: hitSegment(open.map((x) => { const r = recOf(x); return r && (x.e.outcome === 'open' || r.end !== 'open') ? r : undefined; }), false),
    noDay: hitSegment(fin.filter((x) => x.e.fillAt === null || kstDay(x.e.fillAt) !== EXCLUDED_DAY).map(recOf), true),
  };
  return pending ? { ...row, pending } : row;
}
