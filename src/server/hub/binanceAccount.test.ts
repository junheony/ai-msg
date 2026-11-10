import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PassThrough } from 'node:stream';
import type { ServerResponse } from 'node:http';
import { BINANCE_CACHE_MS, BINANCE_PATHS, type AccountSaved, type AccountStore, PERMS_RECHECK_MS, binanceCredsLocation, binanceFetch, checkRestrictions, createBinanceAccount, fallbackCredsFs, liveCredsFs, loadCreds, n, normFutures, normOrder, normPosition, normSpot, parseCredsFile, redact, serveBinance, sign, signedQuery, type BinanceHttp, type CredsFs } from './binanceAccount';
import { BN_NOW, CREDS_PATH, CREDS_TEXT, FAKE_KEY, FAKE_SECRET, bnStates, bnView, credsFs, fAccount, fPositions, fakeHttp, restrictionsReadOnly, sAccount, type FakeCall } from '../../test/binanceFixture';

const service = (o: { routes?: Parameters<typeof fakeHttp>[0]; mode?: number; text?: string | null; clock?: { t: number } } = {}) => {
  const { http, calls } = fakeHttp(o.routes);
  const clock = o.clock ?? { t: BN_NOW };
  const svc = createBinanceAccount({ http, creds: credsFs(o), credsFile: '/x/binance-readonly.env', credsPath: CREDS_PATH, now: () => clock.t });
  return { svc, calls, clock };
};
const paths = (calls: FakeCall[]) => calls.map((c) => c.url.pathname);
/** Everything a caller (page, log) could ever see: the answers, serialised. */
const leak = (s: string) => [FAKE_KEY, FAKE_SECRET, 'signature', 'binance.com', 'X-MBX'].filter((x) => s.toLowerCase().includes(x.toLowerCase()));

describe('signing', () => {
  it('matches the HMAC example in the Binance API docs', () => {
    expect(sign('symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559', FAKE_SECRET)).toBe('c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71');
  });
  it('puts recvWindow=5000 and the timestamp after the params', () => {
    expect(signedQuery({ symbol: 'BTCUSDT', limit: 20 }, 1499827319559)).toBe('symbol=BTCUSDT&limit=20&recvWindow=5000&timestamp=1499827319559');
  });
  it('sends the key as a header, signs every GET, never anything but GETs on the fixed paths', async () => {
    const { svc, calls } = service();
    await svc.get();
    expect(calls.length).toBeGreaterThan(5);
    for (const c of calls) {
      expect(Object.values(BINANCE_PATHS)).toContain(c.url.pathname);
      expect(['api.binance.com', 'fapi.binance.com']).toContain(c.url.hostname);
      if (c.url.pathname === BINANCE_PATHS.fTime) continue;
      expect(c.headers['X-MBX-APIKEY']).toBe(FAKE_KEY);
      const q = c.url.search.slice(1);
      const [body, sig] = q.split('&signature=');
      expect(sign(body!, FAKE_SECRET)).toBe(sig);
      expect(c.url.searchParams.get('recvWindow')).toBe('5000');
      expect(c.url.search).not.toContain(FAKE_SECRET);
    }
    expect(calls.find((c) => c.url.pathname === '/api/v3/account')!.url.searchParams.get('omitZeroBalances')).toBe('true');
    expect(calls.filter((c) => c.url.pathname === '/fapi/v1/userTrades').map((c) => [c.url.searchParams.get('symbol'), c.url.searchParams.get('limit')])).toEqual([['SOLUSDT', '20'], ['BTCUSDT', '20'], ['XRPUSDT', '20']]);
  });
  it('the production transport refuses any other host or path before a socket is opened', async () => {
    await expect(binanceFetch('https://evil.example/fapi/v3/account', {}, 100)).rejects.toThrow('not allowlisted');
    await expect(binanceFetch('https://fapi.binance.com/fapi/v1/order', {}, 100)).rejects.toThrow('not allowlisted');
    await expect(binanceFetch('http://fapi.binance.com/fapi/v3/account', {}, 100)).rejects.toThrow('not allowlisted');
  });
});

