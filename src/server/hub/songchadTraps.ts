/**
 * 송차드 교육자료 「차트 함정」 탐지기 — 순수 함수, 가설 라벨, 표시 전용.
 *
 * 이 파일은 어떤 판정·주문·저장소에도 연결돼 있지 않다. 입력은 완성된 봉 배열(진행 중 봉은 `closed === false`로
 * 표시하면 맨 먼저 버린다), 출력은 `TrapHit[]` 뿐이다. 모든 히트는 `hypothesis: true` — 송차드의 휴리스틱이고
 * MSG의 비용·펀딩 포함 아웃오브샘플 백테스트를 통과한 적이 없다. 이평선·거래량 배수는 지연/보조 지표이며
 * 운전 메커니즘(호가 벽, 스윕 비용, 청산 클러스터, 고점 분산)을 대신하지 않는다. 임계값은 교육자료의 숫자를 그대로
 * 옮긴 것이고(20봉 평균 2배 등) 튜닝하지 않았다. 감시 유니버스 종목은 전부 같은 규칙으로 본다.
 */

export interface TrapCandle { t: number; o: number; h: number; l: number; c: number; v: number; closed?: boolean }

export type TrapId =
  | 'tail_at_high'        // 함정 1: 고점에서 나온 아래꼬리를 반등 신호로 읽음
  | 'hollow_new_high'     // 함정 3: 빈 신고가(거래량 줄어든 신고가)
  | 'blowoff_wick'        // 함정 3 보강: 신고가 + 거래량 폭발 + 긴 위꼬리
  | 'selling_pullback'    // 함정 4: 거래량이 늘며 내려오는 '눌림'
  | 'weak_breakout'       // 함정 5: 거래량 2배·몸통 마감 없이 구간 위로 잠깐 넘음
  | 'bounce_in_downtrend' // 함정 7: 역배열에서 이평선에 닿는 반등
  | 'late_cross';         // 함정 8: 급등 뒤에 뜬 골든크로스

export interface TrapHit {
  id: TrapId;
  /** 쉬운 한국어 이름 */
  label: string;
  /** 항상 true — 미검증 휴리스틱 */
  hypothesis: true;
  /** 근거 한 줄(숫자 포함) */
  evidence: string;
  /** 표시용 경고 문장. 주문·판정이 아님 */
  note: string;
  /** 가리키는 봉의 시각(ms) */
  at: number;
}

export const HYPOTHESIS_TAG = '가설 · 미검증';
export const VOL_AVG_N = 20;
export const BREAKOUT_VOL_MULT = 2;
export const BLOWOFF_VOL_MULT = 2;
export const NEW_HIGH_LOOKBACK = 20;
export const WICK_BODY_MULT = 2;
export const WICK_RANGE_FRAC = 0.5;
export const HIGH_ZONE_FRAC = 0.8;
export const LATE_CROSS_GAIN = 0.6;

/** 진행 중 봉을 버린다. `closed`가 없으면 완성 봉으로 본다(호출자 책임). */
export const closedOnly = (cs: readonly TrapCandle[]): TrapCandle[] => cs.filter((c) => c.closed !== false);

export function sma(xs: readonly number[], n: number, end = xs.length): number | null {
  if (n <= 0 || end < n) return null;
  let s = 0;
  for (let i = end - n; i < end; i++) s += xs[i]!;
  return s / n;
}

/** `idx`번째 봉의 거래량을 그 직전 `n`봉 평균으로 나눈 배수. 표본 부족이면 null. */
export function volMultiple(cs: readonly TrapCandle[], idx: number, n = VOL_AVG_N): number | null {
  if (idx < n) return null;
  const avg = sma(cs.map((c) => c.v), n, idx);
  return avg && avg > 0 ? cs[idx]!.v / avg : null;
}

const body = (c: TrapCandle) => Math.abs(c.c - c.o);
const range = (c: TrapCandle) => c.h - c.l;
const lowerWick = (c: TrapCandle) => Math.min(c.o, c.c) - c.l;
const upperWick = (c: TrapCandle) => c.h - Math.max(c.o, c.c);
const x = (n: number, d = 1) => n.toFixed(d);

/** 완성 봉 기준 직전 `lookback`봉의 최고가(마지막 봉 제외). */
function priorHigh(cs: readonly TrapCandle[], idx: number, lookback: number): { price: number; i: number } | null {
  if (idx < 1) return null;
  let best = -Infinity; let bi = -1;
  for (let i = Math.max(0, idx - lookback); i < idx; i++) if (cs[i]!.h > best) { best = cs[i]!.h; bi = i; }
  return bi < 0 ? null : { price: best, i: bi };
}

