/**
 * 토큰 VC 지표 — FDV/유통 비율 뷰 + 언락 캘린더 파싱·표시. 순수 함수(I/O·네트워크 없음).
 * 입력 모양은 server/hub/coinMeta 의 CoinMarketRow 와 binance-coach-types 의 CoachFdv 가 공통으로 가진 필드 이름을 그대로 쓴다
 * (priceUsd, mcapUsd, fdvUsd, circulating, totalSupply, maxSupply). 없는 값은 null — 가짜 숫자로 채우지 않는다.
 */

export const LOW_FLOAT_RATIO = 0.3;
/** 큰 언락 기준(추정): 유통량 대비 2% 이상 또는 $1M 이상. */
export const BIG_UNLOCK_PCT = 2;
export const BIG_UNLOCK_USD = 1_000_000;

/** CoinMarketRow · CoachFdv 둘 다 이 모양을 만족한다(필요한 필드만). */
export interface FdvInput {
  priceUsd?: number | null; mcapUsd?: number | null; fdvUsd?: number | null;
  circulating?: number | null; totalSupply?: number | null; maxSupply?: number | null;
}

export interface FdvView {
  mcapUsd: number | null;
  fdvUsd: number | null;
  /** 시총/FDV, 0..1. 둘 중 하나라도 없으면 null. */
  circRatio: number | null;
  /** 유통량/(최대 또는 총 공급량) 0..100, 없으면 시총/FDV 로 대체, 그래도 없으면 null. */
  unlockedPct: number | null;
  unlockedLabel: string | null;
  /** circRatio < 0.3. 비율을 모르면 false(판단 보류). */
  lowFloat: boolean;
  label: string | null;
}

const pos = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** coinMeta 의 fdvFromRow 와 같은 순서: 출처 FDV → 가격×총공급 → 가격×최대공급. */
export function fdvView(row: FdvInput | null | undefined): FdvView {
  const price = pos(row?.priceUsd), circ = pos(row?.circulating);
  const mcap = pos(row?.mcapUsd) ?? (price !== null && circ !== null ? price * circ : null);
  const total = pos(row?.totalSupply), max = pos(row?.maxSupply);
  const fdv = pos(row?.fdvUsd) ?? (price !== null && total !== null ? price * total : price !== null && max !== null ? price * max : null);
  const circRatio = mcap !== null && fdv !== null ? clamp01(mcap / fdv) : null;
  const denom = max ?? total;
  const unlocked = circ !== null && denom !== null ? clamp01(circ / denom) : circRatio;
  const unlockedPct = unlocked === null ? null : Math.round(unlocked * 100);
  const lowFloat = circRatio !== null && circRatio < LOW_FLOAT_RATIO;
  const unlockedLabel = unlockedPct === null ? null : `유통 ${unlockedPct}%`;
  let label: string | null = null;
  if (unlockedLabel !== null) {
    label = `${unlockedLabel} · ${lowFloat ? 'FDV 대비 시총 낮음 — 물량 부담 가능' : circRatio !== null ? 'FDV 대비 시총 비중 보통 이상' : '언락 규모 추가 확인 필요'}`;
  } else if (fdv !== null || mcap !== null) label = '유통 비율 확인 불가 (시총 또는 FDV 한쪽만 있음)';
  return { mcapUsd: mcap, fdvUsd: fdv, circRatio: circRatio === null ? null : Math.round(circRatio * 1000) / 1000, unlockedPct, unlockedLabel, lowFloat, label };
}

/** coinMeta 가 만든 행(CoinMarketRow)·카드 블록(CoachFdv) → FdvInput. 필드 이름이 같아 필요한 값만 골라 복사한다. */
export function fdvInputFrom(x: FdvInput | null | undefined): FdvInput {
  return { priceUsd: x?.priceUsd ?? null, mcapUsd: x?.mcapUsd ?? null, fdvUsd: x?.fdvUsd ?? null, circulating: x?.circulating ?? null, totalSupply: x?.totalSupply ?? null, maxSupply: x?.maxSupply ?? null };
}

// ───────────────────────── 언락 캘린더 (파싱·표시만, 수집 없음) ─────────────────────────

export interface UnlockEvent {
  symbol: string;
  atMs: number;
  amountTokens?: number;
  pctOfCirculating?: number;
  pctOfMax?: number;
  usd?: number;
  source: string;
  kind?: string;
}

export interface UpcomingUnlock extends UnlockEvent { daysLeft: number; big: boolean; label: string }

const asNum = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') { const n = Number(v.replace(/[,%$\s]/g, '')); return v.trim() !== '' && Number.isFinite(n) ? n : undefined; }
  return undefined;
};
const asStr = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const firstOf = (r: Record<string, unknown>, keys: readonly string[]): unknown => { for (const k of keys) if (r[k] !== undefined && r[k] !== null) return r[k]; return undefined; };

