/**
 * 송차드 「배운 대로 못 하는 이유」·「매매 심리」 규율 가드 — 순수 함수, 표시 전용.
 *
 * 주문을 내거나 막지 않는다. 입력은 호출자가 넘긴 포지션/체결 요약이고 출력은 경고 문구와 계산값이다.
 * 한도 숫자(1회 최대 위험 1%, 하루 최대 손실 3%면 그날 종료, 3연패면 그날 종료)는 오너 승인 기본값이며
 * `DEFAULT_LIMITS`로 노출한다. 만회 대기 시간은 호출자가 넘긴다. 가설: 이 가드가 오너의
 * 규칙 위반(물타기 15건 중 14건)이나 순손익을 실제로 줄이는지는 검증된 적 없다.
 */

export type Side = 'LONG' | 'SHORT';

export const HYPOTHESIS_TAG = '가설 · 미검증';
/** 오너 승인 기본값: 1회 최대 위험 1%, 하루 손실 3%면 그날 종료, 3연패면 그날 종료. */
export const DEFAULT_LIMITS = { maxRiskPerTradePct: 1, dailyLossLimitPct: 3, consecutiveLossStop: 3 } as const;

/** 손실률(0.3 = -30%)을 본전까지 필요한 수익률(0.4286)로. */
export function recoveryNeeded(lossFrac: number): number | null {
  if (!(lossFrac > 0) || lossFrac >= 1) return null;
  return 1 / (1 - lossFrac) - 1;
}

export interface SizeInput { equity: number; riskPct: number; entry: number; stop: number; contractValue?: number }
export interface SizeResult { riskUsd: number; stopDistance: number; qty: number; notional: number; effectiveLeverage: number }

/** 수량 = (계좌 × 1회 허용손실%) ÷ |진입 − 손절|. 금액부터 정하지 않고 손절 거리에서 역산한다. */
export function sizeFromRisk(i: SizeInput): SizeResult | null {
  const dist = Math.abs(i.entry - i.stop);
  if (!(i.equity > 0) || !(i.riskPct > 0) || !(dist > 0) || !(i.entry > 0)) return null;
  const riskUsd = (i.equity * i.riskPct) / 100;
  const qty = riskUsd / (dist * (i.contractValue ?? 1));
  const notional = qty * i.entry * (i.contractValue ?? 1);
  return { riskUsd, stopDistance: dist, qty, notional, effectiveLeverage: notional / i.equity };
}

export interface PositionLite { side: Side; avgEntry: number; mark: number; qty: number }
export interface AddOrderLite { side: Side; qty: number }

/** 같은 방향 포지션이 손실 중인데 수량을 더 붙이는가(물타기). 반대 방향 주문은 축소/청산이라 해당 없음. */
export function isAveragingDown(pos: PositionLite | null, add: AddOrderLite): boolean {
  if (!pos || !(pos.qty > 0) || !(add.qty > 0) || add.side !== pos.side) return false;
  const pnl = pos.side === 'LONG' ? pos.mark - pos.avgEntry : pos.avgEntry - pos.mark;
  return pnl < 0;
}

export interface GuardNote { id: string; tone: 'warn' | 'neg'; text: string }

/** 물타기 경고 카피. 숫자는 호출자가 가진 값만 쓰고 없으면 문장에서 뺀다. */
export function averagingDownNote(pos: PositionLite, ctx: { violations?: number; total?: number } = {}): GuardNote {
  const lossPct = Math.abs((pos.mark / pos.avgEntry - 1) * 100);
  const hist = ctx.violations != null && ctx.total != null && ctx.total > 0 ? ` 지난 기록: 물타기 ${ctx.total}건 중 ${ctx.violations}건이 규칙 위반이었습니다.` : '';
  return {
    id: 'averaging_down', tone: 'neg',
    text: `지금 ${pos.side === 'LONG' ? '롱' : '숏'}이 ${lossPct.toFixed(1)}% 손실 중입니다. 손실 중 추가 진입은 틀린 판단을 키우는 일입니다. 손절선은 이익 쪽으로만 옮깁니다.${hist}`,
  };
}

