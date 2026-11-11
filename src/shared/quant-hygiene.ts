/**
 * 백테스트·자기개선 루프용 순수 가드 — I/O 없음. 승격 기준은 엄격하게 두고 약화하지 않는다.
 * 비용·슬리피지 수치는 전부 추정이며, 호출부는 "추정"과 표본 수를 함께 표시해야 한다.
 */

export type Side = 'buy' | 'sell';
export type Level = [px: number, usd: number];

// ───── 1. 슬리피지·비용 ─────

/** 호가 깊이로 못 채울 때 최악 레벨 슬립에 곱하는 보수 계수(추정). */
export const SHORTFALL_MULT = 1.5;
/** 깊이 데이터가 없을 때 기본 슬리피지 bps(추정). */
export const BASE_SLIP_BPS = 15;
export const MAX_SLIP_BPS = 200;

export interface SlipResult { slipBps: number; filledUsd: number; shortfall: boolean; estimated: boolean }

/** levels = 매수면 asks, 매도면 bids. [가격, 그 호가의 USD 깊이]. 체결 평균가 대비 mid 괴리를 bps 로. */
export function depthSlippage(levels: Level[], side: Side, notionalUsd: number, mid: number): SlipResult {
  const lv = levels.filter(l => l[0] > 0 && l[1] > 0).sort((a, b) => side === 'buy' ? a[0] - b[0] : b[0] - a[0]);
  if (lv.length === 0 || !(mid > 0)) return { slipBps: conservativeSlipBps(notionalUsd).slipBps, filledUsd: 0, shortfall: true, estimated: true };
  const slipOf = (px: number) => (side === 'buy' ? px - mid : mid - px) / mid * 1e4;
  let left = notionalUsd, filled = 0, qty = 0, worst = 0;
  for (const [px, usd] of lv) {
    if (left <= 0) break;
    const take = Math.min(left, usd);
    filled += take; qty += take / px; left -= take;
    worst = Math.max(worst, slipOf(px));
  }
  if (left > 1e-9) return { slipBps: Math.max(0, worst) * SHORTFALL_MULT, filledUsd: filled, shortfall: true, estimated: true };
  return { slipBps: Math.max(0, slipOf(filled / qty)), filledUsd: filled, shortfall: false, estimated: false };
}

/** 왕복 비용 bps = 2*수수료 + 진입 슬립 + 청산 슬립. */
export function totalCost(feeBpsPerSide: number, entrySlipBps: number, exitSlipBps: number): number {
  return 2 * feeBpsPerSide + entrySlipBps + exitSlipBps;
}

/** 깊이 데이터가 없을 때 쓰는 보수적 값(추정): 15bps + 크기항. adv(일평균 거래대금 USD) 있으면 100*sqrt(notional/adv), 없으면 5*log10(notional/1e4). 호출부는 추정 표시 + 표본 수 보고. */
export function conservativeSlipBps(notionalUsd: number, adv?: number | null): { slipBps: number; estimated: true } {
  const size = adv != null && adv > 0
    ? 100 * Math.sqrt(Math.max(0, notionalUsd) / adv)
    : 5 * Math.log10(Math.max(1, notionalUsd / 1e4));
  return { slipBps: Math.min(MAX_SLIP_BPS, BASE_SLIP_BPS + size), estimated: true };
}

// ───── 2. BTC 국면 ─────

export type Regime = 'trend' | 'range' | 'unknown';
export const REGIME_N = 20;
/** 효율비(순변화/경로길이) 하한(추정). */
export const REGIME_ER_MIN = 0.35;
/** 순변화 절대값 하한 %(추정). */
export const REGIME_MOVE_MIN_PCT = 5;

/** 마지막 N+1개 종가로 판정. 효율비>=0.35 이고 |순변화|>=5% 면 추세, 아니면 횡보. 종가 N+1개 미만이면 unknown. */
export function btcRegime(closes: number[], opts: { n?: number; erMin?: number; moveMinPct?: number } = {}): Regime {
  const n = opts.n ?? REGIME_N, erMin = opts.erMin ?? REGIME_ER_MIN, mv = opts.moveMinPct ?? REGIME_MOVE_MIN_PCT;
  if (closes.length < n + 1) return 'unknown';
  const w = closes.slice(-(n + 1));
  const w0 = w[0]!, wn = w[n]!;
  if (!(w0 > 0)) return 'unknown';
  let path = 0;
  for (let i = 1; i < w.length; i++) path += Math.abs(w[i]! - w[i - 1]!);
  const net = wn - w0;
  const er = path > 0 ? Math.abs(net) / path : 0;
  return er >= erMin && Math.abs(net / w0) * 100 >= mv ? 'trend' : 'range';
}

export interface RTrade { t: number; r: number }
export interface RegimeStat { n: number; meanR: number; hitRate: number; sumR: number }
export interface RegimeVerdict { consistent: boolean; reason: string }
export interface RegimeSplit { trend: RegimeStat; range: RegimeStat; unknown: RegimeStat; verdict: RegimeVerdict }
/** 국면별 최소 표본(추정). */
export const REGIME_MIN_N = 10;

const stat = (rs: number[]): RegimeStat => {
  const n = rs.length, sumR = rs.reduce((a, b) => a + b, 0);
  return { n, meanR: n ? sumR / n : 0, hitRate: n ? rs.filter(x => x > 0).length / n : 0, sumR };
};

