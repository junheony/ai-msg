/**
 * NEXUS collector: the engine status (:8080 /api/status → health, risk, strategies) and, phase 3, the standalone
 * dashboard's home (:3005 /api/v2/home) ported read-only onto `mode.nexus` for the hub's own NexusHome view.
 * The home JSON is picked field by field (bounded arrays, scrubbed strings, hrefs rewritten onto the outside
 * dashboard); the dashboard's act/yes/no/cmd knobs never leave this file.
 */
import { nexusNativeHref } from '../../shared/nexus-native';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HubAlert, HubKpi, HubLink, HubMetricValue, HubMode, HubSection, HubSource, HubState, NexusAction, NexusBin, NexusFeedItem, NexusHome, NexusListing, NexusOp, NexusPanel, NexusPanelAsof, NexusPanelBookCoin, NexusScoreRow, NexusSummary, NexusWalletRow } from '../../shared/hub-types';
import { pctBp, signedPctToBp, usd1kBp } from '../../shared/bp';
import { routeKo } from '../../shared/nexus-words';
import { readNexusWeek } from './nexusWeek';
import { nexusLook } from './nexusLook';
import { HUB_TIMEOUTS, HUB_URLS, SLOW_CACHE_MS, STALE_LIMIT_MS, agoFrom, arr, bool, downMode, fmtClock, fmtInt, fmtKst, fmtNum, fmtUsd, isObj, kpi, latestIso, num, objs, page, probe, scrub, sec, slowCache, sortAlerts, str, toIso, type HubDeps, type SlowResult } from './shared';
import { sayOrNull } from '../../shared/human-text';

/** The engine writes `last_scan` as UTC with no zone mark; read as server time (KST) every strategy looked 9 hours stuck. */
const engineIso = (v: unknown): string | null => toIso(typeof v === 'string' && /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? `${v}Z` : v);
/** Sub-minute scanners run late on a busy box without being stuck: a stall is at least this long. */
const SCAN_STALL_FLOOR_MS = 5 * 60_000;
/** A strategy whose own scan takes longer than its interval: its observed cycle (×3, up to this) is the bar instead. */
const SCAN_STALL_CYCLE_CAP_MS = 30 * 60_000;
/** The observed cycle needs this much watching before it counts. */
const SCAN_CYCLE_WATCH_MS = 10 * 60_000;
const cycleSeen = new Map<string, { at: number; n: number }>();
/**
 * How long one scan round of a strategy really takes, from its scan_count across the hub's own passes (the engine
 * stamps last_scan at the start of a round, so a 470 s round on a 60 s interval looked stalled every round).
 */
export function observedCycleMs(name: string, count: number | null, now: number, seen = cycleSeen): number | null {
  if (count === null) return null;
  const s = seen.get(name);
  if (!s || count < s.n) { seen.set(name, { at: now, n: count }); return null; }
  if (now - s.at < SCAN_CYCLE_WATCH_MS || count === s.n) return null;
  const ms = (now - s.at) / (count - s.n);
  // keep a sliding window: restart the watch every hour so a strategy that slows down is seen as slow
  if (now - s.at > 3600_000) seen.set(name, { at: now - SCAN_CYCLE_WATCH_MS, n: Math.max(s.n, count - Math.round(SCAN_CYCLE_WATCH_MS / ms)) });
  return ms;
}

const nameOf = (v: unknown): string | null => (typeof v === 'string' ? v : isObj(v) ? str(v.name ?? v.id ?? v.exchange ?? v.chain, 40) : null);

/* ───────── home (:3005 /api/v2/home) ───────── */

/** Array bounds for the home view (the live JSON is ~25 KB; the hub status is pushed to every client). */
export const NEXUS_LIMITS = { actions: 20, near: 20, ops: 20, recent: 20, feed: 30, coins: 15, score: 20, real: 20, bins: 200, halts: 20 } as const;

/** The dashboard's tabs (lib/v2/ia.ts): 지금 / 상장 / 갭 / 지갑 / 더보기 → pages inside the NEXUS tab. */
const TAB_PATHS: [string, string][] = [['지금', '/'], ['상장', '/listing'], ['갭', '/arb'], ['지갑', '/coins'], ['더보기', '/alerts']];
const VKO: Record<string, string> = { bithumb: '빗썸', upbit: '업비트', coinone: '코인원', korbit: '코빗', binance: '바이낸스', bybit: '바이빗', okx: 'OKX', gate: '게이트', bitget: '비트겟', mexc: 'MEXC', htx: 'HTX', kucoin: '쿠코인' };
const HALT_KO: Record<string, string> = { paused: '입출금 중단', withdraw_only: '입금 중단', deposit_only: '출금 중단' };


/** `dash` for the live collector: dashboard paths become the hub's own native NEXUS address (`/?hub=nexus&nx=/crime&sym=X`), i.e. the
 * screen inside MSG — not a proxied copy. Any other `dash` is an origin to prefix (tests, an external base). */
export const NEXUS_NATIVE = 'nexus:native';
export const link = (dash: string, path: string): string => (dash === NEXUS_NATIVE ? nexusNativeHref(path) : `${dash}${path}`);

/** Only http(s) URLs or site-relative paths survive; a path is rewritten onto the dashboard base (see `link`). */
export function hrefOf(v: unknown, dash: string): string | null {
  const s = str(v, 300);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('/') && !s.startsWith('//')) return link(dash, s);
  return null;
}

/** Up to `n` mapped items, skipping the ones the mapper rejects. */
function take<T>(xs: unknown, n: number, f: (o: Record<string, unknown>) => T | null): T[] {
  const out: T[] = [];
  for (const o of objs(xs)) { if (out.length >= n) break; const v = f(o); if (v !== null) out.push(v); }
  return out;
}
const strs = (v: unknown, n: number, max = 40): string[] => arr(v).map((x) => scrub(x, max)).filter(Boolean).slice(0, n);

