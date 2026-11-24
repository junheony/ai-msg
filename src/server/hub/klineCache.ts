/**
 * Shared kline store behind the Binance pool (public GET klines only; no keys, no orders).
 *
 * Before: the 타점 scanner, the 5m proposal scanner, the hit-time / BTC-trend readers and the SR writer (through the
 * loopback relay) each asked Binance for the same bars of the same ~346 symbols. Now `pool.get` hands every
 * `…/klines?symbol&interval[&limit][&startTime]` to this store, keyed by (market, symbol, interval):
 *   - one contiguous run of bars per key, kept as the raw JSON text of each bar (≈140 B incl. the two index numbers);
 *   - a bar that closed is never fetched again — a refresh asks only for the tail (from the first bar not known closed
 *     at the last fetch), a request reaching further back than the run prepends just the missing head;
 *   - the forming (last) bar is refreshed at most once per interval-appropriate TTL;
 *   - identical needs on one key share one upstream call (single flight);
 *   - memory is bounded: MSG_KLINE_CACHE_MAX_BARS bars in total (LRU by key, default 1.2 M ≈ 170 MB) and
 *     MSG_KLINE_CACHE_ENTRY_BARS per key (default 3000: the writer's 1m window is 2880 bars; oldest bars drop first).
 * Anything else (an `endTime`, other params, an unknown interval, a window too deep to keep) returns null and takes the
 * pool's old path unchanged. Upstream calls still go through the pool's `send`, so host choice, caps, the shared IP
 * budget and the 418 / 429 backoff are exactly what they were; a limit / busy error is thrown to every waiter as before.
 */
import type { HostId, RawResponse } from './binancePool';

type Up = RawResponse & { host: HostId };
export type KlineFetch = (u: URL, timeoutMs: number) => Promise<Up>;

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Interval → bar length. `1M` is not constant, so it is not cached. */
export const INTERVAL_MS: Readonly<Record<string, number>> = {
  '1m': MIN, '3m': 3 * MIN, '5m': 5 * MIN, '15m': 15 * MIN, '30m': 30 * MIN, '1h': HOUR, '2h': 2 * HOUR, '4h': 4 * HOUR, '6h': 6 * HOUR, '8h': 8 * HOUR, '12h': 12 * HOUR, '1d': DAY, '3d': 3 * DAY, '1w': 7 * DAY,
};
/** How long the forming bar may be served before the tail is asked again. */
export const FORMING_TTL_MS: Readonly<Record<string, number>> = {
  '1m': 5 * SEC, '3m': 15 * SEC, '5m': 15 * SEC, '15m': 30 * SEC, '30m': 30 * SEC, '1h': 60 * SEC, '2h': 60 * SEC,
};
export const FORMING_TTL_SLOW_MS = 120 * SEC; // 4h and up
export const KLINE_MAX_BARS_DEFAULT = 1_200_000;
export const KLINE_ENTRY_BARS_DEFAULT = 3000;
const PAGE_GUARD = 6;
/** Sentinel: the window reaches further back than one run keeps — the pool's old path answers it. */
const passDeep = Object.freeze({}) as unknown as Up;

export interface KlineStats {
  /** kline GETs the store took (hit + miss + coalesced). */ requests: number;
  /** answered without any upstream call. */ hit: number;
  /** needed ≥ 1 upstream call (this request made it). */ miss: number;
  /** waited on another request's upstream call. */ coalesced: number;
  /** left to the pool's old path (endTime / other params / too deep). */ passthrough: number;
  /** upstream calls made for the store. */ fetches: number;
  /** bars received from upstream. */ barsFetched: number;
  evictions: number; entries: number; bars: number; maxBars: number; entryBars: number;
}

interface Entry {
  open: number[]; close: number[]; rows: string[];
  /** index of the first bar not known closed at the last fetch (= length when all are). */ tailIdx: number;
  fetchedAt: number; host: HostId;
  /** the run reaches the first bar Binance has for the symbol. */ complete: boolean;
}
interface Route { host: string; path: string; market: 'fapi' | 'spot'; symbol: string; interval: string; ivMs: number; limit: number; start: number | null; maxLimit: number }

