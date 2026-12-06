/**
 * SR × 켈리 페이퍼 루프 (~/jobs/sr-kelly-loop) 의 화면용 요약 — 읽기 전용, 모의 기록만.
 * 서버(hub/srPaper.ts)가 저널 파일(JSONL)·SR 스냅샷 머리·연구 상태 파일을 읽어 이 모양으로 만들고, 화면(SrPaperCard)이 그린다.
 * 여기엔 파일 경로·키·주문 필드가 없다: 종목 · 방향 · 가격 · R 값만.
 *
 * 규칙 (루프의 README 와 같음): 체결 = 결과 줄의 상태가 sl · tp · time 이고 비용 반영 R(net_R)이 숫자인 것, expired = 24시간 안에 체결 못 해 통계에서 뺀 것,
 * 결과 줄이 아직 없는 제안은 미결(체결 대기 또는 보유 중). 승률·평균 R 은 체결 건만으로 센다.
 */

/** v3a 를 판단하는 최소 전진 체결 수 (루틴 · 연구 보고서와 같은 100건). */
export const SR_PAPER_FWD_TARGET = 100;
/** 루프가 제안을 멈추는 SR 스냅샷 나이 (rules.yaml snapshot.max_age_h). */
export const SR_PAPER_MAX_AGE_H = 30;
/** 운영 SR 은 한 시간마다 새로 만든다 — 이만큼 넘으면 「갱신이 늦어요」. */
export const SR_PAPER_FRESH_H = 3;

export type SrPaperState = 'pending' | 'expired' | 'sl' | 'tp' | 'time';
export type SrPaperSide = 'long' | 'short';
export type SrPaperBookKey = 'v1' | 'v3a';

export interface SrPaperProposal {
  id: string; symbol: string; side: SrPaperSide;
  entry: number | null; sl: number | null; tp: number | null; rr: number | null;
  /** 제안 시각 (KST 문자열 그대로, `2026-12-04 09:14 KST`) 과 epoch ms. */
  tsKst: string | null; tsMs: number | null;
  state: SrPaperState;
  /** 체결돼 끝난 건의 비용 반영 R. 그 밖엔 null. */
  netR: number | null;
}

export interface SrPaperBook {
  /** 북 이름표. (이름을 key 로 두면 응답 정화기가 비밀 필드로 보고 지운다.) */
  book: SrPaperBookKey;
  /** 한국어 이름 + 규칙 한 줄. */
  label: string; rule: string;
  /** 저널 파일이 있는가 (v3a 는 쉬는 동안 파일이 아직 없을 수 있다). */
  journal: boolean;
  proposals: number; filled: number; expired: number; pending: number;
  wins: number; losses: number;
  winPct: number | null; sumR: number | null; meanR: number | null; bestR: number | null; worstR: number | null;
  /** 체결 건 / SR_PAPER_FWD_TARGET */
  target: number;
  firstKst: string | null;
  /** 마지막으로 끝난 체결 건. */
  last: { symbol: string; side: SrPaperSide; state: SrPaperState; netR: number | null; at: string | null } | null;
  /** 화면에 보일 제안: 오늘 것, 없으면 가장 최근 제안 날. */
  shownDay: string | null; shownIsToday: boolean; shown: SrPaperProposal[];
}

export interface SrPaperSnapshot {
  name: string;
  /** 스냅샷 파일이 스스로 적은 생성 시각(ISO). 없으면 파일 수정 시각. */
  createdAt: string; fromFile: boolean;
}

export interface SrPaperResearchVariant { name: string; meanR: number | null; n: number | null; ciLow: number | null; ciHigh: number | null; passed: boolean; note: string | null }
export interface SrPaperResearch {
  updated: string | null; testOpens: number | null; verdict: string; nextStep: string | null;
  variants: SrPaperResearchVariant[];
}

export interface SrPaperView {
  /** 서버가 이 값을 만든 시각 (ISO). */
  generatedAt: string;
  /** 운영 SR (`msg-sr-refresh` 가 쓰는 폴더)과 루프 자체 스냅샷 폴더의 가장 새 파일. */
  snapshots: { ops: SrPaperSnapshot | null; loop: SrPaperSnapshot | null };
  maxAgeH: number;
  books: SrPaperBook[];
  research: SrPaperResearch | null;
  /** 읽지 못한 것 (한국어 한 줄씩). 비어 있으면 모두 읽음. */
  notes: string[];
}

/* ───────── 순수 계산 (서버 · 테스트 공용) ───────── */

export interface RawProposal { id?: unknown; symbol?: unknown; side?: unknown; entry?: unknown; sl?: unknown; tp?: unknown; rr?: unknown; ts_kst?: unknown; ts_ms?: unknown }
export interface RawResult { id?: unknown; status?: unknown; net_R?: unknown; resolved_kst?: unknown; exit_ts?: unknown }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown, max = 40): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);
const r2 = (v: number): number => Math.round(v * 100) / 100;
const STATES = new Set<string>(['sl', 'tp', 'time', 'expired']);

/** `2026-12-04 09:14 KST` → `2026-12-04` (KST 날짜). 모르는 모양이면 null. */
export const dayOfKst = (s: string | null): string | null => { const m = s ? /^(\d{4}-\d{2}-\d{2})/.exec(s) : null; return m ? m[1]! : null; };
/** epoch ms → KST 날짜 `YYYY-MM-DD`. */
export const kstDay = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);