const actionOf = (o: Record<string, unknown>, dash: string): NexusAction | null => {
  const title = scrub(o.title, 200);
  if (!title) return null;
  // the dashboard writes edges in signed percent; the hub reads every edge in bp
  const nums = arr(o.nums).slice(0, 8).map((n) => signedPctToBp(isObj(n) ? `${scrub(n.k, 40)} ${scrub(n.v, 60)}`.trim() : scrub(n, 60))).filter(Boolean);
  return {
    id: scrub(o.id, 200) || title, kind: scrub(o.kind, 40), source: scrub(o.source, 40), verdict: signedPctToBp(scrub(o.verdict, 60)), tone: scrub(o.tone, 20) || 'info',
    title: signedPctToBp(title), action: signedPctToBp(scrub(o.action, 200)), href: hrefOf(o.href, dash), nums, detail: signedPctToBp(scrub(o.detail, 200)),
    fold: o.fold === true ? 'fix' : typeof o.fold === 'string' ? scrub(o.fold, 40) || null : null,
  };
};
/** A near-miss gap (`inbox.near[]`: sym/buy/sell/gap_pct/net_pct/depth_usd/gate/why/route_why/suspect/since) in card shape. */
const nearOf = (o: Record<string, unknown>): NexusAction | null => {
  const sym = scrub(o.sym, 20);
  if (!sym) return null;
  const buy = scrub(o.buy, 20), sell = scrub(o.sell, 20);
  const nums: string[] = [];
  const gap = num(o.gap_pct); if (gap !== null) nums.push(`갭 ${pctBp(gap)}`);
  const net = num(o.net_pct); nums.push(net !== null ? `순 ${pctBp(net)}` : '순 모름');
  const depth = num(o.depth_usd); if (depth !== null) nums.push(`깊이 ${fmtUsd(depth)}`);
  const since = toIso(o.since);
  return {
    id: `near:${sym}:${buy}:${sell}`, kind: 'near', source: 'kr_gap', verdict: signedPctToBp(scrub(o.why, 60) || scrub(o.gate, 40)), tone: o.suspect === true ? 'warn' : 'info',
    title: `${sym} ${VKO[buy] ?? buy}→${VKO[sell] ?? sell}`, action: signedPctToBp(scrub(o.route_why, 200)), href: null, nums, detail: since ? `${fmtKst(since)}부터` : '', fold: null,
  };
};
const opOf = (o: Record<string, unknown>, dash: string): NexusOp | null => {
  const title = scrub(o.title, 200);
  if (!title) return null;
  // cmd / act / yes / no (the dashboard's decision knobs) are dropped on purpose: the hub is read-only.
  return { tone: scrub(o.tone, 20) || 'info', cat: scrub(o.cat, 40), title, detail: scrub(o.detail, 200), ts: toIso(o.ts), href: hrefOf(o.href, dash) };
};
const listingOf = (o: Record<string, unknown>): NexusListing | null => {
  const sym = scrub(o.sym, 20);
  if (!sym) return null;
  return { ex: scrub(o.ex, 20), sym, kind: scrub(o.kind, 40), network: scrub(o.network, 40), notice_ts: toIso(o.notice_ts), open_ts: toIso(o.open_ts), hedge_perp: typeof o.hedge_perp === 'boolean' ? (o.hedge_perp ? '가능' : '없음') : str(o.hedge_perp, 40), m10: num(o.m10), m30: num(o.m30) };
};
const flowOf = (o: Record<string, unknown>): NexusWalletRow | null => {
  const sym = scrub(o.sym, 20);
  if (!sym) return null;
  return { t: toIso(o.t), kind: scrub(o.kind, 20), who: scrub(o.who, 60), sym, usd: num(o.usd), venue: scrub(o.venue ?? o.dest, 40), kr: bool(o.kr) };
};
const scoreOf = (o: Record<string, unknown>): NexusScoreRow | null => {
  const name = scrub(o.name, 80);
  if (!name) return null;
  return { sig: scrub(o.key, 60), name, hit: num(o.hit), scored: num(o.scored), hit_pct: num(o.hit_pct), med_usd_1k: num(o.med_usd_1k), verdict: scrub(o.verdict, 40), policy: scrub(o.policy, 40) };
};
const binOf = (o: Record<string, unknown>): NexusBin | null => {
  const t = toIso(o.t);
  if (!t) return null;
  return { t, max: num(o.max), sym: str(o.sym, 20), buy: str(o.buy, 20), sell: str(o.sell, 20) };
};
/** `입출금 중단` entries ({ex, cur, state, since} or plain strings) as one label each. */
const haltOf = (h: unknown): string | null => {
  if (typeof h === 'string') return scrub(h, 80) || null;
  if (!isObj(h)) return null;
  const ex = scrub(h.ex, 20), cur = scrub(h.cur, 20);
  if (!ex && !cur) return null;
  const since = toIso(h.since);
  return `${VKO[ex] ?? ex} ${cur} ${HALT_KO[scrub(h.state, 20)] ?? '막힘'}${since ? ` ${fmtClock(since)}~` : ''}`.trim();
};
const best24Of = (v: unknown): string | null => {
  if (typeof v === 'string') return signedPctToBp(scrub(v, 120)) || null;
  if (!isObj(v)) return null;
  const sym = scrub(v.sym, 20), net = num(v.net), ts = toIso(v.ts);
  if (!sym) return null;
  const buy = scrub(v.buy, 20), sell = scrub(v.sell, 20);
  return `${sym} ${VKO[buy] ?? buy}→${VKO[sell] ?? sell}${net !== null ? ` ${pctBp(net)}` : ''}${ts ? ` · ${fmtKst(ts)}` : ''}`;
};
const count = (v: unknown): number | null => (Array.isArray(v) ? v.length : num(v));

/** The home JSON → `NexusHome`: explicit picks only, every string scrubbed, every array bounded, hrefs on the dashboard. */

/** Build the MSG NEXUS first-screen summary + 24h activity feed from the mapped home (read-only). */
function buildActivity(h: Omit<NexusHome, "summary" | "activity">, dash: string, ddari?: DdariDry | null): { summary: NexusSummary; activity: NexusFeedItem[] } {
  const items: NexusFeedItem[] = [];
  const push = (it: NexusFeedItem) => { if (it.title) items.push(it); };
  for (const L of h.listing.recent) {
    push({
      ts: L.notice_ts || L.open_ts, cat: "listing", tone: L.kind.includes("상폐") ? "bad" : "warn",
      venue: L.ex || "국내", coin: L.sym, title: `${L.ex} ${L.kind} · ${L.sym}`,
      summary: [L.network && `망 ${L.network}`, L.open_ts && "개시 예정", L.hedge_perp && `헷지 ${L.hedge_perp}`].filter(Boolean).join(" · ") || L.kind,
      href: link(dash, '/listing'),
    });
  }
  for (const a of h.actions) {
    const cat = a.source.includes("crime") ? "crime" : a.source.includes("listing") ? "listing" : /ddari|따리|listing_hedged|gap_exec/.test(a.source + a.title) ? "ddari" : (a.source.includes("gap") || a.source === "kr_gap") ? "gap" : a.kind === "ops" ? "ops" : "alert";
    push({
      ts: null, cat, tone: a.tone || "info", venue: "", coin: "",
      title: a.title, summary: a.action || a.verdict || a.detail || "",
      href: a.href || link(dash, '/'),
    });
  }
  for (const a of h.near.slice(0, 8)) {
    push({
      ts: null, cat: "gap", tone: a.tone || "info", venue: "", coin: a.title.split(" ")[0] || "",
      title: a.title, summary: a.action || a.verdict || "", href: link(dash, '/arb'),
    });
  }
  for (const f of h.flows.feed) {
    const confirmed = /미확정|운전 추정/.test(f.who) ? false : (f.kind === "team" || /팀|내부자/.test(f.who)) ? true : (f.kind === "kol" || /KOL/i.test(f.who)) ? true : null;
    push({
      ts: f.t, cat: f.kind === "team" || f.kind === "kol" ? "team" : "alert",
      tone: f.kr ? "warn" : "info", venue: f.venue || "", coin: f.sym,
      title: `${f.sym} ${f.kind} · ${f.who}`,
      summary: [f.usd != null ? `≈$${Math.round(f.usd).toLocaleString("en-US")}` : "", f.venue, confirmed === false ? "미확정" : confirmed === true ? "확정" : ""].filter(Boolean).join(" · "),
      href: link(dash, '/coins/team'), confirmed,
    });
  }
  for (const r of h.today.real) {
    push({
      ts: r.t, cat: "ddari", tone: (r.net1k ?? 0) >= 0 ? "go" : "bad", venue: "", coin: r.sym,
      title: `따리 채점 · ${r.sym}${routeKo(r.route) ? ` ${routeKo(r.route)}` : ''}`, summary: r.why || (r.net1k != null ? `순익 ${usd1kBp(r.net1k)}` : ""),
      href: link(dash, '/paper-pnl'),
    });
  }
  for (const o of h.ops) {
    push({
      ts: o.ts, cat: "ops", tone: o.tone || "warn", venue: "", coin: "",
      title: o.title, summary: o.detail || "", href: o.href || link(dash, '/sys'),
    });
  }
  const tsMs = (s: string | null) => (s ? Date.parse(s) : 0);
  const cutoff = Date.now() - 24 * 3600_000;
  const fresh = items.filter((it) => !it.ts || tsMs(it.ts) >= cutoff);
  fresh.sort((a, b) => tsMs(b.ts) - tsMs(a.ts));
  const activity = fresh.slice(0, NEXUS_LIMITS.feed);
  const important = h.actions.filter((a) => a.tone === "bad" || a.tone === "warn" || a.fold === "fix").length;
  // 오늘 요약: 누적 n_seen이 아니라 upcoming+pending+recent만.
  const listingN = (h.listing.upcoming ?? 0) + (h.listing.pending ?? 0) + h.listing.recent.length;
  // 따리 DRY = 상장따리 페이퍼(listing_hedged + listing_ddari_engine). today.real(kr_gap 채점 net1k) 쓰지 않음.
  const summary: NexusSummary = {
    listings: listingN,
    ...ddariSummary(ddari),
    alerts_important: important,
    system_issues: (h.head.failed_nexus ?? 0) + (h.late ? 1 : 0) + (h.kr.fresh === false ? 1 : 0),
  };
  return { summary, activity };
}

