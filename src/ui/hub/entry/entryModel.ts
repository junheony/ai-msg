/**
 * 타점 (entry candidates) — the pure half of the Trading room's merged 타점 view. The numbers come from the lab gateway's
 * own `entry_finder` (4h volume-profile levels + swings, R from the stop distance) and `fcv` chart feed, read through the
 * `/lab` relay; this file only shapes them: the cost model the lab's 타점 page already applies, nearest zones per side
 * (max 2, overlaps merged), label collision resolution for the chart's right edge, and the `#entry=…` hash the view's
 * links speak. Nothing here invents a probability, a return or a verdict: R is the target distance over the actual
 * stop distance, and every figure stays 연구용 · 미검증 until the evidence registry accepts a strategy (TradingLab.tsx).
 */

import type { EntryUniverseCounts, FrozenMeta } from '../../../shared/entry-plan';
import { ENTRY_COST, netR } from '../../../shared/entry-plan';

export type EntryTf = '1h' | '4h';
export type EntryFilter = 'all' | 'ok' | 'long' | 'short';
export type EntryLayer = 'ema' | 'vwma' | 'sr' | 'vp' | 'plan' | 'wv' | 'pc';
export type EntryMobile = 'list' | 'chart';

/** One scenario the finder emitted for a coin (LONG from the nearest support, SHORT from the nearest resistance). */
export interface EntryScenario { dir: 'LONG' | 'SHORT'; entry: number; sl: number; t1: number; t2: number | null; R1: number; R2: number | null; warn: string[]; Rbest: number; ok: boolean; /** Present once MSG froze this setup (hub/entryPlan.ts); its levels then never follow the price. */ frozen?: FrozenMeta }
export interface EntryCoin {
  sym: string; price: number; ch24: number | null; atr: number; atr_pct: number | null; rsi4h: number | null; rsi1h: number | null; trend: string;
  poc: number | null; val: number | null; vah: number | null; sup: number[]; res: number[]; funding: number | null; oi_chg_24h: number | null;
  scenarios: EntryScenario[]; best: EntryScenario | null; no_setup: boolean; hot: boolean;
  /** When the finder returned this row (ms); older rows come from MSG's last-good cache. */ scannedAt?: number;
  /** No finder row yet: the card is the frozen setup alone (hub/entryPlan.ts frozenOnlyRow). */ frozenOnly?: boolean;
}
export interface EntryCoinError { sym: string; error: string }
export type EntryRow = EntryCoin | EntryCoinError;
export const isEntryError = (r: EntryRow): r is EntryCoinError => 'error' in r && typeof (r as EntryCoinError).error === 'string';
/** `GET /lab/api/entries[?symbols=A,B]` — the finder's own envelope (paper_only, its note, its config). */
export interface EntriesResponse {
  ts_kst: string; paper_only: boolean; note: string; cfg: Record<string, number | string>; data: EntryRow[]; universe?: EntryUniverseCounts | null; scanned?: number;
  lastError?: string | null; lastErrorAt?: number | null; cacheAt?: number | null; oldestAt?: number | null; backoffUntil?: number | null; frozenOnly?: number;
  pass?: { cursor: number; total: number; perTick: number; tickMs: number };
  /** Priority before the rotation: my open positions, then setups (frozen or condition met). */
  prio?: { positions: number; setups: number; lastTick: string[]; lastRotation: number; lastAt: number | null };
  /** Public Binance egress hosts (the scan leaves from AWS / Mac mini first, linux last). */
  egress?: EgressHost[];
}
export interface EgressHost { id: string; label: string; via: 'direct' | 'socks'; state: 'ok' | 'backoff' | 'down' | 'idle'; used: number | null; cap: number; backoffUntil: number | null; lastError: string | null; lastOkAt: number | null; requests: number }

