import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LINUX_PUBLIC_CAP, PoolBusyError, checkPublicStreams, checkPublicUrl, createBinancePool, hostsFromEnv, limitBackoff, poolFetchJson, poolFetchLike, relayHandler, socksConnect, weightOf,
  type HostCfg, type RawGet, type RawResponse, type WsConnect, type WsLike,
} from './binancePool';

const T0 = Date.UTC(2026, 10, 10, 14, 0, 0);
const HOSTS: HostCfg[] = [{ id: 'aws', socks: { host: '127.0.0.1', port: 18081 } }, { id: 'macmini', socks: { host: '127.0.0.1', port: 18082 } }, { id: 'linux', socks: null }];
const via = (s: HostCfg['socks']) => (s === null ? 'linux' : s.port === 18081 ? 'aws' : 'macmini');
type Plan = Record<string, (u: URL) => Partial<RawResponse> & { status?: number; text?: string; headers?: Record<string, string>; throws?: string }>;
function fake(plan: Plan) {
  const calls: { host: string; url: string }[] = [];
  const get: RawGet = async (u, socks) => {
    const host = via(socks); calls.push({ host, url: u.toString() });
    const r = plan[host]?.(u) ?? {};
    if (r.throws) throw new Error(r.throws);
    const h = r.headers ?? {};
    return { status: r.status ?? 200, text: r.text ?? '[]', header: (n) => h[n.toLowerCase()] ?? null };
  };
  return { get, calls };
}
const KL = 'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=4h&limit=12';

describe('allowlist', () => {
  it('takes public fapi paths only, never a signed query or another host', () => {
    expect(checkPublicUrl(KL).pathname).toBe('/fapi/v1/klines');
    expect(() => checkPublicUrl('https://fapi.binance.com/fapi/v3/account')).toThrow(/public path/);
    expect(() => checkPublicUrl('https://fapi.binance.com/fapi/v1/klines?symbol=X&timestamp=1&signature=ab')).toThrow(/signed/);
    expect(() => checkPublicUrl('https://api.binance.com/fapi/v1/klines')).toThrow(/public path/);
    expect(() => checkPublicUrl('https://evil.example.com/api/v3/klines')).toThrow(/allowlisted/);
    expect(() => checkPublicUrl('http://fapi.binance.com/fapi/v1/klines')).toThrow(/allowlisted/);
    expect(() => checkPublicUrl('https://fapi.binance.com/fapi/v1/order?symbol=X')).toThrow();
  });
  it('weights follow Binance (klines by limit, tickers without a symbol)', () => {
    expect(weightOf(new URL(KL))).toBe(1);
    expect(weightOf(new URL('https://fapi.binance.com/fapi/v1/klines?limit=301'))).toBe(2);
    expect(weightOf(new URL('https://fapi.binance.com/fapi/v1/klines?limit=1500'))).toBe(10);
    expect(weightOf(new URL('https://fapi.binance.com/fapi/v1/ticker/24hr'))).toBe(40);
    expect(weightOf(new URL('https://fapi.binance.com/fapi/v2/ticker/price'))).toBe(2);
  });
  it('hosts from env: loopback SOCKS only, linux always last; off = linux alone', () => {
    expect(hostsFromEnv(undefined).map((h) => h.id)).toEqual(['aws', 'macmini', 'linux']);
    expect(hostsFromEnv('off')).toEqual([{ id: 'linux', socks: null }]);
    expect(hostsFromEnv('aws=10.0.0.5:1080,macmini=127.0.0.1:19000').map((h) => [h.id, h.socks?.port ?? null])).toEqual([['macmini', 19000], ['linux', null]]);
  });
});

