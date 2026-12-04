/**
 * 이벤트 제안 (tr-fusion M2, paper only) — `~/.local/state/ai-msg/fusion/events.json`, written outside MSG by tr-fusion
 * (초안: tr-fusion analysis/plan/generator_redesign_20261204.md, 94e51d1 — 오너 승인 전, 최종본은 밤에 갱신 예정).
 *
 * MSG 는 이 파일의 점수(기대 순수익·하한·역행폭·R:R)를 **계산하지 않고 그대로 보여 주기만** 한다. 순서도 파일이 준 `score.rank` 를 먼저 따르고,
 * 없을 때만 초안의 규칙(검증 상태 → 하한 → R:R)으로 줄 세운다. 이 파일은 값을 해석만 한다 — 주문·키·설정은 건드리지 않는다.
 *
 * 파싱은 느슨하다: 루트가 배열이든 `{ proposals | rows | events: [...] }` 든 읽고, 모르는 필드는 버리고, 모양이 틀린 필드는 null 로 둔다.
 * 새 필드가 늘어도(additive) 깨지지 않고, 필드가 빠져도 카드는 그려진다.
 */
export type EventVerify = 'prereg' | 'shadow' | 'validated' | 'failed';
export const EVENT_VERIFY_KO: Record<EventVerify, string> = { prereg: '사전등록', shadow: '섀도우 관찰', validated: '검증됨', failed: '검증 실패' };
export const EVENT_VERIFY_ORDER: Record<EventVerify, number> = { validated: 0, shadow: 1, prereg: 2, failed: 3 };
/** 가족 이름의 사람 말. 모르는 가족은 원래 이름 그대로 보인다. */
export const EVENT_FAMILY_KO: Record<string, string> = { liq_flush: '청산성 급락', liq_cascade_4h: '4h 청산 연쇄' };

export interface EventScore { expNetPct: number | null; lo95Pct: number | null; maePctP80: number | null; rr: number | null; rank: number | null; nHist: number | null; bucket: string | null }
export interface EventContext {
  regime: { trend: string | null; volTercile: number | null; btc4h: number | null; marketFlush: boolean | null } | null;
  fundingRate: number | null; fundingZ: number | null; basisZ: number | null; lsTopZ: number | null;
  owner: { nearestSupport: number | null; nearestResistance: number | null; distAtr: number | null; src: string | null } | null;
  flags: string[];
}
export interface EventResult { exit: number | null; grossPct: number | null; netPct: number | null; fundingPct: number | null; btcPct: number | null; maePct: number | null; mfePct: number | null }
export interface EventForward { n: number | null; meanPct: number | null; lo95Pct: number | null }
export type EventStatus = 'pending' | 'holding' | 'closed' | 'expired' | 'invalidated' | 'unknown';
export interface EventProposal {
  id: string; sym: string; dir: 'LONG' | 'SHORT'; family: string; familyVer: string | null; kind: string | null;
  createdAt: number | null; firedAt: number | null; entry: number | null; status: EventStatus; rawStatus: string | null;
  holdH: number | null; exitRule: string | null; /** 시간 청산 시각(ms): 파일이 주면 그것, 아니면 (진입 시각 또는 생성 시각) + 보유 시간 — 더하기만 한다. */ exitAt: number | null;
  stop: { price: number | null; basis: string | null } | null;
  prereg: { id: string | null; sha256: string | null } | null;
  triggerCtx: { z1: number | null; r1: number | null; atrPct: number | null; oiChg1h: number | null } | null;
  context: EventContext | null; score: EventScore | null; reasons: string[]; verify: EventVerify | null;
  result: EventResult | null; forward: EventForward | null;
}
export interface EventRanking {
  state: 'ready' | 'missing' | 'stale'; schema: string | null; at: number | null; atKst: string | null;
  rows: EventProposal[]; /** 가족별 전진 페이퍼 성적(파일이 주면). 키 = 가족 이름. */ forward: Record<string, EventForward>;
}
export const EVENT_STALE_MS = 2 * 3_600_000;
export const EMPTY_EVENTS: EventRanking = { state: 'missing', schema: null, at: null, atKst: null, rows: [], forward: {} };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 80): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** ms 또는 초 단위 시각 모두 받는다 (1e12 미만이면 초). */
const ms = (v: unknown): number | null => { const n = num(v); return n === null ? null : n < 1e12 ? n * 1000 : n; };
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

function status(raw: string | null): EventStatus {
  switch (raw) {
    case 'pending': case 'holding': case 'closed': case 'expired': case 'invalidated': return raw;
    case 'triggered': case 'open': case 'held': return 'holding';
    case 'exited': case 'timeout': case 'target': case 'stopped': return 'closed';
    default: return 'unknown';
  }
}
const forward = (v: unknown): EventForward | null => {
  const o = obj(v); if (!o) return null;
  const f = { n: num(o.n) ?? num(o.count), meanPct: num(o.meanPct) ?? num(o.avgPct) ?? num(o.mean), lo95Pct: num(o.lo95Pct) ?? num(o.lo) };
  return f.n === null && f.meanPct === null && f.lo95Pct === null ? null : f;
};

