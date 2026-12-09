/**
 * 이벤트 제안 (tr-fusion M2, paper only) — 확정 계약: tr-fusion `analysis/plan/event-proposal.schema.md` + `event-proposal.types.ts` @ 02c8938.
 *
 * 읽는 곳(서버, 읽기 전용):
 *   제안 목록  `~/.local/state/ai-msg/fusion-ev/events.json`  { updated, schema, events: EventProposal[] }   (5분)
 *   북 요약    fusion `status.json`(없으면 `ranking.json`, 그다음 `fusion-ev/status.json`)의 `liqDip` · `eventBooks.books[id]` (5분)
 *   규칙 해시  `~/tr-fusion/prereg/<id>_20261204.json` 의 `contentSha256` (불변)
 * MSG 는 점수·통계·장부를 **계산하지 않는다** — 파일 값을 그대로 보여 주고 순서만 §3 으로 정한다.
 *
 * 파싱은 느슨하다: 모르는 필드는 버리고, 모양이 틀린 값은 null 로 두고, 없는 값을 지어내지 않는다. 빈 목록도 정상이다.
 */
export type EventVerify = 'prereg' | 'shadow' | 'validated' | 'failed';
export const EVENT_VERIFY_KO: Record<EventVerify, string> = { prereg: '사전등록', shadow: '섀도우 관찰', validated: '검증됨', failed: '검증 실패' };
/** 랭킹 §3-1: validated > shadow > prereg. failed 는 맨 뒤. */
export const EVENT_VERIFY_ORDER: Record<EventVerify, number> = { validated: 0, shadow: 1, prereg: 2, failed: 3 };
export type GateState = 'collecting' | 'NOT_YET' | 'PASS_CANDIDATE' | 'FAIL';
export const GATE_KO: Record<GateState, string> = { collecting: '표본 수집 중', NOT_YET: '아직 아님', PASS_CANDIDATE: '게이트 통과 후보', FAIL: '실패' };
/** 가족 이름의 사람 말 (계약 §5). 모르는 가족은 id 그대로. */
export const EVENT_FAMILY_KO: Record<string, string> = {
  liq_dip_buy_v1: '청산성 급락 매수', ev_e1a_btc_down_v1: '청산성 급락 · BTC 하락장', ev_e1b_mkt_flush_v1: '청산성 급락 · 시장 동반', ev_e2_cascade4h_v1: '4h 청산 연쇄',
};
/** 게이트 체크 6개의 사람 말(파일이 주는 키 이름을 못 알아볼 때는 키 그대로). */
export const BOOK_STALE_MS = 15 * 60_000;

export interface EventScore { expNetPct: number | null; lo95Pct: number | null; maePctP80: number | null; rr: number | null; nHist: number | null; bucket: string | null }
export interface EventTriggerCtx { trend: string | null; btcR4: number | null; z1: number | null; z4: number | null; oi1: number | null; oi4: number | null; atrPct: number | null }
export interface EventResult { exit: number | null; grossPct: number | null; netPct: number | null; fundingPct: number | null; btcPct: number | null; closedAt: number | null }
export type EventStatus = 'triggered' | 'closed' | 'void' | 'unknown';
export interface EventProposal {
  id: string; sym: string; dir: 'LONG' | 'SHORT'; family: string; familyVer: number | null; kind: string | null;
  createdAt: number | null; entry: number | null; holdH: number | null; exitRule: string | null; exitAt: number | null; stopNone: boolean;
  status: EventStatus; prereg: { id: string | null; sha256: string | null } | null;
  triggerCtx: EventTriggerCtx | null; score: EventScore | null; reasons: string[]; verify: EventVerify | null; result: EventResult | null;
}
export interface BookHist { nHist: number | null; meanNetPct: number | null; lo95Pct: number | null; maeP80Pct: number | null; winPct: number | null; worstPct: number | null; period: string | null }
/** 청산 거래를 진입 시각(정시)별로 묶은 진단 (tr-fusion `hourClusterDiag`, 진단 전용 — 게이트와 무관). 없으면 null. */
export interface BookClusters { nClusters: number | null; meanPerClusterPct: number | null; meanExLargestClusterPct: number | null; largest: { kst: string | null; n: number; sharePct: number } | null }
export interface BookSummary {
  id: string; label: string; sha256: string | null; frozenKst: string | null; state: GateState | null; stateText: string | null;
  closed: number | null; open: number | null; meanNetPct: number | null; lo95Pct: number | null; /** 95% 상한. 파일에 없으면 null. */ hi95Pct: number | null; winRate: number | null; clusters: BookClusters | null;
  gateRule: string | null; checks: Array<{ key: string; ok: boolean }>; ok: boolean; error: string | null; lastRun: string | null; lastRunMs: number | null; universe: number | null; hist: BookHist | null;
}
/** `GET /api/hub/entry/events` — what the server read, nothing computed. */
export interface EventsView {
  /** missing = no events.json at all (파일 없음). */
  state: 'ready' | 'missing';
  updated: string | null; /** events.json mtime (ms) — the freshness the 지연 badge uses. */ fileAt: number | null; schema: string | null;
  events: EventProposal[]; /** books in the order liqDip, E1a, E1b, E2. */ books: BookSummary[]; booksFrom: string | null;
  /** 동결 규칙 해시: prereg id → contentSha256 (prereg JSON files). */ preregSha: Record<string, string>;
  /** Server clock (ms) when read. */ at: number;
}
export const EMPTY_EVENTS: EventsView = { state: 'missing', updated: null, fileAt: null, schema: null, events: [], books: [], booksFrom: null, preregSha: {}, at: 0 };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 120): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const ms = (v: unknown): number | null => { const n = num(v); return n === null ? null : n < 1e12 ? n * 1000 : n; };

