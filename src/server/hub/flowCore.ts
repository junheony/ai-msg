/**
 * 실시간 플로우 감시 core — pure, no I/O: taker-flow windows, the local order book and its ±1/2/5 % depth, level
 * crossings, the 5분 net-flow alert, the symbol-list config and the "heat" chips. hub/flowWatch.ts feeds it from the
 * public streams; everything here is unit-tested without a network.
 */
import { FLOW_MAX_SYMBOLS } from '../../shared/flow-types';
import type { FlowConfig, FlowDepthBand, FlowEventKind, FlowHeat, FlowSymbolCfg, FlowWindowView } from '../../shared/flow-types';

export const BUCKET_MS = 10_000;
const MINUTE = 60_000;
export const WINDOW_MS = { m1: MINUTE, m5: 5 * MINUTE, h1: 60 * MINUTE } as const;
const KEEP_MS = WINDOW_MS.h1 + 2 * MINUTE;

/* ───────── taker flow ───────── */

interface Bucket { b: number; s: number }
/**
 * Taker buy / sell USDT in 10 s buckets from two sources: live aggTrades (exact, but only since the stream opened) and 1m
 * klines (taker-buy quote volume, spread over the minute — covers before the stream and heals gaps). A minute takes the
 * larger of the two PER MINUTE, so the same trade is never counted twice and a late-joining stream is topped up by the klines.
 */
export class FlowAgg {
  private live = new Map<number, Bucket>();
  private kl = new Map<number, Bucket>();
  /** First live trade seen (ms), null before any. */
  liveSince: number | null = null;

  /** An aggTrade: `buyerMaker` true means the aggressor sold. */
  addTrade(t: number, quote: number, buyerMaker: boolean): void {
    if (!(quote > 0)) return;
    this.liveSince ??= t;
    const k = Math.floor(t / BUCKET_MS);
    const x = this.live.get(k) ?? { b: 0, s: 0 };
    if (buyerMaker) x.s += quote; else x.b += quote;
    this.live.set(k, x);
  }
  /** One 1m kline (`quote` = quote volume, `takerBuy` = taker-buy quote volume). `asOf` = when it was read (a still-open minute is spread only over the part elapsed). */
  setKline(openTime: number, quote: number, takerBuy: number, asOf: number): void {
    const per = MINUTE / BUCKET_MS;
    const ks: number[] = [];
    for (let i = 0; i < per; i++) { const k = Math.floor(openTime / BUCKET_MS) + i; if (k * BUCKET_MS < asOf) ks.push(k); }
    if (ks.length === 0) return;
    const buy = Math.max(0, takerBuy), sell = Math.max(0, quote - takerBuy);
    for (const k of ks) this.kl.set(k, { b: buy / ks.length, s: sell / ks.length });
  }
  window(now: number, ms: number): FlowWindowView {
    const last = Math.floor(now / BUCKET_MS), first = last - Math.round(ms / BUCKET_MS) + 1;
    const per = MINUTE / BUCKET_MS;
    // the source is chosen per MINUTE, not per bucket: a trade seen in one 10 s bucket of the live stream sits in all six
    // buckets of the kline spread, so a per-bucket max counted it twice (D2)
    const liveWins = new Map<number, boolean>();
    const useLive = (m: number): boolean => {
      let w = liveWins.get(m);
      if (w === undefined) {
        let lv = 0, kv = 0;
        for (let i = 0; i < per; i++) {
          const a = this.live.get(m * per + i), c = this.kl.get(m * per + i);
          if (a) lv += a.b + a.s;
          if (c) kv += c.b + c.s;
        }
        w = lv >= kv;
        liveWins.set(m, w);
      }
      return w;
    };
    let buy = 0, sell = 0;
    for (let k = first; k <= last; k++) {
      const x = (useLive(Math.floor(k / per)) ? this.live : this.kl).get(k);
      if (x) { buy += x.b; sell += x.s; }
    }
    return { buy, sell, net: buy - sell };
  }
  prune(now: number): void {
    const min = Math.floor((now - KEEP_MS) / BUCKET_MS);
    for (const m of [this.live, this.kl]) for (const k of m.keys()) if (k < min) m.delete(k);
  }
}

