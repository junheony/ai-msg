/**
 * 운전 뷰 (driver view) — what it would take to push the price, and where it is stacked against a move. Everything here is an
 * ESTIMATE ("추정") read off streams the page already holds (order book, 5-minute OI history, hourly candles, taker flow,
 * large trades): no new polling, no moving-average cross, no RSI. Pure functions; Runner.view() wires them up.
 */
import type { DistributionLevel, FlowDistributionView, FlowDriverView, FlowLargeWindow, FlowLiqCluster, FlowLiqView, FlowSweepSide, FlowSweepStep, FlowTargetLevel, FlowWindowView } from '../../shared/flow-types';
import { DRIVER_LABEL } from '../../shared/flow-types';
import type { Candle } from './flowTrace';

/* ───────── (a) cost to sweep ───────── */

export const SWEEP_PCTS = [0.02, 0.05] as const;

/** USDT of market orders that eats every visible resting order from the touch up to (asks) / down to (bids) `target`. `truncated` = the book we hold ends before `target`, so the sum is a floor. */
export function sweepCost(book: ReadonlyMap<number, number>, side: 'ask' | 'bid', target: number): { cost: number; truncated: boolean } {
  let cost = 0, reach = side === 'ask' ? 0 : Infinity;
  for (const [p, q] of book) {
    if (side === 'ask') { if (p <= target) cost += p * q; if (p > reach) reach = p; }
    else { if (p >= target) cost += p * q; if (p < reach) reach = p; }
  }
  const truncated = book.size === 0 || (side === 'ask' ? reach < target : reach > target);
  return { cost, truncated };
}

/** Minutes the taker pace needs to pay `cost`; null when the flow is not pushing that way. */
export const minutesToSweep = (cost: number | null, perMin: number): number | null => (cost !== null && cost >= 0 && perMin > 0 ? cost / perMin : null);

/** USDT/min of taker net in one direction over `spanMin`; 0 when the net runs the other way. */
export const pacePerMin = (net: number, spanMin: number, dir: 'buy' | 'sell'): number => Math.max(0, dir === 'buy' ? net : -net) / spanMin;

const fmtLevel = (p: number): string => (p >= 1000 ? p.toFixed(1) : p >= 10 ? p.toFixed(2) : p >= 1 ? p.toFixed(3) : p >= 0.01 ? p.toFixed(4) : p.toFixed(6));

export interface SweepInput {
  price: number; bids: ReadonlyMap<number, number>; asks: ReadonlyMap<number, number>;
  levels: readonly FlowTargetLevel[]; m5: FlowWindowView | null; m15: FlowWindowView | null;
}
function sweepSide(x: SweepInput, side: 'buy' | 'sell'): FlowSweepSide {
  const up = side === 'buy', book = up ? x.asks : x.bids;
  const pace = { m5: x.m5 ? pacePerMin(x.m5.net, 5, side) : 0, m15: x.m15 ? pacePerMin(x.m15.net, 15, side) : 0 };
  const targets: { key: FlowSweepStep['key']; label: string; price: number }[] = SWEEP_PCTS.map((d) => ({ key: d === 0.02 ? 'p2' : 'p5', label: `${up ? '+' : '-'}${d * 100}%`, price: x.price * (up ? 1 + d : 1 - d) }));
  // The next level in this direction: the nearest swing / volume-node / R band; its near edge is the first price a sweep touches.
  const near = x.levels.filter((l) => (up ? l.side === 'up' && l.lo > x.price : l.side === 'down' && l.hi < x.price));
  const next = near.sort((a, b) => (up ? a.lo - b.lo : b.hi - a.hi))[0];
  if (next) targets.push({ key: 'level', label: `${up ? '저항' : '지지'} ${fmtLevel(up ? next.lo : next.hi)}`, price: up ? next.lo : next.hi });
  const steps = targets.map((t): FlowSweepStep => {
    const s = book.size ? sweepCost(book, up ? 'ask' : 'bid', t.price) : null;
    const cost = s ? s.cost : null;
    return { key: t.key, label: t.label, price: t.price, dist: t.price / x.price - 1, cost, truncated: s ? s.truncated : true, minutes: { m5: minutesToSweep(cost, pace.m5), m15: minutesToSweep(cost, pace.m15) } };
  }).sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist));
  return { side, pace, steps };
}
export function sweepView(x: SweepInput): { up: FlowSweepSide; down: FlowSweepSide } | null {
  if (!(x.price > 0) || x.bids.size === 0 || x.asks.size === 0) return null;
  return { up: sweepSide(x, 'buy'), down: sweepSide(x, 'sell') };
}

/* ───────── (b) liquidation clusters ───────── */

/** Leverage mix assumed for fresh positions (share of new notional) — a guess, not data. */
export const LEVERAGE_MIX = [{ lev: 5, w: 0.2 }, { lev: 10, w: 0.4 }, { lev: 25, w: 0.3 }, { lev: 50, w: 0.1 }] as const;
/** An up-candle's new open interest is read as 65 % longs, a down-candle's as 35 %. */
export const LONG_SKEW = 0.65;
export const MAINT_MARGIN = 0.005;
export const LIQ_BIN = 0.005;
export const LIQ_RANGE = 0.3;
export const LIQ_BASIS = '최근 24시간 OI 증가분을 시간봉 방향으로 롱/숏에 나누고 5·10·25·50배 가정으로 청산가를 근사 — 이미 닿은 가격은 제외';

export const liqPrice = (entry: number, lev: number, side: 'long' | 'short'): number => (side === 'long' ? entry * (1 - 1 / lev + MAINT_MARGIN) : entry * (1 + 1 / lev - MAINT_MARGIN));