/** What scripts/ddari_today_dry.py prints (the 따리 DRY paper book since the day start). */
export interface DdariDry { realized?: number; ledger_realized?: number; note?: string | null; unrealized?: number | null; total?: number; label?: string }
type DdariFields = Pick<NexusSummary, 'ddari_pnl_usd' | 'ddari_realized_usd' | 'ddari_unrealized_usd' | 'ddari_label' | 'ddari_ledger_usd' | 'ddari_note'>;
const DDARI_KEYS = ['ddari_pnl_usd', 'ddari_realized_usd', 'ddari_unrealized_usd', 'ddari_label', 'ddari_ledger_usd', 'ddari_note'] as const;

/** 따리 DRY = 상장따리 페이퍼(listing_hedged + listing_ddari_engine). today.real(kr_gap 채점 net1k) 쓰지 않음. `undefined` = not read (pure mapping), `null` = the read failed. */
export function ddariSummary(j: DdariDry | null | undefined): Partial<DdariFields> & Pick<DdariFields, 'ddari_pnl_usd' | 'ddari_realized_usd' | 'ddari_unrealized_usd' | 'ddari_label'> {
  if (!j) return { ddari_pnl_usd: null, ddari_realized_usd: null, ddari_unrealized_usd: null, ddari_label: j === null ? '따리 DRY 집계 실패' : null };
  const realized = typeof j.realized === 'number' ? j.realized : null;
  const note = typeof j.note === 'string' && j.note ? scrub(j.note, 200) : null;
  return {
    ddari_pnl_usd: typeof j.total === 'number' ? j.total : realized,
    ddari_realized_usd: realized,
    ddari_unrealized_usd: typeof j.unrealized === 'number' ? j.unrealized : null,
    ddari_label: typeof j.label === 'string' ? j.label : null,
    ...(note ? { ddari_ledger_usd: typeof j.ledger_realized === 'number' ? j.ledger_realized : null, ddari_note: note } : {}),
  };
}

/** The python read runs behind the hub's answer (E1: it was a synchronous execFileSync in the request path), cached a minute per day start. */
const ddariCaches = new WeakMap<HubDeps, { ds: number; get: () => Promise<SlowResult<DdariDry>> }>();
async function readDdari(deps: HubDeps, dayStart: string | null): Promise<DdariDry | null | undefined> {
  if (!deps.exec) return undefined;
  const ds = dayStart ? Date.parse(dayStart) / 1000 : 0;
  let c = ddariCaches.get(deps);
  if (!c || c.ds !== ds) {
    const exec = deps.exec;
    const script = join(homedir(), 'ai-msg/scripts/ddari_today_dry.py');
    c = { ds, get: slowCache<DdariDry>(SLOW_CACHE_MS.ops, async () => {
      const out = await exec('/usr/bin/python3', [script, String(ds || 0)], { timeoutMs: 3000 });
      if (out === null) throw new Error('따리 DRY 집계 실패');
      return JSON.parse(out || '{}') as DdariDry;
    }, deps.now, { waitMs: 500 }) };
    ddariCaches.set(deps, c);
  }
  const r = await c.get();
  return r.value ?? (r.pending ? undefined : null);
}