const SPOT = 'https://api.binance.com/api/v3/klines?symbol=ARIAUSDT&interval=1m&limit=20';
describe('spot klines', () => {
  it('allows only the public spot klines path: no account, order or signed spot call', () => {
    expect(checkPublicUrl(SPOT).pathname).toBe('/api/v3/klines');
    for (const bad of ['https://api.binance.com/api/v3/account', 'https://api.binance.com/api/v3/order?symbol=X', 'https://api.binance.com/sapi/v1/capital/config/getall', 'https://api.binance.com/api/v3/userDataStream'])
      expect(() => checkPublicUrl(bad)).toThrow(/public path/);
    expect(() => checkPublicUrl(`${SPOT}&timestamp=1&signature=ab`)).toThrow(/signed/);
    expect(() => checkPublicUrl('https://api.binance.com/api/v3/klines?symbol=X&apiKey=k')).toThrow(/signed/);
    expect(() => checkPublicUrl('https://fapi.binance.com/api/v3/klines')).toThrow(/public path/);
  });
  it('never leaves from the linux IP, and does not touch the fapi weight counters', async () => {
    const { get, calls } = fake({ aws: () => ({ headers: { 'x-mbx-used-weight-1m': '5000' } }), macmini: () => ({ throws: 'socks: ECONNREFUSED' }) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    await pool.getJson(SPOT);
    expect(calls.map((c) => c.host)).toEqual(['aws']);
    expect(pool.status().find((h) => h.id === 'aws')!.used).toBeNull();
    await expect(createBinancePool({ klineMaxBars: 0, hosts: [{ id: 'linux', socks: null }], get, now: () => T0 }).getJson(SPOT)).rejects.toBeInstanceOf(PoolBusyError);
    expect(calls.every((c) => c.host !== 'linux')).toBe(true);
  });
  it('a 400 (no such spot market) passes through as an HTTP 400 error, not a host backoff', async () => {
    const { get } = fake({ aws: () => ({ status: 400, text: '{"code":-1121,"msg":"Invalid symbol."}' }) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    await expect(pool.getJson(SPOT)).rejects.toThrow(/HTTP 400/);
    expect(pool.status().find((h) => h.id === 'aws')!.state).toBe('ok');
  });
});

describe('dispatch', () => {
  it('remote hosts first, least used; linux untouched while they are fine', async () => {
    const { get, calls } = fake({ aws: () => ({ headers: { 'x-mbx-used-weight-1m': '300' } }), macmini: () => ({ headers: { 'x-mbx-used-weight-1m': '20' } }) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    await pool.getJson(KL); await pool.getJson(KL); await pool.getJson(KL);
    expect(calls.map((c) => c.host)).toEqual(['aws', 'macmini', 'macmini']);
    expect(pool.status().find((h) => h.id === 'linux')).toMatchObject({ state: 'idle', requests: 0 });
  });
  it('418 on one host → that host backs off until Binance\'s ban end, the same call fails over', async () => {
    const ban = T0 + 3_600_000;
    const { get, calls } = fake({ aws: () => ({ status: 418, text: `{"code":-1003,"msg":"Way too many requests; IP(1.2.3.4) banned until ${ban}."}` }) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    await expect(pool.getJson(KL)).resolves.toEqual([]);
    expect(calls.map((c) => c.host)).toEqual(['aws', 'macmini']);
    const aws = pool.status().find((h) => h.id === 'aws')!;
    expect(aws).toMatchObject({ state: 'backoff', backoffUntil: ban + 5_000, lastError: 'HTTP 418 -1003' });
    expect(JSON.stringify(pool.status())).not.toContain('1.2.3.4');
    await pool.getJson(KL);
    expect(calls.at(-1)!.host).toBe('macmini');
  });
  it('a dead tunnel is "down" for 30 s, then tried again', async () => {
    const clock = { t: T0 };
    let dead = true;
    const { get, calls } = fake({ aws: () => (dead ? { throws: 'socks: ECONNREFUSED' } : {}) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => clock.t });
    await pool.getJson(KL);
    expect(calls.map((c) => c.host)).toEqual(['aws', 'macmini']);
    expect(pool.status()[0]).toMatchObject({ state: 'down', lastError: 'socks: ECONNREFUSED' });
    expect(pool.backoffOf('aws')).toBe(0); // down is not a ban
    clock.t += 31_000; dead = false;
    expect(pool.status()[0]).toMatchObject({ state: 'down', backoffUntil: null }); // still down until a retry answers
    await pool.getJson(KL);
    expect(calls.at(-1)!.host).toBe('aws');
    expect(pool.status()[0]).toMatchObject({ state: 'ok', lastError: null });
  });
  it('linux only as the last resort and only under its cap (the account keeps the rest of the IP minute)', async () => {
    const { get, calls } = fake({ aws: () => ({ throws: 'socks: ECONNREFUSED' }), macmini: () => ({ throws: 'socks: ECONNREFUSED' }), linux: () => ({ headers: { 'x-mbx-used-weight-1m': '120' } }) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    await pool.getJson(KL);
    expect(calls.map((c) => c.host)).toEqual(['aws', 'macmini', 'linux']);
    // the account's own answers report the IP's weight: over the cap, no public call goes out on linux
    pool.noteLinux(200, LINUX_PUBLIC_CAP + 1);
    const before = calls.length;
    await expect(pool.getJson(KL)).rejects.toBeInstanceOf(PoolBusyError);
    expect(calls.length).toBe(before);
    expect(pool.nextFree()).toBe(Math.min(T0 + 60_000, pool.status()[0]!.backoffUntil!));
  });
  it('an account 418 on linux backs linux off for public calls too (one IP, one ban)', async () => {
    const { get, calls } = fake({ aws: () => ({ throws: 'x' }), macmini: () => ({ throws: 'x' }) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    pool.noteLinux(418, 2500, '"code":-1003 banned until 1794330000000', 7200);
    expect(pool.backoffOf('linux')).toBe(1794330000000 + 5_000);
    await expect(pool.getJson(KL)).rejects.toThrow(/banned until \d+/);
    expect(calls.filter((c) => c.host === 'linux')).toEqual([]);
  });
  it('every host limited → PoolBusyError naming the earliest end (the scanner parses "banned until")', async () => {
    const { get } = fake({ aws: () => ({ status: 429, headers: { 'retry-after': '120' } }), macmini: () => ({ status: 429, headers: { 'retry-after': '600' } }), linux: () => ({ status: 418 }) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    const err = await pool.getJson(KL).catch((e: unknown) => e) as PoolBusyError;
    expect(err).toBeInstanceOf(PoolBusyError);
    expect(err.until).toBe(T0 + 120_000);
    expect(err.message).toContain(`banned until ${T0 + 120_000}`);
  });
  it('backoffs survive a restart', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pool-')), 'egress.json');
    const { get } = fake({ aws: () => ({ status: 418 }) });
    const a = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0, stateFile: file });
    await a.getJson(KL);
    // persist() is a queued mkdir -> writeFile(tmp) -> rename; wait for the rename (the file appearing) instead of guessing a delay
    await vi.waitFor(() => { expect(fs.existsSync(file)).toBe(true); }, { timeout: 30_000, interval: 5 });
    expect((fs.statSync(file).mode & 0o777).toString(8)).toBe('600');
    const { get: get2, calls } = fake({});
    const b = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get: get2, now: () => T0 + 1000, stateFile: file });
    await b.getJson(KL);
    expect(calls.map((c) => c.host)).toEqual(['macmini']);
  });
  it('limitBackoff: ban end > Retry-After > 2^n minutes, at least 2 min', () => {
    expect(limitBackoff(T0, 1, '', null)).toBe(T0 + 120_000);
    expect(limitBackoff(T0, 3, '', null)).toBe(T0 + 480_000);
    expect(limitBackoff(T0, 9, '', null)).toBe(T0 + 1_800_000);
    expect(limitBackoff(T0, 1, '', 30)).toBe(T0 + 120_000);
    expect(limitBackoff(T0, 1, '', 900)).toBe(T0 + 900_000);
    expect(limitBackoff(T0, 1, `banned until ${T0 + 7_200_000}`, 30)).toBe(T0 + 7_205_000);
  });
});

describe('adapters', () => {
  it('poolFetchJson: fapi through the pool, the lab untouched', async () => {
    const { get, calls } = fake({});
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    const other: string[] = [];
    const f = poolFetchJson(pool, async (u) => { other.push(u); return { lab: true }; });
    await f(KL, 1000); await f('http://127.0.0.1:8792/lab/api/entries?symbols=BTC', 1000);
    expect(calls.length).toBe(1); expect(other).toEqual(['http://127.0.0.1:8792/lab/api/entries?symbols=BTC']);
  });
  it('poolFetchLike: a busy pool answers 429 (the replay service then falls back to Bybit)', async () => {
    const { get } = fake({ aws: () => ({ status: 418 }), macmini: () => ({ status: 418 }), linux: () => ({ status: 418 }) });
    const pool = createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => T0 });
    const r = await poolFetchLike(pool)(KL, { signal: new AbortController().signal, headers: {} });
    expect(r).toMatchObject({ ok: false, status: 429 });
  });
});

describe('relay', () => {
  let srv: http.Server | null = null;
  afterEach(() => { srv?.close(); srv = null; });
  const listen = async (h: http.RequestListener) => { srv = http.createServer(h); await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r)); return (srv.address() as net.AddressInfo).port; };
  it('passes public GETs through and names the egress; refuses anything else', async () => {
    const { get, calls } = fake({ aws: () => ({ text: '{"serverTime":1}', headers: { 'x-mbx-used-weight-1m': '7' } }) });
    const port = await listen(relayHandler(createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get, now: () => Date.now() })));
    const ok = await fetch(`http://127.0.0.1:${port}/fapi/v1/time`);
    expect(ok.status).toBe(200); expect(ok.headers.get('x-msg-egress')).toBe('aws'); expect(await ok.json()).toEqual({ serverTime: 1 });
    expect((await fetch(`http://127.0.0.1:${port}/fapi/v3/account`)).status).toBe(403);
    expect((await fetch(`http://127.0.0.1:${port}/fapi/v1/klines?symbol=X&signature=a`)).status).toBe(403);
    expect((await fetch(`http://127.0.0.1:${port}/fapi/v1/time`, { method: 'POST' })).status).toBe(405);
    expect(calls.length).toBe(1);
  });
  it('every host limited → 429 with Retry-After and a -1003 body', async () => {
    const { get } = fake({ aws: () => ({ status: 418 }), macmini: () => ({ status: 418 }), linux: () => ({ status: 418 }) });
    const port = await listen(relayHandler(createBinancePool({ klineMaxBars: 0, hosts: HOSTS, get })));
    const r = await fetch(`http://127.0.0.1:${port}/fapi/v1/time`);
    expect(r.status).toBe(429); expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await r.json()) as { code: number }).code).toBe(-1003);
  });
});

