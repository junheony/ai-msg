/**
 * `GET /api/hub/binance` — 내 바이낸스: the owner's own Binance account (USDⓈ-M futures + spot), READ ONLY.
 *
 * The key pair lives in `<configDir>/binance-readonly.env` (`BINANCE_API_KEY=`, `BINANCE_API_SECRET=`), or — when that
 * file does not exist — NEXUS's read key in `~/arbitrage-nexus/.env` (`BINANCE_API_KEY=`, `BINANCE_SECRET_KEY=`; never
 * NEXUS's trade.env). Owner-only (0600); any group/other bit and the file is refused. Before anything is read, and every 6 hours after, the key's own
 * restrictions (`/sapi/v1/account/apiRestrictions`) are checked: if Binance says it can do anything but read (withdraw,
 * trade, transfer, …) nothing at all is read with it and the page says to swap it for a read-only key.
 *
 * Only signed GETs to a fixed list of paths on two fixed hosts; nothing here can place, change or cancel an order or
 * move funds. The key, the secret, the signature and the request URL never appear in a log line, an answer or an error
 * text (`redact`, tested).
 *
 * Weight: this IP already spends a lot of fapi weight (and has been 418'd), so a round is at most once a minute (shared
 * by every caller, one in flight), runs only when someone asks (the Trading room is open — never on the hub's overview
 * pass), skips the next round when `x-mbx-used-weight-1m` passed 1800, and after a 418/429 waits `Retry-After` (else
 * 5 minutes), showing the last values meanwhile.
 *
 * IP split (2026-11-10): these signed reads are the only Binance calls that must leave from this box, so they always
 * do, and the public scan moved to other IPs (hub/binancePool.ts). The pool is told every weight and limit this box
 * sees here, and a limit it saw on its own linux calls holds these reads too (one IP, one ban). The last good values
 * and the backoff end are kept on disk (`binance-account-last.json`, 0600, no key material): a restart during a ban shows
 * the last values with their time and does not walk back into the ban, and the first moment the ban ends one round runs
 * by itself, without waiting for someone to open the page.
 */
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { BinanceAccountView, BinanceCoin, BinanceData, BinanceFill, BinanceFutures, BinanceOrder, BinancePosition, BinanceSpot, BinanceState, BinanceSummary } from '../../shared/binance-types';
import { bannedUntilOf } from './binancePool';
import { HOUR_MS, HUB_TIMEOUTS, errorText, isObj, loopBudgetSignal, objs, scrub, str, stripSecrets, toIso } from './shared';

export const BINANCE_PREFIX = '/api/hub/binance';
export const BINANCE_CREDS_FILE = 'binance-readonly.env';
export const SPOT_BASE = 'https://api.binance.com';
export const FAPI_BASE = 'https://fapi.binance.com';
/** The only hosts the transport will talk to. */
export const BINANCE_HOSTS: readonly string[] = ['api.binance.com', 'fapi.binance.com'];
/** The only paths ever requested — all GET, all read-only. */
export const BINANCE_PATHS = {
  restrictions: '/sapi/v1/account/apiRestrictions',
  fAccount: '/fapi/v3/account',
  fPositions: '/fapi/v3/positionRisk',
  fOrders: '/fapi/v1/openOrders',
  fTrades: '/fapi/v1/userTrades',
  fTime: '/fapi/v1/time',
  sAccount: '/api/v3/account',
  sOrders: '/api/v3/openOrders',
} as const;