describe('credentials file', () => {
  it('parses the two lines (quotes, export, comments)', () => {
    expect(parseCredsFile(CREDS_TEXT)).toEqual({ apiKey: FAKE_KEY, apiSecret: FAKE_SECRET });
    expect(parseCredsFile("export BINANCE_API_KEY='a'\n#BINANCE_API_SECRET=x\n")).toEqual({ apiKey: 'a' });
  });
  it('refuses a file that is not 0600 without reading it, and says why', async () => {
    let read = 0;
    const r = await loadCreds({ stat: async () => ({ mode: 0o644, isFile: true }), read: async () => { read++; return CREDS_TEXT; } }, '/x');
    expect(r).toMatchObject({ ok: false, state: 'bad_file' });
    expect(!r.ok && r.reason).toContain('0644');
    expect(!r.ok && r.reason).toContain('chmod 600');
    expect(read).toBe(0);
    expect((await loadCreds(credsFs({ mode: 0o640 }), '/x')).ok).toBe(false);
    expect((await loadCreds(credsFs({ mode: 0o600 }), '/x')).ok).toBe(true);
  });
  it('a 0644 file means no request at all', async () => {
    const { svc, calls } = service({ mode: 0o644 });
    const v = await svc.get();
    expect(v.state).toBe('bad_file');
    expect(v.data).toBeNull();
    expect(calls).toHaveLength(0);
  });
  it('no file → no_creds, no request, the setup path shown home-relative', async () => {
    const { svc, calls } = service({ text: null });
    const v = await svc.get();
    expect(v).toMatchObject({ state: 'no_creds', credsPath: CREDS_PATH, data: null });
    expect(calls).toHaveLength(0);
    expect(binanceCredsLocation('/home/u/.config/msg', '/home/u')).toEqual({ file: '/home/u/.config/msg/binance-readonly.env', shown: '~/.config/msg/binance-readonly.env' });
    expect(binanceCredsLocation('/etc/msg', '/home/u').shown).toBe('<설정 폴더>/binance-readonly.env');
  });
  it('a file missing the secret line is no_creds', async () => {
    expect((await bnView({ text: `BINANCE_API_KEY=${FAKE_KEY}\n` })).state).toBe('no_creds');
  });
});

describe('read-only guard', () => {
  it('reading only → ok; every other flag on → nothing is read', async () => {
    expect(checkRestrictions(restrictionsReadOnly)).toMatchObject({ ok: true, on: [], ipRestrict: true });
    for (const flag of ['enableWithdrawals', 'enableSpotAndMarginTrading', 'enableFutures', 'enableMargin', 'enableInternalTransfer', 'permitsUniversalTransfer', 'enableFixApiTrade', 'enableSomethingNew']) {
      expect(checkRestrictions({ ...restrictionsReadOnly, [flag]: true }).ok).toBe(false);
      const { svc, calls } = service({ routes: { [BINANCE_PATHS.restrictions]: { body: { ...restrictionsReadOnly, [flag]: true } } } });
      const v = await svc.get();
      expect(v.state).toBe('not_read_only');
      expect(v.reason).toContain("'읽기'만 켠 키로 바꿔 주세요");
      expect(v.data).toBeNull();
      expect(paths(calls)).toEqual([BINANCE_PATHS.restrictions]);
    }
    expect(checkRestrictions({ ...restrictionsReadOnly, enableReading: false }).ok).toBe(false);
    expect(checkRestrictions({ ...restrictionsReadOnly, enableFixReadOnly: true }).ok).toBe(true);
  });
  it('ipRestrict false is reported for the 경고 badge', async () => {
    const v = await bnView({ routes: { [BINANCE_PATHS.restrictions]: { body: { ...restrictionsReadOnly, ipRestrict: false } } } });
    expect(v.state).toBe('ok');
    expect(v.ipRestricted).toBe(false);
  });
  it('checks the restrictions first in every round, so a key that gains trade rights stops being read next round', async () => {
    const { svc, calls, clock } = service();
    await svc.get();
    expect(calls[0]!.url.pathname).toBe(BINANCE_PATHS.restrictions);
    clock.t += BINANCE_CACHE_MS + 1; calls.length = 0;
    await svc.get();
    expect(paths(calls)[0]).toBe(BINANCE_PATHS.restrictions);
    expect(PERMS_RECHECK_MS).toBeLessThanOrEqual(BINANCE_CACHE_MS);
  });
  it('a failed restrictions check reads nothing', async () => {
    const { svc, calls } = service({ routes: { [BINANCE_PATHS.restrictions]: { status: 401, body: { code: -2015, msg: `Invalid API-key, IP, or permissions for action, request ip: 1.2.3.4 key ${FAKE_KEY}` } } } });
    const v = await svc.get();
    expect(v.state).toBe('error');
    expect(v.reason).toContain('-2015');
    expect(paths(calls)).toEqual([BINANCE_PATHS.restrictions]);
  });
});