/* ───────── sparkline ───────── */

/** Minutes of closes kept (the 1h OI-vs-price window reaches back over an hour plus the 5-minute grain of the OI history). */
const SPARK_KEEP_MIN = 130;
/** One close per minute; the minutes without a trade repeat the last close. */
export class Spark {
  private closes = new Map<number, number>();
  set(minuteOpen: number, close: number): void { this.closes.set(Math.floor(minuteOpen / MINUTE), close); }
  tick(t: number, price: number): void { this.closes.set(Math.floor(t / MINUTE), price); }
  points(now: number, n = 60): number[] {
    const last = Math.floor(now / MINUTE), out: number[] = [];
    let carry: number | null = null;
    for (const k of [...this.closes.keys()].filter((k) => k < last - n).sort((a, b) => a - b)) carry = this.closes.get(k)!;
    for (let k = last - n + 1; k <= last; k++) { const v = this.closes.get(k); if (v !== undefined) carry = v; if (carry !== null) out.push(carry); }
    for (const k of this.closes.keys()) if (k < last - Math.max(n, SPARK_KEEP_MIN) - 5) this.closes.delete(k);
    return out;
  }
  /** The close of the minute containing `t` (the last known one before it when that minute had no trade); null before the first. */
  at(t: number): number | null {
    const k = Math.floor(t / MINUTE);
    let best: number | null = null, bk = -Infinity;
    for (const [m, v] of this.closes) if (m <= k && m > bk) { bk = m; best = v; }
    return best !== null && k - bk <= 15 ? best : null;
  }
}

/* ───────── order book ───────── */

export type DiffResult = 'ok' | 'stale' | 'gap';
export interface DepthDiff { U: number; u: number; pu: number; b: [string, string][]; a: [string, string][] }
/** A local book kept from a REST snapshot plus the diff stream (Binance's documented sync: drop u < lastUpdateId, first event spans it, then pu === previous u). */
export class Book {
  bids = new Map<number, number>();
  asks = new Map<number, number>();
  private lastUpdateId: number | null = null;
  private prevU: number | null = null;
  synced = false;

  applySnapshot(s: { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] }): void {
    this.bids.clear(); this.asks.clear();
    this.put(this.bids, s.bids); this.put(this.asks, s.asks);
    this.lastUpdateId = s.lastUpdateId; this.prevU = null; this.synced = false;
  }
  private put(side: Map<number, number>, rows: [string, string][]): void {
    for (const [p, q] of rows) { const pr = Number(p), qt = Number(q); if (!Number.isFinite(pr) || !Number.isFinite(qt)) continue; if (qt === 0) side.delete(pr); else side.set(pr, qt); }
  }
  applyDiff(d: DepthDiff): DiffResult {
    if (this.lastUpdateId === null) return 'stale';
    if (!this.synced) {
      if (d.u < this.lastUpdateId) return 'stale';
      if (d.U > this.lastUpdateId) return 'gap';
      this.synced = true;
    } else if (d.pu !== this.prevU) { this.synced = false; return 'gap'; }
    this.put(this.bids, d.b); this.put(this.asks, d.a); this.prevU = d.u;
    return 'ok';
  }
  get ready(): boolean { return this.lastUpdateId !== null && this.bids.size > 0 && this.asks.size > 0; }
}