export const BINANCE_CACHE_MS = 60_000;
/** Every round (sapi weight 1): a key that gains trade / withdraw rights stops being read within one cache period. */
export const PERMS_RECHECK_MS = BINANCE_CACHE_MS;
/** A key that failed the check is looked at again sooner (the owner may have just fixed it on Binance). */
export const PERMS_BAD_RECHECK_MS = 10 * 60_000;
export const WEIGHT_CEILING = 1800;
export const BACKOFF_DEFAULT_MS = 5 * 60_000;
export const RECV_WINDOW = 5000;
/** Recent fills are read for at most this many open-position symbols (5 weight each). */
export const TRADES_SYMBOLS_MAX = 5;
export const TRADES_LIMIT = 20;
const FILLS_MAX = 40;
const ORDERS_MAX = 200;
const BODY_MAX_BYTES = 4_000_000;
const STABLES = new Set(['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'USDP', 'DAI']);

/** Any of these true on the key and nothing is read. */
export const UNSAFE_FLAGS: Record<string, string> = {
  enableWithdrawals: '출금',
  enableSpotAndMarginTrading: '현물·마진 거래',
  enableFutures: '선물 거래',
  enableMargin: '마진',
  enableInternalTransfer: '내부 이체',
  permitsUniversalTransfer: '유니버설 이체',
  enableVanillaOptions: '옵션 거래',
  enableOptions: '옵션 거래',
  enablePortfolioMarginTrading: '포트폴리오 마진 거래',
};
export const NOT_READ_ONLY = "읽기 전용 키가 아님 — 바이낸스에서 '읽기'만 켠 키로 바꿔 주세요";

/* ───────── transport ───────── */

export interface BinanceHttpResponse { status: number; header: (name: string) => string | null; body: unknown }
/** GET `url` with `headers`; resolves for any HTTP status, rejects only on a network failure or timeout. */
export type BinanceHttp = (url: string, headers: Record<string, string>, timeoutMs: number) => Promise<BinanceHttpResponse>;

/** The production transport: https to the two allowlisted hosts only, GET, no redirects, no cookies, bounded body. */
export const binanceFetch: BinanceHttp = async (url, headers, timeoutMs) => {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !BINANCE_HOSTS.includes(u.hostname) || !(Object.values(BINANCE_PATHS) as string[]).includes(u.pathname)) throw new Error('binance: not allowlisted');
  const budget = loopBudgetSignal(timeoutMs);
  try {
    let res: Response;
    // The undici error (and its cause) can carry the request URL — only the hub's short label leaves here.
    try { res = await fetch(url, { method: 'GET', redirect: 'manual', credentials: 'omit', signal: budget.signal, headers: { accept: 'application/json', ...headers } }); }
    catch (err) { throw new Error(errorText(err)); }
    let text = '';
    try {
      const reader = res.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder(); let bytes = 0;
        for (;;) {
          const c = await reader.read();
          if (c.done) break;
          bytes += c.value.byteLength;
          if (bytes > BODY_MAX_BYTES) { await reader.cancel(); throw new Error('응답 형식 오류'); }
          text += decoder.decode(c.value, { stream: true });
        }
        text += decoder.decode();
      }
    } catch (err) { throw new Error(errorText(err)); }
    let body: unknown = null;
    try { body = text ? JSON.parse(text) as unknown : null; } catch { body = null; }
    return { status: res.status, header: (n) => res.headers.get(n), body };
  } finally { budget.clear(); }
};

/* ───────── signing & redaction ───────── */

/** Binance SIGNED endpoints: HMAC-SHA256 of the exact query string, hex. */
export const sign = (query: string, secret: string): string => createHmac('sha256', secret).update(query).digest('hex');

/** The query string for a signed GET (params in order, then recvWindow and timestamp). */
export function signedQuery(params: Record<string, string | number | boolean>, timestamp: number): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) q.set(k, String(v));
  q.set('recvWindow', String(RECV_WINDOW));
  q.set('timestamp', String(Math.round(timestamp)));
  return q.toString();
}

/**
 * Text bound for an answer or a log: the given secrets, any `signature=…`, any URL and any long key-like run are
 * blanked, then home paths (`scrub`). Applied to every reason this module produces, including Binance's own `msg`.
 */
export function redact(text: unknown, secrets: readonly string[] = []): string {
  let t = typeof text === 'string' ? text : '';
  for (const s of secrets) if (s && s.length >= 6) t = t.split(s).join('…');
  t = t.replace(/signature=[^&\s]*/gi, 'signature=…').replace(/https?:\/\/\S+/gi, '…').replace(/\b[A-Za-z0-9]{32,}\b/g, '…');
  return scrub(t, 200);
}

/* ───────── credentials file ───────── */

export interface Creds { apiKey: string; apiSecret: string }

/** `KEY=value` lines (optional `export `, optional quotes, `#` comments). */
export function parseCredsFile(text: string): Partial<Creds> {
  const out: Partial<Creds> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Z_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = (m[2] ?? '').trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (m[1] === 'BINANCE_API_KEY' && v) out.apiKey ??= v;
    if ((m[1] === 'BINANCE_API_SECRET' || m[1] === 'BINANCE_SECRET_KEY') && v) out.apiSecret ??= v;
  }
  return out;
}

export type CredsLoad = { ok: true; creds: Creds } | { ok: false; state: 'no_creds' | 'bad_file'; reason: string };

export interface CredsFs {
  /** null when the file does not exist. `mode` is the permission bits (`st.mode & 0o777`). */
  stat: (file: string) => Promise<{ mode: number; isFile: boolean } | null>;
  read: (file: string) => Promise<string | null>;
}

