/**
 * 포지션 금액 / 주문 금액 math: USDT-quoted symbols only (USDC / FDUSD / coin-M → null, never 1:1), notional preferred,
 * a genuine notional 0 stays 0, |qty| × mark as the fallback, shorts positive, unknowns → '—'.
 */
import { describe, expect, it } from 'vitest';
import {
  fmtUsdtAmount, grossPositionNotionalUsdt, isUsdtQuoted, nativeAmountLabel, orderNotionalNative, orderNotionalUsdt,
  positionNotionalNative, positionNotionalUsdt, quoteAssetOf,
} from './binance-notional';

describe('quoteAssetOf / isUsdtQuoted', () => {
  it('reads the quote asset off the symbol; only USDT counts', () => {
    expect(quoteAssetOf('BTCUSDT')).toBe('USDT');
    expect(quoteAssetOf('1000PEPEUSDT')).toBe('USDT');
    expect(quoteAssetOf('ETHUSDC')).toBe('USDC');
    expect(quoteAssetOf('BTCFDUSD')).toBe('FDUSD');
    expect(quoteAssetOf('BNBBUSD')).toBe('BUSD');
    expect(quoteAssetOf('ETHBTC')).toBe('BTC');
    expect(quoteAssetOf('BTCUSD_PERP')).toBe('USD');
    expect(quoteAssetOf('ETHUSD_251226')).toBe('USD');
    expect(quoteAssetOf('FOOBAR')).toBeNull();
    expect(quoteAssetOf('USDT')).toBeNull();
    expect(quoteAssetOf('')).toBeNull();
    expect(quoteAssetOf(null)).toBeNull();
    expect(isUsdtQuoted('solusdt')).toBe(true);
    for (const s of ['ETHUSDC', 'BTCFDUSD', 'BNBBUSD', 'ETHBTC', 'BTCUSD_PERP', 'USDT', '', null, undefined]) expect(isUsdtQuoted(s)).toBe(false);
  });
});

