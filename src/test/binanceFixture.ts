/**
 * 내 바이낸스 fixtures: raw Binance bodies as the API sends them (numbers as strings), a fake transport that records
 * every call, and the four page states built through the real service. No network, no real key file.
 */
import type { BinanceAccountView } from '../shared/binance-types';
import { createBinanceAccount, type BinanceHttp, type BinanceHttpResponse, type CredsFs } from '../server/hub/binanceAccount';

export const BN_NOW = Date.parse('2026-11-08T03:00:00Z');
/** Fake but key-shaped (64 chars), so the redaction is tested on the real shape. */
export const FAKE_KEY = 'vmPUZE6mv9SD5VNHk4HlWFsOr6aKE2zvsw0MuIgwCIPy6utIco14y7Ju91duEh8A';
export const FAKE_SECRET = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';
export const CREDS_TEXT = `# read-only\nBINANCE_API_KEY=${FAKE_KEY}\nBINANCE_API_SECRET="${FAKE_SECRET}"\n`;

export const restrictionsReadOnly = { ipRestrict: true, createTime: 1_700_000_000_000, enableReading: true, enableWithdrawals: false, enableInternalTransfer: false, permitsUniversalTransfer: false, enableVanillaOptions: false, enableFutures: false, enableMargin: false, enableSpotAndMarginTrading: false, enablePortfolioMarginTrading: false, enableFixApiTrade: false, enableFixReadOnly: false };

export const fAccount = {
  totalInitialMargin: '1406.21470000', totalMaintMargin: '70.31073500', totalWalletBalance: '12656.28210000', totalUnrealizedProfit: '-184.27310000',
  totalMarginBalance: '12656.27900000', totalPositionInitialMargin: '1406.21470000', totalOpenOrderInitialMargin: '0.00000000', totalCrossWalletBalance: '12656.28210000',
  totalCrossUnPnl: '-184.27310000', availableBalance: '11250.06430000', maxWithdrawAmount: '11250.06430000',
  assets: [{ asset: 'USDT', walletBalance: '12656.28210000', unrealizedProfit: '-184.27310000' }], positions: [],
};

export const fPositions = [
  { symbol: 'BTCUSDT', positionSide: 'BOTH', positionAmt: '0.120', entryPrice: '76210.4', breakEvenPrice: '76248.5', markPrice: '77257.6', unRealizedProfit: '125.66400000', liquidationPrice: '41820.33', isolatedMargin: '0', notional: '9270.91200000', marginAsset: 'USDT', isolatedWallet: '0', initialMargin: '927.09120000', maintMargin: '37.08364800', positionInitialMargin: '927.09120000', openOrderInitialMargin: '0', adl: 1, bidNotional: '0', askNotional: '0', updateTime: BN_NOW - 3 * 3_600_000 },
  { symbol: 'SOLUSDT', positionSide: 'BOTH', positionAmt: '-42', entryPrice: '182.35', breakEvenPrice: '182.28', markPrice: '189.13', unRealizedProfit: '-284.76000000', liquidationPrice: '204.71', isolatedMargin: '0', notional: '-7943.46000000', marginAsset: 'USDT', isolatedWallet: '0', initialMargin: '397.17300000', maintMargin: '39.71730000', positionInitialMargin: '397.17300000', openOrderInitialMargin: '0', adl: 3, bidNotional: '0', askNotional: '0', updateTime: BN_NOW - 40 * 60_000 },
  { symbol: 'XRPUSDT', positionSide: 'BOTH', positionAmt: '1500', entryPrice: '1.2903', breakEvenPrice: '1.2908', markPrice: '1.2819', unRealizedProfit: '-12.60000000', liquidationPrice: '0', isolatedMargin: '38.42', notional: '1922.85000000', marginAsset: 'USDT', isolatedWallet: '51.02', initialMargin: '96.14250000', maintMargin: '9.61425000', positionInitialMargin: '96.14250000', openOrderInitialMargin: '0', adl: 0, bidNotional: '0', askNotional: '0', updateTime: BN_NOW - 26 * 3_600_000 },
  // flat rows come back too (positionRisk lists symbols with config); they are dropped
  { symbol: 'ETHUSDT', positionSide: 'BOTH', positionAmt: '0.000', entryPrice: '0.0', markPrice: '2950.10', unRealizedProfit: '0.00000000', liquidationPrice: '0', notional: '0', initialMargin: '0', positionInitialMargin: '0', updateTime: 0 },
];

