/** 분봉 거래량 급증(1m·5m) 감지 — 순수 함수. 서버 스캐너와 백테스트(scripts/crime/minute-vol-backtest.ts)가 같은 함수를 쓴다. */
export type MvFrame = '1m' | '5m';
/** [openTime ms, open, high, low, close, quoteVolume] — 닫힌 봉만 넣는다. */
export type MvBar = readonly [number, number, number, number, number, number];
export interface MvRule {
  /** 직전 baseBars 봉 거래대금 중앙값 대비 배수. */ mult: number;
  /** 신호 봉 최소 거래대금(USDT). */ minQuote: number;
  /** 연속으로 조건을 만족해야 하는 봉 수(마지막 닫힌 봉에서 끝나야 함). */ consec: number;
  /** 봉 수익률(종가/시가-1) 하한 — 오르는 급증만. */ minRet: number;
  /** 중앙값을 구하는 직전 봉 수. */ baseBars: number;
  /** 같은 종목 재신호 금지(봉 수). */ cooldownBars: number;
}
export const FRAME_MS: Record<MvFrame, number> = { '1m': 60_000, '5m': 300_000 };
export const median = (v: readonly number[]): number => { const s = [...v].sort((a, b) => a - b), n = s.length; return n === 0 ? 0 : n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2; };
/** 인덱스 i 의 봉이 규칙을 만족하나(i 까지의 데이터만 쓴다). 만족하면 {x: 배수}, 아니면 null. */
export function hitAt(bars: readonly MvBar[], i: number, r: MvRule): { x: number } | null {
  if (i - (r.consec - 1) < r.baseBars * 0.6) return null;
  let minX = Infinity;
  for (let k = 0; k < r.consec; k++) {
    const j = i - k, b = bars[j]!, base = bars.slice(Math.max(0, j - r.baseBars), j).map((x) => x[5]);
    if (base.length < r.baseBars * 0.6) return null;
    const med = median(base);
    if (!(med > 0) || !(b[1] > 0)) return null;
    const x = b[5] / med;
    if (x < r.mult || b[5] < r.minQuote || b[4] / b[1] - 1 < r.minRet) return null;
    minX = Math.min(minX, x);
  }
  return { x: Math.round(minX * 10) / 10 };
}
/** 마지막 닫힌 봉만 본다(실시간 스캐너). */
export const detectLast = (bars: readonly MvBar[], r: MvRule): { x: number } | null => (bars.length ? hitAt(bars, bars.length - 1, r) : null);
/** 전 구간 신호 인덱스(백테스트): 종목별 쿨다운 적용. */
export function signalIndexes(bars: readonly MvBar[], r: MvRule): number[] {
  const out: number[] = []; let last = -Infinity;
  for (let i = 0; i < bars.length; i++) if (i - last >= r.cooldownBars && hitAt(bars, i, r)) { out.push(i); last = i; }
  return out;
}
/** 적중: 진입(신호 봉 다음 봉 종가 — 감지 지연 1봉 가정) 이후 horizon 봉 안 최고가 ≥ 진입 × (1+target). */
export function scoreSignal(bars: readonly MvBar[], i: number, horizon: number, target: number): { hit: boolean; maxRet: number; endRet: number } | null {
  const e = bars[i + 1]?.[4];
  if (e === undefined || bars[i + 1 + horizon] === undefined) return null;
  let mx = -Infinity;
  for (let j = i + 2; j <= i + 1 + horizon; j++) mx = Math.max(mx, bars[j]![2]);
  const endRet = bars[i + 1 + horizon]![4] / e - 1, maxRet = mx / e - 1;
  return { hit: maxRet >= target, maxRet, endRet };
}
