/** 실시간 플로우 감시 — the shapes `GET /api/hub/flow` sends and the page reads. USDT unless a field says otherwise. */
export interface FlowSymbolCfg {
  /** `ARIAUSDT` — a USDⓈ-M perpetual. */
  symbol: string;
  /** Levels above the price the owner wants to see broken; crossing one upward is a 돌파. */
  up: number[];
  /** Levels below the price; crossing one downward is an 이탈. */
  down: number[];
  /** |5분 순매수| at or above this raises a flow event. */
  flowThreshold: number;
  /** Optional trade plan the owner typed in: 1.5R / 2R / 3R targets are measured from these. Long when entry > stop, short when entry < stop. */
  entry?: number; stop?: number;
}
/** Symbols streamed live at once (two sockets each). The picker searches the whole universe; going past this swaps out the least recently viewed one. */
export const FLOW_MAX_SYMBOLS = 6;
export interface FlowConfig { v: 1; symbols: FlowSymbolCfg[] }

export interface FlowWindowView { buy: number; sell: number; net: number }
export interface FlowDepthBand {
  /** 0.01 / 0.02 / 0.05 */ pct: number;
  /** Resting notional (USDT) within the band. */ bid: number; ask: number;
  /** Same, in coins. */ bidQty: number; askQty: number;
  /** The book we hold ends inside the band, so the sums are a floor. */ truncated: boolean;
}
export type FlowEventKind = 'breakout' | 'breakdown' | 'flow-buy' | 'flow-sell';
export interface FlowEvent {
  at: number; kind: FlowEventKind; symbol: string;
  /** The level crossed (breakout/breakdown) or the threshold (flow). */ level: number;
  /** The price at that moment; for flow events also the 5분 net. */ price: number; net: number | null;
}
export interface FlowHeat { key: 'oi' | 'funding' | 'depth'; label: string }
export type FlowFeed = 'ws' | 'poll' | 'connecting' | 'down';

/* ───────── v2: 운전 흔적 · 목표가 ───────── */
export type OiPriceKind = 'short-cover' | 'new-long' | 'new-short' | 'long-liq' | 'flat';
export interface FlowOiPriceRow {
  window: '5m' | '15m' | '1h';
  /** Minutes actually spanned (the OI history is 5-minute grained, so it can be a little longer than the label). */ spanMin: number | null;
  price: number | null; oi: number | null; kind: OiPriceKind | null;
}
export type SpotFlag = 'spot-led' | 'futures-only' | 'both' | 'quiet' | 'n/a';
export interface FlowSpotView {
  /** `ok` = spot klines read; `none` = Binance has no spot market for it; `loading` / `error` = not read yet / failing. */
  state: 'ok' | 'none' | 'loading' | 'error';
  spotSymbol: string | null;
  fut: { m5: FlowWindowView; m15: FlowWindowView };
  spot: { m5: FlowWindowView; m15: FlowWindowView } | null;
  flag: SpotFlag;
  /** Binance Alpha has no keyless public path through the egress pool, so it is always n/a. */ alpha: 'n/a';
}
export interface FlowWall {
  side: 'bid' | 'ask'; price: number; notional: number;
  /** Signed fraction from the current price (bids negative, asks positive). */ dist: number;
  ageMs: number; refills: number; state: 'new' | 'steady' | 'refilled';
}
export type FlowWallEventKind = 'appear' | 'pull' | 'refill' | 'eaten';
export interface FlowWallEvent {
  at: number; kind: FlowWallEventKind; side: 'bid' | 'ask'; price: number; notional: number;
  /** pull only: gone within 90 s of showing up and the price never reached it. */ spoof: boolean;
  /** refill only: how many times this price has come back. */ refills: number;
}
export interface FlowLargeTrade { at: number; price: number; quote: number; side: 'buy' | 'sell'; nearHigh: boolean; nearLow: boolean }
export interface FlowLargeWindow { buy: number; sell: number; buyCount: number; sellCount: number; sellNearHigh: number; buyNearLow: number }
export interface FlowLargeView {
  /** Adaptive size cut (USDT): the 99th percentile of the symbol's own recent trades; null while the sample is thin. */ threshold: number | null;
  sample: number; m5: FlowLargeWindow; m15: FlowLargeWindow; recent: FlowLargeTrade[];
}
export interface FlowFundingView {
  rate: number | null; /** (mark − index) / index */ premium: number | null;
  side: 'long' | 'short' | null; stalled: boolean; priceChg1h: number | null;
}
export interface FlowTargetLevel {
  id: string; price: number; lo: number; hi: number; kind: 'swing' | 'hvn' | 'r'; side: 'up' | 'down'; label: string;
}
export interface FlowWeakSignal { key: 'net' | 'oi' | 'large'; label: string; on: boolean }
export interface FlowTargetsView {
  /** Last ≤96 hourly candles [t, o, h, l, c]. */ candles: [number, number, number, number, number][];
  /** Last ≤192 (2 days) 15-minute candles, same shape: the chart's default view is the last 12 h of these. Absent = hourly only. */ candles15?: [number, number, number, number, number][];
  /** Last ≤288 5-minute and ≤300 1-minute candles, same shape (the chart's 5m / 1m views). Absent = not read yet. */ candles5?: [number, number, number, number, number][]; candles1?: [number, number, number, number, number][];
  levels: FlowTargetLevel[];
  plan: { dir: 'long' | 'short'; entry: number; stop: number; risk: number; r: { mult: number; price: number }[] } | null;
  weakness: { dir: 'long' | 'short'; score: number; active: boolean; signals: FlowWeakSignal[] };
  /** Partial-profit zone suggested while the flow is weakening. */ zone: { lo: number; hi: number } | null;
  asOf: number | null;
}
/* ───────── v3: 운전 뷰 — 전부 「추정」 ───────── */
/** Every number in the driver view is an estimate from what the book / OI / tape show; this label travels with it. */
export const DRIVER_LABEL = '추정' as const;
export interface FlowSweepStep {
  key: 'p2' | 'p5' | 'level';
  /** `+2%` · `+5%` · `저항 0.2843` */ label: string; price: number; /** Signed fraction from the current price. */ dist: number;
  /** USDT of market orders needed to take the visible book to `price`; a floor when `truncated`. */ cost: number | null; truncated: boolean;
  /** Minutes to get there at the last 5분 / 15분 taker pace in this direction; null = no pressure that way (or no cost). */
  minutes: { m5: number | null; m15: number | null };
}
export interface FlowSweepSide {
  side: 'buy' | 'sell';
  /** USDT per minute of taker net in this direction over the last 5분 / 15분 (0 when the flow runs the other way). */
  pace: { m5: number; m15: number };
  steps: FlowSweepStep[];
}
export interface FlowLiqCluster { side: 'short' | 'long'; price: number; lo: number; hi: number; dist: number; notional: number }
export interface FlowLiqView { shorts: FlowLiqCluster[]; longs: FlowLiqCluster[]; basis: string }
export type DistributionLevel = 'low' | 'watch' | 'high' | 'unknown';
export interface FlowDistributionView {
  /** 0–100; null while neither input is readable. */ score: number | null; level: DistributionLevel;
  /** 0–1 each: large sells near the local high (share of large flow) and OI drop from its recent peak. */
  parts: { largeSell: number | null; oiDrop: number | null };
}
export interface FlowDriverView {
  label: typeof DRIVER_LABEL;
  sweep: { up: FlowSweepSide; down: FlowSweepSide } | null;
  liq: FlowLiqView | null;
  distribution: FlowDistributionView;
}

