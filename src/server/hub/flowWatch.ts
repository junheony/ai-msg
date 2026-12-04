/**
 * 실시간 플로우 감시 service: for each watched symbol one public WebSocket (aggTrade + markPrice@1s + depth@500ms) through
 * the binance-ip-split pool's remote hosts (AWS → 맥미니; never this box), topped up by a few cheap REST reads through
 * the same pool (1m klines for the taker-flow backfill, open interest + its 5m history, one depth snapshot). When no
 * stream is open the symbol falls back to a 5 s poll of premiumIndex + klines. Streams run only while someone asks
 * (`snapshot()` touches them) and close after IDLE_MS of nobody — there is no background job. Read-only: no key, no order.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { logFlowEvent } from './signalPolicy';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { readProposals } from './proposals';
import type { FlowConfig, FlowEvent, FlowFeed, FlowSnapshot, FlowSpotView, FlowSymbolCfg, FlowSymbolView, FlowTargetsView, FlowUniverseView } from '../../shared/flow-types';
import { FAPI_HOST, HOST_KO, SPOT_HOST, PoolBusyError, type BinancePool, type StreamEvent, type StreamHandle } from './binancePool';
import { Book, changeOver, crossingKind, DEFAULT_FLOW_CONFIG, depthBands, FlowAgg, flowAlertStep, FlowConfigError, type FlowAlertState, heatChips, levelCrossings, parseFlowConfig, Spark, WINDOW_MS } from './flowCore';
import { buildDriver } from './flowDriver';
import { buildLevels, type Candle, flowWeakness, fundingCrowding, LargeTrades, oiPriceRows, profitZone, rTargets, spotCandidates, spotFlag, WallTracker } from './flowTrace';

export const FLOW_PATH = '/api/hub/flow';
export const IDLE_MS = 5 * 60_000;
const EVENTS_KEEP = 40;
const POLL_MS = 5_000, OI_MS = 30_000, HIST_MS = 5 * 60_000, KLINE_MS = 5 * 60_000, SNAP_GAP_MS = 30_000, POLL_AFTER_MS = 15_000;
const FAST_MS = 20_000, SPOT_MS = 60_000, HOURLY_MS = 5 * 60_000, DAILY_MS = 60 * 60_000, WALL_MS = 1_000, UNIVERSE_MS = 10 * 60_000;
const HOUR = 3_600_000;
const spotApi = (p: string, q: Record<string, string | number>): string => `https://${SPOT_HOST}${p}?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}`;
/** Binance kline rows → candles (quote volume = field 7). */
const candlesOf = (rows: unknown): Candle[] => (Array.isArray(rows) ? (rows as unknown[][]).flatMap((r) => {
  const t = num(r[0]), o = num(r[1]), h = num(r[2]), l = num(r[3]), c = num(r[4]), q = num(r[7]);
  return t !== null && o !== null && h !== null && l !== null && c !== null ? [{ t, o, h, l, c, q: q ?? 0 }] : [];
}) : []);
const api = (p: string, q: Record<string, string | number>): string => `https://${FAPI_HOST}${p}?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}`;
const num = (v: unknown): number | null => { const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };

export class FlowBusyError extends Error {}

export interface FlowService {
  snapshot(): Promise<FlowSnapshot>;
  /** Every symbol on the 크라임 감시 universe (all equal, alphabetical) with its 24h turnover when known — the picker's list. */
  universe(): Promise<FlowUniverseView>;
  config(): Promise<FlowConfig>;
  setConfig(body: unknown): Promise<FlowConfig>;
  stop(): void;
}
export interface FlowDeps {
  pool: BinancePool; /** Where the symbol list and levels live (JSON). */ file: string; csrf: string;
  /** `predictions.jsonl` (append-only, read-only here): the frozen proposals the 플로우 탭 shows as cards. */ proposalsFile?: string;
  /** The universe scanner's `entry-universe.json` (read-only); none = the picker has no list. */ universeFile?: string;
  now?: () => number; idleMs?: number;
}