/** `[t, o, h, l, c, v]` (ms, chart TF); the last bar is forming when `forming` is true. */
export type FcvBar = [number, number, number, number, number, number];
export interface FcvZone { row: number; bot: number; top: number; side: string; near: boolean; poc: boolean; share: number }
export interface FcvResponse {
  version: string; symbol: string; tf: string; tick: number; params: Record<string, number>; forming: boolean; generated_ms: number;
  bars: FcvBar[]; vwma: (number | null)[]; htf: (number | null)[]; htf_src?: string;
  zones: FcvZone[]; va: { vah: number | null; val: number | null } | null; table?: { last?: number | null; poc?: number | null; sup?: number | null; res?: number | null; flow?: number } | null;
}
export interface WvpBand { bot: number; top: number; peak: number; pct: number; share: number }
export interface WvpResponse { symbol: string; n: number; lo: number; hi: number; step: number; bands: WvpBand[] }

/* ───────── cost model ───────── */

export { ENTRY_COST, grossR, netR, passesMinR, DEFAULT_MIN_R } from '../../../shared/entry-plan';
/** R from a price taken now instead of the frozen entry (same stop and target, costs applied); null once the price is past either. */
export function liveNetR(s: Pick<EntryScenario, 'dir' | 'sl'>, price: number, target: number, cost = ENTRY_COST): number | null {
  const risk = s.dir === 'LONG' ? price - s.sl : s.sl - price, room = s.dir === 'LONG' ? target - price : price - target;
  if (!(risk > 0) || !(room > 0)) return null;
  return netR(s.dir, price, s.sl, target, cost);
}
export const COST_NOTE = '수수료 0.05% + 슬리피지 0.03%, 들어갈 때와 나올 때 각각 · 펀딩은 모의장부 결과에만 반영';

/** Stop distance as a share of the entry (%), always positive. */
export const riskPct = (entry: number, sl: number): number | null => (entry > 0 ? (Math.abs(entry - sl) / entry) * 100 : null);
/** How many ATRs a level sits from the price (signed: above > 0). */
export const atrDist = (level: number, price: number, atr: number): number | null => (atr > 0 ? (level - price) / atr : null);

/* ───────── rows ───────── */

/** The net R a card shows: from the real fill once the 모의장부 re-check has one (a close-type card fills at the trigger close), else from the frozen entry. */
export const shownNetR = (s: Pick<EntryScenario, 'dir' | 'entry' | 'sl' | 't1' | 'frozen'>): number | null => (s.frozen?.audit?.fillPx != null ? s.frozen.audit.netR : netR(s.dir, s.entry, s.sl, s.t1));
/** The re-check's fill differs from the frozen entry (more than a rounding): the card says at what price it really got in. */
export const refilled = (s: Pick<EntryScenario, 'entry' | 'frozen'>): boolean => { const f = s.frozen?.audit?.fillPx; return f != null && Math.abs(f - s.entry) > Math.abs(s.entry) * 1e-6; };
/** 손절 % on a card: from the real fill once the re-check has one (a close-type card fills at the 4H close, not the zone), else from the planned entry. */
export const stopPct = (s: Pick<EntryScenario, 'entry' | 'sl' | 'frozen'>): number | null => riskPct(refilled(s) ? s.frozen!.audit!.fillPx! : s.entry, s.sl);
export const bestNetR = (r: EntryRow): number | null => (isEntryError(r) || !r.best ? null : shownNetR(r.best));

/**
 * Why a coin has no plan, said the way it actually is (audit X4): the finder sets `no_setup` both when no level is near
 * and when its scenarios fail the R gate, and it needs a level on each side (the opposite one is the target).
 */
export function noSetupReason(c: Pick<EntryCoin, 'scenarios' | 'sup' | 'res' | 'price' | 'atr'>, minR = 2, entryMaxAtr = 1): string {
  if (c.scenarios.length) {
    const best = Math.max(...c.scenarios.map((s) => netR(s.dir, s.entry, s.sl, s.t1) ?? -Infinity));
    return `1차 순 R ${Number.isFinite(best) ? best.toFixed(2) : '—'} < ${minR} · 조건 미충족`;
  }
  const sup = c.sup ?? [], res = c.res ?? [];
  if (!sup.length && !res.length) return '위·아래 모두 레벨 없음';
  if (!res.length) return '지지만 있음 · 위 저항(목표) 없어 계획 불가';
  if (!sup.length) return '저항만 있음 · 아래 지지(목표) 없어 계획 불가';
  const d = (v: number) => (c.atr > 0 ? (Math.abs(v - c.price) / c.atr).toFixed(1) : '—');
  return `현재가 ${entryMaxAtr} ATR 안에 레벨 없음 (지지 ${d(sup[0]!)} · 저항 ${d(res[0]!)} ATR)`;
}

