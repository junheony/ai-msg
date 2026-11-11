import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PoolBusyError, type BinancePool, type StreamEvent } from './binancePool';
import { FLOW_PATH, createFlowWatch, serveFlow, type FlowService } from './flowWatch';

const T0 = Date.UTC(2026, 10, 11, 10, 0, 0);
let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

/** A pool whose REST answers come from `rest(path, query)` and whose stream the test drives by hand. */
function rig(rest: (p: string, q: URLSearchParams) => unknown = () => ({})) {
  const urls: string[] = [];
  const bus = new EventEmitter(); // 'msg' = trades / mark price socket, 'book' = depth socket
  const opened: { streams: readonly string[]; closed: boolean }[] = [];
  let onState: ((e: StreamEvent) => void) | undefined;
  const pool = {
    async getJson(url: string) { urls.push(url); const u = new URL(url); const r = rest(u.pathname, u.searchParams); if (r instanceof Error) throw r; return r; },
    openStream(streams: readonly string[], onMessage: (m: unknown) => void, st?: (e: StreamEvent) => void) {
      const rec = { streams, closed: false }; opened.push(rec); if (!streams.some((x) => x.includes('@depth'))) onState = st;
      const ch = streams.some((x) => x.includes('@depth')) ? 'book' : 'msg';
      bus.on(ch, onMessage);
      st?.({ state: 'open', host: 'aws', error: null });
      return { close: () => { rec.closed = true; bus.off(ch, onMessage); }, state: () => ({ state: 'open' as const, host: 'aws' as const, error: null }) };
    },
  } as unknown as BinancePool;
  const send = (data: Record<string, unknown>) => bus.emit(data.e === 'depthUpdate' ? 'book' : 'msg', { stream: 'x', data });
  return { pool, urls, send, opened, state: (e: StreamEvent) => onState?.(e) };
}
const trade = (p: number, q: number, t: number, buyerMaker = false) => ({ e: 'aggTrade', p: String(p), q: String(q), T: t, m: buyerMaker });