/** 함정 1 — 긴 아래꼬리가 최근 범위의 윗 20%(고점권)에서 나왔다: 반등 신호가 아니라 손바뀜일 수 있다. */
export function tailAtHigh(input: readonly TrapCandle[], lookback = 60): TrapHit | null {
  const cs = closedOnly(input);
  const i = cs.length - 1;
  if (i < 10) return null;
  const c = cs[i]!;
  if (!(range(c) > 0) || lowerWick(c) < WICK_BODY_MULT * Math.max(body(c), range(c) * 0.02)) return null;
  const win = cs.slice(Math.max(0, i - lookback), i + 1);
  const lo = Math.min(...win.map((k) => k.l)); const hi = Math.max(...win.map((k) => k.h));
  if (!(hi > lo)) return null;
  const pos = (c.c - lo) / (hi - lo);
  if (pos < HIGH_ZONE_FRAC) return null;
  return {
    id: 'tail_at_high', label: '고점에서 나온 아래꼬리', hypothesis: true, at: c.t,
    evidence: `최근 ${win.length}봉 범위의 ${x(pos * 100, 0)}% 위치, 아래꼬리가 몸통의 ${x(lowerWick(c) / Math.max(body(c), 1e-12), 1)}배`,
    note: '긴 아래꼬리는 하락 끝에서만 반등 후보입니다. 고점권이면 반등 신호로 읽지 말고 경계로 둡니다.',
  };
}

/** 함정 3 — 직전 고점보다 높은 고점인데 그 봉 거래량이 직전 고점 봉보다 적다. */
export function hollowNewHigh(input: readonly TrapCandle[], lookback = NEW_HIGH_LOOKBACK): TrapHit | null {
  const cs = closedOnly(input);
  const i = cs.length - 1;
  const ph = priorHigh(cs, i, lookback);
  if (!ph || i < 2) return null;
  const c = cs[i]!;
  if (!(c.h > ph.price)) return null;
  const prev = cs[ph.i]!;
  if (!(c.v < prev.v)) return null;
  return {
    id: 'hollow_new_high', label: '빈 신고가', hypothesis: true, at: c.t,
    evidence: `신고가 봉 거래량이 직전 고점 봉의 ${x((c.v / Math.max(prev.v, 1e-12)) * 100, 0)}%`,
    note: '가격은 올랐는데 따라온 거래가 줄었습니다. 마지막 상승일 수 있어 새로 따라 사지 않고 보유분은 줄이는 쪽을 검토합니다.',
  };
}

/** 함정 3 보강 — 신고가 + 거래량 20봉 평균 2배 이상 + 윗꼬리가 전체 길이의 절반 이상. */
export function blowoffWick(input: readonly TrapCandle[], lookback = NEW_HIGH_LOOKBACK): TrapHit | null {
  const cs = closedOnly(input);
  const i = cs.length - 1;
  const ph = priorHigh(cs, i, lookback);
  const m = volMultiple(cs, i);
  if (!ph || m === null) return null;
  const c = cs[i]!;
  if (!(c.h > ph.price) || m < BLOWOFF_VOL_MULT || !(range(c) > 0) || upperWick(c) / range(c) < WICK_RANGE_FRAC) return null;
  return {
    id: 'blowoff_wick', label: '고점 거래량 폭발 + 긴 위꼬리', hypothesis: true, at: c.t,
    evidence: `신고가, 거래량 ${x(m)}배, 윗꼬리가 봉 길이의 ${x((upperWick(c) / range(c)) * 100, 0)}%`,
    note: '많이 사들였는데 가격이 못 올랐다는 뜻이라 넘기는 쪽이 더 셌을 수 있습니다. 호가 벽·고점 분산과 같이 확인합니다.',
  };
}

/** 함정 4 — 20봉 평균선 근처까지 눌리는 음봉에 거래량이 직전보다 늘었다. 평균선은 우상향이어야 한다. */
export function sellingPullback(input: readonly TrapCandle[], maN = 20): TrapHit | null {
  const cs = closedOnly(input);
  const i = cs.length - 1;
  if (i < maN + 1) return null;
  const closes = cs.map((c) => c.c);
  const ma = sma(closes, maN); const maPrev = sma(closes, maN, closes.length - 3);
  if (ma === null || maPrev === null || !(ma > maPrev)) return null;
  const c = cs[i]!; const p = cs[i - 1]!;
  const near = Math.abs(c.l - ma) / ma <= 0.01 || (c.l <= ma && c.c >= ma * 0.99);
  const m = volMultiple(cs, i);
  if (!(c.c < c.o) || !near || !(c.v > p.v) || m === null || m < 1) return null;
  return {
    id: 'selling_pullback', label: '눌림이 아니라 매도', hypothesis: true, at: c.t,
    evidence: `평균선(${maN}) 우상향·접근, 음봉 거래량 ${x(m)}배(직전 봉보다 큼)`,
    note: '건강한 눌림은 거래량이 줄며 내려옵니다. 거래량이 실린 음봉이면 지지 확인 전까지 관망합니다.',
  };
}

