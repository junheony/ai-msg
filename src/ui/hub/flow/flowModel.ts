/** 실시간 플로우 감시 — formatting and small derivations for the page (pure, tested in flowModel.test.ts). */
import type { DistributionLevel, FlowDepthBand, FlowEvent, FlowFundingView, FlowSweepStep, FlowSymbolCfg, FlowWall, FlowWallEvent, FlowWindowView, OiPriceKind, SpotFlag } from '../../../shared/flow-types';

export const FLOW_HASH = '#flow';
export const isFlowHash = (hash: string): boolean => hash === FLOW_HASH;

const nf = (v: number, d: number): string => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

/** `1.23M` / `456K` / `789`, with the sign kept when `signed`. USDT amounts. */
export function usdt(v: number | null | undefined, signed = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v), sign = v < 0 ? '-' : signed && v > 0 ? '+' : '';
  if (a >= 1e9) return `${sign}${nf(a / 1e9, 2)}B`;
  if (a >= 1e6) return `${sign}${nf(a / 1e6, 2)}M`;
  if (a >= 1e4) return `${sign}${nf(a / 1e3, 0)}K`;
  if (a >= 1e3) return `${sign}${nf(a / 1e3, 1)}K`;
  return `${sign}${nf(a, 0)}`;
}
/** USDT notional with a unit: `$20.5K`. */
export function usd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  return a >= 1e3 && a < 1e6 ? `${v < 0 ? '-' : ''}$${nf(a / 1e3, 1)}K` : `${v < 0 ? '-' : ''}$${usdt(a)}`;
}
/** Base-asset quantity (notional / price) for the small side note: `70.5K`. */
export function qty(notional: number, px: number): string {
  return px > 0 && Number.isFinite(notional) ? usdt(notional / px) : '—';
}
/** A price with the decimals its size needs (BTC 77,257.6 · ARIA 0.2843 · tiny 0.00001234). */
export function price(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v >= 1000 ? nf(v, 1) : v >= 10 ? nf(v, 2) : v >= 1 ? nf(v, 3) : v >= 0.01 ? nf(v, 4) : nf(v, 6);
}
export function pct(v: number | null | undefined, d = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : v < 0 ? '-' : ''}${nf(Math.abs(v) * 100, d)}%`;
}
export const tone = (v: number | null | undefined): 'pos' | 'neg' | '' => (v === null || v === undefined || v === 0 || !Number.isFinite(v) ? '' : v > 0 ? 'pos' : 'neg');
export const clock = (t: number): string => new Date(t).toLocaleTimeString('ko-KR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** `1시간 12분 뒤` for the next funding. */
export function until(t: number | null, now: number): string {
  if (t === null) return '—';
  const m = Math.max(0, Math.round((t - now) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분 뒤` : `${m}분 뒤`;
}

/** Buy share of a window, 0–1 (0.5 when nothing traded). */
export const buyShare = (buy: number, sell: number): number => (buy + sell > 0 ? buy / (buy + sell) : 0.5);

/** The event line, plain Korean: `0.2900 돌파 · 현재 0.2912` / `5분 순매수 +1.23M · 기준 1.00M`. */
export function eventText(e: FlowEvent): string {
  if (e.kind === 'breakout') return `${price(e.level)} 돌파 · 현재 ${price(e.price)}`;
  if (e.kind === 'breakdown') return `${price(e.level)} 이탈 · 현재 ${price(e.price)}`;
  return `5분 순매수 ${usdt(e.net, true)} · 기준 ${usdt(e.level)}`;
}
/** Collapse repeats of the same signal (same label and same text apart from the live price) into the newest one plus a count: `0.27 이탈 ×4`. Input newest first. */
export function dedupRepeats<T extends { label: string; key: string }>(list: readonly T[]): (T & { count: number })[] {
  const out: (T & { count: number })[] = [], at = new Map<string, number>();
  for (const x of list) {
    const k = `${x.label}|${x.key}`, i = at.get(k);
    if (i === undefined) { at.set(k, out.length); out.push({ ...x, count: 1 }); } else out[i]!.count += 1;
  }
  return out;
}
/** What identifies a crossing event for de-duplication: the kind and the level, not the moment's price. */
export const eventKey = (e: FlowEvent): string => (e.kind === 'flow-buy' || e.kind === 'flow-sell' ? e.kind : `${e.kind}${e.level}`);
export const EVENT_LABEL: Record<FlowEvent['kind'], string> = { breakout: '돌파', breakdown: '이탈', 'flow-buy': '매수 쏠림', 'flow-sell': '매도 쏠림' };
export const eventTone = (k: FlowEvent['kind']): 'pos' | 'neg' => (k === 'breakout' || k === 'flow-buy' ? 'pos' : 'neg');

