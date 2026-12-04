/**
 * 타점 freeze store + universe scanner. The lab's entry_finder picks entry/stop/targets from the live price on every call,
 * so a poll can hand back a different level and a different R (a level inside ±0.3 ATR of the price drops out, the next
 * one becomes the "entry"). This module freezes each setup the first time the finder emits it (symbol + direction + zone)
 * and only a trigger, an invalidation or the expiry ever changes it. The scan runs here, in one rotation over the whole
 * 크라임 감시 universe — every symbol equal, no core list first (owner t182u, 2026-11-10) — a small chunk per tick, because
 * the finder asks Binance four times per symbol and 30+30 a minute got the IP banned (418 / -1003, 2026-11-10 10:36).
 * A rate-limit answer backs the whole scanner off; every good chunk is persisted (entry-rows-cache.json), so a restart
 * or a ban shows the last good rows and the frozen setups instead of an empty list. GET only, public data, no orders;
 * the lab's paper engine and ledger are never touched.
 *
 * Order inside a tick (owner, 2026-11-10): 1) coins of my open positions, 2) coins with an active frozen setup or a row
 * that meets the condition, 3) the rest of the universe, one equal rotation (no tier). 1 and 2 take at most
 * PRIORITY_SLOTS of the tick and only when their last scan is older than PRIORITY_FRESH_MS, so the rotation always moves.
 * The Binance calls themselves go out through the egress pool (hub/binancePool.ts); the snapshot carries its hosts.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { allowEntry4h } from './signalPolicy';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { CycleService } from './entryCycle';
import { CYCLE_SYMBOL_RE } from './entryCycle';
import type { EntryUniverseCounts, FrozenDir, FrozenMeta, FrozenSetup, FrozenTrigger } from '../../shared/entry-plan';
import { DEFAULT_MIN_R, passesMinR } from '../../shared/entry-plan';
import type { FrozenAudit } from '../../shared/paperbook';

export const ENTRY_PLAN_PREFIX = '/api/hub/entry';
export const ENTRY_CYCLE_PREFIX = '/api/hub/entry/cycle';
export const FOUR_H_MS = 4 * 3_600_000;
export const FREEZE_EXPIRY_BARS = 6;
/** A triggered setup still open after this many bars is closed as expired, so a dead trade cannot hold its slot forever. */
export const TRIGGERED_MAX_BARS = 30;
/** How long after `expiresAt` a pending setup waits for its last bar's klines before it expires without them. */
export const EXPIRY_GRACE_MS = 3_600_000;
export const ZONE_MATCH_ATR = 0.25;
/** The finder drops levels within this many ATR of the price; a frozen level missing inside it says nothing about the zone. */
const NEAR_EXCL_ATR = 0.35;
const HISTORY_MAX = 200;
/** Symbols per finder call (≈4 Binance GETs, weight ≈6 each) and per tick: ~60 weight a minute, a full pass of ~330 in ~33 min. */
export const FINDER_CHUNK = 10;
export const ROTATION_PER_TICK = 10;
export const TICK_MS = 60_000;
/** The most symbols the API takes in one `?symbols=` (scanned in FINDER_CHUNK pieces). */
export const QUERY_MAX = 30;
/** Symbols whose closed 4h bars are fetched per tick (one klines GET each); the rest wait for the next tick. */
export const ADVANCE_PER_TICK = 15;
/** After a rate-limit / upstream failure: 2 min, doubling to 30 min; a Binance "banned until" wins when later. */
export const BACKOFF_BASE_MS = 2 * 60_000;
export const BACKOFF_MAX_MS = 30 * 60_000;
const UNIVERSE_MS = 10 * 60_000;
/** Most of a tick the priority coins may take; the rest always goes to the rotation. */
export const PRIORITY_SLOTS = 5;
/** A priority coin is due again after this long (positions sooner than setups). */
export const PRIORITY_FRESH_MS = { position: 5 * 60_000, setup: 15 * 60_000 } as const;
const COIN_RE = /^[A-Z0-9]{2,20}$/;
/** The finder's own default list. Only a fallback universe before the crime board has been read — never scanned first. */
export const FINDER_CORE = 'LYN ARIA ELSA YGG SWARMS TAKE MASK AIN BULLA XAN IDOL FLOCK STAR ESPORTS AKE SIREN PROM'.split(' ');
/** scripts/sr/sr_refresh_hourly.py DEFAULT_SYMBOLS — kept on the universe whatever the crime board says. Majors SOL/XRP/DOGE/BNB/LINK/AVAX added 2026-12-02 (owner via Trading Room). */
export const SR_BASE = 'BTC,ETH,SOL,XRP,DOGE,BNB,LINK,AVAX,HYPE,FET,ARIA,AIN,AIO,AKE,BABY,BANK,BICO,BILL,BREV,BTW,BULLA,DEXE,ELSA,ENSO,ESPORTS,EVAA,FF,HOME,KGEN,LAB,MASK,NAORIS,PROM,RIVER,SIREN,SPACE,TAC,TRIA,TRUST,UB,VELVET,XAN,YGG,LYN,SWARMS,TAKE,IDOL,FLOCK,STAR'.split(',');

