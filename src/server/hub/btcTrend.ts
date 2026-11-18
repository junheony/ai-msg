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
 * PAPER ONLY, public GETs only: one BTCUSDT 4h klines read through the same pool as the book (`fetchJson` =
 * poolFetchJson(egress, …), the shared IP budget) — the first time limit=1000 (weight 5), then once per closed 4h bar a
 * short top-up (weight 1); a rate-limit answer pauses it. A failure here never touches the book: the row's shorts go unknown.
 * NOT started by server.ts yet (2026-11-18): starting it is a new public read and waits for the owner's approval; until
 * then the paperbook has no `btc4h` and every filled short of the row is counted `unknown`.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FOUR_H_MS, isRateLimited, type Bar } from './entryPlan';

export const BTC_EMA_LEN = 50;
export const BTC_EMA_ALPHA = 2 / (BTC_EMA_LEN + 1);
/** Bars the EMA reads (seed at k−149). */
export const BTC_SEED_BARS = 150;
/** 24h = 6 4h bars. */
export const BTC_LOOKBACK_BARS = 6;
export const BTC_DOWN_RET = -0.01;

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
 * Is BTC in a 4h downtrend at `at` (see the file note)? true = DOWN, false = not down, null = unknown (fewer than 150
 * contiguous closed bars ending at the newest bar that should have closed by `at`, or a bad close). `bars` = BTCUSDT perp
 * 4h `[openMs, o, h, l, c]`, oldest first; a bar still forming at `at` is ignored. Pure.
 */
export function btcDown4h(bars: readonly Bar[], at: number): boolean | null {
  const k = lastClosedIdx(bars, at);
  if (k < BTC_SEED_BARS - 1) return null;
  // the newest bar that could have closed by `at` must be there (a stale or missing bar is unknown, not "the last one we have")
  if (bars[k]![0] + 2 * FOUR_H_MS <= at) return null;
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
 * BTC's down ↔ not-down flips from `since` to `now`: the state at `since`, then at every 4h close after it (unknown states
 * are skipped, not flips). null = no state known at all. Pure.
 */
export function btcRegimeChanges(bars: readonly Bar[], since: number, now: number): number | null {
  const states: boolean[] = [];
  const first = btcDown4h(bars, since);
  if (first !== null) states.push(first);
  for (const b of bars) {
    const t = b[0] + FOUR_H_MS;
    if (t <= since || t > now) continue;
    const s = btcDown4h(bars, t);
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
export const BTC4H_TICK_MS = 60_000;
/** The first read (weight 5): ≈ 166 days, far more than the 150 bars before the oldest card. */
export const BTC4H_FIRST_LIMIT = 1000;
/** A top-up (weight 1). */
export const BTC4H_TOPUP_LIMIT = 100;
/** Bars kept on disk and in memory. */
export const BTC4H_KEEP = 3000;
const PAUSE_MS = 5 * 60_000;
const FAPI = 'https://fapi.binance.com';

export interface Btc4hDeps { dir: string; fetchJson: (url: string, timeoutMs: number) => Promise<unknown>; now?: () => number }
export interface Btc4hService { bars(): readonly Bar[]; tick(): Promise<void>; start(): void; stop(): void }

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
  const file = path.join(deps.dir, BTC4H_FILE);
  let bars: Bar[] = [], loaded: Promise<void> | null = null, timer: ReturnType<typeof setInterval> | null = null, busy = false, pausedUntil = 0;
  const load = () => (loaded ??= (async () => {
    try {
      const x = JSON.parse(await readFile(file, 'utf8')) as { v: number; bars: Bar[] };
      if (x?.v === 1 && Array.isArray(x.bars)) bars = mergeBars([], x.bars.filter((b) => Array.isArray(b) && b.length === 5), now());
    } catch { /* none yet */ }
  })());
  const save = async () => {
    await mkdir(deps.dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ v: 1, bars }), { mode: 0o600 });
    await rename(tmp, file);
  };
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await load();
      const t = now();
      if (t < pausedUntil) return;
      const lastClose = Math.floor(t / FOUR_H_MS) * FOUR_H_MS;
      const have = bars.length ? bars[bars.length - 1]![0] + FOUR_H_MS : -Infinity;
      if (have >= lastClose) return; // nothing new has closed
      const url = bars.length
        ? `${FAPI}/fapi/v1/klines?symbol=BTCUSDT&interval=4h&startTime=${bars[bars.length - 1]![0] + FOUR_H_MS}&limit=${BTC4H_TOPUP_LIMIT}`
        : `${FAPI}/fapi/v1/klines?symbol=BTCUSDT&interval=4h&limit=${BTC4H_FIRST_LIMIT}`;
      try {
        const q = await deps.fetchJson(url, 20_000);
        if (!Array.isArray(q)) return;
        const got = (q as unknown[][]).filter(Array.isArray).map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])] as Bar);
        const next = mergeBars(bars, got, now());
        if (next.length !== bars.length || next[next.length - 1]?.[0] !== bars[bars.length - 1]?.[0]) { bars = next; await save(); }
      } catch (e) {
        if (isRateLimited(e instanceof Error ? e.message : String(e))) pausedUntil = now() + PAUSE_MS;
      }
    } catch { /* a failed save is retried next tick */ }
    finally { busy = false; }
  };
  return {
    bars: () => bars,
    tick,
    start() { if (timer) return; void tick(); timer = setInterval(() => void tick(), BTC4H_TICK_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}
