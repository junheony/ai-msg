/**
 * Trend / support / resistance / ATR for the 코칭 card, from COMPLETED 4h candles of the public klines endpoint MSG's
 * replay trainer already uses (replay/market.ts: Binance futures, Bybit when Binance refuses, 5-minute cache, no keys).
 * The forming candle is dropped before anything is computed. The 트레이딩룸 SR snapshot (hub/sr.ts) adds its zones for
 * the symbol when it has them. Everything is descriptive and 미검증.
 */
import type { CoachLevel, CoachLevels } from '../../shared/binance-coach-types';
import { atr, clusterLevels, closedCandles, nearestLevels, swingLevels, trendOf, type Candle } from '../../shared/binance-coach-math';
import type { ReplayCandle, ReplayKlines } from '../../shared/replay-types';
import type { SrRange } from '../../shared/sr-types';
import { errorText } from './shared';

export const COACH_TF = '4h' as const;
export const COACH_TF_MS = 4 * 3_600_000;
/** 220 candles ≈ 37 days: enough for SMA50 + slope and ~120 candles of pivots. */
export const COACH_KLINES_LIMIT = 220;
export const PIVOT_WINDOW = 120;
export const PIVOT_N = 3;
export const MIN_CLOSED = 60;
const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;

export interface CandleSource { klines(p: URLSearchParams): Promise<ReplayKlines> }

export interface SrInput { zones: SrRange[]; snapshotAt: string | null }

const none = (reason: string): CoachLevels => ({
  status: 'unavailable', reason, timeframe: COACH_TF, candleSource: null, lastClosedAt: null, closedCandles: 0, lastClose: null, atr: null, atrPct: null,
  trend: null, trendBasis: null, sma20: null, sma50: null, support: null, resistance: null, supports: [], resistances: [], srZones: [], srSnapshotAt: null, validation: '미검증',
});

/** MM-DD in KST for the SR label. */
const kstDate = (iso: string | null): string => {
  if (!iso) return '';
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${get('month')}-${get('day')}`;
};

/** Pure: candles (any state) + now → levels from the completed ones only. */
export function levelsFrom(candles: readonly ReplayCandle[], candleSource: string, nowMs: number, sr: SrInput | null): CoachLevels {
  const closed: Candle[] = closedCandles(candles, COACH_TF_MS, nowMs).map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c }));
  const srZones = (sr?.zones ?? []).map((z) => ({ side: z.side, low: z.low, high: z.high, tier: z.tier }));
  if (closed.length < MIN_CLOSED) return { ...none(`완성봉 ${closed.length}개 · 최소 ${MIN_CLOSED}개 필요`), candleSource, closedCandles: closed.length, srZones, srSnapshotAt: sr?.snapshotAt ?? null };
  const last = closed[closed.length - 1]!;
  const a = atr(closed, 14);
  const tr = trendOf(closed, a);
  const window = closed.slice(-PIVOT_WINDOW);
  const sw = swingLevels(window, PIVOT_N);
  const tol = a !== null ? a * 0.5 : last.c * 0.003;
  const pivotLows = clusterLevels(sw.lows, tol), pivotHighs = clusterLevels(sw.highs, tol);
  const near = nearestLevels(last.c, pivotLows, pivotHighs, 3);
  const date = kstDate(sr?.snapshotAt ?? null);
  const srLevels: CoachLevel[] = (sr?.zones ?? []).map((z) => ({ price: (z.low + z.high) / 2, basis: `트레이딩룸 SR 구간 ${z.side === 'support' ? '지지' : '저항'} tier ${z.tier}${date ? ` (${date} 스냅샷)` : ''}`, source: 'sr_snapshot' as const }));
  const mk = (p: number, kind: 'low' | 'high'): CoachLevel => ({ price: p, basis: `4h 스윙 ${kind === 'low' ? '저점' : '고점'} (완성봉 ${PIVOT_WINDOW}개, 좌우 ${PIVOT_N}봉)`, source: 'klines' });
  // nearest first; up to 3 swing pivots plus the SR snapshot's zones on that side (the snapshot is a second, independent source)
  const supports = [...near.supports.map((p) => mk(p, 'low')), ...srLevels.filter((l) => l.price < last.c)].sort((x, y) => y.price - x.price).slice(0, 5);
  const resistances = [...near.resistances.map((p) => mk(p, 'high')), ...srLevels.filter((l) => l.price > last.c)].sort((x, y) => x.price - y.price).slice(0, 5);
  return {
    status: 'ok', reason: null, timeframe: COACH_TF, candleSource, lastClosedAt: new Date(last.t).toISOString(), closedCandles: closed.length, lastClose: last.c,
    atr: a, atrPct: a !== null ? Math.round(a / last.c * 10000) / 100 : null,
    trend: tr?.trend ?? null, trendBasis: tr?.basis ?? null, sma20: tr?.sma20 ?? null, sma50: tr?.sma50 ?? null,
    support: supports[0] ?? null, resistance: resistances[0] ?? null, supports, resistances, srZones, srSnapshotAt: sr?.snapshotAt ?? null, validation: '미검증',
  };
}

/** Loads the symbol's 4h candles (futures market) and builds the levels; any failure → unavailable with the reason. */
export async function loadLevels(src: CandleSource, symbol: string, nowMs: number, sr: SrInput | null): Promise<CoachLevels> {
  if (!SYMBOL_RE.test(symbol)) return { ...none('공개 캔들을 조회할 수 없는 심볼 형식 (USDⓈ-M 선물만)'), srZones: (sr?.zones ?? []).map((z) => ({ side: z.side, low: z.low, high: z.high, tier: z.tier })), srSnapshotAt: sr?.snapshotAt ?? null };
  try {
    const k = await src.klines(new URLSearchParams({ market: 'futures', symbol, interval: COACH_TF, limit: String(COACH_KLINES_LIMIT) }));
    return levelsFrom(k.candles, k.source, nowMs, sr);
  } catch (err) {
    return { ...none(`공개 캔들 조회 실패 · ${errorText(err)}`), srZones: (sr?.zones ?? []).map((z) => ({ side: z.side, low: z.low, high: z.high, tier: z.tier })), srSnapshotAt: sr?.snapshotAt ?? null };
  }
}
