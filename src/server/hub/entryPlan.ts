/**
 * 타점 freeze store + universe scanner. The lab's entry_finder picks entry/stop/targets from the live price on every call,
 * so a poll can hand back a different level and a different R (a level inside ±0.3 ATR of the price drops out, the next
 * one becomes the "entry"). This module freezes each setup the first time the finder emits it (symbol + direction + zone)
 * and only a trigger, an invalidation or the expiry ever changes it. The scan runs here, in rotation over the 크라임 감시
 * universe, because the finder takes 30 symbols a call and asks Binance four times per symbol. GET only, public data,
 * no orders; the lab's paper engine and ledger are never touched.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { CycleService } from './entryCycle';
import { CYCLE_SYMBOL_RE } from './entryCycle';
import type { EntryUniverseCounts, FrozenDir, FrozenMeta, FrozenSetup, FrozenTrigger } from '../../shared/entry-plan';
import { DEFAULT_MIN_R, passesMinR } from '../../shared/entry-plan';

export const ENTRY_PLAN_PREFIX = '/api/hub/entry';
export const ENTRY_CYCLE_PREFIX = '/api/hub/entry/cycle';
export const FOUR_H_MS = 4 * 3_600_000;
export const FREEZE_EXPIRY_BARS = 6;
/** A triggered setup still open after this many bars is closed as expired, so a dead trade cannot hold its slot forever. */
export const TRIGGERED_MAX_BARS = 30;
export const ZONE_MATCH_ATR = 0.25;
/** The finder drops levels within this many ATR of the price; a frozen level missing inside it says nothing about the zone. */
const NEAR_EXCL_ATR = 0.35;
const HISTORY_MAX = 200;
export const FINDER_CHUNK = 30;
export const ROTATION_PER_TICK = 30;
export const TICK_MS = 60_000;
const UNIVERSE_MS = 10 * 60_000;
const COIN_RE = /^[A-Z0-9]{2,20}$/;
/** The finder's own default list: scanned every tick, the rest of the universe rotates. */
export const FINDER_CORE = 'LYN ARIA ELSA YGG SWARMS TAKE MASK AIN BULLA XAN IDOL FLOCK STAR ESPORTS AKE SIREN PROM'.split(' ');
/** scripts/sr/sr_refresh_hourly.py DEFAULT_SYMBOLS — kept on the universe whatever the crime board says. */
export const SR_BASE = 'BTC,ETH,HYPE,FET,ARIA,AIN,AIO,AKE,BABY,BANK,BICO,BILL,BREV,BTW,BULLA,DEXE,ELSA,ENSO,ESPORTS,EVAA,FF,HOME,KGEN,LAB,MASK,NAORIS,PROM,RIVER,SIREN,SPACE,TAC,TRIA,TRUST,UB,VELVET,XAN,YGG,LYN,SWARMS,TAKE,IDOL,FLOCK,STAR'.split(',');

/* ───────── pure: freeze ───────── */

export interface FinderScenario { dir: FrozenDir; entry: number; sl: number; t1: number; t2: number | null; R1: number; R2: number | null; warn: string[]; Rbest: number; ok: boolean; frozen?: FrozenMeta }
export interface FinderRow { sym: string; error?: string; price?: number; atr?: number; sup?: number[]; res?: number[]; poc?: number | null; val?: number | null; vah?: number | null; scenarios?: FinderScenario[]; best?: FinderScenario | null; no_setup?: boolean; [k: string]: unknown }
/** `[openMs, open, high, low, close]`, closed bars only, oldest first. */
export type Bar = [number, number, number, number, number];

export const lastClosedBarClose = (now: number): number => Math.floor(now / FOUR_H_MS) * FOUR_H_MS;
export const zoneIdOf = (dir: FrozenDir, entry: number): string => `${dir === 'LONG' ? 'S' : 'R'}${entry.toPrecision(6)}`;
const baseSym = (sym: string): string => sym.toUpperCase().replace(/USDT$/, '');

/** Limit at the zone when the last 4h close is on the right side of it; otherwise wait for the close back through it. */
export function triggerTypeOf(dir: FrozenDir, entry: number, lastClose: number | null): FrozenTrigger {
  if (lastClose === null) return 'zone_touch';
  if (dir === 'LONG') return lastClose < entry ? 'close_reclaim' : 'zone_touch';
  return lastClose > entry ? 'close_rejection' : 'zone_touch';
}

