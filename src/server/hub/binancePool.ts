/**
 * 공개 시세 IP 분산: every public (unsigned) Binance USDⓈ-M GET the hub makes — the 타점 scanner, its klines and
 * tickers, the 4h cycle profiles, the coach's candles, and the lab's finder through the loopback relay below — goes out
 * through one of several egress hosts, each its own public IP:
 *
 *   linux    this box, direct. It is also where the signed account reads go (hub/binanceAccount.ts, never through here),
 *            so it is the last choice for public data and only while its `x-mbx-used-weight-1m` is under a small cap —
 *            the rest of the IP's minute stays reserved for the account (owner, 2026-11-10).
 *   aws      QUANT's AWS box, a SOCKS5 tunnel on 127.0.0.1 (scripts/binance-relay/aws-tunnel.sh: ssh -D over the
 *            MacBook hop; nothing is installed on AWS).
 *   macmini  the home Mac mini, a reverse SOCKS5 it opens to this box (`ssh -N -R 127.0.0.1:18082 linux`).
 *
 * Per host: the used weight Binance reports (estimated before the answer, then the header), a backoff after 418 / 429
 * / -1003 (Binance's "banned until", else `Retry-After`, else 2 → 30 min doubling) or after a dead tunnel (30 s → 5 min),
 * and fail-over to the next host. Only GETs to an allowlist of public paths; a query carrying `signature` / `timestamp`
 * is refused, and no header but `accept` / `user-agent` is ever sent — a key cannot leave this box through a tunnel.
 *
 * Every Binance call MSG makes goes through here (the signed account reads report to `noteLinux` / ask `backoffOf`), so
 * this is also where the IP budget shared with NEXUS is kept (hub/ipBudget.ts): a call on linux asks it first and tells it
 * the header after, and a 418 / 429 on linux becomes everyone's cooldown. Answers are cached briefly (identical calls
 * share one), and history that cannot change any more (an `endTime` in the past) for longer.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { WebSocket } from 'ws';
import type { IpBudget } from './ipBudget';
import { createKlineCache, KLINE_ENTRY_BARS_DEFAULT, KLINE_MAX_BARS_DEFAULT, type KlineStats } from './klineCache';

export const FAPI_HOST = 'fapi.binance.com';
/** Binance spot REST. Public, unsigned klines only (the flow watch's spot-vs-futures panel); its own 6000/min weight, so it never counts against the fapi budget below. */
export const SPOT_HOST = 'api.binance.com';
export const SPOT_PATHS: readonly string[] = ['/api/v3/klines'];
/** Public USDⓈ-M market streams (wss, no key, no account stream). Only through the remote hosts' SOCKS tunnels, never this box. */
export const FSTREAM_HOST = 'fstream.binance.com';
/** The only stream names `openStream` will subscribe to: aggTrade, markPrice, diff depth. A `listenKey` stream cannot match. */
const STREAM_RE = /^[a-z0-9]{3,30}@(aggTrade|markPrice(@1s)?|depth(@(100|250|500)ms)?)$/;
/** The only paths the pool (and the relay) will fetch — public market data, no account, no order endpoint. */
export const PUBLIC_PATHS: readonly string[] = [
  '/fapi/v1/klines', '/fapi/v1/continuousKlines', '/fapi/v1/markPriceKlines', '/fapi/v1/exchangeInfo', '/fapi/v1/time', '/fapi/v1/ping',
  '/fapi/v1/ticker/price', '/fapi/v2/ticker/price', '/fapi/v1/ticker/24hr', '/fapi/v1/ticker/bookTicker', '/fapi/v1/premiumIndex',
  '/fapi/v1/fundingRate', '/fapi/v1/fundingInfo', '/fapi/v1/openInterest', '/fapi/v1/depth', '/fapi/v1/aggTrades',
  '/futures/data/openInterestHist', '/futures/data/takerlongshortRatio', '/futures/data/globalLongShortAccountRatio', '/futures/data/topLongShortPositionRatio',
];
/** Binance's IP limit is 2400 a minute; a remote host is used up to this, then the next one. */
export const REMOTE_CAP = 1500;
/**
 * Public calls on linux only while the IP's minute (every process on the box counts: NEXUS, collectors, …) is under
 * this; the other 1400 of Binance's 2400 stay for the account reads and the box's other users. MSG_BINANCE_LINUX_CAP.
 */
