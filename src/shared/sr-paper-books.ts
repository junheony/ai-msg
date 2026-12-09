/**
 * 「전 북 페이퍼 기록」: SR 루프의 모든 페이퍼 북(기준 · 병렬 · 하락장 · 크라임 · 루프 북)과 감시기 가상 지정가를 한 장으로 모은 기록의 화면용 요약.
 * 서버(hub/srPaper.ts)가 기록 파일을 읽어 `cleanPaperBooks` 로 이 모양으로 줄이고, 카드(SrPaperBooks)가 그린다. 읽기 전용 · 모의 거래만.
 * 여기엔 파일 경로 · 스키마 이름 · 실행 필드 · 알림 대상이 없다: 이름 · 건수 · 가격 · R 값 · 한국어 문장만.
 */
import { WATCH_BOOK_KO, isDup, plainWatchText } from './sr-watch';

/** 기록이 이 시간(시간)보다 오래 안 바뀌면 낡음 (기록이 스스로 적은 값이 없을 때). */
export const SR_BOOKS_STALE_H = 26;
/** 이 체결 수가 쌓이기 전엔 표본 부족. */
export const SR_BOOKS_TARGET = 30;

export type SrPbSide = 'long' | 'short';
/** 일일 판정 전에 지금 가격으로 임시 계산한 결과 (장부엔 안 들어감). 계산이 실패했거나 없으면 null. */
export type SrPbProvisionalState = 'sl' | 'tp' | 'time' | 'expired' | 'pending' | 'open';
export interface SrPbProvisional { state: SrPbProvisionalState; /** 수수료 뺀 R. 아직 판정할 게 없으면 null. */ r: number | null; asOfKst: string | null }
export interface SrPbOpen { base: string; side: SrPbSide; entry: number | null; sl: number | null; tp: number | null; rr: number | null; proposedKst: string | null; provisional: SrPbProvisional | null }
export interface SrPbClosed { base: string; side: SrPbSide; status: 'sl' | 'tp' | 'time'; r: number | null; exitKst: string | null }
export interface SrPbCause { ko: string; n: number; sumR: number | null }
export interface SrPbBook {
  /** 이름표 (기준 · 병렬 · 하락장 · 크라임, 루프 북은 한국어 이름). */
  name: string; /** 규칙 한 줄 (한국어). */ desc: string;
  proposals: number; filled: number; wins: number; losses: number;
  winRate: number | null; sumR: number | null; meanR: number | null; expired: number; openN: number;
  thin: boolean;
  open: SrPbOpen[]; closed: SrPbClosed[]; causes: SrPbCause[];
}
export interface SrPbWatcher {
  generatedKst: string | null; active: number; open: number; pending: number; closedFilled: number; expired: number; wins: number; totalR: number | null; winRate: number | null; meanR: number | null;
  /** 수수료 뺀 합계 R (예전 기록엔 없음 → null). */ totalNetR: number | null;
  /** 진행 중 건 가운데 중복 개수 (기록이 준 값, 없으면 건별 표시를 센다 · 예전 기록은 0). */ dupsActive: number;
  /** 그 중 이미 체결된 중복 개수. */ dupsOpen: number;
}
export interface SrPbChange { dateKst: string; book: string; change: string; why: string }
export interface SrPaperBooksView {
  generatedAtMs: number | null; generatedAtKst: string | null; staleAfterH: number;
  btc: { close: number | null; sma200: number | null; regime: 'up' | 'down' | null; label: string } | null;
  books: SrPbBook[]; watcher: SrPbWatcher | null; changelog: SrPbChange[];
}

const obj = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = (v: unknown): number => { const n = num(v); return n === null ? 0 : n; };
const str = (v: unknown, max = 60): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const side = (v: unknown): SrPbSide | null => (v === 'long' || v === 'short' ? v : null);
const sym = (v: unknown): string | null => (typeof v === 'string' && /^[A-Z0-9]{2,24}$/.test(v) ? v.replace(/USDT$/, '') : null);
const bookName = (key: unknown, label: unknown): string => (typeof key === 'string' && WATCH_BOOK_KO[key]) || (typeof key === 'string' && key === 'watch' ? '감시기' : plainWatchText(label, 24) || '북');
/** 「v4 (하락장 롱 금지·손절 1.5ATR)」 → 괄호 안 규칙, 없으면 전체 */
const descOf = (label: unknown, d: unknown): string => {
  const l = typeof label === 'string' ? label : '';
  const m = /\(([^)]+)\)/.exec(l);
  return plainWatchText(m ? m[1] : (typeof d === 'string' && d ? d : l), 80).replace(/^[\s/·,\-–]+/, '');
};

