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
/** 운영 SR 이 이만큼(26시간) 넘게 끊기면 루프 자체 스냅샷(예비 파일)을 쓰기 시작한다 (오너 12/09). 그 전에는 예비 파일은 쓰지 않는다. */
export const SR_LOOP_BACKUP_AFTER_H = 26;

/** 운영 SR 은 한 시간마다 새로 만든다 — 이만큼 넘으면 「갱신이 늦어요」. */
export const SR_PAPER_FRESH_H = 3;

import type { SrWatchView } from './sr-watch';
import type { SrPaperBooksView } from './sr-paper-books';

export type SrPaperState = 'pending' | 'expired' | 'sl' | 'tp' | 'time';
export type SrPaperSide = 'long' | 'short';
/** 북 이름표: 고정 4개 + 루프가 만든 북(v5…, crime2…). */
export type SrPaperBookKey = 'v1' | 'v3a' | 'v4' | 'crime' | (string & Record<never, never>);
/** 루프 단계: 기준(비교용) · 병렬 · 전진 시험 · 전진 통과 · 종료. */
export type SrPaperStage = 'control' | 'parallel' | 'forward_trial' | 'forward_pass' | 'retired';
const STAGES = new Set<string>(['control', 'parallel', 'forward_trial', 'forward_pass', 'retired']);

export interface SrPaperProposal {
  id: string; symbol: string; side: SrPaperSide;
  entry: number | null; sl: number | null; tp: number | null; rr: number | null;
  /** 제안 시각 (KST 문자열 그대로, `2026-12-04 09:14 KST`) 과 epoch ms. */
  tsKst: string | null; tsMs: number | null;
  state: SrPaperState;
  /** 체결돼 끝난 건의 비용 반영 R. 그 밖엔 null. */
  netR: number | null;
  /** SR 존 점수 (zone_score, 0~100). 없으면 null. */
  score: number | null;
  /** 진입 · 목표 · 손절에 닿기까지 걸리는 시간의 중앙값 (시간 단위, 90일 과거 분포). 못 구한 칸은 null, 통째로 없으면 null. */
  eta: SrPaperEta | null;
  /** 체결 기한 · 보유 한도 (KST 문자열 `12/09 09:25 KST`). */
  fillExpiryKst: string | null; holdExpiryKst: string | null;
  /** 크라임 2분할 묶음 id · 몇 번째 다리 · 전체 다리 수. 묶음이 아니면 모두 null. */
  group: string | null; leg: number | null; nLegs: number | null;
}
export interface SrPaperEta { entryMedH: number | null; tpMedH: number | null; slMedH: number | null }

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
  /** 루프 단계 (모르면 null). */
  stage: SrPaperStage | null;
  /** 서로 다른 2분할 묶음 수 (묶음이 없으면 0). */
  groups: number;
  /** 가장 최근 실행 기록 (runs_<북>.jsonl 마지막 줄): 시각 · 사유 (파일 이름·경로는 뺌). 쉬는 날의 이유가 여기 담긴다. */
  runKst: string | null; runNote: string | null;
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

/** 루프 상태 (loop_status.json, 스키마 sr_loop_status_v1) 를 화면용으로 정화한 것. */
export interface SrLoopStats { n: number | null; meanR: number | null }
export interface SrLoopCandidate {
  week: string | null; baseBook: string | null; cause: string | null;
  /** `경로: 이전 → 값` 한 줄. */
  change: string | null;
  verdict: 'pass' | 'fail' | 'pending'; reason: string | null; newBook: string | null; testedKst: string | null;
}
export interface SrLoopGate {
  trainBase: SrLoopStats | null; trainCand: SrLoopStats | null; trainPassed: boolean | null;
  evalBase: SrLoopStats | null; evalCand: SrLoopStats | null;
  evalCiLow: number | null; evalCiHigh: number | null; ciUnit: string | null; alpha: number | null;
}
export interface SrLoopStatus {
  generatedAt: string | null;
  topCause: { book: string; cause: string; n: number | null; sumR: number | null } | null;
  candidate: SrLoopCandidate | null;
  gate: SrLoopGate | null;
  /** 전진 시험 · 전진 통과 중인 루프 북 이름들. */
  activeBooks: string[];
  history: { week: string | null; baseBook: string | null; change: string | null; verdict: 'pass' | 'fail' | 'pending'; reason: string | null }[];
  nextStep: string | null;
}

