/**
 * QUANT 탭 「오더북 수집」 묶음 (오너 12/06 19:19 "MSG 퀀트탭에 붙이라니까"): 서버가 Quant 의 읽기 전용 파일 셋을 읽어
 * 화면이 바로 그릴 수 있는 쉬운 한국어 값으로 바꿔 둔 모양. 화면에는 파일 이름 · 필드 이름이 나가지 않는다.
 * 수집 서버 2대의 CPU · 메모리 · 디스크는 화면이 인프라 상태판 자료(GET /api/hub/infra)에서 가져오고,
 * 그게 없을 때만 여기 `quality.hosts` (수집 품질 점검이 같이 적은 값) 를 쓴다.
 */
export type QcTone = 'ok' | 'warn' | 'bad' | 'none';
export type QcServerKey = 'old' | 'new' | 'other';

export interface QcMarket {
  name: string;
  server: QcServerKey;
  word: string; tone: QcTone;
  /** 받는 종목 수 / 거래소 상장 수 (기준이 상장이면 둘은 같은 기준). 모르면 null. */
  now: number | null; listed: number | null;
  /** Quant 기준 종목 수 — 상장보다 적으면 고른 종목만 받는 시장. */
  target: number | null;
  /** 받는 비율(%) — 상장 대비. 모르면 null. */
  pct: number | null;
  issues: string[];
  streams: { total: number; bad: number };
}
export interface QcIssue { text: string; since: string | null; alerted: boolean | null }
export interface QcHost { cpuPct: number | null; load1: number | null; memAvailGb: number | null; diskPct: number | null; diskFreeGb: number | null }
export interface QcQuality {
  /** false = 자료가 없거나 읽지 못함 (why 에 쉬운 말). */
  ok: boolean; why: string | null;
  at: string | null; ageMin: number | null; stale: boolean;
  word: string; tone: QcTone; summary: string;
  issues: QcIssue[];
  /** `server`, not `key`: the hub's secret filter drops any field whose name contains "key". */
  groups: { server: QcServerKey; title: string; markets: QcMarket[] }[];
  totals: { markets: number; okMarkets: number; symbols: number; listed: number };
  procs: { total: number; running: number; notRunning: string[]; restarted: string[] };
  hosts: { old: QcHost | null; new: QcHost | null };
}
export interface QcOffloadLine { at: string; text: string; tone: QcTone }
export interface QcOffload {
  ok: boolean; why: string | null;
  /** Quant 가 문서를 마지막으로 고친 시각. */
  at: string | null;
  title: string; started: string;
  /** 시작 전 디스크 사용률. */
  before: { disk: string; pct: string; free: string }[];
  /** 진행 기록, 최신이 맨 앞. */
  log: QcOffloadLine[];
  /** 마지막 기록의 디스크 사용률 (예: /mnt/data 77%). */
  after: { disk: string; pct: number }[];
  counts: { moved: number; failed: number };
  done: boolean;
  /** 나머지 문서: 제목 + 줄들 (자세히 접힘). */
  sections: { heading: string; lines: string[] }[];
}
export interface QcIocJob { name: string; grader: string; graderTone: QcTone; state: string; at: string | null; conclusion: string }
export interface QcIoc {
  ok: boolean; why: string | null; at: string | null; stale: boolean;
  oneLine: string;
  target: { word: string; note: string } | null;
  latest: { label: string; value: string; note: string }[];
  jobs: QcIocJob[];
  trial: { label: string; value: string; note: string }[];
}
export interface QuantCollectView { quality: QcQuality; offload: QcOffload; ioc: QcIoc }