export const LINUX_PUBLIC_CAP = 1000;
export const BAN_BASE_MS = 2 * 60_000;
export const BAN_MAX_MS = 30 * 60_000;
export const DOWN_BASE_MS = 30_000;
export const DOWN_MAX_MS = 5 * 60_000;
const BODY_MAX_BYTES = 8_000_000;
const MINUTE = 60_000;
/** Identical GETs within this share one answer. */
export const CACHE_TTL_MS = 2_000;
/** History with an `endTime` over a minute ago cannot change: kept this long. */
export const HISTORY_TTL_MS = 30 * 60_000;
const CACHE_MAX = 500;
const HISTORY_RE = /(klines|fundingRate|\/futures\/data\/\w+)$/i;

export type HostId = 'linux' | 'aws' | 'macmini';
export const HOST_KO: Record<HostId, string> = { linux: '리눅스', aws: 'AWS', macmini: '맥미니' };
export interface HostCfg { id: HostId; /** null = direct; else a SOCKS5 proxy on loopback. */ socks: { host: string; port: number } | null }
/** One host's state as the snapshot and the page show it. */
export interface HostStatus {
  id: HostId; label: string; via: 'direct' | 'socks';
  state: 'ok' | 'backoff' | 'down' | 'idle';
  /** Weight Binance last reported for this IP in the current minute (null = no answer this minute). */ used: number | null;
  cap: number; backoffUntil: number | null; lastError: string | null; lastOkAt: number | null; requests: number;
}

/** Binance's request weight for a public USDⓈ-M GET (documented values; unknown paths count 5). */
export function weightOf(u: URL): number {
  const p = u.pathname, q = u.searchParams;
  if (/klines$/i.test(p)) { const l = Number(q.get('limit') ?? 500); return l < 100 ? 1 : l < 500 ? 2 : l <= 1000 ? 5 : 10; }
  if (p === '/fapi/v1/ticker/24hr') return q.has('symbol') ? 1 : 40;
  if (p.endsWith('/ticker/price') || p === '/fapi/v1/ticker/bookTicker') return q.has('symbol') ? 1 : 2;
  if (p === '/fapi/v1/premiumIndex') return q.has('symbol') ? 1 : 10;
  if (p === '/fapi/v1/depth') { const l = Number(q.get('limit') ?? 500); return l <= 50 ? 2 : l <= 100 ? 5 : l <= 500 ? 10 : 20; }
  if (p === '/fapi/v1/aggTrades') return 20;
  if (p === '/fapi/v1/exchangeInfo' || p === '/fapi/v1/time' || p === '/fapi/v1/ping' || p === '/fapi/v1/openInterest' || p === '/fapi/v1/fundingRate' || p === '/fapi/v1/fundingInfo' || p.startsWith('/futures/data/')) return 1;
  return 5;
}

/** Throws unless `url` is https://fapi.binance.com (or the spot host) + an allowlisted public path with no signing parameter. */
export function checkPublicUrl(url: string): URL {
  const u = new URL(url);
  if (u.protocol !== 'https:' || (u.hostname !== FAPI_HOST && u.hostname !== SPOT_HOST) || u.port !== '' || u.username || u.password) throw new Error('binance pool: not allowlisted');
  if (!(u.hostname === SPOT_HOST ? SPOT_PATHS : PUBLIC_PATHS).includes(u.pathname)) throw new Error('binance pool: not a public path');
  for (const k of u.searchParams.keys()) if (/^(signature|timestamp|recvwindow|apikey)$/i.test(k)) throw new Error('binance pool: signed request refused');
  return u;
}

/** Whether an answer says "this IP is limited": 418 / 429, or -1003 in the body. */
export const isLimitAnswer = (status: number, body: string): boolean => status === 418 || status === 429 || /"code"\s*:\s*-1003\b|banned until/i.test(body);
/** "banned until 1794275871432" in a -1003 body. */
export function bannedUntilOf(body: string): number | null {
  const m = /banned until (\d{12,14})/.exec(body);
  return m ? Number(m[1]) : null;
}
/** Backoff end after a limit answer: Binance's ban end, else Retry-After, else 2^n minutes; never earlier than 2 min. */
export function limitBackoff(now: number, fails: number, body: string, retryAfterS: number | null): number {
  const exp = Math.min(BAN_MAX_MS, BAN_BASE_MS * 2 ** Math.max(0, fails - 1));
  const ban = bannedUntilOf(body);
  if (ban !== null) return Math.max(ban + 5_000, now + BAN_BASE_MS);
  if (retryAfterS !== null && retryAfterS > 0) return Math.max(now + retryAfterS * 1000, now + BAN_BASE_MS);
  return now + exp;
}

/* ───────── transport ───────── */