export function buildBook(book: SrPaperBookKey, meta: { label: string; rule: string }, proposalsRaw: RawProposal[] | null, resultsRaw: RawResult[] | null, nowMs: number): SrPaperBook {
  const journal = proposalsRaw !== null;
  const results = new Map<string, RawResult>();
  for (const r of resultsRaw ?? []) { const id = text(r.id, 64); if (id) results.set(id, r); }
  const props: SrPaperProposal[] = [];
  for (const p of proposalsRaw ?? []) {
    const id = text(p.id, 64); const symbol = text(p.symbol, 24); const side = p.side === 'long' || p.side === 'short' ? p.side : null;
    if (!id || !symbol || !side) continue;
    const res = results.get(id);
    const st = typeof res?.status === 'string' && STATES.has(res.status) ? (res.status as SrPaperState) : null;
    const netR = st && st !== 'expired' ? num(res?.net_R) : null;
    props.push({ id, symbol, side, entry: num(p.entry), sl: num(p.sl), tp: num(p.tp), rr: num(p.rr), tsKst: text(p.ts_kst, 32), tsMs: num(p.ts_ms), state: st ?? 'pending', netR });
  }
  const done = props.filter((p) => p.state !== 'pending' && p.state !== 'expired' && p.netR !== null);
  const rs = done.map((p) => p.netR as number);
  const sum = rs.reduce((a, b) => a + b, 0);
  const wins = rs.filter((v) => v > 0).length;
  const lastDone = [...done].sort((a, b) => (num(results.get(b.id)?.exit_ts) ?? 0) - (num(results.get(a.id)?.exit_ts) ?? 0))[0] ?? null;
  const today = kstDay(nowMs);
  const days = [...new Set(props.map((p) => dayOfKst(p.tsKst)).filter((d): d is string => d !== null))].sort();
  const shownDay = days.includes(today) ? today : days[days.length - 1] ?? null;
  return {
    book, label: meta.label, rule: meta.rule, journal,
    proposals: props.length, filled: done.length, expired: props.filter((p) => p.state === 'expired').length, pending: props.filter((p) => p.state === 'pending').length,
    wins, losses: done.length - wins,
    winPct: done.length ? Math.round((wins / done.length) * 100) : null,
    sumR: done.length ? r2(sum) : null, meanR: done.length ? r2(sum / done.length) : null,
    bestR: done.length ? r2(Math.max(...rs)) : null, worstR: done.length ? r2(Math.min(...rs)) : null,
    target: SR_PAPER_FWD_TARGET,
    firstKst: days[0] ?? null,
    last: lastDone ? { symbol: lastDone.symbol, side: lastDone.side, state: lastDone.state, netR: lastDone.netR, at: text(results.get(lastDone.id)?.resolved_kst, 32) } : null,
    shownDay, shownIsToday: shownDay === today,
    shown: shownDay ? props.filter((p) => dayOfKst(p.tsKst) === shownDay).sort((a, b) => (b.tsMs ?? 0) - (a.tsMs ?? 0)).slice(0, 12) : [],
  };
}

/** 연구 상태 파일(수기 갱신)을 안전한 모양으로. 모양이 다르면 null. */
export function cleanResearch(doc: unknown): SrPaperResearch | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const d = doc as Record<string, unknown>;
  const verdict = text(d.verdict, 200);
  if (!verdict) return null;
  const variants: SrPaperResearchVariant[] = [];
  if (Array.isArray(d.variants)) for (const v of d.variants.slice(0, 20)) {
    if (typeof v !== 'object' || v === null) continue;
    const o = v as Record<string, unknown>; const name = text(o.name, 40);
    if (!name) continue;
    variants.push({ name, meanR: num(o.mean_r), n: num(o.n), ciLow: num(o.ci_low), ciHigh: num(o.ci_high), passed: o.passed === true, note: text(o.note, 160) });
  }
  return { updated: text(d.updated, 32), testOpens: num(d.test_opens), verdict, nextStep: text(d.next_step, 200), variants };
}

/** 스냅샷 나이 (시간). 시각을 못 읽으면 null. */
export const snapshotAgeH = (s: SrPaperSnapshot | null, nowMs: number): number | null => {
  const t = s ? Date.parse(s.createdAt) : Number.NaN;
  return Number.isFinite(t) ? Math.max(0, (nowMs - t) / 3_600_000) : null;
};

/** 가장 새 스냅샷 하나 (운영 · 루프 중). 둘 다 없으면 null. */
export function newestSnapshot(v: Pick<SrPaperView, 'snapshots'>): { snap: SrPaperSnapshot; from: 'ops' | 'loop' } | null {
  const a = v.snapshots.ops; const b = v.snapshots.loop;
  const ta = a ? Date.parse(a.createdAt) : Number.NaN; const tb = b ? Date.parse(b.createdAt) : Number.NaN;
  const ra = Number.isFinite(ta) ? ta : -Infinity; const rb = Number.isFinite(tb) ? tb : -Infinity;
  if (a && (!b || ra >= rb)) return { snap: a, from: 'ops' };
  if (b) return { snap: b, from: 'loop' };
  return null;
}
