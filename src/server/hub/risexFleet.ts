/**
 * OPS · RiseX 계정 현황: per active account, collateral (printer journal), clip and daily limits (risex_autosize), the last
 * sizing change, recent bps and HALT count. Everything is read-only: files under ~/risex_autosize (never the printers' .env
 * or the secrets folder), `journalctl --user` for the printer units, `systemctl --user show` for the autosize timer.
 * A source that cannot be read is `null`, never a zero: unknown must not read as "0 HALT" or "$0".
 */
import { HUB_TIMEOUTS, SLOW_CACHE_MS, isObj, num, slowCache, str, type HubDeps } from './shared';

/** The accounts that print today. main · sub1~3 are parked and live in the collapsed stopped section. */
export const FLEET_ACTIVE = ['ark', 'kkaebubu', 'donlee', 'bs'] as const;
export type FleetProfile = (typeof FLEET_ACTIVE)[number];

/** Collateral below this (USD) is autosize's emergency clip floor, or below this multiple of the clip: ask for a deposit. */
export const DEPOSIT_MIN_USD = 100;
export const DEPOSIT_MIN_X_CLIP = 2.5;
/** autosize stops raising the clip above this 24h bps (BP_GUARD in autosize.py). */
export const BP_WARN = 3.3;

const JOURNAL_WINDOW = '-24h';
const HOUR_S = 3600;

export interface Sizing { clip: number | null; vol: number | null; cost: number | null }
export interface FleetAccount {
  profile: FleetProfile;
  /** Latest `cost left today · balance $X` line. */
  collateral: { usd: number; at: string } | null;
  /** Volume-weighted bps of the round trips closed in the window; null with no trips (or no journal). */
  bp4h: number | null; bp24h: number | null; rt4h: number | null; rt24h: number | null;
  halts6h: number | null;
  /** Markets with a FIRE in the last 6h, most trades first. */
  markets6h: string[] | null;
  sizing: Sizing | null;
  lastChange: { at: string; before: Sizing | null; after: Sizing | null; reverted?: boolean } | null;
  /** autosize's latest decision for the account (every 3 h). */
  decision: { at: string; action: string | null; why: string | null } | null;
  journalOk: boolean;
}
export interface Fleet {
  accounts: FleetAccount[];
  autosize: { paused: boolean; nextRunAt: string | null; lastRunAt: string | null; filesOk: boolean };
  readAt: number;
}

/* ───────── parsers (pure) ───────── */

const parseNum = (s: string): number => Number(s.replace(/,/g, ''));
const JOURNAL_LINE = /^(\d{4}-\d\d-\d\dT[\d:.]+(?:[+-]\d\d:\d\d|Z))\s+\S+\s+[^:]*?:\s?(.*)$/;
const CLOSED_RE = /\bclosed .*?vol \$([\d,.]+) cost (-?)\$?(-?[\d,.]+) \((-?[\d.]+) bps\)/;
const FIRE_RE = /RT#\d+ (\S+) (?:LONG|SHORT) .*-> FIRE/;
const BALANCE_RE = /cost left today · balance \$([\d,]+(?:\.\d+)?)/;

export interface JournalDigest { collateral: FleetAccount['collateral']; bp4h: number | null; bp24h: number | null; rt4h: number; rt24h: number; halts6h: number; markets6h: string[] }

/** Digest of `journalctl -o short-iso` lines (any order) as of `nowMs`. */
export function digestJournal(text: string, nowMs: number): JournalDigest {
  const t4 = nowMs - 4 * HOUR_S * 1000, t6 = nowMs - 6 * HOUR_S * 1000, t24 = nowMs - 24 * HOUR_S * 1000;
  let v4 = 0, c4 = 0, n4 = 0, v24 = 0, c24 = 0, n24 = 0, halts = 0;
  let collateral: JournalDigest['collateral'] = null; let collateralMs = -Infinity;
  const markets = new Map<string, number>();
  for (const raw of text.split('\n')) {
    const m = JOURNAL_LINE.exec(raw);
    if (!m) continue;
    const ms = Date.parse(m[1] ?? '');
    const msg = m[2] ?? '';
    if (!Number.isFinite(ms) || ms > nowMs + 60_000) continue;
    const bal = BALANCE_RE.exec(msg);
    if (bal && ms >= collateralMs) { collateralMs = ms; collateral = { usd: parseNum(bal[1] ?? '0'), at: new Date(ms).toISOString() }; }
    const closed = CLOSED_RE.exec(msg);
    if (closed) {
      if (ms < t24) continue;
      const vol = parseNum(closed[1] ?? '0'), cost = parseNum(closed[3] ?? '0') * (closed[2] ? -1 : 1);
      if (vol > 0 && Number.isFinite(cost)) { v24 += vol; c24 += cost; n24++; if (ms >= t4) { v4 += vol; c4 += cost; n4++; } }
      continue;
    }
    if (ms >= t6) {
      const fire = FIRE_RE.exec(msg);
      if (fire) { markets.set(fire[1] ?? '?', (markets.get(fire[1] ?? '?') ?? 0) + 1); continue; }
      if (/HALT/.test(msg)) halts++;
    }
  }
  return {
    collateral,
    bp4h: v4 > 0 ? (c4 / v4) * 1e4 : null, bp24h: v24 > 0 ? (c24 / v24) * 1e4 : null, rt4h: n4, rt24h: n24, halts6h: halts,
    markets6h: [...markets.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k),
  };
}

