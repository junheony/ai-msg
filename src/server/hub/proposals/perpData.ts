/**
 * Backtest data from the collector's perp.db — READ ONLY (`readOnly: true`, query_only). The table keys lead with `ts`, so
 * every query is a time-range scan (a per-coin query would walk the whole 50 GB file). Price = bybit 5m klines (the only
 * 5m kline venue the store holds for the window; Binance's own 5m klines are not in it), flow = Binance taker USD
 * (perp_trade, summed to 5m), OI = Binance 5m open interest, funding = bybit (the store has no Binance funding_hist; bybit is also the price venue, some symbols fund every 4h). Coins missing any of the first three are
 * skipped and counted; bars without flow stay null (the generator then emits nothing there).
 */
import { DatabaseSync } from 'node:sqlite';
import type { Bar5 } from '../../../shared/proposal-types';
import type { SymData } from './backtest';
import { BAR_MS } from './rules';

export const PERP_DB = '/mnt/t7/perp_db/perp.db';
export interface LoadStats { coinsKline: number; coinsFlow: number; coinsOi: number; used: number; skipped: string[]; bars: number; barsWithFlow: number; from: number; to: number }

export function loadPerp(fromMs: number, toMs: number, dbPath = PERP_DB, warmupBars = 120): { data: SymData[]; stats: LoadStats } {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA query_only = 1');
    const lo = Math.floor(fromMs / 1000) - warmupBars * 300, hi = Math.floor(toMs / 1000);
    const kl = new Map<string, Bar5[]>();
    for (const r of db.prepare("SELECT coin, ts, o, h, l, c FROM kline WHERE ts >= ? AND ts < ? AND venue = 'bybit' AND tf = '5m' ORDER BY ts").all(lo, hi) as { coin: string; ts: number; o: number; h: number; l: number; c: number }[]) {
      let a = kl.get(r.coin); if (!a) kl.set(r.coin, (a = []));
      a.push({ t: r.ts * 1000, o: r.o, h: r.h, l: r.l, c: r.c, buy: null, sell: null, oi: null });
    }
    const flow = new Map<string, Map<number, [number, number]>>();
    for (const r of db.prepare("SELECT coin, (ts / 300) AS b, SUM(buy_usd) AS bu, SUM(sell_usd) AS su FROM perp_trade WHERE ts >= ? AND ts < ? AND venue = 'binance' GROUP BY coin, b").all(lo, hi) as { coin: string; b: number; bu: number; su: number }[]) {
      let m = flow.get(r.coin); if (!m) flow.set(r.coin, (m = new Map()));
      m.set(r.b * 300_000, [r.bu ?? 0, r.su ?? 0]);
    }
    const oi = new Map<string, { t: number; v: number }[]>();
    for (const r of db.prepare("SELECT coin, ts, oi_usd FROM oi_hist WHERE ts >= ? AND ts < ? AND venue = 'binance' AND tf = '5m' ORDER BY ts").all(lo - 7200, hi) as { coin: string; ts: number; oi_usd: number }[]) {
      if (!(r.oi_usd > 0)) continue;
      let a = oi.get(r.coin); if (!a) oi.set(r.coin, (a = []));
      a.push({ t: r.ts * 1000, v: r.oi_usd });
    }
    const fund = new Map<string, { t: number; rate: number }[]>();
    for (const r of db.prepare("SELECT coin, ts, funding FROM funding_hist WHERE ts >= ? AND ts < ? AND venue = 'bybit' ORDER BY ts").all(lo - 86400, hi) as { coin: string; ts: number; funding: number }[]) {
      let a = fund.get(r.coin); if (!a) fund.set(r.coin, (a = []));
      a.push({ t: r.ts * 1000, rate: r.funding });
    }
    const data: SymData[] = [], skipped: string[] = [];
    let bars = 0, withFlow = 0;
    for (const [coin, b] of kl) {
      const fm = flow.get(coin), ox = oi.get(coin);
      if (!fm || !ox || b.length < 200) { skipped.push(coin); continue; }
      let k = 0;
      for (const bar of b) {
        const f = fm.get(bar.t);
        if (f) { bar.buy = f[0]; bar.sell = f[1]; withFlow++; }
        // OI known at the bar's open: the newest sample at or before it (a 5m lag is the safe side)
        while (k + 1 < ox.length && ox[k + 1]!.t <= bar.t) k++;
        if (ox[k]!.t <= bar.t && bar.t - ox[k]!.t <= 3_600_000) bar.oi = ox[k]!.v;
      }
      bars += b.length;
      data.push({ sym: coin, bars: b, funding: fund.get(coin) ?? [] });
    }
    return { data, stats: { coinsKline: kl.size, coinsFlow: flow.size, coinsOi: oi.size, used: data.length, skipped, bars, barsWithFlow: withFlow, from: lo * 1000, to: hi * 1000 } };
  } finally { db.close(); }
}
export { BAR_MS };
