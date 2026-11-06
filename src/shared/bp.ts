/**
 * NEXUS edges in basis points (1bp = 0.01%). Every gap, net and profit-per-size figure in the NEXUS panel reads in one
 * unit: a percent edge ×100, a dollars-per-$1,000 edge ×10 (`$1k당 +$55` = +5.5% = +550bp). Price moves (BTC 24h, a
 * coin's 1h) and hit rates stay in percent: they are not an edge.
 */

/** Percent → bp. */
export const pctToBp = (pct: number): number => pct * 100;
/** Dollars earned per $1,000 → bp. */
export const usd1kToBp = (usd: number): number => usd * 10;

/** `+550bp` / `−19bp` / `+3.5bp` / `+1,447bp`; '—' for unknown. `signed: false` drops the plus (a threshold). */
export function fmtBp(bp: number | null | undefined, signed = true): string {
  if (bp === null || bp === undefined || !Number.isFinite(bp)) return '—';
  const a = Math.abs(bp);
  // under 10bp one decimal says something (+3.5bp); above it the decimal is noise
  const r = a < 10 ? Math.round(a * 10) / 10 : Math.round(a);
  const body = r < 10 && r % 1 !== 0 ? r.toFixed(1) : r.toLocaleString('en-US');
  const sign = r === 0 ? '' : bp < 0 ? '−' : signed ? '+' : '';
  return `${sign}${body}bp`;
}
/** A percent edge as bp text. */
export const pctBp = (pct: number | null | undefined, signed = true): string => (pct === null || pct === undefined ? '—' : fmtBp(pctToBp(pct), signed));
/** A dollars-per-$1k edge as bp text. */
export const usd1kBp = (usd: number | null | undefined): string => (usd === null || usd === undefined ? '—' : fmtBp(usd1kToBp(usd)));

/**
 * Upstream free text (a card's numbers, a reason line, the 24h best) written in signed percent — `순 +5.55%`,
 * `갭 −0.4%` — rewritten in bp. Only a percent with an explicit sign is an edge; `맞음 83%` and `CPU 95%` stay.
 */
export function signedPctToBp(s: string): string {
  return s.replace(/(^|[^\d.])([+\-−])(\d+(?:\.\d+)?)\s?%/g, (_m, pre: string, sign: string, n: string) => `${pre}${fmtBp(pctToBp(Number(n)) * (sign === '+' ? 1 : -1))}`);
}
