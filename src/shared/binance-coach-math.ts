/**
 * 내 바이낸스 · 코칭: pure arithmetic shared by the server (building a card) and the tests. No I/O, no randomness.
 *
 * Candles: only COMPLETED ones count — a candle is closed once `openTime + interval <= now`. ATR is Wilder's RMA of the
 * true range (same as coach_v1/indicators.py). Swing highs / lows are fractal pivots (n candles each side). The trend is
 * the last close against its 20- and 50-candle averages and the 50's slope — descriptive, 미검증.
 *
 * Responses are direction-aware and conditional: an invalidation level (closed-candle close beyond it), where it sits
 * against the liquidation price, profit-taking zones, risk-reduction options and 틀렸을 때 대안 — in words, never an action,
 * never a probability. Sizing appears only as a stated assumption (계좌 1% 리스크 가정) and only from a real reported equity.
 * When the mark has already crossed the invalidation the response describes the present state instead of a plan.
 */
import type { CoachLevel, CoachResponse, CoachTrend } from './binance-coach-types';

export interface Candle { t: number; o: number; h: number; l: number; c: number }

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Candles fully closed at `nowMs`: open + interval ≤ now. The forming candle never passes. */
export function closedCandles<T extends { t: number }>(candles: readonly T[], intervalMs: number, nowMs: number): T[] {
  return candles.filter((k) => k.t + intervalMs <= nowMs);
}

export function trueRange(prev: Candle | undefined, k: Candle): number {
  if (!prev) return k.h - k.l;
  return Math.max(k.h - k.l, Math.abs(k.h - prev.c), Math.abs(k.l - prev.c));
}

/** Wilder ATR(n) of the last candle; null when fewer than n + 1 candles. */
export function atr(candles: readonly Candle[], n = 14): number | null {
  if (candles.length < n + 1) return null;
  const tr = candles.map((k, i) => trueRange(candles[i - 1], k));
  let a = 0;
  for (let i = 1; i <= n; i++) a += tr[i]!;
  a /= n;
  for (let i = n + 1; i < tr.length; i++) a = (a * (n - 1) + tr[i]!) / n;
  return a;
}

/** Simple average of the last n closes ending at `end` (exclusive); null when not enough. */
export function sma(candles: readonly Candle[], n: number, end = candles.length): number | null {
  if (end < n || n <= 0) return null;
  let s = 0;
  for (let i = end - n; i < end; i++) s += candles[i]!.c;
  return s / n;
}

/** Fractal pivots: a high above the n highs on each side / a low below the n lows on each side. */
export function swingLevels(candles: readonly Candle[], n = 3): { highs: number[]; lows: number[] } {
  const highs: number[] = [], lows: number[] = [];
  for (let i = n; i < candles.length - n; i++) {
    const k = candles[i]!;
    let hi = true, lo = true;
    for (let j = i - n; j <= i + n && (hi || lo); j++) {
      if (j === i) continue;
      const o = candles[j]!;
      if (o.h >= k.h) hi = false;
      if (o.l <= k.l) lo = false;
    }
    if (hi) highs.push(k.h);
    if (lo) lows.push(k.l);
  }
  return { highs, lows };
}

/** Levels within `tol` of each other collapse to their mean (sorted ascending). */
export function clusterLevels(levels: readonly number[], tol: number): number[] {
  const s = [...levels].sort((a, b) => a - b);
  const out: number[] = [];
  let group: number[] = [];
  for (const v of s) {
    if (group.length && v - group[group.length - 1]! > tol) { out.push(group.reduce((a, b) => a + b, 0) / group.length); group = []; }
    group.push(v);
  }
  if (group.length) out.push(group.reduce((a, b) => a + b, 0) / group.length);
  return out;
}

/** Up to `max` support levels below `price` (nearest first) and resistance levels above it (nearest first). */
export function nearestLevels(price: number, lows: readonly number[], highs: readonly number[], max = 3): { supports: number[]; resistances: number[] } {
  const supports = [...lows, ...highs].filter((v) => v < price).sort((a, b) => b - a).slice(0, max);
  const resistances = [...highs, ...lows].filter((v) => v > price).sort((a, b) => a - b).slice(0, max);
  return { supports, resistances };
}