export function freezeScenario(row: FinderRow, s: FinderScenario, now: number, lastClose: number | null): FrozenSetup {
  const signalBarClose = lastClosedBarClose(now), zoneId = zoneIdOf(s.dir, s.entry);
  return {
    key: `${baseSym(row.sym)}:${s.dir}:${zoneId}`, sym: row.sym, dir: s.dir, zoneId, tf: '4h', createdAt: now, signalBarClose,
    triggerType: triggerTypeOf(s.dir, s.entry, lastClose), triggerPrice: s.entry,
    expiryBars: FREEZE_EXPIRY_BARS, expiresAt: signalBarClose + FREEZE_EXPIRY_BARS * FOUR_H_MS,
    invalidation: { side: s.dir === 'LONG' ? 'close_below' : 'close_above', level: s.sl },
    entry: s.entry, sl: s.sl, t1: s.t1, t2: s.t2, R1: s.R1, R2: s.R2, warn: [...s.warn], atr: row.atr ?? Math.abs(s.entry - s.sl),
    status: 'pending', statusAt: now, t1Hit: false, checkedTo: signalBarClose,
  };
}

/** Whether the finder's current level set says the frozen zone is gone (not merely filtered out because the price is near it). */
export function zoneGone(f: FrozenSetup, row: FinderRow): boolean {
  const levels = [...(row.sup ?? []), ...(row.res ?? []), row.poc, row.val, row.vah].filter((v): v is number => typeof v === 'number');
  if (levels.some((v) => Math.abs(v - f.entry) <= ZONE_MATCH_ATR * f.atr)) return false;
  if (row.price === undefined || Math.abs(row.price - f.entry) <= NEAR_EXCL_ATR * f.atr) return false;
  // the finder returns only its two nearest levels per side: beyond the farthest one, silence means nothing
  const side = f.dir === 'LONG' ? row.sup ?? [] : row.res ?? [];
  if (side.length < 2) return false;
  return f.dir === 'LONG' ? f.entry > side[side.length - 1]! : f.entry < side[side.length - 1]!;
}

const reached = (dir: FrozenDir, high: number, low: number, level: number): boolean => (dir === 'LONG' ? high >= level : low <= level);
const stopped = (dir: FrozenDir, high: number, low: number, sl: number): boolean => (dir === 'LONG' ? low <= sl : high >= sl);
const closeBeyond = (f: FrozenSetup, close: number): boolean => (f.invalidation.side === 'close_below' ? close < f.invalidation.level : close > f.invalidation.level);

function targetFor(f: FrozenSetup, high: number, low: number): void {
  if (reached(f.dir, high, low, f.t1)) f.t1Hit = true;
  if (reached(f.dir, high, low, f.t2 ?? f.t1)) f.status = 'target';
}

/** Move one record through the closed bars after `checkedTo`; the stop is checked before the target inside a bar (conservative). */
export function advanceSetup(f: FrozenSetup, bars: readonly Bar[], now: number): FrozenSetup {
  for (const [open, , high, low, close] of bars) {
    const closeAt = open + FOUR_H_MS;
    if (closeAt <= f.checkedTo) continue;
    if (f.status === 'pending') {
      if (closeBeyond(f, close)) f.status = 'invalidated';
      else if (open >= f.expiresAt) f.status = 'expired';
      else if (f.triggerType === 'zone_touch' ? (f.dir === 'LONG' ? low <= f.entry : high >= f.entry) : (f.dir === 'LONG' ? close > f.entry : close < f.entry)) { f.status = 'triggered'; f.statusAt = closeAt; }
    } else if (f.status === 'triggered') {
      if (stopped(f.dir, high, low, f.sl)) f.status = 'stopped';
      else { targetFor(f, high, low); if (f.status === 'triggered' && closeAt >= f.signalBarClose + TRIGGERED_MAX_BARS * FOUR_H_MS) f.status = 'expired'; }
    }
    f.checkedTo = closeAt;
    if (f.status !== 'pending' && f.status !== 'triggered') { f.statusAt = closeAt; return f; }
  }
  if (f.status === 'pending' && now >= f.expiresAt) { f.status = 'expired'; f.statusAt = f.expiresAt; }
  return f;
}

/** Between bar closes a limit at the zone can fill on the live price; every other transition waits for a close. */
export function liveTouch(f: FrozenSetup, price: number, now: number): void {
  if (f.status !== 'pending' || f.triggerType !== 'zone_touch' || now >= f.expiresAt) return;
  if (f.dir === 'LONG' ? price <= f.entry : price >= f.entry) { f.status = 'triggered'; f.statusAt = now; }
}

