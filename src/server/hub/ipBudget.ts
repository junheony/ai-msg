/**
 * 공용 IP 예산 (owner 2026-11-15 22:40): this box's IP is shared with NEXUS (engine, collectors), and Binance counts
 * every process on it against one minute. The bots keep that minute together through a folder of small files
 * (~/.local/state/binance-ip-budget/, the interface MSG sent NEXUS; NEXUS had no implementation yet on 11-15):
 *
 *   usage.json     {used_1m, ts, wt, by, est, hdr}   this minute's IP weight (NEXUS's INTERFACE.md, 2026-11-16): a header
 *                                      (est false, ts = when it was seen) or a header plus the reservations made after it
 *                                      (est true, ts = that header's time, wt = the write) — MSG writes its own reservation
 *                                      there, so its other processes and NEXUS see it; within one minute the value only
 *                                      goes up; atomic write (tmp + rename)
 *   cooldown.json  {until, reason}     written by whoever got a 418 / 429; everyone waits until `until`
 *   shares.json    {"nexus":1200,"ai-msg":300,"reserve":300}   each bot's floor; owned by NEXUS, never written here
 *   lock           flock(1) — held only around read → check → reserve, never across the HTTP call
 *   ledger.json    NEXUS's minute ledger, read only: its `own["ai-msg"]` is MSG's weight this minute across MSG's processes
 *
 * The rule before a call on this IP: wait for the next minute when used_1m + weight > IP_HARD_1M (2160, 90% of Binance's
 * 2400 — no share passes it), or when used_1m + weight > 1800 AND this bot's own weight this minute + weight > its share.
 * A response that comes back in a later minute than it was sent is not written (its header is the old minute's). The SR writer's old ~/.local/state/ai-msg/sr-ban-until.json is read as a cooldown too.
 * Safe default: no usage.json (nobody has reported this minute) → nothing to hold back, the pool's own caps decide as
 * before; no shares.json → MSG's share is DEFAULT_SHARE (the proposal's 300), so the 1800 ceiling still holds.
 * A lock that cannot be taken does not open anything: the same rule runs unlocked. `ts` / `until` are written in ms;
 * seconds are read too.
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bannedUntilOf } from './binancePool';

export const IP_BUDGET_DIR = path.join(os.homedir(), '.local', 'state', 'binance-ip-budget');
export const LEGACY_BAN_FILE = path.join(os.homedir(), '.local', 'state', 'ai-msg', 'sr-ban-until.json');
/** The shared ceiling for the whole IP a minute (Binance's own is 2400; the rest is headroom for bursts). */
export const IP_CAP_1M = 1800;
/** No one passes this, share or not (NEXUS's HARD: 90% of 2400), so callers outside the budget cannot push the IP to a ban. */
export const IP_HARD_1M = 2160;
export const BOT_ID = 'ai-msg';
/** MSG's floor when shares.json is missing or has no "ai-msg" (the proposal sent to NEXUS: nexus 1200 · ai-msg 300 · reserve 300). */
export const DEFAULT_SHARE = 300;
/** A limit answer without Binance's ban end or a Retry-After still cools everyone down this long. */
export const COOLDOWN_DEFAULT_MS = 2 * 60_000;
const LOCK_WAIT_S = 2;
const MINUTE = 60_000;
/** The cooldown files are re-read at most this often for the synchronous `cooldownUntil()`. */
const COOLDOWN_TTL_MS = 5_000;

export interface Usage { used_1m: number; ts: number; wt?: number; by: string; est?: boolean; hdr?: number }
export interface Cooldown { until: number; reason: string }
export interface BudgetVerdict { /** 0 = go now; else the time (ms) to try again. */ waitUntil: number; reason: string | null }
/** Takes an exclusive lock on `file`; resolves with its release. Rejects when it cannot (the caller goes on unlocked). */
export type LockFn = (file: string) => Promise<() => void>;

export interface IpBudget {
  /** Before a call on this IP: cooldown first, then the 1800 / share rule; a "go" counts `weight` as MSG's (in memory). */
  before(weight: number): Promise<BudgetVerdict>;
  /**
   * After an answer on this IP: the header goes to usage.json (not when `sentAt` was in an earlier minute, never lower than
   * what this minute already holds); a 418 / 429 / -1003 writes cooldown.json for everyone.
   */
  after(status: number, usedWeight: number | null, body?: string, retryAfterS?: number | null, sentAt?: number): Promise<void>;
  /** The shared cooldown end (ms, 0 = none) as last read; a read is started when the cached value is old. */
  cooldownUntil(): number;
  /** Re-reads the cooldown files now. */
  refresh(): Promise<number>;
  /** Read only (no lock, no write): this minute's IP weight as `before` would count it, and the cooldown end (0 = none). */
  peek(): Promise<{ used: number; cooldownUntil: number }>;
}