export function parseEventProposal(x: unknown): EventProposal | null {
  const r = obj(x); if (!r) return null;
  const sym = str(r.sym, 24), family = str(r.family, 40), dir = r.dir === 'LONG' || r.dir === 'SHORT' ? r.dir : null;
  if (!sym || !family || !dir) return null;
  const createdAt = ms(r.createdAt), holdH = num(r.holdH);
  const tc = obj(r.triggerCtx), sc = obj(r.score), rs = obj(r.result), pr = obj(r.prereg);
  const verify = typeof r.verify === 'string' && r.verify in EVENT_VERIFY_KO ? (r.verify as EventVerify) : null;
  const status: EventStatus = r.status === 'triggered' || r.status === 'closed' || r.status === 'void' ? r.status : 'unknown';
  return {
    id: str(r.id, 80) ?? `${sym}:${dir}:${createdAt ?? 0}`, sym, dir, family, familyVer: num(r.familyVer), kind: str(r.kind, 30),
    createdAt, entry: num(r.entry), holdH, exitRule: str(r.exitRule, 60),
    exitAt: ms(r.exitAt) ?? (createdAt !== null && holdH !== null ? createdAt + holdH * 3_600_000 : null),
    stopNone: r.stop === null || r.stop === undefined, status,
    prereg: pr ? { id: str(pr.id, 60), sha256: str(pr.sha256, 80) } : null,
    triggerCtx: tc ? { trend: str(tc.trend, 12), btcR4: num(tc.btcR4), z1: num(tc.z1), z4: num(tc.z4), oi1: num(tc.oi1), oi4: num(tc.oi4), atrPct: num(tc.atrPct) } : null,
    score: sc ? { expNetPct: num(sc.expNetPct), lo95Pct: num(sc.lo95Pct), maePctP80: num(sc.maePctP80), rr: num(sc.rr), nHist: num(sc.nHist), bucket: str(sc.bucket, 40) } : null,
    reasons: Array.isArray(r.reasons) ? r.reasons.flatMap((w) => { const s = str(w, 200); return s ? [s] : []; }).slice(0, 4) : [],
    verify,
    result: rs ? { exit: num(rs.exit), grossPct: num(rs.grossPct), netPct: num(rs.netPct), fundingPct: num(rs.fundingPct), btcPct: num(rs.btcPct), closedAt: ms(rs.closedAt) } : null,
  };
}

