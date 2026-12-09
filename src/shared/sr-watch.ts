/**
 * SR 진입자리 감시 (~/jobs/sr-kelly-loop 의 감시 기록) 의 화면용 요약 — 읽기 전용, 모의 기록만.
 * 서버(hub/srPaper.ts)가 감시 기록 파일을 읽어 `cleanWatch` 로 이 모양으로 줄이고, 화면(SrWatchSection)이 그린다.
 * 여기엔 파일 경로 · 스키마 이름 · 영어 내부 이름표가 없다: 코인 · 방향 · 가격 · R 값 · 한국어 문장만.
 * 읽지 못하거나 모양이 다르면 null — 카드는 깨지지 않고 「읽지 못했어요」 를 보인다.
 */

/** 감시 기록이 이 시간보다 오래 안 바뀌면 「감시 멈춤」(낡음). */
export const SR_WATCH_STALE_H = 2;

export type SrWatchState = '진입자리' | '근접' | '관망';
export type SrWatchSide = 'long' | 'short';

export interface SrWatchSetup {
  /** 이 셋업을 통과시킨 북의 한국어 이름 (예: 기준 · 하락장 · 크라임). */
  books: string[];
  side: SrWatchSide;
  /** 지정가. 크라임은 2분할이라 2개. */
  entries: number[];
  sl: number | null; tp: number | null; rr: number | null;
  /** 존 점수 0~100 (관측용). */
  score: number | null;
  /** 진입까지 걸리는 시간 중앙값(시간). */
  entryEtaH: number | null;
}

export type SrWatchTrend = 'up' | 'down' | 'flat';
export interface SrWatchRow {
  base: string; /** 선물 심볼 (차트 · SR 구간 조회용). */ symbol: string; watched: boolean; price: number | null;
  /** 4시간 추세. */ trend: SrWatchTrend | null;
  /** 가장 가까운 존까지 거리 (ATR 배수). */ zoneAtr: number | null;
  state: SrWatchState; reason: string;
  setup: SrWatchSetup | null;
  /** 크라임 레이더가 🔴/🟠 로 보는 코인. */
  crimeFlag: boolean;
  /** 크라임 레이더 단계 (이모지 뺀 한국어). */
  crimePhase: string | null;
}

export type SrWatchVposStatus = 'pending' | 'open';
export type SrWatchExitStatus = 'tp' | 'sl' | 'be' | 'time' | 'expired';

export interface SrWatchVpos {
  base: string; side: SrWatchSide; books: string[];
  status: SrWatchVposStatus;
  entries: number[]; legsFilled: number; legsTotal: number;
  avgFill: number | null; sl: number | null; tp1: number | null; tp: number | null; tp1Done: boolean;
  realizedR: number | null;
  /** 수수료·슬리피지를 뺀 R (예전 기록엔 없음 → null). */ netR: number | null;
  /** 같은 코인·방향이 이미 열려 있을 때 겹쳐 만들어진 중복 건 (예전 기록엔 없음 → false). */ dup: boolean;
  createdKst: string | null; expiryKst: string | null; holdUntilKst: string | null;
}
export interface SrWatchClosed {
  base: string; side: SrWatchSide; books: string[];
  status: SrWatchExitStatus; r: number | null; /** 수수료 뺀 R (없으면 null). */ netR: number | null; dup: boolean; atKst: string | null; avgFill: number | null; px: number | null;
}
export interface SrWatchSummary {
  active: number; open: number; pending: number; closedFilled: number; expired: number; wins: number; totalR: number | null;
  /** 수수료 뺀 합계 R (예전 기록엔 없음 → null). */ totalNetR: number | null;
  /** 진행 중인 건 가운데 중복 개수 (기록이 알려 준 값, 없으면 null → 건별 표시로 센다). */ dupsActive: number | null;
}
export interface SrWatchAlert { atKst: string | null; text: string; delivered: boolean }

export interface SrWatchView {
  generatedAtMs: number | null; generatedAtKst: string | null;
  srAgeH: number | null; srStale: boolean; srMaxAgeH: number | null;
  btc: { price: number | null; label: string; regime: 'up' | 'down' | null; distPct: number | null; gates: { book: string; rule: string }[] };
  radar: { ageH: number | null; stale: boolean } | null;
  counts: { entry: number; near: number; wait: number };
  rows: SrWatchRow[];
  virtual: { summary: SrWatchSummary; open: SrWatchVpos[]; closed: SrWatchClosed[] };
  alerts: SrWatchAlert[];
  /** 감시 스크립트가 알려 준 오류 개수 (문장은 화면에 안 싣는다). */
  errorCount: number;
}

/* ───────── 한국어 정리 ───────── */

export const WATCH_BOOK_KO: Record<string, string> = { v1: '기준', v3a: '병렬', v4: '하락장', crime: '크라임' };
const bookKo = (b: unknown): string | null => (typeof b === 'string' ? (WATCH_BOOK_KO[b] ?? null) : null);

