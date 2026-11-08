/**
 * 포지션 코칭 fixtures — ALL SYNTHETIC (예시). No live account, no live FDV: deterministic 4h candles from a seeded
 * generator, CoinGecko-shaped rows with made-up numbers, and a fake candle source / coin-meta transport that record
 * every call. `coachView()` runs the REAL coach service over the real account service's fixture answer (binanceFixture).
 */
import type { ReplayCandle, ReplayKlines } from '../shared/replay-types';
import type { SrRange } from '../shared/sr-types';
import type { BinanceCoachView } from '../shared/binance-coach-types';
import { createBinanceCoach, type BinanceCoachDeps } from '../server/hub/binanceCoach';
import { COACH_TF_MS, type CandleSource } from '../server/hub/coachLevels';
import { createCoinMetaService, type CoinMetaHttp, type CoinMetaResponse } from '../server/hub/coinMeta';
import type { SrService } from '../server/hub/sr';
import { BN_NOW, bnView } from './binanceFixture';

/** Small deterministic PRNG (mulberry32) so every run sees the same candles. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * `n` 4h candles ending with ONE still-forming candle at `now` (its open time ≤ now < open + 4h). Random-walk with a
 * gentle drift (`drift` per candle, fraction) and `vol` (fraction of price per candle) — 예시 only.
 */
export function synthCandles(o: { seed: number; n: number; now?: number; price: number; drift?: number; vol?: number; /** Rescale so the LAST COMPLETED candle closes here (lets a series end near a fixture mark). */ endClose?: number }): ReplayCandle[] {
  const now = o.now ?? BN_NOW;
  const rnd = prng(o.seed);
  const formingOpen = Math.floor(now / COACH_TF_MS) * COACH_TF_MS;
  const start = formingOpen - (o.n - 1) * COACH_TF_MS;
  const out: ReplayCandle[] = [];
  let p = o.price;
  for (let i = 0; i < o.n; i++) {
    const t = start + i * COACH_TF_MS;
    const vol = (o.vol ?? 0.012) * p;
    const op = p;
    const cl = op * (1 + (o.drift ?? 0)) + (rnd() - 0.5) * 2 * vol;
    const hi = Math.max(op, cl) + rnd() * vol * 0.6;
    const lo = Math.min(op, cl) - rnd() * vol * 0.6;
    out.push({ t, o: op, h: hi, l: lo, c: cl, v: 1000 + rnd() * 100, q: 0, tb: null });
    p = cl;
  }
  if (o.endClose !== undefined && out.length > 1) {
    const k = o.endClose / out[out.length - 2]!.c;
    for (const c of out) { c.o *= k; c.h *= k; c.l *= k; c.c *= k; }
  }
  return out;
}

export interface CandleCall { params: Record<string, string> }
/** A candle source answering with synthetic series per symbol (others throw like an upstream failure). */
export function fakeCandles(series: Record<string, ReplayCandle[]>, source: 'binance' | 'bybit' = 'binance'): { src: CandleSource; calls: CandleCall[] } {
  const calls: CandleCall[] = [];
  const src: CandleSource = {
    async klines(p) {
      calls.push({ params: Object.fromEntries(p.entries()) });
      const sym = p.get('symbol') ?? '';
      const candles = series[sym];
      if (!candles) throw new Error(`no candles for ${sym} (예시)`);
      const k: ReplayKlines = { source, market: 'futures', symbol: sym, interval: '4h', candles };
      return k;
    },
  };
  return { src, calls };
}