const metaOf = (f: FrozenSetup): FrozenMeta => ({ key: f.key, zoneId: f.zoneId, tf: f.tf, createdAt: f.createdAt, signalBarClose: f.signalBarClose, triggerType: f.triggerType, triggerPrice: f.triggerPrice, expiryBars: f.expiryBars, expiresAt: f.expiresAt, invalidation: f.invalidation, status: f.status, statusAt: f.statusAt, t1Hit: f.t1Hit });
const scenarioOf = (f: FrozenSetup, minR: number): FinderScenario => ({ dir: f.dir, entry: f.entry, sl: f.sl, t1: f.t1, t2: f.t2, R1: f.R1, R2: f.R2, warn: f.warn, Rbest: Math.max(f.R1, f.R2 ?? 0), ok: passesMinR(f, minR), frozen: metaOf(f) });

/**
 * Re-grade the finder's row on the R the card shows: `ok` = 1차 목표 순 R ≥ min_R (the finder's own is max(R1, R2) ≥ 2
 * before costs — audit X3). `best` is then the finder's pick rule over the passing scenarios only, and no pass → no best.
 */
export function gradeRow(row: FinderRow, minR: number = DEFAULT_MIN_R): FinderRow {
  if (row.error || !row.scenarios) return row;
  const scenarios = row.scenarios.map((s) => ({ ...s, ok: passesMinR(s, minR) }));
  const best = scenarios.filter((s) => s.ok).sort((a, b) => (b.Rbest - b.warn.length) - (a.Rbest - a.warn.length))[0] ?? null;
  return { ...row, scenarios, best, no_setup: !best };
}

/** The finder's row with every active frozen setup put in place of the live scenario of that direction. */
export function decorateRow(row: FinderRow, active: readonly FrozenSetup[], minR: number = DEFAULT_MIN_R): FinderRow {
  if (row.error) return row;
  const frozen = active.map((f) => scenarioOf(f, minR)), dirs = new Set(frozen.map((s) => s.dir));
  const scenarios = [...frozen, ...(row.scenarios ?? []).filter((s) => !dirs.has(s.dir))];
  const rank = (s: FinderScenario): number => (s.frozen?.status === 'triggered' ? 2 : s.frozen ? 1 : 0);
  const best = frozen.length ? [...frozen].sort((a, b) => rank(b) - rank(a) || (b.Rbest - b.warn.length) - (a.Rbest - a.warn.length))[0]! : row.best ?? null;
  return { ...row, scenarios, best, no_setup: !best };
}

/* ───────── universe ───────── */

export function mergeUniverse(crime: readonly string[], perps: ReadonlySet<string>): { symbols: string[]; counts: EntryUniverseCounts } {
  const base = [...new Set([...FINDER_CORE, ...SR_BASE].map(baseSym))];
  const crimeUniq = [...new Set(crime.map(baseSym))].filter((s) => COIN_RE.test(s));
  const eligible = crimeUniq.filter((s) => perps.has(`${s}USDT`));
  const symbols = [...new Set([...base, ...eligible])];
  return { symbols, counts: { total: symbols.length, crime: crimeUniq.length, crimeEligible: eligible.length, base: base.length, scanned: 0 } };
}

/* ───────── service ───────── */

export interface EntryPlanDeps {
  stateDir: string;
  /** GET a fixed loopback or public Binance URL; throws on failure. */
  fetchJson: (url: string, timeoutMs: number) => Promise<unknown>;
  now?: () => number;
}
export interface EntryPlanSnapshot { ts_kst: string; paper_only: true; note: string; cfg: Record<string, number | string>; data: FinderRow[]; universe: EntryUniverseCounts | null; scanned: number; lastError: string | null }
export interface EntryPlanService { start(): void; stop(): void; tick(): Promise<void>; snapshot(symbols: readonly string[] | null): Promise<EntryPlanSnapshot> }

interface Persisted { active: FrozenSetup[]; history: FrozenSetup[] }
const LAB = 'http://127.0.0.1:8792/lab/api/entries';
const FAPI = 'https://fapi.binance.com';
const RADAR = 'http://127.0.0.1:3005/api/crime/radar';
const minROf = (cfg: Record<string, number | string>): number => (typeof cfg.min_R === 'number' && cfg.min_R > 0 ? cfg.min_R : DEFAULT_MIN_R);
const kstNow = (ms: number): string => `${new Date(ms + 9 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')} KST`;

