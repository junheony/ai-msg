/**
 * 코어 홀드(ARIA / YGG / ELSA) 분할 매도 계획 카드 — 읽기 전용 계산. 주문·이체 없음(I/O 없음, 이 파일은 계획 숫자만 만든다).
 * 수량 비율은 오너가 아직 정하지 않아 '제안', 가격 단계는 규칙 기반 '추정(정책 기본안)'.
 */

export const NO_ORDER_NOTE = '실제 매도 주문은 나가지 않습니다 · 계획 카드';
export const DEFAULT_QTY_PCT: readonly number[] = [25, 25, 25, 25];
export const WALL_WINDOW = 0.15;
export const EXTENSION_MULT = 1.15;
export const SLIPPAGE_LIMIT = 0.02;
/** 가격이 이 비율 안으로 붙은 단계는 같은 단계로 본다. */
export const DEDUPE_TOL = 0.005;

export type LadderBasis = 'recent_high' | 'round_level' | 'liquidity_wall' | 'extension';
export const BASIS_LABEL: Record<LadderBasis, string> = {
  round_level: '가까운 라운드 가격 · 추정(정책 기본안)',
  recent_high: '최근 고점 · 추정(정책 기본안)',
  liquidity_wall: '매도 물량 벽 · 추정(정책 기본안)',
  extension: '최근 고점 +15% 연장 · 추정(정책 기본안)',
};

/** [가격, 그 가격대 호가 금액(USD)] — 현재가 이상 매도 호가. */
export type BookLevel = readonly [number, number];

export interface LadderInput {
  symbol: string;
  price: number;
  /** 실측 보유 수량. null = 모름(수량·금액을 만들지 않는다). */
  holdingQty: number | null;
  proposedQtyPct?: readonly number[];
  recentHigh: number;
  recentLow: number;
  bookAsks?: readonly BookLevel[] | null;
  roundStep?: number;
  /** 오너가 수량을 확정했을 때만 true → '확정'. */
  confirmed?: boolean;
}

export interface LadderStep {
  n: number;
  targetPx: number;
  basis: LadderBasis;
  basisLabel: string;
  pct: number;
  qty: number | null;
  usd: number | null;
  pctFromPrice: number;
  /**
   * 그 단계 금액(usd)을 현재가부터 위로 호가 벽에 얹어 소화할 때 평균 체결가가 현재가에서 벗어나는 폭(bp, 추정 비용).
   * 책이 없거나 그 가격까지의 호가가 부족하면 null(숨김).
   */
  scrapeCostBps: number | null;
  label: '제안' | '확정';
}

export interface LiquidityCheck {
  /** 현재가 +2% 안의 호가 금액(USD). 책 없음 = null. */
  depthUsd: number | null;
  holdingUsd: number | null;
  /** 보유 금액 중 +2% 이내 호가로 받아낼 수 있는 비율 0..1. 어느 한쪽 모르면 null. */
  sellableFraction: number | null;
  label: string;
}

export interface LadderPlan {
  symbol: string;
  steps: LadderStep[];
  liquidity: LiquidityCheck;
  totalUsd: number | null;
  totalQty: number | null;
  weightedAvgPx: number | null;
  bookNote: string | null;
  holdingNote: string | null;
  noOrderNote: string;
}

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** 가격 크기에 맞는 라운드 간격: 10^(floor(log10 p) − 1). 0.123 → 0.01, 4.2 → 0.1. */
export function defaultRoundStep(price: number): number {
  return price > 0 ? 10 ** (Math.floor(Math.log10(price)) - 1) : 0;
}

const cleanBook = (b: readonly BookLevel[] | null | undefined): BookLevel[] =>
  (b ?? []).filter((l) => fin(l[0]) && fin(l[1]) && l[0] > 0 && l[1] > 0).slice().sort((a, c) => a[0] - c[0]);

/** usd 를 현재가 이상 호가부터 소화할 때 평균가. 호가가 부족하거나 maxPx 를 넘으면 null. */
function walk(book: BookLevel[], price: number, usd: number, maxPx: number): number | null {
  let left = usd, qty = 0;
  for (const [px, lvl] of book) {
    if (px < price) continue;
    if (px > maxPx) break;
    const take = Math.min(left, lvl);
    qty += take / px;
    left -= take;
    if (left <= 1e-9) return usd / qty;
  }
  return null;
}

