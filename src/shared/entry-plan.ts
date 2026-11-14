/**
 * 타점 frozen setups — the shapes the server's freeze store (hub/entryPlan.ts) and the 타점 view share. A setup is frozen
 * once per symbol + direction + zone: its levels and R never follow the live price again; only a trigger, an
 * invalidation or the expiry ends or advances it.
 */
import type { FrozenAudit } from './paperbook';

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
export type FrozenMeta = Pick<FrozenSetup, 'key' | 'zoneId' | 'tf' | 'createdAt' | 'signalBarClose' | 'triggerType' | 'triggerPrice' | 'expiryBars' | 'expiresAt' | 'invalidation' | 'status' | 'statusAt' | 't1Hit'> & {
  /** The 모의장부 v2 re-check (real fill price, net R from it, 소급 의심); absent until it has run. */ audit?: FrozenAudit;
};

export interface EntryUniverseCounts { total: number; crime: number; crimeEligible: number; base: number; scanned: number }

/** `GET /api/hub/entry/cycle?symbol=` — the coin's last big pump-and-top cycle on 4h, or why there is none. */
export interface CycleLevel { kind: 'poc' | 'vah' | 'val' | 'hvn' | 'top'; price: number; lo: number; hi: number; share: number }
export interface CycleProfile {
  symbol: string; from: number; to: number; topAt: number; topPrice: number; bars: number; pumpLow: number;
  poc: number; vah: number; val: number; levels: CycleLevel[]; computedAt: number;
}
export type CycleResponse = { symbol: string; cycle: CycleProfile | null; reason?: string };

/* ───────── cost model + grade (one rule for the server's freeze gate and the view's 조건 충족) ───────── */

/**
 * The lab 타점 page's cost numbers (its inline script: FEE 0.0005, SLIP 0.0003): taker fee and slippage on each side —
 * the exit pays slippage too (a stop is a market order; 2026-11-15 fix, the lab page charged the entry only). Funding is
 * not knowable before the trade: the 모의장부 v2 charges it on the realized result (hub/cardEval.ts).
 */
export const ENTRY_COST = { fee: 0.0005, slip: 0.0003 } as const;
export const DEFAULT_MIN_R = 2;

/** Target distance over stop distance, sign by direction; null when the stop sits on the entry. */
export function grossR(dir: FrozenDir, entry: number, sl: number, target: number): number | null {
  const risk = Math.abs(entry - sl);
  if (!(risk > 0) || !Number.isFinite(target)) return null;
  return (dir === 'LONG' ? target - entry : entry - target) / risk;
}
/** `grossR` minus the cost model's drag, in R: (entry + target) × (fee + slip) / stop distance. */
export function netR(dir: FrozenDir, entry: number, sl: number, target: number, cost: { fee: number; slip: number } = ENTRY_COST): number | null {
  const g = grossR(dir, entry, sl, target);
  if (g === null) return null;
  return g - ((entry + target) * (cost.fee + cost.slip)) / Math.abs(entry - sl);
}

/**
 * 조건 충족 = the R the card shows — 1차 목표, after costs — at or above `minR`. The finder's own `ok` is max(R1, R2) ≥ 2
 * before costs, so a 0.99R first target passed on the strength of a far second one (audit X3); MSG never trusts it.
 */
export const passesMinR = (s: { dir: FrozenDir; entry: number; sl: number; t1: number }, minR: number = DEFAULT_MIN_R): boolean => (netR(s.dir, s.entry, s.sl, s.t1) ?? -Infinity) >= minR;
