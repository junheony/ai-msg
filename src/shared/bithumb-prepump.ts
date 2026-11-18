/**
 * 빗썸 펌핑 전조(bithumb_prepump) — 서버(hub/bithumbPrepump.ts)와 NEXUS 카드(PrepumpSec)가 같이 쓰는 모양과 셈.
 * 원천은 별도 파이썬 워처가 60초마다 원자적으로 덮어쓰는 ~/.local/state/bithumb_prepump/feed.json (v1, FEED_SPEC.md).
 * 카드의 헤드라인 숫자(top[0])와 목록은 같은 `top` 배열에서 나온다 — 둘이 어긋나지 않게(count-mismatch 규칙).
 * 금액은 원(KRW) 정수로 오고 화면에서 억/만으로 줄인다. 모의 기록만 — 실거래 경로는 없다.
 */
export const PREPUMP_STATES = ['signal', 'watch', 'quiet'] as const;
export type PrepumpState = (typeof PREPUMP_STATES)[number];
export const isPrepumpState = (v: unknown): v is PrepumpState => typeof v === 'string' && (PREPUMP_STATES as readonly string[]).includes(v);
export const STATE_LABEL: Record<PrepumpState, string> = { signal: '신호', watch: '관찰', quiet: '조용' };

/** generated_at 이 이보다 오래되면 '멈춤'(워처는 60초마다 쓴다). */
export const PREPUMP_STALE_MS = 5 * 60_000;

export interface PrepumpRow {
  sym: string;
  name: string;
  score: number;
  state: PrepumpState;
  price: number | null;
  ret15_pct: number | null;
  ret60_pct: number | null;
  /** 매수 5호가 잔량(원). */
  bid_krw: number | null;
  /** 매수 잔량이 평소의 몇 배인지. */
  bid_x: number | null;
  ask_krw: number | null;
  imb: number | null;
  krw60: number | null;
  vr60: number | null;
  buy15_pct: number | null;
  reasons: string[];
}

export interface PrepumpOpen { sym: string; entry_at: string | null; entry_px: number | null; size_krw: number | null; tp_px: number | null; sl_px: number | null; last_px: number | null; upnl_pct: number | null; wall_ref_krw: number | null }
export interface PrepumpClosed { sym: string; entry_at: string | null; exit_at: string | null; entry_px: number | null; exit_px: number | null; size_krw: number | null; pnl_krw: number | null; pnl_pct: number | null; why: string }
export interface PrepumpStats { since: string | null; trades: number | null; wins: number | null; pnl_krw: number | null; open: number | null }

export interface PrepumpFeed {
  version: number;
  generated_at: string | null;
  scan: { symbols: number | null; with_book: number | null; took_s: number | null; data_lag_s: number | null };
  rule: { name: string; signal_at: number | null; watch_at: number | null; trained: string; holdout: string };
  /** 점수 내림차순. 헤드라인 = top[0], 목록 = 같은 배열. */
  top: PrepumpRow[];
  paper: { lane: string; open: PrepumpOpen[]; closed: PrepumpClosed[]; stats: PrepumpStats } | null;
  backtest: { period: string; trades: number | null; win_rate_pct: number | null; pnl_krw: number | null; avg_pct: number | null; fp_per_day: number | null; note: string } | null;
  alerts_expected_per_day: number | null;
  telegram: 'on' | 'off' | null;
}

export interface PrepumpView {
  /** feed.json 을 읽었다. false 면 feed 는 null — 지어내지 않는다. */
  ready: boolean;
  feed: PrepumpFeed | null;
  /** feed.json 수정 시각(ISO) 또는 null. */
  file_mtime: string | null;
  error: string | null;
}

export const emptyPrepumpView = (error: string | null = null): PrepumpView => ({ ready: false, feed: null, file_mtime: null, error });

const trim = (s: string): string => s.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');

/** 원 → '1.2억' · '4,100만' · '16.2만' · '950원'. 부호는 그대로(음수 '-16.2만'). null → '—'. */
export function krw(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v), sign = v < 0 ? '-' : '';
  if (a >= 1e8) return `${sign}${trim((a / 1e8).toFixed(a >= 1e10 ? 0 : 1))}억`;
  if (a >= 1e6) return `${sign}${Math.round(a / 1e4).toLocaleString('en-US')}만`;
  if (a >= 1e4) return `${sign}${trim((a / 1e4).toFixed(1))}만`;
  return `${sign}${Math.round(a).toLocaleString('en-US')}원`;
}
/** 부호 붙은 금액: '+16.2만' · '-3,000원' · '0원'. */
export const krwSigned = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v > 0 ? `+${krw(v)}` : krw(v));

/** 억/만 글자 끝에 '원'을 붙인다('16.2만' → '16.2만원', '950원' · '—' 그대로). */
export const won = (s: string): string => (s === '—' || s.endsWith('원') ? s : `${s}원`);

/** 퍼센트: '+1.2%' · '-3.4%' · '0%'. */
export const pctSigned = (v: number | null | undefined, digits = 1): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const t = trim(v.toFixed(digits));
  return v > 0 ? `+${t}%` : `${t === '-0' ? '0' : t}%`;
};

/** 코인 가격(원): 1,234 · 392 · 45.7 · 0.0123 — 1000 미만은 유효 숫자 4자리 정도. */
export function price(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const digits = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : 4;
  return v.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** '평소 3.1배' 의 숫자 부분. */
export const times = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${trim(v.toFixed(1))}배`);

/** 점수 → 상태(피드가 state 를 안 줄 때, 규칙의 문턱으로). 문턱이 없으면 FEED_SPEC 기본 70/50. */
export const stateOf = (score: number, signalAt: number | null = 70, watchAt: number | null = 50): PrepumpState =>
  score >= (signalAt ?? 70) ? 'signal' : score >= (watchAt ?? 50) ? 'watch' : 'quiet';

/** generated_at 이 없거나 5분 넘게 오래되면 멈춤. */
export function isStale(generatedAt: string | null | undefined, now: number, limitMs = PREPUMP_STALE_MS): boolean {
  if (!generatedAt) return true;
  const t = Date.parse(generatedAt);
  return !Number.isFinite(t) || now - t > limitMs;
}

/** ISO → KST 'HH:MM' (오늘이 아니면 'MM-DD HH:MM'). */
export function kstClock(iso: string | null | undefined, now: number): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const k = new Date(t + 9 * 3600_000).toISOString();
  const today = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
  return k.slice(0, 10) === today ? k.slice(11, 16) : `${k.slice(5, 10)} ${k.slice(11, 16)}`;
}