/* ───────── pure: freeze ───────── */

export interface FinderScenario { dir: FrozenDir; entry: number; sl: number; t1: number; t2: number | null; R1: number; R2: number | null; warn: string[]; Rbest: number; ok: boolean; frozen?: FrozenMeta }
export interface FinderRow { sym: string; error?: string; /** Epoch ms this row came back from the finder. */ scannedAt?: number; /** No row yet: shown only because a frozen setup is active. */ frozenOnly?: boolean; price?: number; atr?: number; sup?: number[]; res?: number[]; poc?: number | null; val?: number | null; vah?: number | null; scenarios?: FinderScenario[]; best?: FinderScenario | null; no_setup?: boolean; [k: string]: unknown }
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

/**
 * One card per coin, direction and zone (2026-11-15 v3): no second freeze while the coin holds one on that side, while a
 * retired card of the same zone (same key) still has its window open, or on a signal bar that already froze that side.
 * Checked again after every await in `absorb` — two scans of the same coin used to both pass the check, then both freeze
 * (439 of 882 paper-book cards were such twins, some 1 s apart).
 */
export function freezeBlocked(active: readonly FrozenSetup[], history: readonly FrozenSetup[], sym: string, dir: FrozenDir, key: string, now: number): boolean {
  const b = baseSym(sym), same = (f: FrozenSetup) => baseSym(f.sym) === b && f.dir === dir;
  if (active.some(same)) return true;
  return history.some((f) => same(f) && (f.signalBarClose === lastClosedBarClose(now) || (f.key === key && now < f.expiresAt)));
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
      // the window first: a bar that opens after the expiry can neither invalidate nor trigger the setup
      if (open >= f.expiresAt) f.status = 'expired';
      else if (closeBeyond(f, close)) f.status = 'invalidated';
      // a limit touch counts only on a bar that opened at/after the freeze: the bar in progress at `createdAt` holds prices from before the card existed (liveTouch covers its rest)
      else if (f.triggerType === 'zone_touch' ? open >= f.createdAt && (f.dir === 'LONG' ? low <= f.entry : high >= f.entry) : (f.dir === 'LONG' ? close > f.entry : close < f.entry)) {
        f.status = 'triggered'; f.statusAt = closeAt;
        // a limit filled inside this bar can be stopped inside it too (the price crosses the entry before the stop); a close fill starts on the next bar
        if (f.triggerType === 'zone_touch' && stopped(f.dir, high, low, f.sl)) f.status = 'stopped';
      }
    } else if (f.status === 'triggered') {
      // the bar the fill happened in (a live touch mid-bar): its high may predate the fill, so it can stop the trade but not reach a target
      const fillBar = open < f.statusAt;
      if (stopped(f.dir, high, low, f.sl)) f.status = 'stopped';
      else if (!fillBar) targetFor(f, high, low);
      if (f.status === 'triggered' && closeAt >= f.signalBarClose + TRIGGERED_MAX_BARS * FOUR_H_MS) f.status = 'expired';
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

/** The 모의장부 v2 re-check of a frozen setup, when it has one (hub/paperbook.ts); read only. */
export type AuditOf = (f: FrozenSetup) => FrozenAudit | undefined;
const metaOf = (f: FrozenSetup, audit?: FrozenAudit): FrozenMeta => ({ key: f.key, zoneId: f.zoneId, tf: f.tf, createdAt: f.createdAt, signalBarClose: f.signalBarClose, triggerType: f.triggerType, triggerPrice: f.triggerPrice, expiryBars: f.expiryBars, expiresAt: f.expiresAt, invalidation: f.invalidation, status: f.status, statusAt: f.statusAt, t1Hit: f.t1Hit, ...(audit ? { audit } : {}) });
/** 조건 충족 from the real fill once the re-check has one (a close-type card fills at the trigger bar's close, not at the zone). */
const scenarioOf = (f: FrozenSetup, minR: number, auditOf?: AuditOf): FinderScenario => {
  const a = auditOf?.(f);
  return { dir: f.dir, entry: f.entry, sl: f.sl, t1: f.t1, t2: f.t2, R1: f.R1, R2: f.R2, warn: f.warn, Rbest: Math.max(f.R1, f.R2 ?? 0), ok: a?.pass ?? passesMinR(f, minR), frozen: metaOf(f, a) };
};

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
export function decorateRow(row: FinderRow, active: readonly FrozenSetup[], minR: number = DEFAULT_MIN_R, auditOf?: AuditOf): FinderRow {
  if (row.error) return row;
  const frozen = active.map((f) => scenarioOf(f, minR, auditOf)), dirs = new Set(frozen.map((s) => s.dir));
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
  // one flat, sorted list: the base lists keep their symbols on the universe but get no place at the front of the rotation
  const symbols = [...new Set([...base, ...eligible])].sort();
  return { symbols, counts: { total: symbols.length, crime: crimeUniq.length, crimeEligible: eligible.length, base: base.length, scanned: 0 } };
}

/* ───────── priority ───────── */

export interface PickIn {
  universe: readonly string[]; cursor: number; perTick: number;
  /** Open position coins, setup coins (frozen active or condition met) — base symbols. */ positions: readonly string[]; setups: readonly string[];
  scannedAt: (sym: string) => number | undefined; now: number;
}
export interface PickOut { take: string[]; prio: string[]; rotation: string[]; /** Universe steps the rotation used (cursor advance when the tick's scan succeeds). */ consumed: number }

/** One tick's symbols: due positions, then due setups (oldest scan first, at most PRIORITY_SLOTS), then the rotation from `cursor`. */
export function pickBatch(o: PickIn): PickOut {
  const due = (syms: readonly string[], fresh: number) => [...new Set(syms.map(baseSym))].filter((s) => COIN_RE.test(s) && o.now - (o.scannedAt(s) ?? -Infinity) >= fresh);
  const byAge = (a: string, b: string) => (o.scannedAt(a) ?? -Infinity) - (o.scannedAt(b) ?? -Infinity) || a.localeCompare(b);
  const pos = due(o.positions, PRIORITY_FRESH_MS.position).sort(byAge);
  const set = due(o.setups, PRIORITY_FRESH_MS.setup).filter((s) => !pos.includes(s)).sort(byAge);
  const prio = [...pos, ...set].slice(0, Math.min(PRIORITY_SLOTS, o.perTick));
  const rotation: string[] = [];
  let consumed = 0;
  const n = o.universe.length, start = o.cursor >= n ? 0 : o.cursor;
  // the pass ends at the end of the universe (a short last chunk); the next tick starts over from 0
  while (rotation.length < o.perTick - prio.length && start + consumed < n) {
    const s = o.universe[start + consumed]!;
    consumed += 1;
    if (!prio.includes(s)) rotation.push(s);
  }
  return { take: [...prio, ...rotation], prio, rotation, consumed };
}

/* ───────── rate limit ───────── */

/** Whether a failure says "slow down": Binance 418/429/-1003, or the lab's 502 (its Binance fetch failed). */
export const isRateLimited = (msg: string): boolean => /HTTP (418|429|502|503)\b|-1003|banned|Too many requests/i.test(msg);
/** The ban end Binance names in a -1003 body ("banned until 1794275871432"), if any. */
export function bannedUntil(msg: string): number | null {
  const m = /banned until (\d{12,14})/.exec(msg);
  return m ? Number(m[1]) : null;
}
/** Next allowed scan time after `fails` consecutive failures (1 → base). */
export function backoffUntil(now: number, fails: number, msg: string): number {
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, fails - 1));
  return Math.max(now + exp, (bannedUntil(msg) ?? 0) + 5_000);
}

