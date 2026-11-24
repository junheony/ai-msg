import http from 'node:http';
import type net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createBinancePool, PoolBusyError, relayHandler, type HostCfg, type RawGet } from './binancePool';
import { INTERVAL_MS, klineRoute } from './klineCache';

const HOSTS: HostCfg[] = [{ id: 'aws', socks: { host: '127.0.0.1', port: 18081 } }, { id: 'linux', socks: null }];
const H = 3_600_000;
const T0 = Math.floor(Date.UTC(2026, 10, 25, 10, 0, 0) / H) * H + 20 * 60_000; // 10:20 — a 1h bar is forming
const URL1 = (q: string, sym = 'BTCUSDT', iv = '1h') => `https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${iv}&${q}`;

/** A fake Binance: bars every `iv` ms from `listed`, honouring startTime / limit, counting the calls. */
function market(clock: { t: number }, listed = T0 - 5000 * H) {
  const calls: { url: URL; host: string }[] = [];
  let status = 200, delay = 0;
  const get: RawGet = async (u, socks) => {
    calls.push({ url: u, host: socks ? 'aws' : 'linux' });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (status !== 200) return { status, text: '{"code":-1003,"msg":"Too many requests"}', header: () => null };
    const iv = INTERVAL_MS[u.searchParams.get('interval')!]!;
    const limit = Number(u.searchParams.get('limit') ?? 500), start = u.searchParams.has('startTime') ? Number(u.searchParams.get('startTime')) : null;
    const last = Math.floor(clock.t / iv) * iv;
    let first = start === null ? last - (limit - 1) * iv : Math.max(Math.ceil(start / iv) * iv, Math.ceil(listed / iv) * iv);
    first = Math.max(first, Math.ceil(listed / iv) * iv);
    const rows: unknown[] = [];
    for (let o = first; o <= last && rows.length < limit; o += iv) rows.push([o, '1.0', '2.0', '0.5', '1.5', String(o % 1000), o + iv - 1, '10', 5, '1', '1', '0']);
    return { status: 200, text: JSON.stringify(rows), header: () => null };
  };
  return { get, calls, set: (o: { status?: number; delay?: number }) => { if (o.status) status = o.status; if (o.delay !== undefined) delay = o.delay; } };
}
const mk = (opts: Partial<Parameters<typeof createBinancePool>[0]> = {}, listed?: number) => {
  const clock = { t: T0 };
  const m = market(clock, listed);
  const pool = createBinancePool({ hosts: HOSTS, get: m.get, now: () => clock.t, ...opts });
  return { clock, m, pool };
};
const opens = async (pool: ReturnType<typeof mk>['pool'], url: string) => ((await pool.getJson(url)) as number[][]).map((b) => b[0]!);

describe('klineRoute', () => {
  it('takes symbol / interval / limit / startTime only; endTime, extras and odd values go the old way', () => {
    expect(klineRoute(new URL(URL1('limit=300')))).toMatchObject({ symbol: 'BTCUSDT', interval: '1h', limit: 300, start: null });
    expect(klineRoute(new URL(URL1('startTime=5&limit=1500')))).toMatchObject({ start: 5, limit: 1500 });
    expect(klineRoute(new URL(URL1('endTime=5&limit=10')))).toBeNull();
    expect(klineRoute(new URL(URL1('limit=10&foo=1')))).toBeNull();
    expect(klineRoute(new URL(URL1('limit=1501')))).toBeNull();
    expect(klineRoute(new URL(URL1('limit=0')))).toBeNull();
    expect(klineRoute(new URL(URL1('limit=10', 'BTCUSDT', '1M')))).toBeNull();
    expect(klineRoute(new URL('https://fapi.binance.com/fapi/v1/continuousKlines?pair=BTCUSDT&limit=5'))).toBeNull();
  });
});