export function mapNexusHome(d: Record<string, unknown>, dash: string, ddari?: DdariDry | null): NexusHome {
  const inbox = isObj(d.inbox) ? d.inbox : {};
  const head = isObj(inbox.head) ? inbox.head : {};
  const funnel = isObj(inbox.funnel) ? inbox.funnel : {};
  const kr = isObj(d.kr) ? d.kr : {};
  const L = isObj(d.listing) ? d.listing : {};
  const M = isObj(d.market) ? d.market : {};
  const btc = isObj(M.btc) ? M.btc : {}, alt = isObj(M.alt) ? M.alt : {}, kimp = isObj(M.kimp) ? M.kimp : {};
  const P = isObj(d.peg) ? d.peg : {};
  const W = isObj(d.wallet) ? d.wallet : {};
  const S = isObj(d.score) ? d.score : {};
  const T = isObj(d.today) ? d.today : {};
  const B = isObj(d.band) ? d.band : {};
  const lateWhat = Array.isArray(d.late) ? strs(d.late, 10) : [];
  const market: NexusHome['market'] = { btc: { v: num(btc.v), px: num(btc.px) }, alt: { v: num(alt.v), n: num(alt.n) }, kimp: { v: num(kimp.v), n: num(kimp.n) }, pulse_age_s: num(M.pulse_age_s), blocked: bool(M.blocked) };
  if (isObj(M.blocked)) market.blocked_n = { upbit: num(M.blocked.upbit), bithumb: num(M.blocked.bithumb) };
  const out: Omit<NexusHome, "summary" | "activity"> = {
    ts: toIso(d.ts) ?? toIso(inbox.ts),
    late: Array.isArray(d.late) ? lateWhat.length > 0 : d.late === true,
    ...(lateWhat.length ? { late_what: lateWhat } : {}),
    head: { armed_n: num(head.armed_n), kill: bool(head.kill), gap_age_s: num(head.gap_age_s), failed_nexus: num(head.failed_nexus), failed_all: num(head.failed_all) },
    actions: take(inbox.actions, NEXUS_LIMITS.actions, (o) => actionOf(o, dash)),
    near: take(inbox.near, NEXUS_LIMITS.near, nearOf),
    funnel: { total: num(funnel.total), route: num(funnel.route), ident: num(funnel.ident), depth: num(funnel.depth), net: num(funnel.net), pass: num(funnel.pass) },
    best_24h: best24Of(inbox.best_24h ?? d.best_24h),
    ops: take(inbox.ops ?? d.ops, NEXUS_LIMITS.ops, (o) => opOf(o, dash)),
    kr: { ok: bool(kr.ok), age_s: num(kr.age_s), fresh: bool(kr.fresh), min_net: num(kr.min_net), best_net: num(kr.best_net), best_sym: str(kr.best_sym, 20) },
    listing: { ok: bool(L.ok), age_s: num(L.age_s), n_seen: num(L.n_seen), upcoming: count(L.upcoming), pending: count(L.pending), recent: take(L.recent, NEXUS_LIMITS.recent, listingOf) },
    market,
    peg: { bank: num(P.bank), upbit_usdt: num(P.upbit_usdt), age_s: num(P.age_s), tprem: num(P.tprem) },
    halts: arr(d.halts).map(haltOf).filter((x): x is string => x !== null).slice(0, NEXUS_LIMITS.halts),
    flows: {
      ok: bool(W.ok), kol_ok: bool(W.kol_ok), kol_age_s: num(W.kol_age_s), persons24: num(W.persons24), usd24: num(W.usd24),
      feed: take(W.feed, NEXUS_LIMITS.feed, flowOf),
      coins: take(W.coins, NEXUS_LIMITS.coins, (c) => { const sym = scrub(c.sym, 20); return sym ? { sym, persons: num(c.persons), usd: num(c.usd) } : null; }),
      deposits_hidden_n: num(W.deposits_hidden_n), deposits_min_usd: num(W.deposits_min_usd),
    },
    score: { ok: bool(S.ok), age_s: num(S.age_s), rows: take(S.rows, NEXUS_LIMITS.score, scoreOf) },
    today: { real: take(T.real, NEXUS_LIMITS.real, (r) => { const sym = scrub(r.sym, 20); return sym ? { t: toIso(r.t), sym, route: scrub(r.route, 40), net1k: num(r.net1k), why: signedPctToBp(scrub(r.why, 200)) } : null; }), armed_n: num(T.armed_n), day_start: toIso(T.day_start) },
    band: { t0: toIso(B.t0), t1: toIso(B.t1), now: toIso(B.now), bin_s: num(B.bin_s), bins: take(B.bins, NEXUS_LIMITS.bins, binOf), bins_age_s: num(B.bins_age_s) },
    tabs: TAB_PATHS.map(([label, path]) => ({ label, href: link(dash, path) })),
  };
  const built = buildActivity(out, dash, ddari);
  return { ...out, summary: built.summary, activity: built.activity };
}


type Probe = { data: unknown; source: HubSource };
/** A probe as the collector sees it: the data (fresh, or the last good answer when the source stopped answering), its source line, and what to tell about it. */
interface CachedProbe extends Probe { stale: boolean; pending: boolean; /** Age of a stale answer in ms (null when fresh or absent). */ staleMs: number | null }
type ProbeCache = () => Promise<SlowResult<Probe>>;
/**
 * One 20 s cache per probe per deps object (the live server has one; tests get a fresh one each). A failed probe is a
 * failure here (so the last good answer survives it, marked stale) rather than a cached "answer"; the first load of a
 * slow source is waited for at most `firstWait`, then reported as 불러오는 중 while it goes on.
 */
const probeCaches = new WeakMap<HubDeps, Record<'engine' | 'home', ProbeCache>>();
function cachedProbe(deps: HubDeps, which: 'engine' | 'home'): Promise<CachedProbe> {
  let c = probeCaches.get(deps);
  if (!c) {
    const make = (name: string, url: string): ProbeCache => slowCache<Probe>(SLOW_CACHE_MS.nexus, async () => {
      const p = await probe(deps, name, url, HUB_TIMEOUTS.nexus);
      if (!p.source.ok) throw new Error(p.source.error ?? '오류');
      return p;
    }, deps.now, { waitMs: HUB_TIMEOUTS.firstWait });
    c = { engine: make('engine /api/status', HUB_URLS.nexus), home: make('dashboard /api/v2/home', HUB_URLS.nexusHome) };
    probeCaches.set(deps, c);
  }
  const name = which === 'engine' ? 'engine /api/status' : 'dashboard /api/v2/home';
  return c[which]().then((r): CachedProbe => {
    if (r.pending) return { data: null, source: { name, ok: false, ms: 0, error: '불러오는 중' }, stale: false, pending: true, staleMs: null };
    if (r.value && !r.stale) return { ...r.value, stale: false, pending: false, staleMs: null };
    const staleMs = r.value && r.at !== null ? Math.max(0, deps.now() - r.at) : null;
    if (r.value && staleMs !== null && staleMs <= STALE_LIMIT_MS.nexus) return { data: r.value.data, source: { name, ok: false, ms: 0, error: `${r.error ?? '오류'} · 이전 값 사용` }, stale: true, pending: false, staleMs };
    return { data: null, source: { name, ok: false, ms: 0, error: r.error ?? '오류' }, stale: false, pending: false, staleMs: null };
  });
}