/** A card for a symbol that only has frozen setups (no live or cached row): the levels it was frozen with, the last known price. */
export function frozenOnlyRow(sym: string, active: readonly FrozenSetup[], price: number | undefined): FinderRow {
  const f = active[0]!;
  return { sym, frozenOnly: true, price: price ?? f.entry, ch24: null, atr: f.atr, atr_pct: null, rsi4h: null, rsi1h: null, trend: '', poc: null, val: null, vah: null, sup: [], res: [], funding: null, oi_chg_24h: null, scenarios: [], best: null, no_setup: true, hot: false };
}

/* ───────── service ───────── */

export interface EntryPlanDeps {
  stateDir: string;
  /** GET a fixed loopback or public Binance URL; throws on failure. */
  fetchJson: (url: string, timeoutMs: number) => Promise<unknown>;
  now?: () => number;
  /** Base symbols of my open positions (the account's last read; never triggers a read). */
  positions?: () => string[];
  /** The egress hosts' state, shown with the scan line. */
  egress?: () => EgressHost[];
  /** The 모의장부 v2 re-check per frozen setup (real fill, net R, 소급 의심). Absent = the frozen numbers alone. */
  audit?: AuditOf;
}
/** hub/binancePool.ts HostStatus, as the page gets it. */
export interface EgressHost { id: string; label: string; via: 'direct' | 'socks'; state: 'ok' | 'backoff' | 'down' | 'idle'; used: number | null; cap: number; backoffUntil: number | null; lastError: string | null; lastOkAt: number | null; requests: number }
export interface EntryPlanSnapshot {
  ts_kst: string; paper_only: true; note: string; cfg: Record<string, number | string>; data: FinderRow[]; universe: EntryUniverseCounts | null;
  /** Symbols with a finder row (live this process or restored from the cache). */ scanned: number;
  lastError: string | null; lastErrorAt: number | null;
  /** Newest / oldest finder row time (ms); null with no rows. */ cacheAt: number | null; oldestAt: number | null;
  /** Scanning paused until (ms) after a rate limit; null when not backing off. */ backoffUntil: number | null;
  /** Cards shown only from entry-frozen.json (no finder row yet). */ frozenOnly: number;
  /** The rotation: next index, universe size, symbols per tick, tick length. */ pass: { cursor: number; total: number; perTick: number; tickMs: number };
  /** Priority coins now (positions / setups) and what the last tick scanned ahead of the rotation. */
  prio: { positions: number; setups: number; lastTick: string[]; lastRotation: number; lastAt: number | null };
  /** Egress hosts for the public calls (empty when the pool is not wired). */ egress: EgressHost[];
}
export interface EntryPlanService {
  start(): void; stop(): void; tick(): Promise<void>; snapshot(symbols: readonly string[] | null): Promise<EntryPlanSnapshot>;
  /** Copies of every frozen setup this process knows (active + history), for readers like the paper book. Never a handle to write through. */
  cards(): Promise<FrozenSetup[]>;
}