export const DEPTH_PCTS = [0.01, 0.02, 0.05] as const;
/** Resting size within ±pct of `price`: bids in [price·(1−pct), price], asks in [price, price·(1+pct)]. */
export function depthBands(book: Pick<Book, 'bids' | 'asks'>, price: number): FlowDepthBand[] {
  let minBid = Infinity, maxAsk = 0;
  for (const p of book.bids.keys()) if (p < minBid) minBid = p;
  for (const p of book.asks.keys()) if (p > maxAsk) maxAsk = p;
  return DEPTH_PCTS.map((pct) => {
    const lo = price * (1 - pct), hi = price * (1 + pct);
    let bid = 0, ask = 0, bidQty = 0, askQty = 0;
    for (const [p, q] of book.bids) if (p >= lo) { bid += p * q; bidQty += q; }
    for (const [p, q] of book.asks) if (p <= hi) { ask += p * q; askQty += q; }
    return { pct, bid, ask, bidQty, askQty, truncated: minBid > lo || maxAsk < hi };
  });
}

/* ───────── levels and alerts ───────── */

/** Levels crossed by a move prev → next, in travel order. Up: prev < L ≤ next; down: next < L ≤ prev. */
export function levelCrossings(prev: number, next: number, levels: readonly number[]): { level: number; dir: 'up' | 'down' }[] {
  if (!(prev > 0) || !(next > 0) || prev === next) return [];
  const hit: { level: number; dir: 'up' | 'down' }[] = [];
  for (const L of levels) {
    if (prev < L && next >= L) hit.push({ level: L, dir: 'up' });
    else if (next < L && prev >= L) hit.push({ level: L, dir: 'down' });
  }
  return hit.sort((a, b) => (next > prev ? a.level - b.level : b.level - a.level));
}
export const crossingKind = (dir: 'up' | 'down'): FlowEventKind => (dir === 'up' ? 'breakout' : 'breakdown');

export interface FlowAlertState { over: 0 | 1 | -1; firedAt: number }
export const FLOW_ALERT_COOLDOWN_MS = 5 * MINUTE;
/**
 * |5분 순매수| ≥ threshold fires once on entering the zone (again at once if the side flips); it re-arms when the net drops
 * under 80 % of the threshold, and a re-fire on the same side waits out the cooldown.
 */
export function flowAlertStep(st: FlowAlertState, net5m: number, threshold: number, now: number, cooldownMs = FLOW_ALERT_COOLDOWN_MS): { state: FlowAlertState; fire: 'flow-buy' | 'flow-sell' | null } {
  if (!(threshold > 0)) return { state: st, fire: null };
  const side: 0 | 1 | -1 = net5m >= threshold ? 1 : net5m <= -threshold ? -1 : 0;
  if (side === 0) return { state: Math.abs(net5m) < threshold * 0.8 && st.over !== 0 ? { over: 0, firedAt: st.firedAt } : st, fire: null };
  if (st.over === side) return { state: st, fire: null };
  if (st.over === 0 && now - st.firedAt < cooldownMs && st.firedAt > 0) return { state: st, fire: null };
  return { state: { over: side, firedAt: now }, fire: side === 1 ? 'flow-buy' : 'flow-sell' };
}

/* ───────── context chips ───────── */

