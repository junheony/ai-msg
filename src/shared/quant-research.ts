/**
 * QUANT 탭 연구 카드. Quant 가 `~/quant-status/research-cards.json` 에 쓰면 MSG 가 읽기만 해서 그립니다.
 * 화면에는 파일 이름 · 필드 이름이 나가지 않습니다. 카드가 없으면 구획 자체를 그리지 않습니다.
 */
export type QrTone = 'ok' | 'warn' | 'bad' | 'none';

export interface QrCard {
  id: string;
  title: string;
  strategy: string;
  status: string;
  tone: QrTone;
  conclusion: string;
  findings: string[];
  next: string;
  source: string;
  at: string | null;
}

export interface QuantResearchView {
  /** false = 파일이 깨져 읽지 못함. 파일이 아직 없는 것은 ok + 빈 목록. */
  ok: boolean;
  why: string | null;
  cards: QrCard[];
}
