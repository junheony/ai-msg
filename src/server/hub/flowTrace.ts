/**
 * 실시간 플로우 감시 v2 — 운전 흔적 · 목표가. Pure, no I/O (unit-tested in flowTrace.test.ts): OI-vs-price classes, the
 * spot-vs-futures flag, order-book wall tracking (appear / pull / refill / eaten), adaptive large-trade sizing, funding
 * crowding, swing / volume-profile / R-multiple target levels and the flow-weakening check. Every rule is per symbol and
 * relative to that symbol's own data — nothing here is tuned to one coin or one USD size.
 */
import type {
  FlowFundingView, FlowLargeTrade, FlowLargeWindow, FlowOiPriceRow, FlowTargetLevel, FlowWall, FlowWallEvent, FlowWeakSignal, FlowWindowView, OiPriceKind, SpotFlag,
} from '../../shared/flow-types';

const MIN = 60_000;

/* ───────── OI vs price ───────── */

/** Moves smaller than this (price 0.05 %, OI 0.1 %) are noise, not a class. */
export const OI_PRICE_DEAD = { price: 0.0005, oi: 0.001 } as const;
/** 가격↑ OI↓ 숏 커버 · 가격↑ OI↑ 신규 롱 · 가격↓ OI↑ 신규 숏 · 가격↓ OI↓ 롱 청산; inside the dead band `flat`. */
export function classifyOiPrice(priceChg: number | null, oiChg: number | null): OiPriceKind | null {
  if (priceChg === null || oiChg === null || !Number.isFinite(priceChg) || !Number.isFinite(oiChg)) return null;
  const pUp = priceChg >= OI_PRICE_DEAD.price, pDn = priceChg <= -OI_PRICE_DEAD.price, oUp = oiChg >= OI_PRICE_DEAD.oi, oDn = oiChg <= -OI_PRICE_DEAD.oi;
  if (pUp && oDn) return 'short-cover';
  if (pUp && oUp) return 'new-long';
  if (pDn && oUp) return 'new-short';
  if (pDn && oDn) return 'long-liq';
  return 'flat';
}
const OI_WINDOWS = [{ key: '5m', ms: 5 * MIN }, { key: '15m', ms: 15 * MIN }, { key: '1h', ms: 60 * MIN }] as const;
/**
 * Rolling 5m / 15m / 1h OI and price deltas from the 5-minute OI history already polled for the 1h/24h chips. The
 * reference is the newest history point at or before `now − window`; price is measured over the same span so both
 * deltas cover the same minutes. Null where the history does not reach back.
 */
export function oiPriceRows(hist: readonly { t: number; v: number }[], oiNow: number | null, priceNow: number | null, priceAt: (t: number) => number | null, now: number): FlowOiPriceRow[] {
  return OI_WINDOWS.map(({ key, ms }) => {
    let ref: { t: number; v: number } | null = null;
    for (const h of hist) if (h.t <= now - ms) ref = h;
    if (!ref || oiNow === null || !(oiNow > 0) || !(ref.v > 0) || now - ref.t > ms + 12 * MIN) return { window: key, spanMin: null, price: null, oi: null, kind: null };
    const p0 = priceAt(ref.t);
    const price = priceNow !== null && p0 !== null && p0 > 0 ? priceNow / p0 - 1 : null, oi = oiNow / ref.v - 1;
    return { window: key, spanMin: Math.round((now - ref.t) / MIN), price, oi, kind: classifyOiPrice(price, oi) };
  });
}

/* ───────── spot vs futures ───────── */

const imbalance = (w: FlowWindowView): number => (w.buy + w.sell > 0 ? w.net / (w.buy + w.sell) : 0);
/** A venue "moves" when its 5분 buy/sell imbalance is at least this. */
export const SPOT_MOVE = 0.1;
/**
 * spot-led: spot buys (or sells) at least as hard as futures, or futures sit still. futures-only: futures move and spot is
 * flat or on the other side. both: same direction, futures stronger. quiet: neither moves. `n/a`: no spot market / no data.
 */