export function buildExitLadder(inp: LadderInput): LadderPlan {
  const { symbol, price, recentHigh } = inp;
  const book = cleanBook(inp.bookAsks);
  const hasBook = book.length > 0;
  const label = inp.confirmed ? '확정' : '제안';
  const qtyPcts = (inp.proposedQtyPct && inp.proposedQtyPct.length > 0 ? inp.proposedQtyPct : DEFAULT_QTY_PCT).filter((p) => fin(p) && p >= 0);
  const valid = fin(price) && price > 0;

  // 후보 가격 (우선순위 순: 최근 고점 > 라운드 > 벽 > 연장)
  const cands: { px: number; basis: LadderBasis }[] = [];
  if (valid && fin(recentHigh) && recentHigh > price) {
    cands.push({ px: recentHigh, basis: 'recent_high' });
    const step = inp.roundStep && inp.roundStep > 0 ? inp.roundStep : defaultRoundStep(price);
    if (step > 0) {
      const lvl = (Math.floor(price / step + 1e-9) + 1) * step;
      const r = Number(lvl.toPrecision(12));
      if (r > price && r <= recentHigh) cands.push({ px: r, basis: 'round_level' });
    }
    let wall: BookLevel | null = null;
    for (const l of book) if (l[0] > price && l[0] <= price * (1 + WALL_WINDOW) && (!wall || l[1] > wall[1])) wall = l;
    if (wall) cands.push({ px: wall[0], basis: 'liquidity_wall' });
    cands.push({ px: recentHigh * EXTENSION_MULT, basis: 'extension' });
  }
  const kept: { px: number; basis: LadderBasis }[] = [];
  for (const c of cands) if (!kept.some((k) => Math.abs(k.px - c.px) / k.px <= DEDUPE_TOL)) kept.push(c);
  kept.sort((a, b) => a.px - b.px);

  // 수량 비율: 앞에서 단계 수만큼, 제안 총합을 유지하도록 재정규화
  const used = qtyPcts.slice(0, kept.length);
  const usedSum = used.reduce((s, p) => s + p, 0), allSum = qtyPcts.reduce((s, p) => s + p, 0);
  const scale = usedSum > 0 ? allSum / usedSum : 0;
  const hold = fin(inp.holdingQty) && inp.holdingQty > 0 ? inp.holdingQty : null;

  const steps: LadderStep[] = kept.map((k, i) => {
    const pct = Math.round((used[i] ?? 0) * scale * 100) / 100;
    const qty = hold === null ? null : hold * pct / 100;
    const usd = qty === null ? null : qty * k.px;
    let cost: number | null = null;
    if (hasBook && usd !== null && usd > 0) {
      const avg = walk(book, price, usd, k.px);
      cost = avg === null ? null : Math.round((avg - price) / price * 1e4);
    }
    return { n: i + 1, targetPx: k.px, basis: k.basis, basisLabel: BASIS_LABEL[k.basis], pct, qty, usd, pctFromPrice: Math.round((k.px / price - 1) * 10000) / 100, scrapeCostBps: cost, label };
  });

  const usdKnown = steps.length > 0 && steps.every((s) => s.usd !== null);
  const totalUsd = usdKnown ? steps.reduce((s, x) => s + (x.usd as number), 0) : null;
  const totalQty = usdKnown ? steps.reduce((s, x) => s + (x.qty as number), 0) : null;
  const weightedAvgPx = totalUsd !== null && totalQty !== null && totalQty > 0 ? totalUsd / totalQty : null;

  const depthUsd = hasBook && valid ? book.filter((l) => l[0] >= price && l[0] <= price * (1 + SLIPPAGE_LIMIT)).reduce((s, l) => s + l[1], 0) : null;
  const holdingUsd = hold !== null && valid ? hold * price : null;
  const sellableFraction = depthUsd !== null && holdingUsd !== null ? Math.min(1, depthUsd / holdingUsd) : null;
  const liquidityLabel = sellableFraction === null
    ? (depthUsd === null ? '호가 데이터 없음 — 유동성 확인 불가' : '보유 수량을 몰라 비율 계산 불가')
    : `현재가 +2% 이내 호가로 보유분의 ${Math.round(sellableFraction * 100)}% 소화 가능`;

  return {
    symbol, steps,
    liquidity: { depthUsd, holdingUsd, sellableFraction, label: liquidityLabel },
    totalUsd, totalQty, weightedAvgPx,
    bookNote: hasBook ? null : '호가 데이터 없음 — 소화 비용은 표시하지 않음',
    holdingNote: hold === null ? '보유 수량 미확인 — 수량·금액은 표시하지 않음' : null,
    noOrderNote: NO_ORDER_NOTE,
  };
}
