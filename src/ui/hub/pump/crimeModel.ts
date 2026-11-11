/** 운전 역분해 — labels and small derivations for the page (pure, tested in crimeModel.test.ts). */
import type { CrimeBoard, CrimeCaseRow, CrimeDisplayKind, CrimePredKind, CrimePredRow } from '../../../shared/crime-types';

export const PUMP_HASH = '#teardown';
/** `#teardown` (and the `#pump` alias, optionally `=CASE_ID`) opens the view. */
export const isPumpHash = (hash: string): boolean => /^#(?:teardown|pump)(?:=[^&]*)?$/.test(hash);
export const pumpHashCase = (hash: string): string | null => { const m = /^#(?:teardown|pump)=([\p{L}\p{N}_-]{1,40})$/u.exec(hash); return m ? m[1]! : null; };

/** The words the screen uses for the data's internal kinds: never 성공/실패. */
export const KIND_CLASS: Record<CrimeDisplayKind, string> = { '지속 펌핑': 'sustained', '단발 스파이크': 'spike', 급락: 'dump' };
export const gainText = (pct: number | null): string => (pct === null ? '—' : `${pct > 0 ? '+' : pct < 0 ? '-' : ''}${Math.abs(Math.round(pct)).toLocaleString('en-US')}%`);
export function hoursText(h: number | null): string {
  if (h === null) return '—';
  return h >= 48 ? `${(h / 24).toFixed(1)}일` : `${Math.round(h * 10) / 10}시간`;
}
export const retraceText = (pct: number | null): string => (pct === null ? '—' : pct >= 100 ? '전부 반납' : `${Math.round(pct)}% 반납`);
/** `11-08 13:15` out of an ISO KST stamp. */
export const kstShort = (iso: string | null): string => { const m = iso ? /^\d{4}-(\d\d-\d\d)T(\d\d:\d\d)/.exec(iso) : null; return m ? `${m[1]} ${m[2]}` : '—'; };
export const kstDay = (iso: string | null): string => { const m = iso ? /^\d{4}-(\d\d-\d\d)/.exec(iso) : null; return m ? m[1]! : '—'; };
export const bigPct = (v: number | null, d = 1): string => (v === null ? '—' : `${(v * 100).toFixed(v < 0.1 ? d : 0)}%`);
export const signedPct = (v: number | null, d = 1): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v * 100).toFixed(d)}%`);

export type CaseFilter = 'all' | CrimeDisplayKind;
export function filterCases(cases: readonly CrimeCaseRow[], f: CaseFilter, inPeriodOnly: boolean): CrimeCaseRow[] {
  return cases.filter((c) => (f === 'all' || c.displayKind === f) && (!inPeriodOnly || c.inPeriod));
}
export function countsOf(cases: readonly CrimeCaseRow[]): Record<CaseFilter, number> {
  return { all: cases.length, '지속 펌핑': cases.filter((c) => c.displayKind === '지속 펌핑').length, '단발 스파이크': cases.filter((c) => c.displayKind === '단발 스파이크').length, 급락: cases.filter((c) => c.displayKind === '급락').length };
}
/** SVG polyline points for a normalised close series inside w×h (auto-scaled to its own min/max). */
export function sparkPoints(vals: readonly number[], w = 84, h = 24): string {
  if (vals.length < 2) return '';
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  return vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 1 - ((v - lo) / span) * (h - 2)).toFixed(1)}`).join(' ');
}
export const chartUrl = (name: string): string => `/api/hub/crime-ledger/chart/${encodeURIComponent(name)}`;
export const chartKindLabel = (name: string): string => (name.endsWith('_flow.png') ? '플로우 (테이커·OI)' : '가격 · OI · 펀딩');

