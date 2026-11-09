/**
 * FDV / circulating market cap for the 코칭 card, from CoinGecko's public, keyless API. Two endpoints, nothing else:
 *   - `/api/v3/coins/list?include_platform=true` — every coin's id, ticker and contract addresses per chain. Read at most
 *     once a day (lazily, only when a held symbol is not in the hand-checked table), so the card covers any USDⓈ-M symbol.
 *   - `/api/v3/coins/markets` — one batched GET per round for every id that needs a refresh (≤ 50 ids), never a universe scan.
 *
 * Identity, strictest first — a ticker alone never picks a coin:
 *   1. the table (shared/binance-coin-ids.ts): a hand-checked id, or a chain + contract address that is matched against the
 *      coin list's platforms (the id comes from the match, and a hand-checked id whose contract the list gives to a different
 *      coin is reported as 식별 모호 rather than trusted);
 *   2. not in the table: the coins whose ticker equals the base asset. Exactly one, with a per-coin price that agrees with
 *      the Binance mark (±25 %) → 식별 미확정 (unverified): the candidate is NAMED, but a ticker + price coincidence is not
 *      contract proof, so its FDV is never served as the coin's FDV. A disagreement is 식별 모호. Two or more → 식별 모호
 *      (nothing proves which); none → 미지원. Only the table (official provenance) or a contract match is ever verified.
 * Binance has no official documented public endpoint for FDV / market cap / supply / contract addresses, so CoinGecko stays
 * the source and the Binance side of the proof is the mark price the account view already holds.
 *
 * Transport: at least 10 s between markets calls, a 5-minute pause after a 429 (both endpoints), list retried after 10 min
 * on failure. Values are fresh for 15 minutes, shown as stale after 30, dropped after 6 h (24 h for ids in the table). Any
 * failure keeps the last value (marked stale) or answers 확인 불가 with its state — never a guess. `credentials: 'omit'`, fixed
 * hosts, GET, no redirects, bounded body. Nothing from the owner's account goes into a request (the mark is compared locally,
 * never sent).
 *
 * Surviving a 429 on a shared IP: the last-good rows, the coin list and the backoff deadline live on disk (`CoinMetaStore`), so
 * a restart neither blanks the card nor re-reads the list straight into the limit. When CoinGecko is down and a verified coin
 * has no value at all, DexScreener's keyless token endpoint is asked by the table's chain + contract (never by ticker). Only a
 * pool whose BASE token is that contract counts, deep enough to mean anything and agreeing with the Binance mark when there
 * is one. DexScreener's market cap often just repeats FDV, so no FDV/mcap ratio is derived from it.
 */
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CoachFdv, CoachFdvBasis, CoachFdvState } from '../../shared/binance-coach-types';
import { COIN_REASON_KO, DEFAULT_COIN_ALLOWLIST, coinSourceUrl, resolveCoin, type CoinAllowlist, type CoinContractRef, type CoinIdentity } from '../../shared/binance-coin-ids';
import { HOUR_MS, errorText, isObj, num, str, toIso } from './shared';