/** 감시 기록 문장 속 영어 이름표를 한국어로: 북 이름 · SL/TP · R:R · 4H · [PAPER] 접두. */
export function plainWatchText(s: unknown, max = 200): string {
  if (typeof s !== 'string') return '';
  return s
    .replace(/^\s*\[PAPER\]\s*/i, '')
    .replace(/\bv3a\b/g, WATCH_BOOK_KO.v3a!).replace(/\bv1\b/g, WATCH_BOOK_KO.v1!).replace(/\bv4\b/g, WATCH_BOOK_KO.v4!).replace(/\bcrime\b/gi, WATCH_BOOK_KO.crime!)
    .replace(/\bR:R\b/g, '손익비').replace(/\bSL\b/g, '손절').replace(/\bTP1\b/g, '목표1').replace(/\bTP2\b/g, '목표2').replace(/\bTP\b/g, '목표')
    .replace(/\b4H\b/g, '4시간').replace(/\b1D\b/g, '일봉')
    .replace(/(\d)h\b/g, '$1시간')
    .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]\uFE0F?/gu, '')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}
/** 「🔴 마크업 진행」 → 「마크업 진행」 */
const stripEmoji = (s: unknown): string | null => (typeof s === 'string' ? (s.replace(/^[^\p{L}\p{N}]+/u, '').trim().slice(0, 40) || null) : null);

/* ───────── 정리 (서버 · 테스트 공용) ───────── */

const obj = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 60): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const side = (v: unknown): SrWatchSide | null => (v === 'long' || v === 'short' ? v : null);
const base = (o: Record<string, unknown>): string | null => {
  const b = str(o.base, 20) ?? (typeof o.symbol === 'string' ? o.symbol.replace(/USDT$/, '').slice(0, 20) : null);
  return b && /^[A-Z0-9]{1,20}$/.test(b) ? b : null;
};
const books = (v: unknown): string[] => [...new Set(arr(v).map(bookKo).filter((x): x is string => x !== null))];
const prices = (v: unknown): number[] => arr(v).map(num).filter((x): x is number => x !== null);

function cleanSetup(raw: unknown): SrWatchSetup | null {
  const o = obj(raw); const sd = o && side(o.side);
  if (!o || !sd) return null;
  const eta = obj(obj(o.eta)?.entry);
  return { books: books([o.book]), side: sd, entries: prices(o.entries), sl: num(o.sl), tp: num(o.tp), rr: num(o.rr), score: num(o.zone_score), entryEtaH: num(eta?.med_h) };
}

function cleanRow(raw: unknown): SrWatchRow | null {
  const o = obj(raw); const b = o && base(o);
  if (!o || !b) return null;
  const state = o.state === '진입자리' || o.state === '근접' || o.state === '관망' ? o.state : null;
  if (!state) return null;
  const best = cleanSetup(o.best);
  // 같은 방향 셋업을 통과시킨 북을 모두 모은다 (기준 + 하락장 처럼 같은 존이면 한 줄).
  const allBooks = best ? [...new Set([...best.books, ...arr(o.setups).map(obj).filter((s) => s && s.side === (o.best as { side?: unknown }).side).flatMap((s) => books([s!.book]))])] : [];
  const crime = obj(o.crime);
  return {
    base: b, symbol: `${b}USDT`, watched: o.watched === true, price: num(o.price), state,
    trend: ((t) => (t === 1 ? 'up' : t === -1 ? 'down' : t === 0 ? 'flat' : null))(num(obj(o.trend)?.t4)), zoneAtr: num(o.nearest_zone_atr), reason: plainWatchText(o.reason, 160),
    setup: best ? { ...best, books: allBooks } : null,
    crimeFlag: crime?.flag === true, crimePhase: stripEmoji(crime?.phase),
  };
}

function cleanVpos(raw: unknown): SrWatchVpos | null {
  const o = obj(raw); const b = o && base(o); const sd = o && side(o.side);
  if (!o || !b || !sd || (o.status !== 'pending' && o.status !== 'open')) return null;
  const legs = arr(o.legs);
  return {
    base: b, side: sd, books: books(o.books), status: o.status,
    entries: prices(o.entries), legsFilled: legs.filter((l) => l === 'filled').length, legsTotal: legs.length,
    avgFill: num(o.avg_fill), sl: num(o.sl), tp1: num(o.tp1), tp: num(o.tp), tp1Done: o.tp1_done === true, realizedR: num(o.realized_R),
    netR: num(o.net_R), dup: isDup(o.dup_of),
    createdKst: str(o.created_kst, 32), expiryKst: str(o.expiry_kst, 32), holdUntilKst: str(o.hold_until_kst, 32),
  };
}
/** `dup_of` 가 비어 있지 않은 문자열이면 중복 건. */
export const isDup = (v: unknown): boolean => typeof v === 'string' && v.length > 0;
const EXITS = new Set(['tp', 'sl', 'be', 'time', 'expired']);
function cleanClosed(raw: unknown): SrWatchClosed | null {
  const o = obj(raw); const b = o && base(o); const sd = o && side(o.side); const ex = o && obj(o.exit);
  if (!o || !b || !sd || !ex || typeof ex.status !== 'string' || !EXITS.has(ex.status)) return null;
  return { base: b, side: sd, books: books(o.books), status: ex.status as SrWatchExitStatus, r: num(ex.R), netR: num(o.net_R), dup: isDup(o.dup_of), atKst: str(ex.ts_kst, 32), avgFill: num(o.avg_fill), px: num(ex.px) };
}