describe('cache, backoff, weight', () => {
  it('one round a minute however many callers; racing callers share one round', async () => {
    const { svc, calls, clock } = service();
    const [a, b] = await Promise.all([svc.get(), svc.get()]);
    expect(a).toBe(b);
    const first = calls.length;
    clock.t += 30_000;
    await svc.get();
    expect(calls.length).toBe(first);
    clock.t += 31_000;
    await svc.get();
    expect(calls.length).toBeGreaterThan(first);
  });
  it('418 → waits Retry-After, shows the last values as stale, makes no request meanwhile', async () => {
    let ban = false;
    const { svc, calls, clock } = service({ routes: { '/fapi/v3/account': () => (ban ? { status: 418, headers: { 'Retry-After': '600' }, body: { code: -1003 } } : { body: fAccount }) } });
    const ok = await svc.get();
    ban = true; clock.t += BINANCE_CACHE_MS + 1;
    const b = await svc.get();
    expect(b.state).toBe('backoff');
    expect(b.stale).toBe(true);
    expect(b.data?.summary.totalUsdt).toBe(ok.data?.summary.totalUsdt);
    expect(b.fetchedAt).toBe(ok.fetchedAt);
    expect(Date.parse(b.retryAt!) - clock.t).toBe(600_000);
    const n0 = calls.length;
    clock.t += BINANCE_CACHE_MS + 1; await svc.get();
    clock.t += BINANCE_CACHE_MS + 1; const still = await svc.get();
    expect(still.state).toBe('backoff');
    expect(calls.length).toBe(n0);
    ban = false; clock.t += 600_000;
    expect((await svc.get()).state).toBe('ok');
  });
  it('429 without Retry-After waits 5 minutes', async () => {
    const { svc, clock } = service({ routes: { '/api/v3/openOrders': { status: 429, body: { code: -1003 } } } });
    const v = await svc.get();
    expect(v.state).toBe('backoff');
    expect(Date.parse(v.retryAt!) - clock.t).toBe(5 * 60_000);
  });
  it('used weight over 1800 skips the next round (last values, no request)', async () => {
    const { svc, calls, clock } = service({ routes: { '/fapi/v1/openOrders': { body: [], headers: { 'x-mbx-used-weight-1m': '1850' } } } });
    const a = await svc.get();
    expect(a.usedWeight.futures).toBe(1850);
    const n0 = calls.length;
    clock.t += BINANCE_CACHE_MS + 1;
    const b = await svc.get();
    expect(b.skipped).toBe(true);
    expect(b.reason).toContain('건너뜀');
    expect(calls.length).toBe(n0);
    clock.t += BINANCE_CACHE_MS + 1;
    await svc.get();
    expect(calls.length).toBeGreaterThan(n0);
  });
  it('-1021 → syncs with /fapi/v1/time once and retries with the corrected timestamp', async () => {
    const skew = 4_000;
    const { svc, calls } = service({ routes: {
      '/fapi/v1/time': { body: { serverTime: BN_NOW + skew } },
      '/fapi/v3/account': (c) => (Number(c.url.searchParams.get('timestamp')) < BN_NOW + skew ? { status: 400, body: { code: -1021, msg: 'Timestamp for this request is outside of the recvWindow.' } } : { body: fAccount }),
    } });
    const v = await svc.get();
    expect(v.state).toBe('ok');
    expect(v.data?.futures?.balance).toBe(12656.2821);
    expect(paths(calls).filter((p) => p === '/fapi/v1/time')).toHaveLength(1);
  });
  it('-1021 that persists after the one correction is an error, not a loop', async () => {
    const { svc, calls } = service({ routes: { '/fapi/v3/account': { status: 400, body: { code: -1021 } } } });
    const v = await svc.get();
    expect(v.state).toBe('ok');
    expect(v.data?.partial.join(' ')).toContain('-1021');
    expect(paths(calls).filter((p) => p === '/fapi/v3/account')).toHaveLength(2);
  });
  it('the fills are skipped when the weight is already high', async () => {
    const { svc, calls } = service({ routes: { '/fapi/v3/positionRisk': { body: fPositions, headers: { 'x-mbx-used-weight-1m': '1900' } } } });
    const v = await svc.get();
    expect(paths(calls)).not.toContain('/fapi/v1/userTrades');
    expect(v.data?.partial.join(' ')).toContain('가중치');
  });
});

