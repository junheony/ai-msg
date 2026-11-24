/**
 * 트레이딩-ver2 (cblabx-lab), read-only: the paper engine (:8771 /api/paper/state, /trades, /equity, /events) and its
 * hash-chained ledger (:8793 /health, /ledger, /ledger/stats, /ledger/verify). GET only; nothing here starts, stops or
 * writes anything. The equity series (~6k rows for four books) and the trade/event lists are fetched once a minute.
 * Upstream `key` fields (row ids) are never forwarded: stripSecrets would drop them anyway, and nothing needs them.
 */
import type { HubChartSeries, HubSource, Ver2Book, Ver2Event, Ver2Fill, Ver2Ledger, Ver2LedgerRecord, Ver2LedgerStat, Ver2Paper, Ver2Position, Ver2Trade } from '../../shared/hub-types';
import { judgeStall, stallError, type EngineStall } from '../../shared/engine-stall';
import { HUB_TIMEOUTS, HUB_URLS, SLOW_CACHE_MS, arr, bool, errorText, fmtClock, fmtKst, isObj, num, objs, probe, scrub, slowCache, str, toIso, type HubDeps } from './shared';

/** Points on the shared equity axis; sparklines keep the last SPARK_N of a book's own series. */
export const EQUITY_POINTS = 120;
export const SPARK_N = 60;
const MAX_TRADES = 40;
const MAX_EVENTS = 30;
const MAX_RECORDS = 40;
const MAX_FILLS = 12;

const kst = (v: unknown): string | null => str(v, 30);

/* ───────── paper engine ───────── */

export interface EquityRow { ts: number; book: string; value: number }

export function parseEquity(raw: unknown): EquityRow[] {
  const rows = isObj(raw) ? objs(raw.equity) : objs(raw);
  const out: EquityRow[] = [];
  for (const r of rows) { const ts = num(r.ts), v = num(r.value), b = str(r.book, 30); if (ts !== null && v !== null && b) out.push({ ts, book: b, value: v }); }
  return out.sort((a, b) => a.ts - b.ts);
}

/**
 * One time axis for every book: at most `points` evenly spaced timestamps over the whole range; a book's value at a tick
 * is its last value at or before it (null before its first). Labels: clock when the range is one day, day+clock otherwise.
 */
export function equityChart(rows: EquityRow[], bookOrder: string[], points = EQUITY_POINTS): { x: string[]; series: HubChartSeries[]; last: Record<string, (number | null)[]> } | null {
  if (rows.length === 0) return null;
  const stamps = [...new Set(rows.map((r) => r.ts))].sort((a, b) => a - b);
  const pick = stamps.length <= points ? stamps : Array.from({ length: points }, (_, i) => stamps[Math.round((i / (points - 1)) * (stamps.length - 1))]!);
  const books = [...bookOrder, ...[...new Set(rows.map((r) => r.book))].filter((b) => !bookOrder.includes(b))];
  const byBook = new Map<string, EquityRow[]>();
  for (const r of rows) { const l = byBook.get(r.book); if (l) l.push(r); else byBook.set(r.book, [r]); }
  const oneDay = pick[pick.length - 1]! - pick[0]! < 86_400_000;
  const x = pick.map((t) => { const iso = new Date(t).toISOString(); return oneDay ? fmtClock(iso) : fmtKst(iso); });
  const series: HubChartSeries[] = [];
  const last: Record<string, (number | null)[]> = {};
  for (const b of books) {
    const l = byBook.get(b) ?? [];
    let j = 0; let cur: number | null = null;
    const values = pick.map((t) => { while (j < l.length && l[j]!.ts <= t) { cur = l[j]!.value; j++; } return cur; });
    series.push({ name: b, values });
    last[b] = l.length <= SPARK_N ? l.map((r) => r.value) : Array.from({ length: SPARK_N }, (_, i) => l[Math.round((i / (SPARK_N - 1)) * (l.length - 1))]!.value);
  }
  return { x, series, last };
}

/**
 * 은퇴 북: the engine marks a retired book itself (`retired: true` / `status: 'retired' | 'paused'`, from V4_PAPER_RETIRED and the
 * open-ended pause policy). Until it flags the five zoo3 books paused on 2026-11-25 (pause_policy_v1.json), this list stands in for
 * a book that carries no explicit flag; an explicit `retired: false` always wins.
 */