export const COINGECKO_HOST = 'api.coingecko.com';
export const COINGECKO_BASE = `https://${COINGECKO_HOST}`;
export const COINGECKO_MARKETS = '/api/v3/coins/markets';
export const COINGECKO_LIST = '/api/v3/coins/list';
export const COIN_SOURCE_NAME = 'CoinGecko';
export const COIN_META_FRESH_MS = 15 * 60_000;
export const COIN_META_STALE_MS = 30 * 60_000;
export const COIN_META_KEEP_MS = 6 * HOUR_MS;
export const COIN_META_MIN_GAP_MS = 10_000;
export const COIN_META_BACKOFF_MS = 5 * 60_000;
export const COIN_META_BATCH_MAX = 50;
export const COIN_META_TIMEOUT_MS = 8_000;
/** The coin list (~4 MB, ~23k coins) is kept a day; a failed read is retried after 10 minutes. */
export const COIN_LIST_TTL_MS = 24 * HOUR_MS;
export const COIN_LIST_RETRY_MS = 10 * 60_000;
export const COIN_LIST_TIMEOUT_MS = 20_000;
export const COIN_LIST_MAX_BYTES = 16_000_000;
/** A ticker-unique candidate is even NAMED (as 식별 미확정) only when CoinGecko's per-coin price is within this fraction of the Binance mark. */
export const COIN_PRICE_MATCH_TOL = 0.25;
const BODY_MAX_BYTES = 1_000_000;
/** How long a table (verified) id's last value is served while the source is down. */
export const COIN_META_KEEP_VERIFIED_MS = 24 * HOUR_MS;
export const DEXSCREENER_HOST = 'api.dexscreener.com';
export const DEXSCREENER_BASE = `https://${DEXSCREENER_HOST}`;
export const DEX_SOURCE_NAME = 'DexScreener';
export const DEX_MIN_GAP_MS = 60_000;
export const DEX_BATCH_MAX = 30;
/** A pool thinner than this is too easy to push around to quote an FDV from. */
export const DEX_MIN_LIQUIDITY_USD = 10_000;
/** …unless the Binance mark agrees with the pool's price, which already proves the pool tracks the real market. */
export const DEX_MIN_LIQUIDITY_MARKED_USD = 2_000;
/** CoinGecko platform id → DexScreener chain id. A chain not listed here is simply not asked. */
export const DEX_CHAINS: Readonly<Record<string, string>> = { ethereum: 'ethereum', 'binance-smart-chain': 'bsc', solana: 'solana', base: 'base', 'arbitrum-one': 'arbitrum', 'polygon-pos': 'polygon', avalanche: 'avalanche', 'optimistic-ethereum': 'optimism' };
const COIN_HOSTS: ReadonlySet<string> = new Set([COINGECKO_HOST, DEXSCREENER_HOST]);

export interface CoinMetaResponse { status: number; body: unknown }
/** GET `url`; resolves for any HTTP status, rejects only on a network failure / timeout. `maxBytes` bounds the body. */
export type CoinMetaHttp = (url: string, timeoutMs: number, maxBytes?: number) => Promise<CoinMetaResponse>;