export interface SrPaperView {
  /** 서버가 이 값을 만든 시각 (ISO). */
  generatedAt: string;
  /** 운영 SR (`msg-sr-refresh` 가 쓰는 폴더)과 루프 자체 스냅샷 폴더의 가장 새 파일. */
  snapshots: { ops: SrPaperSnapshot | null; loop: SrPaperSnapshot | null };
  maxAgeH: number;
  books: SrPaperBook[];
  research: SrPaperResearch | null;
  /** 자가개선 루프 상태. 파일이 없거나 모양이 다르면 null. */
  loop: SrLoopStatus | null;
  /** 읽지 못한 것 (한국어 한 줄씩). 비어 있으면 모두 읽음. */
  notes: string[];
  /** 「감시 중 / 진입자리」: 감시 기록. null = 파일이 없거나 읽지 못함 (카드가 말로 알린다). 없음(undefined) = 이 필드를 모르는 예전 서버. */
  watch?: SrWatchView | null;
  /** 「전 북 페이퍼 기록」. null = 파일이 없거나 읽지 못함, 없음(undefined) = 이 필드를 모르는 예전 서버. */
  paperBooks?: SrPaperBooksView | null;
}

/* ───────── 순수 계산 (서버 · 테스트 공용) ───────── */

export interface RawProposal {
  id?: unknown; symbol?: unknown; side?: unknown; entry?: unknown; sl?: unknown; tp?: unknown; rr?: unknown; ts_kst?: unknown; ts_ms?: unknown;
  zone_score?: unknown; time_est?: unknown; fill_expiry_kst?: unknown; hold_expiry_max_kst?: unknown; group?: unknown; leg?: unknown; n_legs?: unknown;
}
export interface RawResult { id?: unknown; status?: unknown; net_R?: unknown; resolved_kst?: unknown; exit_ts?: unknown }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown, max = 40): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);
const r2 = (v: number): number => Math.round(v * 100) / 100;
const STATES = new Set<string>(['sl', 'tp', 'time', 'expired']);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** 북 이름표 모양 (파일 이름에 쓰이므로 엄격하게). */
export const SR_BOOK_ID_RE = /^[a-z][a-z0-9_]{0,15}$/;

function cleanEta(te: unknown): SrPaperEta | null {
  if (!isObj(te)) return null;
  const med = (k: string): number | null => { const o = te[k]; return isObj(o) ? num(o.med_h) : null; };
  const eta = { entryMedH: med('entry'), tpMedH: med('tp'), slMedH: med('sl') };
  return eta.entryMedH === null && eta.tpMedH === null && eta.slMedH === null && !('entry' in te) ? null : eta;
}