export const RETIRED_FALLBACK = new Set(['zoo3_volreg_4h', 'zoo3_donchlo_4h', 'zoo3_l0dip_1h', 'zoo3_regimehold_1d', 'zoo3_l20dca_1h']);
export function isRetiredBook(b: Record<string, unknown>, id: string): boolean {
  if (b.retired === true || b.paused === true) return true;
  const status = typeof b.status === 'string' ? b.status.toLowerCase() : '';
  if (status === 'retired' || status === 'paused') return true;
  if (b.retired === false) return false;
  return RETIRED_FALLBACK.has(id);
}

export function parseBooks(state: Record<string, unknown> | null, spark: Record<string, (number | null)[]>): { books: Ver2Book[]; open: Ver2Position[] } {
  const books: Ver2Book[] = []; const open: Ver2Position[] = [];
  for (const b of objs(state?.books).slice(0, 12)) {
    const id = str(b.id, 30) ?? '?';
    const pos = objs(b.open).slice(0, 20).map((p): Ver2Position => ({ book: id, sym: scrub(p.sym, 12) || '?', side: scrub(p.side, 8), entry: num(p.entry), stop: num(p.stop), tp: num(p.tp), qty: num(p.qty), entryKst: kst(p.entry_kst), mark: num(p.mark), upnl: num(p.upnl), upnlPct: num(p.upnl_pct) }));
    open.push(...pos);
    books.push({
      id, label: scrub(b.label, 60) || id, strategy: scrub(b.strategy, 20), tf: scrub(b.tf, 8), symbols: arr(b.symbols).filter((s): s is string => typeof s === 'string').slice(0, 12).map((s) => scrub(s, 12)),
      cashStart: num(b.cash_start), equity: num(b.equity), realized: num(b.realized), unrealized: num(b.unrealized), nTrades: num(b.n_trades), wins: num(b.wins), netPnl: num(b.net_pnl_trades), avgR: num(b.avg_r), maxDdPct: num(b.max_dd_pct),
      openN: pos.length, lastBarKst: kst(b.last_bar_kst), signalsSeen: num(b.signals_seen), spark: spark[id] ?? [], ...(isRetiredBook(b, id) ? { retired: true } : {}),
    });
  }
  return { books, open };
}

export const parseTrades = (raw: unknown): Ver2Trade[] => objs(isObj(raw) ? raw.trades : raw).map((t): Ver2Trade => ({ book: scrub(t.book, 30) || '?', sym: scrub(t.sym, 12) || '?', side: scrub(t.side, 8), entryKst: kst(t.entry_kst), exitKst: kst(t.exit_kst), entry: num(t.entry), exit: num(t.exit), reason: scrub(t.reason, 20), pnl: num(t.pnl), r: num(t.r) })).sort((a, b) => (b.exitKst ?? '').localeCompare(a.exitKst ?? '')).slice(0, MAX_TRADES);
const FILL_REASON: Record<string, Ver2Fill['reason']> = { stop: 'stop', sl: 'stop', tp: 'tp', 'tp1+tp2': 'tp', tp2: 'tp', tp1: 'partial', 'tp1+stop': 'partial-stop' };
const tradeList = (raw: unknown): Record<string, unknown>[] | null => (raw === null || raw === undefined ? null : objs(isObj(raw) ? raw.trades : raw));
/**
 * 모의 거래 라이브: every real close from the two trade lists the engine serves (core /api/paper/trades, /api/zoo3/trades),
 * merged newest first. The efv1 feed is gone (V4_EFV1=0, 2026-11-25); a re-enabled engine shows its book in the book list only.
 * Closes of 은퇴 북 (`retired` ids) are left out, so the feed and the headline totals come from the same set. Same exit time → the higher ledger id first, then symbol, so the order is fixed.
 * `total` is every close read (the set the books' n_trades counts), null when one of the lists has never answered.
 */
