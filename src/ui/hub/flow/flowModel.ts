/** 실시간 플로우 감시 — formatting and small derivations for the page (pure, tested in flowModel.test.ts). */
import type { FlowDepthBand, FlowEvent, FlowSymbolCfg } from '../../../shared/flow-types';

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
