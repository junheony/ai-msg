/**
 * 타점 카드 이벤트 기록 — the step-by-step record a future auto-trader can be checked against (owner 2026-11-15 04:06,
 * follow-up): card → fill (or drop / no_fill / invalidated) → exit → score, each with its time, price, cost and R in
 * numbers. Append-only (trade-events.jsonl in the book's folder): a line is written once and never rewritten; the book
 * (paperbook.ts) is rebuilt from these lines, not from its working evals. Pure apart from nothing — I/O is the service's.
 *
 * Costs are COST_V2 per leg: `costR` on fill = the entry leg, on exit = the exit leg, on score = both; R is always over
 * the fill-to-stop distance. PAPER ONLY: these are records, nothing reads them to send anything.
 */
import { COST_V2, netRv2, type CardEval, type CardInput, type CardOutcome } from '../../shared/paperbook';

export const TRADE_EVENTS_FILE = 'trade-events.jsonl';
export type TradeStage = 'card' | 'fill' | 'drop' | 'no_fill' | 'invalidated' | 'exit' | 'score';
export interface TradeEvent {
  v: 1; /** `${stage}:${card id}` — written once. */ id: string; stage: TradeStage; card: string; book: 'live' | 'replay';
  /** When it happened (market time, ms). */ at: number; /** When this line was written (wall time, ms) — a replay line is written after the fact. */ loggedAt: number;
  sym: string; dir: CardInput['dir'];
  /** card: the frozen entry · fill/drop: the fill · exit: the exit · score: the exit. */ px: number | null;
  /** card: net R planned from the frozen entry · fill/drop: net R to 1차 from the fill · score: realized R. */ r: number | null;
  costR: number | null;
  // stage extras
  key?: string; trigger?: CardInput['triggerType']; createdAt?: number; signalBarClose?: number; expiresAt?: number; entry?: number; sl?: number; t1?: number; fee?: number; slip?: number;
  reason?: CardOutcome | 'below_min_r' | 'past_stop'; moveR?: number; fundingR?: number;
}

const risk = (c: CardInput, fill: number): number => Math.abs(fill - c.sl);
const leg = (px: number, r: number): number => (px * (COST_V2.fee + COST_V2.slip)) / r;

/** The lines one card's eval implies so far. Only what can no longer change is emitted (a score only once final). */
export function cardEvents(c: CardInput, e: CardEval, book: TradeEvent['book'], loggedAt: number): TradeEvent[] {
  const base = { v: 1 as const, card: c.id, book, loggedAt, sym: c.sym, dir: c.dir };
  const out: TradeEvent[] = [{
    ...base, id: `card:${c.id}`, stage: 'card', at: c.createdAt, px: c.entry, r: netRv2(c.dir, c.entry, c.sl, c.t1),
    costR: risk(c, c.entry) > 0 ? ((c.entry + c.t1) * (COST_V2.fee + COST_V2.slip)) / risk(c, c.entry) : null,
    key: c.key, trigger: c.triggerType, createdAt: c.createdAt, signalBarClose: c.signalBarClose, expiresAt: c.expiresAt, entry: c.entry, sl: c.sl, t1: c.t1, fee: COST_V2.fee, slip: COST_V2.slip,
  }];
  if (e.outcome === 'no_fill' && e.final) out.push({ ...base, id: `no_fill:${c.id}`, stage: 'no_fill', at: c.expiresAt, px: null, r: null, costR: null });
  if (e.outcome === 'invalidated') out.push({ ...base, id: `invalidated:${c.id}`, stage: 'invalidated', at: e.exitAt ?? e.through, px: null, r: null, costR: null });
  if (e.fillAt === null || e.fillPx === null) return out;
  const rk = risk(c, e.fillPx);
  if (e.outcome === 'dropped') {
    out.push({ ...base, id: `drop:${c.id}`, stage: 'drop', at: e.fillAt, px: e.fillPx, r: e.netR, costR: rk > 0 ? leg(e.fillPx, rk) : null, reason: e.netR === null ? 'past_stop' : 'below_min_r' });
    return out;
  }
  out.push({ ...base, id: `fill:${c.id}`, stage: 'fill', at: e.fillAt, px: e.fillPx, r: e.netR, costR: leg(e.fillPx, rk), trigger: c.triggerType });
  if (!e.final || e.exitAt === null || e.exitPx === null || e.realizedR === null) return out;
  const moveR = e.realizedR + (e.costR ?? 0) - (e.fundingR ?? 0);
  out.push({ ...base, id: `exit:${c.id}`, stage: 'exit', at: e.exitAt, px: e.exitPx, r: moveR, costR: leg(e.exitPx, rk), reason: e.outcome, moveR });
  out.push({ ...base, id: `score:${c.id}`, stage: 'score', at: e.exitAt, px: e.exitPx, r: e.realizedR, costR: e.costR, reason: e.outcome, moveR, fundingR: e.fundingR ?? 0 });
  return out;
}

/** Parse the file's lines (a torn or foreign line is skipped); the first line per id wins. */
export function parseEvents(text: string): TradeEvent[] {
  const seen = new Set<string>(), out: TradeEvent[] = [];
  for (const l of text.split('\n')) {
    if (!l) continue;
    let e: TradeEvent;
    try { e = JSON.parse(l) as TradeEvent; } catch { continue; }
    if (e?.v !== 1 || typeof e.id !== 'string' || typeof e.card !== 'string' || seen.has(e.id)) continue;
    seen.add(e.id); out.push(e);
  }
  return out;
}

/**
 * The evals the book runs on, rebuilt from the lines alone: a card line = checked, waiting · fill = open · exit + score =
 * closed with the score's R · drop / no_fill / invalidated = final. A card with no `card` line is not checked yet.
 */
export function evalsFromEvents(events: readonly TradeEvent[]): Map<string, CardEval> {
  const by = new Map<string, Partial<Record<TradeStage, TradeEvent>>>();
  for (const e of events) { const m = by.get(e.card) ?? {}; m[e.stage] ??= e; by.set(e.card, m); }
  const out = new Map<string, CardEval>();
  for (const [id, m] of by) {
    if (!m.card) continue;
    const e: CardEval = { id, outcome: 'waiting', final: false, fillAt: null, fillPx: null, netR: null, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: 0 };
    const f = m.fill ?? m.drop;
    if (f) Object.assign(e, { fillAt: f.at, fillPx: f.px, netR: f.r });
    if (m.drop) Object.assign(e, { outcome: 'dropped', final: true });
    else if (m.no_fill) Object.assign(e, { outcome: 'no_fill', final: true });
    else if (m.invalidated) Object.assign(e, { outcome: 'invalidated', final: true, exitAt: m.invalidated.at });
    else if (m.fill && m.score) Object.assign(e, { outcome: m.score.reason, final: true, exitAt: m.score.at, exitPx: m.score.px, realizedR: m.score.r, costR: m.score.costR, fundingR: m.score.fundingR ?? 0 });
    else if (m.fill) e.outcome = 'open';
    out.set(id, e);
  }
  return out;
}

/** The cards the lines describe (from each `card` line). */
export function cardsFromEvents(events: readonly TradeEvent[]): CardInput[] {
  return events.filter((e) => e.stage === 'card').map((e) => ({ id: e.card, key: e.key ?? e.card.slice(0, e.card.lastIndexOf('@')), sym: e.sym, dir: e.dir, triggerType: e.trigger!, createdAt: e.createdAt!, signalBarClose: e.signalBarClose!, expiresAt: e.expiresAt!, entry: e.entry!, sl: e.sl!, t1: e.t1! }));
}