/** The production transport: https to the two public hosts only, GET, no cookies, no redirects, bounded body. */
export const coinMetaFetch: CoinMetaHttp = async (url, timeoutMs, maxBytes = BODY_MAX_BYTES) => {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !COIN_HOSTS.has(u.host)) throw new Error('허용되지 않은 주소');
  const res = await fetch(url, { method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', 'user-agent': 'ai-msg hub (read-only, no account data)' } });
  const text = await res.text();
  if (text.length > maxBytes) throw new Error('응답이 너무 큼');
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { status: res.status, body };
};

export interface CoinMarketRow {
  id: string; name: string | null; priceUsd: number | null; mcapUsd: number | null; fdvUsd: number | null;
  circulating: number | null; totalSupply: number | null; maxSupply: number | null; lastUpdated: string | null;
}

const pos = (v: unknown): number | null => { const n = num(v); return n !== null && n > 0 ? n : null; };

/** One `/coins/markets` row → the numbers we keep (null for anything missing / non-positive). */
export function mapMarketsRow(r: unknown): CoinMarketRow | null {
  if (!isObj(r)) return null;
  const id = str(r.id, 64);
  if (!id) return null;
  return { id, name: str(r.name, 60), priceUsd: pos(r.current_price), mcapUsd: pos(r.market_cap), fdvUsd: pos(r.fully_diluted_valuation), circulating: pos(r.circulating_supply), totalSupply: pos(r.total_supply), maxSupply: pos(r.max_supply), lastUpdated: toIso(r.last_updated) };
}

/** FDV with its basis: the source's own number, else price × total supply, else price × max supply. */
export function fdvFromRow(row: CoinMarketRow): { fdvUsd: number | null; basis: CoachFdvBasis | null } {
  if (row.fdvUsd !== null) return { fdvUsd: row.fdvUsd, basis: 'source' };
  if (row.priceUsd !== null && row.totalSupply !== null) return { fdvUsd: row.priceUsd * row.totalSupply, basis: 'price_x_total_supply' };
  if (row.priceUsd !== null && row.maxSupply !== null) return { fdvUsd: row.priceUsd * row.maxSupply, basis: 'price_x_max_supply' };
  return { fdvUsd: null, basis: null };
}

const unavailable = (base: string, multiplier: number, state: CoachFdvState, reason: string, extra: Partial<CoachFdv> = {}): CoachFdv => ({
  status: 'unavailable', state, reason, identity: null, base, multiplier, coinId: null, coinName: null, priceUsd: null, fdvUsd: null, fdvBasis: null, mcapUsd: null, ratio: null,
  circulating: null, totalSupply: null, maxSupply: null, sourceName: null, sourceUrl: null, fetchedAt: null, stale: false, ...extra,
});

/** A cached row → the card's FDV block. `ratio` only when FDV is the source's own and mcap is present (same fetch). */
export function fdvOf(base: string, multiplier: number, coinId: string, row: CoinMarketRow, fetchedAtMs: number, nowMs: number, identity: string | null = null): CoachFdv {
  const { fdvUsd, basis } = fdvFromRow(row);
  const stale = nowMs - fetchedAtMs > COIN_META_STALE_MS;
  const ratio = basis === 'source' && fdvUsd !== null && row.mcapUsd !== null ? Math.round(fdvUsd / row.mcapUsd * 100) / 100 : null;
  const none = fdvUsd === null && row.mcapUsd === null;
  return {
    status: none ? 'unavailable' : 'ok', state: none ? 'error' : 'ok',
    reason: none ? '출처에 FDV·시가총액·공급량이 없음' : null, identity,
    base, multiplier, coinId, coinName: row.name, priceUsd: row.priceUsd, fdvUsd, fdvBasis: basis, mcapUsd: row.mcapUsd, ratio,
    circulating: row.circulating, totalSupply: row.totalSupply, maxSupply: row.maxSupply,
    sourceName: COIN_SOURCE_NAME, sourceUrl: coinSourceUrl(coinId), fetchedAt: new Date(fetchedAtMs).toISOString(), stale,
  };
}

/** A symbol to look up, with the Binance mark (per contract unit) when known — the local price check for ticker-unique matches. */
export interface CoinMetaQuery { symbol: string; mark: number | null }

export interface CoinMetaService {
  /** FDV blocks for these symbols (at most one list read + one batched markets call). Unknown → 확인 불가 with a state, never throws. */
  get(items: readonly (string | CoinMetaQuery)[]): Promise<Map<string, CoachFdv>>;
}

export interface CoinMetaDeps { http: CoinMetaHttp; now?: () => number; allowlist?: CoinAllowlist; store?: CoinMetaStore }

/** A cached row; `source` is set only when it came from the DexScreener fallback. */
export interface CoinCacheEntry { row: CoinMarketRow; at: number; source?: 'dexscreener' }
/** What goes to disk: public market numbers, ids and contract addresses only — never a mark, a position or a credential. */
export interface CoinMetaSnapshot { rows: CoinCacheEntry[]; backoffUntil: number }
export interface CoinMetaListFile { at: number; entries: CoinListEntry[] }
/** Last-good persistence. Everything is best-effort: a store failure must never cost the card a value. */
export interface CoinMetaStore {
  load(): Promise<{ snapshot: unknown; list: unknown }>;
  saveSnapshot(s: CoinMetaSnapshot): Promise<void>;
  saveList(l: CoinMetaListFile): Promise<void>;
}

export const COIN_META_CACHE_FILE = 'coin-meta-cache.json';
export const COIN_META_LIST_FILE = 'coin-meta-list.json';
export const defaultCoinMetaDir = (home = homedir()): string => join(home, '.local/state/ai-msg');

/** The store on disk: two owner-only JSON files, replaced atomically; the list is apart because it is ~4 MB and changes daily. */
export function coinMetaFileStore(dir = defaultCoinMetaDir()): CoinMetaStore {
  const read = async (name: string): Promise<unknown> => {
    try {
      const text = await fs.readFile(join(dir, name), 'utf8');
      return text.length > COIN_LIST_MAX_BYTES ? null : JSON.parse(text);
    } catch { return null; }
  };
  const write = async (name: string, value: unknown): Promise<void> => {
    const file = join(dir, name), tmp = `${file}.${process.pid}.tmp`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
    await fs.rename(tmp, file);
  };
  return {
    load: async () => { const [snapshot, list] = await Promise.all([read(COIN_META_CACHE_FILE), read(COIN_META_LIST_FILE)]); return { snapshot, list }; },
    saveSnapshot: (s) => write(COIN_META_CACHE_FILE, s),
    saveList: (l) => write(COIN_META_LIST_FILE, l),
  };
}

/** One persisted row back through the same checks a response gets; anything malformed or from the future is dropped. */
export function parseCacheEntry(v: unknown, nowMs: number): CoinCacheEntry | null {
  if (!isObj(v) || !isObj(v.row)) return null;
  const at = num(v.at), id = str(v.row.id, 64);
  if (at === null || at > nowMs || !id) return null;
  const r = v.row;
  const row: CoinMarketRow = { id, name: str(r.name, 60), priceUsd: pos(r.priceUsd), mcapUsd: pos(r.mcapUsd), fdvUsd: pos(r.fdvUsd), circulating: pos(r.circulating), totalSupply: pos(r.totalSupply), maxSupply: pos(r.maxSupply), lastUpdated: toIso(r.lastUpdated) };
  return { row, at, ...(v.source === 'dexscreener' ? { source: 'dexscreener' as const } : {}) };
}

export const dexTokensUrl = (chain: string, contracts: readonly string[]): string => `${DEXSCREENER_BASE}/tokens/v1/${encodeURIComponent(chain)}/${contracts.map(encodeURIComponent).join(',')}`;
export const dexSourceUrl = (c: CoinContractRef): string => `https://dexscreener.com/${encodeURIComponent(DEX_CHAINS[c.chain] ?? c.chain)}/${encodeURIComponent(c.contract)}`;
const sameAddress = (a: string, b: string): boolean => (a.startsWith('0x') ? a.toLowerCase() === b.toLowerCase() : a === b);

/** `/tokens/v1` body → the row of the deepest pool whose base token IS this contract (the quote side of a pair reports the other token's FDV). */
export function pickDexRow(body: unknown, coinId: string, name: string | null, chain: string, contract: string, minLiquidityUsd = DEX_MIN_LIQUIDITY_USD): CoinMarketRow | null {
  if (!Array.isArray(body)) return null;
  let best: { liq: number; row: CoinMarketRow } | null = null;
  for (const p of body) {
    if (!isObj(p) || p.chainId !== chain || !isObj(p.baseToken) || !isObj(p.liquidity)) continue;
    const addr = str(p.baseToken.address, 100), liq = pos(p.liquidity.usd), fdvUsd = pos(p.fdv);
    if (!addr || !sameAddress(addr, contract) || liq === null || liq < minLiquidityUsd || fdvUsd === null) continue;
    // DexScreener sends priceUsd as a decimal string
    const priceUsd = pos(typeof p.priceUsd === 'string' && /^\d+(\.\d+)?(e-?\d+)?$/i.test(p.priceUsd) ? Number(p.priceUsd) : p.priceUsd);
    if (!best || liq > best.liq) best = { liq, row: { id: coinId, name, priceUsd, mcapUsd: pos(p.marketCap), fdvUsd, circulating: null, totalSupply: null, maxSupply: null, lastUpdated: null } };
  }
  return best?.row ?? null;
}

export function marketsUrl(ids: readonly string[]): string {
  const q = new URLSearchParams({ vs_currency: 'usd', ids: [...ids].sort().join(','), per_page: String(COIN_META_BATCH_MAX), page: '1', sparkline: 'false', precision: 'full' });
  return `${COINGECKO_BASE}${COINGECKO_MARKETS}?${q}`;
}
export const listUrl = (): string => `${COINGECKO_BASE}${COINGECKO_LIST}?include_platform=true`;

export interface CoinListEntry { id: string; symbol: string; name: string | null; platforms: Record<string, string> }
/** The coin list indexed two ways: by upper-case ticker and by `chain:contract` (EVM addresses lower-cased). */
export interface CoinListIndex { count: number; bySymbol: Map<string, CoinListEntry[]>; byContract: Map<string, CoinListEntry> }

const contractKey = (c: CoinContractRef): string => `${c.chain}:${c.contract.startsWith('0x') ? c.contract.toLowerCase() : c.contract}`;

/** `/coins/list?include_platform=true` body → the index (malformed rows dropped). null when the body is not a list. */
export function indexCoinList(body: unknown): CoinListIndex | null {
  if (!Array.isArray(body)) return null;
  const bySymbol = new Map<string, CoinListEntry[]>(), byContract = new Map<string, CoinListEntry>();
  let count = 0;
  for (const r of body) {
    if (!isObj(r)) continue;
    const id = str(r.id, 64), symbol = str(r.symbol, 20);
    if (!id || !symbol) continue;
    const platforms: Record<string, string> = {};
    if (isObj(r.platforms)) for (const [chain, addr] of Object.entries(r.platforms)) { const a = str(addr, 100); if (a && str(chain, 64)) platforms[chain] = a; }
    const e: CoinListEntry = { id, symbol: symbol.toUpperCase(), name: str(r.name, 60), platforms };
    count++;
    const arr = bySymbol.get(e.symbol);
    if (arr) arr.push(e); else bySymbol.set(e.symbol, [e]);
    for (const [chain, addr] of Object.entries(platforms)) byContract.set(contractKey({ chain, contract: addr }), e);
  }
  return { count, bySymbol, byContract };
}

const short = (c: CoinContractRef): string => { const a = c.contract.startsWith('0x') ? c.contract.toLowerCase() : c.contract; return `${c.chain} ${a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a}`; };

/** What the table + the coin list say the symbol is, before any price is known. */
export interface Resolved {
  ident: CoinIdentity;
  coinId: string | null;
  coinName: string | null;
  identity: string | null;
  /** Needs the markets row's price to agree with the Binance mark before it counts. */
  priceCheck: boolean;
  /** When `coinId` is null: the state and the reason. */
  state: CoachFdvState;
  reason: string | null;
  /** Other candidates (ambiguous), for the reason text. */
  candidates?: string[];
}

/** Identity resolution — pure over the table and the (possibly absent) coin list index. */
export function resolveIdentity(symbol: string, allowlist: CoinAllowlist, list: CoinListIndex | null, listState: 'ok' | 'pending' | 'rate_limited' | 'error', listError: string | null): Resolved {
  const ident = resolveCoin(symbol, allowlist);
  const base = { ident, coinName: ident.coinName, priceCheck: false, state: 'ok' as CoachFdvState, reason: null as string | null };
  if (ident.reason === 'bad_symbol') return { ...base, coinId: null, identity: null, state: 'unsupported', reason: COIN_REASON_KO.bad_symbol };
  if (ident.reason === 'ambiguous') return { ...base, coinId: null, identity: null, state: 'ambiguous', reason: COIN_REASON_KO.ambiguous };
  const noList = (): Resolved => ({ ...base, coinId: null, identity: null, state: listState === 'ok' ? 'error' : listState, reason: listState === 'pending' ? '코인 목록 조회 전 (다음 라운드)' : listState === 'rate_limited' ? (listError ?? '출처 요청 제한 (429)') : (listError ?? '코인 목록을 읽지 못함') });
  if (ident.reason === null && ident.coinId) {
    // a hand-checked id; when it carries a contract and the list is here, the list must agree
    if (ident.contract && list) {
      const hit = list.byContract.get(contractKey(ident.contract));
      if (hit && hit.id !== ident.coinId) return { ...base, coinId: null, identity: null, state: 'ambiguous', reason: `매핑 id '${ident.coinId}' 와 컨트랙트(${short(ident.contract)})의 코인 '${hit.id}' 이 다름 · 매핑 확인 필요` };
      return { ...base, coinId: ident.coinId, identity: hit ? `수동 매핑 · 컨트랙트 일치 (${short(ident.contract)})` : `수동 매핑 (컨트랙트 ${short(ident.contract)} 는 코인 목록에 없음)` };
    }
    return { ...base, coinId: ident.coinId, identity: ident.contract ? `수동 매핑 · 컨트랙트 ${short(ident.contract)}` : '수동 매핑 (검증된 목록)' };
  }
  if (ident.reason === 'contract' && ident.contract) {
    if (!list) return noList();
    const hit = list.byContract.get(contractKey(ident.contract));
    if (!hit) return { ...base, coinId: null, identity: null, state: 'unsupported', reason: `컨트랙트 ${short(ident.contract)} 를 가진 코인이 출처 목록에 없음` };
    return { ...base, coinId: hit.id, coinName: ident.coinName ?? hit.name, identity: `컨트랙트 일치 (${short(ident.contract)})` };
  }
  // not in the table: ticker candidates from the public list, one only, price-checked
  if (!list) return noList();
  const cands = list.bySymbol.get(ident.base) ?? [];
  if (cands.length === 0) return { ...base, coinId: null, identity: null, state: 'unsupported', reason: `출처(CoinGecko)에 티커 ${ident.base} 인 코인이 없음` };
  if (cands.length > 1) return { ...base, coinId: null, identity: null, state: 'ambiguous', reason: `티커 ${ident.base} 를 쓰는 코인이 ${cands.length}개 (${cands.slice(0, 3).map((c) => c.id).join(', ')}${cands.length > 3 ? ' …' : ''}) · 컨트랙트 없이는 특정 불가`, candidates: cands.map((c) => c.id) };
  const one = cands[0]!;
  const chains = Object.entries(one.platforms);
  return { ...base, coinId: one.id, coinName: one.name, priceCheck: true, identity: `티커 유일 일치${chains.length ? ` (${short({ chain: chains[0]![0], contract: chains[0]![1] })})` : ''}` };
}

export function createCoinMetaService(deps: CoinMetaDeps): CoinMetaService {
  const now = deps.now ?? (() => Date.now());
  const allowlist = deps.allowlist ?? DEFAULT_COIN_ALLOWLIST;
  const cache = new Map<string, CoinCacheEntry>();
  const verifiedIds = new Set(Object.values(allowlist).flatMap((e) => (e?.id ? [e.id] : [])));
  const keepMs = (id: string): number => (verifiedIds.has(id) ? COIN_META_KEEP_VERIFIED_MS : COIN_META_KEEP_MS);
  let dexNextAt = 0, dexInflight: Promise<void> | null = null, loaded: Promise<void> | null = null;
  let lastCallAt = -Infinity, backoffUntil = 0, lastError: string | null = null;
  let inflight: Promise<void> | null = null;
  /** Ids a 200 answer did not contain (wrong id in the allowlist, delisted) — told apart from 'not asked yet'. */
  const absent = new Map<string, number>();
  let list: { index: CoinListIndex; at: number } | null = null;
  let listTriedAt = -Infinity, listError: string | null = null, listInflight: Promise<void> | null = null;

  async function loadStore(store: CoinMetaStore): Promise<void> {
    let saved: { snapshot: unknown; list: unknown };
    try { saved = await store.load(); } catch { return; }
    const t = now();
    if (isObj(saved.snapshot)) {
      if (Array.isArray(saved.snapshot.rows)) for (const v of saved.snapshot.rows) { const e = parseCacheEntry(v, t); if (e && !cache.has(e.row.id)) cache.set(e.row.id, e); }
      const until = num(saved.snapshot.backoffUntil);
      if (until !== null) backoffUntil = Math.max(backoffUntil, Math.min(until, t + COIN_META_BACKOFF_MS));
    }
    if (isObj(saved.list)) {
      const at = num(saved.list.at), index = indexCoinList(saved.list.entries);
      if (at !== null && at <= t && index && index.count > 0 && !list) list = { index, at };
    }
  }

  const saveSnapshot = async (): Promise<void> => {
    try { await deps.store?.saveSnapshot({ rows: [...cache.values()], backoffUntil }); } catch { /* best-effort */ }
  };

  async function refreshDex(want: readonly Resolved[], marks: ReadonlyMap<string, number | null>): Promise<void> {
    const t = now();
    dexNextAt = t + DEX_MIN_GAP_MS;
    const byChain = new Map<string, Resolved[]>();
    for (const r of want) {
      const chain = DEX_CHAINS[r.ident.contract!.chain];
      if (chain) byChain.set(chain, [...(byChain.get(chain) ?? []), r]);
    }
    let got = false;
    for (const [chain, rs] of byChain) {
      const batch = rs.slice(0, DEX_BATCH_MAX);
      try {
        const res = await deps.http(dexTokensUrl(chain, batch.map((r) => r.ident.contract!.contract)), COIN_META_TIMEOUT_MS);
        if (res.status === 429) { dexNextAt = now() + COIN_META_BACKOFF_MS; return; }
        if (res.status !== 200) continue;
        const at = now();
        for (const r of batch) {
          // the contract proves which token; the mark catches a pool that has drifted away from the real market
          const mark = [...marks].find(([s]) => resolveCoin(s, allowlist).coinId === r.coinId)?.[1] ?? null;
          const perCoin = mark !== null && mark > 0 ? mark / r.ident.multiplier : null;
          const row = pickDexRow(res.body, r.coinId!, r.coinName, chain, r.ident.contract!.contract, perCoin !== null ? DEX_MIN_LIQUIDITY_MARKED_USD : DEX_MIN_LIQUIDITY_USD);
          if (!row) continue;
          if (perCoin !== null && (row.priceUsd === null || Math.abs(row.priceUsd - perCoin) / perCoin > COIN_PRICE_MATCH_TOL)) continue;
          cache.set(row.id, { row, at, source: 'dexscreener' });
          got = true;
        }
      } catch { /* the fallback failing leaves the state CoinGecko already gave */ }
    }
    if (got) await saveSnapshot();
  }

  async function refreshList(): Promise<void> {
    const t = now();
    listTriedAt = t;
    try {
      const res = await deps.http(listUrl(), COIN_LIST_TIMEOUT_MS, COIN_LIST_MAX_BYTES);
      if (res.status === 429) { backoffUntil = t + COIN_META_BACKOFF_MS; listError = '출처 요청 제한 (429) · 5분 뒤 다시'; await saveSnapshot(); return; }
      const index = res.status === 200 ? indexCoinList(res.body) : null;
      if (!index) { listError = `코인 목록 응답 ${res.status}`; return; }
      list = { index, at: now() };
      listError = null;
      const entries = [...index.bySymbol.values()].flat();
      try { await deps.store?.saveList({ at: list.at, entries }); } catch { /* best-effort */ }
    } catch (err) { listError = `코인 목록 연결 실패 · ${errorText(err)}`; }
  }

  async function refresh(ids: string[]): Promise<void> {
    const t = now();
    lastCallAt = t;
    try {
      const res = await deps.http(marketsUrl(ids), COIN_META_TIMEOUT_MS);
      if (res.status === 429) { backoffUntil = t + COIN_META_BACKOFF_MS; lastError = '출처 요청 제한 (429) · 5분 뒤 다시'; await saveSnapshot(); return; }
      if (res.status !== 200 || !Array.isArray(res.body)) { lastError = `출처 응답 ${res.status}`; return; }
      const at = now();
      for (const r of res.body) { const row = mapMarketsRow(r); if (row && ids.includes(row.id)) { cache.set(row.id, { row, at }); absent.delete(row.id); } }
      for (const id of ids) if (!cache.has(id)) absent.set(id, at);
      lastError = null;
      await saveSnapshot();
    } catch (err) { lastError = `출처 연결 실패 · ${errorText(err)}`; }
  }

  return {
    async get(items) {
      if (deps.store) await (loaded ??= loadStore(deps.store));
      const t = now();
      for (const [id, e] of cache) if (t - e.at > keepMs(id)) cache.delete(id);
      const marks = new Map<string, number | null>();
      for (const it of items) { const q = typeof it === 'string' ? { symbol: it, mark: null } : it; if (!marks.has(q.symbol) || marks.get(q.symbol) === null) marks.set(q.symbol, q.mark); }
      const symbols = [...marks.keys()];
      // the coin list, only when some symbol needs it (not in the table, or tied to a contract)
      const pre = new Map(symbols.map((s) => [s, resolveCoin(s, allowlist)] as const));
      const needList = [...pre.values()].some((i) => i.reason === 'unlisted' || i.reason === 'contract' || (i.reason === null && i.contract !== null));
      const listFresh = list !== null && t - list.at < COIN_LIST_TTL_MS;
      if (needList && !listFresh && t >= backoffUntil && t - listTriedAt >= COIN_LIST_RETRY_MS) {
        listInflight ??= refreshList().finally(() => { listInflight = null; });
      }
      if (listInflight) await listInflight;
      const t1 = now();
      const listState: 'ok' | 'pending' | 'rate_limited' | 'error' = list ? 'ok' : t1 < backoffUntil ? 'rate_limited' : listError ? 'error' : 'pending';
      const resolved = new Map(symbols.map((s) => [s, resolveIdentity(s, allowlist, list?.index ?? null, listState, listError)] as const));
      const need = [...new Set([...resolved.values()].map((r) => r.coinId).filter((id): id is string => id !== null && (!cache.has(id) || cache.get(id)!.source === 'dexscreener' || t1 - cache.get(id)!.at > COIN_META_FRESH_MS)))];
      if (need.length && t1 >= backoffUntil && t1 - lastCallAt >= COIN_META_MIN_GAP_MS) {
        inflight ??= refresh(need.slice(0, COIN_META_BATCH_MAX)).finally(() => { inflight = null; });
      }
      if (inflight) await inflight;
      const t2 = now();
      if ((t2 < backoffUntil || lastError !== null) && t2 >= dexNextAt) {
        const want = [...new Map([...resolved.values()].filter((r) => {
          if (r.coinId === null || r.ident.contract === null || r.priceCheck) return false;
          const e = cache.get(r.coinId);
          return !e || (e.source === 'dexscreener' && t2 - e.at > COIN_META_FRESH_MS);
        }).map((r) => [r.coinId, r] as const)).values()];
        if (want.length) dexInflight ??= refreshDex(want, marks).finally(() => { dexInflight = null; });
      }
      if (dexInflight) await dexInflight;
      const out = new Map<string, CoachFdv>();
      for (const [symbol, r] of resolved) {
        const i = r.ident;
        if (r.coinId === null) { out.set(symbol, unavailable(i.base, i.multiplier, r.state, r.reason ?? '확인 불가', { coinName: r.coinName })); continue; }
        const hit = cache.get(r.coinId);
        if (!hit) {
          const gone = absent.get(r.coinId);
          const limited = t2 < backoffUntil;
          const why = gone !== undefined && t2 - gone < COIN_META_FRESH_MS ? `출처 응답에 '${r.coinId}' 없음 (매핑 id 확인 필요)` : limited ? (lastError ?? '출처 요청 제한') : lastError ?? (need.length > COIN_META_BATCH_MAX ? '이번 라운드 배치 초과 · 다음에 조회' : '아직 조회 전');
          const state: CoachFdvState = limited ? 'rate_limited' : lastError || gone !== undefined ? 'error' : 'pending';
          out.set(symbol, unavailable(i.base, i.multiplier, state, why, { coinId: r.coinId, coinName: r.coinName, identity: r.identity, sourceName: COIN_SOURCE_NAME, sourceUrl: coinSourceUrl(r.coinId) }));
          continue;
        }
        if (r.priceCheck) {
          // ticker-unique: the same asset trades at the same price — the Binance mark (per coin) must agree with the source
          const mark = marks.get(symbol) ?? null;
          const perCoin = mark !== null && mark > 0 ? mark / i.multiplier : null;
          if (perCoin === null) { out.set(symbol, unavailable(i.base, i.multiplier, 'ambiguous', `티커 유일 일치 '${r.coinId}' 이지만 마크 가격이 없어 같은 코인인지 확인 못 함`, { coinId: r.coinId, coinName: r.coinName, identity: r.identity, sourceName: COIN_SOURCE_NAME, sourceUrl: coinSourceUrl(r.coinId) })); continue; }
          const src = hit.row.priceUsd;
          const diff = src !== null ? Math.abs(src - perCoin) / perCoin : null;
          if (diff === null || diff > COIN_PRICE_MATCH_TOL) { out.set(symbol, unavailable(i.base, i.multiplier, 'ambiguous', `티커 유일 일치 '${r.coinId}' 의 출처 가격${src !== null ? ` ${src.toPrecision(4)}` : ' 없음'} 이 마크 ${perCoin.toPrecision(4)} 와 ${diff !== null ? `${Math.round(diff * 100)}% ` : ''}달라 같은 코인으로 보지 않음`, { coinId: r.coinId, coinName: r.coinName, identity: r.identity, sourceName: COIN_SOURCE_NAME, sourceUrl: coinSourceUrl(r.coinId) })); continue; }
          // ticker + price agree, but that is a coincidence check, not contract proof: name the candidate, serve no FDV
          out.set(symbol, unavailable(i.base, i.multiplier, 'unverified', `후보 '${r.coinName ?? r.coinId}' (${r.coinId}) 은 티커와 가격만 일치 (마크 대비 ${(diff * 100).toFixed(1)}%) · 컨트랙트 증거 없음 → FDV 표시 안 함`, { coinId: r.coinId, coinName: r.coinName, identity: `티커+가격 일치 (미확정) · ${r.identity} · 마크 대비 가격 차 ${(diff * 100).toFixed(1)}%`, sourceName: COIN_SOURCE_NAME, sourceUrl: coinSourceUrl(r.coinId) }));
          continue;
        }
        const fdv = fdvOf(i.base, i.multiplier, r.coinId, hit.row, hit.at, t2, r.identity);
        out.set(symbol, hit.source === 'dexscreener' && i.contract
          ? { ...fdv, ratio: null, sourceName: DEX_SOURCE_NAME, sourceUrl: dexSourceUrl(i.contract), identity: `${r.identity ?? ''} · CoinGecko 대신 DexScreener` }
          : fdv);
      }
      return out;
    },
  };
}