export function parseFills(core: unknown, zoo3: unknown, retired: ReadonlySet<string> = new Set()): { fills: Ver2Fill[]; total: number | null } {
  const lists = [tradeList(core), tradeList(zoo3)];
  const side = (v: unknown): 'long' | 'short' => (String(v).toLowerCase() === 'short' ? 'short' : 'long');
  const one = (t: Record<string, unknown>, src: Ver2Fill['src']): (Ver2Fill & { id: number }) | null => {
    const exitTs = num(t.exit_ts), pnl = num(t.pnl), exitKst = kst(t.exit_kst);
    if (exitTs === null || pnl === null || !exitKst) return null;
    const why = scrub(t.reason, 20).toLowerCase();
    return { exitKst, exitTs, pnl, src, id: num(t.id) ?? 0, side: side(t.side), reason: src === 'zoo3' && !why ? 'other' : FILL_REASON[why] ?? 'other',
      book: scrub(t.book, 30) || '?', sym: (scrub(src === 'zoo3' ? t.entity : t.sym, 16) || '?').replace(/USDT$/, '') };
  };
  const all = (['paper', 'zoo3'] as const).flatMap((src, i) => (lists[i] ?? []).map((t) => one(t, src)).filter((f): f is Ver2Fill & { id: number } => f !== null && !retired.has(f.book)));
  all.sort((a, b) => b.exitTs - a.exitTs || b.id - a.id || a.sym.localeCompare(b.sym));
  return { fills: all.slice(0, MAX_FILLS).map(({ id: _id, ...f }) => f), total: lists.every((l) => l !== null) ? all.length : null };
}

/**
 * Newest MAX_EVENTS first. The paper engine's `/api/paper/events` is newest-first (126 rows on 2026-11-10, [0] = 02:44
 * start); the old `.reverse().slice()` kept the 30 oldest (audit X5). Sorted by time so either upstream order works;
 * the sort is stable, so same-minute rows keep the upstream order.
 */
export const parseEvents = (raw: unknown): Ver2Event[] => objs(isObj(raw) ? raw.events : raw).map((e): Ver2Event => ({ kst: kst(e.kst), kind: scrub(e.kind, 12), msg: scrub(e.msg, 160) })).sort((a, b) => (b.kst ?? '').localeCompare(a.kst ?? '')).slice(0, MAX_EVENTS);

export function buildPaper(state: Record<string, unknown> | null, error: string | null, trades: unknown, equity: EquityRow[] | null, events: unknown, more?: { zoo3: unknown }, stall: EngineStall | null = null): Ver2Paper {
  const bookOrder = objs(state?.books).map((b) => str(b.id, 30) ?? '?');
  const chart = equity ? equityChart(equity, bookOrder) : null;
  const { books, open } = parseBooks(state, chart?.last ?? {});
  const fills = more ? parseFills(trades, more.zoo3, new Set(books.filter((b) => b.retired).map((b) => b.id))) : null;
  return {
    ok: state !== null, error: state ? null : (error ?? '오류'),
    live: bool(state?.live), mode: state ? scrub(state.mode, 60) || null : null, exchangeData: state ? scrub(state.exchange_data, 60) || null : null,
    startedKst: kst(state?.started_kst), firstStartKst: kst(state?.first_start_kst), nowKst: kst(state?.now_kst), uptimeS: num(state?.uptime_s), loops: num(state?.loops), errors: num(state?.errors), lastError: state ? scrub(state.last_error, 160) || null : null, lastErrorKst: kst(state?.last_error_kst), lastPollKst: kst(state?.last_poll_kst), pollS: num(state?.poll_s), feePct: num(state?.fee_pct), notionalFrac: num(state?.notional_frac),
    books, open, trades: parseTrades(trades), events: parseEvents(events), ...(fills ? { fills: fills.fills, fillTotal: fills.total } : {}),
    equity: chart ? { x: chart.x, series: chart.series } : null,
    rules: state ? scrub(state.rules, 300) || null : null, disclaimer: state ? scrub(state.disclaimer, 160) || null : null,
    stall,
  };
}

/* ───────── ledger ───────── */

