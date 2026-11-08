/**
 * Compact USD figures for FDV / market cap: $950K · $250M · $1.2B · $1.5T. Under 10 in a unit one decimal ($1.2B,
 * $9.7M), from 10 up none ($38M, $250M, $950K); a value that rounds up to 1000 of its unit rolls into the next one
 * (999.6K → $1M). Below a thousand the plain dollars ($999, $0). null / undefined / NaN / ±Infinity → '—'. Negative
 * values keep the sign in front of the $ (-$1.2M).
 */
const UNITS: readonly [number, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];

export function fmtUsdCompact(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  for (let i = 0; i < UNITS.length; i++) {
    const [div, suffix] = UNITS[i]!;
    if (a < div) continue;
    let n = a / div;
    let text = n < 10 ? (Math.round(n * 10) / 10).toFixed(1) : Math.round(n).toString();
    if (Number(text) >= 1000 && i > 0) { n = a / UNITS[i - 1]![0]; text = (Math.round(n * 10) / 10).toFixed(1); return `${sign}$${trim(text)}${UNITS[i - 1]![1]}`; }
    return `${sign}$${trim(text)}${suffix}`;
  }
  return `${sign}$${Math.round(a)}`;
}

const trim = (s: string): string => (s.endsWith('.0') ? s.slice(0, -2) : s);