/** One symbol's live state and its feeds. */
class Runner {
  agg = new FlowAgg(); spark = new Spark(); book = new Book();
  large = new LargeTrades(); walls = new WallTracker(); spotAgg = new FlowAgg();
  price: number | null = null; priceAt: number | null = null; mark: number | null = null; index: number | null = null;
  hourly: Candle[] = []; m15: Candle[] = []; m5: Candle[] = []; m1: Candle[] = []; daily: Candle[] = []; targetsAt: number | null = null;
  spotState: FlowSpotView['state'] = 'loading'; spotSymbol: string | null = null; private spotTry = 0; private wallAt = 0;
  fundingRate: number | null = null; fundingNext: number | null = null;
  /** OI in USDT (shown) and in contracts (coins) — changes and ratios use the coins, so a price move alone is not an OI move (D3). */
  oiValue: number | null = null; oiQty: number | null = null; oiHist: { t: number; v: number }[] = []; oiHistQty: { t: number; v: number }[] = [];
  depthAt: number | null = null;
  events: FlowEvent[] = [];
  private alert: FlowAlertState = { over: 0, firedAt: 0 };
  private firedAt = new Map<string, number>();
  private streams: StreamHandle[] = [];
  private streamState: StreamEvent = { state: 'connecting', host: null, error: null };
  private timers: ReturnType<typeof setTimeout>[] = [];
  private since = 0; private streamBadSince = 0;
  private snapAt = 0; private snapBusy = false; private pending: unknown[] = [];
  private stopped = true;

  constructor(public cfg: FlowSymbolCfg, private pool: BinancePool, private now: () => number) {}