export function spotFlag(fut: FlowWindowView, spot: FlowWindowView | null): SpotFlag {
  if (!spot) return 'n/a';
  const f = imbalance(fut), s = imbalance(spot);
  const fd = Math.abs(f) >= SPOT_MOVE ? Math.sign(f) : 0, sd = Math.abs(s) >= SPOT_MOVE ? Math.sign(s) : 0;
  if (fd === 0 && sd === 0) return 'quiet';
  if (sd !== 0 && (fd === 0 || (sd === fd && Math.abs(s) >= Math.abs(f)))) return 'spot-led';
  if (fd !== 0 && sd !== fd) return 'futures-only';
  return 'both';
}
/** The spot symbols worth trying for a USDⓈ-M symbol: itself first, then without the 1000 / 1000000 multiplier prefix. */
export function spotCandidates(symbol: string): string[] {
  const m = /^(?:1000000|1000)(.+USDT)$/.exec(symbol);
  return m ? [symbol, m[1]!] : [symbol];
}

/* ───────── order-book walls ───────── */

export const WALL = { depthPct: 0.05, mult: 8, minShare: 0.1, minLevels: 10, keep: 0.6, spoofMs: 90_000, refillMs: 120_000, touchPct: 0.001, newMs: 60_000 } as const;
type Side = 'bid' | 'ask';
/**
 * Big resting orders within 5 % of the price on one side. "Big" is relative to this book: at least 8× the median level and
 * at least 10 % of the side's resting notional inside the band; a wall already tracked stays one down to 60 % of that bar so
 * a size wobble does not read as a cancel.
 */
export function detectWalls(book: ReadonlyMap<number, number>, side: Side, price: number, tracked: ReadonlySet<number> = new Set()): { price: number; notional: number }[] {
  const lo = side === 'bid' ? price * (1 - WALL.depthPct) : price, hi = side === 'bid' ? price : price * (1 + WALL.depthPct);
  const rows: { price: number; notional: number }[] = [];
  for (const [p, q] of book) if (p >= lo && p <= hi) rows.push({ price: p, notional: p * q });
  if (rows.length < WALL.minLevels) return [];
  const sorted = rows.map((r) => r.notional).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!, total = sorted.reduce((a, b) => a + b, 0);
  const bar = Math.max(WALL.mult * median, WALL.minShare * total);
  return rows.filter((r) => r.notional >= (tracked.has(r.price) ? bar * WALL.keep : bar)).sort((a, b) => b.notional - a.notional);
}

interface Tracked { side: Side; price: number; notional: number; peak: number; firstSeen: number; goneAt: number; active: boolean; refills: number }
const EVENTS_MAX = 30;
/**
 * Remembers each wall: when it showed up, when it vanished and whether the price had reached it (then it was eaten by real
 * trades — a trace of real selling or buying) or not (then it was pulled; one that disappears within 90 s of showing up
 * is flagged as a likely spoof), and when the same price fills again (refill). The first update only records the
 * walls already there, so a freshly opened screen does not fire a wave of "appear".
 */
export class WallTracker {
  private t = new Map<string, Tracked>();
  private primed = false;
  events: FlowWallEvent[] = [];