describe('normalisation', () => {
  it('strings → numbers', () => {
    expect([n('0.00100000'), n('-184.27'), n(''), n('abc'), n(null), n(3)]).toEqual([0.001, -184.27, null, null, null, 3]);
  });
  it('futures account', () => {
    expect(normFutures(fAccount)).toEqual({ balance: 12656.2821, unrealized: -184.2731, marginBalance: 12656.279, initialMargin: 1406.2147, maintMargin: 70.310735, available: 11250.0643, marginUsedPct: 11.11 });
  });
  it('positions: side, derived leverage, ROE, liquidation distance; flat rows dropped', () => {
    const ps = fPositions.map(normPosition).filter(Boolean);
    expect(ps.map((p) => p!.symbol)).toEqual(['BTCUSDT', 'SOLUSDT', 'XRPUSDT']);
    expect(ps[0]).toMatchObject({ side: 'long', qty: 0.12, entry: 76210.4, mark: 77257.6, liq: 41820.33, leverage: 10, leverageDerived: true, roePct: 13.55, liqDistPct: 45.87, marginType: 'cross' });
    expect(ps[1]).toMatchObject({ side: 'short', qty: 42, leverage: 20, liqDistPct: 8.24, roePct: -71.7 });
    expect(ps[2]).toMatchObject({ liq: null, liqDistPct: null, marginType: 'isolated' });
    expect(normPosition({ symbol: 'ETHUSDT', positionSide: 'SHORT', positionAmt: '1', leverage: '5', markPrice: '1', liquidationPrice: '2' })).toMatchObject({ side: 'short', leverage: 5, leverageDerived: false });
  });
  it('orders: filled %, stop price, reduce-only', () => {
    expect(normOrder({ symbol: 'ETHUSDT', side: 'BUY', type: 'LIMIT', price: '2880.00', origQty: '1.500', executedQty: '0.450', time: BN_NOW }, 'futures')).toMatchObject({ price: 2880, qty: 1.5, filled: 0.45, filledPct: 30, reduceOnly: false });
    expect(normOrder({ symbol: 'SOLUSDT', side: 'BUY', type: 'STOP_MARKET', price: '0', stopPrice: '198.50', origQty: '42', executedQty: '0', closePosition: true }, 'futures')).toMatchObject({ price: null, stopPrice: 198.5, reduceOnly: true, filledPct: 0 });
  });
  it('spot: stables summed 1:1, other coins as amounts only, zeros dropped', () => {
    const s = normSpot(sAccount)!;
    expect(s.stables.map((c) => c.asset)).toEqual(['USDT', 'FDUSD']);
    expect(s.stableTotal).toBeCloseTo(3870.44);
    expect(s.others.map((c) => [c.asset, c.total])).toEqual([['BNB', 1.20311], ['BTC', 0.0341]]);
  });
  it('the summary: futures wallet + spot stables, riskiest = nearest liquidation, nothing priced', async () => {
    const v = await bnView();
    expect(v.state).toBe('ok');
    const d = v.data!;
    expect(d.summary).toEqual({ totalUsdt: 16526.72, unrealized: -184.2731, marginUsedPct: 11.11, positions: 3, openOrders: 4, riskiest: { symbol: 'SOLUSDT', side: 'short', liqDistPct: 8.24 }, otherCoins: 2 });
    expect(d.positions[0]!.symbol).toBe('SOLUSDT');
    expect(d.orders.map((o) => o.market)).toEqual(['futures', 'futures', 'futures', 'spot']);
    expect(d.fills.length).toBe(4);
    expect(d.partial).toEqual([]);
  });
  it('a part that fails is listed, the rest still shows', async () => {
    const v = await bnView({ routes: { '/api/v3/account': { status: 500, body: null } } });
    expect(v.state).toBe('ok');
    expect(v.data!.spot).toBeNull();
    expect(v.data!.summary.totalUsdt).toBe(12656.28);
    expect(v.data!.partial).toEqual(['현물 잔고 · HTTP 500']);
  });
});

