/**
 * 타점 「실시간 제안」 service. One rotation over the whole 크라임 감시 universe (every symbol equal — no core list first),
 * a chunk per tick, through the egress pool (public GETs only; a rate-limit answer backs the whole service off, like the
 * 4h scanner). Per tick: 1) one premiumIndex (all symbols: price + funding) 2) advance the open proposals on their closed
 * 5m bars and close / score / post-mortem them 3) scan the next chunk of the universe: 5m klines (taker-buy volume = flow),
 * OI only when a breakout needs it, depth only for a fresh proposal (context line). It never opens a stream for the whole
 * universe, never sends an order, and never touches the ledger or the paper book. Rule version = the registry's current
 * one at generation; a live proposal keeps that version to its end.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FailReason, ImprovementCard, PropSummary, Proposal, ProposalsResponse, RuleParams, VersionRegistry, VersionStat } from '../../../shared/proposal-types';
import { backoffUntil, isRateLimited } from '../entryPlan';
import { depthNote, type Level } from './depth';
import { advance, estimateFunding, expireByClock, freeze, isOpen, summarize } from './lifecycle';
import { postmortem, type ExitView } from './postmortem';
import { BAR_MS, flowShare, generate } from './rules';
import { createProposalStore, currentVersion, type LiveState, type ProposalStore } from './store';
import type { Bar5 } from '../../../shared/proposal-types';
import { allowProposal } from '../signalPolicy';
import { OI_HIST_LIMIT, oiSnapshot } from './oiSnapshot';
import type { OiAtProposal } from '../../../shared/proposal-types';

export const TICK_MS = 60_000;
export const SCAN_PER_TICK = 60;
export const ADVANCE_PER_TICK = 20;
export const MAX_ACTIVE = 80;
/** 봉을 받지 못해도 이만큼 지나면 시계로 만료(거래 정지·상장 폐지 종목이 영영 열려 있지 않게). */
export const CLOCK_GRACE_MS = 6 * 3_600_000;
export const RECENT_KEEP = 60;
const FAPI = 'https://fapi.binance.com';
const COIN_RE = /^[A-Z0-9]{2,20}$/;
const kstNow = (ms: number): string => `${new Date(ms + 9 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')} KST`;

export interface ProposalDeps {
  stateDir: string; fetchJson: (url: string, timeoutMs: number) => Promise<unknown>; now?: () => number;
  /** The crime-watch universe file the 4h scanner persists (`entry-universe.json`): read only. */ universeFile?: string;
}
export interface ProposalService { start(): void; stop(): void; tick(): Promise<void>; snapshot(): Promise<ProposalsResponse> }

export function parseKlines(raw: unknown, now: number): Bar5[] {
  if (!Array.isArray(raw)) return [];
  const out: Bar5[] = [];
  for (const k of raw as unknown[][]) {
    const t = Number(k[0]);
    if (!(t + BAR_MS <= now)) continue; // the open bar is not a signal
    const quote = Number(k[7]), buy = Number(k[10]);
    out.push({ t, o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), buy: Number.isFinite(buy) ? buy : null, sell: Number.isFinite(buy) && Number.isFinite(quote) ? Math.max(0, quote - buy) : null, oi: null });
  }
  return out;
}
const oiChgOf = (raw: unknown, n: number): number | null => {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const a = Number((raw[Math.max(0, raw.length - 1 - n)] as { sumOpenInterestValue?: string }).sumOpenInterestValue), b = Number((raw[raw.length - 1] as { sumOpenInterestValue?: string }).sumOpenInterestValue);
  return a > 0 && b > 0 ? b / a - 1 : null;
};

/** The absolute gate recorded on a seed (backtest) or adopt (promotion) trial line; null when the line carries none. */
export const gateOf = (t: { data?: Record<string, unknown> } | undefined): boolean | null => {
  const d = t?.data as { pass?: unknown; gate?: { pass?: unknown } } | undefined;
  const v = typeof d?.pass === 'boolean' ? d.pass : d?.gate?.pass;
  return typeof v === 'boolean' ? v : null;
};