/** 두 국면(추세·횡보) 각각 표본>=min 이어야 검증된 것으로 본다. 한쪽에서 평균<=0 이거나, 한쪽만 검증되면 일관되지 않음. 전체 평균은 보지 않는다. */
export function regimeVerdict(s: Pick<RegimeSplit, 'trend' | 'range'>, minN = REGIME_MIN_N): RegimeVerdict {
  const t = s.trend, r = s.range;
  const tOk = t.n >= minN, rOk = r.n >= minN;
  if (tOk && t.meanR <= 0) return { consistent: false, reason: '추세장에서 손실 — 한 국면에서만 통하는 규칙' };
  if (rOk && r.meanR <= 0) return { consistent: false, reason: '횡보장에서 손실 — 한 국면에서만 통하는 규칙' };
  if (!tOk || !rOk) return { consistent: false, reason: `${tOk ? '횡보' : '추세'}장 표본이 ${minN}건 미만 — 국면별 검증 불가` };
  return { consistent: true, reason: '추세·횡보 모두 플러스' };
}

export function splitByRegime(trades: RTrade[], regimeAt: (t: number) => Regime, minN = REGIME_MIN_N): RegimeSplit {
  const g: Record<Regime, number[]> = { trend: [], range: [], unknown: [] };
  for (const x of trades) g[regimeAt(x.t)].push(x.r);
  const base = { trend: stat(g.trend), range: stat(g.range), unknown: stat(g.unknown) };
  return { ...base, verdict: regimeVerdict(base, minN) };
}

// ───── 3. 승격 게이트 ─────

export const PROMOTE_MIN_N = 30;
export const PROMOTE_MIN_OOS = 10;
export const PROMOTE_ALPHA = 0.05;
export const BOOT_RESAMPLES = 2000;
export const BOOT_SEED = 20261111;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 표준정규 상위꼬리 확률(Numerical Recipes erfcc, 상대오차 ~1e-7). */
export function normalUpperTail(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const erfc = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  const q = 0.5 * erfc;
  return z >= 0 ? q : 1 - q;
}

/** H0: 평균<=0 에 대한 단측 t 검정. t→정규 근사(Wallace). 자유도 작을수록 보수적이지 않으므로 n>=30 전제. */
export function meanTTestP(xs: number[]): { t: number; p: number } {
  const n = xs.length;
  if (n < 2) return { t: 0, p: 1 };
  const m = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  if (sd === 0) return { t: m > 0 ? Infinity : 0, p: m > 0 ? 0 : 1 };
  const t = m / (sd / Math.sqrt(n)), df = n - 1;
  const z = t * (1 - 1 / (4 * df)) / Math.sqrt(1 + t * t / (2 * df));
  return { t, p: normalUpperTail(z) };
}

/** 평균의 부트스트랩 95% 구간(2.5%·97.5%), 시드 고정 → 결정적. */
export function bootstrapCI(xs: number[], seed = BOOT_SEED, resamples = BOOT_RESAMPLES): { lo: number; hi: number } {
  const n = xs.length;
  if (n === 0) return { lo: 0, hi: 0 };
  const rnd = mulberry32(seed), means: number[] = [];
  for (let b = 0; b < resamples; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += xs[Math.floor(rnd() * n)]!;
    means.push(s / n);
  }
  means.sort((a, b) => a - b);
  return { lo: means[Math.floor(0.025 * resamples)]!, hi: means[Math.min(resamples - 1, Math.floor(0.975 * resamples))]! };
}

export interface GateInput {
  /** 수수료·슬리피지 차감 후 거래별 R. */
  trades: number[];
  regimeSplit: Pick<RegimeSplit, 'verdict'>;
  /** 지금까지 시험한 규칙 수(다중검정 보정). */
  triedRules: number;
  minN?: number;
  /** 표본 밖(OOS) 거래 수. */
  oosN: number;
  alpha?: number;
  /** trades 가 비용 차감 후인지. */
  costIncluded: boolean;
}

export function promotionGate(i: GateInput): { promote: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const minN = i.minN ?? PROMOTE_MIN_N, alpha = i.alpha ?? PROMOTE_ALPHA;
  const tried = Math.max(1, Math.floor(i.triedRules || 1));
  const n = i.trades.length;
  if (!i.costIncluded) reasons.push('비용(수수료·슬리피지) 미반영 — 순수익 기준이 아님');
  if (n < minN) reasons.push(`표본 부족 (${n}건 < ${minN}건)`);
  if (i.oosN < PROMOTE_MIN_OOS) reasons.push(`표본 밖 검증 없음 (${i.oosN}건 < ${PROMOTE_MIN_OOS}건)`);
  if (!i.regimeSplit.verdict.consistent) reasons.push(`국면 불일치 — ${i.regimeSplit.verdict.reason}`);
  if (n >= 2) {
    const mean = i.trades.reduce((a, b) => a + b, 0) / n;
    const { p } = meanTTestP(i.trades);
    const thr = alpha / tried;
    if (!(mean > 0)) reasons.push('순 평균 R 이 0 이하');
    if (!(p < thr)) reasons.push(`유의하지 않음 — p=${p.toExponential(2)} ≥ 보정 기준 ${thr.toExponential(2)} (시험한 규칙 ${tried}개)`);
    if (!(bootstrapCI(i.trades).lo > 0)) reasons.push('부트스트랩 신뢰구간 하한이 0 이하');
  }
  return { promote: reasons.length === 0, reasons };
}