const num = (v: string | null): number | null => (v !== null && /^\d+$/.test(v) ? Number(v) : null);

export function klineRoute(u: URL): Route | null {
  const market = u.pathname === '/fapi/v1/klines' ? 'fapi' : u.pathname === '/api/v3/klines' ? 'spot' : null;
  if (!market) return null;
  const q = u.searchParams;
  for (const k of q.keys()) if (k !== 'symbol' && k !== 'interval' && k !== 'limit' && k !== 'startTime') return null;
  const symbol = q.get('symbol'), interval = q.get('interval');
  if (!symbol || !/^[A-Z0-9_]{2,30}$/.test(symbol) || !interval || !(interval in INTERVAL_MS)) return null;
  const maxLimit = market === 'fapi' ? 1500 : 1000;
  const limit = q.has('limit') ? num(q.get('limit')) : 500;
  if (limit === null || limit < 1 || limit > maxLimit) return null;
  const start = q.has('startTime') ? num(q.get('startTime')) : null;
  if (q.has('startTime') && start === null) return null;
  return { host: u.hostname, path: u.pathname, market, symbol, interval, ivMs: INTERVAL_MS[interval]!, limit, start, maxLimit };
}

export function createKlineCache(deps: { now: () => number; fetchUp: KlineFetch; maxBars?: number; entryBars?: number }) {
  const maxBars = Math.max(1000, deps.maxBars ?? KLINE_MAX_BARS_DEFAULT);
  const entryMax = Math.max(100, Math.min(maxBars, deps.entryBars ?? KLINE_ENTRY_BARS_DEFAULT));
  const store = new Map<string, Entry>(); // insertion order = LRU order (oldest first)
  const flights = new Map<string, Promise<Up | null>>();
  let total = 0;
  const st = { requests: 0, hit: 0, miss: 0, coalesced: 0, passthrough: 0, fetches: 0, barsFetched: 0, evictions: 0 };

  const touch = (key: string, e: Entry) => { store.delete(key); store.set(key, e); };
  const evict = () => {
    for (const [k, e] of store) {
      if (total <= maxBars) break;
      store.delete(k); total -= e.rows.length; st.evictions += 1;
    }
  };
  const ttlOf = (interval: string) => FORMING_TTL_MS[interval] ?? FORMING_TTL_SLOW_MS;
  const lowerBound = (open: number[], t: number) => { let lo = 0, hi = open.length; while (lo < hi) { const m = (lo + hi) >> 1; if (open[m]! < t) lo = m + 1; else hi = m; } return lo; };

  /** One upstream page. Returns the parsed bars, or the raw answer when it is not a bar list (an error body passes through). */
  const page = async (r: Route, start: number | null, limit: number, timeoutMs: number): Promise<{ rows: unknown[][] } | { bad: Up }> => {
    const u = new URL(`https://${r.host}${r.path}`);
    u.searchParams.set('symbol', r.symbol); u.searchParams.set('interval', r.interval);
    if (start !== null) u.searchParams.set('startTime', String(start));
    u.searchParams.set('limit', String(Math.max(1, Math.min(r.maxLimit, limit))));
    st.fetches += 1;
    const res = await deps.fetchUp(u, timeoutMs);
    if (res.status !== 200) return { bad: res };
    let body: unknown;
    try { body = JSON.parse(res.text); } catch { return { bad: res }; }
    if (!Array.isArray(body) || body.some((b) => !Array.isArray(b) || typeof b[0] !== 'number' || typeof b[6] !== 'number')) return { bad: res };
    st.barsFetched += body.length;
    lastHost = res.host;
    return { rows: body as unknown[][] };
  };
  let lastHost: HostId = 'linux';

  /** Bars from `from` (inclusive) on, paged forward until `untilOpen` (exclusive), `maxCount`, or the end of the market. */
  const range = async (r: Route, from: number, untilOpen: number | null, maxCount: number, timeoutMs: number): Promise<{ rows: unknown[][] } | { bad: Up }> => {
    const out: unknown[][] = [];
    let cur = from;
    for (let i = 0; i < PAGE_GUARD; i++) {
      const need = untilOpen !== null ? Math.ceil((untilOpen - cur) / r.ivMs) : Math.min(maxCount - out.length, Math.floor((deps.now() - cur) / r.ivMs) + 2);
      const want = Math.min(maxCount - out.length, Math.max(1, need));
      if (want <= 0) break;
      const p = await page(r, cur, want, timeoutMs);
      if ('bad' in p) return p;
      const rows = untilOpen !== null ? p.rows.filter((b) => (b[0] as number) < untilOpen) : p.rows;
      out.push(...rows);
      if (p.rows.length === 0 || p.rows.length < Math.min(r.maxLimit, want) || rows.length < p.rows.length || out.length >= maxCount) break;
      const lastOpen = p.rows[p.rows.length - 1]![0] as number;
      cur = lastOpen + 1;
      if (untilOpen !== null && lastOpen + r.ivMs >= untilOpen) break;
    }
    return { rows: out };
  };

  const settle = (e: Entry, sentAt: number) => {
    let i = e.rows.length;
    while (i > 0 && e.close[i - 1]! >= sentAt) i -= 1; // a bar whose close is not before the send may still change
    e.tailIdx = i; e.fetchedAt = sentAt;
  };
  const addTail = (e: Entry, rows: unknown[][]) => {
    const at = rows.length ? lowerBound(e.open, rows[0]![0] as number) : e.rows.length;
    total -= e.rows.length - at; e.open.length = at; e.close.length = at; e.rows.length = at;
    for (const b of rows) { e.open.push(b[0] as number); e.close.push(b[6] as number); e.rows.push(JSON.stringify(b)); }
    total += rows.length;
    const over = e.rows.length - entryMax;
    if (over > 0) { e.open.splice(0, over); e.close.splice(0, over); e.rows.splice(0, over); e.complete = false; total -= over; if (e.tailIdx > 0) e.tailIdx = Math.max(0, e.tailIdx - over); }
  };
  const addHead = (e: Entry, rows: unknown[][]) => {
    const keep = rows.filter((b) => (b[0] as number) < (e.open[0] ?? Infinity));
    e.open.unshift(...keep.map((b) => b[0] as number)); e.close.unshift(...keep.map((b) => b[6] as number)); e.rows.unshift(...keep.map((b) => JSON.stringify(b)));
    e.tailIdx += keep.length; total += keep.length;
  };

  const serveText = (e: Entry, r: Route): string => {
    let from: number;
    if (r.start === null) from = Math.max(0, e.rows.length - r.limit);
    else from = lowerBound(e.open, r.start);
    return `[${e.rows.slice(from, from + r.limit).join(',')}]`;
  };
  const answer = (e: Entry, r: Route, tag: 'hit' | 'miss'): Up => ({ status: 200, text: serveText(e, r), header: (n) => (n.toLowerCase() === 'x-msg-cache' ? tag : null), host: e.host });

  /** What the entry lacks for this request: 'head' (earlier bars), 'tail' (newer / forming bar), or null (answerable now). */
  const lacking = (e: Entry | undefined, r: Route, t: number): 'new' | 'head' | 'tail' | null => {
    if (!e) return 'new';
    if (e.rows.length === 0) return t - e.fetchedAt >= ttlOf(r.interval) ? 'new' : null; // a symbol with no bars yet: asked again after the TTL
    if (r.start === null) {
      if (e.rows.length < r.limit && !e.complete) return 'head';
    } else if (r.start < e.open[0]! && !e.complete) return 'head';
    // the answer's own window: closed bars only → no tail call; else the forming bar is TTL-gated
    let from: number;
    if (r.start === null) from = Math.max(0, e.rows.length - r.limit); else from = lowerBound(e.open, r.start);
    const reachesTail = r.start === null || from + r.limit > e.tailIdx;
    if (reachesTail && t - e.fetchedAt >= ttlOf(r.interval)) return 'tail';
    return null;
  };

  /** The one upstream job for a key: builds / extends the run. Resolves null when stored, or the raw non-bar answer. */
  const job = async (key: string, r: Route, need: 'new' | 'head' | 'tail', timeoutMs: number): Promise<Up | null> => {
    const t0 = deps.now();
    let e = store.get(key);
    if (e) touch(key, e);
    if (need === 'tail' && e) {
      const tailStart = e.tailIdx < e.rows.length ? e.open[e.tailIdx]! : e.open[e.open.length - 1]! + r.ivMs;
      if ((t0 - tailStart) / r.ivMs + e.rows.length > entryMax) { total -= e.rows.length; store.delete(key); e = undefined; need = 'new'; }
      else {
        const p = await range(r, tailStart, null, entryMax, timeoutMs);
        if ('bad' in p) return p.bad;
        addTail(e, p.rows); settle(e, t0); e.host = lastHost; evict(); return null;
      }
    }
    if (need === 'head' && e) {
      const first = e.open[0]!;
      const target = r.start ?? Math.max(0, first - (r.limit - e.rows.length) * r.ivMs);
      if ((first - target) / r.ivMs + e.rows.length > entryMax) return passDeep;
      const p = await range(r, target, first, entryMax, timeoutMs);
      if ('bad' in p) return p.bad;
      if (p.rows.length === 0 || (p.rows[0]![0] as number) - target >= r.ivMs) e.complete = true; // Binance has nothing earlier
      addHead(e, p.rows); evict(); return null;
    }
    // a new run: the newest `limit` bars, or the window from `start` (to now when it is near, else just the page asked for)
    const ne: Entry = { open: [], close: [], rows: [], tailIdx: 0, fetchedAt: t0, host: 'linux', complete: false };
    const deep = r.start !== null && r.start + r.limit * r.ivMs < t0 - r.ivMs;
    let p: Awaited<ReturnType<typeof range>>;
    if (r.start === null) { const q = await page(r, null, r.limit, timeoutMs); p = 'bad' in q ? q : { rows: q.rows }; if (!('bad' in p) && p.rows.length < r.limit) ne.complete = true; }
    else p = await range(r, r.start, null, deep ? r.limit : Math.min(entryMax, Math.max(r.limit, Math.floor((t0 - r.start) / r.ivMs) + 2)), timeoutMs);
    if ('bad' in p) return p.bad;
    addTail(ne, p.rows); settle(ne, t0); ne.host = lastHost;
    store.set(key, ne); evict();
    return null;
  };

  /** null = not this store's request (the pool's old path serves it). */
  async function get(u: URL, timeoutMs: number): Promise<Up | null> {
    const r = klineRoute(u);
    if (!r) return null;
    const key = `${r.market}:${r.symbol}:${r.interval}`;
    st.requests += 1;
    let waited = false, fetched = false;
    for (let round = 0; round < 4; round++) {
      const e = store.get(key);
      const need = lacking(e, r, deps.now());
      if (need === null) {
        if (!e) break;
        touch(key, e);
        if (fetched) st.miss += 1; else if (waited) st.coalesced += 1; else st.hit += 1;
        return answer(e, r, fetched || waited ? 'miss' : 'hit');
      }
      const running = flights.get(key);
      if (running) {
        waited = true;
        const bad = await running; // a thrown limit / busy error reaches every waiter
        if (bad && bad !== passDeep) { st.coalesced += 1; return bad; }
        if (bad === passDeep) break;
        continue;
      }
      fetched = true;
      const p = job(key, r, need, timeoutMs).finally(() => { flights.delete(key); });
      flights.set(key, p);
      const bad = await p;
      if (bad && bad !== passDeep) { st.miss += 1; return bad; }
      if (bad === passDeep) break;
    }
    st.passthrough += 1;
    return null;
  }

  return {
    get,
    stats(): KlineStats { return { ...st, entries: store.size, bars: total, maxBars, entryBars: entryMax }; },
    /** tests / operators: forget everything. */
    clear() { store.clear(); total = 0; },
  };
}
export type KlineCache = ReturnType<typeof createKlineCache>;