export function createEntryPlanService(deps: EntryPlanDeps): EntryPlanService {
  const now = deps.now ?? Date.now;
  const file = path.join(deps.stateDir, 'entry-frozen.json'), uniFile = path.join(deps.stateDir, 'entry-universe.json');
  let active: FrozenSetup[] = [], history: FrozenSetup[] = [], loaded = false;
  const rows = new Map<string, FinderRow>(), prices = new Map<string, number>(), lastBar = new Map<string, number>();
  let universe: string[] = [...new Set([...FINDER_CORE, ...SR_BASE])], counts: EntryUniverseCounts | null = null, universeAt = 0;
  let cursor = 0, cfg: Record<string, number | string> = {}, ts = '', lastError: string | null = null, timer: ReturnType<typeof setInterval> | null = null, busy = false;

  const load = async () => {
    if (loaded) return;
    loaded = true;
    const p = await readFile(file, 'utf8').then((t) => JSON.parse(t) as Persisted).catch(() => null);
    if (p) { active = p.active ?? []; history = p.history ?? []; }
  };
  const save = async () => {
    await mkdir(deps.stateDir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ active, history } satisfies Persisted));
    await rename(tmp, file);
  };
  const retire = (f: FrozenSetup) => { active = active.filter((x) => x !== f); history = [f, ...history].slice(0, HISTORY_MAX); };
  const barsOf = async (sym: string): Promise<Bar[]> => {
    const q = await deps.fetchJson(`${FAPI}/fapi/v1/klines?symbol=${sym}USDT&interval=4h&limit=12`, 15_000);
    const t = now();
    return (q as unknown[][]).map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])] as Bar).filter((b) => b[0] + FOUR_H_MS <= t);
  };
  // advance every symbol that holds a setup once per closed 4h bar: the only place a close can trigger, invalidate or expire one
  const advanceClosed = async () => {
    const barClose = lastClosedBarClose(now());
    for (const sym of new Set(active.map((f) => baseSym(f.sym)))) {
      if (lastBar.get(sym) === barClose) continue;
      try {
        const bars = await barsOf(sym);
        for (const f of active.filter((x) => baseSym(x.sym) === sym)) { advanceSetup(f, bars, now()); if (f.status !== 'pending' && f.status !== 'triggered') retire(f); }
        lastBar.set(sym, barClose);
      } catch (e) { lastError = `${sym}: ${e instanceof Error ? e.message : String(e)}`; }
    }
  };
  const absorb = async (fresh: readonly FinderRow[]) => {
    const t = now();
    const minR = minROf(cfg);
    for (const raw of fresh) {
      const row = gradeRow(raw, minR);
      rows.set(baseSym(row.sym), row);
      if (row.error) continue;
      for (const f of active.filter((x) => baseSym(x.sym) === baseSym(row.sym))) if (f.status === 'pending' && t >= f.signalBarClose + FOUR_H_MS && zoneGone(f, row)) { f.status = 'zone_gone'; f.statusAt = t; retire(f); }
      for (const s of row.scenarios ?? []) {
        if (!s.ok || active.some((f) => baseSym(f.sym) === baseSym(row.sym) && f.dir === s.dir)) continue;
        // one setup per direction per signal bar: an expired or stopped one does not re-freeze on the same data
        if (history.some((f) => baseSym(f.sym) === baseSym(row.sym) && f.dir === s.dir && f.signalBarClose === lastClosedBarClose(t))) continue;
        let lastClose: number | null = null;
        try { const bars = await barsOf(baseSym(row.sym)); lastClose = bars[bars.length - 1]?.[4] ?? null; } catch { /* no bar: a plain zone touch */ }
        active.push(freezeScenario(row, s, t, lastClose));
      }
    }
  };
  const scan = async (syms: readonly string[]) => {
    for (let i = 0; i < syms.length; i += FINDER_CHUNK) {
      const res = await deps.fetchJson(`${LAB}?symbols=${syms.slice(i, i + FINDER_CHUNK).join(',')}`, 60_000) as { ts_kst?: string; cfg?: Record<string, number | string>; data?: FinderRow[] };
      if (res.cfg) cfg = res.cfg;
      if (res.ts_kst) ts = res.ts_kst;
      await absorb(res.data ?? []);
    }
  };
  const refreshUniverse = async () => {
    if (universeAt && now() - universeAt < UNIVERSE_MS) return;
    const info = await deps.fetchJson(`${FAPI}/fapi/v1/exchangeInfo`, 20_000) as { symbols?: { symbol: string; contractType?: string; status?: string; quoteAsset?: string }[] };
    const perps = new Set((info.symbols ?? []).filter((s) => s.contractType === 'PERPETUAL' && s.status === 'TRADING' && s.quoteAsset === 'USDT').map((s) => s.symbol));
    const radar = await deps.fetchJson(RADAR, 20_000) as { rows?: { sym?: unknown }[] };
    const crime = (radar.rows ?? []).map((r) => (typeof r.sym === 'string' ? r.sym.toUpperCase() : '')).filter(Boolean);
    const merged = mergeUniverse(crime, perps);
    universe = merged.symbols; counts = merged.counts; universeAt = now();
    await mkdir(deps.stateDir, { recursive: true });
    await writeFile(uniFile, JSON.stringify({ at: universeAt, symbols: universe, counts }));
  };

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await load();
      lastError = null;
      await refreshUniverse().catch((e: unknown) => { lastError = `universe: ${e instanceof Error ? e.message : String(e)}`; });
      const core = new Set(FINDER_CORE), tail = universe.filter((s) => !core.has(s));
      const take = tail.slice(cursor, cursor + ROTATION_PER_TICK);
      cursor = cursor + ROTATION_PER_TICK >= tail.length ? 0 : cursor + ROTATION_PER_TICK;
      await scan([...FINDER_CORE, ...take]);
      const tickers = await deps.fetchJson(`${FAPI}/fapi/v2/ticker/price`, 15_000) as { symbol: string; price: string }[];
      for (const x of tickers) if (x.symbol.endsWith('USDT')) prices.set(x.symbol.slice(0, -4), Number(x.price));
      await advanceClosed();
      const t = now();
      for (const f of [...active]) {
        const p = prices.get(baseSym(f.sym));
        if (p !== undefined) liveTouch(f, p, t);
        if (f.status === 'pending' && t >= f.expiresAt) { f.status = 'expired'; f.statusAt = f.expiresAt; retire(f); }
      }
      await save();
    } catch (e) { lastError = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  };

  const present = (syms: readonly string[] | null): FinderRow[] => {
    const keys = syms ?? [...rows.keys()];
    return keys.map((k) => rows.get(baseSym(k))).filter((r): r is FinderRow => !!r).map((row) => {
      const b = baseSym(row.sym), price = prices.get(b);
      return decorateRow(price === undefined || row.error ? row : { ...row, price }, active.filter((f) => baseSym(f.sym) === b), minROf(cfg));
    });
  };
  return {
    start() { if (timer) return; void tick(); timer = setInterval(() => void tick(), TICK_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
    tick,
    async snapshot(symbols) {
      await load();
      const missing = (symbols ?? []).filter((s) => !rows.has(baseSym(s)));
      if (missing.length) { await scan(missing); await save(); }
      const data = present(symbols);
      return { ts_kst: ts || kstNow(now()), paper_only: true, note: '제안일 뿐 주문 기능 없음', cfg, data, universe: counts ? { ...counts, scanned: rows.size } : null, scanned: rows.size, lastError };
    },
  };
}

const send = (res: ServerResponse, status: number, body: unknown) => { const b = Buffer.from(JSON.stringify(body)); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(b.length) }); res.end(b); };