describe('socks5', () => {
  let srv: net.Server | null = null;
  afterEach(() => { srv?.close(); srv = null; });
  it('CONNECT by host name, then the stream is the target\'s', async () => {
    let asked = '';
    srv = net.createServer((c) => {
      let stage = 0;
      c.on('data', (b: Buffer) => {
        if (stage === 0) { expect([...b]).toEqual([5, 1, 0]); c.write(Buffer.from([5, 0])); stage = 1; return; }
        if (stage === 1) {
          const len = b[4]!; asked = `${b.subarray(5, 5 + len).toString()}:${b.readUInt16BE(5 + len)}`;
          c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          c.write('hello'); stage = 2;
        }
      });
    });
    await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r));
    const s = await socksConnect({ host: '127.0.0.1', port: (srv.address() as net.AddressInfo).port }, 'fapi.binance.com', 443, 2000);
    const got = await new Promise<string>((r) => s.once('data', (b: Buffer) => r(b.toString())));
    s.destroy();
    expect(asked).toBe('fapi.binance.com:443'); expect(got).toBe('hello');
  });
  it('a refused proxy rejects (the pool marks the host down)', async () => {
    srv = net.createServer(); await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r));
    const port = (srv.address() as net.AddressInfo).port; srv.close(); srv = null;
    await expect(socksConnect({ host: '127.0.0.1', port }, 'fapi.binance.com', 443, 2000)).rejects.toThrow(/socks: ECONNREFUSED/);
  });
});

