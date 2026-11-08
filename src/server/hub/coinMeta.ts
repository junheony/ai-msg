/**
 * FDV / circulating market cap for the 코칭 card, from CoinGecko's public, keyless `/api/v3/coins/markets`.
 *
 * - Identity first: a Binance symbol becomes a CoinGecko id only through the allowlist (shared/binance-coin-ids.ts);
 *   unlisted or ambiguous tickers are 확인 불가 and never reach a URL.
 * - One batched GET per round for every id that needs a refresh (≤ 50 ids), never a universe scan, at least 10 s between
 *   upstream calls, a 5-minute pause after a 429. Values are fresh for 15 minutes, shown as stale after 30, dropped after 6 h.
 * - Any failure keeps the last value (marked stale) or answers 확인 불가 — never a guess.
 * - The transport sends no cookie, no credential, no session header: `credentials: 'omit'`, fixed host, GET, no redirects,
 *   bounded body. Nothing from the owner's account ever goes into the request.
 * - FDV comes from the source when it reports one; otherwise it is price × total supply (labelled), else price × max
 *   supply (labelled). The FDV / mcap ratio is only given when both are the source's own numbers from the same fetch.
 */
import type { CoachFdv, CoachFdvBasis } from '../../shared/binance-coach-types';
import { COIN_REASON_KO, DEFAULT_COIN_ALLOWLIST, coinSourceUrl, resolveCoin, type CoinAllowlist } from '../../shared/binance-coin-ids';
import { HOUR_MS, errorText, isObj, num, str, toIso } from './shared';

export const COINGECKO_HOST = 'api.coingecko.com';
export const COINGECKO_BASE = `https://${COINGECKO_HOST}`;
export const COINGECKO_MARKETS = '/api/v3/coins/markets';
export const COIN_SOURCE_NAME = 'CoinGecko';
export const COIN_META_FRESH_MS = 15 * 60_000;
export const COIN_META_STALE_MS = 30 * 60_000;
export const COIN_META_KEEP_MS = 6 * HOUR_MS;
export const COIN_META_MIN_GAP_MS = 10_000;
export const COIN_META_BACKOFF_MS = 5 * 60_000;
export const COIN_META_BATCH_MAX = 50;
export const COIN_META_TIMEOUT_MS = 8_000;
const BODY_MAX_BYTES = 1_000_000;

export interface CoinMetaResponse { status: number; body: unknown }
/** GET `url`; resolves for any HTTP status, rejects only on a network failure / timeout. */
export type CoinMetaHttp = (url: string, timeoutMs: number) => Promise<CoinMetaResponse>;