export async function serveEntryPlan(svc: EntryPlanService, url: URL, method: string | undefined, res: ServerResponse): Promise<void> {
  if (method !== 'GET') return send(res, 405, { error: 'method not allowed' });
  const raw = url.searchParams.get('symbols');
  const list = raw ? raw.toUpperCase().split(',').filter(Boolean) : null;
  if (list && (list.length > FINDER_CHUNK || list.some((s) => !COIN_RE.test(s)))) return send(res, 400, { error: '심볼 형식 오류' });
  try { send(res, 200, await svc.snapshot(list)); } catch (e) { send(res, 502, { error: e instanceof Error ? e.message : '타점 자료 실패' }); }
}
export async function serveEntryCycle(svc: CycleService, url: URL, method: string | undefined, res: ServerResponse): Promise<void> {
  if (method !== 'GET') return send(res, 405, { error: 'method not allowed' });
  const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
  const pair = symbol.endsWith('USDT') ? symbol : `${symbol}USDT`;
  if (!CYCLE_SYMBOL_RE.test(pair)) return send(res, 400, { error: '심볼 형식 오류' });
  try { send(res, 200, await svc.get(pair)); } catch (e) { send(res, 502, { error: e instanceof Error ? e.message : '사이클 자료 실패' }); }
}

/** Production transport: fixed hosts only, so a symbol can never turn into a different destination. */
export async function fetchEntryJson(url: string, timeoutMs: number): Promise<unknown> {
  const u = new URL(url);
  const allowed = (u.hostname === 'fapi.binance.com' && u.protocol === 'https:') || (u.hostname === '127.0.0.1' && (u.port === '8792' || u.port === '3005'));
  if (!allowed) throw new Error('허용되지 않은 주소');
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<unknown>;
}
