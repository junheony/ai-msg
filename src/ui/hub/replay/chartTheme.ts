/**
 * Colours for the replay chart, read from the shell's CSS tokens at mount (the canvas cannot read `var()`), plus a
 * fixed categorical order for indicator lines (the same eight hues stepped for light and dark surfaces).
 */
import type { CandleColors } from './history';

export interface ChartTheme {
  dark: boolean;
  bg: string;
  text: string;
  muted: string;
  faint: string;
  grid: string;
  border: string;
  accent: string;
  up: string;
  down: string;
  /** Eight categorical hues in fixed order: blue, orange, aqua, yellow, magenta, green, violet, red. */
  series: readonly string[];
  /** Axis text, from the shell's --fs-2xs step so the user's font scale applies to the canvas too. */
  textPx: number;
  fontFamily: string;
}

const LIGHT_SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'] as const;
const DARK_SERIES = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'] as const;

/** Light-chip floor from the designer r2 follow-up: #3A4B73 / #2E4478 may be text only on this or lighter. */
const LIGHT_TEXT_BG = '#C9D6F2';
const AXIS_ON_DARK = '#8FAEF2';
const AXIS_ON_LIGHT = '#2E4478';

const lin = (c: number): number => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (r: number, g: number, b: number): number => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/** Parse a CSS hex or rgb/rgba color. Unparseable values (tokens, color-mix) return null. */
export function parseCssRgb(c: string): [number, number, number] | null {
  const s = c.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const short = /^#([0-9a-f]{3})$/i.exec(s);
  if (short) {
    const [r, g, b] = short[1]!.split('').map((ch) => parseInt(ch + ch, 16));
    return [r!, g!, b!];
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

/** True when the surface is as light as a T2 chip (#C9D6F2) or lighter. Unknown colors are treated as dark. */
export function isLightSurface(color: string): boolean {
  const rgb = parseCssRgb(color);
  if (!rgb) return false;
  const floor = parseCssRgb(LIGHT_TEXT_BG)!;
  return lum(...rgb) + 1e-9 >= lum(...floor);
}

/** Axis / tick label ink: T3 on dark chart surfaces, navy ink only on a light surface. */
export function chartAxisText(bg: string): string {
  return isLightSurface(bg) ? AXIS_ON_LIGHT : AXIS_ON_DARK;
}

export function isDarkTheme(): boolean {
  if (typeof document === 'undefined') return true;
  const stamp = document.documentElement.getAttribute('data-theme');
  if (stamp === 'light') return false;
  if (stamp === 'dark') return true;
  return !(typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches);
}

export function readChartTheme(el: Element, candleColors: CandleColors): ChartTheme {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const dark = isDarkTheme();
  const series = dark ? DARK_SERIES : LIGHT_SERIES;
  const danger = v('--danger', dark ? '#ff6b5e' : '#c4332a');
  // 국내 convention: red up, blue down (the palette's red and blue slots); 해외 (the "초록↑" choice): the palette's green
  // up and the shell's red down. Candle colour is a market convention the owner picks, so it no longer follows --ok,
  // which is the brand's blue since BRIEF18 and would read as "down" next to the 국내 setting.
  const [up, down] = candleColors === 'kr' ? [series[7]!, series[0]!] : [series[2]!, danger];
  const textPx = Math.max(9, Math.round(parseFloat(v('--fs-2xs', '')) || 11 * (parseFloat(v('--font-scale', '1')) || 1)));
  const bg = v('--bg-raised', dark ? '#16213A' : '#f4f7ff');
  return {
    textPx,
    fontFamily: cs.fontFamily || 'inherit',
    dark,
    bg,
    text: v('--fg', dark ? '#f4f7ff' : '#111a2e'),
    muted: chartAxisText(bg),
    faint: v('--faint', dark ? '#8FAEF2' : '#2E4478'),
    grid: dark ? 'rgba(91,157,255,.08)' : 'rgba(3, 6, 14, .06)',
    border: dark ? 'rgba(91,157,255,.18)' : 'rgba(3, 6, 14, .14)',
    accent: v('--accent', dark ? '#a78bfa' : '#5b46c7'),
    up,
    down,
    series,
  };
}

/** The canvas text options for `createChart`'s layout (kept here so the TSX never sets a font size itself). */
export const chartText = (t: ChartTheme): { fontSize: number; fontFamily: string } => ({ fontSize: t.textPx, fontFamily: t.fontFamily });

/** `rgba()` of a hex colour, for soft fills (volume bars, histogram) behind lines. */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}
