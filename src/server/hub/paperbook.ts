/**
 * 모의장부 v2 — a new paper book fed ONLY by the corrected 타점 cards (cardEval.ts). Owner 2026-11-15 04:06: 1% risk a
 * trade, the KST day stops at −3% or after 3 losses in a row, fills only on candles that opened after the card, costs and
 * funding in every R. Its state lives in its own folder (default ~/.local/state/ai-msg/paperbook-entry-v2/); it reads the
 * 타점 freeze store through `EntryPlanService.cards()` (copies) and never writes entry-frozen.json, the old books or any ledger.
 *
 * PAPER ONLY: this module has no order path. Its only network calls are public Binance GETs (5m klines, funding history)
 * through the same fixed-host transport as the 타점 scanner; no key is read and nothing is ever sent.
 *
 * Two books, never mixed: `live` = cards made after the book started (`startedAt`, fixed at its first run), `replay` = the
 * cards made before it, run back through their candles.
 */
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { FrozenSetup } from '../../shared/entry-plan';
import { BOOK_RULES, CLOSED_OUTCOMES, COST_V2, type BookTrade, type BookView, type CardEval, type CardInput, type FrozenAudit, type HaltReason, type PaperbookResponse } from '../../shared/paperbook';
import { cardHorizon, evaluateCard, M5_MS, m5Window, type Funding, type M5 } from './cardEval';
import { isRateLimited } from './entryPlan';

export const PAPERBOOK_PATH = '/api/hub/entry/paper';
export const PAPERBOOK_DIR = 'paperbook-entry-v2';
export const PAPER_TICK_MS = 60_000;
/** Per tick: full 5m histories (≈ weight 10 each → ≤ 100 a minute) and short top-ups (weight 1–2) — far under the scanner's budget. */
export const FULL_PER_TICK = 10;
export const TOPUP_PER_TICK = 8;
/** A card's candles are topped up at most this often. */
export const TOPUP_EVERY_MS = 5 * 60_000;
const PAUSE_MS = 5 * 60_000;
const FAPI = 'https://fapi.binance.com';
const KST_MS = 9 * 3_600_000;

export const kstDay = (ms: number): string => new Date(ms + KST_MS).toISOString().slice(0, 10);
const baseSym = (sym: string): string => sym.toUpperCase().replace(/USDT$/, '');
export const cardId = (f: Pick<FrozenSetup, 'key' | 'createdAt'>): string => `${f.key}@${f.createdAt}`;
export const cardOf = (f: FrozenSetup): CardInput => ({ id: cardId(f), key: f.key, sym: baseSym(f.sym), dir: f.dir, triggerType: f.triggerType, createdAt: f.createdAt, signalBarClose: f.signalBarClose, expiresAt: f.expiresAt, entry: f.entry, sl: f.sl, t1: f.t1 });

/* ───────── pure: the book ───────── */

const emptyView = (startEquity: number, now: number): BookView => ({
  startEquity, equity: startEquity, halts: [], trades: [],
  score: { closed: 0, wins: 0, losses: 0, winRate: null, avgR: null, pnlUsd: 0, pnlPct: 0, maxDdUsd: 0, maxDdPct: 0, open: 0, skipped: 0, halts: 0 },
  today: { day: kstDay(now), pnlUsd: 0, streak: 0, halted: null },
  cards: { total: 0, evaluated: 0, waiting: 0, dropped: 0, noFill: 0, invalidated: 0, dup: 0 },
});

/**
 * Replay the cards' fills and exits in time order (exits before entries at the same instant). An entry on a halted KST
 * day is skipped; an exit books `riskUsd × realizedR` on its own day, then the day halts at −3% of its opening equity or
 * on the 3rd loss in a row that day (the streak starts over each day; a win resets it). Open trades run on after a halt.
 * One position per coin and direction: a card filling while the book already holds that side is counted as `dup`, not traded.
 */