/** Keep the rows the filter asks for, in the page's order: a plan first (net R descending), then no setup, then errors. */
export function entryCards(rows: readonly EntryRow[], filter: EntryFilter): EntryRow[] {
  const keep = rows.filter((r) => {
    if (filter === 'all') return true;
    if (isEntryError(r) || !r.best) return false;
    if (filter === 'ok') return r.best.ok;
    return r.best.dir === (filter === 'long' ? 'LONG' : 'SHORT');
  });
  const rank = (r: EntryRow): number => (isEntryError(r) ? 3 : !r.best ? 2 : r.best.ok ? 0 : 1);
  return keep.sort((a, b) => rank(a) - rank(b) || (bestNetR(b) ?? -Infinity) - (bestNetR(a) ?? -Infinity) || a.sym.localeCompare(b.sym));
}

/** Cards with a plan, and the rest (no setup, errors) the list keeps behind a closed fold. */
export const splitCards = (cards: readonly EntryRow[]): { setups: EntryRow[]; rest: EntryRow[] } => ({ setups: cards.filter((r) => !isEntryError(r) && r.best), rest: cards.filter((r) => isEntryError(r) || !r.best) });

export interface EntryCounts { all: number; ok: number; long: number; short: number }
export function entryCounts(rows: readonly EntryRow[]): EntryCounts {
  const c: EntryCounts = { all: rows.length, ok: 0, long: 0, short: 0 };
  for (const r of rows) {
    if (isEntryError(r) || !r.best) continue;
    if (r.best.ok) c.ok++;
    if (r.best.dir === 'LONG') c.long++; else c.short++;
  }
  return c;
}

/** The symbol the view shows: the hash's when the list has it (or it was fetched alone), else the first row with a plan, else the first. */
export function pickEntrySymbol(rows: readonly EntryRow[], wanted: string | null): string | null {
  if (wanted && rows.some((r) => r.sym === wanted)) return wanted;
  return rows.find((r) => !isEntryError(r) && r.best)?.sym ?? rows[0]?.sym ?? null;
}

/** The finder and the chart feed speak base symbols (ARIA); MSG's SR snapshot speaks Binance Futures pairs (ARIAUSDT). */
export const srSymbolOf = (sym: string): string => (/USDT$/i.test(sym) ? sym.toUpperCase() : `${sym.toUpperCase()}USDT`);
export const baseSymbolOf = (sym: string): string => sym.toUpperCase().replace(/USDT$/, '');

/* ───────── indicators (client side, chart TF) ───────── */

/** EMA seeded with the SMA of the first `len` values; null until then. */
export function ema(values: readonly number[], len: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (len <= 0 || values.length < len) return out;
  let sum = 0;
  for (let i = 0; i < len; i++) sum += values[i]!;
  let prev = sum / len;
  out[len - 1] = prev;
  const k = 2 / (len + 1);
  for (let i = len; i < values.length; i++) { prev = values[i]! * k + prev * (1 - k); out[i] = prev; }
  return out;
}

/* ───────── zones ───────── */

export interface PriceBand { lo: number; hi: number; label: string; title: string; kind: 'sr-support' | 'sr-resistance' | 'vp-support' | 'vp-resistance' | 'poc' | 'wv' }

