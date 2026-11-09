import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COIN_LIST_MAX_BYTES, COIN_LIST_RETRY_MS, COIN_LIST_TTL_MS, COIN_META_BACKOFF_MS, COIN_META_CACHE_FILE, COIN_META_FRESH_MS, COIN_META_KEEP_MS, COIN_META_KEEP_VERIFIED_MS, COIN_META_LIST_FILE, COIN_META_MIN_GAP_MS, COIN_META_STALE_MS, DEX_MIN_GAP_MS, DEX_MIN_LIQUIDITY_MARKED_USD, DEX_MIN_LIQUIDITY_USD, coinMetaFileStore, createCoinMetaService, pickDexRow, type CoinMetaHttp, fdvFromRow, mapMarketsRow, marketsUrl } from './coinMeta';
import { DEFAULT_COIN_ALLOWLIST } from '../../shared/binance-coin-ids';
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
  it('a ticker listed as ambiguous is 식별 모호 WITHOUT asking the source; only table ids → no coin-list read', async () => {
    const { s, calls } = svc();
    const m = await s.get(['NEIROUSDT', 'BTCUSDT']);
    expect(calls.map((c) => c.url.pathname)).toEqual(['/api/v3/coins/markets']);
    expect(m.get('NEIROUSDT')).toMatchObject({ status: 'unavailable', state: 'ambiguous', coinId: null });
    expect(m.get('NEIROUSDT')!.reason).toContain('둘 이상');
    expect(m.get('BTCUSDT')!.identity).toBe('수동 매핑 (검증된 목록)');
  });
  it('dynamic coverage: a ticker not in the table goes through the public coin list — unique ticker + price agreeing with the mark is only 식별 미확정 (candidate named, NO FDV); KOMA is verified by the table\'s official contract', async () => {
    // SWARMS is pinned in the default table (see below); drop it here so the ticker takes the dynamic path
    const { SWARMS: _sw, ...withoutSwarms } = DEFAULT_COIN_ALLOWLIST;
    const g = fakeGecko();
    const s = createCoinMetaService({ http: g.http, now: () => BN_NOW, allowlist: withoutSwarms });
    const calls = g.calls;
    const m = await s.get([{ symbol: 'KOMAUSDT', mark: 0.015889 }, { symbol: 'SWARMSUSDT', mark: 0.0066868 }, { symbol: 'BTCUSDT', mark: 77_257 }]);
    // one list read (bounded to the list's own byte limit), then one batched markets call for all three ids
    expect(calls.map((c) => c.url.pathname)).toEqual(['/api/v3/coins/list', '/api/v3/coins/markets']);
    expect(calls[0]!.url.searchParams.get('include_platform')).toBe('true');
    expect(calls[0]!.maxBytes).toBe(COIN_LIST_MAX_BYTES);
    expect(calls[1]!.url.searchParams.get('ids')).toBe('bitcoin,koma-inu,swarms');
    for (const k of [...calls[1]!.url.searchParams.keys()]) expect(k).not.toMatch(/mark|price|qty|key|token/i); // the mark is compared locally, never sent
    // KOMA: pinned from the Binance Futures announcement's printed contract, which the coin list ties to koma-inu → verified
    const koma = m.get('KOMAUSDT')!;
    expect(koma).toMatchObject({ status: 'ok', state: 'ok', coinId: 'koma-inu', coinName: 'Koma Inu', fdvUsd: 9_687_304, mcapUsd: 9_687_304, ratio: 1, fdvBasis: 'source' });
    expect(koma.identity).toBe('수동 매핑 · 컨트랙트 일치 (binance-smart-chain 0xd5ea…3c19)');
    expect(DEFAULT_COIN_ALLOWLIST.KOMA!.provenance!.sources.some((u) => /^https:\/\/www\.binance\.com\/en\/support\/announcement\//.test(u))).toBe(true);
    // SWARMS: not in the table; the one coin on the ticker agrees on price — that is a coincidence check, not a contract, so no FDV
    const sw = m.get('SWARMSUSDT')!;
    expect(sw).toMatchObject({ status: 'unavailable', state: 'unverified', coinId: 'swarms', coinName: 'Swarms', fdvUsd: null, mcapUsd: null, ratio: null, priceUsd: null, sourceName: 'CoinGecko' });
    expect(sw.identity).toBe('티커+가격 일치 (미확정) · 티커 유일 일치 (solana 74SBV4…pump) · 마크 대비 가격 차 0.1%');
    expect(sw.reason).toContain("후보 'Swarms' (swarms)");
    expect(sw.reason).toContain('FDV 표시 안 함');
  });
  it('STRICT: unique ticker + the EXACT same price is still never verified; two coins on the ticker + same price → 식별 모호', async () => {
    const same = createCoinMetaService({ http: fakeGecko().http, now: () => BN_NOW, allowlist: {} });
    const m = await same.get([{ symbol: 'SWARMSUSDT', mark: 0.0066958 }, { symbol: 'KOMAUSDT', mark: 0.015987 }, { symbol: 'NEIROUSDT', mark: 1 }]);
    for (const sym of ['SWARMSUSDT', 'KOMAUSDT']) {
      const r = m.get(sym)!;
      expect(r.status).toBe('unavailable');
      expect(r.state).toBe('unverified');
      expect(r.fdvUsd).toBeNull();
      expect(r.identity).toContain('0.0%');
    }
    expect(m.get('NEIROUSDT')).toMatchObject({ status: 'unavailable', state: 'ambiguous', coinId: null, fdvUsd: null });
  });
  it('dynamic coverage refuses: several coins on the ticker → 식별 모호; price far from the mark → 식별 모호; no mark → 식별 모호; ticker unknown → 미지원', async () => {
    const { s } = svc({}, BN_NOW);
    const m = await s.get([{ symbol: 'ZORKUSDT', mark: 0.5 }, { symbol: 'ZZZQQUSDT', mark: 1 }, 'SWARMSUSDT']);
    const zork = m.get('ZORKUSDT')!;
    expect(zork).toMatchObject({ status: 'unavailable', state: 'ambiguous', coinId: 'zork-protocol', fdvUsd: null });
    expect(zork.reason).toContain('달라 같은 코인으로 보지 않음');
    expect(m.get('ZZZQQUSDT')).toMatchObject({ status: 'unavailable', state: 'unsupported', coinId: null });
    expect(m.get('ZZZQQUSDT')!.reason).toContain('티커 ZZZQQ 인 코인이 없음');
    // SWARMS is pinned: the table's Solana mint matches the coin list, so the mark is not needed and the FDV reads
    const sw = m.get('SWARMSUSDT')!;
    expect(sw).toMatchObject({ status: 'ok', state: 'ok', coinId: 'swarms', coinName: 'Swarms', fdvUsd: 6_695_673, fdvBasis: 'source' });
    expect(sw.identity).toBe('수동 매핑 · 컨트랙트 일치 (solana 74SBV4…pump)');
    expect(DEFAULT_COIN_ALLOWLIST.SWARMS!.provenance!.sources.some((u) => u.startsWith('https://investors.swarms.world'))).toBe(true);
    // without the pin the same ticker with no mark is 식별 모호: the ticker alone never picks a coin
    const bare = createCoinMetaService({ http: fakeGecko().http, now: () => BN_NOW, allowlist: {} });
    const noMark = (await bare.get(['SWARMSUSDT'])).get('SWARMSUSDT')!;
    expect(noMark).toMatchObject({ status: 'unavailable', state: 'ambiguous', coinId: 'swarms' });
    expect(noMark.reason).toContain('마크 가격이 없어');
    // two coins on the ticker, nothing in the table: never picked by name
    const two = createCoinMetaService({ http: fakeGecko().http, now: () => BN_NOW, allowlist: {} });
    const n = (await two.get([{ symbol: 'NEIROUSDT', mark: 1 }])).get('NEIROUSDT')!;
    expect(n).toMatchObject({ status: 'unavailable', state: 'ambiguous', coinId: null });
    expect(n.reason).toContain('코인이 2개 (neiro-3, neiro-eth)');
  });
  it('contract proof: a table entry with a contract is checked against the list (mismatch → 식별 모호); a contract-only override resolves to the id the list gives that address', async () => {
    const g = fakeGecko();
    const table = {
      LYN: DEFAULT_COIN_ALLOWLIST.LYN!, // hand-checked everlyn, BSC 0x302d…877d — the list agrees
      BAD: { id: 'lyn', name: 'wrong', provenance: { chain: 'binance-smart-chain', contract: '0x302dfaf2cdbe51a18d97186a7384e87cf599877d', sources: [], checkedAt: '' } }, // same address, other id → refused
      KOMA: { id: null, name: null, contract: { chain: 'binance-smart-chain', contract: '0xD5EAAAC47BD1993D661BC087E15DFB079A7F3C19' } }, // contract only, mixed case
      NOPE: { id: null, name: null, contract: { chain: 'base', contract: '0x0000000000000000000000000000000000000001' } },
    };
    const s = createCoinMetaService({ http: g.http, now: () => BN_NOW, allowlist: table });
    const m = await s.get([{ symbol: 'LYNUSDT', mark: 0.1 }, { symbol: 'BADUSDT', mark: 0.1 }, { symbol: 'KOMAUSDT', mark: 999 }, { symbol: 'NOPEUSDT', mark: 1 }]);
    expect(m.get('LYNUSDT')!.identity).toBe('수동 매핑 · 컨트랙트 일치 (binance-smart-chain 0x302d…877d)');
    // official-source mismatch: the table's contract belongs to another coin on the list → denied, no FDV, even though the id exists
    expect(m.get('BADUSDT')).toMatchObject({ status: 'unavailable', state: 'ambiguous', coinId: null, fdvUsd: null, mcapUsd: null });
    expect(m.get('BADUSDT')!.reason).toContain("'everlyn' 이 다름");
    expect(m.get('BADUSDT')!.reason).toContain('매핑 확인 필요');
    // contract-matched identity needs no price check (999 is nowhere near the price) — the address is the proof
    expect(m.get('KOMAUSDT')).toMatchObject({ status: 'ok', coinId: 'koma-inu', identity: '컨트랙트 일치 (binance-smart-chain 0xd5ea…3c19)' });
    expect(m.get('NOPEUSDT')).toMatchObject({ status: 'unavailable', state: 'unsupported' });
    expect(m.get('NOPEUSDT')!.reason).toContain('출처 목록에 없음');
    expect(g.calls.map((c) => c.url.pathname)).toEqual(['/api/v3/coins/list', '/api/v3/coins/markets']);
  });
  it('coin list: read once a day, retried after 10 minutes on failure (state 조회 전 → 조회 실패), 429 pauses both endpoints (조회 제한)', async () => {
    const g = fakeGecko({ listStatus: 500 });
    const c = { t: BN_NOW };
    // KOMA is pinned in the default table since phase 3, so an empty table makes KOMAUSDT an unlisted ticker again
    const s = createCoinMetaService({ http: g.http, now: () => c.t, allowlist: {} });
    let k = (await s.get([{ symbol: 'KOMAUSDT', mark: 0.016 }])).get('KOMAUSDT')!;
    expect(k).toMatchObject({ status: 'unavailable', state: 'error' });
    expect(k.reason).toContain('코인 목록 응답 500');
    c.t += COIN_LIST_RETRY_MS - 1;
    await s.get([{ symbol: 'KOMAUSDT', mark: 0.016 }]);
    expect(g.calls.filter((x) => x.url.pathname === '/api/v3/coins/list')).toHaveLength(1);
    c.t += 2;
    await s.get([{ symbol: 'KOMAUSDT', mark: 0.016 }]);
    expect(g.calls.filter((x) => x.url.pathname === '/api/v3/coins/list')).toHaveLength(2);
    // a good list is kept for a day
    const g2 = fakeGecko();
    const c2 = { t: BN_NOW };
    const s2 = createCoinMetaService({ http: g2.http, now: () => c2.t, allowlist: {} });
    await s2.get([{ symbol: 'KOMAUSDT', mark: 0.016 }]);
    c2.t += COIN_LIST_TTL_MS - 1;
    await s2.get([{ symbol: 'KOMAUSDT', mark: 0.016 }]);
    expect(g2.calls.filter((x) => x.url.pathname === '/api/v3/coins/list')).toHaveLength(1);
    c2.t += 2;
    await s2.get([{ symbol: 'KOMAUSDT', mark: 0.016 }]);
    expect(g2.calls.filter((x) => x.url.pathname === '/api/v3/coins/list')).toHaveLength(2);
    // 429 on the list → 조회 제한 for the unlisted ticker AND no markets call for the table ticker
    const g3 = fakeGecko({ listStatus: 429 });
    const s3 = createCoinMetaService({ http: g3.http, now: () => BN_NOW, allowlist: { BTC: DEFAULT_COIN_ALLOWLIST.BTC! } });
    const m3 = await s3.get([{ symbol: 'KOMAUSDT', mark: 0.016 }, { symbol: 'BTCUSDT', mark: 77_000 }]);
    expect(m3.get('KOMAUSDT')).toMatchObject({ state: 'rate_limited' });
    expect(m3.get('BTCUSDT')).toMatchObject({ state: 'rate_limited', coinId: 'bitcoin' });
    expect(g3.calls.map((x) => x.url.pathname)).toEqual(['/api/v3/coins/list']);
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
    c3.t += COIN_META_KEEP_VERIFIED_MS;
    const gone = (await s3.get(['BTCUSDT'])).get('BTCUSDT')!;
    expect(gone.status).toBe('unavailable');
    expect(gone.reason).toContain('503');
  });
  it('429 → backoff: no call for 5 minutes, 확인 불가 says so; a missing id in a 200 answer names the id', async () => {
    const { s, calls, clock } = svc({ status: 429 });
    const m = await s.get(['BTCUSDT']);
    expect(m.get('BTCUSDT')).toMatchObject({ status: 'unavailable', state: 'rate_limited', coinId: 'bitcoin', sourceName: 'CoinGecko' });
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

  const SWARMS_MINT = DEFAULT_COIN_ALLOWLIST.SWARMS!.provenance!.contract;
  const dexPair = (o: Record<string, unknown> = {}) => ({ chainId: 'solana', baseToken: { address: SWARMS_MINT, symbol: 'swarms' }, quoteToken: { address: 'So11', symbol: 'SOL' }, priceUsd: '0.0066', fdv: 6_600_000, marketCap: 6_500_000, liquidity: { usd: 1_200_000 }, ...o });
  /** CoinGecko always 429; DexScreener answers `dex`. */
  const limited = (dex: unknown[] | number) => {
    const calls: URL[] = [];
    const http: CoinMetaHttp = async (url) => {
      const u = new URL(url);
      calls.push(u);
      if (u.host !== 'api.dexscreener.com') return { status: 429, body: null };
      return typeof dex === 'number' ? { status: dex, body: null } : { status: 200, body: dex };
    };
    return { http, calls };
  };
  const withDisk = async (run: (dir: string) => Promise<void>) => {
    const dir = await mkdtemp(join(tmpdir(), 'coin-meta-'));
    try { await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
  };

  it('disk cache: a new process during a 429 serves the last-good FDV (stale, not 조회 제한) up to the verified keep, and makes no CoinGecko call inside the saved backoff', async () => {
    await withDisk(async (dir) => {
      const first = createCoinMetaService({ http: fakeGecko().http, now: () => BN_NOW, store: coinMetaFileStore(dir) });
      await first.get(['BTCUSDT']);
      const g = limited([]);
      const c = { t: BN_NOW + COIN_META_STALE_MS + 60_000 };
      const second = createCoinMetaService({ http: g.http, now: () => c.t, store: coinMetaFileStore(dir) });
      expect((await second.get(['BTCUSDT'])).get('BTCUSDT')).toMatchObject({ status: 'ok', state: 'ok', stale: true, fdvUsd: 1_617_000_000_000, sourceName: 'CoinGecko' });
      expect(g.calls.filter((u) => u.host === 'api.coingecko.com')).toHaveLength(1);
      const third = createCoinMetaService({ http: g.http, now: () => c.t + COIN_META_MIN_GAP_MS, store: coinMetaFileStore(dir) });
      await third.get(['BTCUSDT']);
      expect(g.calls.filter((u) => u.host === 'api.coingecko.com')).toHaveLength(1);
      c.t = BN_NOW + COIN_META_KEEP_VERIFIED_MS + 1;
      const late = createCoinMetaService({ http: g.http, now: () => c.t, store: coinMetaFileStore(dir) });
      expect((await late.get(['BTCUSDT'])).get('BTCUSDT')).toMatchObject({ status: 'unavailable', state: 'rate_limited' });
    });
  });
  it('disk cache: the coin list is reused after a restart instead of being read again; a corrupt file is ignored', async () => {
    await withDisk(async (dir) => {
      const g = fakeGecko();
      await createCoinMetaService({ http: g.http, now: () => BN_NOW, store: coinMetaFileStore(dir) }).get(['SWARMSUSDT']);
      const g2 = fakeGecko();
      await createCoinMetaService({ http: g2.http, now: () => BN_NOW + COIN_META_FRESH_MS + 1, store: coinMetaFileStore(dir) }).get(['SWARMSUSDT']);
      expect(g.calls.map((x) => x.url.pathname)).toContain('/api/v3/coins/list');
      expect(g2.calls.map((x) => x.url.pathname)).toEqual(['/api/v3/coins/markets']);
    });
    const bad = createCoinMetaService({ http: fakeGecko().http, now: () => BN_NOW, store: { load: async () => ({ snapshot: { rows: [{ at: 'x' }, 7], backoffUntil: 'soon' }, list: { at: 1, entries: 'no' } }), saveSnapshot: async () => { throw new Error('disk full'); }, saveList: async () => {} } });
    expect((await bad.get(['BTCUSDT'])).get('BTCUSDT')).toMatchObject({ status: 'ok' });
  });
  it('no secrets on disk: only public market fields, no mark, owner-only file', async () => {
    await withDisk(async (dir) => {
      await createCoinMetaService({ http: fakeGecko().http, now: () => BN_NOW, store: coinMetaFileStore(dir) }).get([{ symbol: 'SWARMSUSDT', mark: 0.00123456 }]);
      const text = await readFile(join(dir, COIN_META_CACHE_FILE), 'utf8');
      expect(text).not.toMatch(/key|token|cookie|session|auth|secret|jwt|bearer/i);
      expect(text).not.toContain('0.00123456');
      const list = await readFile(join(dir, COIN_META_LIST_FILE), 'utf8');
      expect(Object.keys(JSON.parse(list))).toEqual(['at', 'entries']);
      expect(Object.keys(JSON.parse(list).entries[0]).sort()).toEqual(['id', 'name', 'platforms', 'symbol']);
      const { stat } = await import('node:fs/promises');
      expect((await stat(join(dir, COIN_META_CACHE_FILE))).mode & 0o777).toBe(0o600);
    });
  });
  it('DexScreener fallback: SWARMS during a 429 is asked by chain + mint, reads FDV with its own source and no ratio; once per gap', async () => {
    const g = limited([dexPair({ liquidity: { usd: 50_000 }, fdv: 1 }), dexPair()]);
    const c = { t: BN_NOW };
    const s = createCoinMetaService({ http: g.http, now: () => c.t });
    const v = (await s.get([{ symbol: 'SWARMSUSDT', mark: 0.0067 }])).get('SWARMSUSDT')!;
    expect(v).toMatchObject({ status: 'ok', state: 'ok', coinId: 'swarms', fdvUsd: 6_600_000, mcapUsd: 6_500_000, ratio: null, fdvBasis: 'source', sourceName: 'DexScreener' });
    expect(v.sourceUrl).toBe(`https://dexscreener.com/solana/${SWARMS_MINT}`);
    expect(v.identity).toContain('DexScreener');
    const dex = g.calls.filter((u) => u.host === 'api.dexscreener.com');
    expect(dex.map((u) => u.pathname)).toEqual([`/tokens/v1/solana/${SWARMS_MINT}`]);
    expect([...dex[0]!.searchParams.keys()]).toEqual([]);
    c.t += DEX_MIN_GAP_MS - 1;
    await s.get(['SWARMSUSDT']);
    expect(g.calls.filter((u) => u.host === 'api.dexscreener.com')).toHaveLength(1);
  });
  it('DexScreener fallback refuses: a pool where the mint is the quote token, a thin pool, a price far from the mark, a coin with no contract; a DexScreener error leaves 조회 제한', async () => {
    expect(pickDexRow([dexPair({ baseToken: { address: 'other' }, quoteToken: { address: SWARMS_MINT } })], 'swarms', null, 'solana', SWARMS_MINT)).toBeNull();
    expect(pickDexRow([dexPair({ liquidity: { usd: DEX_MIN_LIQUIDITY_USD - 1 } })], 'swarms', null, 'solana', SWARMS_MINT)).toBeNull();
    expect(pickDexRow([dexPair({ chainId: 'bsc' })], 'swarms', null, 'solana', SWARMS_MINT)).toBeNull();
    const far = createCoinMetaService({ http: limited([dexPair()]).http, now: () => BN_NOW });
    expect((await far.get([{ symbol: 'SWARMSUSDT', mark: 1 }])).get('SWARMSUSDT')).toMatchObject({ status: 'unavailable', state: 'rate_limited', fdvUsd: null });
    const down = createCoinMetaService({ http: limited(500).http, now: () => BN_NOW });
    expect((await down.get(['SWARMSUSDT'])).get('SWARMSUSDT')).toMatchObject({ status: 'unavailable', state: 'rate_limited' });
    const noContract = limited([]);
    const s = createCoinMetaService({ http: noContract.http, now: () => BN_NOW, allowlist: { BTC: { id: 'bitcoin', name: 'Bitcoin' } } });
    await s.get(['BTCUSDT']);
    expect(noContract.calls.filter((u) => u.host === 'api.dexscreener.com')).toHaveLength(0);
  });
  it('DexScreener fallback: a pool under the plain floor counts only when the Binance mark agrees with its price', async () => {
    const thin = [dexPair({ liquidity: { usd: DEX_MIN_LIQUIDITY_MARKED_USD + 100 } })];
    expect(DEX_MIN_LIQUIDITY_MARKED_USD).toBeLessThan(DEX_MIN_LIQUIDITY_USD);
    const noMark = createCoinMetaService({ http: limited(thin).http, now: () => BN_NOW });
    expect((await noMark.get(['SWARMSUSDT'])).get('SWARMSUSDT')).toMatchObject({ status: 'unavailable', state: 'rate_limited' });
    const marked = createCoinMetaService({ http: limited(thin).http, now: () => BN_NOW });
    expect((await marked.get([{ symbol: 'SWARMSUSDT', mark: 0.0067 }])).get('SWARMSUSDT')).toMatchObject({ status: 'ok', fdvUsd: 6_600_000, sourceName: 'DexScreener' });
    const tooThin = createCoinMetaService({ http: limited([dexPair({ liquidity: { usd: DEX_MIN_LIQUIDITY_MARKED_USD - 1 } })]).http, now: () => BN_NOW });
    expect((await tooThin.get([{ symbol: 'SWARMSUSDT', mark: 0.0067 }])).get('SWARMSUSDT')).toMatchObject({ status: 'unavailable' });
  });
  it('a CoinGecko recovery replaces the DexScreener value, and a good CoinGecko row is never replaced by the fallback', async () => {
    let down = true;
    const up = fakeGecko();
    const lim = limited([dexPair()]);
    const c = { t: BN_NOW };
    const s = createCoinMetaService({ http: (u, ms, max) => (down ? lim.http(u, ms, max) : up.http(u, ms, max)), now: () => c.t });
    expect((await s.get(['SWARMSUSDT'])).get('SWARMSUSDT')!.sourceName).toBe('DexScreener');
    down = false;
    c.t += COIN_META_BACKOFF_MS + 1;
    const v = (await s.get(['SWARMSUSDT'])).get('SWARMSUSDT')!;
    expect(v).toMatchObject({ sourceName: 'CoinGecko', fdvUsd: 6_695_673 });
    down = true;
    c.t += COIN_META_FRESH_MS + 1;
    expect((await s.get(['SWARMSUSDT'])).get('SWARMSUSDT')!.sourceName).toBe('CoinGecko');
    expect(COIN_META_KEEP_MS).toBeLessThan(COIN_META_KEEP_VERIFIED_MS);
  });
});
