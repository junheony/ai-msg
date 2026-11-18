/**
 * BTC 4h 하락 판정 (기록 전용 변형 btcDownShort, 2026-11-18 — shared/paperbook.ts BTC_DOWN_SHORT_REG). Pure functions up
 * top; at the bottom a small reader that keeps BTCUSDT perp 4h candles in its own folder for the scorecard. The book, its
 * mirror (live.json) and the 타점 engine never read any of it.
 *
 * Definition (fixed at registration — change it and it is a new variant, not this one). At a moment `at`:
 *   - k = the last CLOSED BTCUSDT perp 4h bar with close time ≤ `at` (it must be the newest bar that could have closed by
 *     then: a missing bar = unknown);
 *   - EMA50 on 4h closes, alpha = 2/51, standard recursive EMA seeded with the close of bar k−149 (so it reads exactly the
 *     150 bars k−149..k, contiguous; fewer bars, a gap or a bad close = unknown) — fixed seeding, so the answer for a card
 *     never moves as more history is fetched;
 *   - DOWN iff close_k < EMA50_k AND EMA50_k < EMA50_{k−6} (EMA falling over 24h) AND close_k / close_{k−6} − 1 ≤ −0.010
 *     (24h return ≤ −1.0%).
 * The moment is the card's v2 FILL (`CardEval.fillAt`): that is where v2 decides a trade — its net R ≥ 2 gate runs on the
 * real fill (cardEval.ts); a card that never fills is no trade under either rule. A limit fills inside the 5m candle that
 * opens at `fillAt`, a close-type card at the 4H close `fillAt` itself, so bar k is always fully known at the decision.
 *
 * Rationale: ~/jobs/v2-forward-cause-20261118/out/REPORT.md found "BTC below its 4h EMA50" could not tell the profitable
 * falling phase (11-13 … 11-16 01:00 KST) from the losing sideways one (11-16 09:00 KST on) — BTC was under the EMA50 with
 * the EMA sloping down in both. Adding "24h return ≤ −1%" was meant to split them; re-checked with this very function on
 * zoo3.db BTC perp 4h candles (snapshot ~/jobs/stage3-20261118/snap/zoo3.db, `ts` = bar open, no gaps): every 4h close from
 * 11-13 01:00 to 11-16 05:00 KST is down; from 11-16 09:00 to 11-18 09:00 KST 11 of 13 closes are not down, but two are
 * (11-16 21:00 KST, 24h −1.40%; 11-18 05:00 KST, −2.01%) — the split is not clean, and the sideways chop flips the state.
 * The threshold was picked on the very data that motivated it (in-sample), which is exactly why it is shadow-only: judge
 * only after BTC's regime has changed at least twice (BTC_DOWN_SHORT_REG.minRegimeChanges).
 *
 * 3봉 지속 + 백필 금지 (2026-11-18 오너 승인 15:10 KST): DOWN only when the condition above holds on 3 closed 4h bars in a
 * row (12h) — any of them unknown → unknown; and only on bars closed at/after the reader's since_ms (the first 4h close
 * after it was first on, kept in btc-4h-since.json), so nothing before the approval is judged after the fact.
 *
 * PAPER ONLY, public GETs only: one BTCUSDT 4h klines read through the same pool as the book (`fetchJson` =
 * poolFetchJson(egress, …): on this box's IP the pool asks ipBudget.before first and tells ipBudget.after the header, the
 * Retry-After and any 418 / 429), and before each read a read-only look at the shared budget (ipBudget.peek): over 1800 this
 * minute or a cooldown skips the round. The first time limit=200 (weight 2), then once per closed 4h bar limit=10 (weight 1).
 * A failure here never touches the book: the row's shorts go unknown. Started by server.ts since 2026-11-18 (owner approval).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { bannedUntil, FOUR_H_MS, isRateLimited, type Bar } from './entryPlan';
import { IP_CAP_1M } from './ipBudget';

export const BTC_EMA_LEN = 50;
export const BTC_EMA_ALPHA = 2 / (BTC_EMA_LEN + 1);
/** Bars the EMA reads (seed at k−149). */
export const BTC_SEED_BARS = 150;
/** 24h = 6 4h bars. */
export const BTC_LOOKBACK_BARS = 6;
export const BTC_DOWN_RET = -0.01;
/** 3봉 지속: the 1-bar condition must hold on this many closed 4h bars in a row (12h). */
export const BTC_PERSIST_BARS = 3;