/** The lab's volume-profile zones nearest the price, at most `perSide` each side, touching/overlapping same-side rows merged; a zone the price sits inside is left out. */
export function nearestVpZones(zones: readonly FcvZone[], last: number, perSide = 2): { support: FcvZone[]; resistance: FcvZone[] } {
  const merge = (zs: FcvZone[]): FcvZone[] => {
    const sorted = [...zs].sort((a, b) => a.bot - b.bot);
    const out: FcvZone[] = [];
    for (const z of sorted) {
      const prev = out[out.length - 1];
      if (prev && z.bot <= prev.top) { prev.top = Math.max(prev.top, z.top); prev.poc = prev.poc || z.poc; prev.near = prev.near || z.near; prev.share = Math.max(prev.share, z.share); }
      else out.push({ ...z });
    }
    return out;
  };
  const support = merge(zones.filter((z) => z.top <= last)).sort((a, b) => (last - a.top) - (last - b.top)).slice(0, perSide);
  const resistance = merge(zones.filter((z) => z.bot >= last)).sort((a, b) => (a.bot - last) - (b.bot - last)).slice(0, perSide);
  return { support, resistance };
}

/** The weekly-profile bands that matter on this chart: inside the candles' range (with a margin), strongest first, at most `max`. */
export function wvBandsInRange(wv: WvpResponse | null, lo: number, hi: number, max = 4): WvpBand[] {
  if (!wv) return [];
  const pad = (hi - lo) * 0.25;
  return wv.bands.filter((b) => b.top >= lo - pad && b.bot <= hi + pad).sort((a, b) => b.pct - a.pct).slice(0, max);
}

/** One band the chart draws: SR zones, 매물대 and 주봉 rows that overlap merged into a single range, side-coloured, text on hover only. */
export interface ChartBand { lo: number; hi: number; side: 'above' | 'below'; /** Short hover label (the sources, deduped). */ label: string; /** Full hover title, one source per line. */ title: string; kinds: PriceBand['kind'][] }

/**
 * Merge every price band into one set and keep only what is near: overlapping or touching ranges are unioned (their
 * labels kept for the hover), then the `perSide` nearest above and below `price`. A range the price sits inside counts
 * on the side its middle is on, nearest of all. No price → nothing (there is no "near" to measure from).
 */
export function mergeBands(bands: readonly PriceBand[], price: number | null, perSide = 2): ChartBand[] {
  if (price === null || !Number.isFinite(price)) return [];
  const sorted = bands.filter((b) => Number.isFinite(b.lo) && Number.isFinite(b.hi)).map((b) => ({ ...b, lo: Math.min(b.lo, b.hi), hi: Math.max(b.lo, b.hi) })).sort((a, b) => a.lo - b.lo);
  const groups: { lo: number; hi: number; parts: PriceBand[] }[] = [];
  for (const b of sorted) {
    const g = groups[groups.length - 1];
    if (g && b.lo <= g.hi) { g.hi = Math.max(g.hi, b.hi); g.parts.push(b); } else groups.push({ lo: b.lo, hi: b.hi, parts: [b] });
  }
  const out = groups.map((g) => {
    const side: ChartBand['side'] = (g.lo + g.hi) / 2 >= price ? 'above' : 'below';
    const dist = price >= g.lo && price <= g.hi ? 0 : side === 'above' ? g.lo - price : price - g.hi;
    return { lo: g.lo, hi: g.hi, side, dist, label: [...new Set(g.parts.map((x) => x.label))].join(' + '), title: g.parts.map((x) => x.title).join('\n'), kinds: [...new Set(g.parts.map((x) => x.kind))] };
  });
  const pick = (side: ChartBand['side']) => out.filter((b) => b.side === side).sort((a, b) => a.dist - b.dist).slice(0, perSide);
  return [...pick('above'), ...pick('below')].map(({ dist: _d, ...b }) => b).sort((a, b) => b.hi - a.hi);
}

/* ───────── label collision resolution (chart right edge) ───────── */

export interface LabelIn { id: string; /** Desired top edge (px from the plot top). */ y: number; h: number }
export interface LabelOut { id: string; y: number; /** The level is off the plot: the label is pinned to that edge and says so. */ pinned: 'up' | 'down' | null }

/**
 * Stack labels so none overlap: those above the plot pin to the top edge, those below to the bottom, then one sweep
 * down pushes later labels under earlier ones, and one sweep up pulls everything back inside the plot. Order by the
 * desired position is kept (a stop label never jumps over the entry label).
 */
