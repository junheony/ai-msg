/**
 * Prior-cycle volume profile for the 타점 chart: finds a coin's last big pump-and-top on 4h public klines and profiles it.
 * The cycle is the base before the pump, the pump leg and the top distribution; its HVNs are read off the pump leg and
 * the top separately, because a single profile over a 10× range buries one under the other. Pure functions up top;
 * the fetch + disk cache at the bottom asks Binance's public klines, at most once a day per coin.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CycleLevel, CycleProfile, CycleResponse } from '../../shared/entry-plan';

export type Kline4h = [number, number, number, number, number, number];

/** Bars at the end that cannot belong to a "prior" cycle (10 days). */
export const CYCLE_RECENT_BARS = 60;
export const CYCLE_MIN_PUMP = 2.5;
/** How far back of the top the pump's low may be (50 days): older lows are a different market, not this pump's base. */
const PUMP_LOOKBACK = 300;
const BASE_BAND = 1.45, BASE_MAX_BARS = 120, TOP_DIST_BARS = 8, END_DROP = 0.6, END_MAX_BARS = 36, LEG_ROWS = 72, TOP_ROWS = 60, VA_PCT = 0.7, HVN_MIN = 0.2, HVN_LEG = 4;

interface Vp { vols: number[]; bot: number; step: number }
function profile(bars: readonly Kline4h[], rows: number): Vp {
  const top = Math.max(...bars.map((b) => b[2])), bot = Math.min(...bars.map((b) => b[3])), step = (top - bot) / rows;
  const vols = new Array<number>(rows).fill(0);
  if (!(step > 0)) return { vols, bot, step };
  for (const [, , h, l, , v] of bars) {
    const r0 = Math.max(0, Math.min(rows - 1, Math.floor((l - bot) / step))), r1 = Math.max(0, Math.min(rows - 1, Math.floor((h - bot) / step)));
    if (h <= l) { vols[r0]! += v; continue; }
    for (let r = r0; r <= r1; r++) { const rl = bot + step * r, ov = Math.min(h, rl + step) - Math.max(l, rl); if (ov > 0) vols[r]! += (v * ov) / (h - l); }
  }
  return { vols, bot, step };
}
const pocRow = (vols: readonly number[]): number => vols.reduce((best, v, i) => (v > vols[best]! ? i : best), 0);
function valueArea(vols: readonly number[], poc: number): [number, number] {
  const tot = vols.reduce((a, b) => a + b, 0); let lo = poc, hi = poc, acc = vols[poc]!;
  while (acc < tot * VA_PCT && (lo > 0 || hi < vols.length - 1)) {
    const up = hi < vols.length - 1 ? vols[hi + 1]! : -1, dn = lo > 0 ? vols[lo - 1]! : -1;
    if (up >= dn) { hi++; acc += up; } else { lo--; acc += dn; }
  }
  return [lo, hi];
}
function peaks(p: Vp): { r: number; v: number }[] {
  const max = Math.max(...p.vols);
  return p.vols.map((v, r) => ({ r, v })).filter(({ r, v }) => v >= max * HVN_MIN && v >= (p.vols[r - 1] ?? 0) && v >= (p.vols[r + 1] ?? 0)).sort((a, b) => b.v - a.v);
}

/** The cycle's bar range, or null with no qualifying pump. `bars` are closed 4h klines, oldest first. */
export function detectCycle(bars: readonly Kline4h[]): { start: number; low: number; top: number; end: number } | null {
  const lastPrior = bars.length - 1 - CYCLE_RECENT_BARS;
  if (lastPrior < 40) return null;
  let top = 0;
  for (let i = 0; i <= lastPrior; i++) if (bars[i]![2] > bars[top]![2]) top = i;
  if (top < 10) return null;
  const from = Math.max(0, top - PUMP_LOOKBACK);
  let min = Infinity;
  for (let i = from; i < top; i++) min = Math.min(min, bars[i]![3]);
  if (!Number.isFinite(min) || bars[top]![2] / min < CYCLE_MIN_PUMP) return null;
  // the low can be a mid-pump wick, so the base is read off closes: the leg starts at the last close still near the low
  const ceiling = min * BASE_BAND;
  let low = top - 1;
  while (low > from && bars[low]![4] > ceiling) low--;
  let start = low;
  while (start > 0 && low - start < BASE_MAX_BARS && bars[start - 1]![4] <= ceiling) start--;
  // the end: the first close well under the top, or the cap
  let end = top;
  while (end < bars.length - 1 && end - top < END_MAX_BARS && bars[end + 1]![4] >= bars[top]![2] * END_DROP) end++;
  return { start, low, top, end };
}