  update(bids: ReadonlyMap<number, number>, asks: ReadonlyMap<number, number>, price: number, now: number): void {
    let minBid = Infinity, maxAsk = 0;
    for (const p of bids.keys()) if (p < minBid) minBid = p;
    for (const p of asks.keys()) if (p > maxAsk) maxAsk = p;
    for (const side of ['bid', 'ask'] as const) {
      const book = side === 'bid' ? bids : asks;
      const live = new Set<number>();
      for (const x of this.t.values()) if (x.side === side && x.active) live.add(x.price);
      const cur = detectWalls(book, side, price, live);
      const seen = new Set<number>();
      for (const w of cur) {
        seen.add(w.price);
        const key = `${side}:${w.price}`, tr = this.t.get(key);
        if (tr?.active) { tr.notional = w.notional; tr.peak = Math.max(tr.peak, w.notional); continue; }
        if (tr && now - tr.goneAt <= WALL.refillMs) {
          tr.active = true; tr.notional = w.notional; tr.refills += 1; tr.peak = Math.max(tr.peak, w.notional);
          this.emit({ at: now, kind: 'refill', side, price: w.price, notional: w.notional, spoof: false, refills: tr.refills });
          continue;
        }
        this.t.set(key, { side, price: w.price, notional: w.notional, peak: w.notional, firstSeen: now, goneAt: 0, active: true, refills: 0 });
        if (this.primed) this.emit({ at: now, kind: 'appear', side, price: w.price, notional: w.notional, spoof: false, refills: 0 });
      }
      for (const [key, tr] of this.t) {
        if (tr.side !== side) continue;
        if (!tr.active) { if (now - tr.goneAt > WALL.refillMs * 3) this.t.delete(key); continue; }
        if (seen.has(tr.price)) continue;
        // outside the book we hold (a fresh REST snapshot is 500 levels deep): nothing can be said about it
        if (side === 'bid' ? tr.price < minBid : tr.price > maxAsk) { this.t.delete(key); continue; }
        const touched = side === 'bid' ? price <= tr.price * (1 + WALL.touchPct) : price >= tr.price * (1 - WALL.touchPct);
        tr.active = false; tr.goneAt = now;
        this.emit({ at: now, kind: touched ? 'eaten' : 'pull', side, price: tr.price, notional: tr.peak, spoof: !touched && now - tr.firstSeen < WALL.spoofMs, refills: tr.refills });
      }
    }
    this.primed = true;
  }
  private emit(e: FlowWallEvent): void { this.events.unshift(e); if (this.events.length > EVENTS_MAX) this.events.length = EVENTS_MAX; }

  walls(price: number, now: number, perSide = 3): FlowWall[] {
    const out: FlowWall[] = [];
    for (const side of ['bid', 'ask'] as const) {
      const rows = [...this.t.values()].filter((x) => x.side === side && x.active).sort((a, b) => b.notional - a.notional).slice(0, perSide);
      for (const x of rows) {
        const age = now - x.firstSeen;
        out.push({ side, price: x.price, notional: x.notional, dist: price > 0 ? x.price / price - 1 : 0, ageMs: age, refills: x.refills, state: x.refills > 0 ? 'refilled' : age < WALL.newMs ? 'new' : 'steady' });
      }
    }
    return out;
  }
}

/* ───────── large trades ───────── */

export const LARGE = { quantile: 0.99, sampleMs: 30 * MIN, minSample: 100, floorUsdt: 20_000, keepMs: 60 * MIN, cap: 40_000, nearPct: 0.015, recent: 8, cacheMs: 5_000 } as const;
interface Trade { t: number; p: number; q: number; m: boolean }
/**
 * Large = notional ≥ max(top 1 % of this symbol's own trade sizes over the last 30 minutes, $20,000 floor); the percentile
 * needs ≥ 100 trades first (until then no threshold). The floor keeps a tape of small prints from calling a few hundred USDT
 * "large". aggTrades of the same millisecond and the same taker side are one market order and are summed before comparing. Sums buy vs sell per window; large sells printed within 1.5 % of the
 * recent high (and large buys within 1.5 % of the recent low) are broken out.
 */