export function simulateBook(cards: readonly CardInput[], evals: ReadonlyMap<string, CardEval>, now: number, rules: { startEquity: number; riskPct: number; dayLossPct: number; lossStreak: number } = BOOK_RULES): BookView {
  const v = emptyView(rules.startEquity, now);
  type Ev = { t: number; kind: 0 | 1; e: CardEval; c: CardInput }; // 0 = exit, 1 = entry
  const evs: Ev[] = [];
  for (const c of cards) {
    const e = evals.get(c.id);
    if (!e) continue; // not checked yet: total − evaluated
    v.cards.evaluated++;
    if (e.outcome === 'waiting') v.cards.waiting++;
    else if (e.outcome === 'dropped') v.cards.dropped++;
    else if (e.outcome === 'no_fill') v.cards.noFill++;
    else if (e.outcome === 'invalidated') v.cards.invalidated++;
    if ((e.outcome === 'open' || CLOSED_OUTCOMES.includes(e.outcome)) && e.fillAt !== null) {
      evs.push({ t: e.fillAt, kind: 1, e, c });
      if (e.exitAt !== null && e.realizedR !== null) evs.push({ t: e.exitAt, kind: 0, e, c });
    }
  }
  v.cards.total = cards.length;
  evs.sort((a, b) => a.t - b.t || a.kind - b.kind || a.c.id.localeCompare(b.c.id));
  const trades = new Map<string, BookTrade>();
  const dayStart = new Map<string, number>(), dayPnl = new Map<string, number>(), streak = new Map<string, number>(), halted = new Map<string, HaltReason>();
  let equity = rules.startEquity, peak = equity, maxDd = 0, maxDdPct = 0;
  const openDay = (d: string) => { if (!dayStart.has(d)) dayStart.set(d, equity); };
  for (const ev of evs) {
    const d = kstDay(ev.t);
    openDay(d);
    if (ev.kind === 1) {
      // one position per coin and direction: a second card on the same side while one is held is not a second trade
      if ([...trades.values()].some((t) => t.status === 'open' && t.sym === ev.c.sym && t.dir === ev.c.dir)) { v.cards.dup++; continue; }
      const h = halted.get(d);
      trades.set(ev.c.id, {
        id: ev.c.id, sym: ev.c.sym, dir: ev.c.dir, fillAt: ev.e.fillAt!, fillPx: ev.e.fillPx!, sl: ev.c.sl, t1: ev.c.t1, netR: ev.e.netR!,
        riskUsd: h ? 0 : equity * rules.riskPct, status: h ? 'skipped' : 'open', ...(h ? { skipReason: h } : {}),
        exitAt: null, exitPx: null, outcome: ev.e.outcome, realizedR: null, pnlUsd: null,
      });
      continue;
    }
    const tr = trades.get(ev.c.id);
    if (!tr || tr.status === 'skipped') continue;
    const pnl = tr.riskUsd * ev.e.realizedR!;
    Object.assign(tr, { status: 'closed', exitAt: ev.e.exitAt, exitPx: ev.e.exitPx, realizedR: ev.e.realizedR, pnlUsd: pnl });
    equity += pnl;
    dayPnl.set(d, (dayPnl.get(d) ?? 0) + pnl);
    streak.set(d, ev.e.realizedR! < 0 ? (streak.get(d) ?? 0) + 1 : 0);
    if (!halted.has(d)) {
      const reason: HaltReason | null = (dayPnl.get(d) ?? 0) <= -rules.dayLossPct * dayStart.get(d)! ? 'day_loss' : (streak.get(d) ?? 0) >= rules.lossStreak ? 'loss_streak' : null;
      if (reason) { halted.set(d, reason); v.halts.push({ day: d, at: ev.t, reason }); }
    }
    peak = Math.max(peak, equity);
    if (peak - equity > maxDd) maxDd = peak - equity;
    if (peak > 0 && (peak - equity) / peak > maxDdPct) maxDdPct = (peak - equity) / peak;
  }
  const all = [...trades.values()];
  const closed = all.filter((t) => t.status === 'closed');
  const rs = closed.map((t) => t.realizedR!);
  const today = kstDay(now);
  v.equity = equity;
  v.trades = all.sort((a, b) => (b.exitAt ?? b.fillAt) - (a.exitAt ?? a.fillAt));
  v.halts.reverse();
  v.score = {
    closed: closed.length, wins: rs.filter((r) => r > 0).length, losses: rs.filter((r) => r <= 0).length,
    winRate: rs.length ? rs.filter((r) => r > 0).length / rs.length : null, avgR: rs.length ? rs.reduce((s, r) => s + r, 0) / rs.length : null,
    pnlUsd: equity - rules.startEquity, pnlPct: (equity - rules.startEquity) / rules.startEquity, maxDdUsd: maxDd, maxDdPct,
    open: all.filter((t) => t.status === 'open').length, skipped: all.filter((t) => t.status === 'skipped').length, halts: v.halts.length,
  };
  v.today = { day: today, pnlUsd: dayPnl.get(today) ?? 0, streak: streak.get(today) ?? 0, halted: halted.get(today) ?? null };
  return v;
}