/** 감시 기록(JSON) → 화면용. 알아볼 수 없으면 null. */
export function cleanWatch(doc: unknown): SrWatchView | null {
  const d = obj(doc);
  if (!d || d.schema !== 'sr_watch_status_v1' || !Array.isArray(d.rows)) return null;
  const btc = obj(d.btc); const radar = obj(d.radar); const vt = obj(d.virtual); const sm = obj(vt?.summary); const counts = obj(d.counts);
  const gates = obj(btc?.gates);
  const rows = d.rows.map(cleanRow).filter((r): r is SrWatchRow => r !== null);
  const count = (s: SrWatchState): number => num(counts?.[s]) ?? rows.filter((r) => r.state === s).length;
  return {
    generatedAtMs: num(d.generated_at_ms), generatedAtKst: str(d.generated_at_kst, 32),
    srAgeH: num(d.sr_age_h), srStale: d.sr_stale === true, srMaxAgeH: num(d.sr_max_age_h),
    btc: {
      price: num(btc?.price), label: plainWatchText(btc?.label, 40) || '국면 계산 불가',
      regime: btc?.regime === 1 ? 'up' : btc?.regime === -1 ? 'down' : null, distPct: num(btc?.dist_pct),
      gates: gates ? Object.entries(gates).filter(([k, v]) => bookKo(k) !== null && typeof v === 'string').map(([k, v]) => ({ book: bookKo(k)!, rule: plainWatchText(v, 40) })) : [],
    },
    radar: radar ? { ageH: num(radar.age_h), stale: radar.stale === true } : null,
    counts: { entry: count('진입자리'), near: count('근접'), wait: count('관망') },
    rows,
    virtual: {
      summary: {
        active: num(sm?.active) ?? 0, open: num(sm?.open) ?? 0, pending: num(sm?.pending) ?? 0, closedFilled: num(sm?.closed_filled) ?? 0,
        expired: num(sm?.expired) ?? 0, wins: num(sm?.wins) ?? 0, totalR: num(sm?.total_R),
        totalNetR: num(sm?.total_net_R), dupsActive: num(sm?.dups_active),
      },
      open: arr(vt?.open).map(cleanVpos).filter((x): x is SrWatchVpos => x !== null),
      closed: arr(vt?.closed).map(cleanClosed).filter((x): x is SrWatchClosed => x !== null).slice(0, 20),
    },
    alerts: arr(d.recent_alerts).map(obj).filter((a): a is Record<string, unknown> => a !== null && typeof a.text === 'string')
      .slice(0, 10).map((a) => ({ atKst: str(a.ts_kst, 32), text: plainWatchText(a.text, 220), delivered: a.delivered !== false })),
    errorCount: arr(d.errors).length,
  };
}

/** 감시 기록 나이(시간). 시각을 모르면 null. */
export function watchAgeH(w: Pick<SrWatchView, 'generatedAtMs'>, nowMs: number): number | null {
  return w.generatedAtMs === null ? null : Math.max(0, (nowMs - w.generatedAtMs) / 3_600_000);
}
/** 2시간 넘게 안 바뀌었거나 시각을 모르면 낡음. */
export const watchIsStale = (w: Pick<SrWatchView, 'generatedAtMs'>, nowMs: number): boolean => { const a = watchAgeH(w, nowMs); return a === null || a > SR_WATCH_STALE_H; };

/**
 * 가상 포지션 건수에서 중복을 뺀 값. 「진행」 은 중복을 빼고, 빠진 개수는 따로 알려 준다.
 * 중복 개수는 기록이 준 값(dups_active)이 있으면 그것, 없으면 건별 표시를 센다. 둘 다 없으면 0 → 예전 기록은 그대로.
 */
export function vposCounts(v: Pick<SrWatchView['virtual'], 'summary' | 'open'>): { active: number; open: number; pending: number; dups: number } {
  const sm = v.summary;
  const dupOpen = v.open.filter((p) => p.dup && p.status === 'open').length;
  const dupPending = v.open.filter((p) => p.dup && p.status === 'pending').length;
  const dups = Math.max(0, sm.dupsActive ?? dupOpen + dupPending);
  return { active: Math.max(0, sm.active - dups), open: Math.max(0, sm.open - dupOpen), pending: Math.max(0, sm.pending - dupPending), dups };
}