export function resolveLabels(items: readonly LabelIn[], plotH: number, gap = 2): LabelOut[] {
  const rows = items.map((it) => ({ id: it.id, h: it.h, y: it.y, pinned: (it.y < 0 ? 'up' : it.y + it.h > plotH ? 'down' : null) as LabelOut['pinned'] }));
  for (const r of rows) r.y = Math.min(Math.max(r.y, 0), Math.max(0, plotH - r.h));
  rows.sort((a, b) => a.y - b.y);
  for (let i = 1; i < rows.length; i++) { const p = rows[i - 1]!, c = rows[i]!; if (c.y < p.y + p.h + gap) c.y = p.y + p.h + gap; }
  for (let i = rows.length - 1; i >= 0; i--) {
    const c = rows[i]!, n = rows[i + 1];
    const limit = n ? n.y - gap - c.h : plotH - c.h;
    if (c.y > limit) c.y = Math.max(0, limit);
  }
  return rows.map(({ id, y, pinned }) => ({ id, y, pinned }));
}

/* ───────── hash ───────── */

export interface EntryHashState { sym: string | null; tf: EntryTf; filter: EntryFilter; layers: EntryLayer[]; mobile: EntryMobile }
export const ENTRY_LAYERS: readonly EntryLayer[] = ['ema', 'vwma', 'sr', 'vp', 'plan', 'wv', 'pc'];
export const LAYER_KO: Record<EntryLayer, string> = { ema: 'EMA50 · SMA200(4H)', vwma: 'VWMA 100', sr: 'SR 핵심', vp: '매물대', plan: '계획선', wv: '주봉 매물대', pc: '이전 사이클 매물대' };
export const DEFAULT_LAYERS: readonly EntryLayer[] = ['ema', 'vwma', 'sr', 'vp', 'plan', 'pc'];
export const ENTRY_DEFAULTS: EntryHashState = { sym: null, tf: '4h', filter: 'all', layers: [...DEFAULT_LAYERS], mobile: 'list' };
const SYM_RE = /^[A-Za-z0-9]{2,20}$/;
const ENTRY_RE = /^#entry(?:=([^&]*))?(?:&(.*))?$/;

export const isEntryHash = (hash: string): boolean => ENTRY_RE.test(hash);

/** `#entry=ARIA&tf=1h&f=ok&l=ema,plan&m=chart` → state (unknown values fall back to the defaults); not an entry hash → null. */
export function parseEntryHash(hash: string): EntryHashState | null {
  const m = ENTRY_RE.exec(hash);
  if (!m) return null;
  const st: EntryHashState = { ...ENTRY_DEFAULTS, layers: [...DEFAULT_LAYERS] };
  const sym = decodeURIComponent(m[1] ?? '');
  if (SYM_RE.test(sym)) st.sym = sym.toUpperCase();
  for (const part of (m[2] ?? '').split('&')) {
    const [k, v = ''] = part.split('=') as [string, string?];
    if (k === 'tf' && (v === '1h' || v === '4h')) st.tf = v;
    else if (k === 'f' && (v === 'all' || v === 'ok' || v === 'long' || v === 'short')) st.filter = v;
    else if (k === 'm' && (v === 'list' || v === 'chart')) st.mobile = v;
    else if (k === 'l') st.layers = v === '-' ? [] : v.split(',').filter((x): x is EntryLayer => (ENTRY_LAYERS as readonly string[]).includes(x));
  }
  return st;
}

/** The shortest hash that means `st` (defaults left out; no layer at all is `l=-`). */
export function buildEntryHash(st: EntryHashState): string {
  const q: string[] = [];
  if (st.tf !== ENTRY_DEFAULTS.tf) q.push(`tf=${st.tf}`);
  if (st.filter !== ENTRY_DEFAULTS.filter) q.push(`f=${st.filter}`);
  const layers = ENTRY_LAYERS.filter((l) => st.layers.includes(l));
  if (layers.length !== DEFAULT_LAYERS.length || DEFAULT_LAYERS.some((l) => !layers.includes(l))) q.push(`l=${layers.length ? layers.join(',') : '-'}`);
  if (st.mobile !== ENTRY_DEFAULTS.mobile) q.push(`m=${st.mobile}`);
  return `#entry${st.sym ? `=${st.sym}` : ''}${q.length ? `&${q.join('&')}` : ''}`;
}