/** OI value at or before `t` (the newest 5-minute sample not after it). */
function oiAt(hist: readonly { t: number; v: number }[], t: number): number | null {
  let out: number | null = null;
  for (const h of hist) { if (h.t > t) break; out = h.v; }
  return out;
}

/**
 * Where leveraged positions opened in the last 24 h would be liquidated. Each hour's OI growth (in coins, so a rising price alone
 * adds nothing) is a tranche opened near the hour's typical price, split long / short by the candle's direction and by leverage;
 * a tranche whose liquidation price was traded through later is dropped. Tranches are binned 0.5 % wide; the biggest three per side are kept.
 */
export function liqClusters(hist: readonly { t: number; v: number }[], hourly: readonly Candle[], price: number, hours = 24): FlowLiqView | null {
  const cs = hourly.slice(-hours);
  if (!(price > 0) || cs.length < 3 || hist.length < 3) return null;
  const bins = new Map<string, { side: 'long' | 'short'; bin: number; notional: number }>();
  for (let k = 0; k < cs.length; k++) {
    const c = cs[k]!, a = oiAt(hist, c.t), b = oiAt(hist, c.t + 3_600_000);
    if (a === null || b === null || !(c.o > 0) || !(c.c > 0)) continue;
    const grown = b / c.c - a / c.o;
    if (!(grown > 0)) continue;
    const entry = (c.h + c.l + c.c) / 3, notional = grown * entry, longShare = c.c >= c.o ? LONG_SKEW : 1 - LONG_SKEW;
    for (const side of ['long', 'short'] as const) {
      const share = side === 'long' ? longShare : 1 - longShare;
      for (const { lev, w } of LEVERAGE_MIX) {
        const liq = liqPrice(entry, lev, side);
        if (side === 'long' ? liq >= price : liq <= price) continue; // already past the current price
        if (cs.slice(k + 1).some((n) => (side === 'long' ? n.l <= liq : n.h >= liq))) continue; // liquidated already
        const d = liq / price - 1;
        if (Math.abs(d) > LIQ_RANGE) continue;
        const bin = Math.floor(d / LIQ_BIN), key = `${side}${bin}`, e = bins.get(key);
        if (e) e.notional += notional * share * w; else bins.set(key, { side, bin, notional: notional * share * w });
      }
    }
  }
  const out = (side: 'long' | 'short'): FlowLiqCluster[] => [...bins.values()].filter((e) => e.side === side).sort((x, y) => y.notional - x.notional).slice(0, 3)
    .map((e) => { const lo = price * (1 + e.bin * LIQ_BIN), hi = price * (1 + (e.bin + 1) * LIQ_BIN); return { side, price: (lo + hi) / 2, lo, hi, dist: (lo + hi) / 2 / price - 1, notional: e.notional }; })
    .sort((x, y) => Math.abs(x.dist) - Math.abs(y.dist));
  const shorts = out('short'), longs = out('long');
  return shorts.length || longs.length ? { shorts, longs, basis: LIQ_BASIS } : null;
}

/* ───────── (c) distribution score ───────── */

/** Large sells near the local high at this share of all large flow count as full marks; a 5 % OI drop from its peak is full marks. */
export const DIST = { sellShareFull: 0.5, oiDropFull: 0.05, oiLookbackSamples: 72, minLarge: 50_000, watch: 30, high: 60 } as const;
export const distributionLevel = (score: number | null): DistributionLevel => (score === null ? 'unknown' : score >= DIST.high ? 'high' : score >= DIST.watch ? 'watch' : 'low');

/** Share of the large flow that was sold near the high, 0–1; null while the tape has no large trades to judge. */
export function largeSellScore(w: Pick<FlowLargeWindow, 'buy' | 'sell' | 'sellNearHigh'> | null): number | null {
  if (!w) return null;
  const total = w.buy + w.sell;
  return total < DIST.minLarge ? null : Math.min(1, w.sellNearHigh / total / DIST.sellShareFull);
}
/** OI fall from its peak over the last ~6 h (72 five-minute samples), 0–1. */
export function oiDropScore(hist: readonly { t: number; v: number }[], oiNow: number | null): number | null {
  const recent = hist.slice(-DIST.oiLookbackSamples).map((h) => h.v);
  if (oiNow === null || recent.length < 6) return null;
  const peak = Math.max(...recent, oiNow);
  return peak > 0 ? Math.min(1, Math.max(0, 1 - oiNow / peak) / DIST.oiDropFull) : null;
}
export function distributionScore(large15: Pick<FlowLargeWindow, 'buy' | 'sell' | 'sellNearHigh'> | null, hist: readonly { t: number; v: number }[], oiNow: number | null): FlowDistributionView {
  const largeSell = largeSellScore(large15), oiDrop = oiDropScore(hist, oiNow);
  // Both halves weigh the same; with only one readable the other counts as zero rather than being guessed.
  const score = largeSell === null && oiDrop === null ? null : Math.round(100 * (0.5 * (largeSell ?? 0) + 0.5 * (oiDrop ?? 0)));
  return { score, level: distributionLevel(score), parts: { largeSell, oiDrop } };
}

export interface DriverInput extends SweepInput {
  hist: readonly { t: number; v: number }[]; hourly: readonly Candle[]; oiNow: number | null; large15: Pick<FlowLargeWindow, 'buy' | 'sell' | 'sellNearHigh'> | null;
}
export function buildDriver(x: DriverInput | (Omit<DriverInput, 'price'> & { price: number | null })): FlowDriverView {
  const px = x.price !== null && x.price > 0 ? x.price : null;
  return {
    label: DRIVER_LABEL,
    sweep: px === null ? null : sweepView({ ...x, price: px }),
    liq: px === null ? null : liqClusters(x.hist, x.hourly, px),
    distribution: distributionScore(x.large15, x.hist, x.oiNow),
  };
}