export function parseStats(raw: unknown): { stats: Ver2LedgerStat[]; maxLatencyS: number | null } {
  const s = isObj(raw) && isObj(raw.stats) ? raw.stats : {};
  const stats = Object.entries(s).filter((e): e is [string, Record<string, unknown>] => isObj(e[1])).slice(0, 12).map(([book, v]): Ver2LedgerStat => ({ book: scrub(book, 30), signals: num(v.signals), signalsCert: num(v.signals_cert), exits: num(v.exits), exitsCert: num(v.exits_cert), rCertSum: num(v.r_cert_sum), latencyMedianS: num(v.latency_median_s), progress: str(v.progress, 12) }));
  return { stats, maxLatencyS: isObj(raw) ? num(raw.max_latency_s) : null };
}

export const parseRecords = (raw: unknown): Ver2LedgerRecord[] => objs(isObj(raw) ? raw.records : raw).map((r): Ver2LedgerRecord => {
  const b = isObj(r.body) ? r.body : {};
  return { seq: num(r.seq), tsKst: kst(r.ts_kst), kind: scrub(b.kind, 12), strategy: scrub(b.strategy, 20), sym: scrub(b.sym, 12), side: scrub(b.side, 8), reason: scrub(b.reason, 20), pnlPaper: num(b.pnl_paper), rPaper: num(b.r_paper), rCert: num(b.r_cert), certifiable: bool(b.certifiable) };
}).sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0)).slice(0, MAX_RECORDS);

export function buildLedger(health: Record<string, unknown> | null, error: string | null, records: unknown, stats: unknown, verify: unknown, stall: EngineStall | null = null): Ver2Ledger {
  const v = isObj(verify) ? verify : null;
  const st = parseStats(stats);
  return {
    ok: health !== null, error: health ? null : (error ?? '오류'),
    records: num(health?.records) ?? (isObj(records) ? num(records.total) : null), engineReady: bool(health?.engine_ready), lastPollKst: kst(health?.last_poll_kst), errors: num(health?.errors), lastError: health ? scrub(health.last_error, 160) || null : null,
    stats: st.stats, maxLatencyS: st.maxLatencyS,
    // the chain head hash is left out: it is an identifier of no use on a status card
    verify: v ? { ok: bool(v.ok), msg: scrub(v.msg, 120).replace(/,?\s*head [0-9a-f]+…?/i, ''), n: num(v.n), warnings: arr(v.warnings).filter((w): w is string => typeof w === 'string').slice(0, 10).map((w) => scrub(w, 160)) } : null,
    recent: parseRecords(records),
    stall,
  };
}

/* ───────── collector (slow parts cached per deps) ───────── */

interface SlowBundle { trades: unknown; equity: EquityRow[]; events: unknown; records: unknown; zoo3: unknown }
const slowByDeps = new WeakMap<HubDeps, () => Promise<{ value: SlowBundle | null; stale: boolean; error: string | null }>>();
function slowFor(deps: HubDeps): () => Promise<{ value: SlowBundle | null; stale: boolean; error: string | null }> {
  let s = slowByDeps.get(deps);
  if (!s) {
    // Each list keeps its last good answer; with none of them answering the load fails, so a blip is never cached for a minute as 자료 없음.
    let prev: SlowBundle | null = null;
    s = slowCache(SLOW_CACHE_MS.ver2, async () => {
      let answered = 0, firstErr: unknown = null;
      const get = (url: string): Promise<unknown> => deps.fetchJson(url, HUB_TIMEOUTS.default).then((v) => { answered++; return v; }, (err: unknown) => { firstErr ??= err; return null; });
      const [trades, equity, events, records, zoo3] = await Promise.all([get(HUB_URLS.paperTrades), get(HUB_URLS.paperEquity), get(HUB_URLS.paperEvents), get(HUB_URLS.ledgerRecords), get(HUB_URLS.zoo3Trades)]);
      if (answered === 0) throw firstErr;
      const next: SlowBundle = { trades: trades ?? prev?.trades ?? null, equity: equity === null ? (prev?.equity ?? []) : parseEquity(equity), events: events ?? prev?.events ?? null, records: records ?? prev?.records ?? null, zoo3: zoo3 ?? prev?.zoo3 ?? null };
      prev = next;
      return next;
    }, deps.now);
    slowByDeps.set(deps, s);
  }
  return s;
}