  get host(): string | null { return this.streamState.state === 'open' && this.streamState.host ? HOST_KO[this.streamState.host] : null; }
  get feed(): FlowFeed {
    if (this.stopped) return 'connecting';
    if (this.streamState.state === 'open') return 'ws';
    return this.price !== null && this.now() - (this.priceAt ?? 0) < 20_000 ? 'poll' : this.streamBadSince && this.now() - this.streamBadSince > POLL_AFTER_MS ? 'down' : 'connecting';
  }
  get feedNote(): string | null { return this.streamState.state === 'open' ? null : this.streamState.error; }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false; this.since = this.now(); this.streamBadSince = 0;
    this.agg = new FlowAgg(); this.book = new Book(); this.pending = []; this.snapAt = 0;
    this.large = new LargeTrades(); this.walls = new WallTracker(); this.spotAgg = new FlowAgg(); this.spotState = 'loading'; this.spotSymbol = null; this.spotTry = 0;
    const s = this.cfg.symbol.toLowerCase();
    // Binance wants trades / mark price on /market and the diff book on /public: two sockets per symbol.
    this.streams = [
      this.pool.openStream([`${s}@aggTrade`, `${s}@markPrice@1s`], (m) => this.onMessage(m), (e) => this.onState(e)),
      this.pool.openStream([`${s}@depth@500ms`], (m) => this.onMessage(m), (e) => this.onBookState(e)),
    ];
    for (const f of [() => this.klines(), () => this.oi(), () => this.oiHistory(), () => this.targetKlines(true), () => this.fastKlines(), () => this.spotKlines()]) void f().catch(() => undefined); // a failed first read is retried by its timer
    this.every(OI_MS, () => this.oi()); this.every(HIST_MS, () => this.oiHistory()); this.every(KLINE_MS, () => this.klines());
    this.every(HOURLY_MS, () => this.targetKlines(false)); this.every(DAILY_MS, () => this.targetKlines(true)); this.every(SPOT_MS, () => this.spotKlines()); this.every(FAST_MS, () => this.fastKlines());
    this.every(POLL_MS, () => this.poll());
  }
  stop(): void {
    this.stopped = true; for (const h of this.streams) h.close();
    this.streams = [];
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
  private every(ms: number, fn: () => Promise<void>): void {
    const tick = () => { if (this.stopped) return; void fn().catch(() => undefined).finally(() => { if (!this.stopped) this.timers.push(setTimeout(tick, ms)); }); };
    this.timers.push(setTimeout(tick, ms));
  }
  private onState(e: StreamEvent): void {
    this.streamState = e;
    if (e.state === 'open') this.streamBadSince = 0; else this.streamBadSince ||= this.now();
  }
  /** A new book socket starts a new diff sequence: forget the book and re-sync from a snapshot. */
  private onBookState(e: StreamEvent): void {
    if (e.state === 'open') { this.book = new Book(); this.pending = []; this.snapAt = 0; }
  }

  /* ── stream frames ── */
  private onMessage(m: unknown): void {
    const d = (m as { data?: Record<string, unknown> } | null)?.data;
    if (!d) return;
    if (d.e === 'aggTrade') {
      const p = num(d.p), q = num(d.q), t = num(d.T);
      if (p === null || q === null || t === null) return;
      this.agg.addTrade(t, p * q, d.m === true);
      this.large.add(t, p, p * q, d.m === true);
      this.setPrice(p, t);
    } else if (d.e === 'markPriceUpdate') {
      this.mark = num(d.p) ?? this.mark; this.fundingRate = num(d.r) ?? this.fundingRate; this.fundingNext = num(d.T) ?? this.fundingNext; this.index = num(d.i) ?? this.index;
      if (this.price === null) this.setPrice(this.mark, this.now());
    } else if (d.e === 'depthUpdate') this.onDepth(d);
  }
  private setPrice(p: number | null, t: number): void {
    if (p === null || !(p > 0)) return;
    const prev = this.price;
    this.price = p; this.priceAt = this.now(); this.spark.tick(t, p);
    if (prev !== null) for (const c of levelCrossings(prev, p, [...this.cfg.up, ...this.cfg.down])) {
      const key = `${c.dir}:${c.level}`, last = this.firedAt.get(key) ?? 0;
      if (this.now() - last < 30_000) continue; // a price chattering on a level is one event, not twenty
      this.firedAt.set(key, this.now());
      this.push({ at: this.now(), kind: crossingKind(c.dir), symbol: this.cfg.symbol, level: c.level, price: p, net: null });
    }
    const net5 = this.agg.window(this.now(), WINDOW_MS.m5).net;
    const a = flowAlertStep(this.alert, net5, this.cfg.flowThreshold, this.now());
    this.alert = a.state;
    if (a.fire) this.push({ at: this.now(), kind: a.fire, symbol: this.cfg.symbol, level: this.cfg.flowThreshold, price: p, net: net5 });
  }
  private push(e: FlowEvent): void { logFlowEvent(e); this.events.unshift(e); if (this.events.length > EVENTS_KEEP) this.events.length = EVENTS_KEEP; }

  private onDepth(d: Record<string, unknown>): void {
    const diff = { U: Number(d.U), u: Number(d.u), pu: Number(d.pu), b: (d.b ?? []) as [string, string][], a: (d.a ?? []) as [string, string][] };
    if (!Number.isFinite(diff.U) || !Number.isFinite(diff.u)) return;
    if (this.snapBusy || !this.book.ready) {
      if (this.pending.length < 400) this.pending.push(diff);
      if (!this.snapBusy) void this.snapshotBook();
      return;
    }
    if (this.book.applyDiff(diff) === 'gap') { this.pending = [diff]; void this.snapshotBook(); } else { this.depthAt = this.now(); this.trackWalls(); }
  }
  /** At most once a second, and only on a synced book: appear / pull / refill / eaten for the big resting orders. */
  private trackWalls(): void {
    const t = this.now(), px = this.price ?? this.mark;
    if (px === null || !this.book.ready || !this.book.synced || t - this.wallAt < WALL_MS) return;
    this.wallAt = t;
    this.walls.update(this.book.bids, this.book.asks, px, t);
  }
  /** One REST depth snapshot (weight 10), then the diffs that arrived meanwhile are replayed; at most one per 30 s. */
  private async snapshotBook(): Promise<void> {
    if (this.snapBusy || this.stopped) return;
    const wait = this.snapAt + SNAP_GAP_MS - this.now();
    this.snapBusy = true;
    try {
      // not in this.timers: stop() must not cancel it, or this promise never settles and snapBusy stays true for good
      if (wait > 0) await new Promise((r) => { setTimeout(r, wait).unref?.(); });
      if (this.stopped) return;
      this.snapAt = this.now();
      const j = await this.pool.getJson(api('/fapi/v1/depth', { symbol: this.cfg.symbol, limit: 500 })) as { lastUpdateId?: number; bids?: [string, string][]; asks?: [string, string][] };
      if (typeof j?.lastUpdateId !== 'number' || !j.bids || !j.asks) return;
      this.book.applySnapshot({ lastUpdateId: j.lastUpdateId, bids: j.bids, asks: j.asks });
      const queued = this.pending as Parameters<Book['applyDiff']>[0][]; this.pending = [];
      for (const q of queued) if (this.book.applyDiff(q) === 'gap') { this.book = new Book(); break; }
      this.depthAt = this.now();
      this.trackWalls();
    } catch { /* the next diff asks again */ }
    finally { this.snapBusy = false; }
  }

  /* ── REST ── */
  private async klines(): Promise<void> {
    const rows = await this.pool.getJson(api('/fapi/v1/klines', { symbol: this.cfg.symbol, interval: '1m', limit: 120 })) as unknown[][];
    if (!Array.isArray(rows)) return;
    const asOf = this.now();
    for (const r of rows) {
      const open = num(r[0]), close = num(r[4]), quote = num(r[7]), taker = num(r[10]);
      if (open === null || close === null) continue;
      this.spark.set(open, close);
      if (quote !== null && taker !== null) this.agg.setKline(open, quote, taker, asOf);
    }
    const last = rows[rows.length - 1];
    if (this.price === null && last) this.setPrice(num(last[4]), asOf);
  }
  private async oi(): Promise<void> {
    const j = await this.pool.getJson(api('/fapi/v1/openInterest', { symbol: this.cfg.symbol })) as { openInterest?: string };
    const q = num(j?.openInterest), px = this.mark ?? this.price;
    if (q !== null) this.oiQty = q;
    if (q !== null && px !== null) this.oiValue = q * px;
  }
  private async oiHistory(): Promise<void> {
    const rows = await this.pool.getJson(api('/futures/data/openInterestHist', { symbol: this.cfg.symbol, period: '5m', limit: 300 })) as { sumOpenInterest?: string; sumOpenInterestValue?: string; timestamp?: number }[];
    if (!Array.isArray(rows)) return;
    const h = rows.flatMap((r) => { const v = num(r.sumOpenInterestValue), t = num(r.timestamp); return v !== null && t !== null ? [{ t, v }] : []; }).sort((a, b) => a.t - b.t);
    const hq = rows.flatMap((r) => { const v = num(r.sumOpenInterest), t = num(r.timestamp); return v !== null && t !== null ? [{ t, v }] : []; }).sort((a, b) => a.t - b.t);
    if (h.length) { this.oiHist = h; this.oiHistQty = hq; }
    if (this.oiQty === null && hq.length) this.oiQty = hq[hq.length - 1]!.v;
    if (this.oiValue === null && h.length) this.oiValue = h[h.length - 1]!.v;
  }
  /** 1h candles (swings; every 5 min), 15m candles (the chart's default view) and 1d candles (swings + volume profile across past cycles; hourly). Weight 2 each. */
  private async targetKlines(withDaily: boolean): Promise<void> {
    const reads: Promise<void>[] = [this.pool.getJson(api('/fapi/v1/klines', { symbol: this.cfg.symbol, interval: '1h', limit: 499 })).then((r) => { const c = candlesOf(r); if (c.length) this.hourly = c; }),
      this.pool.getJson(api('/fapi/v1/klines', { symbol: this.cfg.symbol, interval: '15m', limit: 192 })).then((r) => { const c = candlesOf(r); if (c.length) this.m15 = c; })];
    if (withDaily || this.daily.length === 0) reads.push(this.pool.getJson(api('/fapi/v1/klines', { symbol: this.cfg.symbol, interval: '1d', limit: 499 })).then((r) => { const c = candlesOf(r); if (c.length) this.daily = c; }));
    await Promise.all(reads);
    this.targetsAt = this.now();
  }
  /** 1m (5 h) and 5m (24 h) candles for the chart's 주기 switch, every 20 s so the last bar moves. Weight 2 each. */
  private async fastKlines(): Promise<void> {
    await Promise.all([
      this.pool.getJson(api('/fapi/v1/klines', { symbol: this.cfg.symbol, interval: '1m', limit: 300 })).then((r) => { const c = candlesOf(r); if (c.length) this.m1 = c; }),
      this.pool.getJson(api('/fapi/v1/klines', { symbol: this.cfg.symbol, interval: '5m', limit: 288 })).then((r) => { const c = candlesOf(r); if (c.length) this.m5 = c; }),
    ]);
  }
  /** Spot 1m klines through the pool's remote hosts (one read a minute): the same taker-buy formula. A 400 means no such spot market → next name, then n/a. */
  private async spotKlines(): Promise<void> {
    if (this.spotState === 'none') return;
    const cands = spotCandidates(this.cfg.symbol);
    const sym = this.spotSymbol ?? cands[this.spotTry];
    if (!sym) { this.spotState = 'none'; return; }
    let rows: unknown;
    try { rows = await this.pool.getJson(spotApi('/api/v3/klines', { symbol: sym, interval: '1m', limit: 20 })); }
    catch (e) {
      if (/HTTP 400/.test(e instanceof Error ? e.message : '') && !this.spotSymbol) { this.spotTry += 1; if (this.spotTry >= cands.length) this.spotState = 'none'; else await this.spotKlines(); return; }
      if (this.spotState !== 'ok') this.spotState = 'error';
      throw e;
    }
    if (!Array.isArray(rows)) return;
    const asOf = this.now();
    for (const r of rows as unknown[][]) {
      const open = num(r[0]), quote = num(r[7]), taker = num(r[10]);
      if (open !== null && quote !== null && taker !== null) this.spotAgg.setKline(open, quote, taker, asOf);
    }
    this.spotSymbol = sym; this.spotState = 'ok';
  }
  /** No stream for a while → the price, mark, funding and flow come from two cheap reads every 5 s (and the book from a snapshot every 30 s). */
  private async poll(): Promise<void> {
    if (this.streamState.state === 'open' || !this.streamBadSince || this.now() - this.streamBadSince < POLL_AFTER_MS) return;
    const [pi] = await Promise.all([
      this.pool.getJson(api('/fapi/v1/premiumIndex', { symbol: this.cfg.symbol })) as Promise<{ markPrice?: string; lastFundingRate?: string; nextFundingTime?: number }>,
      this.klines(),
    ]);
    this.mark = num(pi?.markPrice) ?? this.mark; this.fundingRate = num(pi?.lastFundingRate) ?? this.fundingRate; this.fundingNext = num(pi?.nextFundingTime) ?? this.fundingNext;
    if (this.now() - this.snapAt >= SNAP_GAP_MS && !this.snapBusy) { this.book = new Book(); void this.snapshotBook(); }
  }

  private spotView(now: number): FlowSpotView {
    const fut = { m5: this.agg.window(now, WINDOW_MS.m5), m15: this.agg.window(now, 15 * 60_000) };
    const ok = this.spotState === 'ok';
    const spot = ok ? { m5: this.spotAgg.window(now, WINDOW_MS.m5), m15: this.spotAgg.window(now, 15 * 60_000) } : null;
    return { state: this.spotState, spotSymbol: this.spotSymbol, fut, spot, flag: spotFlag(fut.m5, spot?.m5 ?? null), alpha: 'n/a' };
  }
  private targetsView(now: number, px: number | null, oi15: number | null, large15: ReturnType<LargeTrades['summary']>['m15'] | null): FlowTargetsView {
    const plan = rTargets(this.cfg.entry, this.cfg.stop);
    const dir = plan?.dir ?? 'long';
    const levels = buildLevels({ price: px, hourly: this.hourly, daily: this.daily, ...(this.cfg.entry !== undefined ? { entry: this.cfg.entry } : {}), ...(this.cfg.stop !== undefined ? { stop: this.cfg.stop } : {}) });
    const w = flowWeakness(dir, { net5: this.agg.window(now, WINDOW_MS.m5).net, net1h: this.agg.window(now, WINDOW_MS.h1).net, oi15, large15 });
    return {
      candles: this.hourly.slice(-96).map((c) => [c.t, c.o, c.h, c.l, c.c]),
      candles15: this.m15.slice(-192).map((c) => [c.t, c.o, c.h, c.l, c.c]),
      candles5: this.m5.map((c) => [c.t, c.o, c.h, c.l, c.c]),
      candles1: this.m1.map((c) => [c.t, c.o, c.h, c.l, c.c]),
      levels, plan, weakness: { dir, ...w }, zone: profitZone(dir, px, levels, w.active), asOf: this.targetsAt,
    };
  }

  view(): FlowSymbolView {
    const now = this.now(), px = this.price ?? this.mark;
    const live = !this.stopped && this.price !== null;
    const bands = px !== null && this.book.ready ? depthBands(this.book, px) : null;
    const oiNow = this.oiValue, oiQ = this.oiQty;
    const c1 = oiQ === null ? null : changeOver(this.oiHistQty, oiQ, now, HOUR), c24 = oiQ === null ? null : changeOver(this.oiHistQty, oiQ, now, 24 * HOUR);
    const rows = oiPriceRows(this.oiHistQty, oiQ, px, (t) => this.spark.at(t), now);
    const last24 = this.hourly.slice(-24), hi24 = last24.length ? Math.max(...last24.map((c) => c.h)) : null, lo24 = last24.length ? Math.min(...last24.map((c) => c.l)) : null;
    const large = this.large.summary(now, hi24 === null ? px : Math.max(hi24, px ?? 0), lo24 === null ? px : Math.min(lo24, px ?? Infinity));
    const p1h = px !== null ? this.spark.at(now - HOUR) : null;
    const targets = this.targetsView(now, px, rows.find((r) => r.window === '15m')?.oi ?? null, large.threshold === null ? null : large.m15);
    return {
      symbol: this.cfg.symbol, cfg: this.cfg, price: this.price, priceAt: this.priceAt, mark: this.mark,
      windows: live ? { m1: this.agg.window(now, WINDOW_MS.m1), m5: this.agg.window(now, WINDOW_MS.m5), h1: this.agg.window(now, WINDOW_MS.h1) } : null,
      liveSince: this.agg.liveSince,
      oi: { value: oiNow, change1h: c1, change24h: c24 },
      funding: { rate: this.fundingRate, nextAt: this.fundingNext },
      depth: bands, depthAt: bands ? this.depthAt : null,
      spark: this.spark.points(now), heat: heatChips({ oi1h: c1, oi24h: c24, funding: this.fundingRate, depth1: bands ? bands[0]! : null }),
      events: [...this.events], feed: this.feed, feedNote: this.feedNote,
      oiPrice: rows, spotFlow: this.spotView(now),
      walls: px !== null ? this.walls.walls(px, now) : [], wallEvents: this.walls.events.slice(0, 12),
      large: { threshold: large.threshold, sample: large.sample, m5: large.m5, m15: large.m15, recent: large.recent },
      fundingView: fundingCrowding(this.fundingRate, this.mark, this.index, px !== null && p1h !== null && p1h > 0 ? px / p1h - 1 : null),
      targets,
      driver: buildDriver({ price: px, bids: this.book.ready ? this.book.bids : new Map(), asks: this.book.ready ? this.book.asks : new Map(), levels: targets.levels, m5: live ? this.agg.window(now, WINDOW_MS.m5) : null, m15: live ? this.agg.window(now, 15 * 60_000) : null, hist: this.oiHistQty, hourly: this.hourly, oiNow: oiQ, large15: large.threshold === null ? null : large.m15 }),
    };
  }
  prune(): void { this.agg.prune(this.now()); this.spotAgg.prune(this.now()); this.large.prune(this.now()); }
  get started(): number { return this.since; }
}