export class LargeTrades {
  private trades: Trade[] = [];
  private cut: { at: number; value: number | null; n: number } = { at: 0, value: null, n: 0 };
  add(t: number, price: number, quote: number, buyerMaker: boolean): void {
    if (!(quote > 0)) return;
    for (let i = this.trades.length - 1; i >= 0 && this.trades[i]!.t === t; i--) {
      const last = this.trades[i]!;
      if (last.m !== buyerMaker) continue;
      const n = last.q + quote;
      last.p = (last.p * last.q + price * quote) / n; last.q = n; this.cut.at = 0;
      return;
    }
    this.trades.push({ t, p: price, q: quote, m: buyerMaker });
    if (this.trades.length > LARGE.cap) this.trades.splice(0, this.trades.length - LARGE.cap);
  }
  prune(now: number): void {
    const min = now - LARGE.keepMs;
    let i = 0;
    while (i < this.trades.length && this.trades[i]!.t < min) i++;
    if (i) this.trades.splice(0, i);
  }
  threshold(now: number): { value: number | null; n: number } {
    if (now - this.cut.at < LARGE.cacheMs && this.cut.at) return this.cut;
    const from = now - LARGE.sampleMs;
    const q = this.trades.filter((x) => x.t >= from).map((x) => x.q).sort((a, b) => a - b);
    const pct = q.length >= LARGE.minSample ? q[Math.min(q.length - 1, Math.floor(q.length * LARGE.quantile))]! : null;
    const value = pct === null ? null : Math.max(pct, LARGE.floorUsdt);
    this.cut = { at: now, value, n: q.length };
    return this.cut;
  }
  summary(now: number, high: number | null, low: number | null): { threshold: number | null; sample: number; m5: FlowLargeWindow; m15: FlowLargeWindow; recent: FlowLargeTrade[] } {
    const { value, n } = this.threshold(now);
    const blank = (): FlowLargeWindow => ({ buy: 0, sell: 0, buyCount: 0, sellCount: 0, sellNearHigh: 0, buyNearLow: 0 });
    const m5 = blank(), m15 = blank(), recent: FlowLargeTrade[] = [];
    if (value === null) return { threshold: null, sample: n, m5, m15, recent };
    const hi = high ?? Math.max(0, ...this.trades.map((x) => x.p)), lo = low ?? Math.min(Infinity, ...this.trades.map((x) => x.p));
    for (let i = this.trades.length - 1; i >= 0; i--) {
      const x = this.trades[i]!, age = now - x.t;
      if (age > 15 * MIN) break;
      if (x.q < value) continue;
      const nearHigh = hi > 0 && x.p >= hi * (1 - LARGE.nearPct), nearLow = Number.isFinite(lo) && x.p <= lo * (1 + LARGE.nearPct);
      for (const w of age <= 5 * MIN ? [m5, m15] : [m15]) {
        if (x.m) { w.sell += x.q; w.sellCount++; if (nearHigh) w.sellNearHigh += x.q; } else { w.buy += x.q; w.buyCount++; if (nearLow) w.buyNearLow += x.q; }
      }
      if (recent.length < LARGE.recent) recent.push({ at: x.t, price: x.p, quote: x.q, side: x.m ? 'sell' : 'buy', nearHigh: x.m && nearHigh, nearLow: !x.m && nearLow });
    }
    return { threshold: value, sample: n, m5, m15, recent };
  }
}

/* ───────── funding crowding ───────── */

export const FUNDING = { crowded: 0.0003, stall: 0.005 } as const;
/**
 * Funding at or beyond ±0.03 % per 8 h says one side is crowded; `stalled` says the price has not paid that side: over the
 * last hour it moved ≤ 0.5 % in the crowded direction (long-crowded and flat/down, short-crowded and flat/up).
 */
export function fundingCrowding(rate: number | null, mark: number | null, index: number | null, priceChg1h: number | null): FlowFundingView {
  const side = rate === null ? null : rate >= FUNDING.crowded ? 'long' : rate <= -FUNDING.crowded ? 'short' : null;
  const stalled = side === null || priceChg1h === null ? false : side === 'long' ? priceChg1h <= FUNDING.stall : priceChg1h >= -FUNDING.stall;
  const premium = mark !== null && index !== null && index > 0 ? mark / index - 1 : null;
  return { rate, premium, side, stalled, priceChg1h };
}

/* ───────── target levels ───────── */