/** Last close vs SMA20 / SMA50 and the SMA50's slope over 10 candles. 'flat' when the signs disagree or the slope is tiny. */
export function trendOf(candles: readonly Candle[], atrValue: number | null): { trend: CoachTrend; basis: string; sma20: number | null; sma50: number | null } | null {
  const s20 = sma(candles, 20), s50 = sma(candles, 50), s50prev = sma(candles, 50, candles.length - 10);
  const last = candles[candles.length - 1]?.c;
  if (!fin(last) || s20 === null || s50 === null || s50prev === null) return null;
  const slope = s50 - s50prev;
  const flatBand = atrValue !== null ? 0.5 * atrValue : Math.abs(s50) * 0.002;
  const above = last > s20 && last > s50, below = last < s20 && last < s50;
  let trend: CoachTrend = 'flat';
  if (above && slope > flatBand) trend = 'up';
  else if (below && slope < -flatBand) trend = 'down';
  const basis = `종가 ${last > s20 ? '>' : '<'} 20봉 평균, ${last > s50 ? '>' : '<'} 50봉 평균 · 50봉 평균 10봉 기울기 ${slope >= 0 ? '+' : ''}${(slope / s50 * 100).toFixed(2)}%`;
  return { trend, basis, sma20: s20, sma50: s50 };
}

export const pctDist = (from: number, to: number): number => Math.abs(to - from) / from * 100;

export interface ResponseInput {
  side: 'long' | 'short';
  entry: number | null;
  mark: number | null;
  qty: number;
  liq: number | null;
  atr: number | null;
  support: CoachLevel | null;
  resistance: CoachLevel | null;
  /** Further levels (beyond the nearest) in the profit direction, nearest first. */
  farLevels: CoachLevel[];
  trend: CoachTrend | null;
  /** USDT-quoted notional (null → the contract is not USDT-quoted: no USDT loss / sizing figures). */
  notionalUsdt: number | null;
  /**
   * Real USDT equity the account view reported (선물 증거금 잔고 = 지갑 + 미실현), for the sizing assumption. null → the
   * sizing line is omitted with a reason — never a guess, never a default.
   */
  equityUsdt: number | null;
  /** Plain words for where `equityUsdt` came from (shown next to the figure). */
  equityBasis: string | null;
  /** Why the equity is not usable when it is null (account view stale / not reported …). */
  equityReason: string | null;
}

/** Buffer past a level before a close counts as invalidation, in ATR. */
export const INVALIDATION_BUFFER_ATR = 0.25;
/** Without a level: invalidation at this many ATR from the entry (coach_v1's default stop distance). */
export const INVALIDATION_FALLBACK_ATR = 1.5;
export const SIZING_RISK_PCT = 1;
/** The present-state sentence when the mark is already beyond the invalidation (never a plan). */
export const INVALIDATION_CROSSED_KO = '이미 무효화 선을 넘음 (지금 상태)';

const r2 = (v: number): number => Math.round(v * 100) / 100;

/**
 * The direction-aware conditional response. Pure; every sentence is conditional and names its basis.
 *
 * Long: the invalidation sits BELOW the mark and the liquidation (when reported) is checked against it from below —
 * "liquidation first" means liq is closer to the mark than the invalidation. Short: mirrored (invalidation above, liq above).
 * When the mark has already crossed the invalidation (incl. the entry ± 1.5 ATR fallback) the response is a present
 * state ('이미 무효화 선을 넘음'), with no targets, no sizing and no distance-to-a-future-line.
 */
