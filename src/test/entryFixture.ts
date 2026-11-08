/** 타점 fixtures: the lab finder's envelope, a chart feed and a weekly profile, all synthetic (예시). */
import type { EntriesResponse, EntryCoin, EntryRow, FcvResponse, WvpResponse } from '../ui/hub/entry/entryModel';

export const ENTRY_NOW = Date.parse('2026-11-09T06:30:00+09:00');
export const ENTRY_CFG = { tf: '4h', bars: 300, rows: 40, hvn_min: 0.2, atr_len: 14, swing_k: 6, min_gap_atr: 0.7, near_excl_atr: 0.3, entry_max_atr: 1.0, sl_buf_atr: 0.3, sl_min_atr: 1.0, sl_max_atr: 1.5, rsi_hot: 80, rsi_warn: 70, ema_trend: 50, min_R: 2.0, cache_sec: 60 };

export const ARIA: EntryCoin = {
  sym: 'ARIA', price: 0.1234, ch24: 3.2, atr: 0.006, atr_pct: 4.9, rsi4h: 58, rsi1h: 61, trend: 'up', poc: 0.118, val: 0.112, vah: 0.131, sup: [0.1195, 0.1120], res: [0.1335, 0.1420], funding: 0.0100, oi_chg_24h: 6.5,
  scenarios: [
    { dir: 'LONG', entry: 0.1195, sl: 0.1130, t1: 0.1335, t2: 0.1420, R1: 2.15, R2: 3.46, warn: [], Rbest: 3.46, ok: true },
    { dir: 'SHORT', entry: 0.1335, sl: 0.1400, t1: 0.1195, t2: 0.1120, R1: 2.15, R2: 3.31, warn: ['추세 역행'], Rbest: 3.31, ok: true },
  ],
  best: null, no_setup: false, hot: false,
};
ARIA.best = ARIA.scenarios[0]!;
export const PROM: EntryCoin = {
  sym: 'PROM', price: 8.42, ch24: -1.1, atr: 0.31, atr_pct: 3.7, rsi4h: 74, rsi1h: 70, trend: 'up', poc: 8.1, val: 7.8, vah: 8.9, sup: [8.2, 7.75], res: [8.95, 9.4], funding: -0.0050, oi_chg_24h: -2.0,
  scenarios: [{ dir: 'LONG', entry: 8.2, sl: 7.85, t1: 8.95, t2: 9.4, R1: 2.14, R2: 3.43, warn: ['RSI 70+'], Rbest: 3.43, ok: true }],
  best: null, no_setup: false, hot: false,
};
PROM.best = PROM.scenarios[0]!;
export const AKE: EntryCoin = {
  sym: 'AKE', price: 1.05, ch24: 0.4, atr: 0.05, atr_pct: 4.8, rsi4h: 49, rsi1h: 52, trend: 'down', poc: 1.0, val: 0.95, vah: 1.12, sup: [1.01, 0.96], res: [1.09, 1.15], funding: 0.0100, oi_chg_24h: 1.2,
  scenarios: [{ dir: 'LONG', entry: 1.01, sl: 0.955, t1: 1.09, t2: 1.15, R1: 1.45, R2: 2.55, warn: ['추세 역행'], Rbest: 2.55, ok: false }],
  best: null, no_setup: false, hot: false,
};
AKE.best = AKE.scenarios[0]!;
export const LYN: EntryCoin = { sym: 'LYN', price: 0.52, ch24: -4.0, atr: 0.03, atr_pct: 5.8, rsi4h: 41, rsi1h: 38, trend: 'down', poc: 0.5, val: 0.47, vah: 0.56, sup: [0.47], res: [0.56, 0.6], funding: 0.0100, oi_chg_24h: -8.0, scenarios: [], best: null, no_setup: true, hot: false };
export const ENTRY_ROWS: EntryRow[] = [AKE, ARIA, LYN, PROM, { sym: 'XAN', error: 'klines 4h: HTTP 400' }];

export const entriesFixture = (rows: EntryRow[] = ENTRY_ROWS): EntriesResponse => ({ ts_kst: '2026-11-09 06:29:40 KST', paper_only: true, note: '제안일 뿐 주문 기능 없음', cfg: ENTRY_CFG, data: rows });

/** 120 bars ending at the coin's price (a seeded walk), with the feed's VWMA/EMA arrays and a few zones around the price. */
export function fcvFixture(sym: string, tf: '1h' | '4h', price = 0.1234, n = 120): FcvResponse {
  const step = tf === '4h' ? 4 * 3_600_000 : 3_600_000;
  let seed = 11; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  const bars: FcvResponse['bars'] = []; let c = price * 0.97;
  for (let i = n - 1; i >= 0; i--) { const o = c; c = o * (1 + rnd() * 0.02); bars.push([ENTRY_NOW - i * step, o, Math.max(o, c) * (1 + Math.abs(rnd()) * 0.005), Math.min(o, c) * (1 - Math.abs(rnd()) * 0.005), c, 1000 + Math.abs(rnd()) * 3000]); }
  const k = price / bars[n - 1]![4]; for (const b of bars) { b[1] *= k; b[2] *= k; b[3] *= k; b[4] *= k; }
  const vwma = bars.map((b, i) => (i < 20 ? null : b[4] * 0.995)), htf = bars.map((b, i) => (i < 30 ? null : b[4] * 0.98));
  const z = (bot: number, top: number, poc = false) => ({ row: 0, bot, top, side: top <= price ? 'sup' : 'res', near: true, poc, share: poc ? 0.09 : 0.05 });
  return {
    version: 'v5.0.0', symbol: sym, tf, tick: 0.0001, params: { vwma_len: 100, htf_len: 200, vp_len: 300, vp_rows: 40 }, forming: true, generated_ms: ENTRY_NOW,
    bars, vwma, htf, zones: [z(price * 0.955, price * 0.965, true), z(price * 0.93, price * 0.94), z(price * 0.9, price * 0.91), z(price * 1.04, price * 1.05), z(price * 1.08, price * 1.09)],
    va: { vah: price * 1.06, val: price * 0.92 }, table: { last: price },
  };
}
export const wvpFixture = (sym: string, price = 0.1234): WvpResponse => ({ symbol: sym, n: 730, lo: price * 0.5, hi: price * 2, step: price * 0.0125, bands: [{ bot: price * 0.88, top: price * 0.9, peak: price * 0.89, pct: 99, share: 0.04 }, { bot: price * 1.1, top: price * 1.13, peak: price * 1.11, pct: 95, share: 0.03 }, { bot: price * 1.7, top: price * 1.75, peak: price * 1.72, pct: 92, share: 0.02 }] });