function jsonLines(text: string | null): Record<string, unknown>[] {
  if (!text) return [];
  const out: Record<string, unknown>[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try { const v: unknown = JSON.parse(t); if (isObj(v)) out.push(v); } catch { /* a cut first line of a tail read */ }
  }
  return out;
}
const isoFromEpoch = (s: number | null): string | null => (s !== null && s > 1e9 ? new Date(s * 1000).toISOString() : null);
const sizingOf = (o: unknown): Sizing | null => (isObj(o) ? { clip: num(o.clip), vol: num(o.vol), cost: num(o.cost) } : null);

export interface AutosizeDigest { sizing: Sizing | null; lastChange: FleetAccount['lastChange']; decision: FleetAccount['decision'] }

/** A change that did not stay applied: `reverted: true`, or `verify` is false / `[false, reason]`. */
export function changeDidNotApply(change: Record<string, unknown> | null): boolean {
  if (!change) return false;
  if (change.reverted === true) return true;
  const v = change.verify;
  if (v === false) return true;
  if (Array.isArray(v) && v[0] === false) return true;
  return false;
}

/** The size in force now. `new` (or the log's `after`) only when that change applied and was not reverted; a failed or reverted change uses `last_applied` or `before`. A no-change decision uses `cur`. */
export function currentSizing(decision: Record<string, unknown> | null, change: Record<string, unknown> | null, state: Record<string, unknown> | null): Sizing | null {
  if (changeDidNotApply(change)) {
    return (state ? sizingOf(state.last_applied) : null) ?? sizingOf(change!.before);
  }
  if (decision) {
    const after = sizingOf(decision.new);
    if (after) return after;
    // `cur` is only current when this decision did not change the size
    if (decision.action !== 'change') {
      const cur = sizingOf(decision.cur);
      if (cur) return cur;
    }
  }
  if (change) {
    const after = sizingOf(change.after);
    if (after) return after;
  }
  return state ? sizingOf(state.last_applied) : null;
}

/** Per account: latest decision (applied sizing, action, why), last change (from changes.jsonl, else state.json). */
export function digestAutosize(profile: string, state: Record<string, unknown> | null, changes: Record<string, unknown>[], decisions: Record<string, unknown>[]): AutosizeDigest {
  const lastDecision = decisions.filter((d) => d.account === profile).sort((a, b) => (num(a.ts) ?? 0) - (num(b.ts) ?? 0)).at(-1) ?? null;
  const lastChg = changes.filter((c) => c.account === profile).sort((a, b) => (num(a.ts) ?? 0) - (num(b.ts) ?? 0)).at(-1) ?? null;
  const st = state && isObj(state[profile]) ? state[profile] : null;
  const stTs = st ? num(st.last_change_ts) : null;
  const chgTs = lastChg ? num(lastChg.ts) : null;
  const sizing = currentSizing(lastDecision, lastChg, st);
  let lastChange: AutosizeDigest['lastChange'] = null;
  const at = isoFromEpoch(Math.max(stTs ?? 0, chgTs ?? 0) || null);
  if (at) {
    const sameAsLog = lastChg !== null && chgTs !== null && chgTs >= (stTs ?? 0) - 1;
    lastChange = {
      at,
      before: sameAsLog && lastChg ? sizingOf(lastChg.before) : null,
      after: sameAsLog && lastChg ? sizingOf(lastChg.after) : st ? sizingOf(st.last_applied) : null,
      ...(sameAsLog && lastChg && changeDidNotApply(lastChg) ? { reverted: true as const } : {}),
    };
  }
  const decision = lastDecision ? { at: isoFromEpoch(num(lastDecision.ts)) ?? '', action: str(lastDecision.action, 20), why: str(lastDecision.why, 160) } : null;
  return { sizing, lastChange, decision: decision && decision.at ? decision : null };
}