/** The file is checked before it is read: owner-only (0600 / 0400) or refused, unread. */
export async function loadCreds(fsx: CredsFs, file: string): Promise<CredsLoad> {
  let st: { mode: number; isFile: boolean } | null;
  try { st = await fsx.stat(file); } catch { return { ok: false, state: 'bad_file', reason: '설정 파일을 확인하지 못함' }; }
  if (!st) return { ok: false, state: 'no_creds', reason: 'API 키 파일 없음' };
  if (!st.isFile) return { ok: false, state: 'bad_file', reason: '설정 경로가 파일이 아님' };
  const mode = st.mode & 0o777;
  if ((mode & 0o077) !== 0 || (mode & 0o400) === 0) return { ok: false, state: 'bad_file', reason: `파일 권한이 0${mode.toString(8)} — 본인만 읽도록 chmod 600 으로 바꿔 주세요` };
  let text: string | null;
  try { text = await fsx.read(file); } catch { text = null; }
  if (text === null) return { ok: false, state: 'bad_file', reason: '설정 파일을 읽지 못함' };
  const c = parseCredsFile(text);
  if (!c.apiKey || !c.apiSecret) return { ok: false, state: 'no_creds', reason: `파일에 ${!c.apiKey ? 'BINANCE_API_KEY' : 'BINANCE_API_SECRET'} 줄이 없음` };
  return { ok: true, creds: { apiKey: c.apiKey, apiSecret: c.apiSecret } };
}

export const liveCredsFs: CredsFs = {
  stat: async (file) => {
    try { const s = await fs.stat(file); return { mode: s.mode & 0o777, isFile: s.isFile() }; }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null; throw err; }
  },
  // The mode is checked again on the opened file itself, so a swap between `stat` and `read` cannot slip through.
  read: async (file) => {
    let fh: fs.FileHandle | undefined;
    try {
      fh = await fs.open(file, 'r');
      const s = await fh.stat();
      if (!s.isFile() || (s.mode & 0o077) !== 0) return null;
      return await fh.readFile('utf8');
    } catch { return null; } finally { await fh?.close().catch(() => undefined); }
  },
};

/* ───────── restrictions ───────── */

export interface Restrictions { ok: boolean; on: string[]; ipRestrict: boolean | null; reading: boolean }

/** Read-only means `enableReading` true and every other `enable*` / `permits*` flag false (unknown future flags included). */
export function checkRestrictions(body: unknown): Restrictions {
  const b = isObj(body) ? body : {};
  const on = new Set<string>();
  for (const [k, v] of Object.entries(b)) {
    if (k === 'enableReading' || k === 'enableFixReadOnly' || v !== true) continue;
    if (k in UNSAFE_FLAGS) on.add(UNSAFE_FLAGS[k]!);
    else if (/^(enable|permits)/.test(k)) on.add(k.slice(0, 40));
  }
  const reading = b.enableReading === true;
  return { ok: reading && on.size === 0, on: [...on], ipRestrict: typeof b.ipRestrict === 'boolean' ? b.ipRestrict : null, reading };
}

/* ───────── normalisation (strings → numbers) ───────── */