interface Persisted { active: FrozenSetup[]; history: FrozenSetup[] }
interface RowsCache { v: 1; savedAt: number; cursor: number; ts: string; cfg: Record<string, number | string>; rows: FinderRow[]; prices: Record<string, number> }
const LAB = 'http://127.0.0.1:8792/lab/api/entries';
const FAPI = 'https://fapi.binance.com';
const RADAR = 'http://127.0.0.1:3005/api/crime/radar';
const minROf = (cfg: Record<string, number | string>): number => (typeof cfg.min_R === 'number' && cfg.min_R > 0 ? cfg.min_R : DEFAULT_MIN_R);
const kstNow = (ms: number): string => `${new Date(ms + 9 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')} KST`;

export function createEntryPlanService(deps: EntryPlanDeps): EntryPlanService {
  const now = deps.now ?? Date.now;
  const file = path.join(deps.stateDir, 'entry-frozen.json'), uniFile = path.join(deps.stateDir, 'entry-universe.json'), rowsFile = path.join(deps.stateDir, 'entry-rows-cache.json');
  let active: FrozenSetup[] = [], history: FrozenSetup[] = [], loaded: Promise<void> | null = null;
  const rows = new Map<string, FinderRow>(), prices = new Map<string, number>(), lastBar = new Map<string, number>();
  let universe: string[] = [...new Set([...FINDER_CORE, ...SR_BASE])].sort(), counts: EntryUniverseCounts | null = null, universeAt = 0;
  let cursor = 0, cfg: Record<string, number | string> = {}, ts = '', timer: ReturnType<typeof setInterval> | null = null, busy = false;
  let lastError: string | null = null, lastErrorAt: number | null = null, fails = 0, pausedUntil = 0, writes = 0;
  let lastPick: { prio: string[]; rotation: number; at: number } | null = null;
  /** Setup coins: an active frozen setup, or a row whose graded best passes. */
  const setupSyms = () => [...new Set([...active.map((f) => baseSym(f.sym)), ...[...rows.values()].filter((r) => !r.error && r.best?.ok).map((r) => baseSym(r.sym))])];
  const positionSyms = () => { try { return (deps.positions?.() ?? []).map(baseSym); } catch { return []; } };

  const atomicWrite = async (target: string, body: string) => {
    await mkdir(deps.stateDir, { recursive: true });
    const tmp = `${target}.${process.pid}.${++writes}.tmp`; // one name per write: a scan and a page's scan save at once
    await writeFile(tmp, body);
    await rename(tmp, target);
  };
  const readJson = <T>(f: string): Promise<T | null> => readFile(f, 'utf8').then((t) => JSON.parse(t) as T).catch(() => null);
  const load = () => (loaded ??= (async () => {
    const p = await readJson<Persisted>(file);
    if (p) { active = p.active ?? []; history = p.history ?? []; }
    const c = await readJson<RowsCache>(rowsFile);
    if (c?.v === 1) {
      for (const r of c.rows ?? []) if (r && typeof r.sym === 'string') rows.set(baseSym(r.sym), r);
      for (const [k, v] of Object.entries(c.prices ?? {})) if (typeof v === 'number') prices.set(k, v);
      cursor = Number.isInteger(c.cursor) ? c.cursor : 0; ts = c.ts ?? ''; cfg = c.cfg ?? {};
    }
    const u = await readJson<{ at?: number; symbols?: unknown[]; counts?: EntryUniverseCounts }>(uniFile);
    const syms = (u?.symbols ?? []).filter((x): x is string => typeof x === 'string' && COIN_RE.test(x));
    if (syms.length) { universe = [...new Set(syms)].sort(); counts = u?.counts ?? null; }
  })());
  const save = () => atomicWrite(file, JSON.stringify({ active, history } satisfies Persisted));
  const saveRows = () => atomicWrite(rowsFile, JSON.stringify({ v: 1, savedAt: now(), cursor, ts, cfg, rows: [...rows.values()], prices: Object.fromEntries(prices) } satisfies RowsCache));
  const paused = () => now() < pausedUntil;
  /** Record a failure; a rate-limit one pauses every Binance-bound call. Returns whether it was one. */
  const fail = (where: string, e: unknown): boolean => {
    const msg = e instanceof Error ? e.message : String(e);
    lastError = `${where}${msg}`; lastErrorAt = now();
    if (!isRateLimited(msg)) return false;
    fails += 1; pausedUntil = backoffUntil(now(), fails, msg);
    return true;
  };
  const ok = () => { fails = 0; pausedUntil = 0; lastError = null; lastErrorAt = null; };
  const retire = (f: FrozenSetup) => { active = active.filter((x) => x !== f); history = [f, ...history].slice(0, HISTORY_MAX); };
  const barsOf = async (sym: string): Promise<Bar[]> => {
    const q = await deps.fetchJson(`${FAPI}/fapi/v1/klines?symbol=${sym}USDT&interval=4h&limit=12`, 15_000);
    const t = now();
    return (q as unknown[][]).map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])] as Bar).filter((b) => b[0] + FOUR_H_MS <= t);
  };
  // advance every symbol that holds a setup once per closed 4h bar: the only place a close can trigger, invalidate or expire one
  const advanceClosed = async () => {
    const barClose = lastClosedBarClose(now());
    const due = [...new Set(active.map((f) => baseSym(f.sym)))].filter((s) => lastBar.get(s) !== barClose).slice(0, ADVANCE_PER_TICK);
    for (const sym of due) {
      if (paused()) return;
      try {
        const bars = await barsOf(sym);
        for (const f of active.filter((x) => baseSym(x.sym) === sym)) { advanceSetup(f, bars, now()); if (f.status !== 'pending' && f.status !== 'triggered') retire(f); }
        lastBar.set(sym, barClose);
      } catch (e) { if (fail(`${sym}: `, e)) return; }
    }
  };
  const absorb = async (fresh: readonly FinderRow[]) => {
    const t = now();
    const minR = minROf(cfg);
    for (const raw of fresh) {
      const row = { ...gradeRow(raw, minR), scannedAt: t };
      rows.set(baseSym(row.sym), row);
      if (row.error) continue;
      for (const f of active.filter((x) => baseSym(x.sym) === baseSym(row.sym))) if (f.status === 'pending' && t >= f.signalBarClose + FOUR_H_MS && zoneGone(f, row)) { f.status = 'zone_gone'; f.statusAt = t; retire(f); }
      for (const s of row.scenarios ?? []) {
        const key = `${baseSym(row.sym)}:${s.dir}:${zoneIdOf(s.dir, s.entry)}`;
        if (!s.ok || !allowEntry4h(s.dir) || freezeBlocked(active, history, row.sym, s.dir, key, t)) continue; // TR-3 signal policy
        let lastClose: number | null = null;
        if (!paused()) try { const bars = await barsOf(baseSym(row.sym)); lastClose = bars[bars.length - 1]?.[4] ?? null; } catch (e) { fail(`${row.sym}: `, e); /* no bar: a plain zone touch */ }
        // another scan may have frozen this side while we waited for the bars
        if (freezeBlocked(active, history, row.sym, s.dir, key, t)) continue;
        active.push(freezeScenario(row, s, t, lastClose));
      }
    }
  };
  /** Chunk by chunk; each good chunk lands in `rows` and the cache at once. Stops at the first failure (a rate limit pauses). Returns symbols done. */
  const scan = async (syms: readonly string[]): Promise<number> => {
    let done = 0;
    for (let i = 0; i < syms.length; i += FINDER_CHUNK) {
      if (paused()) break;
      const chunk = syms.slice(i, i + FINDER_CHUNK);
      let res: { ts_kst?: string; cfg?: Record<string, number | string>; data?: FinderRow[] };
      try { res = await deps.fetchJson(`${LAB}?symbols=${chunk.join(',')}`, 60_000) as typeof res; } catch (e) { fail('연구소 스캔: ', e); break; }
      if (res.cfg) cfg = res.cfg;
      if (res.ts_kst) ts = res.ts_kst;
      await absorb(res.data ?? []);
      ok();
      done += chunk.length;
      await saveRows();
    }
    return done;
  };
  const refreshUniverse = async () => {
    if (universeAt && now() - universeAt < UNIVERSE_MS) return;
    const info = await deps.fetchJson(`${FAPI}/fapi/v1/exchangeInfo`, 20_000) as { symbols?: { symbol: string; contractType?: string; status?: string; quoteAsset?: string }[] };
    const perps = new Set((info.symbols ?? []).filter((s) => s.contractType === 'PERPETUAL' && s.status === 'TRADING' && s.quoteAsset === 'USDT').map((s) => s.symbol));
    const radar = await deps.fetchJson(RADAR, 20_000) as { rows?: { sym?: unknown }[] };
    const crime = (radar.rows ?? []).map((r) => (typeof r.sym === 'string' ? r.sym.toUpperCase() : '')).filter(Boolean);
    const merged = mergeUniverse(crime, perps);
    universe = merged.symbols; counts = merged.counts; universeAt = now();
    await atomicWrite(uniFile, JSON.stringify({ at: universeAt, symbols: universe, counts }));
  };

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await load();
      // a rate limit pauses everything Binance-bound (the lab's finder, klines, tickers, exchangeInfo share the one IP)
      if (paused()) return;
      await refreshUniverse().catch((e: unknown) => { fail('universe: ', e); });
      if (paused()) return;
      if (cursor >= universe.length) cursor = 0;
      const pick = pickBatch({ universe, cursor, perTick: ROTATION_PER_TICK, positions: positionSyms(), setups: setupSyms(), scannedAt: (s) => rows.get(s)?.scannedAt, now: now() });
      const done = await scan(pick.take);
      // the cursor moves past what was scanned only: a paused chunk is retried next time, nobody is skipped
      if (done >= pick.take.length) { cursor = cursor + pick.consumed >= universe.length ? 0 : cursor + pick.consumed; lastPick = { prio: pick.prio, rotation: pick.rotation.length, at: now() }; await saveRows(); }
      if (paused()) return;
      try {
        const tickers = await deps.fetchJson(`${FAPI}/fapi/v2/ticker/price`, 15_000) as { symbol: string; price: string }[];
        for (const x of tickers) if (x.symbol.endsWith('USDT')) prices.set(x.symbol.slice(0, -4), Number(x.price));
      } catch (e) { if (fail('시세: ', e)) return; }
      await advanceClosed();
      const t = now();
      for (const f of [...active]) {
        const p = prices.get(baseSym(f.sym));
        if (p !== undefined) liveTouch(f, p, t);
        // a close-type setup can still trigger on the bar that closes at `expiresAt`: expire only once that bar was advanced (or an hour later if its klines never came)
        if (f.status === 'pending' && t >= f.expiresAt && (f.checkedTo >= f.expiresAt || t >= f.expiresAt + EXPIRY_GRACE_MS)) { f.status = 'expired'; f.statusAt = f.expiresAt; retire(f); }
      }
      await save();
    } catch (e) { fail('', e); }
    finally { busy = false; }
  };

  const present = (syms: readonly string[] | null): FinderRow[] => {
    // with no live or cached row, a symbol holding an active frozen setup still gets its card (from entry-frozen.json)
    const keys = syms ? syms.map(baseSym) : [...new Set([...rows.keys(), ...active.map((f) => baseSym(f.sym))])];
    return keys.map((b): FinderRow | null => {
      const mine = active.filter((f) => baseSym(f.sym) === b), price = prices.get(b), row = rows.get(b);
      if (!row) return mine.length ? decorateRow(frozenOnlyRow(b, mine, price), mine, minROf(cfg), deps.audit) : null;
      return decorateRow(price === undefined || row.error ? row : { ...row, price }, mine, minROf(cfg), deps.audit);
    }).filter((r): r is FinderRow => !!r);
  };
  return {
    start() { if (timer) return; void tick(); timer = setInterval(() => void tick(), TICK_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
    tick,
    async cards() { await load(); return [...active, ...history].map((f) => structuredClone(f)); },
    async snapshot(symbols) {
      await load();
      const missing = (symbols ?? []).filter((s) => !rows.has(baseSym(s)));
      // a failed or paused scan is not a failed answer: what is cached and frozen still goes out, with the error
      if (missing.length && !paused() && await scan(missing)) await save();
      const data = present(symbols);
      const times = [...rows.values()].map((r) => r.scannedAt).filter((x): x is number => typeof x === 'number');
      return {
        ts_kst: ts || kstNow(now()), paper_only: true, note: '제안일 뿐 주문 기능 없음', cfg, data, universe: counts ? { ...counts, scanned: rows.size } : null, scanned: rows.size,
        lastError, lastErrorAt, cacheAt: times.length ? Math.max(...times) : null, oldestAt: times.length ? Math.min(...times) : null,
        backoffUntil: paused() ? pausedUntil : null, frozenOnly: data.filter((r) => r.frozenOnly).length,
        pass: { cursor, total: universe.length, perTick: ROTATION_PER_TICK, tickMs: TICK_MS },
        prio: { positions: positionSyms().length, setups: setupSyms().length, lastTick: lastPick?.prio ?? [], lastRotation: lastPick?.rotation ?? 0, lastAt: lastPick?.at ?? null },
        egress: (() => { try { return deps.egress?.() ?? []; } catch { return []; } })(),
      };
    },
  };
}

const send = (res: ServerResponse, status: number, body: unknown) => { const b = Buffer.from(JSON.stringify(body)); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(b.length) }); res.end(b); };

export async function serveEntryPlan(svc: EntryPlanService, url: URL, method: string | undefined, res: ServerResponse): Promise<void> {
  if (method !== 'GET') return send(res, 405, { error: 'method not allowed' });
  const raw = url.searchParams.get('symbols');
  const list = raw ? raw.toUpperCase().split(',').filter(Boolean) : null;
  if (list && (list.length > QUERY_MAX || list.some((s) => !COIN_RE.test(s)))) return send(res, 400, { error: '심볼 형식 오류' });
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
  if (!res.ok) {
    // keep Binance's code and ban end (-1003 "banned until …") or the lab's error so the backoff can read them
    const body = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 240);
    throw new Error(`HTTP ${res.status}${body ? ` ${body}` : ''}`);
  }
  return res.json() as Promise<unknown>;
}