export interface Candle { t: number; o: number; h: number; l: number; c: number; q: number }
/** Pivot highs / lows: a bar whose high (low) is the extreme of the `k` bars on each side. */
export function swingPoints(c: readonly Candle[], k: number): { highs: number[]; lows: number[] } {
  const highs: number[] = [], lows: number[] = [];
  for (let i = k; i < c.length - k; i++) {
    let hi = true, lo = true;
    for (let j = i - k; j <= i + k && (hi || lo); j++) { if (c[j]!.h > c[i]!.h) hi = false; if (c[j]!.l < c[i]!.l) lo = false; }
    if (hi) highs.push(c[i]!.h);
    if (lo) lows.push(c[i]!.l);
  }
  return { highs, lows };
}
/** Merge prices within `pct` of each other into their mean (a level hit often is still one level). */
export function clusterLevels(prices: readonly number[], pct = 0.006): number[] {
  const out: number[][] = [];
  for (const p of [...prices].sort((a, b) => a - b)) {
    const g = out[out.length - 1];
    if (g && p <= g[g.length - 1]! * (1 + pct)) g.push(p); else out.push([p]);
  }
  return out.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
}
/**
 * High-volume nodes of a volume profile over `candles` (any span — feed it the daily history to include past cycles): log-spaced
 * price bins, each candle's quote volume spread across the bins it covers, a node = a local maximum at ≥ 1.5× the mean bin.
 */
export function volumeNodes(candles: readonly Candle[], bins = 80): { price: number; lo: number; hi: number; share: number }[] {
  if (candles.length < 5) return [];
  const min = Math.min(...candles.map((c) => c.l)), max = Math.max(...candles.map((c) => c.h));
  if (!(min > 0) || !(max > min)) return [];
  const step = Math.log(max / min) / bins, vol = new Array<number>(bins).fill(0);
  const idx = (p: number) => Math.min(bins - 1, Math.max(0, Math.floor(Math.log(p / min) / step)));
  for (const c of candles) {
    if (!(c.q > 0)) continue;
    const a = idx(Math.max(min, c.l)), b = idx(Math.min(max, c.h));
    for (let i = a; i <= b; i++) vol[i]! += c.q / (b - a + 1);
  }
  const total = vol.reduce((x, y) => x + y, 0), mean = total / bins;
  const out: { price: number; lo: number; hi: number; share: number }[] = [];
  for (let i = 0; i < bins; i++) {
    const v = vol[i]!;
    if (v < mean * 1.5 || v < (vol[i - 1] ?? 0) || v <= (vol[i + 1] ?? 0)) continue;
    const lo = min * Math.exp(step * i), hi = min * Math.exp(step * (i + 1));
    out.push({ price: Math.sqrt(lo * hi), lo, hi, share: total > 0 ? v / total : 0 });
  }
  return out;
}
export const R_MULTS = [1.5, 2, 3] as const;
/** 1.5R / 2R / 3R from the typed entry and stop: long when entry > stop, short when entry < stop; null for a missing or zero-risk plan. */
export function rTargets(entry: number | undefined, stop: number | undefined): { dir: 'long' | 'short'; entry: number; stop: number; risk: number; r: { mult: number; price: number }[] } | null {
  if (!entry || !stop || !(entry > 0) || !(stop > 0) || entry === stop) return null;
  const dir = entry > stop ? 'long' : 'short', risk = Math.abs(entry - stop), s = dir === 'long' ? 1 : -1;
  return { dir, entry, stop, risk, r: R_MULTS.map((mult) => ({ mult, price: entry + s * risk * mult })) };
}

export interface WeakInput {
  /** Taker net (USDT) of the 5분 and 1시간 windows. */ net5: number; net1h: number;
  /** OI change over 15 minutes (fraction) or null. */ oi15: number | null;
  /** Large trades of the last 15 minutes. */ large15: Pick<FlowLargeWindow, 'buy' | 'sell' | 'sellNearHigh' | 'buyNearLow'> | null;
}
/**
 * 플로우 약화 for a position of direction `dir`: (1) the 5분 net buying (selling for a short) fell below half the hour's
 * per-5분 pace, or turned against it; (2) OI fell ≥ 0.3 % in 15 minutes; (3) large sells printed near the high (large buys near
 * the low for a short), at least half the size of the large buys. Two or more → active → take part of the profit.
 */
