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

/**
 * Where an identity came from. Tickers are NOT identities: an entry with provenance was matched by the token's contract
 * address on its chain between an exchange-side source (Binance announcement / Binance Alpha token list) and the
 * CoinGecko coin record (`/api/v3/coins/{id}` → `platforms`). `checkedAt` is the UTC time of that check.
 */
export interface CoinProvenance {
  /** Chain the matched contract lives on (CoinGecko platform id, e.g. binance-smart-chain / base / solana / ethereum). */
  chain: string;
  /** Token contract address as it appears in BOTH sources (lower-case for EVM). */
  contract: string;
  /** Public URLs the identity was read from (exchange side first, then CoinGecko). */
  sources: string[];
  /** When the match was made (ISO, UTC). */
  checkedAt: string;
  /** Other CoinGecko coins that share the ticker and were ruled out by contract (so nobody "fixes" the mapping to them). */
  rejected?: { id: string; why: string }[];
  /** Anything a reader should know (e.g. no official docs page states the address). */
  note?: string;
}

export interface CoinEntry { id: string; name: string; provenance?: CoinProvenance }
/** A chain + contract address (lower-case for EVM) the server resolves to a CoinGecko id by matching the coin list's platforms. */
export interface CoinContractRef { chain: string; contract: string }
/** Override entry that names the token only by its contract — the id is looked up, never typed by hand. */
export interface CoinContractEntry { id: null; name: string | null; contract: CoinContractRef; provenance?: undefined }
/** `null` = listed as ambiguous (two or more coins share the ticker) — never looked up. */
export type CoinAllowlist = Readonly<Record<string, CoinEntry | CoinContractEntry | null>>;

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
  // ── Held symbols, 2026-11-08: identity by CONTRACT ADDRESS between Binance (announcement / Alpha token list) and CoinGecko platforms.
  LYN: { id: 'everlyn', name: 'Everlyn', provenance: {
    chain: 'binance-smart-chain', contract: '0x302dfaf2cdbe51a18d97186a7384e87cf599877d', checkedAt: '2026-11-08T10:28:12Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (LYNUSDT PERPETUAL, onboard 2025-10-06)', 'https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list (LYN · Everlyn AI · BSC 0x302d…877d)', 'https://api.coingecko.com/api/v3/coins/everlyn (platforms.binance-smart-chain = 0x302d…877d, 2026-11-08T10:23:57Z)'],
    rejected: [{ id: 'lyn', why: 'Solana pump.fun token with the same ticker; different chain and contract' }],
    note: 'Official docs (everlyn.ai / docs.everlyn.ai) unreachable at check time (522 / DNS); Binance Futures announcement page for LYNUSDT not located — exchange-side source is the Binance Alpha token list.',
  } },
  HANA: { id: 'hana-network', name: 'Hana Network', provenance: {
    chain: 'binance-smart-chain', contract: '0x6261963ebe9ff014aad10ecc3b0238d4d04e8353', checkedAt: '2026-11-08T10:28:12Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (HANAUSDT PERPETUAL, onboard 2025-09-26)', 'https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list (HANA · Hana Network · BSC 0x6261…8353)', 'https://api.coingecko.com/api/v3/coins/hana-network (platforms.binance-smart-chain = 0x6261…8353, 2026-11-08T10:24:06Z)'],
    rejected: [{ id: 'hana', why: 'Ethereum meme token with the same ticker; different chain and contract' }, { id: 'hana-by-virtuals', why: 'Base token with the same ticker; different chain and contract' }],
    note: 'hana.network does not print the contract address; Binance Futures announcement page not located — exchange-side source is the Binance Alpha token list.',
  } },
  JELLYJELLY: { id: 'jelly-my-jelly', name: 'Jelly-My-Jelly', provenance: {
    chain: 'solana', contract: 'FeR8VBqNRSUD5NtXAj2n3j1dAHkZHfyDktKuLXD4pump', checkedAt: '2026-11-08T10:28:12Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (JELLYJELLYUSDT PERPETUAL, onboard 2025-03-26)', 'https://www.binance.com/en/support/articles/815acb27cc2146d2b3f2a4fe933f11d9 (Binance Futures: JELLYJELLY (Jelly-My-Jelly), Solana FeR8…pump)', 'https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list (jellyjelly · Solana FeR8…pump)', 'https://api.coingecko.com/api/v3/coins/jelly-my-jelly (platforms.solana = FeR8…pump, 2026-11-08T10:24:20Z)'],
  } },
  IDOL: { id: 'meet48', name: 'MEET48', provenance: {
    chain: 'binance-smart-chain', contract: '0x3b4de3c7855c03bb9f50ea252cd2c9fa1125ab07', checkedAt: '2026-11-08T10:28:12Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (IDOLUSDT PERPETUAL, onboard 2025-07-04)', 'https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list (IDOL · MEET48 Token · BSC 0x3b4d…ab07)', 'https://api.coingecko.com/api/v3/coins/meet48 (platforms.binance-smart-chain = 0x3b4d…ab07, 2026-11-08T10:26:59Z)'],
    note: 'meet48.com home page does not print the address; Binance Futures announcement page not located — exchange-side source is the Binance Alpha token list.',
  } },
  YGG: { id: 'yield-guild-games', name: 'Yield Guild Games', provenance: {
    chain: 'ethereum', contract: '0x25f8087ead173b73d6e8b84329989a8eea16cf73', checkedAt: '2026-11-08T10:27:07Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (YGGUSDT PERPETUAL, onboard 2023-08-05)', 'https://www.binance.com/en/support/announcement/binance-futures-will-launch-usd%E2%93%A2-m-ygg-perpetual-contract-with-up-to-20x-leverage-41f762a6369445e9ae67b3766447552e (no contract printed)', 'https://docs.chain.link/ccip/directory/mainnet/token/YGG (Ethereum 0x25f8…cf73)', 'https://blog.roninchain.com/p/introducing-the-ygg-token-on-ronin (project blog, Ethereum-origin token)', 'https://api.coingecko.com/api/v3/coins/yield-guild-games (platforms.ethereum = 0x25f8…cf73 + ronin/base/bsc/polygon, 2026-11-08T10:27:07Z)'],
    note: 'Not in the Binance Alpha list (older listing). Contract corroborated by a third-party registry (Chainlink CCIP directory) rather than the Binance page.',
  } },
  ELSA: { id: 'elsa', name: 'Elsa (HeyElsa)', provenance: {
    chain: 'base', contract: '0x29cc30f9d113b356ce408667aa6433589cecbdca', checkedAt: '2026-11-08T10:28:12Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (ELSAUSDT PERPETUAL, onboard 2026-01-22)', 'https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list (ELSA · HeyElsa · Base 0x29cc…bdca)', 'https://api.coingecko.com/api/v3/coins/elsa (platforms.base = 0x29cc…bdca, also mantle; 2026-11-08T10:27:16Z)'],
    note: 'heyelsa.ai / docs.heyelsa.ai pages fetched do not print the address; Binance Futures announcement page not located — exchange-side source is the Binance Alpha token list.',
  } },
  AIN: { id: 'infinity-ground', name: 'Infinity Ground', provenance: {
    chain: 'binance-smart-chain', contract: '0x9558a9254890b2a8b057a789f413631b9084f4a3', checkedAt: '2026-11-08T10:34:32Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (AINUSDT PERPETUAL, onboard 2025-07-10)', 'https://www.binance.com/en/support/articles/54c97e398f6d4390a3daefea4ec6ee68 (Binance Futures: Infinity Ground (AIN), BSC 0x9558…4a3)', 'https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list (AIN · Infinity Ground · BSC 0x9558…4a3)', 'https://api.coingecko.com/api/v3/coins/infinity-ground (platforms.binance-smart-chain = 0x9558…4a3, 2026-11-08T10:34:32Z)'],
  } },
  ARIA: { id: 'aria-ai', name: 'Aria.AI', provenance: {
    chain: 'binance-smart-chain', contract: '0x5d3a12c42e5372b2cc3264ab3cdcf660a1555238', checkedAt: '2026-11-08T10:28:12Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (ARIAUSDT PERPETUAL, onboard 2025-09-03)', 'https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list (ARIA · AriaAI · BSC 0x5d3a…5238)', 'https://api.coingecko.com/api/v3/coins/aria-ai (platforms.binance-smart-chain = 0x5d3a…5238, home playariagame.com, 2026-11-08T10:27:24Z)'],
    rejected: [{ id: 'aria-chain', why: 'different project with the same ticker; different contract' }],
    note: 'docs.playariagame.com does not print the address; Binance Futures announcement page not located — exchange-side source is the Binance Alpha token list.',
  } },
  JCT: { id: 'janction', name: 'Janction', provenance: {
    chain: 'binance-smart-chain', contract: '0xea37a8de1de2d9d10772eeb569e28bfa5cb17707', checkedAt: '2026-11-08T10:31:20Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (JCTUSDT PERPETUAL, onboard 2025-11-10)', 'https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list (JCT · Janction · BSC 0xea37…7707)', 'https://api.coingecko.com/api/v3/coins/janction (platforms.binance-smart-chain = 0xea37…7707, also ethereum 0xc477…7549; 2026-11-08T10:31:20Z)'],
    rejected: [{ id: 'jade-city-token', why: 'same ticker in CoinGecko search; not the Binance-listed contract (record not fetched: 429)' }],
    note: 'docs.janction.ai token pages do not print the address in the fetched index; Binance Futures announcement page not located — exchange-side source is the Binance Alpha token list.',
  } },
  KOMA: { id: 'koma-inu', name: 'Koma Inu', provenance: {
    chain: 'binance-smart-chain', contract: '0xd5eaaac47bd1993d661bc087e15dfb079a7f3c19', checkedAt: '2026-11-08T15:05:00Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (KOMAUSDT PERPETUAL, onboard 2024-12-10)', 'https://www.binance.com/en/support/announcement/binance-futures-will-launch-usd%E2%93%A2-margined-raysolusdt-komausdt-virtualusdt-and-spxusdt-perpetual-contracts-with-up-to-75x-leverage-43f5771df16344a8b5ce26f67d21fc0d (Binance Futures, 2024-12-10: "this Futures listing is for Koma Inu with the contract address here for verification: 0xd5eaAaC47bD1993d661bc087E15dfb079a7f3C19")', 'https://api.coingecko.com/api/v3/coins/list?include_platform=true (koma-inu · platforms.binance-smart-chain = 0xd5ea…3c19, 2026-11-08T14:01:35Z live check)'],
    rejected: [{ id: 'koma', why: 'other tokens use the KOMA ticker on BSC (e.g. 0xeeb7…f7fe, 0xaaf5…2760); not the address Binance printed' }],
    note: 'The Binance announcement prints the address but not the chain name; the chain is the CoinGecko platform key that holds this exact address (binance-smart-chain), corroborated by third-party pages (Coinbase asset page: BNB Smart Chain; the Cyberscope audit PDF hosted on skynet.certik.com links the same address on bscscan.com). Not in the Binance Alpha token list; project site komabnb.com prints no address.',
  } },
  SWARMS: { id: 'swarms', name: 'Swarms', provenance: {
    chain: 'solana', contract: '74SBV4zDXxTRgv1pEMoECskKBkZHc2yGPnc7GYVepump', checkedAt: '2026-11-08T20:40:01Z',
    sources: ['https://fapi.binance.com/fapi/v1/exchangeInfo (SWARMSUSDT PERPETUAL, onboard 2025-01-07)', 'https://investors.swarms.world (official investor page; links pump.fun/coin/74SBV4…pump and birdeye.so/token/74SBV4…pump?chain=solana — the only address it prints; fetched 2026-11-08T20:40:01Z)', 'https://api.coingecko.com/api/v3/coins/swarms (platforms.solana = 74SBV4…pump; owner check 2026-11-09 01:59 KST, FDV ≈ $6.65M)'],
    rejected: [{ id: 'swarms-2', why: 'other tokens reuse the SWARMS ticker on Solana and BSC; not the mint the official investor page links' }],
    note: 'swarms.world / docs.swarms.world print no token address and the Binance Futures announcement page was not located (2026-11-08); the official investor subdomain investors.swarms.world does print the mint, and CoinGecko ties the same mint to id swarms. Binance Futures SWARMSUSDT is the only Binance market on the ticker.',
  } },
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
  /** Why there is no coin id: 'unlisted' (not in the table → the server tries the public coin list) | 'ambiguous' | 'bad_symbol' | 'contract' (resolve by contract). */
  reason: 'unlisted' | 'ambiguous' | 'bad_symbol' | 'contract' | null;
  /** Contract the table ties the ticker to (hand-checked provenance or a contract-only override), for verification. */
  contract: CoinContractRef | null;
}

