/**
 * 짧은 화면: a phone screen this short (the front screen of a dual-screen phone: 382×678) gets the compact chat —
 * font scale capped at 보통, one-row composer, smaller drawer rows. CSS hook `<html data-short-screen>`.
 * A landscape phone is wider than 480px, so it keeps the normal phone layout; so do 390×844 phones and the desktop.
 */
import { applyPrefs, loadPrefs } from './prefs';

export const SHORT_SCREEN_QUERY = '(max-height: 720px) and (max-width: 480px)';
const SHORT_MAX_HEIGHT = 720;

/**
 * The query matches, and so does the tallest height seen at this width: Android's resizing keyboard lowers the layout
 * height under 720px on a normal phone too, and must not flip it into the compact layout while typing. A new width
 * (rotation, split view) starts the tallest height over.
 */
export function nextShortScreen(prev: { width: number; tallest: number } | null, width: number, height: number, matches: boolean): { width: number; tallest: number; short: boolean } {
  const tallest = prev && prev.width === width ? Math.max(prev.tallest, height) : height;
  return { width, tallest, short: matches && tallest <= SHORT_MAX_HEIGHT };
}

let seen: { width: number; tallest: number } | null = null;

/** Evaluates the query now and sets / clears `data-short-screen`; true when it changed. */
export function syncShortScreen(win: Window = window, root: HTMLElement = win.document.documentElement): boolean {
  const matches = typeof win.matchMedia === 'function' && win.matchMedia(SHORT_SCREEN_QUERY).matches;
  const next = nextShortScreen(seen, win.innerWidth, win.innerHeight, matches);
  seen = { width: next.width, tallest: next.tallest };
  if (root.hasAttribute('data-short-screen') === next.short) return false;
  root.toggleAttribute('data-short-screen', next.short);
  return true;
}

/** Before the first render (main.tsx); re-applies the prefs (font cap) whenever the answer changes. */
export function watchShortScreen(win: Window = window): void {
  syncShortScreen(win);
  const on = () => { if (syncShortScreen(win)) applyPrefs(loadPrefs(), win.document.documentElement); };
  win.addEventListener('resize', on);
  if (typeof win.matchMedia === 'function') win.matchMedia(SHORT_SCREEN_QUERY).addEventListener?.('change', on);
}

/** Test hook: forget the tallest height seen. */
export function resetShortScreen(): void { seen = null; }