/** Stats the card and the response show, from every closed record (the log, newest last). */
export function buildStats(closed: readonly Proposal[]): { summary: PropSummary; byVersion: VersionStat[]; topFails: FailReason[] } {
  const vers = [...new Set(closed.map((p) => p.ver))].sort((a, b) => b - a);
  const byVersion = vers.map((ver) => {
    const mine = closed.filter((p) => p.ver === ver);
    return { ver, ...summarize(mine), open: 0, unfired: mine.filter((p) => !p.result).length };
  });
  const tags = new Map<string, number>();
  for (const p of closed) if (p.post && (p.post.verdict === 'loss' || p.post.verdict === 'noreach')) for (const t of p.post.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
  return { summary: summarize(closed), byVersion, topFails: [...tags].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count).slice(0, 5) };
}

export function createProposalService(deps: ProposalDeps): ProposalService {
  const now = deps.now ?? Date.now;
  const store: ProposalStore = createProposalStore(path.join(deps.stateDir, 'entry-proposals'));
  const uniFile = deps.universeFile ?? path.join(deps.stateDir, 'entry-universe.json');
  let live: LiveState = { active: [], recent: [], cool: {}, cursor: 0 };
  let reg: VersionRegistry | null = null, regMtime = 0, closedAll: Proposal[] = [], universe: string[] = [];
  let loaded: Promise<void> | null = null, timer: ReturnType<typeof setInterval> | null = null, busy = false;
  let lastAt: number | null = null, lastError: string | null = null, pausedUntil = 0, fails = 0, scanned = 0, lastUniAt = 0;
  const prices = new Map<string, number>(), funding = new Map<string, number>();
  const fundingSeen = new Map<string, { rate: number; at: number }>(); // only a real, finite premiumIndex rate (the map above falls back to 0)

  const load = () => (loaded ??= (async () => {
    live = await store.loadLive();
    reg = await store.loadVersions(now()); regMtime = await store.versionsMtime();
    closedAll = (await store.events<{ type: string; p: Proposal }>()).filter((e) => e.type === 'closed').map((e) => e.p);
  })());
  const refreshVersions = async () => { const m = await store.versionsMtime(); if (m !== regMtime) { reg = await store.loadVersions(now()); regMtime = m; } };
  const refreshUniverse = async () => {
    if (now() - lastUniAt < 600_000 && universe.length) return;
    lastUniAt = now();
    try {
      const u = JSON.parse(await readFile(uniFile, 'utf8')) as { symbols?: unknown[] };
      const syms = (u.symbols ?? []).filter((x): x is string => typeof x === 'string' && COIN_RE.test(x));
      if (syms.length) universe = [...new Set(syms)].sort();
    } catch { /* keep the last list */ }
  };
  const paused = () => now() < pausedUntil;
  const fail = (where: string, e: unknown): boolean => {
    const msg = e instanceof Error ? e.message : String(e);
    lastError = `${where}${msg}`;
    if (!isRateLimited(msg)) return false;
    fails += 1; pausedUntil = backoffUntil(now(), fails, msg);
    return true;
  };
  const get = (p: string) => deps.fetchJson(`${FAPI}${p}`, 15_000);
  const klines = async (sym: string, limit: number) => parseKlines(await get(`/fapi/v1/klines?symbol=${sym}USDT&interval=5m&limit=${limit}`), now());

  /** OI + funding as of this moment for a fresh proposal: one public GET; a failure stores null + reason (the proposal is kept). */
  async function oiAtProposal(sym: string): Promise<OiAtProposal> {
    const t = now(), fs = fundingSeen.get(sym);
    const base = { now: t, funding: fs ? fs.rate : null, fundingAt: fs ? fs.at : null };
    if (paused()) return oiSnapshot(null, { ...base, error: 'rate limit 대기 중' });
    try { return oiSnapshot(await get(`/futures/data/openInterestHist?symbol=${sym}USDT&period=5m&limit=${OI_HIST_LIMIT}`), base); }
    catch (e) { fail(`${sym} OI(제안 시점): `, e); return oiSnapshot(null, { ...base, error: e instanceof Error ? e.message : String(e) }); }
  }

  async function exitView(p: Proposal, bars: readonly Bar5[]): Promise<ExitView> {
    const flow = bars.length >= 6 ? flowShare(bars, bars.length - 1, 6) : null;
    let oiChg: number | null = null;
    if (p.result && !paused()) {
      try { const n = Math.max(1, Math.min(60, p.result.holdBars || 1)); oiChg = oiChgOf(await get(`/futures/data/openInterestHist?symbol=${p.sym}USDT&period=5m&limit=${n + 1}`), n); } catch (e) { fail(`${p.sym} OI: `, e); }
    }
    return { flow, oiChg, wallGone: null };
  }
  const retire = async (p: Proposal, bars: readonly Bar5[]) => {
    p.post = postmortem(p, await exitView(p, bars));
    live.active = live.active.filter((x) => x.id !== p.id);
    live.recent = [p, ...live.recent].slice(0, RECENT_KEEP);
    live.cool[`${p.sym}:${p.dir}`] = p.statusAt;
    closedAll.push(p);
    await store.appendEvent('closed', p, now());
  };

  async function advanceOpen() {
    // 가장 오래 봉을 못 본 종목부터 ADVANCE_PER_TICK 개. 예전에는 매 틱 같은 앞쪽 20종목만 봐서, 나머지 종목의 제안은
    // 봉을 한 번도 보지 못한 채 시계로 「만료」 처리됐다 — 스탑을 뚫은 제안도 손절(실패)이 아니라 만료로 찍혔다.
    const oldest = new Map<string, number>();
    for (const p of live.active) oldest.set(p.sym, Math.min(oldest.get(p.sym) ?? Infinity, p.checkedTo));
    const syms = [...oldest].sort((a, b) => a[1] - b[1]).slice(0, ADVANCE_PER_TICK).map(([s]) => s);
    for (const sym of syms) {
      if (paused()) break;
      try {
        // 마지막으로 본 봉 이후를 모두 받는다(최소 40개, 최대 1000개 = 약 83시간)
        const gap = Math.ceil((now() - (oldest.get(sym) ?? now())) / BAR_MS) + 2;
        const bars = await klines(sym, Math.min(1000, Math.max(40, gap)));
        for (const p of live.active.filter((x) => x.sym === sym)) {
          const wasFired = p.firedAt !== null;
          advance(p, bars, estimateFunding(funding.get(p.sym) ?? p.fundingRate));
          if (!wasFired && p.firedAt !== null) await store.appendEvent('fired', p, now());
          if (!isOpen(p)) await retire(p, bars);
        }
      } catch (e) { if (fail(`${sym}: `, e)) break; }
    }
    // 시계 만료는 만료 시각까지 봉을 다 본 기록, 또는 봉을 CLOCK_GRACE_MS 넘게 못 받은 종목(거래 정지 등)에만
    for (const p of live.active.filter((x) => x.status === 'pending')) {
      if (p.checkedTo >= p.expiresAt || now() - p.expiresAt > CLOCK_GRACE_MS) expireByClock(p, now());
    }
    for (const p of live.active.filter((x) => x.status === 'expired')) await retire(p, []);
  }

  async function scanChunk() {
    if (!universe.length || !reg) return;
    const v = currentVersion(reg), params: RuleParams = v.params;
    const n = universe.length, take = Math.min(SCAN_PER_TICK, n);
    const start = live.cursor % n;
    const batch = Array.from({ length: take }, (_, k) => universe[(start + k) % n]!);
    let done = 0;
    for (const sym of batch) {
      if (paused()) break;
      done++;
      if (live.active.length >= MAX_ACTIVE) break;
      try {
        const bars = await klines(sym, 300);
        if (bars.length < params.lookback + 16) continue;
        const i = bars.length - 1;
        if (now() - (bars[i]!.t + BAR_MS) > 3 * BAR_MS) continue; // stale symbol (halted / no trades): no signal
        let g = generate({ sym, bars, i, oiChg: null }, params);
        if (g.wantsOi) {
          const chg = oiChgOf(await get(`/futures/data/openInterestHist?symbol=${sym}USDT&period=5m&limit=${params.oiBars + 1}`), params.oiBars);
          g = generate({ sym, bars, i, oiChg: chg }, params);
        }
        let oiSnap: OiAtProposal | null = null; // one OI read per symbol and bar, shared by its drafts
        for (const d of g.drafts) {
          if (!allowProposal(d.dir, d.kind)) continue; // TR-3 signal policy
          if (live.active.some((p) => p.sym === sym && p.dir === d.dir)) continue;
          const cool = live.cool[`${sym}:${d.dir}`];
          if (cool !== undefined && now() - cool < params.cooldownBars * BAR_MS) continue;
          let wall: string | null = null;
          try {
            const book = (await get(`/fapi/v1/depth?symbol=${sym}USDT&limit=100`)) as { bids?: string[][]; asks?: string[][] };
            const lv = (a: string[][] | undefined): Level[] => (a ?? []).map((x) => [Number(x[0]), Number(x[1])] as Level);
            wall = depthNote(d.dir, d, lv(book.bids), lv(book.asks));
          } catch (e) { if (fail(`${sym} depth: `, e)) break; }
          oiSnap ??= await oiAtProposal(sym);
          const p = freeze(d, { sym, ver: v.ver, params, now: now(), signalClose: bars[i]!.t + BAR_MS, fundingRate: funding.get(sym) ?? 0, wall, oi: oiSnap });
          if (live.active.some((x) => x.id === p.id)) continue;
          live.active.push(p);
          await store.appendEvent('frozen', p, now());
        }
        scanned++;
      } catch (e) { if (fail(`${sym}: `, e)) break; }
    }
    live.cursor = (start + done) % n;
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      await load(); await refreshVersions(); await refreshUniverse();
      if (paused()) return;
      try {
        for (const r of (await get('/fapi/v1/premiumIndex')) as { symbol: string; markPrice: string; lastFundingRate: string }[]) {
          if (!r.symbol.endsWith('USDT')) continue;
          const b = r.symbol.slice(0, -4);
          prices.set(b, Number(r.markPrice)); funding.set(b, Number(r.lastFundingRate) || 0);
          if (r.lastFundingRate !== '' && r.lastFundingRate != null && Number.isFinite(Number(r.lastFundingRate))) fundingSeen.set(b, { rate: Number(r.lastFundingRate), at: now() });
        }
      } catch (e) { fail('premiumIndex: ', e); }
      await advanceOpen();
      await scanChunk();
      if (!paused()) { fails = 0; lastError = null; }
      lastAt = now();
      await store.saveLive(live);
    } catch (e) { lastError = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  }

  async function improvementCard(): Promise<ImprovementCard> {
    const trials = await store.trials(40);
    const r = reg!;
    const last = [...r.versions].reverse().find((v) => v.parent !== null) ?? null;
    return {
      current: r.current, lastChange: last ? { ver: last.ver, at: last.createdAt, note: last.note } : null,
      recentTrials: trials.filter((t) => t.type === 'trial' || t.type === 'adopt' || t.type === 'seed').reverse().slice(0, 6).map((t) => ({ at: t.t, decision: t.decision ?? 'hold', label: t.label, reason: t.reason })),
      lastReviewAt: [...trials].reverse().find((t) => t.type === 'review')?.t ?? null,
      gatePass: gateOf([...trials].reverse().find((t) => t.type === 'seed' || t.type === 'adopt')),
    };
  }

  return {
    start() { if (timer) return; void tick(); timer = setInterval(() => { void tick(); }, TICK_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
    tick,
    async snapshot() {
      await load(); await refreshVersions();
      const st = buildStats(closedAll);
      for (const v of st.byVersion) v.open = live.active.filter((p) => p.ver === v.ver).length;
      if (!st.byVersion.some((v) => v.ver === reg!.current)) st.byVersion.unshift({ ver: reg!.current, n: 0, wins: 0, losses: 0, timeouts: 0, hitRate: null, avgR: null, sumR: 0, open: live.active.filter((p) => p.ver === reg!.current).length, unfired: 0 });
      return {
        paper_only: true, estimated: true, ts_kst: kstNow(now()), ver: reg!.current,
        active: live.active, recent: live.recent.slice(0, 30), ...st,
        scan: { universe: universe.length, scanned, perTick: SCAN_PER_TICK, tickMs: TICK_MS, lastAt, lastError, backoffUntil: paused() ? pausedUntil : null },
        improvement: await improvementCard(),
      };
    },
  };
}

/** `GET /api/hub/entry/proposals` — read only. */
export const PROPOSALS_PREFIX = '/api/hub/entry/proposals';
export async function serveProposals(svc: ProposalService, method: string | undefined, res: import('node:http').ServerResponse): Promise<void> {
  if (method !== 'GET' && method !== 'HEAD') { res.statusCode = 405; res.setHeader('content-type', 'application/json'); res.end('{"error":"method not allowed"}'); return; }
  try {
    const body = JSON.stringify(await svc.snapshot());
    res.statusCode = 200; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(method === 'HEAD' ? undefined : body);
  } catch (e) {
    res.statusCode = 502; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
  }
}