export const COIN_REASON_KO: Record<NonNullable<CoinIdentity['reason']>, string> = {
  unlisted: '코인 매핑 목록에 없는 티커 (binance-coach-coins.json 에 추가 가능)',
  ambiguous: '같은 티커를 쓰는 코인이 둘 이상이라 특정 불가',
  bad_symbol: '심볼 형식을 읽을 수 없음',
  contract: '컨트랙트 주소로 식별 예정 (코인 목록 조회 전)',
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
  if (!full) return { base: symbol.toUpperCase(), multiplier: 1, coinId: null, coinName: null, reason: 'bad_symbol', contract: null };
  let base = full, multiplier = 1;
  if (!(full in allowlist)) {
    for (const [prefix, mult] of MULTIPLIER_PREFIXES) {
      if (full.startsWith(prefix) && full.length > prefix.length && /^[A-Z]/.test(full.slice(prefix.length))) { base = full.slice(prefix.length); multiplier = mult; break; }
    }
  }
  if (!(base in allowlist)) return { base, multiplier, coinId: null, coinName: null, reason: 'unlisted', contract: null };
  const entry = allowlist[base];
  if (entry === null || entry === undefined) return { base, multiplier, coinId: null, coinName: null, reason: 'ambiguous', contract: null };
  if (entry.id === null) return { base, multiplier, coinId: null, coinName: entry.name, reason: 'contract', contract: entry.contract };
  const prov = entry.provenance;
  return { base, multiplier, coinId: entry.id, coinName: entry.name, reason: null, contract: prov ? { chain: prov.chain, contract: prov.contract } : null };
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TICKER_RE = /^[A-Z0-9]{1,15}$/;
const CHAIN_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CONTRACT_RE = /^[A-Za-z0-9]{20,100}$/;

/** A chain + contract from loose input (EVM addresses lower-cased; others kept as written), or null. */
export function parseContractRef(v: unknown): CoinContractRef | null {
  if (typeof v !== 'object' || v === null) return null;
  const chain = (v as { chain?: unknown }).chain, contract = (v as { contract?: unknown }).contract;
  if (typeof chain !== 'string' || !CHAIN_RE.test(chain) || typeof contract !== 'string' || !CONTRACT_RE.test(contract)) return null;
  return { chain, contract: contract.startsWith('0x') ? contract.toLowerCase() : contract };
}

/**
 * A JSON override → an allowlist, dropping anything malformed (a bad entry can only make a ticker 확인 불가, never mis-map
 * it). Entries: `{ "id": "bitcoin", "name": "Bitcoin" }`, `{ "chain": "binance-smart-chain", "contract": "0x…" }` (the id is
 * resolved from the public coin list by that address) or `null` (ambiguous on purpose).
 */
export function parseCoinAllowlist(v: unknown): CoinAllowlist | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const out: Record<string, CoinEntry | CoinContractEntry | null> = {};
  for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
    const ticker = k.toUpperCase();
    if (!TICKER_RE.test(ticker)) continue;
    if (e === null) { out[ticker] = null; continue; }
    if (typeof e !== 'object' || e === null || Array.isArray(e)) continue;
    const id = (e as { id?: unknown }).id, name = (e as { name?: unknown }).name;
    const nm = typeof name === 'string' && name.trim() ? name.slice(0, 60) : null;
    const ref = parseContractRef(e);
    if (typeof id === 'string' && ID_RE.test(id)) { out[ticker] = ref ? { id, name: nm ?? id, provenance: { chain: ref.chain, contract: ref.contract, sources: ['binance-coach-coins.json'], checkedAt: '' } } : { id, name: nm ?? id }; continue; }
    if (ref) out[ticker] = { id: null, name: nm, contract: ref };
  }
  return out;
}

export const coinSourceUrl = (coinId: string): string => `https://www.coingecko.com/en/coins/${encodeURIComponent(coinId)}`;

/** Tickers whose default entry carries contract-matched provenance (for the tests and the report). */
export function provenanceTickers(allowlist: CoinAllowlist = DEFAULT_COIN_ALLOWLIST): string[] {
  return Object.entries(allowlist).filter(([, e]) => e && e.id !== null && e.provenance).map(([t]) => t).sort();
}