/** `NextElapseUSecRealtime` as the box prints it (`Fri 2026-12-04 12:50:00 KST`) → ISO; null for any other zone. */
export function parseTimerNext(out: string | null): string | null {
  const m = out ? /(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) KST/.exec(out) : null;
  return m ? new Date(`${m[1]}T${m[2]}+09:00`).toISOString() : null;
}

/** Deposit warning from collateral against the clip; null = fine (or unknown). */
export function depositWarning(collateral: number | null, clip: number | null): { short: string; why: string } | null {
  if (collateral === null) return null;
  if (collateral < DEPOSIT_MIN_USD) return { short: '입금 필요', why: `담보 $${collateral.toFixed(0)} — 기준 $${DEPOSIT_MIN_USD} 미만` };
  if (clip !== null && clip > 0 && collateral < clip * DEPOSIT_MIN_X_CLIP) return { short: '입금 필요', why: `담보 $${collateral.toFixed(0)} — 클립 $${clip.toFixed(0)}의 ${(collateral / clip).toFixed(1)}배 (기준 ${DEPOSIT_MIN_X_CLIP}배)` };
  return null;
}

/* ───────── collector ───────── */

const journalArgs = (profile: string): string[] => ['--user', '-u', `risex-printer@${profile}.service`, '--since', JOURNAL_WINDOW, '-g', 'closed|-> FIRE|left today|HALT', '-o', 'short-iso', '--no-pager', '-q'];
const TIMER_ARGS = ['--user', 'show', 'risex-autosize.timer', '-p', 'NextElapseUSecRealtime', '--value'];

async function load(deps: HubDeps): Promise<Fleet> {
  const now = deps.now();
  const dir = `${deps.home}/risex_autosize`;
  const [stateText, changesText, decisionsText, pausedAt, timerOut, ...journals] = await Promise.all([
    deps.readText(`${dir}/state.json`).catch(() => null), deps.readTail(`${dir}/changes.jsonl`, 65_536).catch(() => null), deps.readTail(`${dir}/decisions.jsonl`, 262_144).catch(() => null),
    deps.fileMtime(`${dir}/PAUSE`).catch(() => null),
    deps.exec ? deps.exec('systemctl', TIMER_ARGS, { timeoutMs: 4000 }) : Promise.resolve(null),
    ...FLEET_ACTIVE.map((p) => (deps.exec ? deps.exec('journalctl', journalArgs(p), { timeoutMs: HUB_TIMEOUTS.ssh }) : Promise.resolve(null))),
  ]);
  let state: Record<string, unknown> | null = null;
  try { const v: unknown = stateText ? JSON.parse(stateText) : null; state = isObj(v) ? v : null; } catch { state = null; }
  const changes = jsonLines(changesText), decisions = jsonLines(decisionsText);
  const accounts: FleetAccount[] = FLEET_ACTIVE.map((profile, i) => {
    const text = journals[i] ?? null;
    const a = digestAutosize(profile, state, changes, decisions);
    const j = text !== null ? digestJournal(text, now) : null;
    return {
      profile, collateral: j?.collateral ?? null,
      bp4h: j?.bp4h ?? null, bp24h: j?.bp24h ?? null, rt4h: j ? j.rt4h : null, rt24h: j ? j.rt24h : null,
      halts6h: j ? j.halts6h : null, markets6h: j ? j.markets6h : null,
      sizing: a.sizing, lastChange: a.lastChange, decision: a.decision, journalOk: text !== null,
    };
  });
  const lastRun = Math.max(0, ...decisions.map((d) => num(d.ts) ?? 0));
  return { accounts, autosize: { paused: pausedAt !== null, nextRunAt: parseTimerNext(timerOut), lastRunAt: isoFromEpoch(lastRun || null), filesOk: state !== null || changes.length > 0 || decisions.length > 0 }, readAt: now };
}

const fleetCaches = new WeakMap<HubDeps, ReturnType<typeof slowCache<Fleet>>>();
/** Cached a minute per deps (fresh deps in tests ⇒ fresh cache); a failed read is `null`, the panel then says 확인 불가. */
export async function readFleet(deps: HubDeps): Promise<{ fleet: Fleet | null; error: string | null }> {
  let c = fleetCaches.get(deps);
  if (!c) { c = slowCache<Fleet>(SLOW_CACHE_MS.ops, () => load(deps), deps.now); fleetCaches.set(deps, c); }
  const r = await c();
  return { fleet: r.value, error: r.error };
}