/** CoinGecko `/coins/markets`-shaped rows — synthetic numbers (예시). */
export const GECKO_ROWS: Record<string, Record<string, unknown>> = {
  bitcoin: { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', current_price: 77000, market_cap: 1_530_000_000_000, fully_diluted_valuation: 1_617_000_000_000, circulating_supply: 19_870_000, total_supply: 21_000_000, max_supply: 21_000_000, last_updated: '2026-11-08T02:58:11.000Z' },
  // no FDV from the source → price × total supply
  solana: { id: 'solana', symbol: 'sol', name: 'Solana', current_price: 189, market_cap: 103_000_000_000, fully_diluted_valuation: null, circulating_supply: 545_000_000, total_supply: 612_000_000, max_supply: null, last_updated: '2026-11-08T02:58:11.000Z' },
  // no FDV, no total → price × max supply
  pepe: { id: 'pepe', symbol: 'pepe', name: 'Pepe', current_price: 0.0000091, market_cap: 3_830_000_000, fully_diluted_valuation: null, circulating_supply: null, total_supply: null, max_supply: 420_690_000_000_000, last_updated: '2026-11-08T02:58:11.000Z' },
  ripple: { id: 'ripple', symbol: 'xrp', name: 'XRP', current_price: 1.28, market_cap: 77_000_000_000, fully_diluted_valuation: 128_000_000_000, circulating_supply: 60_100_000_000, total_supply: 99_980_000_000, max_supply: 100_000_000_000, last_updated: '2026-11-08T02:58:11.000Z' },
};

/** Extra `/coins/markets` rows for tickers NOT in the hand-checked table (예시 numbers; the koma / swarms prices mirror the 2026-11-08 live check). */
export const GECKO_DYNAMIC_ROWS: Record<string, Record<string, unknown>> = {
  'koma-inu': { id: 'koma-inu', symbol: 'koma', name: 'Koma Inu', current_price: 0.015987, market_cap: 9_687_304, fully_diluted_valuation: 9_687_304, circulating_supply: 605_954_336, total_supply: 605_954_336, max_supply: 1_000_000_000, last_updated: '2026-11-08T02:58:11.000Z' },
  swarms: { id: 'swarms', symbol: 'swarms', name: 'Swarms', current_price: 0.0066958, market_cap: 6_695_673, fully_diluted_valuation: 6_695_673, circulating_supply: 999_984_830, total_supply: 999_984_830, max_supply: 1_000_000_000, last_updated: '2026-11-08T02:58:11.000Z' },
  // a ticker-unique coin whose price is nowhere near the Binance mark (a different asset with the same ticker)
  'zork-protocol': { id: 'zork-protocol', symbol: 'zork', name: 'Zork Protocol', current_price: 12.5, market_cap: 1_000_000, fully_diluted_valuation: 2_000_000, circulating_supply: 80_000, total_supply: 160_000, max_supply: null, last_updated: '2026-11-08T02:58:11.000Z' },
};
/** `/coins/list?include_platform=true`-shaped rows (예시): the table coins, the two live-checked tickers, an ambiguous ticker and a price-mismatch ticker. */
export const GECKO_LIST: Record<string, unknown>[] = [
  { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', platforms: {} },
  { id: 'solana', symbol: 'sol', name: 'Solana', platforms: {} },
  { id: 'pepe', symbol: 'pepe', name: 'Pepe', platforms: { ethereum: '0x6982508145454ce325ddbe47a25d4ec3d2311933' } },
  { id: 'ripple', symbol: 'xrp', name: 'XRP', platforms: {} },
  { id: 'koma-inu', symbol: 'koma', name: 'Koma Inu', platforms: { 'binance-smart-chain': '0xd5eaaac47bd1993d661bc087e15dfb079a7f3c19' } },
  { id: 'swarms', symbol: 'swarms', name: 'Swarms', platforms: { solana: '74SBV4zDXxTRgv1pEMoECskKBkZHc2yGPnc7GYVepump' } },
  { id: 'neiro-3', symbol: 'neiro', name: 'Neiro (first)', platforms: { ethereum: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } },
  { id: 'neiro-eth', symbol: 'neiro', name: 'Neiro (other)', platforms: { ethereum: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } },
  { id: 'zork-protocol', symbol: 'zork', name: 'Zork Protocol', platforms: { base: '0xcccccccccccccccccccccccccccccccccccccccc' } },
  { id: 'everlyn', symbol: 'lyn', name: 'Everlyn', platforms: { 'binance-smart-chain': '0x302dfaf2cdbe51a18d97186a7384e87cf599877d' } },
  { id: 'lyn', symbol: 'lyn', name: 'LYN (pump)', platforms: { solana: 'LynPumpFunTokenAddressXXXXXXXXXXXXXXXXXXXXXX' } },
];

export interface GeckoCall { url: URL; timeoutMs: number; maxBytes: number | undefined }
/**
 * Transport answering `/coins/markets` from GECKO_ROWS + GECKO_DYNAMIC_ROWS for the ids asked (unknown ids simply absent)
 * and `/coins/list` from GECKO_LIST, recording each call; `status` overrides every answer, `listStatus` only the list.
 */
export function fakeGecko(o: { status?: number; body?: unknown; omit?: string[]; listStatus?: number; list?: unknown } = {}): { http: CoinMetaHttp; calls: GeckoCall[] } {
  const calls: GeckoCall[] = [];
  const http: CoinMetaHttp = async (url, timeoutMs, maxBytes) => {
    const u = new URL(url);
    calls.push({ url: u, timeoutMs, maxBytes });
    if (o.status !== undefined) { const r: CoinMetaResponse = { status: o.status, body: o.body ?? null }; return r; }
    if (u.pathname === '/api/v3/coins/list') return { status: o.listStatus ?? 200, body: o.listStatus !== undefined && o.listStatus !== 200 ? null : (o.list ?? GECKO_LIST) };
    const ids = (u.searchParams.get('ids') ?? '').split(',').filter(Boolean);
    const body = ids.filter((id) => !(o.omit ?? []).includes(id)).map((id) => GECKO_ROWS[id] ?? GECKO_DYNAMIC_ROWS[id]).filter(Boolean);
    return { status: 200, body };
  };
  return { http, calls };
}

/** The 트레이딩룸 SR snapshot with one zone each for BTC (support below) and SOL (resistance above) — 예시. */
export function fakeSr(ranges: SrRange[] = SR_RANGES): SrService {
  return {
    get: async () => ({ symbols: [...new Set(ranges.map((r) => r.symbol))], ranges, snapshotAt: '2026-10-31T09:00:00.000Z' } as unknown as Awaited<ReturnType<SrService['get']>>),
  } as unknown as SrService;
}
const zone = (symbol: string, side: 'support' | 'resistance', low: number, high: number, tier: number): SrRange => ({ id: `${symbol}-${side}-${low}`, symbol, side, low, high, mid: (low + high) / 2, score: null, tier, tfHits: {}, timeframe: '4h', createdAt: null, expiresAt: null, invalidateBelow: null, invalidateAbove: null, notes: [] });
export const SR_RANGES: SrRange[] = [zone('BTCUSDT', 'support', 73_800, 74_600, 4), zone('SOLUSDT', 'resistance', 196, 199, 3)];

/** Synthetic 4h series for the three fixture positions (BTC drifting up, SOL drifting up against the short, XRP flat). */
export function coachSeries(now = BN_NOW): Record<string, ReplayCandle[]> {
  return {
    BTCUSDT: synthCandles({ seed: 11, n: 220, now, price: 70_500, drift: 0.0005, vol: 0.011, endClose: 77_180 }),
    SOLUSDT: synthCandles({ seed: 11, n: 220, now, price: 165, drift: 0.001, vol: 0.016, endClose: 189.4 }),
    XRPUSDT: synthCandles({ seed: 37, n: 220, now, price: 1.3, drift: 0.0004, vol: 0.014, endClose: 1.282 }),
  };
}

/** The real coach service over the fixture account (bnView), fake candles / FDV / SR. */
export async function coachView(o: Partial<BinanceCoachDeps> & { now?: () => number; geckoOmit?: string[] } = {}): Promise<{ view: BinanceCoachView; geckoCalls: GeckoCall[]; candleCalls: CandleCall[] }> {
  const acct = await bnView();
  const gecko = fakeGecko({ omit: o.geckoOmit });
  const candles = fakeCandles(coachSeries());
  const now = o.now ?? (() => BN_NOW);
  const svc = createBinanceCoach({ account: { get: async () => acct }, coins: createCoinMetaService({ http: gecko.http, now }), candles: candles.src, sr: fakeSr(), now, example: true, ...o });
  return { view: await svc.get(), geckoCalls: gecko.calls, candleCalls: candles.calls };
}
