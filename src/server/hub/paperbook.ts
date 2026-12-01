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
 *
 * Follow-up (2026-11-15): every card's steps go to trade-events.jsonl (tradeLog.ts, append-only) and both books are rebuilt
 * from that file each tick; the 23 소급 의심 cards (backfill.json, the audit's list — read only) are written as flags to
 * flags.jsonl; the same candles are also run under the old rules (variants.json) for the 보정 전후 성적표 (scorecard.ts).
 */
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { FrozenSetup } from '../../shared/entry-plan';
import { BOOK_CAP, BOOK_RULES, CLOSED_OUTCOMES, COST_V2, type BookTrade, type BookView, type CardEval, type CardInput, type FrozenAudit, type HaltReason, type HaltWindow, type ManualHalt, type PaperbookResponse, type Scorecard } from '../../shared/paperbook';
import { cardHorizon, evaluateCard, M5_MS, m5Window, RULES_CLOSE_FIX, RULES_NEXT_OPEN, RULES_OLD, RULES_RETEST, type Funding, type M5 } from './cardEval';
import { isRateLimited, type Bar } from './entryPlan';
import { hitTradeOf, type HitRec, type HitTrade } from './hitTime';
import { buildScorecard, isCloseType, variantsFinal, type VariantEvals } from './scorecard';
import { cardEvents, evalsFromEvents, parseEvents, TRADE_EVENTS_FILE, type TradeEvent } from './tradeLog';

export const PAPERBOOK_PATH = '/api/hub/entry/paper';
export const PAPERBOOK_DIR = 'paperbook-entry-v2';
export const PAPER_TICK_MS = 60_000;
/** Per tick: full 5m histories (≈ weight 10 each → ≤ 100 a minute) and short top-ups (weight 1–2) — far under the scanner's budget. */
export const FULL_PER_TICK = 10;
export const TOPUP_PER_TICK = 8;
/**
 * The scorecard's catch-up (cards whose book result is final, a rule set still missing) is cheap per card but heavy in
 * bulk after a restart or a new rule set: at most this many such cards a tick, the event loop given back between cards,
 * so the paper/status APIs keep answering in ~0.1 s (2026-11-15 v3 — they slowed to 0.5–1 s right after a restart).
 */
export const CATCHUP_PER_TICK = 4;

/**
 * 미확정 포함 (검열 편향, 2026-11-16): the record has no price for a trade still open, so the scorecard's count takes the
 * newer of (a) its own eval's last close and (b) the newest finished 5m candle held for the same coin (any of its cards'
 * fetches) — an open card waits minutes for its own top-up when the IP is busy. A copy for the scorecard only: the books
 * read `rec` as it is. Pure.
 */
export function markOpen(rec: ReadonlyMap<string, CardEval>, evals: ReadonlyMap<string, CardEval>, bars: ReadonlyMap<string, readonly M5[]>, cards: ReadonlyMap<string, CardInput>, t: number): Map<string, CardEval> {
  const lastOf = new Map<string, M5>();
  for (const [id, b] of bars) {
    const sym = cards.get(id)?.sym;
    let i = b.length - 1;
    while (i >= 0 && b[i]![0] + M5_MS > t) i--; // a candle still forming has no close yet
    const x = b[i];
    if (sym && x && (lastOf.get(sym)?.[0] ?? -Infinity) < x[0]) lastOf.set(sym, x);
  }
  const out = new Map(rec);
  for (const [id, e] of rec) {
    if (e.outcome !== 'open' || e.fillAt === null) continue;
    const m = evals.get(id);
    let px = m?.outcome === 'open' && m.fillAt === e.fillAt ? m.markPx : undefined, at = px !== undefined ? m!.markAt! : -Infinity;
    const c = cards.get(id), x = c ? lastOf.get(c.sym) : undefined;
    if (x && x[0] + M5_MS > e.fillAt && x[0] + M5_MS > at) { px = x[4]; at = x[0] + M5_MS; }
    if (px !== undefined) out.set(id, { ...e, markPx: px, markAt: at });
  }
  return out;
}
const yieldLoop = (): Promise<void> => new Promise((r) => setImmediate(r));
/** A card's candles are topped up at most this often. */
export const TOPUP_EVERY_MS = 5 * 60_000;
const PAUSE_MS = 5 * 60_000;
const FAPI = 'https://fapi.binance.com';
const KST_MS = 9 * 3_600_000;

export const kstDay = (ms: number): string => new Date(ms + KST_MS).toISOString().slice(0, 10);
const baseSym = (sym: string): string => sym.toUpperCase().replace(/USDT$/, '');
export const cardId = (f: Pick<FrozenSetup, 'key' | 'createdAt'>): string => `${f.key}@${f.createdAt}`;
export const cardOf = (f: FrozenSetup): CardInput => ({ id: cardId(f), key: f.key, sym: baseSym(f.sym), dir: f.dir, triggerType: f.triggerType, createdAt: f.createdAt, signalBarClose: f.signalBarClose, expiresAt: f.expiresAt, entry: f.entry, sl: f.sl, t1: f.t1, against: Array.isArray(f.warn) ? f.warn.includes(TREND_AGAINST) : undefined });
/** The finder's warn for a card against the 4H EMA50 trend (the withTrend scorecard row, 2026-11-15 v4). */
export const TREND_AGAINST = '추세 역행';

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
 *
 * 신규 진입 중단 (2026-11-22, `halt.manual`): an entry is skipped (`manual`) when its fill time or the time the book learned
 * of the fill (`learnedAt`, the fill line's loggedAt) falls inside a window the owner's halt file was on. Exits, open trades
 * and the day rules are untouched — a trade opened before the switch still runs to SL / T1 / timeout.
 */
export interface ManualHaltInput { windows: readonly HaltWindow[]; /** card id → when the book learned of its fill. */ learnedAt?: ReadonlyMap<string, number> }
export const inHalt = (windows: readonly HaltWindow[], t: number | undefined): boolean => t !== undefined && windows.some((w) => t >= w.from && (w.to === null || t < w.to));
export function simulateBook(cards: readonly CardInput[], evals: ReadonlyMap<string, CardEval>, now: number, rules: { startEquity: number; riskPct: number; dayLossPct: number; lossStreak: number } = BOOK_RULES, manual?: ManualHaltInput, cap: { maxOpen: number; from: number | null } = BOOK_CAP): BookView {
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
  const trades = new Map<string, BookTrade>(), held = new Set<string>(); // `${sym}|${dir}` with a trade open
  const dayStart = new Map<string, number>(), dayPnl = new Map<string, number>(), streak = new Map<string, number>(), halted = new Map<string, HaltReason>();
  let equity = rules.startEquity, peak = equity, maxDd = 0, maxDdPct = 0;
  const openDay = (d: string) => { if (!dayStart.has(d)) dayStart.set(d, equity); };
  for (const ev of evs) {
    const d = kstDay(ev.t);
    openDay(d);
    if (ev.kind === 1) {
      // one position per coin and direction: a second card on the same side while one is held is not a second trade
      if (held.has(`${ev.c.sym}|${ev.c.dir}`)) { v.cards.dup++; continue; }
      const h: HaltReason | undefined = halted.get(d) ?? (manual && (inHalt(manual.windows, ev.e.fillAt!) || inHalt(manual.windows, manual.learnedAt?.get(ev.c.id))) ? 'manual' : undefined)
        // 동시 보유 한도 (BOOK_CAP): only fills at/after `from`; `held` = the book trades open right now
        ?? (cap.from !== null && ev.e.fillAt! >= cap.from && held.size >= cap.maxOpen ? 'max_open' : undefined);
      if (!h) held.add(`${ev.c.sym}|${ev.c.dir}`);
      trades.set(ev.c.id, {
        id: ev.c.id, sym: ev.c.sym, dir: ev.c.dir, fillAt: ev.e.fillAt!, fillPx: ev.e.fillPx!, sl: ev.c.sl, t1: ev.c.t1, netR: ev.e.netR!,
        riskUsd: h ? 0 : equity * rules.riskPct, status: h ? 'skipped' : 'open', ...(h ? { skipReason: h } : {}),
        exitAt: null, exitPx: null, outcome: ev.e.outcome, realizedR: null, pnlUsd: null,
      });
      continue;
    }
    const tr = trades.get(ev.c.id);
    if (!tr || tr.status === 'skipped') continue;
    held.delete(`${tr.sym}|${tr.dir}`);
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

/**
 * flags.jsonl lines (append-only, never in entry-frozen.json or a ledger): `backfill_suspect` = one of the audit's 23;
 * `before_card_fill` = under the old rules this card would have filled on a candle from before it (computed, any card).
 */
export const FLAGS_FILE = 'flags.jsonl';
export interface CardFlag { v: 1; id: string; flag: 'backfill_suspect' | 'before_card_fill'; card: string; sym: string; dir: string; createdAt: number; loggedAt: number; at?: number; px?: number; source: string }
export function cardFlags(c: CardInput, marks: readonly BackfillMark[], old: CardEval | undefined, loggedAt: number): CardFlag[] {
  const base = { v: 1 as const, card: c.id, sym: c.sym, dir: c.dir, createdAt: c.createdAt, loggedAt };
  const out: CardFlag[] = [];
  if (isBackfill(marks, c)) out.push({ ...base, id: `backfill_suspect:${c.id}`, flag: 'backfill_suspect', source: '2026-11-15 감사: 지정가가 카드 생성 전 가격으로 체결 처리됨 (backfill.json)' });
  if (old?.beforeCard && old.fillAt !== null && old.fillPx !== null) out.push({ ...base, id: `before_card_fill:${c.id}`, flag: 'before_card_fill', at: old.fillAt, px: old.fillPx, source: '옛 규칙으로 5분봉 재계산: 카드 생성 전 봉에서 체결' });
  return out;
}

/**
 * The card already held for the same coin, direction and zone (`key`) whose window was still open when `c` was made —
 * `c` is then the same zone frozen twice (2026-11-15 v3: the 타점 store froze 439 of 882 cards twice). Pure.
 */
export function twinOf(c: CardInput, held: Iterable<CardInput>): CardInput | undefined {
  for (const d of held) if (d.id !== c.id && d.key === c.key && d.createdAt <= c.createdAt && c.createdAt < d.expiresAt) return d;
  return undefined;
}

/* ───────── service ───────── */

export interface PaperbookDeps {
  /** The book's own folder (created on first run). */ dir: string;
  /** Public GET through the fixed-host transport; throws on failure. */ fetchJson: (url: string, timeoutMs: number) => Promise<unknown>;
  /** Copies of the 타점 frozen setups (EntryPlanService.cards). */ cards: () => Promise<FrozenSetup[]>;
  now?: () => number;
  /**
   * Called once when the scorecard's catch-up has finished (cards with a final book result but a rule set missing went from
   * some to none in this process): the server sends one MSG 알림 with the conclusion. Not at start when nothing was owed.
   */
  onCatchUpDone?: (sc: Scorecard) => void;
  /**
   * 목표가 도달 시간 (측정 줄, hitTimeService.ts): told the trades each rebuild, its records go to the scorecard only. The
   * book never reads them back; without it the scorecard has no `hitTime`.
   */
  hitTime?: { observe(trades: readonly HitTrade[]): void; recs(): ReadonlyMap<string, HitRec> };
  /**
   * 기록 전용 btcDownShort 줄 (2026-11-18, btcTrend.ts): BTCUSDT 4h bars, read by the scorecard only — the books, live.json
   * and every rule of the book never see them, nor its since_ms / missed bars (judged only from since_ms on). Without it
   * the row's shorts are all unknown.
   */
  btc4h?: { bars(): readonly Bar[]; sinceMs?(): number | null; missed?(): readonly number[] };
}
export interface PaperbookService { start(): void; stop(): void; tick(): Promise<void>; snapshot(): Promise<PaperbookResponse>; auditOf(f: FrozenSetup): FrozenAudit | undefined }

interface Stored { v: 1; startedAt: number }
/**
 * 신규 진입 중단 switch: `<book folder>/halt.json`, written by the owner by hand (the hub has no button and never writes it).
 * `{"halted": true, "note": "..."}` = on · `{"halted": false}` or no file = off. A file that is there but cannot be read as
 * that shape counts as ON (an owner who made the file meant to stop). Read at every tick.
 */
export const HALT_FILE = 'halt.json';
/** When the book saw the switch go on and off (append-only, the book's own lines): the windows survive a restart. */
export const HALT_LOG_FILE = 'halt-log.jsonl';
interface HaltLine { id: string; at: number; kind: 'on' | 'off'; note?: string | null }
export function parseHalt(text: string | null): { on: boolean; note: string | null } {
  if (text === null) return { on: false, note: null };
  try {
    const j = JSON.parse(text) as { halted?: unknown; note?: unknown };
    if (j && typeof j === 'object' && typeof j.halted === 'boolean') return { on: j.halted, note: typeof j.note === 'string' ? j.note.slice(0, 200) : null };
  } catch { /* below */ }
  return { on: true, note: '중단 파일을 읽지 못해 중단으로 봄' };
}
/** The halt log's lines → windows (an `on` while on, or an `off` while off, changes nothing). */
export function haltWindows(lines: readonly HaltLine[]): HaltWindow[] {
  const out: HaltWindow[] = [];
  for (const l of [...lines].sort((a, b) => a.at - b.at)) {
    const open = out[out.length - 1]?.to === null ? out[out.length - 1] : undefined;
    if (l.kind === 'on' && !open) out.push({ from: l.at, to: null });
    else if (l.kind === 'off' && open) open.to = l.at;
  }
  return out;
}
type EvalRec = CardEval & { funded?: boolean };
const readLines = <T extends { id: string }>(text: string): T[] => text.split('\n').filter(Boolean).flatMap((l) => { try { const x = JSON.parse(l) as T; return typeof x?.id === 'string' ? [x] : []; } catch { return []; } });

export function createPaperbookService(deps: PaperbookDeps): PaperbookService {
  const now = deps.now ?? Date.now;
  const f = (name: string) => path.join(deps.dir, name);
  let startedAt = 0, loaded: Promise<void> | null = null, timer: ReturnType<typeof setInterval> | null = null, busy = false;
  let pausedUntil = 0, lastError: string | null = null, updatedAt: number | null = null;
  const cards = new Map<string, CardInput>(), evals = new Map<string, EvalRec>(), bars = new Map<string, M5[]>(), toppedAt = new Map<string, number>();
  let marks: BackfillMark[] = [], written = new Set<string>(), logged = new Set<string>(), flagged = new Set<string>();
  const variants = new Map<string, VariantEvals>();
  let scorecard: Scorecard | undefined;
  /** trade-events.jsonl as parsed at load plus every line appended since (the file is only appended to, by this service). */
  let tradeEvents: TradeEvent[] = [];
  /** Files rewritten only when something in them changed. */
  const dirty = { cards: true, evals: true, variants: true };
  /** Cards owed by the catch-up at the last tick (−1 = not counted yet). */
  let owedBefore = -1;
  const flaggedIds = new Set<string>();
  let live: BookView = emptyView(BOOK_RULES.startEquity, now()), replay: BookView = emptyView(BOOK_RULES.startEquity, now());
  let haltLines: HaltLine[] = [], haltIds = new Set<string>(), halt: ManualHalt = { on: false, since: null, note: null };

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
    for (const [k, v] of Object.entries((await readJson<Record<string, VariantEvals>>('variants.json')) ?? {})) if (v?.old && v.closeFix) variants.set(k, v);
    tradeEvents = parseEvents(await readFile(f(TRADE_EVENTS_FILE), 'utf8').catch(() => ''));
    logged = new Set(tradeEvents.map((e) => e.id));
    for (const x of readLines<CardFlag>(await readFile(f(FLAGS_FILE), 'utf8').catch(() => ''))) { flaggedIds.add(x.id); if (x.flag === 'backfill_suspect') flagged.add(x.card); }
    haltLines = readLines<HaltLine>(await readFile(f(HALT_LOG_FILE), 'utf8').catch(() => '')).filter((l) => Number.isFinite(l.at) && (l.kind === 'on' || l.kind === 'off'));
    haltIds = new Set(haltLines.map((l) => l.id));
  })());

  const fail = (e: unknown) => { const msg = e instanceof Error ? e.message : String(e); lastError = msg.slice(0, 200); if (isRateLimited(msg)) pausedUntil = now() + PAUSE_MS; };
  const klines = async (c: CardInput, from: number, end = cardHorizon(c)): Promise<M5[]> => {
    const q = await deps.fetchJson(`${FAPI}/fapi/v1/klines?symbol=${c.sym}USDT&interval=5m&startTime=${from}&limit=1500`, 20_000) as unknown[][];
    const t = now();
    return q.map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])] as M5).filter((b) => b[0] + M5_MS <= t && b[0] < end);
  };
  const fundingOf = async (c: CardInput, from: number, to: number): Promise<Funding[]> => {
    const q = await deps.fetchJson(`${FAPI}/fapi/v1/fundingRate?symbol=${c.sym}USDT&startTime=${from}&endTime=${to}&limit=1000`, 20_000) as { fundingTime: number; fundingRate: string }[];
    return q.map((x) => ({ t: Number(x.fundingTime), rate: Number(x.fundingRate) })).filter((x) => Number.isFinite(x.t) && Number.isFinite(x.rate));
  };
  /**
   * One card: fetch what is missing, evaluate under the book's rules and the scorecard's two old rule sets, and once a
   * result has closed, fetch the funding (one call over every closed result) and evaluate again (then final). A card whose
   * book eval is already final is only re-run for the rule sets still missing (the scorecard's catch-up).
   */
  const step = async (c: CardInput) => {
    const t = now(), have = bars.get(c.id) ?? [];
    const { from } = m5Window(c, t);
    const keep = evals.get(c.id)?.final ? evals.get(c.id) : undefined;
    // a catch-up fetch reaches as far as one call can (1500 candles), for this coin's later cards
    const got = await klines(c, have.length ? have[have.length - 1]![0] + M5_MS : from, keep && !have.length ? from + 1500 * M5_MS : cardHorizon(c));
    const fetched = [...have, ...got.filter((b) => !have.length || b[0] > have[have.length - 1]![0])];
    const all = fetched.filter((b) => b[0] < cardHorizon(c));
    bars.set(c.id, all); toppedAt.set(c.id, t);
    const run = (fund: Funding[] = []) => ({ e: keep ?? evaluateCard(c, all, t, fund), ...variantsOf(c, all, t, fund) });
    let r = run(), funded = false;
    const closed = [keep ? null : r.e, r.old, r.closeFix, r.retest, r.nextOpen].filter((x): x is CardEval => !!x && x.final && x.exitAt !== null && x.fillAt !== null);
    if (closed.length) { r = run(await fundingOf(c, Math.min(...closed.map((x) => x.fillAt!)), Math.max(...closed.map((x) => x.exitAt!)))); funded = true; }
    if (!keep) { evals.set(c.id, r.e.final && r.e.exitAt !== null ? { ...r.e, funded } : r.e); dirty.evals = true; }
    const { e: _e, ...v } = r;
    variants.set(c.id, v); dirty.variants = true;
    if (r.e.final && variantsFinal(c, variants.get(c.id))) bars.delete(c.id);
    if (keep) await catchUpSiblings(c, fetched, t);
  };
  /** The scorecard's rule sets for one card (the next-bar re-entry and the next-5m-open fill only for a close-type card; a limit card's are its v2). */
  const variantsOf = (c: CardInput, m5: readonly M5[], t: number, fund: Funding[]): VariantEvals => ({
    old: evaluateCard(c, m5, t, fund, RULES_OLD), closeFix: evaluateCard(c, m5, t, fund, RULES_CLOSE_FIX),
    ...(isCloseType(c) ? { retest: evaluateCard(c, m5, t, fund, RULES_RETEST), nextOpen: evaluateCard(c, m5, t, fund, RULES_NEXT_OPEN) } : {}),
  });
  /**
   * The scorecard's catch-up shares one fetch: other finished cards of the same coin whose whole window lies inside the
   * candles just fetched get their old-rule results from them too (one funding call for all of them).
   */
  const catchUpSiblings = async (c: CardInput, all: readonly M5[], t: number) => {
    if (!all.length) return;
    const first = all[0]![0], last = all[all.length - 1]![0] + M5_MS;
    const sibs = [...cards.values()].filter((d) => d.id !== c.id && d.sym === c.sym && evals.get(d.id)?.final && !variantsFinal(d, variants.get(d.id)) && !bars.has(d.id)
      && d.signalBarClose >= first && Math.min(t - M5_MS, cardHorizon(d)) <= last);
    if (!sibs.length) return;
    const fund = await fundingOf(c, Math.min(...sibs.map((d) => d.signalBarClose)), Math.max(...sibs.map((d) => cardHorizon(d))));
    for (const d of sibs) {
      await yieldLoop(); // one sibling at a time: an HTTP request waiting on the loop goes first
      const own = all.filter((b) => b[0] < cardHorizon(d));
      const v = variantsOf(d, own, t, fund);
      if (variantsFinal(d, v)) { variants.set(d.id, v); dirty.variants = true; }
    }
  };
  /** Every rule set the scorecard asks of this card has a result (final or not). */
  const hasEveryRuleSet = (c: CardInput, v: VariantEvals | undefined) => !!v?.old && !!v.closeFix && (!isCloseType(c) || (!!v.retest && !!v.nextOpen));
  const due = (): { full: CardInput[]; top: CardInput[] } => {
    const t = now(), open = [...cards.values()].filter((c) => !(evals.get(c.id)?.final && variantsFinal(c, variants.get(c.id))) && c.createdAt <= t);
    // the book's own work first (live, then the newest replay cards), the scorecard's catch-up of finished cards last
    const book = (c: CardInput) => Number(!evals.get(c.id)?.final);
    // (oldest first there, so one coin's fetch covers its later cards too — catchUpSiblings). A card that can finish now
    // (a rule set never run) goes before one whose every rule set already has a result still open — that one waits on the
    // market (11-15: three MAGMA cards with a ② trade open until 11-18 took 3 of the 4 slots every tick, 20 close cards waited)
    const waits = (c: CardInput) => Number(!!evals.get(c.id)?.final && hasEveryRuleSet(c, variants.get(c.id)));
    open.sort((a, b) => book(b) - book(a) || (book(a) ? Number(b.createdAt >= startedAt) - Number(a.createdAt >= startedAt) || b.createdAt - a.createdAt : waits(a) - waits(b) || a.createdAt - b.createdAt));
    // the catch-up (book result final) is capped per tick so a tick stays short; only a card fetched this tick takes a
    // slot (one topped up less than TOPUP_EVERY_MS ago does not)
    const isDue = (c: CardInput) => !bars.has(c.id) || t - (toppedAt.get(c.id) ?? 0) >= TOPUP_EVERY_MS;
    let catchUp = 0;
    const capped = open.filter((c) => !evals.get(c.id)?.final || (isDue(c) && catchUp++ < CATCHUP_PER_TICK));
    return {
      full: capped.filter((c) => !bars.has(c.id)).slice(0, FULL_PER_TICK),
      top: capped.filter((c) => bars.has(c.id) && t - (toppedAt.get(c.id) ?? 0) >= TOPUP_EVERY_MS).slice(0, TOPUP_PER_TICK),
    };
  };
  const append = async <T extends { id: string }>(name: string, lines: T[], into: Set<string>): Promise<T[]> => {
    const fresh = lines.filter((x) => !into.has(x.id));
    if (!fresh.length) return [];
    await mkdir(deps.dir, { recursive: true });
    await appendFile(f(name), fresh.map((x) => JSON.stringify(x)).join('\n') + '\n', { mode: 0o600 });
    for (const x of fresh) into.add(x.id);
    return fresh;
  };
  /** Read the switch; a change from the last known state is one line in the halt log. */
  const readHalt = async () => {
    const t = now();
    const text = await readFile(f(HALT_FILE), 'utf8').catch((e: NodeJS.ErrnoException) => (e?.code === 'ENOENT' ? null : '\u0000'));
    const h = parseHalt(text);
    const w = haltWindows(haltLines), open = w[w.length - 1]?.to === null;
    if (h.on !== open) haltLines.push(...await append<HaltLine>(HALT_LOG_FILE, [{ id: `${h.on ? 'on' : 'off'}:${t}`, at: t, kind: h.on ? 'on' : 'off', note: h.note }], haltIds));
    const now2 = haltWindows(haltLines), last = now2[now2.length - 1];
    halt = { on: h.on, since: h.on && last?.to === null ? last.from : null, note: h.on ? h.note : null };
  };
  const rebuild = async () => {
    const t = now(), all = [...cards.values()];
    // 1. the record: each checked card's steps so far, then the flags — both append-only
    // what was just appended is exactly what the file now holds past the load (the first line per id wins in both)
    tradeEvents.push(...await append(TRADE_EVENTS_FILE, all.flatMap((c) => { const e = evals.get(c.id); return e ? cardEvents(c, e, c.createdAt >= startedAt ? 'live' : 'replay', t) : []; }), logged));
    const flags = all.flatMap((c) => cardFlags(c, marks, variants.get(c.id)?.old, t));
    await append(FLAGS_FILE, flags, flaggedIds);
    for (const x of flags) if (x.flag === 'backfill_suspect') flagged.add(x.card);
    await yieldLoop();
    // 2. the books, from the record as written (kept in memory line for line, not read back every tick)
    const rec = evalsFromEvents(tradeEvents);
    const marked = markOpen(rec, evals, bars, cards, t);
    // the owner's halt applies to the live book only (replay = old cards run back, nothing new to stop)
    const learnedAt = new Map(tradeEvents.filter((e) => e.stage === 'fill').map((e) => [e.card, e.loggedAt] as const));
    live = simulateBook(all.filter((c) => c.createdAt >= startedAt), rec, t, BOOK_RULES, { windows: haltWindows(haltLines), learnedAt });
    replay = simulateBook(all.filter((c) => c.createdAt < startedAt), rec, t);
    // ① from the record, ①′ for a close card (a limit card's ①′ is its ①); in memory only, and a failure never stops the book
    try { deps.hitTime?.observe(all.flatMap((c) => [hitTradeOf('v2', c, rec.get(c.id)), isCloseType(c) ? hitTradeOf('nextOpen', c, variants.get(c.id)?.nextOpen) : null].filter((x): x is HitTrade => !!x))); } catch { /* measurement only */ }
    // a reader with no since_ms yet judges nothing (no backfill); one without sinceMs at all is the pure definition
    const btcSince = deps.btc4h?.sinceMs ? deps.btc4h.sinceMs() : undefined;
    scorecard = buildScorecard(all, marked, variants, flagged, deps.hitTime?.recs(), btcSince === null ? [] : deps.btc4h?.bars(), { since: btcSince ?? null, missed: deps.btc4h?.missed?.() ?? [] }, startedAt);
    updatedAt = t;
    const fresh = bookEvents(live).filter((e) => !written.has(e.id));
    if (fresh.length) { await mkdir(deps.dir, { recursive: true }); await appendFile(f('events.jsonl'), fresh.map((e) => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 }); for (const e of fresh) written.add(e.id); }
    await yieldLoop();
    if (dirty.cards) { await atomic('cards.json', JSON.stringify(all)); dirty.cards = false; }
    if (dirty.evals) { await atomic('evals.json', JSON.stringify(Object.fromEntries(evals))); dirty.evals = false; }
    await atomic('live.json', JSON.stringify(live));
    await atomic('replay.json', JSON.stringify(replay));
    if (dirty.variants) { await atomic('variants.json', JSON.stringify(Object.fromEntries(variants))); dirty.variants = false; }
    // the catch-up's end: one notice when what was owed is done
    const owed = all.filter((c) => evals.get(c.id)?.final && !variantsFinal(c, variants.get(c.id))).length;
    if (owedBefore > 0 && owed === 0 && scorecard) { try { deps.onCatchUpDone?.(scorecard); } catch { /* a notice never stops the book */ } }
    owedBefore = owed;
  };

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await load();
      await readHalt();
      for (const s of await deps.cards()) {
        const c = cardOf(s);
        // a card stored before the trend flag existed takes it from its freeze record while that record is still kept
        const had = cards.get(c.id);
        if (had) { if (had.against === undefined) { cards.set(c.id, { ...had, against: c.against }); dirty.cards = true; } continue; }
        // one coin, direction and zone is one card: a twin frozen while the first one's window is open is not a second card
        if (twinOf(c, cards.values())) continue;
        cards.set(c.id, c); dirty.cards = true;
      }
      if (now() >= pausedUntil) {
        const { full, top } = due();
        for (const c of [...full, ...top]) {
          if (now() < pausedUntil) break;
          if (evals.get(c.id)?.final && variantsFinal(c, variants.get(c.id))) continue; // done by a sibling's fetch this tick
          try { await step(c); lastError = null; } catch (e) { fail(e); }
          await yieldLoop();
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
      return { paper_only: true, startedAt, updatedAt, rules: BOOK_RULES, cost: COST_V2, live, replay, lastError, halt, ...(scorecard ? { scorecard } : {}) };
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