/** The book's event lines (append-only file): one per entry, skip, exit and halt; `id` makes a line written once only. */
export interface BookEvent { id: string; at: number; kind: 'entry' | 'skip' | 'exit' | 'halt'; card?: string; sym?: string; dir?: string; px?: number | null; r?: number | null; usd?: number | null; reason?: string }
export function bookEvents(v: BookView): BookEvent[] {
  const out: BookEvent[] = [];
  for (const t of v.trades) {
    out.push(t.status === 'skipped'
      ? { id: `skip:${t.id}`, at: t.fillAt, kind: 'skip', card: t.id, sym: t.sym, dir: t.dir, px: t.fillPx, reason: t.skipReason }
      : { id: `entry:${t.id}`, at: t.fillAt, kind: 'entry', card: t.id, sym: t.sym, dir: t.dir, px: t.fillPx, r: t.netR, usd: t.riskUsd });
    if (t.status === 'closed') out.push({ id: `exit:${t.id}`, at: t.exitAt!, kind: 'exit', card: t.id, sym: t.sym, dir: t.dir, px: t.exitPx, r: t.realizedR, usd: t.pnlUsd, reason: t.outcome });
  }
  for (const h of v.halts) out.push({ id: `halt:${h.day}`, at: h.at, kind: 'halt', reason: h.reason });
  const rank = { exit: 0, halt: 1, entry: 2, skip: 2 } as const; // the book's own order at one instant
  return out.sort((a, b) => a.at - b.at || rank[a.kind] - rank[b.kind]);
}

/** The 23 limit fills the 2026-11-15 audit found taken on prices from before their card (scan of entry-frozen.json). */
export interface BackfillMark { sym: string; dir: string; createdAt: number }
export const isBackfill = (marks: readonly BackfillMark[], f: Pick<FrozenSetup, 'sym' | 'dir' | 'createdAt'>): boolean => marks.some((m) => baseSym(m.sym) === baseSym(f.sym) && m.dir === f.dir && m.createdAt === f.createdAt);

/* ───────── service ───────── */

export interface PaperbookDeps {
  /** The book's own folder (created on first run). */ dir: string;
  /** Public GET through the fixed-host transport; throws on failure. */ fetchJson: (url: string, timeoutMs: number) => Promise<unknown>;
  /** Copies of the 타점 frozen setups (EntryPlanService.cards). */ cards: () => Promise<FrozenSetup[]>;
  now?: () => number;
}
export interface PaperbookService { start(): void; stop(): void; tick(): Promise<void>; snapshot(): Promise<PaperbookResponse>; auditOf(f: FrozenSetup): FrozenAudit | undefined }

interface Stored { v: 1; startedAt: number }
type EvalRec = CardEval & { funded?: boolean };

