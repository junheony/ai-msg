import { describe, expect, it } from 'vitest';
import { DEFAULT_COIN_ALLOWLIST, baseAssetOf, parseCoinAllowlist, resolveCoin } from './binance-coin-ids';

describe('coin identity (allowlist)', () => {
  it('plain tickers map to their coin id; the quote is stripped for USDT / USDC / coin-M', () => {
    expect(resolveCoin('BTCUSDT')).toMatchObject({ base: 'BTC', multiplier: 1, coinId: 'bitcoin', reason: null });
    expect(resolveCoin('ETHUSDC')).toMatchObject({ base: 'ETH', coinId: 'ethereum' });
    expect(resolveCoin('BTCUSD_PERP')).toMatchObject({ base: 'BTC', coinId: 'bitcoin' });
    expect(baseAssetOf('solusdt')).toBe('SOL');
  });
  it('multiplier contracts: 1000PEPE → PEPE × 1000, 1MBABYDOGE → × 1,000,000, 1000000MOG → × 1,000,000', () => {
    expect(resolveCoin('1000PEPEUSDT')).toMatchObject({ base: 'PEPE', multiplier: 1000, coinId: 'pepe' });
    expect(resolveCoin('1000SHIBUSDT')).toMatchObject({ base: 'SHIB', multiplier: 1000, coinId: 'shiba-inu' });
    expect(resolveCoin('1MBABYDOGEUSDT').multiplier).toBe(1_000_000);
    expect(resolveCoin('1000000MOGUSDT')).toMatchObject({ base: 'MOG', multiplier: 1_000_000 });
  });
  it('a ticker listed WITH its 1000 prefix wins over peeling (1000SATS is the coin name, not 1000 × SATS)', () => {
    const list = { ...DEFAULT_COIN_ALLOWLIST, '1000SATS': { id: 'sats-ordinals', name: 'SATS' } };
    expect(resolveCoin('1000SATSUSDT', list)).toMatchObject({ base: '1000SATS', multiplier: 1, coinId: 'sats-ordinals' });
    // the default table lists SATS, so the default peels: still the same coin, but the multiplier is reported
    expect(resolveCoin('1000SATSUSDT')).toMatchObject({ base: 'SATS', multiplier: 1000, coinId: 'sats-ordinals' });
  });
  it('ticker collisions are listed as null → 확인 불가 (ambiguous), never a guess', () => {
    expect(resolveCoin('NEIROUSDT')).toMatchObject({ coinId: null, reason: 'ambiguous' });
    expect(resolveCoin('1000CATUSDT')).toMatchObject({ base: 'CAT', multiplier: 1000, coinId: null, reason: 'ambiguous' });
    expect(resolveCoin('AIUSDT').reason).toBe('ambiguous');
  });
  it('unknown tickers and unreadable symbols are 확인 불가 with their own reasons', () => {
    expect(resolveCoin('ZZZQQUSDT')).toMatchObject({ base: 'ZZZQQ', coinId: null, reason: 'unlisted' });
    expect(resolveCoin('BTC')).toMatchObject({ coinId: null, reason: 'bad_symbol' }); // no quote asset at all
    expect(resolveCoin('BTCEUR')).toMatchObject({ base: 'BTC', coinId: 'bitcoin' }); // EUR is a known quote
    expect(resolveCoin('')).toMatchObject({ coinId: null, reason: 'bad_symbol' });
  });
  it('override file: lower-case tickers normalised, bad ids dropped, null kept as ambiguous, arrays refused', () => {
    expect(parseCoinAllowlist([1])).toBeNull();
    expect(parseCoinAllowlist('x')).toBeNull();
    const p = parseCoinAllowlist({ neiro: { id: 'neiro-3', name: 'Neiro (ETH)' }, foo: { id: 'Bad Id!' }, bar: null, 'too-long-ticker-xx': { id: 'x' }, baz: { id: 'baz' } })!;
    expect(p).toEqual({ NEIRO: { id: 'neiro-3', name: 'Neiro (ETH)' }, BAR: null, BAZ: { id: 'baz', name: 'baz' } });
    expect(resolveCoin('NEIROUSDT', { ...DEFAULT_COIN_ALLOWLIST, ...p })).toMatchObject({ coinId: 'neiro-3' });
  });
  it('every default entry has a well-formed CoinGecko id', () => {
    for (const [t, e] of Object.entries(DEFAULT_COIN_ALLOWLIST)) {
      expect(t).toMatch(/^[A-Z0-9]{1,15}$/);
      if (e) expect(e.id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
    }
  });
});