/** 예측 기록 보드: the four signal kinds, in card order. 「성공」 never appears; statuses are 적중/진행 중/실패/만료. */
export const PRED_KINDS: { kind: CrimePredKind; label: string; plain: string }[] = [
  { kind: 'ignite', label: '점화', plain: '거래량이 평소의 5배 넘게 터지며 1시간에 +4% 이상 오른 종목' },
  { kind: 'oi', label: 'OI 선적립', plain: '가격은 조용한데 미결제약정이 6시간 새 8% 이상 쌓이는 종목' },
  { kind: 'exhaust', label: '고점 소진', plain: '크게 오른 뒤 고점을 찍고 매수 힘이 빠지기 시작한 종목' },
  { kind: 'entry', label: '타점 제안', plain: '타점 탭이 진입·손절 가격을 미리 얼려 둔 제안' },
];
export interface PredCardView { kind: CrimePredKind; label: string; plain: string; today: number; updated: string }
export function predCards(b: CrimeBoard): PredCardView[] {
  return PRED_KINDS.map((k) => {
    const upd = k.kind === 'entry' ? (b.entryState === 'ready' ? b.entryUpdatedKst : null) : b.updatedKst;
    return { ...k, today: b.rows.filter((r) => r.kind === k.kind && r.day === b.todayKst).length, updated: upd ? kstShort(upd) : '' };
  });
}
/** Dates that have rows (newest first); today is always offered. */
export const predDays = (b: CrimeBoard): string[] => [...new Set([b.todayKst, ...b.rows.map((r) => r.day)])].sort().reverse();
export type PredTab = 'all' | CrimePredKind;
export const predRows = (b: CrimeBoard, day: string, tab: PredTab): CrimePredRow[] => b.rows.filter((r) => r.day === day && (tab === 'all' || r.kind === tab));
export const predTabCount = (b: CrimeBoard, day: string, tab: PredTab): number => predRows(b, day, tab).length;
export const priceText = (v: number | null): string => (v === null ? '—' : v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(4) : String(Number(v.toPrecision(4))));
export const kindLabel = (k: CrimePredKind): string => PRED_KINDS.find((x) => x.kind === k)!.label;
/** 현재가·수익 stay 「채점 대기」 until the 24h score lands; a watch-only 「OI 선적립」 has no profit at all. */
export const waitText = (r: CrimePredRow, v: string | null): string => (v !== null ? v : r.status === '진행 중' || r.status === '만료' ? '채점 대기' : '—');

/** 한 줄 결론: 오늘 신호 수(카드와 같은 집합)와 검증을 통과한 규칙 수만으로 만든다. */
export function verdictText(b: CrimeBoard, rules: readonly { badge: string }[]): string {
  const today = predCards(b).reduce((n, c) => n + c.today, 0), pass = rules.filter((r) => r.badge === '통과').length;
  const head = today === 0 ? '오늘 새 신호는 아직 없어요' : `오늘 신호 ${today}건`;
  if (rules.length === 0) return `${head} · 규칙 검증은 진행 중이에요`;
  return pass === 0 ? `${head} · 따라 사도 된다고 검증된 규칙은 아직 없어요` : `${head} · 검증을 통과한 규칙은 ${rules.length}개 중 ${pass}개예요`;
}
export interface PredCol { key: string; head: string; cell: (r: CrimePredRow) => string | null; tone?: (r: CrimePredRow) => 'pos' | 'neg' | ''; strong?: boolean }
const pctOrNull = (v: number | null): string | null => (v === null ? null : signedPct(v));
const toneOf = (v: number | null): 'pos' | 'neg' | '' => (v === null ? '' : v < 0 ? 'neg' : 'pos');
/** 예측 표의 열: 보여 줄 값이 하나도 없는 열은 통째로 뺀다(‘—’ 칸을 만들지 않는다). */
export const PRED_COLS: PredCol[] = [
  { key: 'signal', head: '신호가', cell: (r) => (r.signalPrice === null ? null : priceText(r.signalPrice)) },
  { key: 'high', head: '고점 대비', cell: (r) => pctOrNull(r.fromHighPct) },
  { key: 'week', head: '7일', cell: (r) => pctOrNull(r.weekPct) },
  { key: 'vol', head: '거래량', cell: (r) => (r.volX === null ? null : `${r.volX.toFixed(1)}배`) },
  { key: 'score', head: '점수', cell: (r) => (r.score === null ? null : r.score.toFixed(0)) },
  { key: 'now', head: '현재가', cell: (r) => (r.nowPrice === null ? null : priceText(r.nowPrice)) },
  { key: 'net', head: '수익(비용 후)', strong: true, cell: (r) => (r.kind === 'oi' ? null : pctOrNull(r.netPct)), tone: (r) => toneOf(r.netPct) },
];
export const visiblePredCols = (rows: readonly CrimePredRow[]): PredCol[] => PRED_COLS.filter((c) => rows.some((r) => c.cell(r) !== null));