export const HEAT = { oi1h: 0.05, oi24h: 0.25, funding: 0.0005, thinDepth1: 100_000 } as const;
/** Quiet context for 과열 / 레버리지: OI jumped, funding is high, the book within 1 % is thin. Plain numbers, no alarm wording. */
export function heatChips(x: { oi1h: number | null; oi24h: number | null; funding: number | null; depth1: { bid: number; ask: number } | null }): FlowHeat[] {
  const out: FlowHeat[] = [];
  const pct = (v: number, d = 1) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%`;
  if (x.oi1h !== null && x.oi1h >= HEAT.oi1h) out.push({ key: 'oi', label: `OI 1시간 ${pct(x.oi1h)}` });
  else if (x.oi24h !== null && x.oi24h >= HEAT.oi24h) out.push({ key: 'oi', label: `OI 24시간 ${pct(x.oi24h)}` });
  if (x.funding !== null && Math.abs(x.funding) >= HEAT.funding) out.push({ key: 'funding', label: `펀딩 ${pct(x.funding, 3)}` });
  if (x.depth1 && Math.min(x.depth1.bid, x.depth1.ask) < HEAT.thinDepth1) out.push({ key: 'depth', label: '±1% 호가 얇음' });
  return out;
}

/** Change of `now` against the value `ms` ago in a time-ordered history [{t, v}] (null when the history does not reach back). */
export function changeOver(hist: readonly { t: number; v: number }[], nowV: number, nowT: number, ms: number): number | null {
  if (!(nowV > 0) || hist.length === 0) return null;
  const target = nowT - ms;
  let ref: { t: number; v: number } | null = null;
  for (const h of hist) if (h.t <= target) ref = h;
  if (!ref || target - ref.t > ms * 0.2 + 10 * MINUTE || !(ref.v > 0)) return null;
  return nowV / ref.v - 1;
}

/* ───────── config ───────── */

export const DEFAULT_FLOW_CONFIG: FlowConfig = {
  v: 1,
  symbols: [{ symbol: 'ARIAUSDT', up: [0.29, 0.3, 0.3125, 0.33], down: [0.27, 0.255, 0.245], flowThreshold: 1_000_000 }],
};
export const MAX_FLOW_SYMBOLS = FLOW_MAX_SYMBOLS;
const MAX_LEVELS = 12;
export class FlowConfigError extends Error {}
const SYMBOL_RE = /^[A-Z0-9]{2,20}USDT$/;

function levelsOf(v: unknown, what: string): number[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_LEVELS) throw new FlowConfigError(`${what} 레벨은 ${MAX_LEVELS}개까지예요`);
  const out = v.map((x) => (typeof x === 'string' ? Number(x) : x));
  if (!out.every((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0 && x < 1e9)) throw new FlowConfigError(`${what} 레벨은 0보다 큰 숫자여야 해요`);
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Validates a posted config (symbols upper-cased, de-duplicated; levels sorted); throws FlowConfigError in plain Korean. */
export function parseFlowConfig(body: unknown): FlowConfig {
  const rows = (body as { symbols?: unknown } | null)?.symbols;
  if (!Array.isArray(rows)) throw new FlowConfigError('심볼 목록이 필요해요');
  if (rows.length === 0) throw new FlowConfigError('심볼은 하나 이상 있어야 해요');
  if (rows.length > MAX_FLOW_SYMBOLS) throw new FlowConfigError(`심볼은 ${MAX_FLOW_SYMBOLS}개까지 볼 수 있어요`);
  const seen = new Set<string>(), symbols: FlowSymbolCfg[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const sym = typeof r?.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
    const symbol = /^[A-Z0-9]{2,20}$/.test(sym) && !sym.endsWith('USDT') ? `${sym}USDT` : sym;
    if (!SYMBOL_RE.test(symbol)) throw new FlowConfigError(`심볼 형식이 맞지 않아요: ${String(r?.symbol ?? '').slice(0, 24)}`);
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    const th = typeof r.flowThreshold === 'string' ? Number(r.flowThreshold) : r.flowThreshold;
    if (typeof th !== 'number' || !Number.isFinite(th) || th < 0 || th > 1e12) throw new FlowConfigError('플로우 알림 기준은 0 이상의 숫자예요');
    const px = (v: unknown, what: string): number | undefined => {
      if (v === undefined || v === null || v === '') return undefined;
      const n = typeof v === 'string' ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n >= 1e9) throw new FlowConfigError(`${what}은 0보다 큰 숫자여야 해요`);
      return n;
    };
    const entry = px(r.entry, '진입가'), stop = px(r.stop, '손절가');
    if (entry !== undefined && stop !== undefined && entry === stop) throw new FlowConfigError('진입가와 손절가가 같아요');
    symbols.push({ symbol, up: levelsOf(r.up, '위'), down: levelsOf(r.down, '아래'), flowThreshold: th, ...(entry !== undefined ? { entry } : {}), ...(stop !== undefined ? { stop } : {}) });
  }
  return { v: 1, symbols };
}
