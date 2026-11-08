import { describe, expect, it } from 'vitest';
import { COIN_META_BACKOFF_MS, COIN_META_FRESH_MS, COIN_META_KEEP_MS, COIN_META_MIN_GAP_MS, COIN_META_STALE_MS, createCoinMetaService, fdvFromRow, mapMarketsRow, marketsUrl } from './coinMeta';
import { GECKO_ROWS, fakeGecko } from '../../test/coachFixture';
import { BN_NOW } from '../../test/binanceFixture';

const svc = (o: Parameters<typeof fakeGecko>[0] = {}, start = BN_NOW) => {
  const g = fakeGecko(o);
  const clock = { t: start };
  return { s: createCoinMetaService({ http: g.http, now: () => clock.t }), calls: g.calls, clock };
};

describe('coinMeta (CoinGecko adapter)', () => {
  it('one batched public call for all symbols, ids sorted, no account data and no credential-like params in the URL', async () => {
    const { s, calls } = svc();
    const m = await s.get(['BTCUSDT', 'SOLUSDT', '1000PEPEUSDT', 'XRPUSDT', 'BTCUSDT']);
    expect(calls).toHaveLength(1);
    const u = calls[0]!.url;
    expect(u.host).toBe('api.coingecko.com');
    expect(u.pathname).toBe('/api/v3/coins/markets');
    expect(u.searchParams.get('ids')).toBe('bitcoin,pepe,ripple,solana');
    expect(u.searchParams.get('vs_currency')).toBe('usd');
    for (const k of [...u.searchParams.keys()]) expect(k).not.toMatch(/key|token|cookie|session|auth/i);
    expect(m.size).toBe(4);
    expect(marketsUrl(['b', 'a'])).toContain('ids=a%2Cb');
  });
  it('FDV straight from the source with the ratio; price × total supply and price × max supply labelled, no ratio', async () => {
    const { s } = svc();
    const m = await s.get(['BTCUSDT', 'SOLUSDT', '1000PEPEUSDT']);
    const btc = m.get('BTCUSDT')!;
    expect(btc).toMatchObject({ status: 'ok', coinId: 'bitcoin', fdvUsd: 1_617_000_000_000, fdvBasis: 'source', mcapUsd: 1_530_000_000_000, ratio: 1.06, sourceName: 'CoinGecko', stale: false, multiplier: 1 });
    expect(btc.sourceUrl).toBe('https://www.coingecko.com/en/coins/bitcoin');
    expect(btc.fetchedAt).toBe(new Date(BN_NOW).toISOString());
    const sol = m.get('SOLUSDT')!;
    expect(sol.fdvBasis).toBe('price_x_total_supply');
    expect(sol.fdvUsd).toBeCloseTo(189 * 612_000_000, 0);
    expect(sol.ratio).toBeNull();
    const pepe = m.get('1000PEPEUSDT')!;
    expect(pepe).toMatchObject({ base: 'PEPE', multiplier: 1000, fdvBasis: 'price_x_max_supply', ratio: null });
    expect(pepe.fdvUsd).toBeCloseTo(0.0000091 * 420_690_000_000_000, 0);
    expect(fdvFromRow(mapMarketsRow({ id: 'x', current_price: 2 })!)).toEqual({ fdvUsd: null, basis: null });
  });
  it('unlisted and ambiguous tickers are 확인 불가 WITHOUT asking the source', async () => {
    const { s, calls } = svc();
    const m = await s.get(['NEIROUSDT', 'ZZZQQUSDT']);
    expect(calls).toHaveLength(0);
    expect(m.get('NEIROUSDT')).toMatchObject({ status: 'unavailable', coinId: null });
    expect(m.get('NEIROUSDT')!.reason).toContain('둘 이상');
    expect(m.get('ZZZQQUSDT')!.reason).toContain('매핑 목록에 없는');
  });
  it('cache: no second call inside the fresh window, one refresh after it, stale marker past the stale limit, dropped after keep', async () => {
    const { s, calls, clock } = svc();
    await s.get(['BTCUSDT']);
    clock.t += COIN_META_FRESH_MS - 1;
    expect((await s.get(['BTCUSDT'])).get('BTCUSDT')!.stale).toBe(false);
    expect(calls).toHaveLength(1);
    clock.t += 2;
    await s.get(['BTCUSDT']);
    expect(calls).toHaveLength(2);
    // the source dies: the last value is served, marked stale once older than the stale limit
    const dead = svc({ status: 503 });
    await dead.s.get(['BTCUSDT']); // 503 → unavailable
    expect(dead.s).toBeTruthy();
    const { s: s2, clock: c2 } = svc();
    await s2.get(['BTCUSDT']);
    c2.t += COIN_META_STALE_MS + 60_000;
    // the refresh attempt happens (fresh window passed) and succeeds, so not stale; simulate a failing refresh instead:
    const g3 = fakeGecko();
    let fail = false;
    const c3 = { t: BN_NOW };
    const s3 = createCoinMetaService({ http: async (u, ms) => (fail ? { status: 503, body: null } : g3.http(u, ms)), now: () => c3.t });
    await s3.get(['BTCUSDT']);
    fail = true;
    c3.t += COIN_META_STALE_MS + 60_000;
    const v = (await s3.get(['BTCUSDT'])).get('BTCUSDT')!;
    expect(v.status).toBe('ok');
    expect(v.stale).toBe(true);
    c3.t += COIN_META_KEEP_MS;
    const gone = (await s3.get(['BTCUSDT'])).get('BTCUSDT')!;
    expect(gone.status).toBe('unavailable');
    expect(gone.reason).toContain('503');
  });
  it('429 → backoff: no call for 5 minutes, 확인 불가 says so; a missing id in a 200 answer names the id', async () => {
    const { s, calls, clock } = svc({ status: 429 });
    const m = await s.get(['BTCUSDT']);
    expect(m.get('BTCUSDT')).toMatchObject({ status: 'unavailable', coinId: 'bitcoin', sourceName: 'CoinGecko' });
    expect(m.get('BTCUSDT')!.reason).toContain('429');
    clock.t += COIN_META_MIN_GAP_MS + 1;
    await s.get(['BTCUSDT']);
    expect(calls).toHaveLength(1);
    clock.t += COIN_META_BACKOFF_MS;
    await s.get(['BTCUSDT']);
    expect(calls).toHaveLength(2);
    const { s: s2 } = svc({ omit: ['ripple'] });
    const x = (await s2.get(['XRPUSDT'])).get('XRPUSDT')!;
    expect(x.status).toBe('unavailable');
    expect(x.reason).toContain("'ripple' 없음");
  });
  it('network failure and a non-array body are 확인 불가 with a reason, never a throw; concurrent gets share one call', async () => {
    const c = { t: BN_NOW };
    const s = createCoinMetaService({ http: async () => { throw new Error('ECONNRESET'); }, now: () => c.t });
    const v = (await s.get(['BTCUSDT'])).get('BTCUSDT')!;
    expect(v.status).toBe('unavailable');
    expect(v.reason).toContain('연결 실패');
    const { s: s2 } = svc({ status: 200, body: { error: 'x' } });
    expect((await s2.get(['BTCUSDT'])).get('BTCUSDT')!.reason).toContain('200');
    const { s: s3, calls } = svc();
    await Promise.all([s3.get(['BTCUSDT']), s3.get(['SOLUSDT']), s3.get(['BTCUSDT', 'SOLUSDT'])]);
    expect(calls).toHaveLength(1);
    expect(GECKO_ROWS.bitcoin).toBeTruthy();
  });
});
