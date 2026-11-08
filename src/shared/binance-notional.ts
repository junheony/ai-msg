/**
 * 내 바이낸스 · 포지션 금액 / 주문 금액 (USDT): pure math, shared by the panel and its tests.
 *
 * A position's amount is Binance's `notional` (|positionAmt| × markPrice in the quote asset) when the field is present and
 * usable, else |positionAmt| × markPrice for linear USDⓈ-M. Never leveraged, never a margin figure: it is the exposure a
 * long or a short carries, so it is always positive. Unknown (no price, zero size, a non-dollar quote) → null → '—'.
 */

/** Dollar stablecoins counted 1:1 (the same set the server uses for the spot total). */
export const DOLLAR_QUOTES = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'USDP', 'DAI'] as const;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The quote asset is a dollar stablecoin (BTCUSDT, ETHUSDC …) — so price × size is a USDT-like amount. */
export function isDollarQuoted(symbol: string | null | undefined): boolean {
  const s = (symbol ?? '').toUpperCase();
  return DOLLAR_QUOTES.some((q) => s.length > q.length && s.endsWith(q));
}

export interface NotionalInput {
  symbol?: string | null;
  /** Binance `notional` (signed: negative for a short) when the API sent it. */
  notional?: number | null;
  /** `positionAmt` (signed) or the already-absolute `qty`. */
  qty?: number | null;
  /** `markPrice`. */
  mark?: number | null;
}

/**
 * |notional| when present and non-zero; else |qty| × mark when both are known and positive; else null.
 * A non-dollar quote (coin-margined, ETHBTC) is never priced — null.
 */
export function positionNotionalUsdt(p: NotionalInput): number | null {
  if (p.symbol !== undefined && p.symbol !== null && p.symbol !== '' && !isDollarQuoted(p.symbol)) return null;
  if (fin(p.notional) && p.notional !== 0) return Math.abs(p.notional);
  if (fin(p.qty) && p.qty !== 0 && fin(p.mark) && p.mark > 0) return Math.abs(p.qty) * p.mark;
  return null;
}

export interface GrossNotional {
  /** Sum of the known amounts; null when no position has one. */
  total: number | null;
  /** How many positions were counted / could not be priced. */
  known: number;
  unknown: number;
}

/** Gross exposure: every position's amount added up (longs and shorts alike, no netting). */
export function grossPositionNotionalUsdt(ps: readonly NotionalInput[]): GrossNotional {
  let total = 0, known = 0, unknown = 0;
  for (const p of ps) {
    const v = positionNotionalUsdt(p);
    if (v === null) unknown++; else { total += v; known++; }
  }
  return { total: known ? total : null, known, unknown };
}

/** An open order's amount: price × origQty (limit orders only; market / stop-market without a price → null). */
export function orderNotionalUsdt(o: { symbol?: string | null; price?: number | null; qty?: number | null }): number | null {
  if (o.symbol !== undefined && o.symbol !== null && o.symbol !== '' && !isDollarQuoted(o.symbol)) return null;
  if (!fin(o.price) || o.price <= 0 || !fin(o.qty) || o.qty === 0) return null;
  return Math.abs(o.qty) * o.price;
}

/** Korean-locale USDT amount: 2 decimals from 1 up, 4 below 1; '—' when unknown. */
export function fmtUsdtAmount(v: number | null | undefined): string {
  if (!fin(v)) return '—';
  const d = Math.abs(v) >= 1 || v === 0 ? 2 : 4;
  return v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
}
