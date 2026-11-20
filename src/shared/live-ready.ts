/**
 * 실거래 준비 — 서버(hub/live-ready.ts)와 NEXUS 화면(nexus/live-ready/LiveReadyBoard)이 같이 쓰는 모양과 셈 (2026-11-20).
 * 원천(읽기만, arbitrage-nexus 가 쓴다):
 *   점검표  ~/.local/state/live_prep_checklist.json   (scripts/live_prep_checklist.py)
 *   거래소  ~/.local/state/wallet_status_summary.json (scripts/wallet_status_hist.py, 1분 타이머 · 키 없는 공개 끝점)
 *   모의    ~/.local/state/paper_rootcause_summary.json (모의 손실 원인 재실행 headline)
 *   대조    ~/.local/state/ledger_recon.json (scripts/ledger_reconcile.py — 장부 ↔ 거래소 잔고, 키 없으면 모의 거래소)
 *   도착    ~/.local/state/transfer_latency_measured.json (scripts/transfer_latency_measure.py — 빗썸·OKX 체인 확정 지연)
 * 헤드라인 숫자와 아래 목록은 같은 items 배열에서 센다(countItems · splitItems) — 파일의 counts 를 그대로 믿지 않는다.
 * 응답 키에 wallet·key 같은 말을 쓰지 않는다(stripSecrets 가 지운다) — 거래소 입출금 상태는 `venues`.
 */

export const LR_STATUSES = ['done', 'owner', 'red'] as const;
export type LrStatus = (typeof LR_STATUSES)[number];
export const LR_STATUS_LABEL: Record<LrStatus, string> = { done: '준비 끝', owner: '오너만', red: '빈칸' };
/** 점검표가 쓰는 묶음 순서(모르는 묶음은 맨 뒤). */
export const LR_GROUPS = ['안전장치', '자금·사전입금', '이송 경로', '포지션·리스크', '키·전환', '데이터'] as const;
/** 화면에 거래소를 놓는 순서. */
export const LR_VENUE_ORDER = ['binance', 'upbit', 'bithumb', 'okx', 'bybit', 'gate', 'bitget'] as const;

export interface LrItem { id: string; group: string; title: string; status: LrStatus; evidence: string; action: string | null }
export interface LrChecklist { ts: string | null; commit: string | null; scenario: string | null; items: LrItem[] }

export interface LrChange { ts: number; coin: string; net: string; field: 'dep' | 'wd'; old: string | null; new: string | null }
export interface LrVenue {
  ex: string; name: string; ok: boolean; age_s: number | null; first_ok_ts: number | null;
  /** 마지막 회차의 망 수 · 입금 가능 망 수 · 출금 가능 망 수. */
  n: number; dep: number; wd: number;
  /** public = 키 없는 공개 끝점, engine_keyed = 엔진이 키로 읽은 스냅샷. */
  src: string | null; err: string | null;
  /** 공개 값과 엔진(키) 값을 대조한 망·코인 수와 어긋난 수. */
  xcheck_n: number | null; xcheck_dis: number | null;
  polls_24h: number; ok_24h: number; changes_24h: number; recent: LrChange[];
}
export interface LrVenues { ts: number; venues: LrVenue[]; backfill: { rows: number; from: number | null; to: number | null } | null }

export interface LrPaperSide { n: number; hits: number; pnl_usd: number; pct: number | null }
export interface LrCause { title: string; usd: number | null; fixed: boolean }
export interface LrPaper { window: string | null; before: LrPaperSide | null; after: LrPaperSide | null; live_like: LrPaperSide | null; causes: LrCause[] }

export const LR_RECON_STATUSES = ['ok', 'short', 'unread'] as const;
export type LrReconStatus = (typeof LR_RECON_STATUSES)[number];
export interface LrReconRow { venue: string; coin: string; expected: number; exchange: number | null; status: LrReconStatus }
/** source: sim = 키 없는 모의 거래소(장부 그대로 + 주입한 어긋남), real = 키로 읽은 잔고. */
export interface LrRecon { ts: number; source: string; mode: string | null; rows: LrReconRow[] }

export interface LrRouteSide { seen: boolean; dep: number | null; wd: number | null }
export interface LrLatencyRow {
  route: string; net: string; coin: string;
  /** 체인 확정 지연(초) — 자체 노드·TronGrid 실측. 거래소 처리 시간은 빠져 있다. */
  p50: number | null; p90: number | null; block_s: number | null; chain_ok: boolean;
  from: LrRouteSide; to: LrRouteSide; observed_30d: number | null;
  /** 최신 − safe 블록 시각(초). Base 같은 L2 는 finalized 보다 훨씬 짧다. 트론은 없음. */
  safe_p50: number | null;
  /** 받는 거래소 공지 확인 수 × 블록 평균 = 예상 도착(체인 몫). state: ok | net_not_listed | no_notice | no_block_time */
  confirms: number | null; expected_s: number | null; expected_state: string;
}
export interface LrLatency { ts: number; own_arrived: number; rows: LrLatencyRow[] }

/** 원천 하나 읽은 결과: 값 또는 null + 이유(없으면 null = 아직 안 씀). */
export interface LrPart<T> { data: T | null; file_mtime: string | null; error: string | null }
export interface LrView { checklist: LrPart<LrChecklist>; venues: LrPart<LrVenues>; paper: LrPart<LrPaper>; recon?: LrPart<LrRecon>; latency?: LrPart<LrLatency> }

/** 대조 헤드라인 숫자 — 아래 표와 같은 rows 에서. */
export function countRecon(rows: readonly LrReconRow[]): Record<LrReconStatus, number> & { total: number } {
  const c = { ok: 0, short: 0, unread: 0 };
  for (const r of rows) c[r.status] += 1;
  return { ...c, total: rows.length };
}

export type LrCounts = Record<LrStatus, number> & { total: number; left: number };

/** 헤드라인 숫자 — 아래 목록과 같은 배열에서. left = 오너만 + 빈칸. */
export function countItems(items: readonly LrItem[]): LrCounts {
  const c = { done: 0, owner: 0, red: 0 };
  for (const i of items) c[i.status] += 1;
  return { ...c, total: items.length, left: c.owner + c.red };
}

const groupRank = (g: string): number => { const i = (LR_GROUPS as readonly string[]).indexOf(g); return i < 0 ? LR_GROUPS.length : i; };

/** 상태별 목록(한 항목은 한 곳에만), 각 목록은 묶음 순서 → 원래 순서. */
export function splitItems(items: readonly LrItem[]): Record<LrStatus, LrItem[]> {
  const out: Record<LrStatus, LrItem[]> = { done: [], owner: [], red: [] };
  items.forEach((it) => out[it.status].push(it));
  for (const k of LR_STATUSES) out[k] = out[k].map((it, i) => ({ it, i })).sort((a, b) => groupRank(a.it.group) - groupRank(b.it.group) || a.i - b.i).map((x) => x.it);
  return out;
}

/** 묶음별로 나눈다(순서 유지). */
export function byGroup(items: readonly LrItem[]): [string, LrItem[]][] {
  const m = new Map<string, LrItem[]>();
  for (const it of items) { const a = m.get(it.group) ?? []; a.push(it); m.set(it.group, a); }
  return [...m.entries()];
}