describe('scrubbing', () => {
  it('redact blanks the secrets, signatures, URLs and key-like runs', () => {
    const t = redact(`bad ${FAKE_KEY} https://fapi.binance.com/fapi/v3/account?timestamp=1&signature=abcdef sig=${'a'.repeat(64)} /home/max/x`, [FAKE_KEY, FAKE_SECRET]);
    expect(leak(t)).toEqual([]);
    expect(t).not.toContain('a'.repeat(64));
    expect(t).not.toContain('/home/max');
  });
  it('no answer, in any state, carries the key, the secret, a signature or a URL — even when Binance echoes them', async () => {
    const echo = { status: 400, body: { code: -1100, msg: `Illegal characters found in parameter 'signature'; legal range is '^[A-Fa-f0-9]{64}$'. url=https://fapi.binance.com/fapi/v3/account?signature=deadbeef key=${FAKE_KEY} secret=${FAKE_SECRET}` } };
    const states = await bnStates();
    const views = [
      ...Object.values(states),
      await bnView({ mode: 0o644 }),
      await bnView({ routes: { '/fapi/v3/account': echo, '/fapi/v3/positionRisk': echo, '/fapi/v1/openOrders': echo, '/api/v3/account': echo, '/api/v3/openOrders': echo } }),
      await bnView({ routes: { [BINANCE_PATHS.restrictions]: echo } }),
      await bnView({ routes: { '/fapi/v3/account': echo } }),
    ];
    for (const v of views) expect(leak(JSON.stringify(v))).toEqual([]);
    expect(views.at(-3)!.state).toBe('error');
  });
  it('a transport error (which may name the URL) becomes a short label', async () => {
    const http: BinanceHttp = async (url) => { throw new Error(`fetch failed ${url} ECONNRESET`); };
    const svc = createBinanceAccount({ http, creds: credsFs(), credsFile: '/x', credsPath: CREDS_PATH, now: () => BN_NOW });
    const v = await svc.get();
    expect(v.state).toBe('error');
    expect(leak(JSON.stringify(v))).toEqual([]);
  });
  it('the route: GET only, the answer passes the secret-name filter with its fields intact', async () => {
    const { svc } = service();
    const out = new PassThrough(); let head: { status: number; h: Record<string, string> } | null = null; let body = '';
    const res = Object.assign(out, { writeHead: (status: number, h: Record<string, string>) => { head = { status, h }; }, end: (b: string) => { body = b; } }) as unknown as ServerResponse;
    await serveBinance(svc, 'POST', res);
    expect(head!.status).toBe(405);
    await serveBinance(svc, 'GET', res);
    expect(head!.status).toBe(200);
    expect(head!.h['cache-control']).toBe('no-store');
    const j = JSON.parse(body);
    expect(j.state).toBe('ok');
    expect(j.data.futures.balance).toBe(12656.2821);
    expect(j.credsPath).toBe(CREDS_PATH);
    expect(leak(body)).toEqual([]);
  });
});

