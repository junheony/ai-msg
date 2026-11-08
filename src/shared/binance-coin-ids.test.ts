import { describe, expect, it } from 'vitest';
import { DEFAULT_COIN_ALLOWLIST, baseAssetOf, parseCoinAllowlist, provenanceTickers, resolveCoin } from './binance-coin-ids';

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
  it('held symbols (2026-11-08) map to the contract-matched CoinGecko ids, never to the same-ticker look-alikes', () => {
    const want: Record<string, { id: string; chain: string; contract: string; rejected: string[] }> = {
      LYNUSDT: { id: 'everlyn', chain: 'binance-smart-chain', contract: '0x302dfaf2cdbe51a18d97186a7384e87cf599877d', rejected: ['lyn'] },
      HANAUSDT: { id: 'hana-network', chain: 'binance-smart-chain', contract: '0x6261963ebe9ff014aad10ecc3b0238d4d04e8353', rejected: ['hana', 'hana-by-virtuals'] },
      JELLYJELLYUSDT: { id: 'jelly-my-jelly', chain: 'solana', contract: 'FeR8VBqNRSUD5NtXAj2n3j1dAHkZHfyDktKuLXD4pump', rejected: [] },
      IDOLUSDT: { id: 'meet48', chain: 'binance-smart-chain', contract: '0x3b4de3c7855c03bb9f50ea252cd2c9fa1125ab07', rejected: [] },
      YGGUSDT: { id: 'yield-guild-games', chain: 'ethereum', contract: '0x25f8087ead173b73d6e8b84329989a8eea16cf73', rejected: [] },
      ELSAUSDT: { id: 'elsa', chain: 'base', contract: '0x29cc30f9d113b356ce408667aa6433589cecbdca', rejected: [] },
      AINUSDT: { id: 'infinity-ground', chain: 'binance-smart-chain', contract: '0x9558a9254890b2a8b057a789f413631b9084f4a3', rejected: [] },
      ARIAUSDT: { id: 'aria-ai', chain: 'binance-smart-chain', contract: '0x5d3a12c42e5372b2cc3264ab3cdcf660a1555238', rejected: ['aria-chain'] },
      JCTUSDT: { id: 'janction', chain: 'binance-smart-chain', contract: '0xea37a8de1de2d9d10772eeb569e28bfa5cb17707', rejected: ['jade-city-token'] },
      // pinned 2026-11-08: the official investor page investors.swarms.world prints the Solana mint; CoinGecko ties the same mint to `swarms`
      SWARMSUSDT: { id: 'swarms', chain: 'solana', contract: '74SBV4zDXxTRgv1pEMoECskKBkZHc2yGPnc7GYVepump', rejected: ['swarms-2'] },
    };
    for (const [symbol, w] of Object.entries(want)) {
      const r = resolveCoin(symbol);
      expect(r, symbol).toMatchObject({ multiplier: 1, coinId: w.id, reason: null });
      const entry = DEFAULT_COIN_ALLOWLIST[r.base]!;
      expect(entry.provenance, symbol).toBeTruthy();
      expect(entry.provenance!.chain).toBe(w.chain);
      expect(entry.provenance!.contract).toBe(w.contract);
      expect(entry.provenance!.sources.some((u) => u.includes('api.coingecko.com/api/v3/coins/' + w.id))).toBe(true);
      expect(entry.provenance!.sources.some((u) => u.includes('binance.com'))).toBe(true);
      expect(Date.parse(entry.provenance!.checkedAt)).toBeGreaterThan(Date.parse('2026-11-08T10:00:00Z'));
      for (const bad of w.rejected) { expect(r.coinId).not.toBe(bad); expect(entry.provenance!.rejected!.map((x) => x.id)).toContain(bad); }
    }
    expect(provenanceTickers()).toEqual(['AIN', 'ARIA', 'ELSA', 'HANA', 'IDOL', 'JCT', 'JELLYJELLY', 'KOMA', 'LYN', 'SWARMS', 'YGG']);
    // JELLYJELLY is the whole ticker — not 'JELLY' twice and not a multiplier prefix
    expect(resolveCoin('JELLYJELLYUSDT').base).toBe('JELLYJELLY');
    expect(baseAssetOf('1000LYNUSDT')).toBe('1000LYN');
    expect(resolveCoin('1000LYNUSDT')).toMatchObject({ base: 'LYN', multiplier: 1000, coinId: 'everlyn' }); // a bundled contract would still resolve by contract-matched identity
  });
  it('provenance is well-formed: EVM contracts are lower-case 0x + 40 hex, Solana is base58; every chain is a CoinGecko platform id', () => {
    for (const t of provenanceTickers()) {
      const p = DEFAULT_COIN_ALLOWLIST[t]!.provenance!;
      if (p.chain === 'solana') expect(p.contract).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
      else expect(p.contract).toMatch(/^0x[0-9a-f]{40}$/);
      expect(['binance-smart-chain', 'ethereum', 'base', 'solana']).toContain(p.chain);
      expect(p.sources.length).toBeGreaterThanOrEqual(3);
      expect(p.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    }
  });
  it('the override file cannot smuggle provenance: parse keeps id + name only, so a user override is always "unverified"', () => {
    const p = parseCoinAllowlist({ LYN: { id: 'lyn', name: 'x', provenance: { chain: 'solana', contract: 'abc', sources: [], checkedAt: 'now' } } })!;
    expect(p.LYN).toEqual({ id: 'lyn', name: 'x' });
  });
  it('every default entry has a well-formed CoinGecko id', () => {
    for (const [t, e] of Object.entries(DEFAULT_COIN_ALLOWLIST)) {
      expect(t).toMatch(/^[A-Z0-9]{1,15}$/);
      if (e) expect(e.id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
    }
  });
});
