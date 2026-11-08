/**
 * 내 바이낸스 · 포지션 금액 / 주문 금액 (USDT): pure math, shared by the panel and its tests.
 *
 * Only symbols quoted in USDT (BTCUSDT, 1000PEPEUSDT …) carry a USDT amount. Any other quote — USDC, FDUSD, BUSD, a
 * coin-margined contract (BTCUSD_PERP), ETHBTC — is NOT converted (no 1:1 assumption, no price lookup): it is '—' in the
 * USDT columns and left out of the USDT total. The native amount (price × size in its own quote asset) is still computed
 * separately for a tooltip / sub-text, labelled with that quote asset, and is never added to anything.
 *
 * Amount rule (per position, in the symbol's own quote asset):
 *   1. Binance `notional` present and finite → |notional|. A genuine 0 (qty 0) stays 0.
 *   2. `notional` is 0 but qty ≠ 0 and mark > 0 → |qty| × mark (the field was zeroed / stale, the row is not).
 *   3. `notional` missing / null / NaN / ±∞ → |qty| × mark when qty ≠ 0 and mark > 0; else null → '—'.
 * Never leveraged, never a margin figure: it is the exposure a long or a short carries, so it is always positive.
 */

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Quote assets we can name for the native-amount label (longest first so FDUSD wins over USD). Anything else → null. */
const KNOWN_QUOTES = ['FDUSD', 'USDT', 'USDC', 'BUSD', 'TUSD', 'USDP', 'DAI', 'BTC', 'ETH', 'BNB', 'EUR', 'TRY', 'BRL', 'JPY'] as const;

/** The quote asset read off the symbol: BTCUSDT → USDT, ETHUSDC → USDC, BTCUSD_PERP → USD (coin-M); unknown → null. */
export function quoteAssetOf(symbol: string | null | undefined): string | null {
  const s = (symbol ?? '').toUpperCase();
  if (!s) return null;
  if (/USD_(PERP|\d{6})$/.test(s)) return 'USD';
  for (const q of KNOWN_QUOTES) if (s.length > q.length && s.endsWith(q)) return q;
  return null;
}

/** The symbol is quoted in USDT — the only case the USDT columns and the USDT total count. */
export function isUsdtQuoted(symbol: string | null | undefined): boolean {
  return quoteAssetOf(symbol) === 'USDT';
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
 * The position's amount in its OWN quote asset (the rule in the header): |notional|, a genuine 0, or |qty| × mark;
 * null when it cannot be priced. No quote check — pair it with `quoteAssetOf` for the label.
 */
export function positionNotionalNative(p: NotionalInput): number | null {
  const byRow = fin(p.qty) && p.qty !== 0 && fin(p.mark) && p.mark > 0 ? Math.abs(p.qty) * p.mark : null;
  if (fin(p.notional)) {
    if (p.notional !== 0) return Math.abs(p.notional);
    // notional 0: genuine when the size is 0 (or unknown); otherwise the field is stale → price the row, '—' if we cannot
    if (!fin(p.qty) || p.qty === 0) return 0;
    return byRow;
  }
  return byRow;
}

/** The amount in USDT: `positionNotionalNative` for a USDT-quoted symbol, null for every other quote (never converted). */
export function positionNotionalUsdt(p: NotionalInput): number | null {
  if (!isUsdtQuoted(p.symbol)) return null;
  return positionNotionalNative(p);
}

export interface GrossNotional {
  /** Sum of the USDT-quoted positions' amounts; null when none could be counted. */
  total: number | null;
  /** Positions that went into the total. */
  counted: number;
  /** Left out: not quoted in USDT (never converted). */
  nonUsdt: number;
  /** Left out: USDT-quoted but no usable price / size. */
  unpriced: number;
  /** nonUsdt + unpriced. */
  excluded: number;
}

/** Gross USDT exposure: every USDT-quoted position's amount added up (longs and shorts alike, no netting). */
export function grossPositionNotionalUsdt(ps: readonly NotionalInput[]): GrossNotional {
  let total = 0, counted = 0, nonUsdt = 0, unpriced = 0;
  for (const p of ps) {
    if (!isUsdtQuoted(p.symbol)) { nonUsdt++; continue; }
    const v = positionNotionalNative(p);
    if (v === null) unpriced++; else { total += v; counted++; }
  }
  return { total: counted ? total : null, counted, nonUsdt, unpriced, excluded: nonUsdt + unpriced };
}

export interface OrderNotionalInput { symbol?: string | null; price?: number | null; qty?: number | null }

/** An open order's amount in its own quote asset: price × origQty (limit orders only; market / stop-market → null). */
export function orderNotionalNative(o: OrderNotionalInput): number | null {
  if (!fin(o.price) || o.price <= 0 || !fin(o.qty) || o.qty === 0) return null;
  return Math.abs(o.qty) * o.price;
}

/** The order's amount in USDT: USDT-quoted symbols only, null for every other quote (never converted). */
export function orderNotionalUsdt(o: OrderNotionalInput): number | null {
  if (!isUsdtQuoted(o.symbol)) return null;
  return orderNotionalNative(o);
}

/** Korean-locale amount: 2 decimals from 1 up, 4 below 1; '—' when unknown. */
export function fmtUsdtAmount(v: number | null | undefined): string {
  if (!fin(v)) return '—';
  const d = Math.abs(v) >= 1 || v === 0 ? 2 : 4;
  return v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** For a non-USDT symbol: the native amount with its quote label ("5,000.00 USDC"), or null when unknown / USDT-quoted. */
export function nativeAmountLabel(symbol: string | null | undefined, native: number | null): string | null {
  const q = quoteAssetOf(symbol);
  if (q === null || q === 'USDT' || native === null) return null;
  return `${fmtUsdtAmount(native)} ${q}`;
}
