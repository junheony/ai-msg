import { PassThrough } from 'node:stream';
import type { ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { COACH_CACHE_MS, createBinanceCoach, serveBinanceCoach } from './binanceCoach';
import { createCoinMetaService } from './coinMeta';
import { coachView, coachSeries, fakeCandles, fakeGecko } from '../../test/coachFixture';
import { BN_NOW, bnView } from '../../test/binanceFixture';

function fakeRes(): { res: ServerResponse; done: Promise<{ status: number; headers: Record<string, string>; body: string }> } {
  const out = new PassThrough();
  let status = 0, headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  out.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<{ status: number; headers: Record<string, string>; body: string }>((r) => out.on('end', () => r({ status, headers, body: Buffer.concat(chunks).toString() })));
  const res = { writeHead(s: number, h: Record<string, string>) { status = s; headers = h; return res; }, end(b?: string) { if (b) out.write(b); out.end(); }, write(b: string) { out.write(b); } } as unknown as ServerResponse;
  return { res, done };
}

describe('binanceCoach service', () => {
  it('one card per fixture position with FDV, size, levels, response — all from the fixture account (예시)', async () => {
    const { view, geckoCalls, candleCalls } = await coachView();
    expect(view.example).toBe(true);
    expect(view.positions.map((p) => `${p.symbol}:${p.side}`)).toEqual(['SOLUSDT:short', 'BTCUSDT:long', 'XRPUSDT:long']);
    expect(view.grossNotionalUsdt).toBeCloseTo(19_137.22, 2);
    expect(view.accountFetchedAt).toBe(new Date(BN_NOW).toISOString());
    expect(geckoCalls).toHaveLength(1);
    expect(candleCalls.map((c) => c.params.symbol).sort()).toEqual(['BTCUSDT', 'SOLUSDT', 'XRPUSDT']);
    const btc = view.positions.find((p) => p.symbol === 'BTCUSDT')!;
    expect(btc.fdv).toMatchObject({ status: 'ok', fdvBasis: 'source', ratio: 1.06 });
    expect(btc.size.notionalUsdt).toBeCloseTo(9_270.91, 2);
    expect(btc.size.sharePct).toBeCloseTo(48.44, 1);
    expect(btc.size).toMatchObject({ leverage: 10, liq: 41_820.33 });
    expect(btc.levels.status).toBe('ok');
    expect(btc.levels.closedCandles).toBe(219);
    // the SR snapshot zone for BTC (support 73.8k–74.6k) shows up as a labelled level
    expect(btc.levels.supports.some((s) => s.source === 'sr_snapshot')).toBe(true);
    expect(btc.response.invalidation).not.toBeNull();
    expect(btc.response.liqBeforeInvalidation).toBe(false);
    expect(btc.response.sizing).toMatchObject({ assumptionPct: 1, balanceUsdt: 12_656.28, currentQty: 0.12 });
    const sol = view.positions.find((p) => p.symbol === 'SOLUSDT')!;
    expect(sol.side).toBe('short');
    expect(sol.response.invalidation!).toBeGreaterThan(sol.mark!);
    expect(sol.response.takeProfits.every((t) => t.price < sol.mark!)).toBe(true);
    expect(sol.fdv.fdvBasis).toBe('price_x_total_supply');
    const xrp = view.positions.find((p) => p.symbol === 'XRPUSDT')!;
    expect(xrp.size.liq).toBeNull();
    expect(xrp.response.liqBeforeInvalidation).toBeNull();
    expect(view.disclaimer).toContain('투자 조언 아님');
  });
  it('a failing candle source or FDV source degrades to 확인 불가 per card; the other blocks stay', async () => {
    const acct = await bnView();
    const gecko = fakeGecko({ status: 500 });
    const candles = fakeCandles({});
    const svc = createBinanceCoach({ account: { get: async () => acct }, coins: createCoinMetaService({ http: gecko.http, now: () => BN_NOW }), candles: candles.src, sr: null, now: () => BN_NOW });
    const v = await svc.get();
    expect(v.positions).toHaveLength(3);
    for (const p of v.positions) {
      expect(p.fdv.status).toBe('unavailable');
      expect(p.levels.status).toBe('unavailable');
      expect(p.response.invalidation).toBeNull();
      expect(p.response.warnings[0]).toContain('추세·지지·저항 없음');
      expect(p.size.notionalUsdt).not.toBeNull();
    }
    expect(v.example).toBe(false);
  });
  it('caches the card set for a minute and shares one build between concurrent callers', async () => {
    const acct = await bnView();
    let reads = 0;
    const gecko = fakeGecko();
    const candles = fakeCandles(coachSeries());
    const clock = { t: BN_NOW };
    const svc = createBinanceCoach({ account: { get: async () => { reads++; return acct; } }, coins: createCoinMetaService({ http: gecko.http, now: () => clock.t }), candles: candles.src, sr: null, now: () => clock.t });
    await Promise.all([svc.get(), svc.get()]);
    expect(reads).toBe(1);
    clock.t += COACH_CACHE_MS - 1;
    await svc.get();
    expect(reads).toBe(1);
    clock.t += 2;
    await svc.get();
    expect(reads).toBe(2);
    expect(candles.calls.length).toBe(6);
  });
  it('serveBinanceCoach: GET only, no-store, strips secret-looking names, never echoes the fixture key', async () => {
    const acct = await bnView();
    const svc = createBinanceCoach({ account: { get: async () => acct }, coins: createCoinMetaService({ http: fakeGecko().http, now: () => BN_NOW }), candles: fakeCandles(coachSeries()).src, now: () => BN_NOW, example: true });
    const bad = fakeRes();
    await serveBinanceCoach(svc, 'POST', bad.res);
    expect((await bad.done).status).toBe(405);
    const ok = fakeRes();
    await serveBinanceCoach(svc, 'GET', ok.res);
    const r = await ok.done;
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).not.toMatch(/vmPUZE6mv9SD5VNHk4HlWFsOr6aKE2zvsw0MuIgwCIPy6utIco14y7Ju91duEh8A|NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j|X-MBX/);
    const body = JSON.parse(r.body) as { positions: { fdv: { coinId: string } }[] };
    expect(body.positions[0]!.fdv.coinId).toBeTruthy(); // 'coinId' survives the secret-name filter (no 'token' in field names)
    const err = fakeRes();
    await serveBinanceCoach({ get: async () => { throw new Error('boom'); } }, 'GET', err.res);
    const e = await err.done;
    expect(e.status).toBe(503);
    expect(e.body).toContain('코칭 카드를 만들지 못했어요');
  });
});
