import { afterEach, describe, expect, it, vi } from 'vitest';
import { markRailEdges } from './hub/HubRail';
import { SHORT_SCREEN_QUERY, nextShortScreen, shortDevice, resetShortScreen, syncShortScreen, watchShortScreen } from './shortScreen';

/** A window whose matchMedia evaluates SHORT_SCREEN_QUERY against its own innerWidth / innerHeight. */
const fakeWin = (w: number, h: number) => {
  const attrs = new Set<string>();
  const listeners = new Map<string, () => void>();
  const mqListeners: (() => void)[] = [];
  const style = new Map<string, string>();
  const root = {
    hasAttribute: (k: string) => attrs.has(k),
    toggleAttribute: (k: string, on: boolean) => { if (on) attrs.add(k); else attrs.delete(k); return on; },
    setAttribute: (k: string) => void attrs.add(k),
    removeAttribute: (k: string) => void attrs.delete(k),
    style: { setProperty: (k: string, v: string) => void style.set(k, v) },
    ownerDocument: null,
  };
  const win = {
    innerWidth: w, innerHeight: h,
    document: { documentElement: root },
    matchMedia: (q: string) => {
      expect(q).toBe(SHORT_SCREEN_QUERY);
      return { matches: win.innerWidth <= 480 && win.innerHeight <= 720, addEventListener: (_: string, f: () => void) => void mqListeners.push(f) };
    },
    addEventListener: (k: string, f: () => void) => void listeners.set(k, f),
  };
  return { win: win as unknown as Window & { innerWidth: number; innerHeight: number }, attrs, style, resize: (nw: number, nh: number) => { win.innerWidth = nw; win.innerHeight = nh; listeners.get('resize')?.(); } };
};

afterEach(() => { resetShortScreen(); vi.unstubAllGlobals(); });

describe('짧은 화면', () => {
  it('needs a short device screen: the Duo front screen yes, a 390×844 iPhone in a Safari tab no', () => {
    expect(shortDevice({ width: 466, height: 678 })).toBe(true);
    expect(shortDevice({ width: 390, height: 844 })).toBe(false);
    expect(shortDevice({ width: 844, height: 390 })).toBe(false);
    expect(shortDevice(undefined)).toBe(true);
  });

  it('needs the query to match: 382×678 yes; 390×844, landscape 678×382 and desktop no', () => {
    expect(nextShortScreen(null, 382, 678, true).short).toBe(true);
    expect(nextShortScreen(null, 390, 844, false).short).toBe(false);
    expect(nextShortScreen(null, 678, 382, false).short).toBe(false);
    expect(nextShortScreen(null, 1440, 900, false).short).toBe(false);
  });

  it('a resizing keyboard on a normal phone does not make it short; a new width starts over', () => {
    let s = nextShortScreen(null, 390, 844, false);
    s = nextShortScreen(s, 390, 420, true);
    expect(s.short).toBe(false);
    expect(s.tallest).toBe(844);
    expect(nextShortScreen(s, 382, 678, true).short).toBe(true);
  });

  it('the short screen stays short with its own keyboard up', () => {
    let s = nextShortScreen(null, 382, 678, true);
    s = nextShortScreen(s, 382, 345, true);
    expect(s.short).toBe(true);
  });

  it('sync sets / clears data-short-screen and reports a change', () => {
    const f = fakeWin(382, 678);
    expect(syncShortScreen(f.win)).toBe(true);
    expect(f.attrs.has('data-short-screen')).toBe(true);
    expect(syncShortScreen(f.win)).toBe(false);
    f.win.innerWidth = 678; f.win.innerHeight = 382;
    expect(syncShortScreen(f.win)).toBe(true);
    expect(f.attrs.has('data-short-screen')).toBe(false);
  });

  it('watch re-applies the font cap when the screen turns short and back', () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ fontSize: 'xlarge' }), setItem: () => undefined });
    const f = fakeWin(390, 844);
    watchShortScreen(f.win);
    expect(f.attrs.has('data-short-screen')).toBe(false);
    f.resize(382, 678);
    expect(f.attrs.has('data-short-screen')).toBe(true);
    expect(f.style.get('--font-scale')).toBe('1.1');
    f.resize(678, 382);
    expect(f.style.get('--font-scale')).toBe('1.35');
  });

  it('the mode tab bar marks the edges that hide more tabs', () => {
    const attrs = new Set<string>();
    const el = { scrollWidth: 700, clientWidth: 382, scrollLeft: 0, toggleAttribute: (k: string, on: boolean) => { if (on) attrs.add(k); else attrs.delete(k); return on; } };
    const mark = () => markRailEdges(el as unknown as HTMLElement);
    mark(); expect([...attrs].sort()).toEqual(['data-more-r']);
    el.scrollLeft = 100; mark(); expect([...attrs].sort()).toEqual(['data-more-l', 'data-more-r']);
    el.scrollLeft = 318; mark(); expect([...attrs].sort()).toEqual(['data-more-l']);
    el.scrollWidth = 382; el.scrollLeft = 0; mark(); expect(attrs.size).toBe(0);
  });
});