export interface FlowUniverseView { at: number | null; symbols: { symbol: string; vol24: number | null }[] }

export interface FlowSymbolView {
  symbol: string; cfg: FlowSymbolCfg;
  price: number | null; priceAt: number | null; mark: number | null;
  windows: { m1: FlowWindowView; m5: FlowWindowView; h1: FlowWindowView } | null;
  /** When live trade counting began (ms); before the first hour the 1시간 window leans on 1m candles. */
  liveSince: number | null;
  oi: { value: number | null; change1h: number | null; change24h: number | null };
  funding: { rate: number | null; nextAt: number | null };
  depth: FlowDepthBand[] | null; depthAt: number | null;
  /** Last ≤60 one-minute closes, oldest first. */ spark: number[];
  heat: FlowHeat[];
  events: FlowEvent[];
  feed: FlowFeed; feedNote: string | null;
  oiPrice: FlowOiPriceRow[];
  spotFlow: FlowSpotView;
  walls: FlowWall[]; wallEvents: FlowWallEvent[];
  large: FlowLargeView;
  fundingView: FlowFundingView;
  targets: FlowTargetsView;
  driver: FlowDriverView;
}
export interface FlowSnapshot {
  at: number;
  /** Same value `GET /api/hub/ctl/state` hands out; the page sends it back on a config change. */ csrf: string;
  config: FlowConfig;
  symbols: FlowSymbolView[];
  /** Which egress host carries the streams, e.g. `AWS`. */ egress: string | null;
  /** Frozen proposals from `predictions.jsonl` (absent on an older server). Expired ones are filtered by the page. */ proposals?: FlowProposal[];
}

/** One frozen proposal line of `predictions.jsonl` (the owner's fields; `entry`/`stop`/`t1`/`t2` are absent for a range call). */
export interface FlowProposal {
  id: string; symbol: string; side: 'long' | 'short' | 'range'; type: string;
  entry: number | null; stop: number | null; t1: number | null; t2: number | null;
  /** Range call: the box and its pivot. */ box: { lo: number; hi: number; pivot: number | null } | null;
  /** ms epoch; null = no expiry given. */ validUntil: number | null; status: string; created: number | null;
}