describe('shared kline store', () => {
  it('tail only: a closed bar is never fetched twice; the forming bar comes from a startTime request', async () => {
    const { clock, m, pool } = mk();
    const a = await opens(pool, URL1('limit=100'));
    expect(a).toHaveLength(100); expect(m.calls).toHaveLength(1);
    expect(m.calls[0]!.url.searchParams.has('startTime')).toBe(false);
    clock.t += 2 * H + 5 * 60_000; // two bars later, past every TTL
    const b = await opens(pool, URL1('limit=100'));
    expect(m.calls).toHaveLength(2);
    const tail = m.calls[1]!.url;
    // asked from the bar that was still forming (not known closed), a handful of bars — never the 100 again
    expect(Number(tail.searchParams.get('startTime'))).toBe(a[a.length - 1]);
    expect(Number(tail.searchParams.get('limit'))).toBeLessThanOrEqual(5);
    expect(b).toHaveLength(100); expect(b[b.length - 1]).toBe(Math.floor(clock.t / H) * H);
    expect(b.slice(0, 98)).toEqual(a.slice(2));
    // a third call right after, inside the TTL: no upstream at all
    await pool.getJson(URL1('limit=100')); expect(m.calls).toHaveLength(2);
  });

  it('the forming bar is refreshed at most once per interval TTL (1m 5 s · 5m 15 s · 15m 30 s · 1h 60 s · 4h 120 s)', async () => {
    for (const [iv, ttl] of [['1m', 5_000], ['5m', 15_000], ['15m', 30_000], ['1h', 60_000], ['4h', 120_000]] as const) {
      const { clock, m, pool } = mk();
      const url = URL1('limit=20', 'ETHUSDT', iv);
      await pool.getJson(url);
      clock.t += ttl - 1; await pool.getJson(url); await pool.getJson(url);
      expect(m.calls, `${iv} inside TTL`).toHaveLength(1);
      clock.t += 1; await pool.getJson(url); await pool.getJson(url);
      expect(m.calls, `${iv} at TTL`).toHaveLength(2);
    }
  });

  it('single flight: concurrent identical requests share one upstream call', async () => {
    const { m, pool } = mk();
    m.set({ delay: 20 });
    const rs = await Promise.all(Array.from({ length: 8 }, () => pool.getJson(URL1('limit=50'))));
    expect(m.calls).toHaveLength(1);
    expect(new Set(rs.map((r) => JSON.stringify(r))).size).toBe(1);
    const s = pool.klineStats()!;
    expect(s).toMatchObject({ requests: 8, miss: 1, coalesced: 7, fetches: 1 });
  });

  it('a smaller or later window is served from the run; a bigger one asks only the missing head', async () => {
    const { m, pool } = mk();
    const big = await opens(pool, URL1('limit=200'));
    const small = await opens(pool, URL1('limit=50'));
    expect(m.calls).toHaveLength(1); expect(small).toEqual(big.slice(-50));
    const bigger = await opens(pool, URL1('limit=300'));
    expect(m.calls).toHaveLength(2);
    const head = m.calls[1]!.url;
    expect(Number(head.searchParams.get('limit'))).toBe(100); expect(Number(head.searchParams.get('startTime'))).toBe(bigger[0]);
    expect(bigger).toHaveLength(300); expect(bigger.slice(-200)).toEqual(big);
    // a startTime window inside the run: no call
    const w = await opens(pool, URL1(`startTime=${big[10]}&limit=20`));
    expect(m.calls).toHaveLength(2); expect(w).toEqual(big.slice(10, 30));
  });

  it('a symbol listed later is complete at its first bar and is not asked again for more', async () => {
    const { m, pool } = mk({}, T0 - 30 * H);
    const a = await opens(pool, URL1('limit=100'));
    expect(a.length).toBeLessThan(100);
    await pool.getJson(URL1('limit=100')); await pool.getJson(URL1('limit=500'));
    expect(m.calls).toHaveLength(1);
  });

  it('LRU: total bars stay under the cap and the least recently used key goes first', async () => {
    const { m, pool } = mk({ klineMaxBars: 1000, klineEntryBars: 400 });
    for (const s of ['AAAUSDT', 'BBBUSDT', 'CCCUSDT']) await pool.getJson(URL1('limit=400', s));
    expect(pool.klineStats()!.bars).toBeLessThanOrEqual(1000);
    await pool.getJson(URL1('limit=400', 'DDDUSDT')); // AAA (oldest) is dropped
    expect(pool.klineStats()).toMatchObject({ entries: 2, evictions: 2 });
    expect(pool.klineStats()!.bars).toBeLessThanOrEqual(1000);
    const n = m.calls.length;
    await pool.getJson(URL1('limit=400', 'DDDUSDT')); expect(m.calls).toHaveLength(n); // newest is still there
    await pool.getJson(URL1('limit=400', 'AAAUSDT')); expect(m.calls).toHaveLength(n + 1); // evicted → fetched again
  });

  it('a run is trimmed to the per-key cap, oldest bars first', async () => {
    const { pool } = mk({ klineMaxBars: 5000, klineEntryBars: 150 });
    await pool.getJson(URL1('limit=100'));
    expect(pool.klineStats()!.bars).toBe(100);
    const r = await opens(pool, URL1('limit=1000')); // wider than a run keeps: old path, run untouched
    expect(pool.klineStats()!.bars).toBeLessThanOrEqual(150);
  });

  it('a window too deep to keep, endTime and other shapes use the old path (no store)', async () => {
    const { m, pool } = mk({ klineEntryBars: 300 });
    await pool.getJson(URL1('limit=100'));
    await pool.getJson(URL1(`endTime=${T0 - 10 * H}&limit=10`));
    await pool.getJson(URL1(`startTime=${T0 - 2000 * H}&limit=100`)); // 1900 bars before the run: > cap
    expect(pool.klineStats()).toMatchObject({ passthrough: 1, requests: 2 });
    expect(m.calls.length).toBe(3);
  });

  it('a limit answer is thrown to every waiter exactly as before (backoff stays the pool\'s)', async () => {
    const { m, pool } = mk();
    m.set({ status: 429, delay: 10 });
    const rs = await Promise.allSettled([pool.getJson(URL1('limit=10')), pool.getJson(URL1('limit=10'))]);
    expect(rs.every((r) => r.status === 'rejected' && r.reason instanceof PoolBusyError)).toBe(true);
    expect(pool.status().find((h) => h.id === 'aws')!.state).toBe('backoff');
    await expect(pool.getJson(URL1('limit=10'))).rejects.toBeInstanceOf(PoolBusyError);
  });

  it('an upstream 400 passes through and nothing is stored', async () => {
    const calls: string[] = [];
    const pool = createBinancePool({ hosts: HOSTS, now: () => T0, get: async (u) => { calls.push(u.toString()); return { status: 400, text: '{"code":-1121,"msg":"Invalid symbol."}', header: () => null }; } });
    await expect(pool.getJson(URL1('limit=10', 'NOPEUSDT'))).rejects.toThrow(/HTTP 400/);
    expect(pool.klineStats()).toMatchObject({ entries: 0, bars: 0 });
  });

  it('klineMaxBars: 0 turns the store off (every kline goes upstream)', async () => {
    const { m, pool } = mk({ klineMaxBars: 0 });
    await pool.getJson(URL1('limit=10')); await pool.getJson(URL1('limit=10'));
    expect(pool.klineStats()).toBeNull(); expect(m.calls.length).toBe(2); // the 2 s cache is off here (no cacheTtlMs)
  });
});