export interface LevelRow { price: number; side: 'up' | 'down'; /** Distance from the current price, signed fraction (above = positive). */ dist: number | null }
/** All the symbol's levels, highest first, each with its distance from `px` (null when there is no price yet). */
export function levelRows(cfg: Pick<FlowSymbolCfg, 'up' | 'down'>, px: number | null): LevelRow[] {
  const rows: LevelRow[] = [...cfg.up.map((p) => ({ price: p, side: 'up' as const })), ...cfg.down.map((p) => ({ price: p, side: 'down' as const }))]
    .map((r) => ({ ...r, dist: px !== null && px > 0 ? r.price / px - 1 : null }));
  return rows.sort((a, b) => b.price - a.price);
}

/** `0.29, 0.3 0.3125` → [0.29, 0.3, 0.3125]; null when something is not a positive number. */
export function parseLevels(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  const out = parts.map(Number);
  return out.every((n) => Number.isFinite(n) && n > 0) ? [...new Set(out)].sort((a, b) => a - b) : null;
}
/** `1,000,000` / `1000000` / `1m` / `500k` → number; null when not a number ≥ 0. */
export function parseAmount(text: string): number | null {
  const m = /^\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*([kKmM]?)\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, '')) * (m[2]?.toLowerCase() === 'm' ? 1e6 : m[2]?.toLowerCase() === 'k' ? 1e3 : 1);
  return Number.isFinite(n) ? n : null;
}
export const levelsText = (v: readonly number[]): string => v.join(', ');

/** An SVG path for the sparkline in a w×h box, padded by 2 px; empty for fewer than 2 points. */
export function sparkPath(points: readonly number[], w: number, h: number): { d: string; last: [number, number] | null } {
  if (points.length < 2) return { d: '', last: null };
  const min = Math.min(...points), max = Math.max(...points), span = max - min || 1;
  const xy = points.map((p, i): [number, number] => [2 + (i / (points.length - 1)) * (w - 4), 2 + (1 - (p - min) / span) * (h - 4)]);
  return { d: xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' '), last: xy[xy.length - 1]! };
}

/** The bigger side of a depth band is the 100 % bar; both sides scale to the widest band so the three rows compare. */
export function depthScale(bands: readonly FlowDepthBand[]): number {
  return Math.max(1, ...bands.flatMap((b) => [b.bid, b.ask]));
}

/* ───────── v2: 운전 흔적 · 목표가 ───────── */

export const OI_KIND_LABEL: Record<OiPriceKind, string> = { 'short-cover': '숏 커버', 'new-long': '신규 롱', 'new-short': '신규 숏', 'long-liq': '롱 청산', flat: '변화 작음' };
export const OI_KIND_TONE: Record<OiPriceKind, 'pos' | 'neg' | 'warn' | ''> = { 'short-cover': 'warn', 'new-long': 'pos', 'new-short': 'neg', 'long-liq': 'warn', flat: '' };
export const SPOT_FLAG_LABEL: Record<SpotFlag, string> = { 'spot-led': '현물 선행', 'futures-only': '선물만 움직임', both: '현물·선물 동행', quiet: '조용함', 'n/a': 'n/a' };
export const SPOT_FLAG_TONE: Record<SpotFlag, 'pos' | 'neg' | 'warn' | ''> = { 'spot-led': 'pos', 'futures-only': 'warn', both: '', quiet: '', 'n/a': '' };

/** Net as a share of the window's traded taker volume, −1…1 (0 when nothing traded). */
export const imbalance = (w: Pick<FlowWindowView, 'buy' | 'sell' | 'net'>): number => (w.buy + w.sell > 0 ? w.net / (w.buy + w.sell) : 0);