describe('public streams', () => {
  it('only aggTrade / markPrice / diff-depth market streams; no listenKey, no odd names, no flood', () => {
    expect(checkPublicStreams(['ariausdt@aggTrade', 'ariausdt@markPrice@1s'])).toBe('/market/stream?streams=ariausdt@aggTrade/ariausdt@markPrice@1s');
    expect(checkPublicStreams(['ariausdt@depth@500ms'])).toBe('/public/stream?streams=ariausdt@depth@500ms');
    expect(() => checkPublicStreams(['ariausdt@aggTrade', 'ariausdt@depth@500ms'])).toThrow(/separate/);
    for (const bad of ['0123456789abcdef0123456789abcdef0123456789abcdef', 'ariausdt@account', 'ariausdt@bookTicker', '!ticker@arr', 'a/b@aggTrade', 'ariausdt@depth@5ms', 'ARIAUSDT@aggTrade']) expect(() => checkPublicStreams([bad])).toThrow(/public stream/);
    expect(() => checkPublicStreams([])).toThrow(); expect(() => checkPublicStreams(Array(9).fill('ariausdt@aggTrade'))).toThrow();
  });

  class FakeWs extends EventEmitter implements WsLike {
    terminated = false;
    terminate() { this.terminated = true; this.emit('close'); }
  }
  const wsRig = (script: (n: number, socks: number) => FakeWs | Error) => {
    const tries: { socks: number; path: string }[] = [], socks: FakeWs[] = [];
    const ws: WsConnect = async (p, s) => { tries.push({ socks: s.port, path: p }); const r = script(tries.length, s.port); if (r instanceof Error) throw r; socks.push(r); return r; };
    return { ws, tries, socks };
  };
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

  it('connects through the first remote host, hands over parsed frames, and never touches linux', async () => {
    const rig = wsRig(() => new FakeWs());
    const pool = createBinancePool({ hosts: HOSTS, ws: rig.ws, now: () => T0 });
    const got: unknown[] = [], states: string[] = [];
    const h = pool.openStream(['ariausdt@aggTrade'], (m) => got.push(m), (e) => states.push(`${e.state}:${e.host}`));
    await flush();
    rig.socks[0]!.emit('open'); rig.socks[0]!.emit('message', Buffer.from('{"stream":"x","data":{"p":"1"}}')); rig.socks[0]!.emit('message', Buffer.from('not json'));
    expect(rig.tries).toEqual([{ socks: 18081, path: '/market/stream?streams=ariausdt@aggTrade' }]);
    expect(got).toEqual([{ stream: 'x', data: { p: '1' } }]);
    expect(states).toEqual(['connecting:aws', 'open:aws']);
    expect(h.state()).toMatchObject({ state: 'open', host: 'aws' });
    h.close();
    expect(rig.socks[0]!.terminated).toBe(true);
  });

  it('a 429 on the upgrade backs that host off and the retry goes to the next remote host', async () => {
    vi.useFakeTimers({ now: T0 });
    try {
      const rig = wsRig(() => new FakeWs());
      const pool = createBinancePool({ hosts: HOSTS, ws: rig.ws });
      const h = pool.openStream(['ariausdt@aggTrade'], () => undefined);
      await vi.advanceTimersByTimeAsync(0);
      const res = Object.assign(new EventEmitter(), { statusCode: 429, headers: { 'retry-after': '120' } });
      rig.socks[0]!.emit('unexpected-response', {}, res);
      res.emit('data', Buffer.from('{"code":-1003}')); res.emit('end');
      expect(pool.status().find((x) => x.id === 'aws')!.state).toBe('backoff');
      expect(h.state()).toMatchObject({ state: 'backoff', host: 'aws', error: 'HTTP 429' });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(rig.tries.map((t) => t.socks)).toEqual([18081, 18082]);
      h.close();
    } finally { vi.useRealTimers(); }
  });

  it('a dead tunnel marks the host down and fails over; with no remote host the stream is unavailable (linux is never used)', async () => {
    vi.useFakeTimers({ now: T0 });
    try {
      const rig = wsRig((n) => (n === 1 ? new Error('socks: ECONNREFUSED') : new FakeWs()));
      const pool = createBinancePool({ hosts: HOSTS, ws: rig.ws });
      const h = pool.openStream(['ariausdt@aggTrade'], () => undefined);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(pool.status().find((x) => x.id === 'aws')).toMatchObject({ state: 'down', lastError: 'socks: ECONNREFUSED' });
      expect(rig.tries.map((t) => t.socks)).toEqual([18081, 18082]);
      h.close();

      const solo = wsRig(() => new FakeWs());
      const p2 = createBinancePool({ hosts: hostsFromEnv('off'), ws: solo.ws });
      const h2 = p2.openStream(['ariausdt@aggTrade'], () => undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(h2.state()).toMatchObject({ state: 'unavailable' });
      expect(solo.tries).toEqual([]);
      h2.close();
    } finally { vi.useRealTimers(); }
  });

  it('an open stream that closes reconnects; a stream that goes silent is torn down', async () => {
    vi.useFakeTimers({ now: T0 });
    try {
      const rig = wsRig(() => new FakeWs());
      const pool = createBinancePool({ hosts: HOSTS, ws: rig.ws });
      const h = pool.openStream(['ariausdt@aggTrade'], () => undefined);
      await vi.advanceTimersByTimeAsync(0);
      rig.socks[0]!.emit('open');
      await vi.advanceTimersByTimeAsync(36_000); // no frame for > 30 s
      expect(rig.socks[0]!.terminated).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(rig.tries.length).toBe(2);
      h.close();
    } finally { vi.useRealTimers(); }
  });
});