/** The production transport: https to api.coingecko.com only, GET, no cookies, no redirects, bounded body. */
export const coinMetaFetch: CoinMetaHttp = async (url, timeoutMs) => {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.host !== COINGECKO_HOST) throw new Error('허용되지 않은 주소');
  const res = await fetch(url, { method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', 'user-agent': 'ai-msg hub (read-only, no account data)' } });
  const text = await res.text();
  if (text.length > BODY_MAX_BYTES) throw new Error('응답이 너무 큼');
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

const unavailable = (base: string, multiplier: number, reason: string, extra: Partial<CoachFdv> = {}): CoachFdv => ({
  status: 'unavailable', reason, base, multiplier, coinId: null, coinName: null, priceUsd: null, fdvUsd: null, fdvBasis: null, mcapUsd: null, ratio: null,
  circulating: null, totalSupply: null, maxSupply: null, sourceName: null, sourceUrl: null, fetchedAt: null, stale: false, ...extra,
});

/** A cached row → the card's FDV block. `ratio` only when FDV is the source's own and mcap is present (same fetch). */
export function fdvOf(base: string, multiplier: number, coinId: string, row: CoinMarketRow, fetchedAtMs: number, nowMs: number): CoachFdv {
  const { fdvUsd, basis } = fdvFromRow(row);
  const stale = nowMs - fetchedAtMs > COIN_META_STALE_MS;
  const ratio = basis === 'source' && fdvUsd !== null && row.mcapUsd !== null ? Math.round(fdvUsd / row.mcapUsd * 100) / 100 : null;
  return {
    status: fdvUsd === null && row.mcapUsd === null ? 'unavailable' : 'ok',
    reason: fdvUsd === null && row.mcapUsd === null ? '출처에 FDV·시가총액·공급량이 없음' : null,
    base, multiplier, coinId, coinName: row.name, priceUsd: row.priceUsd, fdvUsd, fdvBasis: basis, mcapUsd: row.mcapUsd, ratio,
    circulating: row.circulating, totalSupply: row.totalSupply, maxSupply: row.maxSupply,
    sourceName: COIN_SOURCE_NAME, sourceUrl: coinSourceUrl(coinId), fetchedAt: new Date(fetchedAtMs).toISOString(), stale,
  };
}

export interface CoinMetaService {
  /** FDV blocks for these symbols (one batched upstream call at most). Unknown → 확인 불가, never throws. */
  get(symbols: readonly string[]): Promise<Map<string, CoachFdv>>;
}

export interface CoinMetaDeps { http: CoinMetaHttp; now?: () => number; allowlist?: CoinAllowlist }

export function marketsUrl(ids: readonly string[]): string {
  const q = new URLSearchParams({ vs_currency: 'usd', ids: [...ids].sort().join(','), per_page: String(COIN_META_BATCH_MAX), page: '1', sparkline: 'false', precision: 'full' });
  return `${COINGECKO_BASE}${COINGECKO_MARKETS}?${q}`;
}

export function createCoinMetaService(deps: CoinMetaDeps): CoinMetaService {
  const now = deps.now ?? (() => Date.now());
  const allowlist = deps.allowlist ?? DEFAULT_COIN_ALLOWLIST;
  const cache = new Map<string, { row: CoinMarketRow; at: number }>();
  let lastCallAt = -Infinity, backoffUntil = 0, lastError: string | null = null;
  let inflight: Promise<void> | null = null;
  /** Ids a 200 answer did not contain (wrong id in the allowlist, delisted) — told apart from 'not asked yet'. */
  const absent = new Map<string, number>();

  async function refresh(ids: string[]): Promise<void> {
    const t = now();
    lastCallAt = t;
    try {
      const res = await deps.http(marketsUrl(ids), COIN_META_TIMEOUT_MS);
      if (res.status === 429) { backoffUntil = t + COIN_META_BACKOFF_MS; lastError = '출처 요청 제한 (429) · 5분 뒤 다시'; return; }
      if (res.status !== 200 || !Array.isArray(res.body)) { lastError = `출처 응답 ${res.status}`; return; }
      const at = now();
      for (const r of res.body) { const row = mapMarketsRow(r); if (row && ids.includes(row.id)) { cache.set(row.id, { row, at }); absent.delete(row.id); } }
      for (const id of ids) if (!cache.has(id)) absent.set(id, at);
      lastError = null;
    } catch (err) { lastError = `출처 연결 실패 · ${errorText(err)}`; }
  }

  return {
    async get(symbols) {
      const t = now();
      for (const [id, e] of cache) if (t - e.at > COIN_META_KEEP_MS) cache.delete(id);
      const ident = new Map([...new Set(symbols)].map((s) => [s, resolveCoin(s, allowlist)] as const));
      const need = [...new Set([...ident.values()].map((i) => i.coinId).filter((id): id is string => id !== null && (!cache.has(id) || t - cache.get(id)!.at > COIN_META_FRESH_MS)))];
      if (need.length && t >= backoffUntil && t - lastCallAt >= COIN_META_MIN_GAP_MS) {
        inflight ??= refresh(need.slice(0, COIN_META_BATCH_MAX)).finally(() => { inflight = null; });
      }
      if (inflight) await inflight;
      const out = new Map<string, CoachFdv>();
      const t2 = now();
      for (const [symbol, i] of ident) {
        if (i.coinId === null) { out.set(symbol, unavailable(i.base, i.multiplier, COIN_REASON_KO[i.reason ?? 'unlisted'])); continue; }
        const hit = cache.get(i.coinId);
        if (!hit) {
          const gone = absent.get(i.coinId);
          const why = gone !== undefined && t2 - gone < COIN_META_FRESH_MS ? `출처 응답에 '${i.coinId}' 없음 (매핑 id 확인 필요)` : t2 < backoffUntil ? (lastError ?? '출처 요청 제한') : lastError ?? (need.length > COIN_META_BATCH_MAX ? '이번 라운드 배치 초과 · 다음에 조회' : '아직 조회 전');
          out.set(symbol, unavailable(i.base, i.multiplier, `${why}`, { coinId: i.coinId, coinName: i.coinName, sourceName: COIN_SOURCE_NAME, sourceUrl: coinSourceUrl(i.coinId) }));
          continue;
        }
        out.set(symbol, fdvOf(i.base, i.multiplier, i.coinId, hit.row, hit.at, t2));
      }
      return out;
    },
  };
}