/** `12초` / `3분` / `1시간 5분` since a wall appeared. */
export function age(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}초` : s < 3600 ? `${Math.floor(s / 60)}분` : `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`;
}
export const wallSideLabel = (side: 'bid' | 'ask'): string => (side === 'bid' ? '매수벽' : '매도벽');
export const WALL_STATE_LABEL: Record<FlowWall['state'], string> = { new: '방금 등장', steady: '유지 중', refilled: '재충전' };

/** The wall-event line: what happened and what it usually means (a pull before the price arrives vs a wall the trades ate). */
export function wallEventText(e: FlowWallEvent): { label: string; tone: 'pos' | 'neg' | 'warn' | ''; text: string } {
  const where = `${wallSideLabel(e.side)} ${price(e.price)} · ${usdt(e.notional)}`;
  if (e.kind === 'appear') return { label: '등장', tone: '', text: where };
  if (e.kind === 'refill') return { label: '재충전', tone: 'warn', text: `${where} · 철회 자리에 ${e.refills}번째 재충전` };
  if (e.kind === 'eaten') return { label: '소진', tone: e.side === 'ask' ? 'pos' : 'neg', text: `${where} · 체결로 소진 (실물량)` };
  return { label: '취소', tone: 'warn', text: `${where} · ${e.spoof ? '90초 안 철회 · 스푸핑 의심' : '닿기 전 철회'}` };
}

/** One line under the funding card: crowded side, premium, and whether the price has stalled. */
export function fundingNote(f: FlowFundingView): string {
  const parts: string[] = [];
  if (f.premium !== null) parts.push(`프리미엄 ${pct(f.premium, 3)}`);
  if (f.side) parts.push(f.side === 'long' ? '롱 쏠림' : '숏 쏠림');
  if (f.side && f.stalled) parts.push(`가격 정체 (1시간 ${pct(f.priceChg1h, 2)})`);
  return parts.join(' · ');
}

/** A hover/legend line for a target level. */
export const levelHover = (l: { label: string; kind: string; lo: number; hi: number; price: number }): string =>
  `${l.label} · ${l.kind === 'hvn' ? `${price(l.lo)}–${price(l.hi)}` : price(l.price)}`;

/** Whole-universe search: case-insensitive, matches the coin or the pair; capped so a one-letter query stays a short list. */
export function searchUniverse(list: readonly { symbol: string }[], q: string, max = 12): string[] {
  const s = q.trim().toUpperCase();
  if (!s) return [];
  const hit = list.filter((x) => x.symbol.includes(s)).map((x) => x.symbol);
  return hit.sort((a, b) => Number(b.startsWith(s)) - Number(a.startsWith(s)) || a.localeCompare(b)).slice(0, max);
}

/** Which watched symbol to swap out for a new one when the live limit is full: the least recently viewed (never the one on screen). */
export function evictCandidate(watched: readonly string[], viewOrder: readonly string[], current: string | null): string | null {
  const rank = (s: string) => viewOrder.lastIndexOf(s);
  const pool = watched.filter((s) => s !== current);
  return pool.length ? [...pool].sort((a, b) => rank(a) - rank(b))[0]! : null;
}

/* ───────── v3: 운전 뷰 — every figure is an estimate (추정) ───────── */

export const DISTRIBUTION_LABEL: Record<DistributionLevel, string> = { low: '낮음', watch: '주의', high: '높음', unknown: '모으는 중' };
export const DISTRIBUTION_TONE: Record<DistributionLevel, 'pos' | 'neg' | 'warn' | ''> = { low: '', watch: 'warn', high: 'neg', unknown: '' };
/** Minutes to sweep at the taker pace: `—` when the flow is not pushing that way, `<1분`, `12분`, `1시간 5분`, `10시간+`. */
export function minutesText(m: number | null): string {
  if (m === null || !Number.isFinite(m)) return '—';
  if (m < 1) return '<1분';
  if (m >= 600) return '10시간+';
  const r = Math.round(m);
  return r >= 60 ? `${Math.floor(r / 60)}시간 ${r % 60}분` : `${r}분`;
}
/** `$1.23M`, or `≥ $1.23M` when the book we hold ends before the target (a floor). */
export const sweepCostText = (s: Pick<FlowSweepStep, 'cost' | 'truncated'>): string => (s.cost === null ? '—' : `${s.truncated ? '≥ ' : ''}${usd(s.cost)}`);
/** `0–1` part → `90%`; null while unreadable. */
export const partText = (v: number | null): string => (v === null ? '—' : `${Math.round(v * 100)}%`);