export function parseEventProposal(x: unknown): EventProposal | null {
  const r = obj(x); if (!r) return null;
  const sym = str(r.sym, 24) ?? str(r.coin, 24); const dir = r.dir === 'LONG' || r.dir === 'SHORT' ? r.dir : null;
  const family = str(r.family, 40);
  if (!sym || !dir || !family) return null;
  const createdAt = ms(r.createdAt), firedAt = ms(r.firedAt), holdH = num(r.holdH);
  const rawStatus = str(r.status, 20);
  const exitAt = ms(r.exitAt) ?? (holdH !== null && (firedAt ?? createdAt) !== null ? (firedAt ?? createdAt)! + holdH * 3_600_000 : null);
  const st = obj(r.stop), pr = obj(r.prereg), tc = obj(r.triggerCtx), cx = obj(r.context), sc = obj(r.score), rs = obj(r.result);
  const regime = obj(cx?.regime), fund = obj(cx?.funding), own = obj(cx?.owner);
  const verify = typeof r.verify === 'string' && r.verify in EVENT_VERIFY_KO ? (r.verify as EventVerify) : null;
  return {
    id: str(r.id, 80) ?? `${sym}:${family}:${createdAt ?? 0}`, sym, dir, family, familyVer: str(r.familyVer, 20), kind: str(r.kind, 30),
    createdAt, firedAt, entry: num(r.entry), status: status(rawStatus), rawStatus, holdH, exitRule: str(r.exitRule, 80), exitAt,
    stop: st ? { price: num(st.price), basis: str(st.basis, 60) } : null,
    prereg: pr ? { id: str(pr.id, 60), sha256: str(pr.sha256, 80) } : null,
    triggerCtx: tc ? { z1: num(tc.z1), r1: num(tc.r1), atrPct: num(tc.atrPct), oiChg1h: num(tc.oiChg1h) } : null,
    context: cx ? {
      regime: regime ? { trend: str(regime.trend, 20), volTercile: num(regime.volTercile), btc4h: num(regime.btc4h), marketFlush: bool(regime.marketFlush) } : null,
      fundingRate: num(fund?.rate), fundingZ: num(fund?.z), basisZ: num(cx.basisZ), lsTopZ: num(cx.lsTopZ),
      owner: own ? { nearestSupport: num(own.nearestSupport), nearestResistance: num(own.nearestResistance), distAtr: num(own.distAtr), src: str(own.src, 60) } : null,
      flags: Array.isArray(cx.flags) ? cx.flags.flatMap((f) => { const s = str(f, 40); return s ? [s] : []; }).slice(0, 6) : [],
    } : null,
    score: sc ? { expNetPct: num(sc.expNetPct), lo95Pct: num(sc.lo95Pct), maePctP80: num(sc.maePctP80), rr: num(sc.rr), rank: num(sc.rank), nHist: num(sc.nHist), bucket: str(sc.bucket, 40) } : null,
    reasons: Array.isArray(r.reasons) ? r.reasons.flatMap((w) => { const s = str(w, 140); return s ? [s] : []; }).slice(0, 3) : [],
    verify,
    result: rs ? { exit: num(rs.exit), grossPct: num(rs.grossPct), netPct: num(rs.netPct), fundingPct: num(rs.fundingPct), btcPct: num(rs.btcPct), maePct: num(rs.maePct), mfePct: num(rs.mfePct) } : null,
    forward: forward(r.forward),
  };
}

/** 파일이 `score.rank` 를 주면 그 순서, 아니면 초안의 순서: 검증 상태 → 하한 → R:R (값이 없는 쪽이 뒤). 점수는 만들지 않는다. */
export function sortEvents(rows: EventProposal[]): EventProposal[] {
  const ranked = rows.every((r) => r.score?.rank != null);
  const v = (r: EventProposal): number => (r.verify ? EVENT_VERIFY_ORDER[r.verify] : 9);
  const d = (n: number | null | undefined): number => n ?? -Infinity;
  return [...rows].sort((a, b) => (ranked ? a.score!.rank! - b.score!.rank! : v(a) - v(b) || d(b.score?.lo95Pct) - d(a.score?.lo95Pct) || d(b.score?.rr) - d(a.score?.rr)) || a.sym.localeCompare(b.sym));
}

export function parseEventRanking(raw: unknown, nowMs: number): EventRanking {
  const top = Array.isArray(raw) ? { proposals: raw } as Record<string, unknown> : obj(raw);
  if (!top) return EMPTY_EVENTS;
  const list = [top.proposals, top.rows, top.events].find(Array.isArray) as unknown[] | undefined;
  const rows = sortEvents((list ?? []).slice(0, 60).flatMap((x) => { const p = parseEventProposal(x); return p ? [p] : []; }));
  const fw: Record<string, EventForward> = {};
  const fo = obj(top.forward);
  if (fo) for (const [k, v] of Object.entries(fo).slice(0, 12)) { const f = forward(v); if (f) fw[k.slice(0, 40)] = f; }
  const at = ms(top.at) ?? ms(top.generatedAt);
  return { state: at !== null && nowMs - at > EVENT_STALE_MS ? 'stale' : 'ready', schema: str(top.schema, 60), at, atKst: str(top.atKst, 30), rows, forward: fw };
}