const fmtAgoMs = (ms: number | null): string => (ms === null ? '잠시' : ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}초` : `${Math.round(ms / 60_000)}분`);

/* ───────── engine (:8080 /api/status) ───────── */

interface EngineView { running: boolean; tag: string; state: HubState; alerts: HubAlert[]; metrics: Record<string, HubMetricValue>; kpis: HubKpi[]; sections: HubSection[]; headline: string; decision: string; lastScan: string | null }

function engineView(data: Record<string, unknown>, now: number): EngineView {
  const running = data.running === true;
  const dry = data.dry_run === true;
  const tag = dry ? 'DRY RUN' : 'LIVE';
  const strategies = isObj(data.strategies) ? Object.entries(data.strategies).filter((e): e is [string, Record<string, unknown>] => isObj(e[1])) : [];
  const enabled = strategies.filter(([, s]) => s.enabled === true).length;
  const live = strategies.filter(([, s]) => s.running === true).length;
  let lastScan: string | null = null;
  let signals = 0, execs = 0, scans = 0;
  for (const [, s] of strategies) {
    lastScan = latestIso(lastScan, engineIso(s.last_scan));
    signals += num(s.signal_count) ?? 0; execs += num(s.execution_count) ?? 0; scans += num(s.scan_count) ?? 0;
  }
  const risk = isObj(data.risk) ? data.risk : {};
  const ks = isObj(risk.kill_switches) ? risk.kill_switches : {};
  const lock = isObj(risk.triple_lock) ? risk.triple_lock : null;
  const alerts: HubAlert[] = [];
  if (!running) alerts.push({ level: 'bad', text: '엔진 정지됨' });
  if (risk.emergency_stop === true) alerts.push({ level: 'bad', text: '비상 정지 활성' });
  if (risk.cooldown_active === true) alerts.push({ level: 'warn', text: '쿨다운 중' });
  const pnlPct = num(risk.daily_pnl_pct), pnlThr = num(ks.daily_pnl_threshold_pct);
  if (pnlPct !== null && pnlThr !== null && pnlThr < 0 && pnlPct <= pnlThr * 0.7) alerts.push({ level: 'warn', text: `일간 손익 ${pctBp(pnlPct)} — 킬스위치 임계 ${pctBp(pnlThr)} 근접` });
  const coll = num(ks.current_collateral_ratio), minColl = num(ks.min_collateral_ratio);
  if (coll !== null && minColl !== null && coll < minColl * 1.3) alerts.push({ level: 'warn', text: `담보 비율 ${fmtNum(coll)} — 최소 ${fmtNum(minColl)} 근접` });
  for (const ex of objs(ks.blocked_exchanges).map(nameOf).concat((Array.isArray(ks.blocked_exchanges) ? ks.blocked_exchanges : []).filter((x): x is string => typeof x === 'string'))) if (ex) alerts.push({ level: 'warn', text: `거래소 차단: ${ex}` });
  const maxFails = num(ks.max_consecutive_fails);
  if (isObj(ks.consecutive_fails)) for (const [k, v] of Object.entries(ks.consecutive_fails)) { const n = num(v); if (n !== null && n > 0) alerts.push({ level: maxFails !== null && n >= maxFails * 0.6 ? 'bad' : 'warn', text: `${k} 연속 실패 ${n}${maxFails !== null ? `/${maxFails}` : ''}` }); }
  // Stalled scans: one alert for all of them (29 strategies made 29 rows before), the names in the hint, the oldest first.
  const stalled: { name: string; last: string }[] = [];
  for (const [name, s] of strategies) {
    if (s.running !== true) continue;
    const last = engineIso(s.last_scan), iv = num(s.scan_interval);
    const cycle = observedCycleMs(name, num(s.scan_count), now);
    if (last && iv && now - Date.parse(last) > Math.max(iv * 3 * 1000, Math.min((cycle ?? 0) * 3, SCAN_STALL_CYCLE_CAP_MS), SCAN_STALL_FLOOR_MS)) stalled.push({ name, last });
  }
  if (stalled.length) {
    stalled.sort((a, b) => Date.parse(a.last) - Date.parse(b.last));
    const names = stalled.map((x) => x.name);
    alerts.push({ level: 'warn', text: stalled.length === 1 ? `${names[0]} 스캔 정체 · ${agoFrom(stalled[0]!.last, now)}` : `스캔 정체 ${stalled.length}개 전략 · 최대 ${agoFrom(stalled[0]!.last, now)}`, hint: stalled.length === 1 ? '전략 표에서 마지막 스캔 확인' : `${names.slice(0, 6).join(', ')}${names.length > 6 ? ` 외 ${names.length - 6}` : ''}` });
  }
  const state: HubState = !running || risk.emergency_stop === true ? 'down' : alerts.some((a) => a.level !== 'info') ? 'warn' : 'ok';
  const exchanges = (Array.isArray(data.exchanges) ? data.exchanges : []).map(nameOf).filter((x): x is string => x !== null);
  const chains = (Array.isArray(data.chains) ? data.chains : []).map(nameOf).filter((x): x is string => x !== null);
  const metrics: Record<string, HubMetricValue> = { '전략': `${live}/${enabled || strategies.length}`, '거래소': Array.isArray(data.exchanges) ? data.exchanges.length : null };
  const pos = num(risk.open_positions); if (pos !== null) metrics['열린 포지션'] = pos;
  const exp = num(risk.total_exposure_usd); if (exp !== null) metrics['노출'] = fmtUsd(exp);
  const pnl = num(risk.daily_pnl); if (pnl !== null) metrics['일간 손익'] = fmtUsd(pnl);

  const headline = `${tag} · 전략 ${strategies.length}개 중 실행 ${live} · 신호 ${fmtInt(signals)} · 체결 ${fmtInt(execs)}`;
  const decision = !running ? '엔진 정지 — 재시작 여부 결정' : lock ? (lock.live_ready === true ? '라이브 준비됨 — 확인 필요' : `라이브 차단: ${scrub(lock.blocker, 80) || '조건 미충족'}`) : '모니터링 — 조치 없음';
  const kpis: HubKpi[] = [
    kpi('전략 실행', `${live}/${strategies.length}`, { status: stalled.length ? 'warn' : live ? 'ok' : 'info', hint: stalled.length ? `스캔 정체 ${stalled.length}` : `활성 ${enabled}` }),
    kpi('일간 손익', pnl === null ? '—' : fmtUsd(pnl), { status: pnl === null ? 'info' : pnl < 0 ? 'warn' : 'ok', ...(pnlPct !== null ? { hint: pctBp(pnlPct) } : {}) }),
    kpi('노출', exp === null ? '—' : fmtUsd(exp), { ...(num(risk.current_capital) !== null ? { hint: `자본 ${fmtUsd(num(risk.current_capital)!)}` } : {}) }),
    kpi('열린 포지션', pos === null ? '—' : String(pos), { status: 'info' }),
    kpi('담보 비율', coll === null ? '—' : fmtNum(coll), { ...(minColl !== null ? { hint: `최소 ${fmtNum(minColl)}`, status: coll !== null && coll < minColl * 1.3 ? 'warn' : 'ok' } : {}) }),
    kpi('신호 / 체결', `${fmtInt(signals)} / ${fmtInt(execs)}`, { hint: `스캔 ${fmtInt(scans)}` }),
    kpi('거래소 · 체인', `${exchanges.length} · ${chains.length}`),
  ];
  const stratRows = strategies.map(([name, s]) => [STRAT_KO[name] ?? name, s.enabled === true ? '예' : '아니오', s.running === true ? '실행' : '중지', fmtInt(num(s.scan_count) ?? 0), fmtInt(num(s.signal_count) ?? 0), fmtInt(num(s.execution_count) ?? 0), engineIso(s.last_scan) ? agoFrom(engineIso(s.last_scan), now) : '—', String(num(s.open_positions) ?? 0)]);
  stratRows.sort((a, b) => (a[2] === b[2] ? 0 : a[2] === '실행' ? -1 : 1));
  const riskRows: [string, string][] = [['비상 정지', risk.emergency_stop === true ? '활성' : '아니오'], ['쿨다운', risk.cooldown_active === true ? '진행 중' : '아니오'], ['일간 손익 임계', pctBp(pnlThr)], ['최소 담보 비율', minColl === null ? '—' : fmtNum(minColl)], ['최대 연속 실패', maxFails === null ? '—' : String(maxFails)], ['손실 계수', num(risk.loss_factor) === null ? '—' : fmtNum(num(risk.loss_factor)!)]];
  if (lock) riskRows.push(['트리플 락', `ENABLED=${scrub(lock.ENABLED, 10) || '?'} · DRY_RUN=${scrub(lock.DRY_RUN, 10) || '?'} · LIVE_CONFIRM=${scrub(lock.LIVE_CONFIRM, 10) || '?'}`]);
  const sections: HubSection[] = [
    sec.table('전략', ['전략', '활성', '실행', '스캔', '신호', '체결', '마지막 스캔', '포지션'], stratRows, { num: [3, 4, 5, 7], note: `실행 ${live} · 활성 ${enabled} · 전체 ${strategies.length} · 스캔 시각은 시간대 없이 와서 고치기 전엔 9시간 전으로 보였음` }),
    sec.kv('리스크 · 킬스위치', riskRows),
    sec.kv('거래소 · 체인', [['거래소', exchanges.join(', ') || '—'], ['체인', chains.join(', ') || '—']]),
  ];
  return { running, tag, state, alerts, metrics, kpis, sections, headline, decision, lastScan };
}


/** Plain Korean names for engine strategy ids (tickers stay as-is). */
export const STRAT_KO: Record<string, string> = {
  futures_spread: '선물 가격차',
  depeg_monitor: '페그 이탈 감시',
  defi_yield: '예치 수익 감시',
  pump_monitor: '급등 감시',
  cex_spread: '거래소 사이 가격차',
  spot_fut_divergence: '현물과 선물 차이',
  dwf_setup: '세력 자리',
  liquidity_withdrawal: '유동성 빼기',
  donato_watcher: '도네이토 감시',
  top_short_distribution: '공매도 상위 분산',
  dwf_mass_dump: '세력 대량 매도',
  flash_crash: '급락',
  listing_shadow: '상장 그림자',
  kimchi_premium: '김치 프리미엄',
  prediction_arb: '예측시장 가격차',
  listing_arb: '상장 가격차',
  notice_sniper: '공지 포착',
  funding_arb: '자금비용 가격차',
  intra_exchange: '같은 거래소 안 가격차',
  stale_orderbook: '낡은 호가',
  ol_divergence: '미결제약정 괴리',
  oi_divergence: '미결제약정 괴리',
  mm_footprint: '호가 조작 흔적',
  korean_spot_perp_arb: '국내 현물·선물 가격차',
  bybit_index_rebalance: '바이빗 지수 재조정',
  dex_cex_arb: '개인과 중앙 거래소 가격차',
  bridge_arb: '다리 이동 가격차',
  mev_hunter: '끼어들기 포착',
  liquidation_hunter: '청산 포착',
  kr_gap: '국내 거래소 사이 가격차',
};

function readJsonFile(path: string): unknown | null {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function latestPhase(phases: unknown): string {
  if (!Array.isArray(phases)) return '';
  let last = '';
  for (const p of phases) {
    if (!isObj(p) || p.found !== true) continue;
    const lab = scrub(p.label, 20);
    if (lab) last = lab;
  }
  return last;
}

function whyOf(v: unknown): string {
  if (typeof v === 'string') return scrub(v, 200);
  if (Array.isArray(v)) return v.map((x) => scrub(x, 80)).filter(Boolean).join(' · ');
  return '';
}

/** `2026-11-09 06:00[:06]` written in Seoul time → ISO; epoch seconds → ISO; anything else → null. */
export function kstIso(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 1e9) return new Date(v * 1000).toISOString();
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v.trim());
  if (!m) return null;
  const t = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]! - 9, +m[5]!, +(m[6] ?? 0));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
/** A channel post link is passed through only when it is a plain https://t.me/… URL. */
const tmeUrl = (v: unknown): string | null => (typeof v === 'string' && /^https:\/\/t\.me\/[A-Za-z0-9_]+\/\d+$/.test(v) ? v : null);

/**
 * The coin-view sources, mapped from the three read-only files (pure: callers pass the parsed JSON). The coin view in
 * the UI merges these per ticker; this side only labels each source's own time so the UI can print freshness.
 */
export function panelCoinSources(sfRaw: unknown, topRaw: unknown, revRaw: unknown): Pick<NexusPanel, 'crimeDriving' | 'crimeWaiting' | 'signalFirst' | 'small' | 'book' | 'asof'> {
  const sf = isObj(sfRaw) ? sfRaw : {};
  const top = isObj(topRaw) ? topRaw : {};
  const rev = isObj(revRaw) ? revRaw : {};
  const stageOf: Record<string, string> = {};
  const book: NexusPanelBookCoin[] = [];
  for (const c of objs(rev.coins)) {
    const sym = scrub(c.symbol ?? c.sym, 20);
    if (!sym) continue;
    const stage = latestPhase(c.phases);
    stageOf[sym] = stage;
    if (book.length < 30) book.push({ sym, stage, direction: scrub(c.drive_direction, 20) });
  }
  const coinOf = (o: Record<string, unknown>, fallbackStage: string) => {
    const sym = scrub(o.sym, 20);
    if (!sym) return null;
    return {
      sym, px: num(o.px_now ?? o.px), ret1h: num(o.ret_1h), ret24h: num(o.ret_24h),
      stage: stageOf[sym] || fallbackStage,
      target1: num(o.target1), target2: num(o.target2), invalid: num(o.invalid_below ?? o.invalid),
      why: whyOf(o.reason ?? o.why),
      channelAt: kstIso(o.channel_kst), channelUrl: tmeUrl(o.channel_url), channelN: num(o.channel_n),
    };
  };
  const crimeDriving = take(sf.driving, 20, (o) => coinOf(o, '운전 중'));
  const crimeWaiting = take(sf.standby, 20, (o) => coinOf(o, '대기'));
  const signalFirst = take(sf.candidates, 20, (o) => {
    const sym = scrub(o.sym, 20);
    if (!sym) return null;
    return { sym, label: scrub(o.act_label, 40) || '신호', ret1h: num(o.ret_1h), ret24h: num(o.ret_24h), why: whyOf(o.reasons ?? o.reason), firstOnAt: kstIso(o.first_on_kst) ?? kstIso(o.first_on_ts), kinds: strs(o.kind_labels, 6) };
  });
  const small = take(top.strong, 12, (o) => {
    const sym = scrub(o.sym, 20);
    if (!sym) return null;
    const last = isObj(o.last_signal) ? o.last_signal : {};
    return { sym, stage: scrub(o.stage, 40), card: scrub(o.card, 240), ret1h: num(o.ret_1h), ret24h: num(o.ret_24h), px: num(o.px), score: num(o.score), band: scrub(o.band, 20), lastSignalAt: kstIso(last.ts) };
  });
  const asof: NexusPanelAsof = { signalFirst: kstIso(sf.ts_kst) ?? kstIso(sf.ts), board: kstIso(sf.board_kst), small: kstIso(top.ts_kst) ?? kstIso(top.ts), book: kstIso(rev.asof_kst) };
  return { crimeDriving, crimeWaiting, signalFirst, small, book, asof };
}

/** Fill first-screen cards from local read-only files + the engine payload. Missing files just leave lists empty. */
export function attachNexusPanel(home: NexusHome, engine: Record<string, unknown> | null, now: number): NexusHome {
  const root = homedir();
  const sfRaw = readJsonFile(join(root, '.local/state/signal_first.json'));
  const gradesRaw = readJsonFile(join(root, 'arbitrage-nexus/config/gap_verify_grades.json'));
  const grades = isObj(gradesRaw) ? gradesRaw : {};
  const topRaw = readJsonFile(join(root, '.local/state/smallcap_watch/top.json'));
  const revRaw = readJsonFile(join(root, 'jobs/crime-reverse-20261106/reverse_book.json'));
  const coins = panelCoinSources(sfRaw, topRaw, revRaw);

  const opps = take(grades.families, 20, (o) => {
    if (scrub(o.grade, 20) !== '검증됨') return null;
    const name = scrub(o.name, 80);
    if (!name) return null;
    return { name, hit_pct: num(o.hit_pct), med_usd_1k: num(o.med_usd_per_1k), n: num(o.n_scored), verdict: scrub(o.grade, 20) };
  });

  const lab: NexusPanel['lab'] = [];
  const labPath = join(root, '.local/state/lab_entry_zones.jsonl');
  try {
    const lines = readFileSync(labPath, 'utf8').split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      let o: Record<string, unknown>;
      try { o = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      if (!isObj(o)) continue;
      const until = scrub(o.valid_until_kst, 40);
      if (until && Date.parse(until) < now) continue;
      const mode = String(o.mode ?? 'paper');
      if (mode && mode !== 'paper' && mode !== '모의') continue;
      let sym = scrub(o.base, 20) || scrub(o.symbol, 20);
      if (sym.endsWith('USDT')) sym = sym.slice(0, -4);
      if (!sym) continue;
      if (lab.length < 8) {
        const lo = scrub(o.entry_lo, 24), hi = scrub(o.entry_hi, 24);
        const sideRaw = scrub(o.side_ko, 20) || scrub(o.side, 20);
        const venueRaw = scrub(o.venue_ko, 40) || scrub(o.venue, 40);
        const side = sideRaw === 'long' || sideRaw === 'buy' ? '사기' : sideRaw === 'short' || sideRaw === 'sell' ? '팔기' : sideRaw || '사기';
        const venueKo: Record<string, string> = { binance_usdm: '바이낸스 선물', binance: '바이낸스', bybit: '바이빗', bybit_linear: '바이빗 선물', okx: 'OKX', gate: '게이트', bitget: '비트겟' };
        const venue = venueKo[venueRaw] ?? venueRaw;
        lab.push({
          sym, side, venue,
          entry: lo && hi ? `${lo}~${hi}` : lo || hi,
          stop: scrub(o.stop, 24), tp: [scrub(o.tp1, 24), scrub(o.tp2, 24)].filter(Boolean).join(' / '),
          until, note: scrub(o.rationale, 160),
        });
      }
    }
  } catch { /* no lab file */ }

  let labN = lab.length;
  try { labN = readFileSync(labPath, 'utf8').split('\n').filter((l) => l.trim()).length; } catch { /* keep */ }

  const dry = engine ? engine.dry_run === true : true;
  const running = engine ? engine.running === true : false;
  const strats = engine && isObj(engine.strategies) ? Object.entries(engine.strategies).filter((e): e is [string, Record<string, unknown>] => isObj(e[1])) : [];
  const strategies = strats.map(([id, s]) => {
    const last = engineIso(s.last_scan);
    const naive = toIso(s.last_scan);
    const staleLook = !!(last && naive && Math.abs(Date.parse(last) - Date.parse(naive)) > 6 * 3600_000);
    return {
      id, name: STRAT_KO[id] ?? id, running: s.running === true,
      lastAgo: last ? agoFrom(last, now) : '—', staleLook,
      signals: num(s.signal_count) ?? 0, execs: num(s.execution_count) ?? 0,
    };
  });
  strategies.sort((a, b) => Number(b.running) - Number(a.running));

  const panel: NexusPanel = {
    engineMode: dry ? '모의 실행' : '실거래',
    engineNote: !engine ? '엔진 응답 없음' : running ? '돌아가고 있음' : '엔진 정지',
    scanNote: strategies.some((s) => s.staleLook)
      ? '스캔 시각에 시간대 표시가 없어 예전에는 9시간 전으로 보였음. 스캐너는 멈추지 않았고, 지금은 세계시로 읽어 고쳤음.'
      : '스캔은 최근 값이 들어와 있음.',
    ...coins, opps,
    oppsAsof: scrub(grades.asof_kst, 40) || null,
    lab, labN, strategies,
  };
  return { ...home, panel };
}


/* ───────── the mode ───────── */

/** What the home adds to the page: alerts and two KPIs (`rows` = the one-line 요약 kept for the metrics/tests). */
function homeView(h: NexusHome, now: number): { alerts: HubAlert[]; rows: [string, string][]; kpis: HubKpi[]; nBad: number; firstBad: string | null } {
  const alerts: HubAlert[] = [];
  const bad = h.actions.filter((a) => a.tone === 'bad');
  const fix = h.actions.filter((a) => a.fold === 'fix');
  if (h.late) alerts.push({ level: 'warn', text: `대시보드 자료 지연${h.late_what?.length ? ` · ${h.late_what.join(', ')}` : ''}` });
  if (h.head.kill === true) alerts.push({ level: 'bad', text: 'KILL 스위치 활성' });
  if (h.head.failed_nexus !== null && h.head.failed_nexus > 0) alerts.push({ level: 'warn', text: `NEXUS 유닛 실패 ${h.head.failed_nexus}`, hint: h.head.failed_all !== null ? `서버 전체 실패 ${h.head.failed_all}개 중 NEXUS 것만 셈 — 나머지는 지난 빌드·데스크톱 유닛` : '대시보드 운영 메모 확인' });
  if (h.kr.ok === false) alerts.push({ level: 'warn', text: '국내갭 자료 못 읽음' });
  else if (h.kr.fresh === false) alerts.push({ level: 'warn', text: `국내갭 자료 낡음${h.kr.age_s !== null ? ` · ${Math.round(h.kr.age_s / 60)}분 전` : ''}` });
  // 유닛 실패는 바로 위 줄이 이미 센다 — 여기서는 그 밖의 고장(깨진 알람 등)만.
  const badOther = bad.filter((a) => !(a.source === 'ops' && /실패/.test(a.title)));
  if (badOther.length) alerts.push({ level: 'warn', text: `할 일 고장·알람 ${badOther.length}건`, hint: badOther[0]!.title });
  if (h.flows.ok === false) alerts.push({ level: 'warn', text: '지갑 원천 못 읽음' });
  if (h.score.ok === false) alerts.push({ level: 'warn', text: '신호 성적표 못 읽음' });
  const best = h.kr.best_net !== null ? `${pctBp(h.kr.best_net)}${h.kr.best_sym ? ` ${h.kr.best_sym}` : ''}` : '—';
  const rows: [string, string][] = [
    ['자료 시각', h.ts ? `${fmtKst(h.ts)} · ${agoFrom(h.ts, now)}` : '—'],
    ['할 일', `${h.actions.length}건${bad.length ? ` · 고장·알람 ${bad.length}` : ''}${fix.length ? ` · 고칠 것 ${fix.length}` : ''}`],
    ['국내갭 최고', `${best}${h.kr.age_s !== null ? ` · ${Math.round(h.kr.age_s)}초 전` : ''}${h.kr.min_net !== null ? ` (실행 기준 ${pctBp(h.kr.min_net, false)})` : ''}`],
    ['24h 최고', h.best_24h ?? '—'],
    ['KOL 24h', h.flows.persons24 !== null ? `${h.flows.persons24}명${h.flows.usd24 !== null ? ` · ${fmtUsd(h.flows.usd24)}` : ''}` : '—'],
    ['상장 공지', `${h.listing.n_seen !== null ? `${fmtInt(h.listing.n_seen)}건 감시` : '—'} · 예정 ${h.listing.upcoming ?? 0} · 미정 ${h.listing.pending ?? 0}`],
    ['무장 · 유닛 실패', `${h.head.armed_n ?? '—'} · ${h.head.failed_nexus ?? '—'}${h.head.failed_all !== null ? `/${h.head.failed_all}` : ''}`],
  ];
  const kpis: HubKpi[] = [
    kpi('할 일', String(h.actions.length), { status: bad.length ? 'warn' : 'info', hint: bad.length ? `고장·알람 ${bad.length}` : fix.length ? `고칠 것 ${fix.length}` : '카드' }),
    kpi('국내갭 최고', best, { status: h.kr.fresh === false ? 'warn' : 'info', ...(h.kr.min_net !== null ? { hint: `실행 기준 ${pctBp(h.kr.min_net, false)}` } : {}) }),
  ];
  return { alerts, rows, kpis, nBad: bad.length, firstBad: bad[0]?.title ?? null };
}

/** 오늘 볼 것 3개: the ban marker and the 라이브 준비 checklist are read here (small local files, read-only). */
const LIVE_READY = join(homedir(), 'wiki', 'goals', 'nexus-live-ready.md');
function withLook(h: NexusHome, now: number): NexusHome {
  let checklist: string | null = null;
  try { checklist = readFileSync(LIVE_READY, 'utf8'); } catch { checklist = null; }
  const look = nexusLook(h, { now, ban: readJsonFile(join(homedir(), '.local/state/smallcap_watch/ban.json')), checklist, checklistFile: '~/wiki/goals/nexus-live-ready.md' });
  return { ...h, look };
}

export async function collectNexus(deps: HubDeps): Promise<HubMode> {
  // Links point at the dashboard screens living natively inside the NEXUS mode (`/?hub=nexus&nx=…`); `deps.links.nexus` keeps an origin override for tests.
  const dash = deps.links?.nexus ? deps.links.nexus.replace(/\/+$/, '') : NEXUS_NATIVE;
  const links: HubLink[] = [{ label: '대시보드', href: link(dash, '/'), embed: true }];
  const [eng, home] = await Promise.all([cachedProbe(deps, 'engine'), cachedProbe(deps, 'home')]);
  const sources: HubSource[] = [eng.source, home.source];
  const nexus = isObj(home.data) ? withLook(attachNexusPanel(mapNexusHome(home.data, dash), isObj(eng.data) ? eng.data : null, deps.now()), deps.now()) : undefined;
  if (nexus) {
    const ddari = await readDdari(deps, nexus.today.day_start);
    if (ddari !== undefined) {
      const rest = Object.fromEntries(Object.entries(nexus.summary).filter(([k]) => !(DDARI_KEYS as readonly string[]).includes(k)));
      nexus.summary = { ...(rest as unknown as NexusSummary), ...ddariSummary(ddari) };
    }
  }
  // 홈 7일 차트(검증된 신호 채점 · 따리 모의 손익, 정정 반영) — 원장 둘을 읽기만, 1분 캐시. 실패해도 홈은 그대로.
  if (nexus) nexus.week = await readNexusWeek(deps.now(), readJsonFile(join(homedir(), 'arbitrage-nexus/config/gap_verify_grades.json'))).catch(() => null);
  if (!isObj(eng.data) && !nexus) {
    if (eng.pending || home.pending) {
      const m = downMode('nexus', 'NEXUS', { ...eng.source, error: '불러오는 중' }, links);
      return { ...m, state: 'unknown', sources, alerts: [{ level: 'info', text: '엔진·대시보드 첫 응답을 기다리는 중 (4초+)', hint: '다음 갱신(15초)에 반영' }], page: page('엔진 불러오는 중…', '첫 응답이 느립니다 — 다음 갱신에 반영', [], [sec.raw('대시보드', link(dash, '/'), { note: 'MSG 안에서 열림 · 읽기 전용', open: true, embed: true })]) };
    }
    const m = downMode('nexus', 'NEXUS', eng.source, links); m.sources = sources; m.alerts.push({ level: 'warn', text: '대시보드 응답 없음' }); return m;
  }
  const now = deps.now();
  const E = isObj(eng.data) ? engineView(eng.data, now) : null;
  const H = nexus ? homeView(nexus, now) : null;

  const engineMissing: HubAlert = eng.pending ? { level: 'info', text: '엔진 첫 응답을 기다리는 중 (4초+)', hint: '다음 갱신(15초)에 반영' } : { level: 'bad', text: `엔진 응답 없음 · ${eng.source.error ?? '오류'}` };
  const alerts: HubAlert[] = [
    ...(E?.alerts ?? [engineMissing]),
    ...(E && eng.stale ? [{ level: 'info' as const, text: `엔진 응답 지연 · ${fmtAgoMs(eng.staleMs)} 전 값 표시`, hint: `${HUB_TIMEOUTS.nexus / 1000}초 안에 답이 없었음 (${eng.source.error ?? '오류'}) — 엔진이 바쁘면 다음 갱신에 반영` }] : []),
    ...(H?.alerts ?? [home.pending ? { level: 'info' as const, text: '대시보드 첫 응답을 기다리는 중' } : { level: 'warn' as const, text: '대시보드 응답 없음' }]),
    ...(H && home.stale ? [{ level: 'info' as const, text: `대시보드 응답 지연 · ${fmtAgoMs(home.staleMs)} 전 값 표시` }] : []),
  ];
  const state: HubState = !E ? (eng.pending ? 'unknown' : 'down') : E.state === 'down' ? 'down' : alerts.some((a) => a.level !== 'info') ? 'warn' : 'ok';
  const headline = E ? `${E.headline}${nexus ? ` · 할 일 ${nexus.actions.length}` : ''}` : `${eng.pending ? '엔진 불러오는 중…' : '엔진 응답 없음'} · 할 일 ${nexus!.actions.length} · 국내갭 최고 ${nexus!.kr.best_net !== null ? pctBp(nexus!.kr.best_net) : '—'}`;
  const decision = !E ? (eng.pending ? '첫 응답이 느립니다 — 다음 갱신에 반영' : '엔진 응답 없음 — 서비스 가동 여부 확인') : E.running && H && H.nBad ? `할 일 고장·알람 ${H.nBad}건 확인${sayOrNull(H.firstBad) ? ` — ${sayOrNull(H.firstBad)}` : ''}` : E.decision;
  // With the home shown (NexusHome), the KPI row stays short: the home's two, then the engine's four that the home does not say.
  const pick = (labels: string[]): HubKpi[] => labels.map((l) => E?.kpis.find((k) => k.label === l)).filter((k): k is HubKpi => !!k);
  const kpis: HubKpi[] = H ? [...H.kpis, ...pick(['전략 실행', '신호 / 체결', '일간 손익', '열린 포지션'])] : (E?.kpis.slice(0, 6) ?? []);
  // No 요약 kv: the home already says all of it (할 일, 국내갭, 24h, KOL, 상장, 유닛). Without the home, the engine page stands alone.
  // No 원본 대시보드 frame here: NexusHome opens every dashboard page inside the tab itself.
  const sections: HubSection[] = [...(E?.sections ?? [])];
  const metrics: Record<string, HubMetricValue> = { ...(E?.metrics ?? {}), ...(nexus ? { '할 일': nexus.actions.length } : {}) };
  return {
    id: 'nexus', name: 'NEXUS', state, lastActivity: E?.lastScan ?? nexus?.ts ?? new Date(now).toISOString(), metrics, alerts: sortAlerts(alerts), links, sources,
    ...(E ? { tag: E.tag } : {}), page: page(headline, decision, kpis, sections), ...(nexus ? { nexus } : {}),
  };
}
