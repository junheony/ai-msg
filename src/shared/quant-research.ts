/**
 * QUANT 탭 연구 카드. Quant 가 `~/quant-status/research-cards.json` 에 쓰면 MSG 가 읽기만 해서 그립니다.
 * 화면에는 파일 이름 · 필드 이름이 나가지 않습니다. 카드가 없으면 구획 자체를 그리지 않습니다.
 */
export type QrTone = 'ok' | 'warn' | 'bad' | 'none';

/** 큰 숫자 한 칸. 값은 이미 계산된 문자열이고, 화면에서 새로 만들지 않는다. */
export interface QrMetric {
  label: string;
  value: string;
  /** 예: "반대 방향 5.0%" */
  compare: string;
  /** 숫자 정의, 한 줄 */
  note: string;
  /** 자료에 적힌 좋음/주의. 없으면 none. 화면에서 새로 판단하지 않는다. */
  tone: QrTone;
}

/** 코인·묶음별 재현율. 없는 값은 null — 0으로 채우지 않는다. */
export interface QrBar {
  label: string;
  signal_pct: number | null;
  control_pct: number | null;
  note: string;
}

/** 정밀도 한 줄 (규칙별). */
export interface QrPrec {
  label: string;
  value: string;
  note: string;
  /** 자료에 적힌 배수. 없으면 빈 문자열. 화면에서 나누어 만들지 않는다. */
  mul: string;
}

/** 다음 일정. at 은 ISO(한국 시간 오프셋 가능). 시각이 없으면 null. */
export interface QrEvent {
  label: string;
  at: string | null;
}

export interface QrCard {
  id: string;
  title: string;
  /** 제목 아래 짧은 구간 설명. 없으면 빈 문자열. */
  period: string;
  strategy: string;
  status: string;
  tone: QrTone;
  conclusion: string;
  findings: string[];
  next: string;
  source: string;
  at: string | null;
  metrics: QrMetric[];
  bars: QrBar[];
  precision: QrPrec[];
  /** 정밀도 표 제목. 없으면 「정밀도」. */
  precision_title: string;
  events: QrEvent[];
  /** 게임판 자료. 없으면 null (예전 카드). */
  game: QrGame | null;
}

export type QrLight = 'green' | 'yellow' | 'red' | 'off';
export interface QrGauge { label: string; value: number; max: number; text: string }
export interface QrStage { n: number; label: string; state: 'done' | 'now' | 'next'; note: string }
export interface QrMission { label: string; done: boolean }
export interface QrLamp { label: string; state: QrLight; note: string; main: boolean }
export type QrGameKind = 'live' | 'done' | 'roadmap' | 'lights' | 'missions' | 'research' | 'strip' | 'accounts' | 'none';
/** 라이브 계정 요약 줄의 칸 하나. 손익은 Quant 가 계산해 적은 값. 없으면 null. */
export interface QrChip { label: string; badge: string; tone: 'ok' | 'warn' | 'bad' | 'off'; today: number | null; total: number | null; unit: string; sub: string }
/** 표 한 줄(디떱 계정별 거래량). cells 는 이미 글자로 만들어진 값, bar 는 0~100, spark 는 하루별 값. */
export interface QrTableRow { label: string; cells: string[]; bar: number | null; spark: number[]; note: string }
export interface QrTable { head: string[]; rows: QrTableRow[]; foot: string }
/** 카드 하나의 게임판. 값은 Quant 가 계산해 적은 것만. */
export interface QrGame {
  kind: QrGameKind;
  pnl: { value: number; delta: number | null; unit: string } | null;
  winrate: { wins: number; losses: number } | null;
  streak: { cur: number; best: number } | null;
  gauges: QrGauge[];
  countdown: QrEvent | null;
  level: number | null;
  stages: QrStage[];
  missions: QrMission[];
  lights: QrLamp[];
  /** 라이브 요약 줄 (kind strip). 예전 자료에는 없다. */
  chips?: QrChip[];
  /** 계정별 표 (kind accounts). */
  table?: QrTable | null;
}

export interface QuantResearchView {
  /** false = 파일이 깨져 읽지 못함. 파일이 아직 없는 것은 ok + 빈 목록. */
  ok: boolean;
  why: string | null;
  cards: QrCard[];
}