export interface Ver2Result { paper: Ver2Paper; ledger: Ver2Ledger; sources: HubSource[] }

export async function collectVer2(deps: HubDeps): Promise<Ver2Result> {
  const [state, pHealth, lHealth, stats, verify, slow] = await Promise.all([
    probe(deps, 'ver2 paper /api/paper/state', HUB_URLS.paperState, HUB_TIMEOUTS.default),
    probe(deps, 'ver2 paper /api/health', HUB_URLS.paperHealth, HUB_TIMEOUTS.default),
    probe(deps, 'ver2 ledger /health', HUB_URLS.ledgerHealth, HUB_TIMEOUTS.default),
    probe(deps, 'ver2 ledger /ledger/stats', HUB_URLS.ledgerStats, HUB_TIMEOUTS.default),
    probe(deps, 'ver2 ledger /ledger/verify', HUB_URLS.ledgerVerify, HUB_TIMEOUTS.default),
    slowFor(deps)().catch((err: unknown) => ({ value: null, stale: false, error: errorText(err) })),
  ]);
  const st = isObj(state.data) ? state.data : null;
  const lh = isObj(lHealth.data) ? lHealth.data : null;
  const bundle = slow.value;
  // 엔진 멈춤 (2026-11-25): the engine's own last_poll against its own clock, and its /health stale flag — a frozen loop still answers HTTP.
  const ph = isObj(pHealth.data) ? pHealth.data : null;
  const pStall = st ? judgeStall({ lastPollKst: kst(st.last_poll_kst), nowKst: kst(st.now_kst), nowMs: deps.now(), healthAgeS: num(ph?.last_poll_age_s), healthStale: ph && typeof ph.stale === 'boolean' ? ph.stale : null, healthOk: ph && typeof ph.ok === 'boolean' ? ph.ok : null }) : null;
  const lStall = lh ? judgeStall({ lastPollKst: kst(lh.last_poll_kst), nowMs: deps.now(), healthAgeS: num(lh.last_poll_age_s), healthStale: typeof lh.stale === 'boolean' ? lh.stale : null, healthOk: typeof lh.ok === 'boolean' ? lh.ok : null }) : null;
  const paper = buildPaper(st, state.source.error ?? null, bundle?.trades ?? null, bundle?.equity ?? null, bundle?.events ?? null, bundle ? { zoo3: bundle.zoo3 } : undefined, pStall);
  const ledger = buildLedger(lh, lHealth.source.error ?? null, bundle?.records ?? null, stats.data, verify.data, lStall);
  const pHealthOk = isObj(pHealth.data) && pHealth.data.ok === true;
  const stalled = (src: HubSource, s: EngineStall | null): HubSource => (s && src.ok ? { ...src, ok: false, error: stallError(s) } : src);
  const sources: HubSource[] = [
    stalled(state.source, pStall),
    stalled({ ...pHealth.source, ok: pHealth.source.ok && pHealthOk, ...(pHealth.source.ok && !pHealthOk ? { error: 'ok=false' } : {}) }, pStall),
    { name: 'ver2 paper equity/trades', ok: bundle !== null && bundle.equity.length > 0 && !slow.stale, ms: 0, ...(bundle === null ? { error: slow.error ?? '오류' } : bundle.equity.length === 0 ? { error: '자료 없음' } : slow.stale ? { error: '이전 값' } : {}) },
    stalled({ ...lHealth.source, ok: lHealth.source.ok && lh?.ok === true, ...(lHealth.source.ok && lh?.ok !== true ? { error: 'ok=false' } : {}) }, lStall),
    stats.source,
    { ...verify.source, ok: verify.source.ok && ledger.verify?.ok === true, ...(verify.source.ok && ledger.verify?.ok !== true ? { error: '검증 실패' } : {}) },
  ];
  return { paper, ledger, sources };
}

/** `2026-10-31 15:16` / `2026-10-31 15:16:10` (KST, as the bots print) → ISO; null otherwise. */
export const kstToIso = (v: string | null): string | null => (v && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(v) ? toIso(`${v.replace(' ', 'T')}${v.length === 16 ? ':00' : ''}+09:00`) : null);