/**
 * 함정 5 — 마지막 봉 종가가 구간 상단 위인데 (거래량 2배 미만 또는 윗꼬리가 몸통보다 김).
 * `zoneTop`은 호출자가 넘기는 근처 구간(매물대·박스) 상단 — 이 함수가 레벨을 찾지 않는다.
 */
export function weakBreakout(input: readonly TrapCandle[], zoneTop: number): TrapHit | null {
  const cs = closedOnly(input);
  const i = cs.length - 1;
  if (i < 1 || !(zoneTop > 0)) return null;
  const c = cs[i]!; const p = cs[i - 1]!;
  if (!(p.c <= zoneTop) || !(c.h > zoneTop)) return null;
  const m = volMultiple(cs, i);
  if (m === null) return null;
  const closedAbove = c.c > zoneTop && body(c) > upperWick(c);
  if (m >= BREAKOUT_VOL_MULT && closedAbove) return null;
  return {
    id: 'weak_breakout', label: '잠깐 넘은 것, 돌파 아님', hypothesis: true, at: c.t,
    evidence: `구간 상단 ${zoneTop} 위로 올라갔으나 거래량 ${x(m)}배, ${closedAbove ? '몸통 마감' : '몸통 마감 아님(위꼬리/상단 아래 종가)'}`,
    note: '돌파는 거래량 2배 이상과 구간 위 몸통 마감이 둘 다 필요합니다. 하나라도 빠지면 돌파로 부르지 않습니다.',
  };
}

/** 함정 7 — 단기(5)<중기(20)<장기(60) 역배열에서 가격이 20/60 평균선에 닿았다(고가가 선 이상). */
export function bounceInDowntrend(input: readonly TrapCandle[]): TrapHit | null {
  const cs = closedOnly(input);
  const closes = cs.map((c) => c.c);
  const s5 = sma(closes, 5); const s20 = sma(closes, 20); const s60 = sma(closes, 60);
  if (s5 === null || s20 === null || s60 === null || !(s5 < s20 && s20 < s60)) return null;
  const c = cs[cs.length - 1]!;
  const touched = c.h >= s20 ? 20 : c.h >= s60 ? 60 : 0;
  if (!touched || c.c > Math.max(s20, s60)) return null;
  return {
    id: 'bounce_in_downtrend', label: '역배열 반등은 천장', hypothesis: true, at: c.t,
    evidence: `5<20<60 역배열, 고가가 ${touched}봉 평균선에 닿고 종가는 그 아래`,
    note: '역배열에서는 선마다 본전 매물이 있습니다. 반등을 바닥으로 읽지 않고 배열 전환을 확인합니다.',
  };
}

/** 함정 8 — 단기(5)가 장기(20)를 막 상향 교차했는데, 최근 `lookback`봉 저점 대비 이미 60% 이상 올랐다. */
export function lateCross(input: readonly TrapCandle[], lookback = 60): TrapHit | null {
  const cs = closedOnly(input);
  const n = cs.length;
  if (n < 22) return null;
  const closes = cs.map((c) => c.c);
  const a = sma(closes, 5); const b = sma(closes, 20);
  const a0 = sma(closes, 5, n - 1); const b0 = sma(closes, 20, n - 1);
  if (a === null || b === null || a0 === null || b0 === null || !(a0 <= b0 && a > b)) return null;
  const win = cs.slice(Math.max(0, n - lookback));
  const lo = Math.min(...win.map((k) => k.l));
  const gain = lo > 0 ? cs[n - 1]!.c / lo - 1 : 0;
  if (gain < LATE_CROSS_GAIN) return null;
  return {
    id: 'late_cross', label: '급등 뒤의 골든크로스', hypothesis: true, at: cs[n - 1]!.t,
    evidence: `크로스 시점에 최근 ${win.length}봉 저점 대비 +${x(gain * 100, 0)}%`,
    note: '이평선 교차는 늦게 뜹니다. 이미 오른 뒤의 교차를 진입 신호로 쓰지 않고 방향 확인용으로만 둡니다.',
  };
}

export interface TrapOptions { zoneTop?: number | null }

/** 전체 탐지. 순서 고정. 어떤 히트도 판정·주문으로 이어지지 않는다. */
export function detectTraps(cs: readonly TrapCandle[], opt: TrapOptions = {}): TrapHit[] {
  const hits = [
    tailAtHigh(cs), hollowNewHigh(cs), blowoffWick(cs), sellingPullback(cs),
    opt.zoneTop ? weakBreakout(cs, opt.zoneTop) : null, bounceInDowntrend(cs), lateCross(cs),
  ];
  return hits.filter((h): h is TrapHit => h !== null);
}