export interface RawResponse { status: number; header: (name: string) => string | null; text: string }
/** One GET through `socks` (or direct when null); resolves for any HTTP status, rejects on a network failure / timeout. */
export type RawGet = (u: URL, socks: HostCfg['socks'], timeoutMs: number) => Promise<RawResponse>;

/** SOCKS5, no auth, CONNECT by host name (the proxy side resolves it). Resolves with the connected socket. */
export function socksConnect(proxy: { host: string; port: number }, host: string, port: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect(proxy.port, proxy.host);
    let buf = Buffer.alloc(0), stage = 0;
    const timer = setTimeout(() => done(new Error('socks: timeout')), timeoutMs);
    const done = (err: Error | null) => {
      clearTimeout(timer); s.removeAllListeners('data'); s.removeAllListeners('error');
      if (err) { s.destroy(); reject(err); } else resolve(s);
    };
    s.once('connect', () => s.write(Buffer.from([5, 1, 0])));
    s.on('error', (e) => done(new Error(`socks: ${(e as NodeJS.ErrnoException).code ?? e.message}`)));
    s.on('data', (c: Buffer) => {
      buf = Buffer.concat([buf, c]);
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[0] !== 5 || buf[1] !== 0) return done(new Error('socks: auth refused'));
        buf = buf.subarray(2); stage = 1;
        const h = Buffer.from(host, 'utf8');
        s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 0xff])]));
      }
      if (stage === 1) {
        if (buf.length < 5) return;
        if (buf[1] !== 0) return done(new Error(`socks: connect refused (${buf[1]})`));
        const need = buf[3] === 1 ? 10 : buf[3] === 4 ? 22 : 7 + buf[4]!;
        if (buf.length < need) return;
        if (buf.length > need) s.unshift(buf.subarray(need));
        done(null);
      }
    });
  });
}