/** Binance numbers are strings: '0.00100000' → 0.001; anything else → null. */
export const n = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') { const x = Number(v); return Number.isFinite(x) ? x : null; }
  return null;
};
const pos0 = (v: unknown): number | null => { const x = n(v); return x === null || x === 0 ? null : x; };
const sym = (v: unknown): string => (str(v, 30) ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const round = (v: number, d = 2): number => Math.round(v * 10 ** d) / 10 ** d;

export function normPosition(r: Record<string, unknown>): BinancePosition | null {
  const amt = n(r.positionAmt);
  const symbol = sym(r.symbol);
  if (!symbol || amt === null || amt === 0) return null;
  const ps = str(r.positionSide, 10)?.toUpperCase();
  const side: 'long' | 'short' = ps === 'LONG' ? 'long' : ps === 'SHORT' ? 'short' : amt > 0 ? 'long' : 'short';
  const mark = pos0(r.markPrice), liq = pos0(r.liquidationPrice), notional = n(r.notional);
  const im = pos0(r.positionInitialMargin) ?? pos0(r.initialMargin);
  const upnl = n(r.unRealizedProfit) ?? n(r.unrealizedProfit);
  const lev = pos0(r.leverage);
  const derived = lev === null && notional !== null && im !== null ? Math.abs(notional) / im : null;
  const iso = n(r.isolatedWallet) ?? n(r.isolatedMargin);
  // Binance's ROE: on the margin the position was opened with (|qty| · entry / leverage), not today's margin.
  const entry0 = pos0(r.entryPrice);
  const roeBase = lev !== null && entry0 !== null ? (Math.abs(amt) * entry0) / lev : null;
  const mt = str(r.marginType, 10)?.toLowerCase();
  return {
    symbol, side, qty: Math.abs(amt),
    entry: pos0(r.entryPrice), mark, liq,
    liqDistPct: mark !== null && liq !== null ? round((Math.abs(mark - liq) / mark) * 100) : null,
    leverage: lev ?? (derived === null ? null : round(derived, 1)), leverageDerived: lev === null && derived !== null,
    upnl, roePct: upnl === null ? null : roeBase !== null && roeBase > 0 ? round((upnl / roeBase) * 100) : im !== null ? round((upnl / im) * 100) : null,
    notional,
    marginType: mt === 'isolated' || mt === 'cross' ? mt : iso !== null ? (iso > 0 ? 'isolated' : 'cross') : null,
    updatedAt: toIso(n(r.updateTime)),
  };
}

export function normOrder(r: Record<string, unknown>, market: 'futures' | 'spot'): BinanceOrder | null {
  const symbol = sym(r.symbol);
  if (!symbol) return null;
  const qty = n(r.origQty), filled = n(r.executedQty);
  return {
    market, symbol, side: str(r.side, 8) ?? '—', type: str(r.type, 30) ?? str(r.origType, 30) ?? '—',
    price: pos0(r.price), stopPrice: pos0(r.stopPrice), qty, filled,
    filledPct: qty !== null && qty > 0 && filled !== null ? round((filled / qty) * 100, 1) : null,
    reduceOnly: r.reduceOnly === true || r.closePosition === true,
    createdAt: toIso(n(r.time) ?? n(r.updateTime)),
  };
}

export function normFill(r: Record<string, unknown>): BinanceFill | null {
  const symbol = sym(r.symbol);
  if (!symbol) return null;
  return { symbol, side: str(r.side, 8) ?? (r.buyer === true ? 'BUY' : r.buyer === false ? 'SELL' : '—'), price: n(r.price), qty: n(r.qty), realizedPnl: n(r.realizedPnl), fee: n(r.commission), feeAsset: str(r.commissionAsset, 12), maker: typeof r.maker === 'boolean' ? r.maker : null, at: toIso(n(r.time)) };
}

export function normFutures(b: unknown): BinanceFutures | null {
  if (!isObj(b)) return null;
  const im = n(b.totalInitialMargin), mb = n(b.totalMarginBalance);
  return { balance: n(b.totalWalletBalance), unrealized: n(b.totalUnrealizedProfit), marginBalance: mb, initialMargin: im, maintMargin: n(b.totalMaintMargin), available: n(b.availableBalance), marginUsedPct: im !== null && mb !== null && mb > 0 ? round((im / mb) * 100) : null };
}

export function normSpot(b: unknown): BinanceSpot | null {
  if (!isObj(b) || !Array.isArray(b.balances)) return null;
  const coins: BinanceCoin[] = [];
  for (const x of objs(b.balances)) {
    const asset = sym(x.asset); const free = n(x.free) ?? 0; const locked = n(x.locked) ?? 0;
    if (asset && free + locked > 0) coins.push({ asset, free, locked, total: free + locked });
  }
  const stables = coins.filter((c) => STABLES.has(c.asset)).sort((a, b) => b.total - a.total);
  return { stables, stableTotal: stables.reduce((s, c) => s + c.total, 0), others: coins.filter((c) => !STABLES.has(c.asset)).sort((a, b) => a.asset.localeCompare(b.asset)) };
}

export function summarize(futures: BinanceFutures | null, spot: BinanceSpot | null, positions: BinancePosition[], orders: BinanceOrder[]): BinanceSummary {
  const parts = [futures ? (futures.marginBalance ?? futures.balance) : null, spot ? spot.stableTotal : null].filter((v): v is number => v !== null);
  let riskiest: BinanceSummary['riskiest'] = null;
  for (const p of positions) if (p.liqDistPct !== null && (riskiest === null || p.liqDistPct < riskiest.liqDistPct)) riskiest = { symbol: p.symbol, side: p.side, liqDistPct: p.liqDistPct };
  return { totalUsdt: parts.length ? round(parts.reduce((a, b) => a + b, 0), 2) : null, unrealized: futures?.unrealized ?? null, marginUsedPct: futures?.marginUsedPct ?? null, positions: positions.length, openOrders: orders.length, riskiest, otherCoins: spot?.others.length ?? 0 };
}

/* ───────── errors ───────── */

export class BinanceHttpError extends Error {
  constructor(public status: number, public code: number | null, public retryAfterMs: number | null, message: string) { super(message); this.name = 'BinanceHttpError'; }
}

/**
 * Why a call failed, in one plain line: fixed labels plus Binance's numeric code. Binance's own `msg` is never passed on
 * (it can quote the request — parameter names, the signature, the IP).
 */
function httpReason(status: number, code: number | null): string {
  if (code === -2015 || status === 401) return 'API 키 거부 (-2015) — 키·IP 제한·권한 확인';
  if (code === -2014) return 'API 키 형식 오류 (-2014)';
  if (code === -1022) return '서명 거부 (-1022) — 시크릿 확인';
  if (code === -1021) return '서버 시간 차 (-1021) — 보정 후에도 거부됨';
  return `HTTP ${status}${code !== null ? ` (${code})` : ''}`;
}

/* ───────── the service ───────── */

export interface BinanceDeps {
  http: BinanceHttp;
  creds: CredsFs;
  /** Absolute path of the credentials file. */
  credsFile: string;
  /** The same, as shown on the page (`~/…`). */
  credsPath: string;
  now?: () => number;
  timeoutMs?: number;
  /** Last good values + backoff end across restarts; none = memory only. */
  store?: AccountStore;
  /** The public-data pool's view of this box's IP: weights and limits from here go in, a linux limit from there holds these reads. */
  ip?: { noteLinux: (status: number, usedWeight: number | null, body?: string, retryAfterS?: number | null) => void; backoffOf: (id: 'linux') => number };
  /** Runs `fn` after `ms` (unref'd in production); the one-shot read right after a ban ends. */
  later?: (fn: () => void, ms: number) => void;
}

/** What survives a restart. `kid` is a short hash of the key pair, so another key's values are never shown. */
export interface AccountSaved { v: 1; kid: string; fetchedAt: number | null; data: BinanceData | null; backoffUntil: number }
export interface AccountStore { load: () => Promise<AccountSaved | null>; save: (s: AccountSaved) => Promise<void> }

export function fileAccountStore(file: string): AccountStore {
  return {
    load: async () => { try { const p = JSON.parse(await fs.readFile(file, 'utf8')) as AccountSaved; return p?.v === 1 ? p : null; } catch { return null; } },
    save: async (x) => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(x), { mode: 0o600 });
      await fs.rename(tmp, file);
    },
  };
}