describe('NEXUS read key fallback', () => {
  it('uses NEXUS .env (BINANCE_SECRET_KEY) only when the own file is missing, and reads what it stat-ed', async () => {
    const files: Record<string, { mode: number; text: string }> = { '/h/arbitrage-nexus/.env': { mode: 0o600, text: 'BINANCE_API_KEY=nk\nBINANCE_SECRET_KEY=ns\nBINANCE_SPOT_SECRET_KEY=zz\n' } };
    const base: CredsFs = { stat: async (f) => (files[f] ? { mode: files[f]!.mode, isFile: true } : null), read: async (f) => files[f]?.text ?? null };
    const fx = fallbackCredsFs(base, '/h/.config/deck/binance-readonly.env', '/h/arbitrage-nexus/.env');
    expect(await loadCreds(fx, '/h/.config/deck/binance-readonly.env')).toEqual({ ok: true, creds: { apiKey: 'nk', apiSecret: 'ns' } });
    files['/h/.config/deck/binance-readonly.env'] = { mode: 0o600, text: 'BINANCE_API_KEY=ok\nBINANCE_API_SECRET=os\n' };
    expect(await loadCreds(fx, '/h/.config/deck/binance-readonly.env')).toEqual({ ok: true, creds: { apiKey: 'ok', apiSecret: 'os' } });
    files['/h/.config/deck/binance-readonly.env'] = { mode: 0o644, text: '' };
    expect((await loadCreds(fx, '/h/.config/deck/binance-readonly.env')).ok).toBe(false);
  });
  it('the first key and the first secret win, so a second pair never mixes with the first', () => {
    expect(parseCredsFile('BINANCE_API_KEY=a\nBINANCE_SECRET_KEY=s\nBINANCE_API_KEY=b\nBINANCE_API_SECRET=t\n')).toEqual({ apiKey: 'a', apiSecret: 's' });
  });
  it('the live read checks the opened file itself: group/other-readable reads nothing (temp dir only)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bn-creds-'));
    try {
      const f = path.join(dir, 'k.env');
      fs.writeFileSync(f, 'BINANCE_API_KEY=x\n', { mode: 0o600 });
      expect(await liveCredsFs.read(f)).toContain('BINANCE_API_KEY');
      fs.chmodSync(f, 0o644);
      expect(await liveCredsFs.read(f)).toBeNull();
      expect(await liveCredsFs.read(dir)).toBeNull();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('last good values across restarts, linux IP shared with the public pool', () => {
  const memStore = () => { let saved: AccountSaved | null = null; const store: AccountStore = { load: async () => saved, save: async (x) => { saved = JSON.parse(JSON.stringify(x)) as AccountSaved; } }; return { store, peek: () => saved }; };
  const mk = (o: { routes?: Parameters<typeof fakeHttp>[0]; clock: { t: number }; store: AccountStore; ip?: { noteLinux: (...a: unknown[]) => void; backoffOf: () => number }; later?: (fn: () => void, ms: number) => void }) => {
    const { http, calls } = fakeHttp(o.routes);
    const svc = createBinanceAccount({ http, creds: credsFs(), credsFile: '/x/binance-readonly.env', credsPath: CREDS_PATH, now: () => o.clock.t, store: o.store, ...(o.ip ? { ip: o.ip as never } : {}), later: o.later ?? (() => undefined) });
    return { svc, calls };
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('a restart during a ban shows the saved values with their time and makes no request until the ban ends', async () => {
    const clock = { t: BN_NOW };
    const mem = memStore();
    let ban = false;
    const routes = { '/fapi/v3/account': () => (ban ? { status: 418, headers: { 'Retry-After': '7200' }, body: { code: -1003 } } : { body: fAccount }) };
    const a = mk({ routes, clock, store: mem.store });
    const ok = await a.svc.get(); await flush();
    expect(mem.peek()?.data?.summary.totalUsdt).toBe(ok.data?.summary.totalUsdt);
    expect(JSON.stringify(mem.peek())).not.toContain(FAKE_KEY); expect(JSON.stringify(mem.peek())).not.toContain(FAKE_SECRET);
    ban = true; clock.t += BINANCE_CACHE_MS + 1;
    expect((await a.svc.get()).state).toBe('backoff'); await flush();
    // the server restarts: a fresh service, same store
    clock.t += 60_000;
    const b = mk({ routes, clock, store: mem.store });
    const v = await b.svc.get();
    expect(v.state).toBe('backoff'); expect(v.stale).toBe(true);
    expect(v.data?.summary.totalUsdt).toBe(ok.data?.summary.totalUsdt);
    expect(v.fetchedAt).toBe(ok.fetchedAt);
    expect(b.calls).toEqual([]);
  });
  it('another key never shows the saved values', async () => {
    const clock = { t: BN_NOW };
    const mem = memStore();
    await mk({ clock, store: mem.store }).svc.get(); await flush();
    mem.peek()!.kid = 'someoneelse0000';
    const { http } = fakeHttp({ '/fapi/v3/account': { status: 418, body: { code: -1003 } } });
    const svc = createBinanceAccount({ http, creds: credsFs(), credsFile: '/x', credsPath: CREDS_PATH, now: () => clock.t, store: mem.store, later: () => undefined });
    const v = await svc.get();
    expect(v.data).toBeNull();
  });
  it('the moment the ban ends one round runs by itself (Binance\'s "banned until" wins over Retry-After)', async () => {
    const clock = { t: BN_NOW };
    const mem = memStore();
    const timers: { fn: () => void; ms: number }[] = [];
    let ban = true;
    const until = BN_NOW + 2 * 3_600_000;
    const routes = { '/fapi/v3/account': () => (ban ? { status: 418, headers: { 'Retry-After': '60' }, body: { code: -1003, msg: `Way too many requests; IP(9.9.9.9) banned until ${until}.` } } : { body: fAccount }) };
    const { svc, calls } = mk({ routes, clock, store: mem.store, later: (fn, ms) => timers.push({ fn, ms }) });
    const v = await svc.get();
    expect(v.state).toBe('backoff');
    expect(Date.parse(v.retryAt!)).toBe(until + 5_000);
    expect(JSON.stringify(v)).not.toContain('9.9.9.9');
    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBe(until + 5_000 - clock.t + 2_000);
    ban = false; clock.t = until + 7_000;
    const n0 = calls.length;
    timers[0]!.fn(); await flush(); await flush(); await flush();
    expect(calls.length).toBeGreaterThan(n0);
    expect(svc.peek?.()?.state).toBe('ok');
  });
  it('fapi weights and limits are reported to the pool; a linux limit the pool saw holds the reads', async () => {
    const clock = { t: BN_NOW };
    const noted: unknown[][] = [];
    let poolBan = 0;
    const ip = { noteLinux: (...a: unknown[]) => { noted.push(a); }, backoffOf: () => poolBan };
    const { svc, calls } = mk({ clock, store: memStore().store, ip });
    await svc.get();
    expect(noted.some((a) => a[1] === 560)).toBe(true);
    expect(noted.every((a) => a[0] === 200)).toBe(true);
    poolBan = clock.t + 10 * 60_000; clock.t += BINANCE_CACHE_MS + 1;
    const n0 = calls.length;
    const v = await svc.get();
    expect(v.state).toBe('backoff'); expect(v.stale).toBe(true);
    expect(Date.parse(v.retryAt!)).toBe(poolBan);
    expect(calls.length).toBe(n0);
  });
});