/** The production transport: TLS to fapi (through the SOCKS tunnel when given), GET, no redirects, bounded body. */
export const rawGet: RawGet = (u, socks, timeoutMs) => new Promise<RawResponse>((resolve, reject) => {
  const deadline = setTimeout(() => { req?.destroy(new Error('timeout')); }, timeoutMs);
  let req: http.ClientRequest | undefined;
  const fail = (e: unknown) => { clearTimeout(deadline); reject(new Error(e instanceof Error ? e.message.replace(/https?:\/\/\S+/g, '…') : 'network')); };
  const start = (sock: net.Socket | null) => {
    const opts: https.RequestOptions = { host: u.hostname, path: `${u.pathname}${u.search}`, method: 'GET', headers: { accept: 'application/json', 'user-agent': 'msg-pool/1' } };
    if (sock) { const t = tls.connect({ socket: sock, servername: u.hostname }); opts.createConnection = () => t; } // no agent: node then uses createConnection
    req = https.request(opts, (res: IncomingMessage) => {
      const chunks: Buffer[] = []; let bytes = 0;
      res.on('data', (c: Buffer) => { bytes += c.length; if (bytes > BODY_MAX_BYTES) { res.destroy(new Error('body too large')); return; } chunks.push(c); });
      res.on('error', fail);
      res.on('end', () => {
        clearTimeout(deadline);
        const h = res.headers;
        resolve({ status: res.statusCode ?? 0, header: (n) => { const v = h[n.toLowerCase()]; return v === undefined ? null : Array.isArray(v) ? v.join(',') : v; }, text: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('error', fail);
    req.end();
  };
  if (!socks) start(null);
  else socksConnect(socks, u.hostname, 443, timeoutMs).then(start, fail);
});

/* ───────── pool ───────── */

interface HostState { cfg: HostCfg; used: number; usedMinute: number; backoffUntil: number; /** The shared IP budget said wait (linux only; not a ban, not persisted). */ budgetUntil: number; fails: number; lastError: string | null; lastOkAt: number | null; requests: number; down: boolean }
interface Persisted { v: 1; hosts: { id: HostId; backoffUntil: number; fails: number; lastError: string | null; down: boolean }[] }

export interface PoolDeps {
  hosts: HostCfg[];
  get?: RawGet;
  now?: () => number;
  /** Where host backoffs survive a restart (a restart must not walk straight back into a ban); none = memory only. */
  stateFile?: string;
  timeoutMs?: number;
  /** WebSocket transport for `openStream` (tests). */
  ws?: WsConnect;
  /** Overrides LINUX_PUBLIC_CAP / REMOTE_CAP. */
  linuxCap?: number;
  remoteCap?: number;
  /** The IP budget shared with NEXUS for linux (hub/ipBudget.ts); none = the pool's own caps only. */
  budget?: IpBudget;
  /** Identical GETs within this share one answer (the server: CACHE_TTL_MS); 0 / none = only past history is cached. */
  cacheTtlMs?: number;
  /** Shared kline store (klineCache.ts): total bars / bars per symbol+interval. 0 = store off (every kline goes upstream as before). */
  klineMaxBars?: number;
  klineEntryBars?: number;
}
/** The slice of a WebSocket the pool uses (the `ws` client in production, a fake in tests). */
export interface WsLike {
  on(ev: 'open', f: () => void): unknown;
  on(ev: 'message', f: (data: { toString(): string }) => void): unknown;
  on(ev: 'close' | 'error', f: (e?: unknown) => void): unknown;
  on(ev: 'unexpected-response', f: (req: unknown, res: IncomingMessage) => void): unknown;
  terminate(): void;
}
/** Opens `wss://fstream…<path>` through `socks`; the production one is `rawWs`. */
export type WsConnect = (path: string, socks: NonNullable<HostCfg['socks']>, timeoutMs: number) => Promise<WsLike>;

/** The production stream transport: SOCKS5 CONNECT → TLS → the `ws` client over that socket. Only the user-agent is sent. */
export const rawWs: WsConnect = async (p, socks, timeoutMs) => {
  const sock = await socksConnect(socks, FSTREAM_HOST, 443, timeoutMs);
  const ws = new WebSocket(`wss://${FSTREAM_HOST}${p}`, { handshakeTimeout: timeoutMs, headers: { 'user-agent': 'msg-pool/1' }, createConnection: () => tls.connect({ socket: sock, servername: FSTREAM_HOST }) as net.Socket });
  ws.on('close', () => sock.destroy());
  return ws as unknown as WsLike;
};

export type StreamState = 'connecting' | 'open' | 'backoff' | 'unavailable';
export interface StreamEvent { state: StreamState; host: HostId | null; error: string | null }
export interface StreamHandle { close(): void; state(): StreamEvent }

/** Throws unless every stream is an allowlisted public market stream; returns the combined-stream path. */
export function checkPublicStreams(streams: readonly string[]): string {
  if (streams.length === 0 || streams.length > 8) throw new Error('binance pool: bad stream count');
  for (const s of streams) if (!STREAM_RE.test(s)) throw new Error('binance pool: not a public stream');
  // Binance serves depth on /public and trades / mark price on /market; a connection carries only one kind.
  const depth = streams.filter((s) => s.includes('@depth')).length;
  if (depth !== 0 && depth !== streams.length) throw new Error('binance pool: depth and trade streams need separate connections');
  return `/${depth ? 'public' : 'market'}/stream?streams=${streams.join('/')}`;
}

export class PoolBusyError extends Error {
  constructor(public until: number) { super(`binance pool: every host limited · banned until ${until}`); this.name = 'PoolBusyError'; }
}
export interface BinancePool {
  /** GET a public fapi URL through the first usable host; parsed JSON, or throws `HTTP <status> <body>` / PoolBusyError. */
  getJson(url: string, timeoutMs?: number): Promise<unknown>;
  /** The raw answer (status + body text), for the relay. */
  get(url: string, timeoutMs?: number): Promise<RawResponse & { host: HostId }>;
  /**
   * One combined public market-data WebSocket (`streams` like `ariausdt@aggTrade`), kept open: reconnects with backoff, moves
   * to the next remote host after a 418 / 429 / dead tunnel, and is `unavailable` when no remote tunnel is configured —
   * the stream never leaves from this box's own IP. Frames reach `onMessage` as parsed JSON (`{stream, data}`).
   */
  openStream(streams: readonly string[], onMessage: (msg: unknown) => void, onState?: (e: StreamEvent) => void): StreamHandle;
  /** The linux IP's own answers to the signed account reads: weight and limits count for the shared IP. */
  noteLinux(status: number, usedWeight: number | null, body?: string, retryAfterS?: number | null): void;
  /** Earliest time any host can be used again (now when one is usable). */
  nextFree(): number;
  /** A host's backoff end (0 when none) — the account reads stay off linux while it is limited. */
  backoffOf(id: HostId): number;
  status(): HostStatus[];
  /** Read-only counters of the shared kline store (null when it is off). */
  klineStats(): KlineStats | null;
}

export function createBinancePool(deps: PoolDeps): BinancePool {
  const now = deps.now ?? Date.now;
  const get = deps.get ?? rawGet;
  const wsConnect = deps.ws ?? rawWs;
  const timeout = deps.timeoutMs ?? 20_000;
  const hosts: HostState[] = deps.hosts.map((cfg) => ({ cfg, used: 0, usedMinute: 0, backoffUntil: 0, budgetUntil: 0, fails: 0, lastError: null, lastOkAt: null, requests: 0, down: false }));
  const byId = (id: HostId) => hosts.find((h) => h.cfg.id === id);
  let loaded: Promise<void> | null = null, saving: Promise<void> = Promise.resolve();
  const cache = new Map<string, { until: number; res: RawResponse & { host: HostId } }>();
  const inflight = new Map<string, Promise<RawResponse & { host: HostId }>>();
  const klines = deps.klineMaxBars === 0 ? null : createKlineCache({ now, maxBars: deps.klineMaxBars ?? KLINE_MAX_BARS_DEFAULT, entryBars: deps.klineEntryBars ?? KLINE_ENTRY_BARS_DEFAULT, fetchUp: (u, ms) => send(u, ms) });
  const ttlOf = (u: URL): number => {
    const end = Number(u.searchParams.get('endTime') ?? NaN);
    return HISTORY_RE.test(u.pathname) && Number.isFinite(end) && end < now() - MINUTE ? HISTORY_TTL_MS : deps.cacheTtlMs ?? 0;
  };

  const load = () => (loaded ??= (async () => {
    if (!deps.stateFile) return;
    try {
      const p = JSON.parse(await readFile(deps.stateFile, 'utf8')) as Persisted;
      for (const x of p.v === 1 ? p.hosts : []) { const h = byId(x.id); if (h && x.backoffUntil > now()) { h.backoffUntil = x.backoffUntil; h.fails = x.fails; h.lastError = x.lastError; h.down = x.down; } }
    } catch { /* none yet */ }
  })());
  const persist = () => {
    if (!deps.stateFile) return;
    const file = deps.stateFile;
    const body = JSON.stringify({ v: 1, hosts: hosts.map((h) => ({ id: h.cfg.id, backoffUntil: h.backoffUntil, fails: h.fails, lastError: h.lastError, down: h.down })) } satisfies Persisted);
    saving = saving.then(async () => { await mkdir(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; await writeFile(tmp, body, { mode: 0o600 }); await rename(tmp, file); }).catch(() => undefined);
  };
  const usedNow = (h: HostState) => (h.usedMinute === Math.floor(now() / MINUTE) ? h.used : 0);
  const capOf = (h: HostState) => (h.cfg.id === 'linux' ? deps.linuxCap ?? LINUX_PUBLIC_CAP : deps.remoteCap ?? REMOTE_CAP);
  const addUsed = (h: HostState, w: number, exact: boolean) => {
    const m = Math.floor(now() / MINUTE);
    if (h.usedMinute !== m) { h.usedMinute = m; h.used = 0; }
    h.used = exact ? Math.max(h.used, w) : h.used + w;
  };
  const limit = (h: HostState, body: string, retryAfterS: number | null, status: number) => {
    h.fails += 1; h.down = false;
    h.backoffUntil = Math.max(h.backoffUntil, limitBackoff(now(), h.fails, body, retryAfterS));
    h.lastError = `HTTP ${status}${/-1003/.test(body) ? ' -1003' : ''}`;
    persist();
  };
  /** Remote hosts first (least used this minute), linux last; each only under its cap and out of backoff. */
  const order = (w: number): HostState[] => {
    const t = now();
    const usable = hosts.filter((h) => h.backoffUntil <= t && h.budgetUntil <= t && usedNow(h) + w <= capOf(h));
    const remote = usable.filter((h) => h.cfg.id !== 'linux').sort((a, b) => usedNow(a) - usedNow(b));
    return [...remote, ...usable.filter((h) => h.cfg.id === 'linux')];
  };

  /** One GET through the first usable host (remote first, linux last and only with the shared budget's yes). */
  const send = async (u: URL, timeoutMs: number): Promise<RawResponse & { host: HostId }> => {
    await load();
    // spot has its own weight budget (6000/min): it neither counts against nor is read into the fapi minute
    const spot = u.hostname === SPOT_HOST;
    const w = spot ? 0 : weightOf(u);
    const budget = deps.budget;
    const tried = new Set<HostId>();
    for (;;) {
      const h = order(w).find((x) => !tried.has(x.cfg.id) && !(spot && x.cfg.id === 'linux')); // spot never leaves from this box's own IP
      if (!h) throw new PoolBusyError(pool.nextFree());
      tried.add(h.cfg.id);
      // this box's IP is NEXUS's too: the shared budget decides first (cooldown, then 1800 / own share)
      if (h.cfg.id === 'linux' && budget) {
        const v = await budget.before(w);
        if (v.waitUntil > now()) { h.budgetUntil = v.waitUntil; continue; }
      }
      if (!spot) addUsed(h, w, false);
      h.requests += 1;
      const sentAt = now();
      let res: RawResponse;
      try { res = await get(u, h.cfg.socks, timeoutMs); }
      catch (e) {
        // a dead tunnel: short backoff, then the next host; a timeout on linux is not proof of a dead link, still move on
        h.fails += 1; h.down = true;
        h.backoffUntil = now() + Math.min(DOWN_MAX_MS, DOWN_BASE_MS * 2 ** Math.max(0, h.fails - 1));
        h.lastError = e instanceof Error ? e.message.slice(0, 120) : 'network'; persist();
        continue;
      }
      const used = Number(res.header('x-mbx-used-weight-1m') ?? NaN);
      if (Number.isFinite(used) && !spot) addUsed(h, used, true);
      const ra = Number(res.header('retry-after') ?? NaN);
      if (h.cfg.id === 'linux' && budget) await budget.after(res.status, Number.isFinite(used) ? used : null, res.text.slice(0, 400), Number.isFinite(ra) ? ra : null, sentAt).catch(() => undefined);
      if (isLimitAnswer(res.status, res.text)) {
        limit(h, res.text, Number.isFinite(ra) ? ra : null, res.status);
        continue;
      }
      if (h.fails || h.down || h.lastError) { h.fails = 0; h.down = false; h.lastError = null; h.backoffUntil = 0; persist(); }
      h.lastOkAt = now();
      return { ...res, host: h.cfg.id };
    }
  };

  const pool: BinancePool = {
    /** Cache first: a fresh answer, or the same call already on its way; only a 200 is kept. */
    async get(url, timeoutMs = timeout) {
      const u = checkPublicUrl(url), key = u.toString(), t = now();
      // klines: one shared store (closed bars kept, only the tail asked, single flight); null = not its shape, old path below
      const kl = klines ? await klines.get(u, timeoutMs) : null;
      if (kl) return kl;
      const hit = cache.get(key);
      if (hit && hit.until > t) return hit.res;
      if (hit) cache.delete(key);
      const running = inflight.get(key);
      if (running) return running;
      const p = send(u, timeoutMs).then((res) => {
        const ttl = ttlOf(u);
        if (res.status === 200 && ttl > 0) {
          if (cache.size >= CACHE_MAX) { const old = cache.keys().next().value; if (old !== undefined) cache.delete(old); }
          cache.set(key, { until: now() + ttl, res });
        }
        return res;
      }).finally(() => inflight.delete(key));
      inflight.set(key, p);
      return p;
    },
    async getJson(url, timeoutMs) {
      const r = await pool.get(url, timeoutMs);
      if (r.status !== 200) throw new Error(`HTTP ${r.status} ${r.text.replace(/\s+/g, ' ').slice(0, 240)}`);
      return JSON.parse(r.text) as unknown;
    },
    openStream(streams, onMessage, onState) {
      const path = checkPublicStreams(streams);
      const STALE_MS = 30_000, RETRY_MIN = 3_000, RETRY_MAX = 60_000;
      let closed = false, ws: WsLike | null = null, retry: ReturnType<typeof setTimeout> | undefined, stale: ReturnType<typeof setInterval> | undefined;
      let cur: StreamEvent = { state: 'connecting', host: null, error: null }, attempts = 0, lastMsg = 0;
      const set = (e: StreamEvent) => { cur = e; onState?.(e); };
      const later = (ms: number) => { if (!closed) retry = setTimeout(() => { void connect(); }, ms); };
      /** A connection ended: back the host off (limit answer → Binance's ban end; else a short "down"), retry later. */
      const lost = (h: HostState, err: string, limited: { body: string; status: number; retryAfterS: number | null } | null, opened: boolean) => {
        ws = null; clearInterval(stale);
        if (closed) return;
        h.fails += 1; attempts += 1;
        if (limited) limit(h, limited.body, limited.retryAfterS, limited.status);
        else if (!opened) { h.down = true; h.backoffUntil = Math.max(h.backoffUntil, now() + Math.min(DOWN_MAX_MS, DOWN_BASE_MS * 2 ** Math.max(0, h.fails - 1))); h.lastError = err.slice(0, 120); persist(); }
        set({ state: 'backoff', host: h.cfg.id, error: err.slice(0, 120) });
        later(Math.min(RETRY_MAX, RETRY_MIN * 2 ** Math.min(attempts, 5)));
      };
      const connect = async (): Promise<void> => {
        if (closed) return;
        await load();
        const t = now();
        const cands = hosts.filter((x) => x.cfg.id !== 'linux' && x.cfg.socks);
        if (cands.length === 0) { set({ state: 'unavailable', host: null, error: 'no remote egress host' }); return; }
        const h = cands.filter((x) => x.backoffUntil <= t).sort((a, b) => usedNow(a) - usedNow(b))[0];
        if (!h) { set({ state: 'backoff', host: null, error: 'every remote host limited' }); later(Math.max(RETRY_MIN, Math.min(RETRY_MAX, Math.min(...cands.map((x) => x.backoffUntil)) - t))); return; }
        set({ state: 'connecting', host: h.cfg.id, error: null });
        let sock: WsLike;
        try { sock = await wsConnect(path, h.cfg.socks!, timeout); }
        catch (e) { return lost(h, e instanceof Error ? e.message : 'network', null, false); }
        if (closed) { sock.terminate(); return; }
        ws = sock;
        let opened = false, over = false;
        const end = (err: string, limited: Parameters<typeof lost>[2] = null) => { if (over) return; over = true; lost(h, err, limited, opened); };
        sock.on('open', () => {
          opened = true; attempts = 0; lastMsg = now(); h.requests += 1; h.lastOkAt = now();
          if (h.fails || h.down || h.lastError) { h.fails = 0; h.down = false; h.lastError = null; h.backoffUntil = 0; persist(); }
          set({ state: 'open', host: h.cfg.id, error: null });
          stale = setInterval(() => { if (now() - lastMsg > STALE_MS) sock.terminate(); }, 5_000);
        });
        sock.on('message', (d) => { lastMsg = now(); try { onMessage(JSON.parse(d.toString())); } catch { /* a bad frame is dropped */ } });
        sock.on('unexpected-response', (_req, res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => { if (chunks.length < 8) chunks.push(c); });
          res.on('end', () => { const body = Buffer.concat(chunks).toString('utf8'); const ra = Number(res.headers['retry-after'] ?? NaN); end(`HTTP ${res.statusCode ?? 0}`, isLimitAnswer(res.statusCode ?? 0, body) ? { body, status: res.statusCode ?? 0, retryAfterS: Number.isFinite(ra) ? ra : null } : null); });
        });
        sock.on('error', (e) => end(e instanceof Error ? e.message : 'network'));
        sock.on('close', () => end('closed'));
      };
      void connect();
      return {
        close() { closed = true; clearTimeout(retry); clearInterval(stale); ws?.terminate(); ws = null; },
        state: () => cur,
      };
    },
    noteLinux(status, usedWeight, body = '', retryAfterS = null) {
      const h = byId('linux');
      if (!h) return;
      if (usedWeight !== null && Number.isFinite(usedWeight)) addUsed(h, usedWeight, true);
      if (isLimitAnswer(status, body)) limit(h, body, retryAfterS, status);
      void deps.budget?.after(status, usedWeight !== null && Number.isFinite(usedWeight) ? usedWeight : null, body, retryAfterS).catch(() => undefined);
    },
    nextFree() {
      const t = now();
      if (hosts.some((h) => h.backoffUntil <= t && h.budgetUntil <= t && usedNow(h) < capOf(h))) return t;
      // a full minute frees at the next minute; a backoff (or the shared budget's wait) at its end
      return Math.min(...hosts.map((h) => { const b = Math.max(h.backoffUntil, h.budgetUntil); return b > t ? b : (Math.floor(t / MINUTE) + 1) * MINUTE; }));
    },
    backoffOf(id) {
      const h = byId(id), t = now();
      const own = h && h.backoffUntil > t && !h.down ? h.backoffUntil : 0;
      // the shared cooldown (NEXUS's 418 / 429, the SR writer's ban file) is this IP's too
      return id === 'linux' ? Math.max(own, deps.budget?.cooldownUntil() ?? 0) : own;
    },
    klineStats: () => klines?.stats() ?? null,
    status() {
      const t = now();
      return hosts.map((h) => ({
        id: h.cfg.id, label: HOST_KO[h.cfg.id], via: h.cfg.socks ? 'socks' as const : 'direct' as const,
        state: h.down ? 'down' as const : Math.max(h.backoffUntil, h.budgetUntil) > t ? 'backoff' as const : h.lastOkAt === null && h.requests === 0 ? 'idle' as const : 'ok' as const,
        used: h.usedMinute === Math.floor(t / MINUTE) ? h.used : null, cap: capOf(h),
        backoffUntil: Math.max(h.backoffUntil, h.budgetUntil) > t ? Math.max(h.backoffUntil, h.budgetUntil) : null, lastError: h.lastError, lastOkAt: h.lastOkAt, requests: h.requests,
      }));
    },
  };
  return pool;
}

/**
 * Hosts from `MSG_BINANCE_EGRESS` (`aws=127.0.0.1:18081,macmini=127.0.0.1:18082`, loopback SOCKS5 only); linux is
 * always last. Unset → the two default tunnel ports; `off` → linux alone (the pre-split behaviour).
 */
export function hostsFromEnv(env: string | undefined): HostCfg[] {
  const out: HostCfg[] = [];
  const spec = env === undefined ? 'aws=127.0.0.1:18081,macmini=127.0.0.1:18082' : env.trim();
  if (spec !== 'off') for (const part of spec.split(',')) {
    const m = /^(aws|macmini)=(127\.0\.0\.1|localhost):(\d{2,5})$/.exec(part.trim());
    if (m) out.push({ id: m[1] as HostId, socks: { host: '127.0.0.1', port: Number(m[3]) } });
  }
  out.push({ id: 'linux', socks: null });
  return out;
}

/* ───────── adapters ───────── */

/** `fetchJson(url, timeoutMs)` for the 타점 scanner / cycle: fapi URLs through the pool, anything else to `other`. */
export function poolFetchJson(pool: BinancePool, other: (url: string, timeoutMs: number) => Promise<unknown>) {
  return (url: string, timeoutMs: number): Promise<unknown> => (url.startsWith(`https://${FAPI_HOST}/`) ? pool.getJson(url, timeoutMs) : other(url, timeoutMs));
}

/** replay/market.ts FetchLike: fapi through the pool (a busy pool answers 429, so the caller's Bybit fallback runs). */
export function poolFetchLike(pool: BinancePool) {
  return async (url: string, init: { signal: AbortSignal; headers: Record<string, string> }): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> => {
    if (!url.startsWith(`https://${FAPI_HOST}/`)) return fetch(url, init);
    try {
      const r = await pool.get(url);
      return { ok: r.status === 200, status: r.status, json: async () => JSON.parse(r.text) as unknown };
    } catch (e) {
      if (e instanceof PoolBusyError) return { ok: false, status: 429, json: async () => null };
      throw e;
    }
  };
}

/* ───────── loopback relay (the lab's finder, the SR writer) ───────── */

export const RELAY_PORT_DEFAULT = 9329;

/**
 * `GET http://127.0.0.1:<port>/fapi/...` → the same path on fapi through the pool. Loopback only, GET only, public
 * paths only (the same allowlist); the upstream status and body pass through, `x-msg-egress` names the host, and with
 * every host limited the answer is 429 + `Retry-After`.
 */
export function relayHandler(pool: BinancePool) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const send = (status: number, body: string, extra: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }); res.end(body); };
    if (req.method !== 'GET') return send(405, '{"error":"method not allowed"}');
    if (req.url === '/health') return send(200, JSON.stringify({ hosts: pool.status(), klineCache: pool.klineStats() }));
    let url: string;
    try { url = checkPublicUrl(`https://${FAPI_HOST}${req.url ?? '/'}`).toString(); } catch { return send(403, '{"error":"not allowlisted"}'); }
    pool.get(url).then(
      (r) => send(r.status, r.text, { 'x-msg-egress': r.host, ...(r.header('x-msg-cache') ? { 'x-msg-cache': r.header('x-msg-cache')! } : {}), ...(r.header('x-mbx-used-weight-1m') ? { 'x-mbx-used-weight-1m': r.header('x-mbx-used-weight-1m')! } : {}) }),
      (e: unknown) => {
        if (e instanceof PoolBusyError) return send(429, JSON.stringify({ code: -1003, msg: e.message }), { 'retry-after': String(Math.max(1, Math.ceil((e.until - Date.now()) / 1000))) });
        send(502, JSON.stringify({ error: e instanceof Error ? e.message.slice(0, 160) : 'relay failed' }));
      },
    );
  };
}

export function startRelay(pool: BinancePool, port: number): http.Server {
  const srv = http.createServer(relayHandler(pool));
  srv.on('error', (e) => console.warn(`binance relay: ${(e as NodeJS.ErrnoException).code ?? e.message}`));
  srv.listen(port, '127.0.0.1');
  return srv;
}