export interface IpBudgetDeps {
  dir?: string;
  legacyBanFile?: string;
  bot?: string;
  cap?: number;
  hard?: number;
  now?: () => number;
  lock?: LockFn;
}

/** ms from a field that may be seconds (the SR writer's float) or ms. */
export const toMs = (v: unknown): number => { const n = Number(v); return !Number.isFinite(n) || n <= 0 ? 0 : n < 1e11 ? n * 1000 : n; };
const readJson = async (file: string): Promise<unknown> => { try { return JSON.parse(await readFile(file, 'utf8')) as unknown; } catch { return null; } };
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** Atomic write: tmp in the same folder, then rename (a reader sees the old file or the new one, never half). */
export async function writeAtomic(file: string, body: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, body, { mode: 0o600 });
  await rename(tmp, file);
}

/**
 * flock(1) on `file`: a child `flock -w 2 <file> cat` holds the lock while its stdin stays open; closing stdin (or this
 * process dying) releases it. The same kernel lock a Python `fcntl.flock` or a shell `flock` on that file takes.
 */
export const flockFile: LockFn = (file) => new Promise((resolve, reject) => {
  const child = spawn('flock', ['-w', String(LOCK_WAIT_S), file, 'sh', '-c', 'echo L; exec cat >/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'] });
  let held = false;
  const release = () => { try { child.stdin.end(); } catch { /* gone */ } };
  child.on('error', (e) => { if (!held) reject(e); });
  child.on('exit', (code) => { if (!held) reject(new Error(`flock: exit ${code}`)); });
  child.stdout.once('data', () => { held = true; resolve(release); });
});