export function createFlowWatch(deps: FlowDeps): FlowService {
  const now = deps.now ?? Date.now;
  const idleMs = deps.idleMs ?? IDLE_MS;
  const runners = new Map<string, Runner>();
  let cfg: FlowConfig | null = null, lastTouch = 0, sweep: ReturnType<typeof setInterval> | null = null;

  const load = async (): Promise<FlowConfig> => {
    if (cfg) return cfg;
    try { cfg = parseFlowConfig(JSON.parse(await readFile(deps.file, 'utf8'))); }
    catch { cfg = parseFlowConfig(DEFAULT_FLOW_CONFIG); }
    return cfg;
  };
  const stopAll = () => { for (const r of runners.values()) r.stop(); if (sweep) clearInterval(sweep); sweep = null; };
  const ensure = (c: FlowConfig) => {
    const want = new Set(c.symbols.map((s) => s.symbol));
    for (const [k, r] of runners) if (!want.has(k)) { r.stop(); runners.delete(k); }
    for (const s of c.symbols) {
      let r = runners.get(s.symbol);
      if (!r) { r = new Runner(s, deps.pool, now); runners.set(s.symbol, r); } else r.cfg = s;
      r.start();
    }
    sweep ??= setInterval(() => {
      for (const r of runners.values()) r.prune();
      if (now() - lastTouch > idleMs) stopAll();
    }, 30_000);
    sweep.unref?.();
  };

  let uni: { at: number; view: FlowUniverseView } | null = null;
  const universe = async (): Promise<FlowUniverseView> => {
    if (uni && now() - uni.at < UNIVERSE_MS) return uni.view;
    if (!deps.universeFile) return { at: null, symbols: [] };
    let at: number | null = null, bases: string[] = [];
    try { const j = JSON.parse(await readFile(deps.universeFile, 'utf8')) as { at?: number; symbols?: unknown[] }; at = typeof j.at === 'number' ? j.at : null; bases = (j.symbols ?? []).filter((x): x is string => typeof x === 'string' && /^[A-Z0-9]{1,20}$/.test(x)); } catch { /* no universe file yet */ }
    // one 24h-ticker read (weight 40) per 10 minutes, only while the picker is in use; turnover is a hint, never an ordering
    const vol = new Map<string, number>();
    if (bases.length) try {
      const rows = await deps.pool.getJson(api('/fapi/v1/ticker/24hr', {})) as { symbol?: string; quoteVolume?: string }[];
      if (Array.isArray(rows)) for (const r of rows) { const q = num(r.quoteVolume); if (typeof r.symbol === 'string' && q !== null) vol.set(r.symbol, q); }
    } catch { /* the list works without turnover */ }
    const view: FlowUniverseView = { at, symbols: [...new Set(bases)].sort().map((b) => ({ symbol: `${b}USDT`, vol24: vol.get(`${b}USDT`) ?? null })) };
    uni = { at: now(), view };
    return view;
  };

  return {
    universe,
    async snapshot() {
      const c = await load();
      lastTouch = now();
      ensure(c);
      const views = c.symbols.map((s) => runners.get(s.symbol)!.view());
      const host = [...runners.values()].map((r) => r.host).find((h) => h !== null) ?? null;
      return { at: now(), csrf: deps.csrf, config: c, symbols: views, egress: host, proposals: deps.proposalsFile ? await readProposals(deps.proposalsFile) : [] };
    },
    config: load,
    async setConfig(body) {
      const next = parseFlowConfig(body);
      const have = new Set((await load()).symbols.map((s) => s.symbol));
      for (const s of next.symbols) {
        if (have.has(s.symbol)) continue;
        try { await deps.pool.getJson(api('/fapi/v1/ticker/price', { symbol: s.symbol })); }
        catch (e) {
          if (e instanceof PoolBusyError) throw new FlowBusyError('바이낸스 조회가 잠시 막혀 있어요. 잠시 뒤에 다시 추가해 주세요');
          if (/HTTP 400/.test(e instanceof Error ? e.message : '')) throw new FlowConfigError(`바이낸스 선물에 없는 심볼이에요: ${s.symbol}`);
          throw new FlowBusyError('심볼을 확인하지 못했어요. 잠시 뒤에 다시 시도해 주세요');
        }
      }
      await mkdir(path.dirname(deps.file), { recursive: true });
      const tmp = `${deps.file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
      await rename(tmp, deps.file);
      cfg = next;
      if (runners.size) ensure(next);
      return next;
    },
    stop: stopAll,
  };
}

/* ───────── HTTP ───────── */

const sameStr = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** `GET /api/hub/flow` → the snapshot (session cookie checked by the caller); `POST` → replace the symbol list (CSRF + JSON). */
export async function serveFlow(service: FlowService, csrf: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown, extra: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }); res.end(JSON.stringify(body)); };
  try {
    if (req.method === 'GET') { send(200, await service.snapshot()); return; }
    if (req.method !== 'POST') { send(405, { error: 'method not allowed' }, { allow: 'GET, POST' }); return; }
    const tok = req.headers['x-msg-csrf'];
    if (typeof tok !== 'string' || !tok || !sameStr(tok.slice(0, 128), csrf)) { send(403, { error: 'CSRF 확인 실패 — 페이지를 새로고침하세요' }); return; }
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) { send(415, { error: 'JSON 으로 보내세요' }); return; }
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of req) { n += (c as Buffer).length; if (n > 16_384) { send(413, { error: '요청이 너무 커요' }); return; } chunks.push(c as Buffer); }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { send(400, { error: 'JSON 형식이 아니에요' }); return; }
    send(200, { config: await service.setConfig(body) });
  } catch (e) {
    if (e instanceof FlowConfigError) send(400, { error: e.message });
    else if (e instanceof FlowBusyError) send(503, { error: e.message });
    else { console.error('deck hub flow:', e instanceof Error ? e.message : e); send(500, { error: '플로우 감시를 처리하지 못했어요' }); }
  }
}
