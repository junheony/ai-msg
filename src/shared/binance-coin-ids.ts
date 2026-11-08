/**
 * 내 바이낸스 · 코칭: which coin a Binance futures symbol IS, for the FDV lookup. An explicit allowlist, never a guess:
 * a ticker that is not listed, or that more than one coin uses, is '확인 불가'. Contract multipliers (1000PEPEUSDT =
 * 1000 × PEPE, 1MBABYDOGEUSDT = 1,000,000 × BABYDOGE) are peeled off before the lookup and reported, because the account's
 * prices are per bundle while the source's price is per coin.
 *
 * Ids are CoinGecko ids (`https://www.coingecko.com/en/coins/<id>`). The server may replace this table with
 * `<configDir>/binance-coach-coins.json` ({ "BTC": { "id": "bitcoin", "name": "Bitcoin" }, "NEIRO": null, … }); `null`
 * marks a ticker as ambiguous on purpose.
 */
import { quoteAssetOf } from './binance-notional';

export interface CoinEntry { id: string; name: string }
/** `null` = listed as ambiguous (two or more coins share the ticker) — never looked up. */
export type CoinAllowlist = Readonly<Record<string, CoinEntry | null>>;

export const DEFAULT_COIN_ALLOWLIST: CoinAllowlist = {
  BTC: { id: 'bitcoin', name: 'Bitcoin' }, ETH: { id: 'ethereum', name: 'Ethereum' }, SOL: { id: 'solana', name: 'Solana' },
  XRP: { id: 'ripple', name: 'XRP' }, BNB: { id: 'binancecoin', name: 'BNB' }, DOGE: { id: 'dogecoin', name: 'Dogecoin' },
  ADA: { id: 'cardano', name: 'Cardano' }, AVAX: { id: 'avalanche-2', name: 'Avalanche' }, LINK: { id: 'chainlink', name: 'Chainlink' },
  DOT: { id: 'polkadot', name: 'Polkadot' }, TRX: { id: 'tron', name: 'TRON' }, LTC: { id: 'litecoin', name: 'Litecoin' },
  BCH: { id: 'bitcoin-cash', name: 'Bitcoin Cash' }, NEAR: { id: 'near', name: 'NEAR Protocol' }, UNI: { id: 'uniswap', name: 'Uniswap' },
  APT: { id: 'aptos', name: 'Aptos' }, ICP: { id: 'internet-computer', name: 'Internet Computer' }, SUI: { id: 'sui', name: 'Sui' },
  ARB: { id: 'arbitrum', name: 'Arbitrum' }, OP: { id: 'optimism', name: 'Optimism' }, POL: { id: 'polygon-ecosystem-token', name: 'POL (ex-MATIC)' },
  PEPE: { id: 'pepe', name: 'Pepe' }, SHIB: { id: 'shiba-inu', name: 'Shiba Inu' }, BONK: { id: 'bonk', name: 'Bonk' },
  FLOKI: { id: 'floki', name: 'FLOKI' }, WIF: { id: 'dogwifcoin', name: 'dogwifhat' }, WLD: { id: 'worldcoin-wld', name: 'Worldcoin' },
  INJ: { id: 'injective-protocol', name: 'Injective' }, RENDER: { id: 'render-token', name: 'Render' }, FIL: { id: 'filecoin', name: 'Filecoin' },
  XLM: { id: 'stellar', name: 'Stellar' }, HBAR: { id: 'hedera-hashgraph', name: 'Hedera' }, TON: { id: 'the-open-network', name: 'Toncoin' },
  FET: { id: 'fetch-ai', name: 'Artificial Superintelligence Alliance' }, ETC: { id: 'ethereum-classic', name: 'Ethereum Classic' },
  ATOM: { id: 'cosmos', name: 'Cosmos Hub' }, SEI: { id: 'sei-network', name: 'Sei' }, TIA: { id: 'celestia', name: 'Celestia' },
  JUP: { id: 'jupiter-exchange-solana', name: 'Jupiter' }, ONDO: { id: 'ondo-finance', name: 'Ondo' }, PENDLE: { id: 'pendle', name: 'Pendle' },
  ENA: { id: 'ethena', name: 'Ethena' }, AAVE: { id: 'aave', name: 'Aave' }, MKR: { id: 'maker', name: 'Maker' },
  ORDI: { id: 'ordi', name: 'ORDI' }, SATS: { id: 'sats-ordinals', name: 'SATS (Ordinals)' }, LUNC: { id: 'terra-luna', name: 'Terra Luna Classic' },
  LUNA: { id: 'terra-luna-2', name: 'Terra' }, XEC: { id: 'ecash', name: 'eCash' }, ALGO: { id: 'algorand', name: 'Algorand' },
  VET: { id: 'vechain', name: 'VeChain' }, EOS: { id: 'eos', name: 'EOS' }, GRT: { id: 'the-graph', name: 'The Graph' },
  SAND: { id: 'the-sandbox', name: 'The Sandbox' }, MANA: { id: 'decentraland', name: 'Decentraland' }, AXS: { id: 'axie-infinity', name: 'Axie Infinity' },
  APE: { id: 'apecoin', name: 'ApeCoin' }, GALA: { id: 'gala', name: 'GALA' }, CHZ: { id: 'chiliz', name: 'Chiliz' },
  CRV: { id: 'curve-dao-token', name: 'Curve DAO' }, LDO: { id: 'lido-dao', name: 'Lido DAO' }, IMX: { id: 'immutable-x', name: 'Immutable' },
  MNT: { id: 'mantle', name: 'Mantle' }, STRK: { id: 'starknet', name: 'Starknet' }, TAO: { id: 'bittensor', name: 'Bittensor' },
  KAS: { id: 'kaspa', name: 'Kaspa' }, CRO: { id: 'crypto-com-chain', name: 'Cronos' }, JTO: { id: 'jito-governance-token', name: 'Jito' },
  PYTH: { id: 'pyth-network', name: 'Pyth Network' }, W: { id: 'wormhole', name: 'Wormhole' }, ENS: { id: 'ethereum-name-service', name: 'ENS' },
  HYPE: { id: 'hyperliquid', name: 'Hyperliquid' }, TRUMP: { id: 'official-trump', name: 'OFFICIAL TRUMP' }, FARTCOIN: { id: 'fartcoin', name: 'Fartcoin' },
  VIRTUAL: { id: 'virtual-protocol', name: 'Virtuals Protocol' }, PENGU: { id: 'pudgy-penguins', name: 'Pudgy Penguins' }, KAITO: { id: 'kaito', name: 'KAITO' },
  BERA: { id: 'berachain-bera', name: 'Berachain' }, RAY: { id: 'raydium', name: 'Raydium' }, DYDX: { id: 'dydx-chain', name: 'dYdX' },
  // Listed as ambiguous on purpose: more than one coin trades under the ticker, so a lookup could price the wrong one.
  NEIRO: null, AI: null, ACE: null, MAGIC: null, ARK: null, BOND: null, SUN: null, MOVE: null, ALPHA: null, TRU: null, MEME: null, CAT: null, DOG: null,
};