export const fOrders = [
  { orderId: 8389765519, symbol: 'BTCUSDT', status: 'NEW', clientOrderId: 'web_tp1', price: '82000', avgPrice: '0', origQty: '0.060', executedQty: '0', cumQuote: '0', timeInForce: 'GTC', type: 'LIMIT', reduceOnly: true, closePosition: false, side: 'SELL', positionSide: 'BOTH', stopPrice: '0', origType: 'LIMIT', time: BN_NOW - 2 * 3_600_000, updateTime: BN_NOW - 2 * 3_600_000 },
  { orderId: 8389765520, symbol: 'SOLUSDT', status: 'NEW', clientOrderId: 'web_sl', price: '0', avgPrice: '0', origQty: '42', executedQty: '0', cumQuote: '0', timeInForce: 'GTE_GTC', type: 'STOP_MARKET', reduceOnly: true, closePosition: true, side: 'BUY', positionSide: 'BOTH', stopPrice: '198.50', origType: 'STOP_MARKET', time: BN_NOW - 35 * 60_000, updateTime: BN_NOW - 35 * 60_000 },
  { orderId: 8389765521, symbol: 'ETHUSDT', status: 'PARTIALLY_FILLED', clientOrderId: 'web_bid', price: '2880.00', avgPrice: '2880.00', origQty: '1.500', executedQty: '0.450', cumQuote: '1296', timeInForce: 'GTC', type: 'LIMIT', reduceOnly: false, closePosition: false, side: 'BUY', positionSide: 'BOTH', stopPrice: '0', origType: 'LIMIT', time: BN_NOW - 5 * 3_600_000, updateTime: BN_NOW - 4 * 3_600_000 },
];

export const sAccount = {
  makerCommission: 10, takerCommission: 10, canTrade: false, canWithdraw: false, canDeposit: true, accountType: 'SPOT', updateTime: BN_NOW - 60_000,
  balances: [
    { asset: 'USDT', free: '3120.44000000', locked: '500.00000000' },
    { asset: 'FDUSD', free: '250.00000000', locked: '0.00000000' },
    { asset: 'BTC', free: '0.03410000', locked: '0.00000000' },
    { asset: 'BNB', free: '1.20311000', locked: '0.00000000' },
    { asset: 'DOGE', free: '0.00000000', locked: '0.00000000' },
  ],
  permissions: ['SPOT'],
};

export const sOrders = [
  { symbol: 'BTCUSDT', orderId: 51233, clientOrderId: 'web_dca', price: '70000.00000000', origQty: '0.00714000', executedQty: '0.00000000', cummulativeQuoteQty: '0', status: 'NEW', timeInForce: 'GTC', type: 'LIMIT', side: 'BUY', stopPrice: '0.00000000', time: BN_NOW - 30 * 3_600_000, updateTime: BN_NOW - 30 * 3_600_000 },
];

const trade = (symbol: string, i: number, side: string, price: string, qty: string, pnl: string, ago: number) => ({ buyer: side === 'BUY', commission: '0.18', commissionAsset: 'USDT', id: 9000 + i, maker: i % 2 === 0, orderId: 7000 + i, price, qty, quoteQty: '0', realizedPnl: pnl, side, positionSide: 'BOTH', symbol, time: BN_NOW - ago });
export const fTrades: Record<string, unknown[]> = {
  BTCUSDT: [trade('BTCUSDT', 1, 'BUY', '76210.4', '0.120', '0', 3 * 3_600_000), trade('BTCUSDT', 2, 'SELL', '77890.0', '0.050', '41.32', 26 * 3_600_000)],
  SOLUSDT: [trade('SOLUSDT', 3, 'SELL', '182.35', '42', '0', 40 * 60_000)],
  XRPUSDT: [trade('XRPUSDT', 4, 'BUY', '1.2903', '1500', '0', 26 * 3_600_000)],
};

