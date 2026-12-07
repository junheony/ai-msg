/**
 * UPDOWN 모의거래 화면 데이터 (서버가 피드 파일에서 만들어 mode.updown 으로 보냄).
 * 화면은 이 값만 그린다: 손익 한 줄 요약, 누적 그래프, 움직이는 전략 목록, 접힌 대기 · 비교용 칸.
 * 전부 가상 손익(고정 $100). 주문 · 키 없음.
 */
export interface UdStrategy {
  id: string;
  label: string;
  /** 규칙 한 줄 (펼치면 보임) */
  rule: string;
  /** 이름 아래 항상 보이는 한 줄: 계기 → 베팅. 피드의 blurb. */
  blurb: string;
  lane: string;
  /** 비교용: 다른 전략과 같은 신호를 다르게 돌려 보는 것이라 합계에 넣지 않는다 */
  compare: boolean;
  n: number;
  w: number;
  l: number;
  winRate: number | null;
  pnl: number;
  /** 거래당 평균 손익률 (1달러당) */
  ev: number | null;
  avgPayout: number | null;
  lastSignal: string | null;
  /** 중지 규칙 도달 (기록만, 스스로 멈추지 않음) */
  stop: boolean;
  /** 이 전략의 중지 판단 시작 거래 수 */
  stopFrom: number | null;
  todayN: number;
  todayPnl: number;
  /** 최근 정산 손익, 오래된 것부터 (최대 12) */
  recent: number[];
}

export interface UdHero {
  pnl: number;
  todayPnl: number;
  todayN: number;
  n: number;
  w: number;
  l: number;
  winRate: number | null;
  /** 이 배당이면 본전인 승률 */
  breakEven: number | null;
  /** 같은 레인·방향·1분의 거래를 한 번만 센 값 (없으면 null) */
  uniqueN: number | null;
  uniqueW: number | null;
  uniquePnl: number | null;
}

export interface UdPoint { t: number; v: number }

export interface UpdownPaperView {
  /** before: 기간 시작 전 · running: 진행 중 · after: 기간 끝 */
  phase: 'before' | 'running' | 'after';
  windowText: string;
  asOf: string;
  hero: UdHero;
  series: UdPoint[];
  /** 정산된 거래가 있는 본기록 전략, 손익 큰 순 */
  active: UdStrategy[];
  /** 아직 거래가 없는 본기록 전략 */
  idle: UdStrategy[];
  /** 비교용 전략 (합계 제외) */
  compare: UdStrategy[];
  /** 러너 · 기록 갱신 상태 한 줄 */
  runner: { ok: boolean; text: string; pending: number };
}