describe('positionNotionalUsdt', () => {
  it('prefers Binance notional and takes its absolute value (short is negative on the wire)', () => {
    expect(positionNotionalUsdt({ symbol: 'SOLUSDT', notional: -7943.46, qty: 42, mark: 189.13 })).toBe(7943.46);
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', notional: 9270.912, qty: 0.12, mark: 77257.6 })).toBe(9270.912);
    // the field wins even when it disagrees with qty × mark (Binance's mark is fresher than the row's markPrice)
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', notional: 100, qty: 1, mark: 99 })).toBe(100);
  });

  it('falls back to |positionAmt| × markPrice when notional is missing, null, NaN or ±∞', () => {
    expect(positionNotionalUsdt({ symbol: 'SOLUSDT', qty: -42, mark: 189.13 })).toBeCloseTo(7943.46, 6);
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', notional: null, qty: 0.12, mark: 77257.6 })).toBeCloseTo(9270.912, 6);
    expect(positionNotionalUsdt({ symbol: 'XRPUSDT', notional: Number.NaN, qty: 1500, mark: 1.2819 })).toBeCloseTo(1922.85, 6);
    expect(positionNotionalUsdt({ symbol: 'XRPUSDT', notional: Number.POSITIVE_INFINITY, qty: 2, mark: 10 })).toBe(20);
  });

  it('notional 0: a genuine zero (qty 0) is 0.00; with a real size it falls back to |qty| × mark, or — without a price', () => {
    expect(positionNotionalUsdt({ symbol: 'ETHUSDT', notional: 0, qty: 0, mark: 2950 })).toBe(0);
    expect(positionNotionalUsdt({ symbol: 'ETHUSDT', notional: 0, qty: 0, mark: 0 })).toBe(0);
    expect(positionNotionalUsdt({ symbol: 'ETHUSDT', notional: 0, qty: null, mark: 2950 })).toBe(0);
    expect(positionNotionalUsdt({ symbol: 'ETHUSDT', notional: -0, qty: 0 })).toBe(0);
    expect(positionNotionalUsdt({ symbol: 'XRPUSDT', notional: 0, qty: 1500, mark: 1.2819 })).toBeCloseTo(1922.85, 6);
    expect(positionNotionalUsdt({ symbol: 'XRPUSDT', notional: 0, qty: -3, mark: 2950.1 })).toBeCloseTo(8850.3, 6);
    expect(positionNotionalUsdt({ symbol: 'XRPUSDT', notional: 0, qty: 3, mark: null })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'XRPUSDT', notional: 0, qty: 3, mark: 0 })).toBeNull();
    expect(fmtUsdtAmount(positionNotionalUsdt({ symbol: 'ETHUSDT', notional: 0, qty: 0 }))).toBe('0.00');
  });

  it('is null when the size or the price is unknown or zero and there is no notional', () => {
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT' })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', notional: null, qty: null, mark: null })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', qty: 0, mark: 100 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', qty: 0, mark: 0 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', qty: 3, mark: 0 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', qty: 3, mark: -5 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', qty: 3, mark: Number.NaN })).toBeNull();
  });

  it('never converts a non-USDT quote: USDC, FDUSD, BUSD, coin-M, ETHBTC and an unknown / missing symbol are all null', () => {
    expect(positionNotionalUsdt({ symbol: 'ETHUSDC', notional: -5000, qty: 2, mark: 2500 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCFDUSD', notional: 5900, qty: 2, mark: 2950 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'ETHFDUSD', qty: 2, mark: 2950 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BNBBUSD', notional: 600 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSD_PERP', notional: 10, qty: 10, mark: 77000 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'ETHBTC', notional: 1.5, qty: 10, mark: 0.05 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'FOOBAR', notional: 1 })).toBeNull();
    expect(positionNotionalUsdt({ notional: 100, qty: 1, mark: 99 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: '', notional: 100 })).toBeNull();
  });

  it('positionNotionalNative prices any quote and nativeAmountLabel names it; USDT gets no label', () => {
    expect(positionNotionalNative({ symbol: 'ETHUSDC', notional: -5000 })).toBe(5000);
    expect(positionNotionalNative({ symbol: 'ETHBTC', qty: 10, mark: 0.05 })).toBeCloseTo(0.5, 9);
    expect(positionNotionalNative({ symbol: 'ETHUSDC', notional: 0, qty: 0 })).toBe(0);
    expect(positionNotionalNative({ symbol: 'ETHUSDC' })).toBeNull();
    expect(nativeAmountLabel('ETHUSDC', 5000)).toBe('5,000.00 USDC');
    expect(nativeAmountLabel('ETHBTC', 0.5)).toBe('0.5000 BTC');
    expect(nativeAmountLabel('BTCUSD_PERP', 10)).toBe('10.00 USD');
    expect(nativeAmountLabel('BTCUSDT', 100)).toBeNull();
    expect(nativeAmountLabel('ETHUSDC', null)).toBeNull();
    expect(nativeAmountLabel('FOOBAR', 1)).toBeNull();
  });
});

describe('grossPositionNotionalUsdt', () => {
  it('adds the USDT-quoted longs and shorts without netting, and counts what was left out and why', () => {
    const g = grossPositionNotionalUsdt([
      { symbol: 'BTCUSDT', notional: 9270.912 },
      { symbol: 'SOLUSDT', notional: -7943.46 },
      { symbol: 'XRPUSDT', notional: null, qty: 1500, mark: 1.2819 },
      { symbol: 'DOGEUSDT', qty: 100, mark: null },
      { symbol: 'ETHUSDC', notional: -5000, qty: 2, mark: 2500 },
      { symbol: 'BTCFDUSD', notional: 5900 },
      { symbol: 'BTCUSD_PERP', qty: 10, mark: 77000 },
    ]);
    expect(g.total).toBeCloseTo(9270.912 + 7943.46 + 1922.85, 6); // the USDC / FDUSD / coin-M amounts are not in here
    expect(g).toMatchObject({ counted: 3, nonUsdt: 3, unpriced: 1, excluded: 4 });
  });
  it('counts a genuine zero as a priced position', () => {
    expect(grossPositionNotionalUsdt([{ symbol: 'ETHUSDT', notional: 0, qty: 0 }])).toEqual({ total: 0, counted: 1, nonUsdt: 0, unpriced: 0, excluded: 0 });
  });
  it('is null with no positions, none priced, or only non-USDT ones', () => {
    expect(grossPositionNotionalUsdt([])).toEqual({ total: null, counted: 0, nonUsdt: 0, unpriced: 0, excluded: 0 });
    expect(grossPositionNotionalUsdt([{ symbol: 'BTCUSDT', qty: 1 }, { symbol: 'ETHUSDT', mark: 2 }])).toEqual({ total: null, counted: 0, nonUsdt: 0, unpriced: 2, excluded: 2 });
    expect(grossPositionNotionalUsdt([{ symbol: 'ETHUSDC', notional: 5000 }])).toEqual({ total: null, counted: 0, nonUsdt: 1, unpriced: 0, excluded: 1 });
  });
});

describe('orderNotionalUsdt', () => {
  it('is price × origQty for priced USDT orders, null for market / stop-market / zero / non-USDT', () => {
    expect(orderNotionalUsdt({ symbol: 'BTCUSDT', price: 82000, qty: 0.06 })).toBeCloseTo(4920, 6);
    expect(orderNotionalUsdt({ symbol: 'BTCUSDT', price: 70000, qty: 0.00714 })).toBeCloseTo(499.8, 6);
    expect(orderNotionalUsdt({ symbol: 'BTCUSDT', price: 100, qty: -2 })).toBe(200);
    expect(orderNotionalUsdt({ symbol: 'SOLUSDT', price: null, qty: 42 })).toBeNull();
    expect(orderNotionalUsdt({ symbol: 'SOLUSDT', price: 0, qty: 42 })).toBeNull();
    expect(orderNotionalUsdt({ symbol: 'SOLUSDT', price: 100, qty: 0 })).toBeNull();
    expect(orderNotionalUsdt({ symbol: 'SOLUSDT', price: 100, qty: null })).toBeNull();
    expect(orderNotionalUsdt({ symbol: 'ETHUSDC', price: 2500, qty: 2 })).toBeNull();
    expect(orderNotionalUsdt({ symbol: 'BTCFDUSD', price: 70000, qty: 0.01 })).toBeNull();
    expect(orderNotionalUsdt({ symbol: 'ETHBTC', price: 0.05, qty: 10 })).toBeNull();
    expect(orderNotionalUsdt({ price: 100, qty: 2 })).toBeNull();
    expect(orderNotionalNative({ symbol: 'ETHUSDC', price: 2500, qty: 2 })).toBe(5000);
    expect(nativeAmountLabel('ETHUSDC', orderNotionalNative({ symbol: 'ETHUSDC', price: 2500, qty: 2 }))).toBe('5,000.00 USDC');
  });
});

describe('fmtUsdtAmount', () => {
  it('formats in the Korean locale with sensible decimals and a dash for unknown', () => {
    expect(fmtUsdtAmount(9270.912)).toBe('9,270.91');
    expect(fmtUsdtAmount(19137.222)).toBe('19,137.22');
    expect(fmtUsdtAmount(0.5)).toBe('0.5000');
    expect(fmtUsdtAmount(0)).toBe('0.00');
    expect(fmtUsdtAmount(1)).toBe('1.00');
    expect(fmtUsdtAmount(null)).toBe('—');
    expect(fmtUsdtAmount(undefined)).toBe('—');
    expect(fmtUsdtAmount(Number.NaN)).toBe('—');
  });
});