export interface FakeCall { url: URL; headers: Record<string, string> }
export interface FakeRoute { status?: number; body?: unknown; headers?: Record<string, string> }
/** Path → answer (or a function of the call). Unknown paths answer 404. Every call is recorded. */
export function fakeHttp(routes: Record<string, FakeRoute | ((c: FakeCall) => FakeRoute)> = {}): { http: BinanceHttp; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const base: Record<string, FakeRoute | ((c: FakeCall) => FakeRoute)> = {
    '/sapi/v1/account/apiRestrictions': { body: restrictionsReadOnly },
    '/fapi/v3/account': { body: fAccount, headers: { 'x-mbx-used-weight-1m': '560' } },
    '/fapi/v3/positionRisk': { body: fPositions, headers: { 'x-mbx-used-weight-1m': '565' } },
    '/fapi/v1/openOrders': { body: fOrders, headers: { 'x-mbx-used-weight-1m': '605' } },
    '/fapi/v1/userTrades': (c) => ({ body: fTrades[c.url.searchParams.get('symbol') ?? ''] ?? [], headers: { 'x-mbx-used-weight-1m': '610' } }),
    '/fapi/v1/time': { body: { serverTime: BN_NOW } },
    '/api/v3/account': { body: sAccount, headers: { 'x-mbx-used-weight-1m': '20' } },
    '/api/v3/openOrders': { body: sOrders, headers: { 'x-mbx-used-weight-1m': '100' } },
    ...routes,
  };
  const http: BinanceHttp = async (url, headers) => {
    const c = { url: new URL(url), headers };
    calls.push(c);
    const r0 = base[c.url.pathname];
    const r = typeof r0 === 'function' ? r0(c) : r0 ?? { status: 404, body: { code: -1, msg: 'not found' } };
    const h = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const res: BinanceHttpResponse = { status: r.status ?? 200, header: (name) => h[name.toLowerCase()] ?? null, body: r.body ?? null };
    return res;
  };
  return { http, calls };
}

export const credsFs = (o: { mode?: number; text?: string | null } = {}): CredsFs => ({
  stat: async () => (o.text === null ? null : { mode: o.mode ?? 0o600, isFile: true }),
  read: async () => (o.text === undefined ? CREDS_TEXT : o.text),
});

export const CREDS_PATH = '~/.config/msg/binance-readonly.env';

/** One answer from the real service with the given transport / file. */
export async function bnView(o: { routes?: Parameters<typeof fakeHttp>[0]; mode?: number; text?: string | null; now?: number } = {}): Promise<BinanceAccountView> {
  const { http } = fakeHttp(o.routes);
  const svc = createBinanceAccount({ http, creds: credsFs(o), credsFile: '/x/binance-readonly.env', credsPath: CREDS_PATH, now: () => o.now ?? BN_NOW });
  return svc.get();
}

/** The four page states: 정상 / 키 없음 / 읽기 전용 아님 / 일시 차단 (last values from 7 minutes ago). */
export async function bnStates(): Promise<Record<'ok' | 'nokey' | 'notro' | 'blocked', BinanceAccountView>> {
  const ok = await bnView();
  const nokey = await bnView({ text: null });
  const notro = await bnView({ routes: { '/sapi/v1/account/apiRestrictions': { body: { ...restrictionsReadOnly, ipRestrict: false, enableSpotAndMarginTrading: true, enableFutures: true } } } });
  // blocked: a good round, then 418 seven minutes later
  let t = BN_NOW - 7 * 60_000;
  let banned = false;
  const ban = (): FakeRoute => (banned ? { status: 418, body: { code: -1003, msg: 'Way too many requests; IP banned until 1762571400000.' }, headers: { 'retry-after': '1380' } } : { body: fAccount });
  const { http } = fakeHttp({ '/fapi/v3/account': ban });
  const svc = createBinanceAccount({ http, creds: credsFs(), credsFile: '/x/binance-readonly.env', credsPath: CREDS_PATH, now: () => t });
  await svc.get();
  banned = true; t = BN_NOW;
  const blocked = await svc.get();
  return { ok, nokey, notro, blocked };
}