export function createPaperbookService(deps: PaperbookDeps): PaperbookService {
  const now = deps.now ?? Date.now;
  const f = (name: string) => path.join(deps.dir, name);
  let startedAt = 0, loaded: Promise<void> | null = null, timer: ReturnType<typeof setInterval> | null = null, busy = false;
  let pausedUntil = 0, lastError: string | null = null, updatedAt: number | null = null;
  const cards = new Map<string, CardInput>(), evals = new Map<string, EvalRec>(), bars = new Map<string, M5[]>(), toppedAt = new Map<string, number>();
  let marks: BackfillMark[] = [], written = new Set<string>();
  let live: BookView = emptyView(BOOK_RULES.startEquity, now()), replay: BookView = emptyView(BOOK_RULES.startEquity, now());

  const readJson = <T>(name: string): Promise<T | null> => readFile(f(name), 'utf8').then((t) => JSON.parse(t) as T).catch(() => null);
  const atomic = async (name: string, body: string) => { await mkdir(deps.dir, { recursive: true }); const tmp = `${f(name)}.${process.pid}.tmp`; await writeFile(tmp, body, { mode: 0o600 }); await rename(tmp, f(name)); };
  const load = () => (loaded ??= (async () => {
    const s = await readJson<Stored>('book.json');
    startedAt = s?.v === 1 && Number.isFinite(s.startedAt) ? s.startedAt : now();
    if (!s) await atomic('book.json', JSON.stringify({ v: 1, startedAt } satisfies Stored));
    for (const c of (await readJson<CardInput[]>('cards.json')) ?? []) if (c?.id) cards.set(c.id, c);
    for (const [k, e] of Object.entries((await readJson<Record<string, EvalRec>>('evals.json')) ?? {})) evals.set(k, e);
    marks = ((await readJson<BackfillMark[]>('backfill.json')) ?? []).filter((m) => m && typeof m.sym === 'string' && Number.isFinite(m.createdAt));
    const ev = await readFile(f('events.jsonl'), 'utf8').catch(() => '');
    written = new Set(ev.split('\n').filter(Boolean).map((l) => { try { return (JSON.parse(l) as BookEvent).id; } catch { return ''; } }));
  })());

  const fail = (e: unknown) => { const msg = e instanceof Error ? e.message : String(e); lastError = msg.slice(0, 200); if (isRateLimited(msg)) pausedUntil = now() + PAUSE_MS; };
  const klines = async (c: CardInput, from: number): Promise<M5[]> => {
    const q = await deps.fetchJson(`${FAPI}/fapi/v1/klines?symbol=${c.sym}USDT&interval=5m&startTime=${from}&limit=1500`, 20_000) as unknown[][];
    const t = now(), end = cardHorizon(c);
    return q.map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])] as M5).filter((b) => b[0] + M5_MS <= t && b[0] < end);
  };
  const fundingOf = async (c: CardInput, from: number, to: number): Promise<Funding[]> => {
    const q = await deps.fetchJson(`${FAPI}/fapi/v1/fundingRate?symbol=${c.sym}USDT&startTime=${from}&endTime=${to}&limit=1000`, 20_000) as { fundingTime: number; fundingRate: string }[];
    return q.map((x) => ({ t: Number(x.fundingTime), rate: Number(x.fundingRate) })).filter((x) => Number.isFinite(x.t) && Number.isFinite(x.rate));
  };
  /** One card: fetch what is missing, evaluate, and once closed, fetch its funding and evaluate again (then final). */
  const step = async (c: CardInput) => {
    const t = now(), have = bars.get(c.id) ?? [];
    const { from } = m5Window(c, t);
    const got = await klines(c, have.length ? have[have.length - 1]![0] + M5_MS : from);
    const all = [...have, ...got.filter((b) => !have.length || b[0] > have[have.length - 1]![0])];
    bars.set(c.id, all); toppedAt.set(c.id, t);
    let e: EvalRec = evaluateCard(c, all, t);
    if (e.final && e.exitAt !== null && e.fillAt !== null) e = { ...evaluateCard(c, all, t, await fundingOf(c, e.fillAt, e.exitAt)), funded: true };
    evals.set(c.id, e);
    if (e.final) bars.delete(c.id);
  };
  const due = (): { full: CardInput[]; top: CardInput[] } => {
    const t = now(), open = [...cards.values()].filter((c) => !evals.get(c.id)?.final && c.createdAt <= t);
    // live first, then the newest replay cards (the ones still on the 타점 screen), then older ones
    open.sort((a, b) => Number(b.createdAt >= startedAt) - Number(a.createdAt >= startedAt) || b.createdAt - a.createdAt);
    return {
      full: open.filter((c) => !bars.has(c.id)).slice(0, FULL_PER_TICK),
      top: open.filter((c) => bars.has(c.id) && t - (toppedAt.get(c.id) ?? 0) >= TOPUP_EVERY_MS).slice(0, TOPUP_PER_TICK),
    };
  };
  const rebuild = async () => {
    const t = now(), all = [...cards.values()];
    live = simulateBook(all.filter((c) => c.createdAt >= startedAt), evals, t);
    replay = simulateBook(all.filter((c) => c.createdAt < startedAt), evals, t);
    updatedAt = t;
    const fresh = bookEvents(live).filter((e) => !written.has(e.id));
    if (fresh.length) { await mkdir(deps.dir, { recursive: true }); await appendFile(f('events.jsonl'), fresh.map((e) => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 }); for (const e of fresh) written.add(e.id); }
    await atomic('cards.json', JSON.stringify(all));
    await atomic('evals.json', JSON.stringify(Object.fromEntries(evals)));
    await atomic('live.json', JSON.stringify(live));
    await atomic('replay.json', JSON.stringify(replay));
  };

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await load();
      for (const s of await deps.cards()) { const c = cardOf(s); if (!cards.has(c.id)) cards.set(c.id, c); }
      if (now() >= pausedUntil) {
        const { full, top } = due();
        for (const c of [...full, ...top]) {
          if (now() < pausedUntil) break;
          try { await step(c); lastError = null; } catch (e) { fail(e); }
        }
      }
      await rebuild();
    } catch (e) { fail(e); }
    finally { busy = false; }
  };

  return {
    start() { if (timer) return; void tick(); timer = setInterval(() => void tick(), PAPER_TICK_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
    tick,
    async snapshot() {
      await load();
      return { paper_only: true, startedAt, updatedAt, rules: BOOK_RULES, cost: COST_V2, live, replay, lastError };
    },
    auditOf(s) {
      const e = evals.get(cardId(s)), backfill = isBackfill(marks, s);
      if (!e && !backfill) return undefined;
      return { outcome: e?.outcome ?? 'waiting', fillPx: e?.fillPx ?? null, netR: e?.netR ?? null, pass: e && e.fillPx !== null ? e.outcome !== 'dropped' : null, backfill };
    },
  };
}

const send = (res: ServerResponse, status: number, body: unknown) => { const b = Buffer.from(JSON.stringify(body)); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(b.length) }); res.end(b); };
export async function servePaperbook(svc: PaperbookService, method: string | undefined, res: ServerResponse): Promise<void> {
  if (method !== 'GET') return send(res, 405, { error: 'method not allowed' });
  try { send(res, 200, await svc.snapshot()); } catch (e) { send(res, 502, { error: e instanceof Error ? e.message : '모의장부 자료 실패' }); }
}
