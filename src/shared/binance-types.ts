/**
 * 내 바이낸스 (`GET /api/hub/binance`): the owner's own Binance account, read with a READ-ONLY API key. Numbers arrive from
 * Binance as strings and are normalised to `number` (null when absent or not a finite number) on the server.
 * Field names stay clear of the hub's secret-name filter (`key|token|secret|wallet|…` are dropped from every answer).
 */

/**
 * - `ok`: the read went through (data may still be partial — see `partial`).
 * - `no_creds`: no credentials file, or it lacks one of the two lines.
 * - `bad_file`: the file is there but unusable (permissions not 0600, unreadable).
 * - `not_read_only`: Binance says the key can do more than read — nothing is read with it.
 * - `backoff`: Binance answered 418/429; the last values are shown until `retryAt`.
 * - `error`: the last read failed (the last values, if any, are shown as stale).
 */
export type BinanceState = 'ok' | 'no_creds' | 'bad_file' | 'not_read_only' | 'backoff' | 'error';

export type BinanceMarket = 'futures' | 'spot';

export interface BinancePosition {
  symbol: string;
  side: 'long' | 'short';
  /** Absolute quantity (base asset). */
  qty: number;
  entry: number | null;
  mark: number | null;
  /** null = no liquidation price reported (0 from Binance: fully covered). */
  liq: number | null;
  /** |mark − liq| / mark × 100; null without both prices. */
  liqDistPct: number | null;
  /** As reported, or derived as |notional| / initial margin (v3 positionRisk has no leverage field). */
  leverage: number | null;
  leverageDerived: boolean;
  upnl: number | null;
  /** Unrealised PnL over the position's initial margin, %. */
  roePct: number | null;
  notional: number | null;
  marginType: 'cross' | 'isolated' | null;
  updatedAt: string | null;
}

export interface BinanceOrder {
  market: BinanceMarket;
  symbol: string;
  side: 'BUY' | 'SELL' | string;
  type: string;
  price: number | null;
  /** Trigger price for stop / take-profit orders (futures). */
  stopPrice: number | null;
  qty: number | null;
  filled: number | null;
  /** filled / qty × 100. */
  filledPct: number | null;
  reduceOnly: boolean;
  createdAt: string | null;
}

export interface BinanceFill {
  symbol: string;
  side: 'BUY' | 'SELL' | string;
  price: number | null;
  qty: number | null;
  realizedPnl: number | null;
  fee: number | null;
  feeAsset: string | null;
  maker: boolean | null;
  at: string | null;
}

export interface BinanceFutures {
  /** totalWalletBalance (선물 지갑). */
  balance: number | null;
  unrealized: number | null;
  /** totalMarginBalance = balance + unrealized. */
  marginBalance: number | null;
  initialMargin: number | null;
  maintMargin: number | null;
  available: number | null;
  /** initialMargin / marginBalance × 100. */
  marginUsedPct: number | null;
}

export interface BinanceCoin { asset: string; free: number; locked: number; total: number }

export interface BinanceSpot {
  /** USDT and the other dollar stablecoins, counted 1:1. */
  stables: BinanceCoin[];
  stableTotal: number;
  /** Every other non-zero balance: amounts only, never converted to a price. */
  others: BinanceCoin[];
}

export interface BinanceSummary {
  /** Futures wallet + spot stablecoins (1:1). null when neither was read. */
  totalUsdt: number | null;
  unrealized: number | null;
  marginUsedPct: number | null;
  positions: number;
  openOrders: number;
  /** The position closest to its liquidation price. */
  riskiest: { symbol: string; side: 'long' | 'short'; liqDistPct: number } | null;
  /** Non-stable spot coins (shown as amounts, not in the total). */
  otherCoins: number;
}

export interface BinanceData {
  futures: BinanceFutures | null;
  spot: BinanceSpot | null;
  positions: BinancePosition[];
  orders: BinanceOrder[];
  fills: BinanceFill[];
  summary: BinanceSummary;
  /** Parts that could not be read this round (e.g. '현물 잔고'). */
  partial: string[];
}

export interface BinanceAccountView {
  state: BinanceState;
  /** One plain sentence: why the state is not ok (never a key, secret, signature or URL). */
  reason: string | null;
  /** Where the credentials file goes, home-relative (`~/…`). */
  credsPath: string;
  /** Binance's `ipRestrict` for the key; false = the 경고 badge. null = not checked yet. */
  ipRestricted: boolean | null;
  /** When the key's restrictions were last checked. */
  permsCheckedAt: string | null;
  /** When `data` was read. */
  fetchedAt: string | null;
  /** `data` is from an earlier round (backoff, a failure, a skipped round). */
  stale: boolean;
  /** Backoff end (418/429). */
  retryAt: string | null;
  /** The highest `x-mbx-used-weight-1m` seen on the last round (futures / spot). */
  usedWeight: { futures: number | null; spot: number | null };
  /** A round was skipped because the used weight was over the ceiling. */
  skipped: boolean;
  data: BinanceData | null;
}
