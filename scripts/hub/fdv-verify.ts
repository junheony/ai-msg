/**
 * Server-side check of the coach FDV path, no browser and no login: `npx tsx scripts/hub/fdv-verify.ts [--fallback] SYMBOL…`.
 * Default: the production service over the real disk cache. `--fallback`: CoinGecko answered as 429 with an empty cache, so
 * only the DexScreener path can produce a number. Public HTTP only; nothing from an account is read.
 */
import { scriptBinance } from '../../src/server/hub/binanceScript';
import { coinMetaFetch, coinMetaFileStore, createCoinMetaService, type CoinMetaHttp } from '../../src/server/hub/coinMeta';
import { fmtUsdCompact } from '../../src/shared/fmt-usd';

const args = process.argv.slice(2);
const fallback = args.includes('--fallback');
const symbols = args.filter((a) => !a.startsWith('--'));
const http: CoinMetaHttp = fallback
  ? async (url, ms, max) => (new URL(url).host === 'api.dexscreener.com' ? coinMetaFetch(url, ms, max) : { status: 429, body: null })
  : coinMetaFetch;
const svc = createCoinMetaService({ http, ...(fallback ? {} : { store: coinMetaFileStore() }) });
// the coach passes the Binance mark with each symbol; the public premium index gives the same number (no account, no key)
// (through MSG's one Binance door: the server's relay / pool, the shared IP budget)
const marks = new Map<string, number | null>();
const binance = await scriptBinance();
for (const s of symbols) {
  try {
    const j = (await binance.getJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(s)}`, 8000)) as { markPrice?: string };
    marks.set(s, j.markPrice ? Number(j.markPrice) : null);
  } catch { marks.set(s, null); }
}
const out = await svc.get(symbols.map((symbol) => ({ symbol, mark: marks.get(symbol) ?? null })));
let bad = 0;
for (const s of symbols) {
  const f = out.get(s);
  if (!f || f.status !== 'ok' || f.fdvUsd === null) bad++;
  console.log(`${s.padEnd(12)} state=${f?.state} status=${f?.status} fdvUsd=${f?.fdvUsd ?? '-'} fmt=${fmtUsdCompact(f?.fdvUsd)} source=${f?.sourceName ?? '-'} mark=${marks.get(s) ?? '-'} stale=${f?.stale} fetchedAt=${f?.fetchedAt ?? '-'}${f?.reason ? ` reason=${f.reason}` : ''}`);
}
process.exit(bad ? 1 : 0);
