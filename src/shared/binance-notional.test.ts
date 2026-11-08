/** 포지션 금액 / 주문 금액 math: notional preferred, |qty| × mark as the fallback, shorts positive, nulls and zeros → '—'. */
import { describe, expect, it } from 'vitest';
import { fmtUsdtAmount, grossPositionNotionalUsdt, isDollarQuoted, orderNotionalUsdt, positionNotionalUsdt } from './binance-notional';

describe('positionNotionalUsdt', () => {
  it('prefers Binance notional and takes its absolute value (short is negative on the wire)', () => {
    expect(positionNotionalUsdt({ symbol: 'SOLUSDT', notional: -7943.46, qty: 42, mark: 189.13 })).toBe(7943.46);
    expect(positionNotionalUsdt({ symbol: 'BTCUSDT', notional: 9270.912, qty: 0.12, mark: 77257.6 })).toBe(9270.912);
    // the field wins even when it disagrees with qty × mark (Binance's mark is fresher than the row's markPrice)
    expect(positionNotionalUsdt({ notional: 100, qty: 1, mark: 99 })).toBe(100);
  });

  it('falls back to |positionAmt| × markPrice when notional is missing, null, NaN or zero', () => {
    expect(positionNotionalUsdt({ qty: -42, mark: 189.13 })).toBeCloseTo(7943.46, 6);
    expect(positionNotionalUsdt({ notional: null, qty: 0.12, mark: 77257.6 })).toBeCloseTo(9270.912, 6);
    expect(positionNotionalUsdt({ notional: Number.NaN, qty: 1500, mark: 1.2819 })).toBeCloseTo(1922.85, 6);
    expect(positionNotionalUsdt({ notional: 0, qty: 1500, mark: 1.2819 })).toBeCloseTo(1922.85, 6);
    expect(positionNotionalUsdt({ notional: Number.POSITIVE_INFINITY, qty: 2, mark: 10 })).toBe(20);
  });

  it('is null when the size or the price is unknown or zero', () => {
    expect(positionNotionalUsdt({})).toBeNull();
    expect(positionNotionalUsdt({ notional: null, qty: null, mark: null })).toBeNull();
    expect(positionNotionalUsdt({ qty: 0, mark: 100 })).toBeNull();
    expect(positionNotionalUsdt({ qty: 0, mark: 0 })).toBeNull();
    expect(positionNotionalUsdt({ qty: 3, mark: 0 })).toBeNull();
    expect(positionNotionalUsdt({ qty: 3, mark: -5 })).toBeNull();
    expect(positionNotionalUsdt({ qty: 3, mark: Number.NaN })).toBeNull();
    expect(positionNotionalUsdt({ notional: 0, qty: 0, mark: 0 })).toBeNull();
  });

  it('never prices a non-dollar quote (coin-margined / ETHBTC) but accepts every dollar stable', () => {
    expect(positionNotionalUsdt({ symbol: 'ETHBTC', notional: 1.5, qty: 10, mark: 0.05 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSD_PERP', qty: 10, mark: 77000 })).toBeNull();
    expect(positionNotionalUsdt({ symbol: 'BTCUSDC', notional: -5000 })).toBe(5000);
    expect(positionNotionalUsdt({ symbol: 'ETHFDUSD', qty: 2, mark: 2950 })).toBe(5900);
    expect(isDollarQuoted('USDT')).toBe(false);
    expect(isDollarQuoted('')).toBe(false);
    expect(isDollarQuoted(null)).toBe(false);
  });
});

describe('grossPositionNotionalUsdt', () => {
  it('adds longs and shorts without netting, and counts the unpriced ones', () => {
    const g = grossPositionNotionalUsdt([
      { symbol: 'BTCUSDT', notional: 9270.912 },
      { symbol: 'SOLUSDT', notional: -7943.46 },
      { symbol: 'XRPUSDT', notional: null, qty: 1500, mark: 1.2819 },
      { symbol: 'DOGEUSDT', qty: 100, mark: null },
    ]);
    expect(g.total).toBeCloseTo(9270.912 + 7943.46 + 1922.85, 6);
    expect(g.known).toBe(3);
    expect(g.unknown).toBe(1);
  });
  it('is null with no positions or none priced', () => {
    expect(grossPositionNotionalUsdt([])).toEqual({ total: null, known: 0, unknown: 0 });
    expect(grossPositionNotionalUsdt([{ qty: 1 }, { mark: 2 }])).toEqual({ total: null, known: 0, unknown: 2 });
  });
});

describe('orderNotionalUsdt', () => {
  it('is price × origQty for priced orders, null for market / stop-market / zero / non-dollar', () => {
    expect(orderNotionalUsdt({ symbol: 'BTCUSDT', price: 82000, qty: 0.06 })).toBeCloseTo(4920, 6);
    expect(orderNotionalUsdt({ symbol: 'BTCUSDT', price: 70000, qty: 0.00714 })).toBeCloseTo(499.8, 6);
    expect(orderNotionalUsdt({ symbol: 'SOLUSDT', price: null, qty: 42 })).toBeNull();
    expect(orderNotionalUsdt({ price: 0, qty: 42 })).toBeNull();
    expect(orderNotionalUsdt({ price: 100, qty: 0 })).toBeNull();
    expect(orderNotionalUsdt({ price: 100, qty: null })).toBeNull();
    expect(orderNotionalUsdt({ symbol: 'ETHBTC', price: 0.05, qty: 10 })).toBeNull();
    expect(orderNotionalUsdt({ price: 100, qty: -2 })).toBe(200);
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