export interface BinanceAccountService {
  get(): Promise<BinanceAccountView>;
  /** The last view without a round (null before the first one) — the 타점 scanner reads the open positions from it. */
  peek?(): BinanceAccountView | null;
}

interface Perms { fp: string; at: number; r: Restrictions }
interface Round { synced: Promise<void> | null; weight: { futures: number | null; spot: number | null } }

const fingerprint = (c: Creds): string => createHash('sha256').update(`${c.apiKey}\n${c.apiSecret}`).digest('hex');

export function createBinanceAccount(deps: BinanceDeps): BinanceAccountService {
  const now = deps.now ?? (() => Date.now());
  const timeoutMs = deps.timeoutMs ?? HUB_TIMEOUTS.default;
  let last: BinanceAccountView | null = null;
  let lastRoundAt = -Infinity;
  let inflight: Promise<BinanceAccountView> | null = null;
  let perms: Perms | null = null;
  let backoffUntil = 0;
  let skipNext = false;
  let offset = 0;
  let data: BinanceData | null = null;
  let fetchedAt: number | null = null;
  let weight: BinanceAccountView['usedWeight'] = { futures: null, spot: null };
  let kid: string | null = null, restored: Promise<void> | null = null, wake = 0;
  const later = deps.later ?? ((fn: () => void, ms: number) => { setTimeout(fn, ms).unref?.(); });

  /** Once, before the first round: the saved values (same key only) and a backoff still running. */
  const restore = (c: Creds) => (restored ??= (async () => {
    kid = fingerprint(c).slice(0, 16);
    const s = await deps.store?.load().catch(() => null);
    if (!s || s.kid !== kid) return;
    if (s.data) { data = s.data; fetchedAt = s.fetchedAt; }
    if (s.backoffUntil > now()) { backoffUntil = s.backoffUntil; armWake(); }
  })());
  const persist = (): void => { if (deps.store && kid) void deps.store.save({ v: 1, kid, fetchedAt, data, backoffUntil }).catch(() => undefined); };
  /** One round as soon as the backoff ends (+2 s), page open or not. */
  const armWake = (): void => {
    if (backoffUntil <= now() || wake === backoffUntil) return;
    wake = backoffUntil;
    const at = backoffUntil;
    later(() => { if (wake === at) { lastRoundAt = -Infinity; void service.get(); } }, Math.max(0, at - now()) + 2_000);
  };

  const view = (state: BinanceState, reason: string | null, extra: Partial<BinanceAccountView> = {}): BinanceAccountView => ({
    // every reason is built from fixed labels; `redact` is the last guard all the same
    state, reason: reason === null ? null : redact(reason), credsPath: deps.credsPath,
    ipRestricted: perms?.r.ipRestrict ?? null, permsCheckedAt: perms ? toIso(perms.at) : null,
    fetchedAt: fetchedAt === null ? null : toIso(fetchedAt), stale: false, retryAt: backoffUntil > now() ? toIso(backoffUntil) : null,
    usedWeight: weight, skipped: false, data, ...extra,
  });
  /** The last values, marked as such. */
  const staleView = (state: BinanceState, reason: string | null, extra: Partial<BinanceAccountView> = {}): BinanceAccountView => view(state, reason, { stale: data !== null, ...extra });
  const forget = (): void => { data = null; fetchedAt = null; };

  const noteWeight = (round: Round, base: string, res: BinanceHttpResponse): void => {
    const w = Number(res.header('x-mbx-used-weight-1m') ?? res.header('x-sapi-used-ip-weight-1m') ?? NaN);
    if (!Number.isFinite(w)) return;
    const k = base === FAPI_BASE ? 'futures' : 'spot';
    round.weight[k] = Math.max(round.weight[k] ?? 0, w);
  };

  const syncTime = async (round: Round): Promise<void> => {
    round.synced ??= (async () => {
      const t0 = now();
      const res = await deps.http(`${FAPI_BASE}${BINANCE_PATHS.fTime}`, {}, timeoutMs);
      noteWeight(round, FAPI_BASE, res);
      const st = isObj(res.body) ? n(res.body.serverTime) : null;
      if (res.status === 200 && st !== null) offset = st - Math.round((t0 + now()) / 2);
    })().catch(() => undefined);
    return round.synced;
  };

  const signedGet = async (c: Creds, round: Round, base: string, p: string, params: Record<string, string | number | boolean> = {}): Promise<unknown> => {
    for (let attempt = 0; ; attempt++) {
      const q = signedQuery(params, now() + offset);
      const res = await deps.http(`${base}${p}?${q}&signature=${sign(q, c.apiSecret)}`, { 'X-MBX-APIKEY': c.apiKey }, timeoutMs);
      noteWeight(round, base, res);
      const code = isObj(res.body) ? n(res.body.code) : null;
      // Binance's msg can quote the IP: read here for the ban end only, never kept or shown
      const msg = isObj(res.body) && typeof res.body.msg === 'string' ? res.body.msg : '';
      const ra = Number(res.header('retry-after') ?? NaN);
      if (base === FAPI_BASE) deps.ip?.noteLinux(res.status, Number(res.header('x-mbx-used-weight-1m') ?? NaN), code === -1003 ? `"code":-1003 ${msg}` : '', Number.isFinite(ra) ? ra : null);
      if (res.status === 200) return res.body;
      if (res.status === 418 || res.status === 429 || code === -1003) {
        const ban = bannedUntilOf(msg);
        const wait = Math.max(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0, ban !== null ? ban - now() + 5_000 : 0);
        throw new BinanceHttpError(res.status === 200 ? 418 : res.status, code, wait > 0 ? wait : null, `HTTP ${res.status}`);
      }
      if (code === -1021 && attempt === 0) { await syncTime(round); continue; }
      throw new BinanceHttpError(res.status, code, null, httpReason(res.status, code));
    }
  };

  const reasonOf = (err: unknown): string => (err instanceof BinanceHttpError ? err.message : errorText(err));
  const limited = (err: unknown): err is BinanceHttpError => err instanceof BinanceHttpError && (err.status === 418 || err.status === 429 || err.code === -1003);
  const backoff = (err: BinanceHttpError): BinanceAccountView => {
    backoffUntil = now() + (err.retryAfterMs ?? BACKOFF_DEFAULT_MS);
    persist(); armWake();
    const mins = Math.max(1, Math.ceil((backoffUntil - now()) / 60_000));
    return staleView('backoff', `바이낸스 요청 제한 (HTTP ${err.status}) — ${mins}분 쉬고 다시 읽음`);
  };

  async function round(): Promise<BinanceAccountView> {
    const t = now();
    lastRoundAt = t;
    const cl = await loadCreds(deps.creds, deps.credsFile);
    if (!cl.ok) { perms = null; forget(); return view(cl.state, cl.reason); }
    const c = cl.creds;
    const fp = fingerprint(c);
    await restore(c);
    if (perms && perms.fp !== fp) { perms = null; forget(); }
    // a limit the public pool saw on this box's IP is this IP's limit too
    const ipBan = deps.ip?.backoffOf('linux') ?? 0;
    if (ipBan > backoffUntil) { backoffUntil = ipBan; persist(); armWake(); }
    if (backoffUntil > t) {
      const mins = Math.max(1, Math.ceil((backoffUntil - t) / 60_000));
      return staleView('backoff', `바이낸스 요청 제한 — ${mins}분 뒤 다시 읽음`);
    }
    if (skipNext && last) { skipNext = false; return { ...last, stale: data !== null, skipped: true, reason: `사용 가중치 ${Math.max(weight.futures ?? 0, weight.spot ?? 0)}/분 — 이번 갱신 건너뜀` }; }
    skipNext = false;
    const r: Round = { synced: null, weight: { futures: null, spot: null } };

    // 1. the key must be read-only before anything else is read with it
    if (!perms || t - perms.at > (perms.r.ok ? PERMS_RECHECK_MS : PERMS_BAD_RECHECK_MS)) {
      try { perms = { fp, at: now(), r: checkRestrictions(await signedGet(c, r, SPOT_BASE, BINANCE_PATHS.restrictions)) }; }
      catch (err) {
        weight = r.weight;
        if (limited(err)) return backoff(err);
        perms = null;
        return staleView('error', `키 권한 확인 실패 · ${reasonOf(err)}`);
      }
    }
    if (!perms.r.ok) {
      forget(); weight = r.weight;
      return view('not_read_only', perms.r.reading ? `${NOT_READ_ONLY} (켜져 있음: ${perms.r.on.join(', ')})` : `${NOT_READ_ONLY} ('읽기' 권한도 꺼져 있음)`);
    }

    // 2. the reads: five calls at once (fapi weight ≈ 50), then fills for the open positions
    const settle = <T>(p: Promise<T>): Promise<{ ok: true; v: T } | { ok: false; err: unknown }> => p.then((v) => ({ ok: true as const, v }), (err: unknown) => ({ ok: false as const, err }));
    const [fa, fp2, fo, sa, so] = await Promise.all([
      settle(signedGet(c, r, FAPI_BASE, BINANCE_PATHS.fAccount)),
      settle(signedGet(c, r, FAPI_BASE, BINANCE_PATHS.fPositions)),
      settle(signedGet(c, r, FAPI_BASE, BINANCE_PATHS.fOrders)),
      settle(signedGet(c, r, SPOT_BASE, BINANCE_PATHS.sAccount, { omitZeroBalances: true })),
      settle(signedGet(c, r, SPOT_BASE, BINANCE_PATHS.sOrders)),
    ]);
    const all = [fa, fp2, fo, sa, so];
    const hit = all.find((x): x is { ok: false; err: BinanceHttpError } => !x.ok && limited(x.err));
    weight = r.weight;
    if (hit) return backoff(hit.err);
    if (all.every((x) => !x.ok)) return staleView('error', reasonOf((fa as { err: unknown }).err));

    const partial: string[] = [];
    const part = <T>(x: { ok: true; v: unknown } | { ok: false; err: unknown }, label: string, map: (v: unknown) => T | null): T | null => {
      if (!x.ok) { partial.push(`${label} · ${reasonOf(x.err)}`); return null; }
      const m = map(x.v);
      if (m === null) partial.push(`${label} · 응답 형식 오류`);
      return m;
    };
    const futures = part(fa, '선물 계정', normFutures);
    const positions = part(fp2, '선물 포지션', (v) => (Array.isArray(v) ? objs(v).map(normPosition).filter((p): p is BinancePosition => p !== null) : null)) ?? [];
    const fOrders = part(fo, '선물 미체결', (v) => (Array.isArray(v) ? objs(v).map((o) => normOrder(o, 'futures')).filter((o): o is BinanceOrder => o !== null) : null)) ?? [];
    const spot = part(sa, '현물 잔고', normSpot);
    const sOrders = part(so, '현물 미체결', (v) => (Array.isArray(v) ? objs(v).map((o) => normOrder(o, 'spot')).filter((o): o is BinanceOrder => o !== null) : null)) ?? [];
    positions.sort((a, b) => (a.liqDistPct ?? Infinity) - (b.liqDistPct ?? Infinity) || a.symbol.localeCompare(b.symbol));
    const orders = [...fOrders, ...sOrders].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')).slice(0, ORDERS_MAX);

    let fills: BinanceFill[] = [];
    const symbols = [...new Set(positions.map((p) => p.symbol))].slice(0, TRADES_SYMBOLS_MAX);
    if (symbols.length && (r.weight.futures ?? 0) <= WEIGHT_CEILING) {
      const got = await Promise.all(symbols.map((s) => settle(signedGet(c, r, FAPI_BASE, BINANCE_PATHS.fTrades, { symbol: s, limit: TRADES_LIMIT }))));
      weight = r.weight;
      const lim = got.find((x): x is { ok: false; err: BinanceHttpError } => !x.ok && limited(x.err));
      if (lim) { backoffUntil = now() + (lim.err.retryAfterMs ?? BACKOFF_DEFAULT_MS); armWake(); }
      got.forEach((x, i) => { if (x.ok) fills.push(...objs(x.v).map(normFill).filter((f): f is BinanceFill => f !== null)); else partial.push(`최근 체결 ${symbols[i]} · ${reasonOf(x.err)}`); });
      fills = fills.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')).slice(0, FILLS_MAX);
    } else if (symbols.length) partial.push('최근 체결 · 가중치가 높아 이번엔 건너뜀');

    data = { futures, spot, positions, orders, fills, summary: summarize(futures, spot, positions, orders), partial };
    fetchedAt = now();
    persist();
    if (Math.max(r.weight.futures ?? 0, r.weight.spot ?? 0) > WEIGHT_CEILING) skipNext = true;
    return view('ok', null);
  }

  const service: BinanceAccountService = {
    peek: () => last,
    get(): Promise<BinanceAccountView> {
      if (inflight) return inflight;
      if (last && now() - lastRoundAt < BINANCE_CACHE_MS) return Promise.resolve(last);
      inflight = round()
        .catch((err: unknown) => staleView('error', `읽기 실패 · ${errorText(err)}`))
        .then((v) => { last = v; return v; })
        .finally(() => { inflight = null; });
      return inflight;
    },
  };
  return service;
}

