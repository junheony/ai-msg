/**
 * 타점 frozen setups — the shapes the server's freeze store (hub/entryPlan.ts) and the 타점 view share. A setup is frozen
 * once per symbol + direction + zone: its levels and R never follow the live price again; only a trigger, an
 * invalidation or the expiry ends or advances it.
 */
export type FrozenDir = 'LONG' | 'SHORT';
export type FrozenTrigger = 'zone_touch' | 'close_reclaim' | 'close_rejection';
export type FrozenStatus = 'pending' | 'triggered' | 'invalidated' | 'expired' | 'stopped' | 'target' | 'zone_gone';

export interface FrozenSetup {
  key: string; sym: string; dir: FrozenDir; zoneId: string;
  /** Base timeframe of the levels. */ tf: '4h';
  /** Epoch ms the setup was frozen. */ createdAt: number;
  /** Close time (ms) of the last closed base-TF bar when frozen — the signal bar. */ signalBarClose: number;
  triggerType: FrozenTrigger; triggerPrice: number;
  /** Validity window: N base-TF bars after the signal bar, ending at `expiresAt` (ms). */ expiryBars: number; expiresAt: number;
  /** One base-TF close beyond this level kills the setup. */ invalidation: { side: 'close_below' | 'close_above'; level: number };
  entry: number; sl: number; t1: number; t2: number | null; R1: number; R2: number | null; warn: string[]; atr: number;
  status: FrozenStatus; statusAt: number; t1Hit: boolean;
  /** The last closed base-TF bar this record has been advanced through. */ checkedTo: number;
}

/** What the view gets on a scenario that is frozen: the record minus what the scenario already repeats. */
export type FrozenMeta = Pick<FrozenSetup, 'key' | 'zoneId' | 'tf' | 'createdAt' | 'signalBarClose' | 'triggerType' | 'triggerPrice' | 'expiryBars' | 'expiresAt' | 'invalidation' | 'status' | 'statusAt' | 't1Hit'>;

export interface EntryUniverseCounts { total: number; crime: number; crimeEligible: number; base: number; scanned: number }

/** `GET /api/hub/entry/cycle?symbol=` — the coin's last big pump-and-top cycle on 4h, or why there is none. */
export interface CycleLevel { kind: 'poc' | 'vah' | 'val' | 'hvn' | 'top'; price: number; lo: number; hi: number; share: number }
export interface CycleProfile {
  symbol: string; from: number; to: number; topAt: number; topPrice: number; bars: number; pumpLow: number;
  poc: number; vah: number; val: number; levels: CycleLevel[]; computedAt: number;
}
export type CycleResponse = { symbol: string; cycle: CycleProfile | null; reason?: string };
