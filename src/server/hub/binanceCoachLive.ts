/**
 * Production wiring for the 코칭 service: the real CoinGecko transport, the replay market service's public klines
 * (own instance, same 5-minute cache rules), and an optional allowlist override `<configDir>/binance-coach-coins.json`
 * (read once at start; malformed → the built-in table, logged once). No key, no account call of its own.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_COIN_ALLOWLIST, parseCoinAllowlist, type CoinAllowlist } from '../../shared/binance-coin-ids';
import { createMarketService, type FetchLike } from '../replay/market';
import type { BinanceAccountService } from './binanceAccount';
import { createBinanceCoach, type BinanceCoachService } from './binanceCoach';
import { coinMetaFetch, coinMetaFileStore, createCoinMetaService } from './coinMeta';
import type { SrService } from './sr';

export const COACH_COINS_FILE = 'binance-coach-coins.json';

/** The override table when the file exists and parses; the default otherwise (a bad file never maps a ticker wrongly). */
export async function loadCoinAllowlist(configDir: string, log: (line: string) => void = (l) => console.error(l)): Promise<CoinAllowlist> {
  const file = path.join(configDir, COACH_COINS_FILE);
  let text: string;
  try { text = await fs.readFile(file, 'utf8'); } catch { return DEFAULT_COIN_ALLOWLIST; }
  try {
    const parsed = parseCoinAllowlist(JSON.parse(text));
    if (!parsed) { log(`deck: ${COACH_COINS_FILE} 는 객체여야 함 · 기본 코인 목록 사용`); return DEFAULT_COIN_ALLOWLIST; }
    return { ...DEFAULT_COIN_ALLOWLIST, ...parsed };
  } catch { log(`deck: ${COACH_COINS_FILE} JSON 오류 · 기본 코인 목록 사용`); return DEFAULT_COIN_ALLOWLIST; }
}

export async function createBinanceCoachLive(o: { account: BinanceAccountService; sr: SrService | null; configDir: string; marketFetch?: FetchLike }): Promise<BinanceCoachService> {
  const allowlist = await loadCoinAllowlist(o.configDir);
  return createBinanceCoach({ account: o.account, sr: o.sr, coins: createCoinMetaService({ http: coinMetaFetch, allowlist, store: coinMetaFileStore() }), candles: createMarketService(o.marketFetch) });
}