/** `<configDir>/binance-readonly.env`, plus how the page names it (home-relative, never an absolute home path). */
export function binanceCredsLocation(configDir: string, home: string): { file: string; shown: string } {
  const file = path.join(configDir, BINANCE_CREDS_FILE);
  const rel = path.relative(home, file);
  return { file, shown: !rel.startsWith('..') && !path.isAbsolute(rel) ? `~/${rel}` : `<설정 폴더>/${BINANCE_CREDS_FILE}` };
}

/** NEXUS's read key (owner-only, git-ignored), used when the own file does not exist. */
export const NEXUS_ENV = path.join('arbitrage-nexus', '.env');

/** The own file when it exists, else NEXUS's `.env`; `read` follows what `stat` picked. */
export function fallbackCredsFs(base: CredsFs, own: string, nexus: string): CredsFs {
  let src = own;
  return {
    stat: async () => { const st = await base.stat(own); src = st ? own : nexus; return st ?? base.stat(nexus); },
    read: async () => base.read(src),
  };
}

export function createBinanceAccountLive(o: { configDir: string; home: string; stateDir?: string; ip?: BinanceDeps['ip'] }): BinanceAccountService {
  const loc = binanceCredsLocation(o.configDir, o.home);
  const creds = fallbackCredsFs(liveCredsFs, loc.file, path.join(o.home, NEXUS_ENV));
  return createBinanceAccount({
    http: binanceFetch, creds, credsFile: loc.file, credsPath: `${loc.shown} 또는 ~/${NEXUS_ENV}`,
    ...(o.stateDir ? { store: fileAccountStore(path.join(o.stateDir, 'binance-account-last.json')) } : {}), ...(o.ip ? { ip: o.ip } : {}),
  });
}

/* ───────── route ───────── */

export async function serveBinance(service: BinanceAccountService, method: string | undefined, res: ServerResponse): Promise<void> {
  const head = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (method !== 'GET') { res.writeHead(405, { ...head, allow: 'GET' }); res.end(JSON.stringify({ error: 'method not allowed' })); return; }
  let body: unknown;
  try { body = await service.get(); } catch (err) { body = { error: `읽기 실패 · ${errorText(err)}` }; }
  res.writeHead(200, head);
  res.end(JSON.stringify(stripSecrets(body)));
}