/** Index of the last bar whose close time (open + 4h) is ≤ `at`, or −1. `bars` oldest first. */
function lastClosedIdx(bars: readonly Bar[], at: number): number {
  let lo = 0, hi = bars.length - 1, k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]![0] + FOUR_H_MS <= at) { k = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return k;
}

/**
 * The 1-bar condition on bar index `k` alone (the definition in the file note, before the 3-bar rule): true / false, null =
 * fewer than 150 contiguous bars ending at k, or a bad close. Pure.
 */
export function btcDownBar(bars: readonly Bar[], k: number): boolean | null {
  if (k < BTC_SEED_BARS - 1 || k >= bars.length) return null;
  const from = k - (BTC_SEED_BARS - 1);
  for (let j = from; j <= k; j++) {
    if (!(Number.isFinite(bars[j]![4]) && bars[j]![4] > 0)) return null;
    if (j > from && bars[j]![0] - bars[j - 1]![0] !== FOUR_H_MS) return null;
  }
  let ema = bars[from]![4], emaBack = NaN;
  for (let j = from + 1; j <= k; j++) {
    ema = BTC_EMA_ALPHA * bars[j]![4] + (1 - BTC_EMA_ALPHA) * ema;
    if (j === k - BTC_LOOKBACK_BARS) emaBack = ema;
  }
  const c = bars[k]![4], cBack = bars[k - BTC_LOOKBACK_BARS]![4];
  return c < ema && ema < emaBack && c / cBack - 1 <= BTC_DOWN_RET;
}

/**
 * 판정 제한 (2026-11-18 오너 승인 "백필 금지"): `since` = the reader's since_ms (btc-4h-since.json) — every bar the 3-bar
 * window reads must have closed at/after it; `missed` = opens of bars the reader did not get within their own 4h (budget /
 * cooldown / downtime) — a window holding one is unknown. Absent = no limit (the pure definition, as the Python check).
 */
export interface BtcJudgeOpts { since?: number | null; missed?: readonly number[] }

/**
 * Is BTC in a 4h downtrend at `at` (see the file note)? true = DOWN, false = not down, null = unknown. 3봉 지속 (2026-11-18
 * 오너 승인 "하락 판정에 3봉(12시간) 이어져야 하락"): the 1-bar condition must hold on each of the last BTC_PERSIST_BARS
 * closed bars k−2, k−1, k (contiguous); any of the three unknown → unknown (even when another is false); all true → down.
 * k must be the newest bar that should have closed by `at` (a stale or missing bar is unknown). `bars` = BTCUSDT perp 4h
 * `[openMs, o, h, l, c]`, oldest first; a bar still forming at `at` is ignored. Pure. Python twin: kpb_scale_check.py btc_down.
 */
export function btcDown4h(bars: readonly Bar[], at: number, o: BtcJudgeOpts = {}): boolean | null {
  const k = lastClosedIdx(bars, at);
  if (k < 0) return null;
  // the newest bar that could have closed by `at` must be there (a stale or missing bar is unknown, not "the last one we have")
  if (bars[k]![0] + 2 * FOUR_H_MS <= at) return null;
  const first = k - (BTC_PERSIST_BARS - 1);
  if (first < 0) return null;
  for (let j = first + 1; j <= k; j++) if (bars[j]![0] - bars[j - 1]![0] !== FOUR_H_MS) return null;
  if (o.since != null && bars[first]![0] + FOUR_H_MS < o.since) return null; // a bar of the window closed before the reader: no backfill
  if (o.missed?.length) for (let j = first; j <= k; j++) if (o.missed.includes(bars[j]![0])) return null;
  let all = true;
  for (let j = first; j <= k; j++) {
    const d = btcDownBar(bars, j);
    if (d === null) return null;
    if (!d) all = false;
  }
  return all;
}

/**
 * BTC's down ↔ not-down flips from `since` to `now`: the state at `since`, then at every 4h close after it (unknown states
 * are skipped, not flips). null = no state known at all. Pure.
 */
