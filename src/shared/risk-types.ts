/** `GET /api/hub/risk` — 리스크 바 · 권장 크기 (표시·알림 전용. 주문·이체·청산 없음). */
import type { Group, LimitsView, SizeResult } from './risk-sizing';

export interface RiskSizedSetup {
  symbol: string;
  side: 'long' | 'short';
  entry: number;
  stop: number | null;
  /** 위험 0.5% 기준 크기. */
  size: SizeResult;
  /** 위험 1% 기준 크기(상한). */
  sizeHigh: SizeResult;
  /** 같은 묶음에 이미 잡힌 notional (있으면). */
  groupUsed: number;
}

export interface RiskView {
  generatedAt: string;
  state: 'ok' | 'no_account';
  accountStale: boolean;
  /** 실측: 선물 증거금 잔고 + 현물 스테이블 (총 자산). */
  totalUsdt: number | null;
  /** 정책(추정): 총 자산 × 40%. */
  sleeveUsdt: number | null;
  /** 실측: USDT 선물 포지션 금액 합(롱+숏). */
  grossUsdt: number | null;
  limits: LimitsView;
  /** 자산 기록 시작 시각(ISO). 이 이후만 일/주/고점이 있다. null = 기록 없음. */
  since: string | null;
  samples: number;
  /** 스파크라인용 총 자산 기록(최근 7일, 시간순, 최대 SPARK_MAX 점). 기록 파일을 읽기만 한 값 — 빈 날은 비어 있는 그대로. 옛 서버엔 없음. */
  spark?: Array<{ t: number; v: number }>;
  groups: Group[];
  setups: RiskSizedSetup[];
  setupsNote: string | null;
  policyNote: string;
}
