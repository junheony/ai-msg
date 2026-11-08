/**
 * 내 바이낸스 · 포지션 코칭 (`GET /api/hub/binance/coach`): one read-only card per open futures position. The server joins
 * the account view it already holds (binanceAccount.ts, never a second signed call) with three public, keyless sources:
 *   - CoinGecko `/coins/markets` for FDV / circulating market cap (coinMeta.ts; cached, batched, allowlisted ids only),
 *   - public closed candles for trend / support / resistance / ATR (coachLevels.ts via the replay market service),
 *   - the 트레이딩룸 SR snapshot MSG already reads (hub/sr.ts), when it has the symbol.
 * Everything here is descriptive and conditional: no probabilities, no certainty, no action. Field names stay clear of
 * the hub's secret-name filter (`key|token|secret|wallet|…` are dropped from every answer).
 */

export type CoachFdvStatus = 'ok' | 'unavailable';
export type CoachFdvBasis = 'source' | 'price_x_total_supply' | 'price_x_max_supply';
/**
 * Why the FDV block is what it is, for the compact badge:
 *   ok (identity proven: hand-checked table with provenance, or a contract-address match) · unverified (the ONE CoinGecko coin
 *   on the ticker whose price agrees with the Binance mark — a ticker + price coincidence is NOT contract proof, so the
 *   candidate is named but its FDV is never shown as the coin's) · unsupported (no CoinGecko coin uses the ticker / bad
 *   symbol) · ambiguous (several coins use the ticker and nothing proves which one, the one candidate's price disagrees
 *   with the mark, or an official contract disagrees with the mapping) · rate_limited (429 backoff) · pending (coin list /
 *   markets not read yet this round) · error (upstream failure, malformed answer, id missing).
 */
export type CoachFdvState = 'ok' | 'unverified' | 'unsupported' | 'ambiguous' | 'rate_limited' | 'pending' | 'error';
export const FDV_STATE_KO: Record<CoachFdvState, string> = { ok: '', unverified: '식별 미확정', unsupported: '미지원', ambiguous: '식별 모호', rate_limited: '조회 제한', pending: '조회 전', error: '조회 실패' };

/** FDV and circulating market cap, both in USD, each with its own basis; `ratio` only when both came straight from the source. */
export interface CoachFdv {
  status: CoachFdvStatus;
  state: CoachFdvState;
  /** How the coin was identified (plain words): 수동 매핑 · 컨트랙트 일치 · 티커+가격 일치 (미확정) … null when it was not. */
  identity: string | null;
  /** Why it is 확인 불가 (allowlist miss, ambiguous ticker, upstream failure …). */
  reason: string | null;
  /** The symbol's base asset after the multiplier prefix is removed (1000PEPEUSDT → PEPE). */
  base: string;
  /** 1 or the contract multiplier (1000PEPEUSDT → 1000). Prices in the account are per 1000 coins then. */
  multiplier: number;
  coinId: string | null;
  coinName: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  fdvBasis: CoachFdvBasis | null;
  mcapUsd: number | null;
  /** fdvUsd / mcapUsd — only when `fdvBasis` is `source` and both numbers are from the same fetch. */
  ratio: number | null;
  circulating: number | null;
  totalSupply: number | null;
  maxSupply: number | null;
  sourceName: string | null;
  sourceUrl: string | null;
  /** When the served numbers were fetched (ISO, UTC). */
  fetchedAt: string | null;
  /** Older than the staleness limit (shown with a marker). */
  stale: boolean;
}

export type CoachTrend = 'up' | 'down' | 'flat';

export interface CoachLevel {
  price: number;
  /** Plain words for the card: 스윙 저점 (4h) · 트레이딩룸 SR 구간 … */
  basis: string;
  /** Where the level came from. */
  source: 'klines' | 'sr_snapshot';
}

/** SR snapshots older than this are shown as 오래된 과거 레벨 (참고만) and excluded from every action figure. */
export const SR_FRESH_MS = 24 * 3_600_000;
/** The last completed candle may be at most this many bars old; older → candles stale → no invalidation / targets / sizing. */
export const CANDLE_STALE_BARS = 2;

