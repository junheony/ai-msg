/**
 * 손실 큰손 입금 — 서버(hub/underwater.ts)와 NEXUS 화면(nexus/underwater/UnderwaterBoard)이 같이 쓰는 모양과 셈.
 * 원천은 감지기(별도 저장소)가 쓰는 ~/.local/state/underwater_deposit/status.json (UW_STATUS_PATH 로 바꿀 수 있음).
 * 크게 물린(손실 중인) 오래 든 지갑이 거래소 입금 주소로 코인을 보내면 잡는다. 거래는 전부 모의.
 * 헤드라인 숫자와 목록은 같은 events 배열에서 센다(inWindow · splitTiers) — counts_24h 를 그대로 믿지 않는다.
 */

export const UW_TIERS = ['alarm', 'watch', 'infra', 'below'] as const;
export type UwTier = (typeof UW_TIERS)[number];
export const UW_STAGES = ['probable', 'sweep_confirmed', 'sweep', 'direct', 'direct_hot'] as const;
export type UwStage = (typeof UW_STAGES)[number];
export const UW_VERDICTS = ['숏 가능', '숏 불가', '데이터 부족', '보류(헤지 의심)', '보류(호가 얇음)'] as const;
export type UwVerdict = (typeof UW_VERDICTS)[number];

/** 단계 이름(화면 말). */
export const STAGE_LABEL: Record<UwStage, string> = {
  probable: '입금 추정', sweep_confirmed: '입금 확정', sweep: '입금(쓸기 확인)', direct: '입금', direct_hot: '직접 입금',
};

export interface UwVenue {
  venue: string; perp: string | null; funding_rate: number | null; funding_interval_h: number | null;
  oi_usd: number | null; oi_change_6h: number | null; depth_bid_2pct_usd: number | null;
}
export interface UwCard {
  verdict: UwVerdict;
  why: string[];
  hedge: string[];
  /** target_pct · stop_pct 는 진입가 대비 거리 비율(0.032 = 3.2%), 숏이라 화면에서 목표 −, 손절 + 로 붙인다. */
  levels: { entry: number | null; target: number | null; stop: number | null; target_pct: number | null; stop_pct: number | null; rr: number | null };
  entry_zone: [number, number] | null;
  best_venue: string | null;
  /** 8시간 기준 펀딩(비율, 0.0001 = 0.01%). */
  funding_8h: number | null;
  /** 거래소가 준 원값(비율)과 그 주기(시간). */
  funding_raw: number | null;
  funding_interval_h: number | null;
  /** 비율(0.0031 = 0.31%) — 감지기 short_setup 이 쓰는 그대로. */
  slippage_pct: number | null;
  size_usd: number | null;
  venues: UwVenue[];
  borrow: Record<string, boolean>;
  spot_depth_bid_2pct_usd: number | null;
}
export interface UwTrade { entry: number | null; exit: number | null; pnl_pct: number | null; path: Record<string, number | null>; vetoed: boolean }
export interface UwEvent {
  id: string; chain: string; sym: string; perp: string | null; sender: string; deposit_addr: string; venue: string;
  amount: number | null; px: number | null; usd: number | null; supply_pct: number | null; circ_pct: number | null;
  /** 일평균 거래량 대비(비율, 0.8 = 80%). */
  vol_mult: number | null; daily_vol_usd: number | null;
  deposit_ts: number | null; detect_ts: number; delay_s: number | null;
  stage: UwStage; tier: UwTier; score: number | null;
  infra: string | null; avg_px: number | null;
  /** 양수 = 손실 %. */
  loss_pct: number | null; hold_days: number | null; basis_kind: string | null;
  remaining: number | null; remaining_usd: number | null;
  tx: string; size_reasons: string[]; alert_text: string; poison: string[] | null;
  card?: UwCard;
  trade?: UwTrade;
}
export interface UwBacktest {
  days: number | null; n_events: number | null; alarms_per_day: number | null; watch_per_day: number | null;
  /** 0..1 */
  false_positive_rate_infra: number | null;
  alarm: { n_taken: number | null; win_rate: number | null; avg_pnl_pct: number | null; control_avg_pct: number | null; edge_vs_control_pct: number | null };
  delay_s: { median_detect: number | null };
  top: UwEvent[];
  syrup: { caught: boolean; stage: UwStage | null; delay_s: number | null; detect_ts: number | null } | null;
}
export interface UwThresholds { usd_min: number | null; circ_pct_min: number | null; vol_mult_min: number | null; loss_min: number | null; hold_days_min: number | null }
export interface UwChain { head: number | null; cursor: number | null; lag_s: number | null }
export interface UwStatus {
  ts: number;
  chains: Record<string, UwChain>;
  counts_24h: { alarm: number; watch: number; infra: number };
  events: UwEvent[];
  backtest: UwBacktest | null;
  thresholds: UwThresholds;
  /** 감지기가 쓴 현재 경보 규칙 한 줄(v2). 없으면 thresholds 로 만든다. */
  rule: string | null;
}
/** `GET /api/hub/underwater` 봉투. 파일이 없으면 ready=false, status=null(지어내지 않음). */
export interface UwView { ready: boolean; status: UwStatus | null; file_mtime: string | null; skipped: number; error: string | null }

export const DAY_S = 86_400;

/** 헤드라인과 목록이 같이 쓰는 집합: status.ts 기준 24시간 안에 잡은 것. */
export const inWindow = (events: UwEvent[], ts: number): UwEvent[] => events.filter((e) => e.detect_ts >= ts - DAY_S);

/** 24시간 집합을 등급별로. 헤드라인 숫자 = 각 배열 길이. */
export function splitTiers(events: UwEvent[], ts: number): { alarm: UwEvent[]; watch: UwEvent[]; infra: UwEvent[]; below: UwEvent[]; older: UwEvent[] } {
  const win = new Set(inWindow(events, ts));
  const by = (t: UwTier) => events.filter((e) => win.has(e) && e.tier === t);
  return { alarm: by('alarm'), watch: by('watch'), infra: by('infra'), below: by('below'), older: events.filter((e) => !win.has(e) && e.tier !== 'below') };
}