/** 랭킹 §3: ① verify(validated > shadow > prereg) ② score.lo95Pct 내림차순 ③ score.rr 내림차순 ④ createdAt 최신. 값이 없는 쪽이 뒤. 같은 id+가족은 한 번만. */
export function rankEvents(rows: readonly EventProposal[]): EventProposal[] {
  const seen = new Set<string>();
  const uniq = rows.filter((r) => { const k = `${r.id}|${r.family}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const v = (r: EventProposal): number => (r.verify ? EVENT_VERIFY_ORDER[r.verify] : 9);
  const d = (n: number | null | undefined): number => n ?? -Infinity;
  return uniq.sort((a, b) => v(a) - v(b) || d(b.score?.lo95Pct) - d(a.score?.lo95Pct) || d(b.score?.rr) - d(a.score?.rr) || d(b.createdAt) - d(a.createdAt) || a.sym.localeCompare(b.sym));
}

const checks = (v: unknown): Array<{ key: string; ok: boolean }> => { const o = obj(v); return o ? Object.entries(o).slice(0, 12).flatMap(([key, ok]) => (typeof ok === 'boolean' ? [{ key: key.slice(0, 40), ok }] : [])) : []; };
export function parseBook(x: unknown, fallbackId?: string): BookSummary | null {
  const r = obj(x); if (!r) return null;
  const id = str(r.id, 60) ?? fallbackId ?? null; if (!id) return null;
  const g = obj(r.gate), h = obj(r.histStats), cd = obj(r.hourClusterDiag), lc = obj(cd?.largestCluster);
  const state = typeof r.state === 'string' && r.state in GATE_KO ? (r.state as GateState) : null;
  return {
    id, label: str(r.label, 100) ?? EVENT_FAMILY_KO[id] ?? id, sha256: str(r.sha256, 80), frozenKst: str(r.frozenKst, 30), state, stateText: str(r.stateText, 60),
    closed: num(r.closed), open: num(r.open), meanNetPct: num(r.meanNetPct), lo95Pct: num(r.lo95Pct), hi95Pct: num(r.hi95Pct), winRate: num(r.winRate),
    clusters: cd ? { nClusters: num(cd.nClusters), meanPerClusterPct: num(cd.meanPerClusterPct), meanExLargestClusterPct: num(cd.meanExLargestClusterPct), largest: lc && num(lc.n) !== null && num(lc.sharePct) !== null ? { kst: str(lc.kst, 30), n: num(lc.n)!, sharePct: num(lc.sharePct)! } : null } : null,
    gateRule: str(g?.rule, 600), checks: checks(g?.checks), ok: r.ok !== false, error: str(r.error, 160), lastRun: str(r.lastRun, 30), lastRunMs: ms(r.lastRunMs), universe: num(r.universe),
    hist: h ? { nHist: num(h.nHist), meanNetPct: num(h.meanNetPct), lo95Pct: num(h.lo95Pct), maeP80Pct: num(h.maeP80Pct), winPct: num(h.winPct), worstPct: num(h.worstPct), period: str(h.period, 30) } : null,
  };
}
/** status.json / ranking.json → [liqDip, ...eventBooks.books]. 하나도 없으면 빈 배열. */
export function parseBooks(raw: unknown): BookSummary[] {
  const top = obj(raw); if (!top) return [];
  const out: BookSummary[] = [];
  const liq = parseBook(top.liqDip, 'liq_dip_buy_v1'); if (liq) out.push(liq);
  const books = obj(obj(top.eventBooks)?.books);
  if (books) for (const [k, v] of Object.entries(books).slice(0, 8)) { const b = parseBook(v, k); if (b) out.push(b); }
  return out;
}
export function parseEventsFile(raw: unknown): { updated: string | null; schema: string | null; events: EventProposal[] } | null {
  const top = obj(raw); if (!top || !Array.isArray(top.events)) return null;
  return { updated: str(top.updated, 30), schema: str(top.schema, 80), events: rankEvents(top.events.slice(0, 200).flatMap((x) => { const p = parseEventProposal(x); return p ? [p] : []; })) };
}

/** 합치기: 파일들을 읽은 서버가 부른다. events.json 이 없거나 모양이 틀리면 state 'missing'. */
export function buildEventsView(a: { events: unknown; fileAt: number | null; status: Array<{ from: string; raw: unknown }>; preregSha: Record<string, string>; now: number }): EventsView {
  const f = parseEventsFile(a.events);
  let books: BookSummary[] = [], booksFrom: string | null = null;
  for (const s of a.status) { const b = parseBooks(s.raw); if (b.length > 0) { books = b; booksFrom = s.from; break; } }
  return { state: f ? 'ready' : 'missing', updated: f?.updated ?? null, fileAt: f ? a.fileAt : null, schema: f?.schema ?? null, events: f?.events ?? [], books, booksFrom, preregSha: a.preregSha, at: a.now };
}

/** 경고 (수용 시험 4). 카드: 규칙 해시 불일치. 북: 수집 중단(ok:false) · 지연(lastRunMs 15분 초과). 파일: 지연. */
export interface EventWarnings { fileStale: boolean; books: Record<string, { stopped: boolean; late: boolean }>; hash: Record<string, boolean>; anyStopped: boolean; anyLate: boolean }
export function eventWarnings(v: EventsView, now: number): EventWarnings {
  const books: EventWarnings['books'] = {};
  for (const b of v.books) books[b.id] = { stopped: !b.ok, late: b.lastRunMs === null || now - b.lastRunMs > BOOK_STALE_MS };
  const hash: Record<string, boolean> = {};
  for (const p of v.events) {
    const mine = p.prereg?.sha256 ?? null, key = p.prereg?.id ?? p.family;
    const truth = v.preregSha[key] ?? v.preregSha[p.family] ?? v.books.find((b) => b.id === p.family)?.sha256 ?? null;
    hash[`${p.id}|${p.family}`] = mine === null || truth === null ? mine === null && truth !== null : mine !== truth;
  }
  const fileStale = v.state === 'ready' && v.fileAt !== null && now - v.fileAt > BOOK_STALE_MS;
  return { fileStale, books, hash, anyStopped: Object.values(books).some((b) => b.stopped), anyLate: fileStale || Object.values(books).some((b) => b.late) };
}
/** id 일치율 (수용 시험 2): MSG 가 자체로 만든 이벤트 id 목록 vs tr-fusion id 목록. 비교할 쪽이 비면 null(해당 없음). */
export function idMatchRate(mine: readonly string[], theirs: readonly string[]): number | null {
  const a = new Set(mine), b = new Set(theirs);
  const union = new Set([...a, ...b]);
  if (union.size === 0) return null;
  let both = 0; for (const x of a) if (b.has(x)) both++;
  return both / union.size;
}

/* ───────── 북 요약 표시 규칙 (청산 급락 북) ───────── */

/** 한 시간에 이만큼(%) 이상 몰리면 「사실상 사건 1개」 경고. */
export const CLUSTER_WARN_PCT = 50;
const STAMP_RE = /^\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2})/;

/**
 * 가장 큰 한 시간(진입 시각)에 거래가 몰렸는지 — 기록이 준 진단 값으로 계산한다 (숫자를 적어 두지 않는다).
 * 몰림이 50% 이상이면 한 문장, 아니면 null. 기록에 진단이 없으면 null (예전 파일은 그대로).
 */
export function bookClusterWarning(b: Pick<BookSummary, 'closed' | 'clusters'>): string | null {
  const c = b.clusters?.largest;
  if (!c || c.n <= 0 || c.sharePct <= 0) return null;
  const fromShare = Math.round((c.n * 100) / c.sharePct);
  const total = b.closed !== null && b.closed >= c.n && Math.abs((c.n / b.closed) * 100 - c.sharePct) <= 1 ? b.closed : fromShare;
  if ((c.n / total) * 100 < CLUSTER_WARN_PCT) return null;
  const m = c.kst ? STAMP_RE.exec(c.kst) : null;
  return `${total}건 중 ${c.n}건이 ${m ? `${m[1]}/${m[2]} ${m[3]}` : '같은'} 한 시간에 진입해서, 사실상 사건 1개짜리 표본이에요`;
}

/**
 * 평균 옆 신뢰구간 문구. 구간이 null(진입 블록이 3개 미만이라 계산 안 함) 이거나 하한=상한(퇴화)이면 「표본 블록 부족」.
 * 평균 자체가 없으면(아직 마감 없음) null — 말할 게 없다. 예전 파일(상한 없음)은 하한만 그대로.
 */
export function bookCiText(b: Pick<BookSummary, 'meanNetPct' | 'lo95Pct' | 'hi95Pct'>, fmt: (v: number) => string): { text: string; insufficient: boolean } | null {
  const { meanNetPct: m, lo95Pct: lo, hi95Pct: hi } = b;
  if (m === null) return null;
  if (lo === null && hi === null) return { text: '표본 블록 부족', insufficient: true };
  if (lo !== null && hi !== null && Math.abs(hi - lo) < 1e-9) return { text: '표본 블록 부족', insufficient: true };
  if (lo !== null && hi !== null) return { text: `95% 구간 ${fmt(lo)} ~ ${fmt(hi)}`, insufficient: false };
  if (lo !== null) return { text: `하한 ${fmt(lo)}`, insufficient: false };
  return null;
}

/** 가장 큰 덩어리 한 줄: 「12/05 08:00 KST · 276건 (97.9%)」. 진단이 없으면 null. */
export function bookLargestClusterText(b: Pick<BookSummary, 'clusters'>): string | null {
  const c = b.clusters?.largest;
  if (!c) return null;
  const m = c.kst ? STAMP_RE.exec(c.kst) : null;
  return `${m ? `${m[1]}/${m[2]} ${m[3]} KST` : '시각 모름'} · ${c.n.toLocaleString('en-US')}건 (${c.sharePct.toFixed(1)}%)`;
}