export function btcRegimeChanges(bars: readonly Bar[], since: number, now: number, o: BtcJudgeOpts = {}): number | null {
  const states: boolean[] = [];
  const first = btcDown4h(bars, since, o);
  if (first !== null) states.push(first);
  for (const b of bars) {
    const t = b[0] + FOUR_H_MS;
    if (t <= since || t > now) continue;
    const s = btcDown4h(bars, t, o);
    if (s !== null) states.push(s);
  }
  if (!states.length) return null;
  let n = 0;
  for (let i = 1; i < states.length; i++) if (states[i] !== states[i - 1]) n++;
  return n;
}

/* ───────── reader: BTCUSDT 4h candles in their own folder ───────── */

export const BTC4H_DIR = 'paperbook-btc4h';
export const BTC4H_FILE = 'btc-4h.json';
/** since_ms (written once when the reader first runs, never rewritten — a restart keeps it). */
export const BTC4H_SINCE_FILE = 'btc-4h-since.json';
export const BTC4H_TICK_MS = 60_000;
/** The first read (weight 2): 199 closed bars ≥ the 152 the 3-bar rule reads (EMA50 window 150 + 2). */
export const BTC4H_FIRST_LIMIT = 200;
/** A top-up once per closed 4h bar (weight 1); a longer gap catches up 10 bars a tick. */
export const BTC4H_TOPUP_LIMIT = 10;
/** Bars kept on disk and in memory. */
export const BTC4H_KEEP = 3000;
/** Missed bar opens kept. */
const MISSED_KEEP = 500;
const PAUSE_MS = 5 * 60_000;
const MINUTE = 60_000;
const FAPI = 'https://fapi.binance.com';

/** The first 4h close (UTC 0/4/8/12/16/20) strictly after `t`: since_ms when the reader is first on at `t`. */
export const firstCloseAfter = (t: number): number => (Math.floor(t / FOUR_H_MS) + 1) * FOUR_H_MS;

export interface Btc4hDeps {
  dir: string;
  /** Through the pool (poolFetchJson(egress, …)): the linux host takes ipBudget.before / after there, never a bare fetch. */
  fetchJson: (url: string, timeoutMs: number) => Promise<unknown>;
  /** The shared IP budget read-only (ipBudget.ts peek): before each read, used_1m > IP_CAP_1M or a cooldown skips the round. */
  budget?: { peek(): Promise<{ used: number; cooldownUntil: number }> };
  now?: () => number;
}
export interface Btc4hService {
  bars(): readonly Bar[];
  /** since_ms: judged bars must have closed at/after it (null until the reader has run once). */
  sinceMs(): number | null;
  /** Opens of bars closed at/after since_ms that were read only after their own 4h had passed (judged unknown). */
  missed(): readonly number[];
  tick(): Promise<void>;
  start(): void;
  stop(): void;
}

/** `have` plus the closed bars of `got` past its last one (oldest first, at most `keep`). Pure. */
export function mergeBars(have: readonly Bar[], got: readonly Bar[], t: number, keep = BTC4H_KEEP): Bar[] {
  const last = have.length ? have[have.length - 1]![0] : -Infinity;
  const fresh = got.filter((b) => b.every(Number.isFinite) && b[0] > last && b[0] + FOUR_H_MS <= t).sort((a, b) => a[0] - b[0]);
  const out = [...have];
  for (const b of fresh) if (!out.length || b[0] > out[out.length - 1]![0]) out.push(b);
  return out.slice(-keep);
}