export function cycleProfile(symbol: string, bars: readonly Kline4h[], now: number): CycleProfile | null {
  const c = detectCycle(bars);
  if (!c) return null;
  const full = bars.slice(c.start, c.end + 1), distFrom = Math.max(c.low + 1, c.top - TOP_DIST_BARS);
  const leg = bars.slice(c.low, distFrom + 1), dist = bars.slice(distFrom, c.end + 1);
  const pFull = profile(full, LEG_ROWS), pocR = pocRow(pFull.vols), [lo, hi] = valueArea(pFull.vols, pocR);
  const mid = (p: Vp, r: number): number => p.bot + p.step * (r + 0.5);
  const totalOf = (p: Vp): number => p.vols.reduce((a, b) => a + b, 0) || 1;
  const band = (p: Vp, r: number, kind: CycleLevel['kind']): CycleLevel => ({ kind, price: mid(p, r), lo: p.bot + p.step * r, hi: p.bot + p.step * (r + 1), share: p.vols[r]! / totalOf(p) });
  const pocP = mid(pFull, pocR), vah = pFull.bot + pFull.step * (hi + 1), val = pFull.bot + pFull.step * lo;
  const levels: CycleLevel[] = [band(pFull, pocR, 'poc')];
  const add = (l: CycleLevel) => { if (!levels.some((x) => l.price >= x.lo && l.price <= x.hi)) levels.push(l); };
  const pLeg = profile(leg, LEG_ROWS);
  for (const { r } of peaks(pLeg).slice(0, HVN_LEG)) add(band(pLeg, r, 'hvn'));
  const pDist = profile(dist, TOP_ROWS), topPeak = peaks(pDist)[0];
  if (topPeak) add(band(pDist, topPeak.r, 'top'));
  add({ kind: 'vah', price: vah, lo: vah, hi: vah, share: 0 }); add({ kind: 'val', price: val, lo: val, hi: val, share: 0 });
  return { symbol, from: bars[c.start]![0], to: bars[c.end]![0], topAt: bars[c.top]![0], topPrice: bars[c.top]![2], pumpLow: Math.min(...full.map((b) => b[3])), bars: full.length, poc: pocP, vah, val, levels, computedAt: now };
}

/* ───────── fetch + cache ───────── */

export const CYCLE_TTL_MS = 24 * 3_600_000;
const PAGE = 1500, PAGES = 3, FOUR_H = 4 * 3_600_000;
export const CYCLE_SYMBOL_RE = /^[A-Z0-9]{2,20}USDT$/;

export interface CycleDeps { stateDir: string; fetchJson: (url: string) => Promise<unknown>; now?: () => number }
export interface CycleService { get(symbol: string): Promise<CycleResponse> }

export function createCycleService(deps: CycleDeps): CycleService {
  const now = deps.now ?? Date.now, dir = path.join(deps.stateDir, 'entry-cycle-vp');
  const inflight = new Map<string, Promise<CycleResponse>>();
  const load = async (symbol: string): Promise<CycleResponse> => {
    const file = path.join(dir, `${symbol}.json`);
    const cached = await readFile(file, 'utf8').then((t) => JSON.parse(t) as CycleResponse & { at: number }).catch(() => null);
    if (cached && now() - cached.at < CYCLE_TTL_MS) return { symbol, cycle: cached.cycle, ...(cached.reason ? { reason: cached.reason } : {}) };
    let bars: Kline4h[] = [], endTime: number | null = null;
    for (let p = 0; p < PAGES; p++) {
      const q: unknown = await deps.fetchJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=4h&limit=${PAGE}${endTime === null ? '' : `&endTime=${endTime}`}`);
      if (!Array.isArray(q) || q.length === 0) break;
      const page = (q as unknown[][]).map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4]), Number(k[5])] as Kline4h);
      bars = [...page, ...bars];
      if (q.length < PAGE) break;
      endTime = page[0]![0] - 1;
    }
    const closed = bars.filter((b) => b[0] + FOUR_H <= now());
    const cycle = cycleProfile(symbol, closed, now());
    const out: CycleResponse = cycle ? { symbol, cycle } : { symbol, cycle: null, reason: '뚜렷한 이전 펌프가 없음' };
    await mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ ...out, at: now() }));
    await rename(tmp, file);
    return out;
  };
  return { get(symbol) {
    const hit = inflight.get(symbol);
    if (hit) return hit;
    const p = load(symbol).finally(() => inflight.delete(symbol));
    inflight.set(symbol, p);
    return p;
  } };
}