/** 손절선을 손실 쪽으로 옮겼는가(롱은 더 낮게, 숏은 더 높게). */
export function stopMovedAgainst(side: Side, oldStop: number, newStop: number): boolean {
  return side === 'LONG' ? newStop < oldStop : newStop > oldStop;
}

export interface ClosedTradeLite { closedAt: number; pnl: number; qty: number }

/** 직전 청산이 손실이고 `waitMs` 안에 새 진입, 또는 수량이 직전보다 큼 → 만회 진입 의심. `waitMs`는 호출자가 정한다. */
export function looksLikeRevenge(prev: ClosedTradeLite | null, entry: { at: number; qty: number }, waitMs: number): boolean {
  if (!prev || !(prev.pnl < 0)) return false;
  return entry.at - prev.closedAt < waitMs || entry.qty > prev.qty;
}

export interface DayLimits { dailyLossLimitPct: number; consecutiveLossStop: number }
/** 오늘 손익(USDT, 음수=손실)과 연속 손실 횟수로 '오늘은 쉬기' 문구를 낸다. 한도 기본값은 오너 승인값이다. */
export function restNote(todayPnl: number, equity: number, losingStreak: number, lim: DayLimits = DEFAULT_LIMITS): GuardNote | null {
  if (equity > 0 && todayPnl < 0 && (Math.abs(todayPnl) / equity) * 100 >= lim.dailyLossLimitPct) {
    return { id: 'daily_loss', tone: 'neg', text: `오늘 손실이 계좌의 ${lim.dailyLossLimitPct}%에 닿았습니다. 오늘은 쉬는 것도 매매입니다.` };
  }
  if (losingStreak >= lim.consecutiveLossStop) {
    return { id: 'streak', tone: 'warn', text: `${losingStreak}연속 손실입니다. 규칙을 바꾸기 전에 기록부터 확인하고, 오늘은 쉽니다.` };
  }
  return null;
}

/** 진입 전 확인 문항(송차드: 하나라도 비면 들어가지 않는다). */
export const PRE_ENTRY_CHECKLIST = [
  { id: 'chart', text: '차트 근거: 캔들·거래량·가격대·평균선 중 겹치는 게 있나요? (보조일 뿐, 하나만으로는 안 됨)' },
  { id: 'stop', text: '손절 가격을 숫자로 적었나요? (퍼센트가 아니라 "여기를 깨면 틀린 자리")' },
  { id: 'target', text: '목표 가격을 숫자로 적었나요?' },
  { id: 'rr', text: '비용을 뺀 손익비가 기준 이상인가요?' },
  { id: 'size', text: '수량을 "잃어도 되는 금액 ÷ 손절 거리"로 계산했나요?' },
  { id: 'revenge', text: '직전 손실을 만회하려는 진입이 아닌가요?' },
  { id: 'closed', text: '진행 중인 봉이 아니라 마감된 봉을 보고 있나요?' },
] as const;
export type ChecklistId = (typeof PRE_ENTRY_CHECKLIST)[number]['id'];

/** 답하지 않았거나 false인 문항의 문구를 돌려준다. 빈 배열이면 통과. */
export function missingChecks(answers: Partial<Record<ChecklistId, boolean>>): string[] {
  return PRE_ENTRY_CHECKLIST.filter((q) => answers[q.id] !== true).map((q) => q.text);
}

export interface JournalTradeLite { followedRules: boolean }
/** 규칙 준수율 = 규칙 지킨 매매 ÷ 전체 매매. 표본이 없으면 null. */
export function ruleCompliance(trades: readonly JournalTradeLite[]): { followed: number; total: number; rate: number } | null {
  if (!trades.length) return null;
  const followed = trades.filter((t) => t.followedRules).length;
  return { followed, total: trades.length, rate: followed / trades.length };
}