/** 실행 기록의 사유에서 데이터 파일 이름 · 경로가 든 조각(`SR sr_ranges….json (1.3h 전 생성)`)은 빼고 이유만. */
export function cleanRunNote(note: unknown): string | null {
  const t = text(note, 400);
  if (!t) return null;
  const keep = t.split(' · ').map((x) => x.trim()).filter((x) => x && !/\.(jsonl?|ya?ml)\b|(?:^|[\s(])~?\.{0,2}\/[\w~.-]|\\/i.test(x));
  const out = keep.join(' · ').slice(0, 240);
  return out || null;
}

/** 묶음(크라임 2분할)은 한 줄로, 나머지는 한 건이 한 줄. 나온 순서 그대로. */
export interface SrPaperRow { id: string; legs: SrPaperProposal[] }
export function groupProposals(list: SrPaperProposal[]): SrPaperRow[] {
  const rows: SrPaperRow[] = []; const byGroup = new Map<string, SrPaperRow>();
  for (const p of list) {
    if (p.group === null) { rows.push({ id: p.id, legs: [p] }); continue; }
    const have = byGroup.get(p.group);
    if (have) { have.legs.push(p); continue; }
    const row = { id: p.group, legs: [p] }; byGroup.set(p.group, row); rows.push(row);
  }
  for (const r of rows) r.legs.sort((a, b) => (a.leg ?? 0) - (b.leg ?? 0));
  return rows;
}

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
    props.push({ id, symbol, side, entry: num(p.entry), sl: num(p.sl), tp: num(p.tp), rr: num(p.rr), tsKst: text(p.ts_kst, 32), tsMs: num(p.ts_ms), state: st ?? 'pending', netR,
      score: num(p.zone_score), eta: cleanEta(p.time_est), fillExpiryKst: text(p.fill_expiry_kst, 32), holdExpiryKst: text(p.hold_expiry_max_kst, 32),
      group: text(p.group, 40), leg: num(p.leg), nLegs: num(p.n_legs) });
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
    stage: null, groups: new Set(props.map((p) => p.group).filter((g): g is string => g !== null)).size, runKst: null, runNote: null,
    last: lastDone ? { symbol: lastDone.symbol, side: lastDone.side, state: lastDone.state, netR: lastDone.netR, at: text(results.get(lastDone.id)?.resolved_kst, 32) } : null,
    shownDay, shownIsToday: shownDay === today,
    shown: shownDay ? props.filter((p) => dayOfKst(p.tsKst) === shownDay).sort((a, b) => (b.tsMs ?? 0) - (a.tsMs ?? 0)).slice(0, 18) : [],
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

/* ───────── 루프 상태 · 루프 북 (읽은 파일 → 화면용) ───────── */

const verdictOf = (v: unknown): 'pass' | 'fail' | 'pending' => (v === 'pass' ? 'pass' : v === 'fail' ? 'fail' : 'pending');
const stats = (o: unknown): SrLoopStats | null => (isObj(o) ? { n: num(o.n), meanR: num(o.mean_R) } : null);
const changeLine = (c: unknown): string | null => {
  if (!isObj(c)) return null;
  const path = text(c.path, 60); if (!path) return null;
  const val = (x: unknown): string => (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean' ? String(x).slice(0, 40) : '없음');
  return `${path}: ${val(c.from)} → ${val(c.value)}`;
};
const bookId = (v: unknown): string | null => (typeof v === 'string' && SR_BOOK_ID_RE.test(v) ? v : null);

/** loop_status.json → 화면용. 모양이 다르면 null. 키 · 경로 · 사전등록 파일 이름은 싣지 않는다. */
export function cleanLoopStatus(doc: unknown): SrLoopStatus | null {
  if (!isObj(doc) || doc.schema !== 'sr_loop_status_v1') return null;
  const labels: Record<string, string> = {};
  if (isObj(doc.cause_labels)) for (const [k, v] of Object.entries(doc.cause_labels).slice(0, 30)) { const t = text(v, 40); if (t && SR_BOOK_ID_RE.test(k)) labels[k] = t; }
  const labelOf = (c: unknown): string | null => { const k = text(c, 30); return k ? labels[k] ?? k : null; };
  const tc = isObj(doc.top_cause) ? doc.top_cause : null;
  const topBook = tc ? bookId(tc.book) : null;
  const topCause = tc && topBook ? { book: topBook, cause: text(tc.cause_ko, 40) ?? labelOf(tc.cause) ?? '원인 미상', n: num(tc.n), sumR: num(tc.sum_R) } : null;
  const c = isObj(doc.candidate) ? doc.candidate : null;
  const candidate: SrLoopCandidate | null = c ? {
    week: text(c.week, 12), baseBook: bookId(c.base_book), cause: labelOf(c.cause), change: changeLine(c.change),
    verdict: verdictOf(c.verdict), reason: text(c.reason, 240), newBook: bookId(c.new_book), testedKst: text(c.tested_kst, 32),
  } : null;
  const g = isObj(doc.gate) ? doc.gate : null;
  const ci = g && Array.isArray(g.eval_ci) ? g.eval_ci : null;
  const gate: SrLoopGate | null = g ? {
    trainBase: stats(g.train_base), trainCand: stats(g.train_cand), trainPassed: typeof g.train_gate === 'boolean' ? g.train_gate : null,
    evalBase: stats(g.eval_base), evalCand: stats(g.eval_cand),
    evalCiLow: ci ? num(ci[0]) : null, evalCiHigh: ci ? num(ci[1]) : null, ciUnit: text(g.ci_unit, 16), alpha: num(g.alpha),
  } : null;
  const history = Array.isArray(doc.history) ? doc.history.slice(-6).filter(isObj).map((h) => ({
    week: text(h.week, 12), baseBook: bookId(h.base_book), change: changeLine(h.change), verdict: verdictOf(h.verdict), reason: text(h.reason, 240),
  })) : [];
  const ms = num(doc.generated_ms);
  return {
    generatedAt: ms !== null ? new Date(ms).toISOString() : null,
    topCause, candidate, gate,
    activeBooks: Array.isArray(doc.active_loop_books) ? doc.active_loop_books.map(bookId).filter((x): x is string => x !== null).slice(0, 8) : [],
    history, nextStep: text(doc.next_step, 200),
  };
}

/** loop_status.json 의 books[] 에서 북별 단계만. */
export function loopStageMap(doc: unknown): Record<string, SrPaperStage> {
  const out: Record<string, SrPaperStage> = {};
  if (isObj(doc) && Array.isArray(doc.books)) for (const b of doc.books.slice(0, 20)) {
    if (!isObj(b)) continue;
    const id = bookId(b.book);
    if (id && typeof b.stage === 'string' && STAGES.has(b.stage)) out[id] = b.stage as SrPaperStage;
  }
  return out;
}

export interface SrLoopBookMeta { id: string; kind: 'sr' | 'crime'; stage: SrPaperStage; base: string | null; change: string | null }
/** loop/books.json 에서 전진 시험 · 전진 통과 북만 (북 이름은 파일 이름에 쓰이므로 모양 검사). 고정 북 이름은 덮어쓰지 않는다. */
export function cleanLoopBooks(doc: unknown): SrLoopBookMeta[] {
  const books = isObj(doc) && isObj(doc.books) ? doc.books : null;
  if (!books) return [];
  const out: SrLoopBookMeta[] = [];
  for (const [id, raw] of Object.entries(books).slice(0, 20)) {
    if (!SR_BOOK_ID_RE.test(id) || ['v1', 'v3a', 'v4', 'crime'].includes(id) || !isObj(raw)) continue;
    if (raw.stage !== 'forward_trial' && raw.stage !== 'forward_pass') continue;
    out.push({ id, kind: raw.kind === 'crime' ? 'crime' : 'sr', stage: raw.stage, base: bookId(raw.base), change: changeLine(raw.change) });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id)).slice(0, 6);
}

/** 「루프 자체」 줄(예비 파일)의 표시. idle = 운영 SR 이 신선해서 예비 파일을 안 씀(중립) · using = 운영 SR 이 26시간 넘게 끊겨 예비 파일로 제안(빨강) · none = 예비 파일 자체가 없음. */
export type LoopBackupKind = 'idle' | 'using' | 'none';
export interface LoopBackupLine { kind: LoopBackupKind; tone: 'neutral' | 'bad'; word: string; text: string }

/**
 * 운영 SR 나이(ageOpsH)와 예비 파일 날짜로 「루프 자체」 줄을 정한다.
 * 운영 SR 을 못 읽었으면(null) 예비 파일이 쓰이는 쪽으로 본다 — 운영 SR 이 없다는 뜻이라서.
 */
export function loopBackupLine(ageOpsH: number | null, backupDay: string | null): LoopBackupLine {
  const day = backupDay ? `(${backupDay})` : '';
  if (backupDay === null) {
    const opsDown = ageOpsH === null || ageOpsH > SR_LOOP_BACKUP_AFTER_H;
    return { kind: 'none', tone: opsDown ? 'bad' : 'neutral', word: '예비 파일 없음', text: opsDown ? '운영 SR이 끊겼는데 대신 쓸 예비 파일도 없어요.' : '예비 파일이 아직 없어요. 운영 SR이 신선해서 필요 없어요.' };
  }
  if (ageOpsH === null) return { kind: 'using', tone: 'bad', word: '예비 사용 중', text: `운영 SR을 읽지 못해서 예비 파일${day}로 제안 중` };
  if (ageOpsH > SR_LOOP_BACKUP_AFTER_H) return { kind: 'using', tone: 'bad', word: '예비 사용 중', text: `운영 SR이 ${Math.round(ageOpsH)}시간째 끊겨서 예비 파일${day}로 제안 중` };
  return { kind: 'idle', tone: 'neutral', word: '예비 · 안 씀', text: '예비 파일 · 지금은 안 씀 (운영 SR이 신선함)' };
}