export function buildResponse(i: ResponseInput): CoachResponse {
  const long = i.side === 'long';
  const sgn = long ? 1 : -1;
  const warnings: string[] = [];
  const out: CoachResponse = { state: 'none', invalidation: null, invalidationBasis: null, invalidationDistPct: null, invalidationDistAtr: null, liqBeforeInvalidation: null, lossAtInvalidationUsdt: null, sizing: null, sizingReason: null, takeProfits: [], riskReduction: [], ifWrong: [], warnings };
  const mark = fin(i.mark) && i.mark > 0 ? i.mark : null;
  const entry = fin(i.entry) && i.entry > 0 ? i.entry : mark;
  if (mark === null || entry === null) { warnings.push('마크·진입 가격이 없어 조건부 대응을 계산하지 않음'); out.sizingReason = '마크·진입 가격 없음'; return out; }
  if (i.atr === null) { warnings.push('완성봉이 부족하거나 오래돼 ATR 을 계산하지 못함 · 무효화·목표 구간·사이징 없음'); }

  // invalidation: beyond the nearest level against the position (plus a buffer), else a fixed ATR distance from the entry
  const against = long ? i.support : i.resistance;
  let inval: number | null = null, basis: string | null = null;
  if (i.atr !== null) {
    if (against) {
      inval = against.price - sgn * INVALIDATION_BUFFER_ATR * i.atr;
      basis = `${long ? '지지' : '저항'} ${against.basis} ${long ? '아래' : '위'} ${INVALIDATION_BUFFER_ATR} ATR 를 4h 완성봉 종가가 ${long ? '밑돌면' : '넘으면'}`;
    } else {
      inval = entry - sgn * INVALIDATION_FALLBACK_ATR * i.atr;
      basis = `가까운 ${long ? '지지' : '저항'} 없음 → 진입가에서 ${INVALIDATION_FALLBACK_ATR} ATR ${long ? '아래' : '위'}를 4h 완성봉 종가가 ${long ? '밑돌면' : '넘으면'} (대체 기준)`;
    }
  }
  out.invalidation = inval;
  out.invalidationBasis = basis;
  if (inval === null) { out.sizingReason = '무효화 선이 없어 리스크 거리를 잴 수 없음'; }

  // the mark already beyond the invalidation: a present state, not a plan (long: mark ≤ inval; short: mark ≥ inval)
  const ahead = inval !== null ? sgn * (mark - inval) : null; // > 0 = the line is still ahead of the mark
  if (inval !== null && ahead !== null && ahead <= 0) {
    out.state = 'crossed';
    const beyondPct = r2(pctDist(mark, inval));
    warnings.unshift(`${INVALIDATION_CROSSED_KO} · 무효화 선 ${fmtPx(inval)} ${long ? '아래' : '위'}에 마크 ${fmtPx(mark)} (${beyondPct}% 너머) · 포지션 근거는 이미 깨진 상태 · 아래 수치는 계획이 아니라 현재 상태`);
    out.sizingReason = `${INVALIDATION_CROSSED_KO} · 가정 사이징은 선이 앞에 있을 때만 의미 있음`;
    if (fin(i.liq) && i.liq > 0 && sgn * (mark - i.liq) > 0 && pctDist(mark, i.liq) < 10) warnings.push(`청산가까지 ${r2(pctDist(mark, i.liq))}% · 4h ATR ${i.atr !== null ? r2(Math.abs(mark - i.liq) / i.atr) : '—'}배 거리`);
    out.riskReduction = [
      '무효화 선을 이미 넘은 상태라 "선에 닿으면" 식의 계획은 성립하지 않음 · 유지·축소·정리 중 무엇이든 새 판단으로 다뤄야 함',
      ...(i.trend && ((long && i.trend === 'down') || (!long && i.trend === 'up')) ? [`4h 추세(${i.trend === 'up' ? '상승' : '하락'})도 포지션 방향과 반대 (미검증)`] : []),
    ];
    out.ifWrong = [
      `원래 근거(${long ? '지지' : '저항'} 유지)는 4h 완성봉 기준으로 이미 끝난 것으로 볼 수 있음 · 지금부터는 "틀렸을 때"가 아니라 "틀린 뒤" 의 판단`,
      '반대 방향으로 바로 뒤집는 것은 근거가 없음 (coach_v1 홀드아웃: 손절 후 반대 진입 기대값 음수, 참고용·미검증) · 관망이 기본 선택지',
      ...(against ? [`근거가 되살아나는 조건: 가격이 ${fmtPx(against.price)} 를 ${long ? '되찾고' : '다시 밑돌고'} 4h 완성봉으로 확인될 때 (그 전까지는 과거 레벨)`] : []),
    ];
    return out;
  }
  if (inval !== null && ahead !== null) {
    out.state = 'planned';
    out.invalidationDistPct = r2(pctDist(mark, inval));
    out.invalidationDistAtr = i.atr !== null ? r2(Math.abs(mark - inval) / i.atr) : null;
    // incremental downside from the MARK (what is still at risk), not the loss measured from the entry
    if (i.notionalUsdt !== null && i.qty > 0) out.lossAtInvalidationUsdt = r2(ahead * i.qty);
  }

  // liquidation vs invalidation ordering (long: liq below mark, short: liq above mark; "first" = closer to the mark than the line)
  if (fin(i.liq) && i.liq > 0) {
    const liqDist = sgn * (mark - i.liq);
    if (inval !== null && ahead !== null) {
      out.liqBeforeInvalidation = liqDist <= ahead;
      if (out.liqBeforeInvalidation) warnings.push(`청산가 ${fmtPx(i.liq)} 가 무효화 지점 ${fmtPx(inval)} 보다 가깝다 · 근거가 틀리기 전에 청산이 먼저 올 수 있는 구조`);
    }
    if (liqDist > 0 && pctDist(mark, i.liq) < 10) warnings.push(`청산가까지 ${r2(pctDist(mark, i.liq))}% · 4h ATR ${i.atr !== null ? r2(Math.abs(mark - i.liq) / i.atr) : '—'}배 거리`);
  }

  // sizing as an assumption only: real reported USDT equity × 1% ÷ (mark → invalidation per unit), USDT-quoted contracts only
  if (inval !== null && ahead !== null && ahead > 0) {
    if (i.notionalUsdt === null) out.sizingReason = 'USDT 마켓이 아니라 USDT 리스크 금액을 계산하지 않음';
    else if (!(fin(i.equityUsdt) && i.equityUsdt > 0)) out.sizingReason = i.equityReason ?? '계정 화면에 사용할 수 있는 선물 자산 값이 없음';
    else if (!(i.qty > 0)) out.sizingReason = '수량 0';
    else {
      const perUnit = ahead; // mark → invalidation, per coin
      const risk = i.equityUsdt * SIZING_RISK_PCT / 100;
      const allowedQty = risk / perUnit;
      out.sizing = { assumptionPct: SIZING_RISK_PCT, balanceUsdt: r2(i.equityUsdt), balanceBasis: i.equityBasis ?? '선물 증거금 잔고', riskUsdt: r2(risk), perUnitUsdt: perUnit, allowedQty: Number(allowedQty.toPrecision(4)), currentQty: i.qty, multiple: r2(i.qty / allowedQty) };
    }
  }

  // profit-taking zones: the nearest level in the direction, then the next, with ATR fallbacks
  if (i.atr !== null) {
    const withLevel = long ? i.resistance : i.support;
    const tps: { price: number; basis: string }[] = [];
    if (withLevel) tps.push({ price: withLevel.price, basis: `${long ? '저항' : '지지'} ${withLevel.basis}` });
    for (const l of i.farLevels) if (tps.length < 2 && sgn * (l.price - mark) > 0) tps.push({ price: l.price, basis: `${long ? '저항' : '지지'} ${l.basis}` });
    // fallbacks sit beyond whatever came before them, so the zones stay in order (nearest first)
    while (tps.length < 2) {
      const from = tps.length ? tps[tps.length - 1]!.price : mark;
      tps.push({ price: from + sgn * 1.5 * i.atr, basis: `${tps.length ? '앞 구간' : '마크'}에서 1.5 ATR 더 (4h, 대체 기준)` });
    }
    out.takeProfits = tps.filter((t) => sgn * (t.price - mark) > 0).map((t) => ({ price: t.price, basis: t.basis, gainPct: r2(pctDist(mark, t.price)) }));
  }

  // risk-reduction options (conditional sentences, not instructions)
  const rr: string[] = [];
  if (out.sizing && out.sizing.multiple > 1) rr.push(`계좌 ${SIZING_RISK_PCT}% 리스크 가정이면 허용 수량은 약 ${fmtQty(out.sizing.allowedQty)} · 지금 수량은 그 ${out.sizing.multiple}배`);
  if (out.liqBeforeInvalidation) rr.push('청산가가 무효화 지점보다 가까우니, 증거금 추가나 수량 축소 없이는 근거대로 버티기 어려운 구조');
  if (out.takeProfits[0]) rr.push(`첫 목표 구간 ${fmtPx(out.takeProfits[0].price)} (+${out.takeProfits[0].gainPct}%) 에 닿으면 일부 정리로 리스크를 줄일 수 있음 (선택지)`);
  if (i.trend && ((long && i.trend === 'down') || (!long && i.trend === 'up'))) rr.push(`4h 추세(${i.trend === 'up' ? '상승' : '하락'})가 포지션 방향과 반대 · 추세 역행 포지션은 보통 더 작은 크기로 다룸 (일반 원칙, 미검증)`);
  if (!rr.length) rr.push('지금 수치만으로는 특별히 줄일 이유가 드러나지 않음 · 무효화 지점은 계속 확인');
  out.riskReduction = rr;

  // if wrong
  const iw: string[] = [];
  if (inval !== null) iw.push(`4h 완성봉 종가가 ${fmtPx(inval)} 를 ${long ? '밑돌면' : '넘으면'} 이 포지션의 근거는 끝난 것으로 보고, 그 뒤는 새 판단`);
  iw.push(`반대 방향으로 바로 뒤집는 것은 근거가 없음 (coach_v1 홀드아웃: 손절 후 반대 진입 기대값 음수, 참고용·미검증) · 관망이 기본 선택지`);
  if (against) iw.push(`다시 볼 조건: 가격이 ${fmtPx(against.price)} 를 ${long ? '되찾고' : '다시 밑돌고'} 4h 완성봉으로 확인될 때`);
  out.ifWrong = iw;
  return out;
}

export function fmtPx(v: number): string {
  const a = Math.abs(v);
  const d = a >= 1000 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 5 : 7;
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
export const fmtQty = (v: number): string => v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 2 : 4 });

/** This position's share of the gross USDT notional, %. */
export function sharePct(notionalUsdt: number | null, gross: number | null): number | null {
  if (notionalUsdt === null || gross === null || gross <= 0) return null;
  return r2(notionalUsdt / gross * 100);
}