/** 날짜: 10자리 초·13자리 밀리초 숫자/문자열, 또는 ISO 문자열. 못 읽으면 undefined. */
export function parseWhen(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : undefined;
  if (n !== undefined) { if (!Number.isFinite(n) || n <= 0) return undefined; return n < 1e11 ? Math.round(n * 1000) : Math.round(n); }
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : undefined; }
  return undefined;
}

/** 공개 JSON 의 흔한 필드 이름을 너그럽게 읽는다. 심볼·날짜가 없는 행은 버린다(가짜로 채우지 않음). */
export function normalizeUnlockRows(raw: unknown[], source: string): UnlockEvent[] {
  const out: UnlockEvent[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!isRec(r)) continue;
    const symbol = asStr(firstOf(r, ['symbol', 'ticker', 'token', 'coin']))?.toUpperCase();
    const atMs = parseWhen(firstOf(r, ['date', 'unlock_date', 'unlockDate', 'timestamp', 'time', 'at', 'ts']));
    if (!symbol || atMs === undefined) continue;
    const ev: UnlockEvent = { symbol, atMs, source };
    const amount = asNum(firstOf(r, ['amount', 'tokens', 'amountTokens', 'unlock_amount', 'unlockTokens']));
    const pctC = asNum(firstOf(r, ['percent', 'pct', 'percent_of_circulating', 'pctOfCirculating', 'circ_pct']));
    const pctM = asNum(firstOf(r, ['percent_of_max', 'pctOfMax', 'max_pct', 'percent_of_total']));
    const usd = asNum(firstOf(r, ['usd', 'value', 'value_usd', 'unlock_value', 'valueUsd']));
    const kind = asStr(firstOf(r, ['kind', 'type', 'category', 'allocation']));
    if (amount !== undefined && amount >= 0) ev.amountTokens = amount;
    if (pctC !== undefined && pctC >= 0) ev.pctOfCirculating = pctC;
    if (pctM !== undefined && pctM >= 0) ev.pctOfMax = pctM;
    if (usd !== undefined && usd >= 0) ev.usd = usd;
    if (kind) ev.kind = kind;
    out.push(ev);
  }
  return out;
}

const DAY_MS = 86_400_000;
const fmtUsd = (n: number): string => (n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`);
const fmtPct = (n: number): string => `${Math.round(n * 10) / 10}%`;

export const isBigUnlock = (e: UnlockEvent): boolean => (e.pctOfCirculating !== undefined && e.pctOfCirculating >= BIG_UNLOCK_PCT) || (e.usd !== undefined && e.usd >= BIG_UNLOCK_USD);

export function unlockLabel(e: UnlockEvent, nowMs: number): string {
  const d = Math.ceil((e.atMs - nowMs) / DAY_MS);
  const when = d <= 0 ? '오늘' : d === 1 ? '내일' : `${d}일 뒤`;
  const parts = [`${when} 언락`];
  if (e.pctOfCirculating !== undefined) parts.push(`유통량의 ${fmtPct(e.pctOfCirculating)}`);
  else if (e.pctOfMax !== undefined) parts.push(`최대 공급의 ${fmtPct(e.pctOfMax)}`);
  if (e.usd !== undefined) parts.push(fmtUsd(e.usd));
  if (e.kind) parts.push(e.kind);
  return parts.join(' · ') + (isBigUnlock(e) ? ' — 큰 물량(추정 기준)' : '');
}

/** 지금부터 horizonDays 안의 언락을 시각 오름차순으로. 지난 이벤트는 제외. 없으면 []. */
export function upcomingUnlocks(events: readonly UnlockEvent[], nowMs: number, horizonDays = 30, symbol?: string): UpcomingUnlock[] {
  const sym = symbol?.toUpperCase();
  return events
    .filter((e) => (sym === undefined || e.symbol === sym) && e.atMs >= nowMs - 0 && e.atMs <= nowMs + horizonDays * DAY_MS)
    .sort((a, b) => a.atMs - b.atMs)
    .map((e) => ({ ...e, daysLeft: Math.max(0, Math.ceil((e.atMs - nowMs) / DAY_MS)), big: isBigUnlock(e), label: unlockLabel(e, nowMs) }));
}

/** 한 줄 요약(가장 가까운 언락). 이벤트가 없으면 null — 화면에서 숨긴다. */
export function unlockLine(symbol: string, events: readonly UnlockEvent[], nowMs: number, horizonDays = 30): string | null {
  const next = upcomingUnlocks(events, nowMs, horizonDays, symbol)[0];
  return next ? next.label : null;
}

/** 원하는 심볼 중 이벤트 데이터가 (어떤 날짜든) 있는 것 / 없는 것. */
export function coverage(symbolsWanted: readonly string[], events: readonly UnlockEvent[]): { covered: string[]; missing: string[] } {
  const have = new Set(events.map((e) => e.symbol));
  const covered: string[] = [], missing: string[] = [];
  for (const s of symbolsWanted) (have.has(s.toUpperCase()) ? covered : missing).push(s);
  return { covered, missing };
}
