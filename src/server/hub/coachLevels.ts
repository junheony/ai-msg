/**
 * Trend / support / resistance / ATR for the 코칭 card, from COMPLETED 4h candles of the public klines endpoint MSG's
 * replay trainer already uses (replay/market.ts: Binance futures, Bybit when Binance refuses, 5-minute cache, no keys).
 * The forming candle is dropped before anything is computed. The 트레이딩룸 SR snapshot (hub/sr.ts) adds its zones for
 * the symbol when it has them — but only a FRESH snapshot (≤ 24 h old) joins the action levels; an older one is shown as
 * '오래된 과거 레벨 (참고만, 계산 제외)' with its date and never reaches invalidation / targets / sizing. Candles whose
 * last completed bar is more than 2 bars old are stale too: then nothing actionable is computed at all.
 * Everything is descriptive and 미검증.
 */
import { CANDLE_STALE_BARS, SR_FRESH_MS, type CoachLevel, type CoachLevels } from '../../shared/binance-coach-types';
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
  trend: null, trendBasis: null, sma20: null, sma50: null, support: null, resistance: null, supports: [], resistances: [], srZones: [], srSnapshotAt: null, srStale: false, srReference: [], candlesStale: false, validation: '미검증',
});

/** MM-DD in KST for the SR label. */
const kstDate = (iso: string | null): string => {
  if (!iso) return '';
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${get('month')}-${get('day')}`;
};

export const SR_STALE_KO = '오래된 과거 레벨 (참고만, 계산 제외)';

/** Age of the snapshot in ms (Infinity when undated / unparseable): undated is treated as stale, never as fresh. */
export function srAgeMs(snapshotAt: string | null | undefined, nowMs: number): number {
  if (!snapshotAt) return Infinity;
  const t = Date.parse(snapshotAt);
  return Number.isFinite(t) ? nowMs - t : Infinity;
}

/**
 * The snapshot's zones as labelled levels, split by freshness: fresh (≤ SR_FRESH_MS) → action levels; stale → reference
 * only, labelled '오래된 과거 레벨 (참고만, 계산 제외)' with the snapshot date.
 */
export function srLevelsOf(sr: SrInput | null, nowMs: number): { stale: boolean; action: CoachLevel[]; reference: CoachLevel[] } {
  if (!sr || !sr.zones.length) return { stale: false, action: [], reference: [] };
  const stale = srAgeMs(sr.snapshotAt, nowMs) > SR_FRESH_MS;
  const date = kstDate(sr.snapshotAt);
  const levels: CoachLevel[] = sr.zones.map((z) => ({
    price: (z.low + z.high) / 2,
    basis: stale
      ? `${SR_STALE_KO} · 트레이딩룸 SR ${z.side === 'support' ? '지지' : '저항'} tier ${z.tier}${date ? ` · ${date} 스냅샷` : ' · 날짜 없음'}`
      : `트레이딩룸 SR 구간 ${z.side === 'support' ? '지지' : '저항'} tier ${z.tier}${date ? ` (${date} 스냅샷)` : ''}`,
    source: 'sr_snapshot' as const,
  }));
  return stale ? { stale, action: [], reference: levels } : { stale, action: levels, reference: [] };
}

/** Pure: candles (any state) + now → levels from the completed ones only. */
export function levelsFrom(candles: readonly ReplayCandle[], candleSource: string, nowMs: number, sr: SrInput | null): CoachLevels {
  const closed: Candle[] = closedCandles(candles, COACH_TF_MS, nowMs).map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c }));
  const srZones = (sr?.zones ?? []).map((z) => ({ side: z.side, low: z.low, high: z.high, tier: z.tier }));
  const srl = srLevelsOf(sr, nowMs);
  const srPart = { srZones, srSnapshotAt: sr?.snapshotAt ?? null, srStale: srl.stale, srReference: srl.reference };
  if (closed.length < MIN_CLOSED) return { ...none(`완성봉 ${closed.length}개 · 최소 ${MIN_CLOSED}개 필요`), candleSource, closedCandles: closed.length, ...srPart };
  const last = closed[closed.length - 1]!;
  // the last completed candle must be recent: its close + CANDLE_STALE_BARS bars ≥ now, else the series is stale and nothing actionable is computed
  const lastCloseMs = last.t + COACH_TF_MS;
  if (nowMs - lastCloseMs > CANDLE_STALE_BARS * COACH_TF_MS) {
    const hours = Math.round((nowMs - lastCloseMs) / 3_600_000);
    return { ...none(`마지막 완성봉이 ${hours}시간 전 (${CANDLE_STALE_BARS}봉 넘게 지남) · 오래된 캔들로는 무효화·목표·사이징을 계산하지 않음`), candleSource, lastClosedAt: new Date(last.t).toISOString(), closedCandles: closed.length, lastClose: last.c, candlesStale: true, ...srPart };
  }
  const a = atr(closed, 14);
  const tr = trendOf(closed, a);
  const window = closed.slice(-PIVOT_WINDOW);
  const sw = swingLevels(window, PIVOT_N);
  const tol = a !== null ? a * 0.5 : last.c * 0.003;
  const pivotLows = clusterLevels(sw.lows, tol), pivotHighs = clusterLevels(sw.highs, tol);
  const near = nearestLevels(last.c, pivotLows, pivotHighs, 3);
  const mk = (p: number, kind: 'low' | 'high'): CoachLevel => ({ price: p, basis: `4h 스윙 ${kind === 'low' ? '저점' : '고점'} (완성봉 ${PIVOT_WINDOW}개, 좌우 ${PIVOT_N}봉)`, source: 'klines' });
  // nearest first; up to 3 swing pivots plus the FRESH SR snapshot's zones on that side (a second, independent source); stale zones stay in srReference
  const supports = [...near.supports.map((p) => mk(p, 'low')), ...srl.action.filter((l) => l.price < last.c)].sort((x, y) => y.price - x.price).slice(0, 5);
  const resistances = [...near.resistances.map((p) => mk(p, 'high')), ...srl.action.filter((l) => l.price > last.c)].sort((x, y) => x.price - y.price).slice(0, 5);
  return {
    status: 'ok', reason: null, timeframe: COACH_TF, candleSource, lastClosedAt: new Date(last.t).toISOString(), closedCandles: closed.length, lastClose: last.c,
    atr: a, atrPct: a !== null ? Math.round(a / last.c * 10000) / 100 : null,
    trend: tr?.trend ?? null, trendBasis: tr?.basis ?? null, sma20: tr?.sma20 ?? null, sma50: tr?.sma50 ?? null,
    support: supports[0] ?? null, resistance: resistances[0] ?? null, supports, resistances, ...srPart, candlesStale: false, validation: '미검증',
  };
}

/** Loads the symbol's 4h candles (futures market) and builds the levels; any failure → unavailable with the reason. */
export async function loadLevels(src: CandleSource, symbol: string, nowMs: number, sr: SrInput | null): Promise<CoachLevels> {
  const srl = srLevelsOf(sr, nowMs);
  const srPart = { srZones: (sr?.zones ?? []).map((z) => ({ side: z.side, low: z.low, high: z.high, tier: z.tier })), srSnapshotAt: sr?.snapshotAt ?? null, srStale: srl.stale, srReference: srl.reference };
  if (!SYMBOL_RE.test(symbol)) return { ...none('공개 캔들을 조회할 수 없는 심볼 형식 (USDⓈ-M 선물만)'), ...srPart };
  try {
    const k = await src.klines(new URLSearchParams({ market: 'futures', symbol, interval: COACH_TF, limit: String(COACH_KLINES_LIMIT) }));
    return levelsFrom(k.candles, k.source, nowMs, sr);
  } catch (err) {
    return { ...none(`공개 캔들 조회 실패 · ${errorText(err)}`), ...srPart };
  }
}
