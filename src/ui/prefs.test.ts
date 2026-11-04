import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, FONT_SCALE, PREFS_KEY, SHORT_SCREEN_FONT_CAP, applyPrefs, effectiveFontScale, effectiveHubTheme, loadPrefs, nextTheme, parsePrefs, prefsReducer, savePrefs } from './prefs';

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), raw: m };
};

/** Just enough of an HTMLElement for applyPrefs. */
const fakeRoot = () => {
  const attrs = new Map<string, string>();
  const props = new Map<string, string>();
  const root = {
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    removeAttribute: (k: string) => void attrs.delete(k),
    hasAttribute: (k: string) => attrs.has(k),
    style: { setProperty: (k: string, v: string) => void props.set(k, v) },
  };
  return { root: root as unknown as HTMLElement, attrs, props };
};

describe('prefs', () => {
  it('defaults to a font size at least as large as before', () => {
    expect(DEFAULT_PREFS.theme).toBe('system');
    expect(FONT_SCALE[DEFAULT_PREFS.fontSize]).toBeGreaterThanOrEqual(1);
  });

  it('round-trips through storage and tolerates junk', () => {
    const store = mem();
    const prefs = { theme: 'dark', fontSize: 'xlarge', chatWidth: 'wide', sendKey: 'mod-enter', conciseMode: false, hubTheme: 'arcade' } as const;
    savePrefs(prefs, store);
    expect(loadPrefs(store)).toEqual(prefs);
    expect(parsePrefs('not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ theme: 'neon', fontSize: 'large' }))).toEqual({ ...DEFAULT_PREFS, fontSize: 'large' });
    expect(loadPrefs(mem({ [PREFS_KEY]: '{"chatWidth":"wide"}' })).chatWidth).toBe('wide');
    expect(loadPrefs(null)).toEqual(DEFAULT_PREFS);
  });

  it('reducer sets valid values, ignores invalid or unchanged ones, and resets', () => {
    const a = prefsReducer(DEFAULT_PREFS, { type: 'set', key: 'theme', value: 'light' });
    expect(a.theme).toBe('light');
    expect(prefsReducer(a, { type: 'set', key: 'theme', value: 'light' })).toBe(a);
    expect(prefsReducer(a, { type: 'set', key: 'theme', value: 'neon' as never })).toBe(a);
    expect(prefsReducer(a, { type: 'reset' })).toEqual(DEFAULT_PREFS);
  });

  it('conciseMode defaults on and round-trips', () => {
    expect(DEFAULT_PREFS.conciseMode).toBe(true);
    const store = mem();
    savePrefs({ ...DEFAULT_PREFS, conciseMode: false }, store);
    expect(loadPrefs(store).conciseMode).toBe(false);
    expect(parsePrefs(JSON.stringify({ conciseMode: 'maybe' })).conciseMode).toBe(true);
    expect(prefsReducer(DEFAULT_PREFS, { type: 'set', key: 'conciseMode', value: false }).conciseMode).toBe(false);
  });

    it('applyPrefs: forced theme sets data-theme, system removes it; font scale and width are applied', () => {
    const { root, attrs, props } = fakeRoot();
    applyPrefs({ ...DEFAULT_PREFS, theme: 'dark', fontSize: 'large', chatWidth: 'wide' }, root);
    expect(attrs.get('data-theme')).toBe('dark');
    expect(attrs.get('data-width')).toBe('wide');
    expect(attrs.get('data-concise')).toBe('on');
    expect(props.get('--font-scale')).toBe(String(FONT_SCALE.large));
    applyPrefs({ ...DEFAULT_PREFS, conciseMode: false }, root);
    expect(attrs.get('data-concise')).toBe('off');
    applyPrefs({ ...DEFAULT_PREFS, theme: 'system' }, root);
    expect(attrs.has('data-theme')).toBe(false);
    expect(props.get('--font-scale')).toBe(String(FONT_SCALE.normal));
  });

  it('짧은 화면 caps the drawn font scale at 보통 and keeps the saved size', () => {
    expect(SHORT_SCREEN_FONT_CAP).toBe(1.1);
    expect(effectiveFontScale('xlarge', true)).toBe(1.1);
    expect(effectiveFontScale('large', true)).toBe(1.1);
    expect(effectiveFontScale('normal', true)).toBe(1.1);
    expect(effectiveFontScale('small', true)).toBe(1);
    expect(effectiveFontScale('xlarge', false)).toBe(1.35);
    const { root, attrs, props } = fakeRoot();
    attrs.set('data-short-screen', '');
    const store = mem();
    const prefs = { ...DEFAULT_PREFS, fontSize: 'xlarge' } as const;
    savePrefs(prefs, store);
    applyPrefs(loadPrefs(store), root);
    expect(props.get('--font-scale')).toBe('1.1');
    expect(loadPrefs(store).fontSize).toBe('xlarge');
    attrs.delete('data-short-screen');
    applyPrefs(loadPrefs(store), root);
    expect(props.get('--font-scale')).toBe('1.35');
  });

  it('hubTheme defaults to 글래스, rejects junk, and reads as classic under the light theme', () => {
    expect(DEFAULT_PREFS.hubTheme).toBe('glass');
    expect(parsePrefs(JSON.stringify({ hubTheme: 'neon' })).hubTheme).toBe('glass');
    expect(parsePrefs(JSON.stringify({ hubTheme: 'pastel' })).hubTheme).toBe('pastel');
    expect(effectiveHubTheme({ theme: 'dark', hubTheme: 'arcade' }, true)).toBe('arcade');
    expect(effectiveHubTheme({ theme: 'light', hubTheme: 'arcade' }, false)).toBe('classic');
    expect(effectiveHubTheme({ theme: 'system', hubTheme: 'pastel' }, true)).toBe('classic');
    expect(effectiveHubTheme({ theme: 'system', hubTheme: 'pastel' }, false)).toBe('pastel');
    const { root, attrs } = fakeRoot();
    applyPrefs({ ...DEFAULT_PREFS, theme: 'dark', hubTheme: 'classic' }, root);
    expect(attrs.get('data-hub-theme')).toBe('classic');
    applyPrefs({ ...DEFAULT_PREFS, theme: 'light' }, root);
    expect(attrs.get('data-hub-theme')).toBe('classic');
    applyPrefs({ ...DEFAULT_PREFS, theme: 'dark' }, root);
    expect(attrs.get('data-hub-theme')).toBe('glass');
  });
});

describe('nextTheme', () => {
  it('cycles 시스템 → 라이트 → 다크 → 시스템', () => {
    expect(nextTheme('system')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
    expect(nextTheme('dark')).toBe('system');
  });
});