export function flowWeakness(dir: 'long' | 'short', x: WeakInput): { score: number; active: boolean; signals: FlowWeakSignal[] } {
  const s = dir === 'long' ? 1 : -1, a = s * x.net5, b = s * x.net1h;
  const net = b > 0 ? a < (0.5 * b) / 12 : a <= 0;
  const oi = x.oi15 !== null && x.oi15 <= -0.003;
  const l = x.large15;
  const against = l ? (dir === 'long' ? l.sellNearHigh : l.buyNearLow) : 0, withDir = l ? (dir === 'long' ? l.buy : l.sell) : 0;
  const large = against > 0 && against >= 0.5 * withDir;
  const signals: FlowWeakSignal[] = [
    { key: 'net', label: dir === 'long' ? '순매수 감소' : '순매도 감소', on: net },
    { key: 'oi', label: 'OI 감소', on: oi },
    { key: 'large', label: dir === 'long' ? '고점 대형 매도' : '저점 대형 매수', on: large },
  ];
  const score = signals.filter((g) => g.on).length;
  return { score, active: score >= 2, signals };
}

export interface TargetInput {
  price: number | null; hourly: readonly Candle[]; daily: readonly Candle[]; entry?: number; stop?: number;
}
const NEAR = 4;
/** Level bands for the chart: swing highs above / lows below, volume nodes both sides, R targets beyond the entry. */
export function buildLevels(x: TargetInput): FlowTargetLevel[] {
  const px = x.price;
  if (px === null || !(px > 0)) return [];
  const out: FlowTargetLevel[] = [];
  const add = (kind: FlowTargetLevel['kind'], price: number, label: string, half: number, lo?: number, hi?: number) => {
    out.push({ id: `${kind}-${price.toPrecision(6)}`, price, lo: lo ?? price * (1 - half), hi: hi ?? price * (1 + half), kind, side: price >= px ? 'up' : 'down', label });
  };
  const sw1 = swingPoints(x.hourly, 5), sw2 = swingPoints(x.daily, 3);
  const highs = clusterLevels([...sw1.highs, ...sw2.highs]).filter((p) => p > px * 1.001).slice(0, NEAR);
  const lows = clusterLevels([...sw1.lows, ...sw2.lows]).filter((p) => p < px * 0.999).slice(-NEAR);
  for (const p of highs) add('swing', p, '이전 고점', 0.0015);
  for (const p of lows) add('swing', p, '이전 저점', 0.0015);
  const nodes = volumeNodes(x.daily.length >= 30 ? x.daily : x.hourly);
  const up = nodes.filter((n) => n.price > px).slice(0, 3), dn = nodes.filter((n) => n.price < px).slice(-3);
  for (const n of [...dn, ...up]) add('hvn', n.price, `거래량 집중 ${(n.share * 100).toFixed(1)}%`, 0, n.lo, n.hi);
  const plan = rTargets(x.entry, x.stop);
  if (plan) for (const r of plan.r) add('r', r.price, `${r.mult}R`, 0.0015);
  return out.sort((a, b) => b.price - a.price);
}
/** The partial-profit zone while the flow weakens: from the price to the nearest level ahead (or 1 % ahead when none). */
export function profitZone(dir: 'long' | 'short', price: number | null, levels: readonly FlowTargetLevel[], active: boolean): { lo: number; hi: number } | null {
  if (!active || price === null || !(price > 0)) return null;
  const ahead = dir === 'long' ? levels.filter((l) => l.price > price).sort((a, b) => a.price - b.price)[0] : levels.filter((l) => l.price < price).sort((a, b) => b.price - a.price)[0];
  const end = ahead ? ahead.price : price * (dir === 'long' ? 1.01 : 0.99);
  return { lo: Math.min(price, end), hi: Math.max(price, end) };
}
