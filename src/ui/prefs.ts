/** Per-device client prefs (localStorage): phone and Mac differ on purpose. Applied to <html> as data-* + --font-scale. */
export const PREFS_KEY = 'deck.prefs.v1';

export type Theme = 'system' | 'light' | 'dark';
export type FontSize = 'small' | 'normal' | 'large' | 'xlarge';
export type ChatWidth = 'narrow' | 'wide';
export type SendKey = 'enter' | 'mod-enter';
/** 허브 테마 (dark-based; under the light theme every choice reads as classic): 글래스 / 아케이드 / 파스텔 / 클래식 (the pre-theme hub). */
export type HubTheme = 'glass' | 'arcade' | 'pastel' | 'classic';
export type Prefs = { theme: Theme; fontSize: FontSize; chatWidth: ChatWidth; sendKey: SendKey; /** 간결 모드: results-first chat (default on). */ conciseMode: boolean; hubTheme: HubTheme };

/** 작게 = the pre-settings size; the default (보통) is already larger. */
export const FONT_SCALE: Record<FontSize, number> = { small: 1, normal: 1.1, large: 1.2, xlarge: 1.35 };
/** 짧은 화면 (shortScreen.ts): the saved size is kept, the page draws it at most 보통. */
export const SHORT_SCREEN_FONT_CAP = FONT_SCALE.normal;
export function effectiveFontScale(size: FontSize, shortScreen: boolean): number {
  return shortScreen ? Math.min(FONT_SCALE[size], SHORT_SCREEN_FONT_CAP) : FONT_SCALE[size];
}
export const DEFAULT_PREFS: Prefs = { theme: 'system', fontSize: 'normal', chatWidth: 'narrow', sendKey: 'enter', conciseMode: true, hubTheme: 'glass' };

const ALLOWED: { [K in keyof Prefs]: readonly Prefs[K][] } = {
  theme: ['system', 'light', 'dark'],
  fontSize: ['small', 'normal', 'large', 'xlarge'],
  chatWidth: ['narrow', 'wide'],
  sendKey: ['enter', 'mod-enter'],
  conciseMode: [true, false],
  hubTheme: ['glass', 'arcade', 'pastel', 'classic'],
};

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

/** Unknown/invalid fields fall back to the default one by one. */
export function parsePrefs(raw: string | null): Prefs {
  const out: Prefs = { ...DEFAULT_PREFS };
  if (!raw) return out;
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return out; }
  if (!o || typeof o !== 'object') return out;
  for (const k of Object.keys(ALLOWED) as (keyof Prefs)[]) {
    const v = (o as Record<string, unknown>)[k];
    if ((ALLOWED[k] as readonly unknown[]).includes(v)) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

export function loadPrefs(store: Store | null = defaultStore()): Prefs {
  try { return parsePrefs(store?.getItem(PREFS_KEY) ?? null); } catch { return { ...DEFAULT_PREFS }; }
}

export function savePrefs(prefs: Prefs, store: Store | null = defaultStore()): void {
  try { store?.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode / quota: the pref just won't persist */ }
}

/** ⌘K 테마 전환: 시스템 → 라이트 → 다크 → 시스템. */
export function nextTheme(t: Theme): Theme {
  return t === 'system' ? 'light' : t === 'light' ? 'dark' : 'system';
}

export type PrefsAction = { type: 'set'; key: keyof Prefs; value: Prefs[keyof Prefs] } | { type: 'reset' };

export function prefsReducer(state: Prefs, action: PrefsAction): Prefs {
  if (action.type === 'reset') return { ...DEFAULT_PREFS };
  if (!(ALLOWED[action.key] as readonly unknown[]).includes(action.value) || state[action.key] === action.value) return state;
  return { ...state, [action.key]: action.value };
}

/** data-theme only when forced; "system" removes it so the prefers-color-scheme fallback applies. */
export function applyPrefs(prefs: Prefs, root: HTMLElement = document.documentElement): void {
  if (prefs.theme === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', prefs.theme);
  root.setAttribute('data-width', prefs.chatWidth);
  root.setAttribute('data-concise', prefs.conciseMode ? 'on' : 'off');
  root.setAttribute('data-hub-theme', effectiveHubTheme(prefs, systemLight(root)));
  root.style.setProperty('--font-scale', String(effectiveFontScale(prefs.fontSize, root.hasAttribute('data-short-screen'))));
  if (root.ownerDocument) applyThemeColor(prefs.theme, root.ownerDocument);
}

/** The hub themes are drawn on the dark palette: whenever the light theme is in effect the hub stays classic. */
export function effectiveHubTheme(prefs: Pick<Prefs, 'theme' | 'hubTheme'>, systemIsLight: boolean): HubTheme {
  const light = prefs.theme === 'light' || (prefs.theme === 'system' && systemIsLight);
  return light ? 'classic' : prefs.hubTheme;
}

function systemLight(root: HTMLElement): boolean {
  const win = root.ownerDocument?.defaultView;
  try { return typeof win?.matchMedia === 'function' && win.matchMedia('(prefers-color-scheme: light)').matches; } catch { return false; }
}

/** The top bar's colour (--sidebar) per theme: the browser chrome / status bar matches the bar under it. */
export const THEME_COLOR = { dark: '#0d1424', light: '#0d1424' } as const;

/**
 * index.html carries one theme-color meta per colour scheme. A forced theme points both at its colour (the browser
 * would otherwise follow the system scheme); "system" puts each back on its own scheme.
 */
export function applyThemeColor(theme: Theme, doc: Document = document): void {
  for (const m of Array.from(doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))) {
    const own: 'dark' | 'light' = (m.getAttribute('media') ?? '').includes('light') ? 'light' : 'dark';
    m.setAttribute('content', THEME_COLOR[theme === 'system' ? own : theme]);
  }
}