export function createBtc4hService(deps: Btc4hDeps): Btc4hService {
  const now = deps.now ?? Date.now;
  const file = path.join(deps.dir, BTC4H_FILE), sinceFile = path.join(deps.dir, BTC4H_SINCE_FILE);
  let bars: Bar[] = [], missed: number[] = [], since: number | null = null, sinceSaved = false;
  let loaded: Promise<void> | null = null, timer: ReturnType<typeof setInterval> | null = null, busy = false, pausedUntil = 0;
  const atomic = async (f: string, body: string) => {
    await mkdir(deps.dir, { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    await writeFile(tmp, body, { mode: 0o600 });
    await rename(tmp, f);
  };
  const load = () => (loaded ??= (async () => {
    try {
      const x = JSON.parse(await readFile(file, 'utf8')) as { v: number; bars: Bar[]; missed?: number[] };
      if (x?.v === 1 && Array.isArray(x.bars)) bars = mergeBars([], x.bars.filter((b) => Array.isArray(b) && b.length === 5), now());
      if (Array.isArray(x?.missed)) missed = x.missed.filter(Number.isFinite);
    } catch { /* none yet */ }
    try {
      const x = JSON.parse(await readFile(sinceFile, 'utf8')) as { v: number; sinceMs: number };
      if (x?.v === 1 && Number.isFinite(x.sinceMs) && x.sinceMs % FOUR_H_MS === 0) { since = x.sinceMs; sinceSaved = true; }
    } catch { /* first run */ }
    since ??= firstCloseAfter(now());
  })());
  // written once: an unwritable folder keeps it in memory and tries again next tick (a later since is only stricter)
  const saveSince = async () => {
    if (sinceSaved || since === null) return;
    await mkdir(deps.dir, { recursive: true });
    try { await writeFile(sinceFile, JSON.stringify({ v: 1, sinceMs: since, firstOnAt: now() }), { mode: 0o600, flag: 'wx' }); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      // another process wrote it first: that one stands
      const x = JSON.parse(await readFile(sinceFile, 'utf8')) as { sinceMs: number };
      if (Number.isFinite(x.sinceMs)) since = x.sinceMs;
    }
    sinceSaved = true;
  };
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await load();
      await saveSince();
      const t = now();
      if (t < pausedUntil) return;
      const lastClose = Math.floor(t / FOUR_H_MS) * FOUR_H_MS;
      const have = bars.length ? bars[bars.length - 1]![0] + FOUR_H_MS : -Infinity;
      if (have >= lastClose) return; // nothing new has closed
      // 공용 IP 예산: over 1800 this minute or a cooldown → skip this round, back off; a bar not read in its own 4h is unknown
      if (deps.budget) {
        const b = await deps.budget.peek().catch(() => null);
        if (b && b.cooldownUntil > t) { pausedUntil = b.cooldownUntil; return; }
        if (b && b.used > IP_CAP_1M) { pausedUntil = (Math.floor(t / MINUTE) + 1) * MINUTE; return; }
      }
      const url = bars.length
        ? `${FAPI}/fapi/v1/klines?symbol=BTCUSDT&interval=4h&startTime=${bars[bars.length - 1]![0] + FOUR_H_MS}&limit=${BTC4H_TOPUP_LIMIT}`
        : `${FAPI}/fapi/v1/klines?symbol=BTCUSDT&interval=4h&limit=${BTC4H_FIRST_LIMIT}`;
      try {
        const q = await deps.fetchJson(url, 20_000);
        if (!Array.isArray(q)) return;
        const got = (q as unknown[][]).filter(Array.isArray).map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])] as Bar);
        const t2 = now(), next = mergeBars(bars, got, t2);
        if (next.length !== bars.length || next[next.length - 1]?.[0] !== bars[bars.length - 1]?.[0]) {
          const prevLast = bars.length ? bars[bars.length - 1]![0] : -Infinity;
          // a bar closed at/after since_ms that only arrives after the next one has closed was not seen in its own 4h
          for (const b of next) if (b[0] > prevLast && since !== null && b[0] + FOUR_H_MS >= since && t2 >= b[0] + 2 * FOUR_H_MS) missed.push(b[0]);
          missed = missed.slice(-MISSED_KEEP);
          bars = next;
          await atomic(file, JSON.stringify({ v: 1, bars, missed }));
        }
      } catch (e) {
        // the pool already honoured Retry-After / the ban end for its host and wrote the shared cooldown (ipBudget.after)
        const msg = e instanceof Error ? e.message : String(e);
        const busyUntil = e instanceof Error && 'until' in e && Number.isFinite((e as { until: unknown }).until) ? Number((e as { until: number }).until) : 0;
        if (busyUntil > 0 || isRateLimited(msg)) pausedUntil = Math.max(now() + PAUSE_MS, busyUntil, bannedUntil(msg) ?? 0);
      }
    } catch { /* a failed save is retried next tick */ }
    finally { busy = false; }
  };
  return {
    bars: () => bars,
    sinceMs: () => since,
    missed: () => missed,
    tick,
    start() { if (timer) return; void tick(); timer = setInterval(() => void tick(), BTC4H_TICK_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}
