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
}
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
}
export interface FlowSnapshot {
  at: number;
  /** Same value `GET /api/hub/ctl/state` hands out; the page sends it back on a config change. */ csrf: string;
  config: FlowConfig;
  symbols: FlowSymbolView[];
  /** Which egress host carries the streams, e.g. `AWS`. */ egress: string | null;
}