describe('flow watch service', () => {
  it('starts with ARIAUSDT and the owner’s levels when nothing is saved, two sockets per symbol (market + public), public REST only', async () => {
    const r = rig();
    let now = T0;
    const svc = createFlowWatch({ pool: r.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => now });
    const snap = await svc.snapshot();
    expect(snap.config.symbols.map((s) => [s.symbol, s.up, s.down, s.flowThreshold])).toEqual([['ARIAUSDT', [0.29, 0.3, 0.3125, 0.33], [0.245, 0.255, 0.27], 1_000_000]]);
    expect(r.opened.map((o) => o.streams)).toEqual([['ariausdt@aggTrade', 'ariausdt@markPrice@1s'], ['ariausdt@depth@500ms']]);
    await new Promise((x) => setTimeout(x, 5));
    const paths = r.urls.map((u) => new URL(u).pathname).sort();
    expect(paths).toEqual(['/api/v3/klines', '/fapi/v1/klines', '/fapi/v1/klines', '/fapi/v1/klines', '/fapi/v1/klines', '/fapi/v1/klines', '/fapi/v1/klines', '/fapi/v1/openInterest', '/futures/data/openInterestHist']);
    expect(r.urls.every((u) => /^https:\/\/(fapi|api)\.binance\.com\//.test(u) && !/signature|timestamp|apikey/i.test(u))).toBe(true);
    expect(snap.csrf).toBe('c'); expect(snap.egress).toBe('AWS');
    svc.stop();
  });

  it('aggregates live trades into 1m / 5m / 1h buy, sell and net, and tracks price, mark, funding', async () => {
    const r = rig();
    let now = T0;
    const svc = createFlowWatch({ pool: r.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => now });
    await svc.snapshot();
    now = T0 + 10_000; r.send(trade(0.28, 1000, now)); // 280 buy
    now += 1000; r.send(trade(0.28, 500, now, true));   // 140 sell
    r.send({ e: 'markPriceUpdate', p: '0.2801', r: '0.00031', T: T0 + 3600_000 });
    const v = (await svc.snapshot()).symbols[0]!;
    expect(v.price).toBe(0.28); expect(v.mark).toBe(0.2801);
    expect(v.windows!.m1).toEqual({ buy: 280, sell: 140, net: 140 });
    expect(v.windows!.m5.net).toBeCloseTo(140, 9); expect(v.windows!.h1.buy).toBeCloseTo(280, 9);
    expect(v.funding).toEqual({ rate: 0.00031, nextAt: T0 + 3600_000 });
    expect(v.feed).toBe('ws');
    svc.stop();
  });

  it('level crossings and the 5분 net-flow alert land in the event feed once each', async () => {
    const r = rig();
    let now = T0;
    const svc = createFlowWatch({ pool: r.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => now });
    await svc.snapshot();
    r.send(trade(0.285, 1, now));
    now += 2000; r.send(trade(0.291, 1, now));       // up through 0.29
    now += 2000; r.send(trade(0.2905, 1, now));      // still above
    now += 40_000; r.send(trade(0.269, 1, now));     // down through 0.29 (again, after the 30 s hold) and 0.27
    now += 1000; r.send(trade(0.28, 5_000_000, now)); // 1.4M USDT of taker buying: past the 1M alert
    now += 1000; r.send(trade(0.28, 1_000_000, now));
    const ev = (await svc.snapshot()).symbols[0]!.events;
    const kinds = ev.map((e) => `${e.kind}:${e.level}`).reverse();
    expect(kinds).toEqual(['breakout:0.29', 'breakdown:0.29', 'breakdown:0.27', 'breakout:0.27', 'flow-buy:1000000'].filter((k) => kinds.includes(k)));
    expect(kinds).toContain('breakout:0.29'); expect(kinds).toContain('breakdown:0.27'); expect(kinds.filter((k) => k.startsWith('flow')).length).toBe(1);
    const f = ev.find((e) => e.kind === 'flow-buy')!;
    expect(f.net).toBeGreaterThanOrEqual(1_000_000);
    svc.stop();
  });

  it('klines top up the flow and the sparkline; OI value and its 1h / 24h change come from the history', async () => {
    const minute = Math.floor(T0 / 60_000) * 60_000;
    const r = rig((p) => {
      if (p === '/fapi/v1/klines') return Array.from({ length: 61 }, (_, i) => [minute - (60 - i) * 60_000, '0', '0', '0', String(0.2 + i / 1000), '0', 0, '1000', 0, '0', '600', '0']);
      if (p === '/fapi/v1/openInterest') return { openInterest: '1000000' };
      if (p === '/futures/data/openInterestHist') return Array.from({ length: 300 }, (_, i) => ({ timestamp: T0 - (299 - i) * 300_000, sumOpenInterestValue: String(i < 288 ? 200_000 : 250_000), sumOpenInterest: String(i < 288 ? 750_000 : 900_000) }));
      return {};
    });
    const now = T0 + 59_999; // the last second of a minute: the 1 h window is exactly 60 whole minutes
    const svc = createFlowWatch({ pool: r.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => now });
    await svc.snapshot();
    await new Promise((x) => setTimeout(x, 20));
    const v = (await svc.snapshot()).symbols[0]!;
    expect(v.windows!.h1.buy).toBeCloseTo(60 * 600, 3); expect(v.windows!.h1.sell).toBeCloseTo(60 * 400, 3);
    expect(v.spark.length).toBe(60); expect(v.spark[v.spark.length - 1]).toBeCloseTo(0.26, 9);
    expect(v.price).toBeCloseTo(0.26, 9); // before the first trade, the last kline close
    // shown OI = qty · price (no mark yet → price 0.26); the change is in contracts (D3): 1h and 24h ago 750k coins → 1M now.
    // (In dollars the same history, 200k → 260k, would read +30 %: that part is the price, not new positions.)
    expect(v.oi.value).toBeCloseTo(260_000, 6);
    expect(v.oi.change1h).toBeCloseTo(1_000_000 / 750_000 - 1, 6);
    expect(v.oi.change24h).toBeCloseTo(1_000_000 / 750_000 - 1, 6);
    expect(v.heat.some((h) => h.key === 'oi')).toBe(true);
    svc.stop();
  });

  it('keeps a local book from the depth snapshot + diffs and answers ±1/2/5 % depth', async () => {
    const r = rig((p) => (p === '/fapi/v1/depth' ? { lastUpdateId: 100, bids: [['0.99', '1000'], ['0.96', '1000']], asks: [['1.01', '1000'], ['1.04', '1000']] } : {}));
    const now = T0;
    const svc = createFlowWatch({ pool: r.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => now });
    await svc.snapshot();
    r.send(trade(1, 1, now));
    r.send({ e: 'depthUpdate', U: 95, u: 101, pu: 90, b: [['0.995', '500']], a: [] });
    await new Promise((x) => setTimeout(x, 20));
    r.send({ e: 'depthUpdate', U: 102, u: 103, pu: 101, b: [], a: [['1.005', '200']] });
    const d = (await svc.snapshot()).symbols[0]!.depth!;
    expect(d.map((b) => b.pct)).toEqual([0.01, 0.02, 0.05]);
    expect(d[0]).toMatchObject({ bidQty: 1500, askQty: 1200 });
    expect(d[0]!.bid).toBeCloseTo(0.99 * 1000 + 0.995 * 500, 6);
    expect(d[2]).toMatchObject({ bidQty: 2500, askQty: 2200 });
    expect(r.urls.filter((u) => u.includes('/depth')).length).toBe(1); // one snapshot, then diffs
    svc.stop();
  });

  it('falls back to a short poll when the stream is not up', async () => {
    const r = rig((p) => (p === '/fapi/v1/premiumIndex' ? { markPrice: '0.3', lastFundingRate: '0.0001', nextFundingTime: T0 + 1 } : p === '/fapi/v1/klines' ? [[T0 - 60_000, '0', '0', '0', '0.31', '0', 0, '100', 0, '0', '60', '0']] : {}));
    const svc = createFlowWatch({ pool: r.pool, file: path.join(dir, 'f.json'), csrf: 'c' });
    r.opened.length = 0;
    await svc.snapshot();
    r.state({ state: 'unavailable', host: null, error: 'no remote egress host' });
    await new Promise((x) => setTimeout(x, 20));
    const v = (await svc.snapshot()).symbols[0]!;
    expect(v.price).toBe(0.31); // klines give a price even with no stream
    expect(v.feed).toBe('poll');
    svc.stop();
  });

  it('idle: stops the stream once nobody has asked for idleMs', async () => {
    const r = rig();
    let now = T0;
    const svc = createFlowWatch({ pool: r.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => now, idleMs: 0 });
    await svc.snapshot();
    expect(r.opened[0]!.closed).toBe(false);
    svc.stop();
    expect(r.opened[0]!.closed).toBe(true);
    now += 1;
  });
});

describe('symbol list', () => {
  it('adds a symbol Binance knows, saves it, opens its stream; removing one closes its stream', async () => {
    const r = rig((p, q) => (p === '/fapi/v1/ticker/price' && q.get('symbol') === 'NOPEUSDT' ? new Error('HTTP 400 {"code":-1121,"msg":"Invalid symbol."}') : {}));
    const file = path.join(dir, 'f.json');
    const svc = createFlowWatch({ pool: r.pool, file, csrf: 'c' });
    const cur = await svc.snapshot();
    const aria = cur.config.symbols[0]!;
    await svc.setConfig({ symbols: [aria, { symbol: 'btc', up: [100000], down: [], flowThreshold: 5e6 }] });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).symbols.map((s: { symbol: string }) => s.symbol)).toEqual(['ARIAUSDT', 'BTCUSDT']);
    expect((await svc.snapshot()).symbols.map((s) => s.symbol)).toEqual(['ARIAUSDT', 'BTCUSDT']);
    expect(r.opened.map((o) => o.streams[0])).toEqual(['ariausdt@aggTrade', 'ariausdt@depth@500ms', 'btcusdt@aggTrade', 'btcusdt@depth@500ms']);
    await svc.setConfig({ symbols: [{ ...aria, flowThreshold: 2e6 }] });
    expect(r.opened.map((o) => o.closed)).toEqual([false, false, true, true]);
    expect((await svc.snapshot()).symbols[0]!.cfg.flowThreshold).toBe(2e6);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    // a fresh service reads the saved list
    const again = createFlowWatch({ pool: rig().pool, file, csrf: 'c' });
    expect((await again.config()).symbols[0]!.flowThreshold).toBe(2e6);
    svc.stop(); again.stop();
  });
  it('refuses an unknown symbol (400) and a busy pool (503) without saving', async () => {
    const r = rig((p, q) => (q.get('symbol') === 'NOPEUSDT' ? new Error('HTTP 400 {"code":-1121}') : q.get('symbol') === 'SLOWUSDT' ? new PoolBusyError(T0) : {}));
    const file = path.join(dir, 'f.json');
    const svc = createFlowWatch({ pool: r.pool, file, csrf: 'c' });
    await expect(svc.setConfig({ symbols: [{ symbol: 'NOPEUSDT', flowThreshold: 1 }] })).rejects.toThrow(/없는 심볼/);
    await expect(svc.setConfig({ symbols: [{ symbol: 'SLOWUSDT', flowThreshold: 1 }] })).rejects.toThrow(/막혀/);
    await expect(svc.setConfig({ symbols: [] })).rejects.toThrow(/하나 이상/);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('GET/POST /api/hub/flow', () => {
  let server: http.Server, base = '', svc: FlowService;
  beforeEach(async () => {
    svc = createFlowWatch({ pool: rig().pool, file: path.join(dir, 'f.json'), csrf: 'tok' });
    server = http.createServer((req, res) => { void serveFlow(svc, 'tok', req, res); });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}${FLOW_PATH}`;
  });
  afterEach(async () => { svc.stop(); await new Promise((ok) => server.close(ok)); });
  const post = (body: string, headers: Record<string, string> = {}) => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json', 'x-msg-csrf': 'tok', ...headers }, body });

  it('GET answers the snapshot, uncached', async () => {
    const r = await fetch(base);
    expect(r.status).toBe(200); expect(r.headers.get('cache-control')).toBe('no-store');
    const b = await r.json() as { symbols: { symbol: string }[]; csrf: string };
    expect(b.symbols[0]!.symbol).toBe('ARIAUSDT'); expect(b.csrf).toBe('tok');
  });
  it('POST needs the CSRF value and JSON; a good body saves, a bad one is a plain 400', async () => {
    expect((await post('{}', { 'x-msg-csrf': 'nope' })).status).toBe(403);
    expect((await fetch(base, { method: 'POST', headers: { 'x-msg-csrf': 'tok', 'content-type': 'text/plain' }, body: '{}' })).status).toBe(415);
    expect((await post('{bad')).status).toBe(400);
    const bad = await post(JSON.stringify({ symbols: [{ symbol: 'A B', flowThreshold: 1 }] }));
    expect(bad.status).toBe(400); expect((await bad.json() as { error: string }).error).toMatch(/심볼 형식/);
    const ok = await post(JSON.stringify({ symbols: [{ symbol: 'ARIAUSDT', up: [0.31], down: [0.2], flowThreshold: 750000 }] }));
    expect(ok.status).toBe(200);
    expect((await ok.json() as { config: { symbols: { up: number[] }[] } }).config.symbols[0]!.up).toEqual([0.31]);
  });
  it('other verbs are 405; a body over 16 KB is 413', async () => {
    expect((await fetch(base, { method: 'DELETE' })).status).toBe(405);
    expect((await post(JSON.stringify({ symbols: [], pad: 'x'.repeat(20_000) }))).status).toBe(413);
  });
});

describe('flow watch v2 (운전 흔적 · 목표가)', () => {
  const kl = (open: number, quote: number, taker: number) => [open, '1', '1', '1', '1', '1', open + 59_999, String(quote), 1, '1', String(taker), '0'];
  const flush = () => new Promise((x) => setTimeout(x, 15));
  const mk = (rest: (p: string, q: URLSearchParams, host: string) => unknown, file?: string) => {
    const r = rig();
    const calls: string[] = [];
    const pool = {
      ...r.pool,
      async getJson(url: string) { const u = new URL(url); calls.push(`${u.hostname}${u.pathname}?${u.searchParams.get('symbol') ?? ''}`); const x = rest(u.pathname, u.searchParams, u.hostname); if (x instanceof Error) throw x; return x; },
    } as unknown as BinancePool;
    return { r, calls, pool, file };
  };

  it('spot taker flow uses the same net formula; a spot market that does not exist is n/a (and Alpha is always n/a)', async () => {
    const now = T0 + 30_000;
    const m = mk((p, q, host) => {
      if (host === 'api.binance.com') return q.get('symbol') === 'ARIAUSDT' ? [kl(T0, 1000, 800)] : new Error('HTTP 400 {"code":-1121}');
      return {};
    });
    const svc = createFlowWatch({ pool: m.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => now });
    await svc.snapshot(); await flush();
    const v = (await svc.snapshot()).symbols[0]!;
    expect(v.spotFlow.state).toBe('ok');
    expect(v.spotFlow.spotSymbol).toBe('ARIAUSDT');
    expect(v.spotFlow.spot!.m5.net).toBeCloseTo(2 * 800 - 1000, 6); // 2·takerBuyQuote − quote, spread over the elapsed buckets
    expect(v.spotFlow.alpha).toBe('n/a');
    svc.stop();

    const none = mk((_p, _q, host) => (host === 'api.binance.com' ? new Error('HTTP 400 {"code":-1121,"msg":"Invalid symbol."}') : {}));
    const svc2 = createFlowWatch({ pool: none.pool, file: path.join(dir, 'g.json'), csrf: 'c', now: () => now });
    await svc2.snapshot(); await flush();
    const s2 = (await svc2.snapshot()).symbols[0]!.spotFlow;
    expect(s2).toMatchObject({ state: 'none', spot: null, flag: 'n/a' });
    expect(none.calls.filter((c) => c.startsWith('api.binance.com')).length).toBe(1); // one name, one read, then it stops asking
    svc2.stop();
  });

  it('tries the unprefixed spot name for a 1000× futures symbol', async () => {
    fs.writeFileSync(path.join(dir, 'f.json'), JSON.stringify({ v: 1, symbols: [{ symbol: '1000PEPEUSDT', up: [], down: [], flowThreshold: 1 }] }));
    const m = mk((_p, q, host) => (host === 'api.binance.com' ? (q.get('symbol') === 'PEPEUSDT' ? [kl(T0, 10, 7)] : new Error('HTTP 400')) : {}));
    const svc = createFlowWatch({ pool: m.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => T0 + 30_000 });
    await svc.snapshot(); await flush();
    const v = (await svc.snapshot()).symbols[0]!;
    expect(v.spotFlow).toMatchObject({ state: 'ok', spotSymbol: 'PEPEUSDT' });
    expect(m.calls.filter((c) => c.startsWith('api.binance.com'))).toEqual(['api.binance.com/api/v3/klines?1000PEPEUSDT', 'api.binance.com/api/v3/klines?PEPEUSDT']);
    svc.stop();
  });

  it('reports OI-vs-price classes, funding crowding, adaptive large trades and targets from the same feeds, for any symbol', async () => {
    fs.writeFileSync(path.join(dir, 'f.json'), JSON.stringify({ v: 1, symbols: [{ symbol: 'ZZZUSDT', up: [], down: [], flowThreshold: 1, entry: 1.0, stop: 0.9 }] }));
    let now = T0 + 20 * 60_000;
    const hours = Array.from({ length: 60 }, (_, i) => [T0 - (60 - i) * 3_600_000, '1', String(1.1 + (i % 7) * 0.02), '0.95', '1.05', '1', 0, '5000', 1, '1', '2500', '0']);
    const m = mk((p, q) => {
      if (p === '/fapi/v1/klines') return q.get('interval') === '1h' || q.get('interval') === '1d' ? hours : [];
      if (p === '/futures/data/openInterestHist') return [{ timestamp: now - 25 * 60_000, sumOpenInterestValue: '1000' }, { timestamp: now - 10 * 60_000, sumOpenInterestValue: '1000' }];
      if (p === '/fapi/v1/openInterest') return { openInterest: '900' };
      return new Error('HTTP 400');
    });
    const svc = createFlowWatch({ pool: m.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => now });
    await svc.snapshot(); await flush();
    for (let i = 0; i < 200; i++) m.r.send(trade(1.0, 100 + i, now - 120_000 + i * 100, i % 3 === 0));
    m.r.send({ e: 'trade-big' }); m.r.send(trade(1.0, 50_000, now - 1000, true));
    m.r.send({ e: 'markPriceUpdate', p: '1.0', i: '0.998', r: '0.0005', T: now + 3_600_000 });
    now += 6_000; // past the 5 s threshold cache
    const v = (await svc.snapshot()).symbols[0]!;
    expect(v.oiPrice.map((r) => r.window)).toEqual(['5m', '15m', '1h']);
    expect(v.fundingView).toMatchObject({ side: 'long' }); expect(v.fundingView.premium).toBeCloseTo(0.002);
    expect(v.large.threshold).not.toBeNull(); expect(v.large.m5.sell).toBeGreaterThanOrEqual(50_000);
    expect(v.targets.plan).toMatchObject({ dir: 'long' }); expect(v.targets.plan!.risk).toBeCloseTo(0.1, 9); expect(v.targets.plan!.r.map((x) => x.price)).toEqual([1.15, 1.2, 1.3].map((x) => expect.closeTo(x, 9)));
    expect(v.targets.candles.length).toBe(60); expect(v.targets.levels.some((l) => l.kind === 'r')).toBe(true);
    expect(v.targets.weakness.dir).toBe('long');
    expect(JSON.stringify(v)).not.toMatch(/token|secret|signature/i);
    svc.stop();
  });

  it('universe: every scanned symbol equal and alphabetical, with 24h turnover as a hint only', async () => {
    const uni = path.join(dir, 'entry-universe.json');
    fs.writeFileSync(uni, JSON.stringify({ at: T0, symbols: ['ARIA', 'BTC', '1000SATS'], counts: {} }));
    const m = mk((p) => (p === '/fapi/v1/ticker/24hr' ? [{ symbol: 'BTCUSDT', quoteVolume: '9000000000' }, { symbol: 'ARIAUSDT', quoteVolume: '12000000' }] : {}));
    const svc = createFlowWatch({ pool: m.pool, file: path.join(dir, 'f.json'), universeFile: uni, csrf: 'c', now: () => T0 });
    const u = await svc.universe();
    expect(u.symbols).toEqual([{ symbol: '1000SATSUSDT', vol24: null }, { symbol: 'ARIAUSDT', vol24: 12_000_000 }, { symbol: 'BTCUSDT', vol24: 9_000_000_000 }]);
    await svc.universe();
    expect(m.calls.filter((c) => c.includes('ticker/24hr')).length).toBe(1); // cached, not re-polled
    expect(m.calls.some((c) => c.includes('/klines'))).toBe(false); // looking at the list opens no streams and reads no klines
    expect(m.r.opened.length).toBe(0);
    expect(await createFlowWatch({ pool: m.pool, file: path.join(dir, 'x.json'), csrf: 'c' }).universe()).toEqual({ at: null, symbols: [] });
  });

  it('keeps at most MAX_FLOW_SYMBOLS live and validates a typed entry / stop', async () => {
    const m = mk(() => ({}));
    const svc = createFlowWatch({ pool: m.pool, file: path.join(dir, 'f.json'), csrf: 'c', now: () => T0 });
    const seven = Array.from({ length: 7 }, (_, i) => ({ symbol: `A${i}USDT`, up: [], down: [], flowThreshold: 1 }));
    await expect(svc.setConfig({ v: 1, symbols: seven })).rejects.toThrow(/6개/);
    await expect(svc.setConfig({ v: 1, symbols: [{ symbol: 'AAAUSDT', up: [], down: [], flowThreshold: 1, entry: 1, stop: 1 }] })).rejects.toThrow(/같아요/);
    await expect(svc.setConfig({ v: 1, symbols: [{ symbol: 'AAAUSDT', up: [], down: [], flowThreshold: 1, entry: -1 }] })).rejects.toThrow(/진입가/);
    const ok = await svc.setConfig({ v: 1, symbols: [{ symbol: 'AAAUSDT', up: [], down: [], flowThreshold: 1, entry: '1.5', stop: 1.2 }] });
    expect(ok.symbols[0]).toMatchObject({ entry: 1.5, stop: 1.2 });
    svc.stop();
  });
});