/** 규칙 변경 글에 섞인 파일 경로·확장자·해시는 지운다 (개발자 문자열). */
const noPaths = (v: unknown, max: number): string =>
  plainWatchText(
    typeof v === 'string'
      ? v.replace(/[\w.\-]*\/[\w.\-/]*/g, ' ').replace(/[\w\-]+\.(?:md|json|jsonl|yaml|yml|sh|py|ts|tsx|js|csv|txt|log)\b/gi, ' ').replace(/\b[0-9a-f]{7,40}\b/g, ' ')
      : v,
    max,
  ).replace(/\(\s*(?:자세히)?\s*\)/g, ' ').replace(/\s+([,.)])/g, '$1').replace(/(?:[\s—·,-]*자세히)?[\s—·,(-]*$/, '');

const PROV = new Set(['sl', 'tp', 'time', 'expired', 'pending', 'open']);
/** 열린 건의 임시 결과. 상태를 모르거나 계산 실패(error)면 null → 화면엔 아무것도 안 그린다. */
export function cleanProvisional(raw: unknown): SrPbProvisional | null {
  const o = obj(raw);
  if (!o || typeof o.status !== 'string' || !PROV.has(o.status)) return null;
  return { state: o.status as SrPbProvisionalState, r: num(o.net_R), asOfKst: str(o.as_of_kst, 32) };
}

function cleanBook(raw: unknown): SrPbBook | null {
  const o = obj(raw);
  if (!o || typeof o.book !== 'string') return null;
  return {
    name: bookName(o.book, o.label_ko), desc: descOf(o.label_ko, o.desc_ko),
    proposals: int(o.proposals), filled: int(o.filled), wins: int(o.wins), losses: int(o.losses),
    winRate: num(o.win_rate), sumR: num(o.sum_R), meanR: num(o.mean_R), expired: int(o.expired), openN: int(o.open_n),
    thin: o.thin_sample === true || int(o.filled) < SR_BOOKS_TARGET,
    open: arr(o.open).map(obj).filter((x): x is Record<string, unknown> => x !== null).slice(0, 12).flatMap((x) => {
      const b = sym(x.symbol), sd = side(x.side); return b && sd ? [{ base: b, side: sd, entry: num(x.entry), sl: num(x.sl), tp: num(x.tp), rr: num(x.rr), proposedKst: str(x.proposed_kst, 32), provisional: cleanProvisional(x.provisional) }] : [];
    }),
    closed: arr(o.last_closed).map(obj).filter((x): x is Record<string, unknown> => x !== null).slice(0, 5).flatMap((x) => {
      const b = sym(x.symbol), sd = side(x.side); const st = x.status;
      return b && sd && (st === 'sl' || st === 'tp' || st === 'time') ? [{ base: b, side: sd, status: st, r: num(x.net_R), exitKst: str(x.exit_kst, 32) }] : [];
    }),
    causes: arr(o.causes).map(obj).filter((x): x is Record<string, unknown> => x !== null && typeof x.cause_ko === 'string').slice(0, 3)
      .map((x) => ({ ko: plainWatchText(x.cause_ko, 40), n: int(x.n), sumR: num(x.sum_R) })),
  };
}

function cleanWatcher(raw: unknown): SrPbWatcher | null {
  const o = obj(raw); const sm = obj(o?.summary);
  if (!o || !sm) return null;
  const pos = arr(o.open).map(obj).filter((x): x is Record<string, unknown> => x !== null && isDup(x.dup_of));
  const dupsOpen = pos.filter((x) => x.status === 'open').length;
  return {
    generatedKst: str(o.generated_kst, 32), active: int(sm.active), open: int(sm.open), pending: int(sm.pending), closedFilled: int(sm.closed_filled), expired: int(sm.expired), wins: int(sm.wins),
    totalR: num(sm.total_R), winRate: num(o.win_rate), meanR: num(o.mean_R),
    totalNetR: num(sm.total_net_R), dupsActive: Math.max(0, num(sm.dups_active) ?? pos.length), dupsOpen,
  };
}

/** 기록(JSON) → 화면용. 알아볼 수 없으면 null. */
export function cleanPaperBooks(doc: unknown): SrPaperBooksView | null {
  const d = obj(doc);
  if (!d || d.schema !== 'sr_paper_books_v1' || !Array.isArray(d.books)) return null;
  const btc = obj(d.btc);
  return {
    generatedAtMs: num(d.generated_ms), generatedAtKst: str(d.generated_kst, 32), staleAfterH: num(d.stale_after_h) ?? SR_BOOKS_STALE_H,
    btc: btc ? { close: num(btc.close_1d), sma200: num(btc.sma200), regime: btc.regime === 1 ? 'up' : btc.regime === -1 ? 'down' : null, label: plainWatchText(btc.label, 40) || '국면 계산 불가' } : null,
    books: d.books.map(cleanBook).filter((b): b is SrPbBook => b !== null),
    watcher: cleanWatcher(d.watcher),
    changelog: arr(d.changelog).map(obj).filter((x): x is Record<string, unknown> => x !== null && typeof x.change_ko === 'string').slice(0, 5)
      .map((x) => ({ dateKst: str(x.date_kst, 12) ?? '', book: bookName(x.book, null), change: noPaths(x.change_ko, 160), why: noPaths(x.why_ko, 160) })),
  };
}

export const booksAgeH = (b: Pick<SrPaperBooksView, 'generatedAtMs'>, nowMs: number): number | null => (b.generatedAtMs === null ? null : Math.max(0, (nowMs - b.generatedAtMs) / 3_600_000));
export const booksStale = (b: Pick<SrPaperBooksView, 'generatedAtMs' | 'staleAfterH'>, nowMs: number): boolean => { const a = booksAgeH(b, nowMs); return a === null || a > b.staleAfterH; };

/** 감시기 줄에 쓸 건수: 중복을 뺀 진행 · 체결 수. 뺀 개수는 따로. */
export function watcherCounts(w: Pick<SrPbWatcher, 'active' | 'open' | 'closedFilled' | 'dupsActive' | 'dupsOpen'>): { active: number; filled: number; dups: number } {
  return { active: Math.max(0, w.active - w.dupsActive), filled: Math.max(0, w.open - w.dupsOpen) + w.closedFilled, dups: w.dupsActive };
}