export function createIpBudget(deps: IpBudgetDeps = {}): IpBudget {
  const dir = deps.dir ?? IP_BUDGET_DIR;
  const legacy = deps.legacyBanFile ?? LEGACY_BAN_FILE;
  const bot = deps.bot ?? BOT_ID;
  const cap = deps.cap ?? IP_CAP_1M;
  const hard = deps.hard ?? IP_HARD_1M;
  const now = deps.now ?? Date.now;
  const lock = deps.lock ?? flockFile;
  const file = (n: string) => path.join(dir, n);
  /** This bot's own sends on this IP in the current minute (this process only): [at, weight]. */
  let sent: [number, number][] = [];
  let cool = 0, coolAt = -Infinity, reading: Promise<number> | null = null;

  const minuteOf = (t: number) => Math.floor(t / MINUTE);
  const thisMinute = () => { const m = minuteOf(now()); sent = sent.filter(([at]) => minuteOf(at) === m); return sent; };
  const mineNow = () => thisMinute().reduce((a, [, w]) => a + w, 0);
  /**
   * The IP's minute: usage.json of this minute — with est it already holds every reservation written after its header;
   * a bare header gets what this process sent after it. No usage this minute: what this process sent this minute.
   */
  const usageNow = async (): Promise<{ used: number; ts: number; hdr: number; seen: boolean }> => {
    const u = await readJson(file('usage.json'));
    const used = isObj(u) ? Number(u.used_1m) : NaN, ts = isObj(u) ? toMs(u.ts) : 0;
    const m = minuteOf(now()), after = (t: number) => thisMinute().filter(([at]) => at > t).reduce((a, [, w]) => a + w, 0);
    if (!Number.isFinite(used) || ts <= 0 || minuteOf(ts) !== m) return { used: after(-Infinity), ts: m * MINUTE, hdr: 0, seen: false };
    const hdr = isObj(u) && Number.isFinite(Number(u.hdr)) ? Number(u.hdr) : used;
    return { used: isObj(u) && u.est === true ? used : used + after(ts), ts, hdr, seen: true };
  };
  /** MSG's weight this minute: this process's, or NEXUS's ledger count of all MSG processes when that is larger. */
  const ownNow = async (): Promise<number> => {
    const l = await readJson(file('ledger.json'));
    const own = isObj(l) && Number(l.minute) === minuteOf(now()) && isObj(l.own) ? Number(l.own[bot]) : NaN;
    return Math.max(mineNow(), Number.isFinite(own) ? own : 0);
  };
  const shareOf = async (): Promise<number> => {
    const s = await readJson(file('shares.json'));
    const v = isObj(s) ? Number(s[bot]) : NaN;
    return Number.isFinite(v) && v >= 0 ? v : DEFAULT_SHARE;
  };
  const refresh = (): Promise<number> => (reading ??= (async () => {
    const [c, l] = await Promise.all([readJson(file('cooldown.json')), readJson(legacy)]);
    cool = Math.max(isObj(c) ? toMs(c.until) : 0, isObj(l) ? toMs(l.until) : 0);
    coolAt = now();
    return cool;
  })().finally(() => { reading = null; }));
  const locked = async <T>(f: (held: boolean) => Promise<T>): Promise<T> => {
    let release: (() => void) | null = null;
    try { await mkdir(dir, { recursive: true, mode: 0o700 }); release = await lock(file('lock')); } catch { /* no lock: go on as before */ }
    try { return await f(release !== null); } finally { release?.(); }
  };

  return {
    async before(weight) {
      const t0 = now();
      const until = await refresh();
      if (until > t0) return { waitUntil: until, reason: 'cooldown' };
      return locked(async (held) => {
        // another process may have written a cooldown since the read above
        const again = await refresh();
        if (again > now()) return { waitUntil: again, reason: 'cooldown' };
        const t = now(), u = await usageNow(), share = await shareOf(), own = await ownNow();
        const next = (minuteOf(t) + 1) * MINUTE;
        if (u.used + weight > hard) return { waitUntil: next, reason: `ip ${u.used}+${weight}>${hard} (hard)` };
        if (u.used + weight > cap && own + weight > share) return { waitUntil: next, reason: `ip ${u.used}+${weight}>${cap}, own ${own}/${share}` };
        sent.push([t, weight]);
        // the reservation goes where every process reads it (only under the lock: an unlocked write could lower another's)
        if (held && weight > 0) await writeAtomic(file('usage.json'), JSON.stringify({ used_1m: u.used + weight, ts: u.ts, wt: t, by: bot, est: true, hdr: u.hdr } satisfies Usage)).catch(() => undefined);
        return { waitUntil: 0, reason: null };
      });
    },
    async after(status, usedWeight, body = '', retryAfterS = null, sentAt) {
      const t = now();
      const limited = status === 418 || status === 429 || /"code"\s*:\s*-1003\b/.test(body);
      await locked(async () => {
        // a header from a call sent in an earlier minute is that minute's; within a minute a late, smaller header does not lower it
        const sameMinute = sentAt === undefined || minuteOf(sentAt) === minuteOf(t);
        if (usedWeight !== null && Number.isFinite(usedWeight) && sameMinute) {
          const prev = await readJson(file('usage.json'));
          const keep = isObj(prev) && minuteOf(toMs(prev.ts)) === minuteOf(t) && Number(prev.used_1m) >= usedWeight;
          if (!keep) await writeAtomic(file('usage.json'), JSON.stringify({ used_1m: usedWeight, ts: t, wt: t, by: bot, est: false, hdr: usedWeight } satisfies Usage)).catch(() => undefined);
        }
        if (!limited) return;
        const ban = bannedUntilOf(body);
        const until = Math.max(ban !== null ? ban + 5_000 : 0, retryAfterS && retryAfterS > 0 ? t + retryAfterS * 1000 : 0) || t + COOLDOWN_DEFAULT_MS;
        const prev = await readJson(file('cooldown.json'));
        if (isObj(prev) && toMs(prev.until) >= until) return;
        await writeAtomic(file('cooldown.json'), JSON.stringify({ until, reason: `${bot} HTTP ${status}${/-1003/.test(body) ? ' -1003' : ''}` } satisfies Cooldown)).catch(() => undefined);
        cool = Math.max(cool, until); coolAt = t;
      });
    },
    cooldownUntil() {
      if (now() - coolAt > COOLDOWN_TTL_MS) void refresh().catch(() => undefined);
      return cool > now() ? cool : 0;
    },
    refresh,
    async peek() {
      const until = await refresh();
      return { used: (await usageNow()).used, cooldownUntil: until > now() ? until : 0 };
    },
  };
}