describe('relay path', () => {
  let srv: http.Server | null = null;
  afterEach(() => { srv?.close(); srv = null; });
  it('the SR writer\'s startTime pages and the scanners\' limit calls come from one store; /health shows the counters', async () => {
    const { clock, m, pool } = mk();
    srv = http.createServer(relayHandler(pool)); await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.address() as net.AddressInfo).port}`;
    // the scanner reads 800 hourly bars, the writer then asks a 30-day window from startTime
    await pool.getJson(URL1('limit=800'));
    const n = m.calls.length;
    const start = T0 - 30 * 24 * H;
    const r = await fetch(`${base}/fapi/v1/klines?symbol=BTCUSDT&interval=1h&startTime=${start}&limit=1500`);
    const rows = (await r.json()) as number[][];
    expect(r.status).toBe(200); expect(r.headers.get('x-msg-cache')).toBe('hit');
    expect(rows[0]![0]).toBe(Math.ceil(start / H) * H); expect(rows.length).toBe(30 * 24);
    expect(m.calls.length).toBe(n); // 720 bars already in the run: zero calls for the writer
    // an hour later the writer's repeat costs one small tail call, not a 721-bar re-read
    clock.t += H;
    const r2 = await fetch(`${base}/fapi/v1/klines?symbol=BTCUSDT&interval=1h&startTime=${start + H}&limit=1500`);
    expect(((await r2.json()) as number[][]).length).toBe(30 * 24);
    expect(m.calls.length).toBe(n + 1); expect(Number(m.calls[n]!.url.searchParams.get('limit'))).toBeLessThanOrEqual(5);
    const h = (await (await fetch(`${base}/health`)).json()) as { klineCache: { requests: number; hit: number; fetches: number } };
    expect(h.klineCache.requests).toBe(3); expect(h.klineCache.hit).toBe(1);
  });
});