/** Trend / support / resistance out of COMPLETED candles of one explicit timeframe. */
export interface CoachLevels {
  status: 'ok' | 'unavailable';
  reason: string | null;
  timeframe: '4h';
  /** Exchange whose candles were used (binance / bybit fallback). */
  candleSource: string | null;
  /** Open time of the last COMPLETED candle used (ISO). */
  lastClosedAt: string | null;
  closedCandles: number;
  lastClose: number | null;
  atr: number | null;
  atrPct: number | null;
  trend: CoachTrend | null;
  trendBasis: string | null;
  sma20: number | null;
  sma50: number | null;
  support: CoachLevel | null;
  resistance: CoachLevel | null;
  /** Secondary levels further away (up to 2 each side). */
  supports: CoachLevel[];
  resistances: CoachLevel[];
  /** The 트레이딩룸 SR snapshot's own zones for the symbol, when it had any (date in `srSnapshotAt`). */
  srZones: { side: 'support' | 'resistance'; low: number; high: number; tier: number }[];
  srSnapshotAt: string | null;
  /** Snapshot older than SR_FRESH_MS (or undated): its zones are reference only, never in supports / resistances. */
  srStale: boolean;
  /** Stale snapshot zones as labelled levels for display only ('오래된 과거 레벨 (참고만, 계산 제외)'). Empty when fresh. */
  srReference: CoachLevel[];
  /** The last completed candle is more than CANDLE_STALE_BARS bars old → status is unavailable and nothing is computed. */
  candlesStale: boolean;
  /** Always 미검증 unless a validated source ever says otherwise. */
  validation: '미검증';
}

export interface CoachSize {
  notionalUsdt: number | null;
  /** This position's share of the gross USDT notional, % (null when the gross is unknown or the symbol is not USDT-quoted). */
  sharePct: number | null;
  leverage: number | null;
  liq: number | null;
  liqDistPct: number | null;
}

/**
 * - 'planned': the invalidation is still ahead of the mark (long: below it, short: above it) — the conditional plan applies.
 * - 'crossed': the mark is already beyond the invalidation (incl. the entry ± 1.5 ATR fallback) — a present state, not a
 *   plan: no targets, no sizing, no "if it gets there".
 * - 'none': no invalidation could be computed (no candles / stale candles / no prices).
 */
export type CoachResponseState = 'planned' | 'crossed' | 'none';

/** Direction-aware, conditional: what the numbers say, never what to do. */
export interface CoachResponse {
  state: CoachResponseState;
  /** Price whose COMPLETED-candle close beyond it would invalidate the position's thesis; null without levels. */
  invalidation: number | null;
  invalidationBasis: string | null;
  /** Distance from mark to the invalidation, % and ATR multiples. */
  invalidationDistPct: number | null;
  invalidationDistAtr: number | null;
  /** The liquidation price sits BEFORE the invalidation (closer to mark) — the structure fails before the thesis does. */
  liqBeforeInvalidation: boolean | null;
  /** Loss at the invalidation if the whole position were closed there (USDT, positive = loss), USDT-quoted only. */
  lossAtInvalidationUsdt: number | null;
  /**
   * 계좌 1% 리스크 가정: the size that assumption allows, and how many times the current size exceeds it. Only when the
   * account view reported a real USDT equity figure, the contract is USDT-quoted and the invalidation is still ahead;
   * the risk is the incremental downside from the MARK to the invalidation (not the loss from the entry).
   */
  sizing: { assumptionPct: number; balanceUsdt: number; balanceBasis: string; riskUsdt: number; perUnitUsdt: number; allowedQty: number; currentQty: number; multiple: number } | null;
  /** Why `sizing` is null (plain words), null when it is present. */
  sizingReason: string | null;
  /** Profit-taking zones in the position's direction, nearest first. */
  takeProfits: { price: number; basis: string; gainPct: number }[];
  riskReduction: string[];
  ifWrong: string[];
  warnings: string[];
}

export interface CoachPosition {
  symbol: string;
  side: 'long' | 'short';
  qty: number;
  entry: number | null;
  mark: number | null;
  fdv: CoachFdv;
  size: CoachSize;
  levels: CoachLevels;
  response: CoachResponse;
}

export interface BinanceCoachView {
  /** When the card set was built (ISO, UTC). */
  generatedAt: string;
  /** Where the positions came from: the account read's own `fetchedAt`, and whether it was stale. */
  accountFetchedAt: string | null;
  accountStale: boolean;
  /** Gross USDT notional the shares are measured against (same rule as the panel's tile). */
  grossNotionalUsdt: number | null;
  positions: CoachPosition[];
  /** Fixed wording the card always shows. */
  disclaimer: string;
  /** Synthetic data (tests, previews) — the card labels every number 예시. */
  example: boolean;
}

/**
 * Owner-declared core holdings (2026-11-09): long-hold intent, shown apart from the tactical positions. Bases of the
 * USDT-M symbols. A presentation grouping only — the coach computes the same numbers; the card just labels them as
 * tactical references rather than a reason to hold or close.
 */
export const CORE_HOLDINGS: readonly string[] = ['ARIA', 'YGG', 'ELSA'];
export const isCoreHolding = (symbol: string): boolean => CORE_HOLDINGS.includes(symbol.replace(/^(1000|1M)/, '').replace(/(USDT|USDC|BUSD|FDUSD|USD)$/, ''));

export const COACH_DISCLAIMER = '설명용 계산 · 투자 조언 아님 · 확률·보장 없음 · 지지·저항·추세는 미검증 · 주문 기능 없음';