/** Contract multiplier prefixes Binance uses on USDⓈ-M futures, longest first. */
const MULTIPLIER_PREFIXES: readonly [string, number][] = [['1000000', 1_000_000], ['1000', 1000], ['1M', 1_000_000]];

export interface CoinIdentity {
  /** Base asset after the multiplier prefix is removed (1000PEPEUSDT → PEPE; BTCUSD_PERP → BTC). */
  base: string;
  multiplier: number;
  coinId: string | null;
  coinName: string | null;
  /** Why there is no coin id: 'unlisted' | 'ambiguous' | 'bad_symbol'. */
  reason: 'unlisted' | 'ambiguous' | 'bad_symbol' | null;
}

export const COIN_REASON_KO: Record<NonNullable<CoinIdentity['reason']>, string> = {
  unlisted: '코인 매핑 목록에 없는 티커 (binance-coach-coins.json 에 추가 가능)',
  ambiguous: '같은 티커를 쓰는 코인이 둘 이상이라 특정 불가',
  bad_symbol: '심볼 형식을 읽을 수 없음',
};

/** Base asset of a futures / spot symbol: the quote suffix off (coin-M `…USD_PERP` / `…USD_YYMMDD` too). */
export function baseAssetOf(symbol: string): string | null {
  const s = (symbol ?? '').toUpperCase();
  const m = /^([A-Z0-9]+)USD_(?:PERP|\d{6})$/.exec(s);
  if (m) return m[1] ?? null;
  const q = quoteAssetOf(s);
  if (!q) return null;
  const base = s.slice(0, s.length - q.length);
  return /^[A-Z0-9]{1,15}$/.test(base) ? base : null;
}

/**
 * Who the symbol is. The full base is tried first (a ticker that really starts with 1000 can be listed as such); then the
 * multiplier prefix is peeled off and the remainder looked up. Listed as `null` → ambiguous; not listed → unlisted.
 */
export function resolveCoin(symbol: string, allowlist: CoinAllowlist = DEFAULT_COIN_ALLOWLIST): CoinIdentity {
  const full = baseAssetOf(symbol);
  if (!full) return { base: symbol.toUpperCase(), multiplier: 1, coinId: null, coinName: null, reason: 'bad_symbol' };
  let base = full, multiplier = 1;
  if (!(full in allowlist)) {
    for (const [prefix, mult] of MULTIPLIER_PREFIXES) {
      if (full.startsWith(prefix) && full.length > prefix.length && /^[A-Z]/.test(full.slice(prefix.length))) { base = full.slice(prefix.length); multiplier = mult; break; }
    }
  }
  if (!(base in allowlist)) return { base, multiplier, coinId: null, coinName: null, reason: 'unlisted' };
  const entry = allowlist[base];
  if (entry === null || entry === undefined) return { base, multiplier, coinId: null, coinName: null, reason: 'ambiguous' };
  return { base, multiplier, coinId: entry.id, coinName: entry.name, reason: null };
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TICKER_RE = /^[A-Z0-9]{1,15}$/;

/** A JSON override → an allowlist, dropping anything malformed (a bad entry can only make a ticker 확인 불가, never mis-map it). */
export function parseCoinAllowlist(v: unknown): CoinAllowlist | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const out: Record<string, CoinEntry | null> = {};
  for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
    const ticker = k.toUpperCase();
    if (!TICKER_RE.test(ticker)) continue;
    if (e === null) { out[ticker] = null; continue; }
    if (typeof e !== 'object' || e === null || Array.isArray(e)) continue;
    const id = (e as { id?: unknown }).id, name = (e as { name?: unknown }).name;
    if (typeof id !== 'string' || !ID_RE.test(id)) continue;
    out[ticker] = { id, name: typeof name === 'string' && name.trim() ? name.slice(0, 60) : id };
  }
  return out;
}

export const coinSourceUrl = (coinId: string): string => `https://www.coingecko.com/en/coins/${encodeURIComponent(coinId)}`;