export const withLayer = (st: EntryHashState, layer: EntryLayer): EntryHashState => ({ ...st, layers: st.layers.includes(layer) ? st.layers.filter((l) => l !== layer) : [...st.layers, layer] });

/* ───────── scan state ───────── */

/** A finder row older than this is marked stale on its card (a full rotation of ~330 symbols at 10 a minute is ~33 min). */
export const ENTRY_ROW_STALE_MS = 60 * 60_000;
const ago = (ms: number): string => (ms < 60_000 ? '방금' : ms < 3_600_000 ? `${Math.round(ms / 60_000)}분 전` : `${(ms / 3_600_000).toFixed(1)}시간 전`);
const hhmm = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(11, 16);

/** How old a row is, said on its card; null when fresh or unknown. */
export function rowStaleNote(r: Pick<EntryCoin, 'scannedAt' | 'frozenOnly'>, now: number): string | null {
  if (r.frozenOnly) return '고정 자리만 · 스캔 대기';
  return r.scannedAt !== undefined && now - r.scannedAt > ENTRY_ROW_STALE_MS ? `스캔 ${ago(now - r.scannedAt)}` : null;
}

/**
 * The list's status line and its empty-list text. "첫 스캔 중…" only on a genuine first boot (no rows, no cache, no
 * error); a failure says what failed and how old the cache is instead of spinning forever (2026-11-10 418 ban).
 */
/** One host: "AWS 정상 · 120/1500", "맥미니 연결 안 됨 · 10:58 재시도", "리눅스 백오프 · 10:58 재시도", "맥미니 대기". */
export function egressHostLine(h: EgressHost): { text: string; bad: boolean } {
  const retry = h.backoffUntil ? ` · ${hhmm(h.backoffUntil)} 재시도` : '';
  if (h.state === 'backoff') return { text: `${h.label} 백오프${retry}`, bad: true };
  if (h.state === 'down') return { text: `${h.label} 연결 안 됨${retry}`, bad: true };
  if (h.state === 'idle') return { text: `${h.label} 대기`, bad: false };
  return { text: `${h.label} 정상${h.used !== null ? ` · ${h.used}/${h.cap}` : ''}`, bad: false };
}

export function entryScanState(d: EntriesResponse, now: number): { line: string; down: boolean; empty: string } {
  const scanned = d.scanned ?? d.data.length, total = d.pass?.total ?? d.universe?.total ?? null;
  const cache = d.cacheAt ? `마지막 캐시 ${ago(now - d.cacheAt)}` : '캐시 없음';
  const frozen = d.frozenOnly ? ` · 고정 자리만 ${d.frozenOnly}` : '';
  const prio = d.prio && (d.prio.positions || d.prio.setups) ? ` · 우선 포지션 ${d.prio.positions} · 자리 ${d.prio.setups}` : '';
  const progress = `스캔 ${scanned}${total ? `/${total}` : ''}${d.pass ? ` · 분당 ${d.pass.perTick}종목 순환` : ''}${prio}`;
  if (d.lastError) {
    const why = /418|429|-1003|banned|too many/i.test(d.lastError) ? '시세 일시 차단 (요청 과다)' : /502|시세를 받지/.test(d.lastError) ? '연구소 시세 실패' : '스캔 실패';
    const retry = d.backoffUntil ? ` · ${hhmm(d.backoffUntil)} 재시도` : '';
    return { line: `${why} · ${cache}${frozen}${retry} · ${progress}`, down: true, empty: scanned === 0 && !d.frozenOnly ? `${why} · ${cache}${retry}` : '이 필터에 해당하는 자리 없음' };
  }
  return { line: `${progress}${d.cacheAt ? ` · ${cache}` : ''}${frozen}`, down: false, empty: scanned === 0 && !d.data.length ? '첫 스캔 중…' : '이 필터에 해당하는 자리 없음' };
}
