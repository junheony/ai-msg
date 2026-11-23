import { describe, expect, it } from 'vitest';
import { dateGroupOf, groupByDate } from './dateGroups';
import { fuzzyFilter, fuzzyScore } from './fuzzy';
import { isMacPlatform, isSafariBrowser, matchPaneShortcut, modKeys, matchPinShortcut, matchShortcut, pinKeyLabel, shortcutList, type ShortcutKey } from './shortcuts';

describe('fuzzyScore / fuzzyFilter', () => {
  it('matches substrings and in-order subsequences, case-insensitively; misses are null', () => {
    expect(fuzzyScore('', 'anything')).toBe(0);
    expect(fuzzyScore('DECK', 'my deck project')).not.toBeNull();
    expect(fuzzyScore('dkp', 'deck project')).not.toBeNull();
    expect(fuzzyScore('pkd', 'deck project')).toBeNull();
    expect(fuzzyScore('토큰', '토큰 회전 방법')).not.toBeNull();
    expect(fuzzyScore('토회', '토큰 회전 방법')).not.toBeNull();
    expect(fuzzyScore('회토', '토큰 회전')).toBeNull();
  });
  it('every token must match (title + project)', () => {
    expect(fuzzyScore('login deck', 'fix login · deck')).not.toBeNull();
    expect(fuzzyScore('login other', 'fix login · deck')).toBeNull();
  });
  it('ranks prefix > word boundary > inner substring > subsequence; ties keep input order', () => {
    const items = ['scrollbar fix', 'fix the bar', 'bar chart', 'b-a-r', 'bar chart 2'];
    expect(fuzzyFilter(items, 'bar', (s) => s)).toEqual(['bar chart', 'bar chart 2', 'fix the bar', 'scrollbar fix', 'b-a-r']);
    expect(fuzzyFilter(items, 'bar', (s) => s, 2)).toEqual(['bar chart', 'bar chart 2']);
    expect(fuzzyFilter(items, 'zzz', (s) => s)).toEqual([]);
  });
});

describe('date groups', () => {
  const now = new Date(2026, 9, 2, 15, 0).getTime();
  const at = (d: number, h = 12) => new Date(2026, 9, d, h).getTime();
  it('buckets by local calendar day', () => {
    expect(dateGroupOf(new Date(2026, 9, 2, 0, 0, 1).getTime(), now)).toBe('오늘');
    expect(dateGroupOf(new Date(2026, 9, 1, 23, 59).getTime(), now)).toBe('어제');
    expect(dateGroupOf(at(1, 0), now)).toBe('어제');
    expect(dateGroupOf(new Date(2026, 8, 26, 0, 1).getTime(), now)).toBe('지난 7일');
    expect(dateGroupOf(new Date(2026, 8, 25, 23).getTime(), now)).toBe('지난 30일');
    expect(dateGroupOf(new Date(2026, 8, 3, 12).getTime(), now)).toBe('지난 30일');
    expect(dateGroupOf(new Date(2026, 8, 2, 12).getTime(), now)).toBe('이전');
  });
  it('groups newest first, only non-empty groups, in fixed order', () => {
    const items = [{ id: 'old', lastModified: at(1, 1) - 40 * 86_400_000 }, { id: 'y', lastModified: at(1) }, { id: 't1', lastModified: at(2, 9) }, { id: 't2', lastModified: at(2, 14) }];
    expect(groupByDate(items, now).map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([['오늘', ['t2', 't1']], ['어제', ['y']], ['이전', ['old']]]);
  });
});

describe('shortcuts', () => {
  const key = (code: string, mods: Partial<ShortcutKey> = {}): ShortcutKey => ({ key: '', code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });
  const mac = { mac: true, typing: false };
  it('⌘ on Mac, Ctrl elsewhere — never the other one', () => {
    expect(matchShortcut(key('KeyK', { metaKey: true }), mac)).toBe('palette');
    expect(matchShortcut(key('KeyK', { ctrlKey: true }), mac)).toBeNull();
    expect(matchShortcut(key('KeyK', { ctrlKey: true }), { mac: false, typing: false })).toBe('palette');
    expect(matchShortcut(key('KeyK', { metaKey: true }), { mac: false, typing: false })).toBeNull();
    expect(matchShortcut(key('KeyK'), mac)).toBeNull();
    expect(matchShortcut(key('KeyK', { metaKey: true, altKey: true }), mac)).toBeNull();
  });
  it('dispatches each binding by physical key (works with a Korean input source)', () => {
    const m = (code: string, extra: Partial<ShortcutKey> = {}) => matchShortcut(key(code, { metaKey: true, ...extra }), mac);
    expect(m('KeyN')).toBe('new-chat');
    expect(m('KeyO', { shiftKey: true })).toBe('new-pane');
    expect(m('KeyO')).toBeNull();
    expect(m('BracketLeft')).toBe('prev-session');
    expect(m('BracketRight')).toBe('next-session');
    expect(m('Backslash')).toBe('toggle-sidebar');
    expect(m('Slash')).toBe('help');
    expect(m('KeyK', { key: 'ㅏ' })).toBe('palette');
    expect(matchShortcut({ ...key(''), key: 'k', metaKey: true }, mac)).toBe('palette');
  });
  it('ignores IME composition; ⌘[ / ⌘] stay out of text fields', () => {
    expect(matchShortcut(key('KeyK', { metaKey: true, isComposing: true }), mac)).toBeNull();
    expect(matchShortcut(key('KeyK', { metaKey: true, keyCode: 229 }), mac)).toBeNull();
    const typing = { mac: true, typing: true };
    expect(matchShortcut(key('BracketLeft', { metaKey: true }), typing)).toBeNull();
    expect(matchShortcut(key('KeyK', { metaKey: true }), typing)).toBe('palette');
    expect(matchShortcut(key('KeyN', { metaKey: true }), typing)).toBe('new-chat');
  });
  it('panes: ⌘⌥[ / ⌘⌥] step, ⌘⇧X closes — also from a text field; Ctrl+Alt in a field stays AltGr', () => {
    const m = (code: string, extra: Partial<ShortcutKey> = {}, typing = false) => matchShortcut(key(code, { metaKey: true, ...extra }), { mac: true, typing });
    expect(m('BracketLeft', { altKey: true })).toBe('prev-pane');
    expect(m('BracketRight', { altKey: true }, true)).toBe('next-pane');
    expect(m('BracketLeft')).toBe('prev-session');
    expect(m('KeyX', { shiftKey: true }, true)).toBe('close-pane');
    expect(m('KeyX')).toBeNull();
    expect(m('KeyW', { shiftKey: true })).toBeNull();
    const pc = (typing: boolean) => matchShortcut(key('BracketRight', { ctrlKey: true, altKey: true }), { mac: false, typing });
    expect(pc(false)).toBe('next-pane');
    expect(pc(true)).toBeNull();
    expect(shortcutList(true).find((s) => s.id === 'prev-pane')?.keys).toBe('⌘⌥[');
    expect(shortcutList(false).find((s) => s.id === 'next-pane')?.keys).toBe('Ctrl+Alt+]');
    expect(shortcutList(false).find((s) => s.id === 'close-pane')?.keys).toBe('Ctrl+⇧X');
  });
  it('⌘⇧G arranges the floating cards — also from a text field; ⌘G alone is not it', () => {
    const m = (code: string, extra: Partial<ShortcutKey> = {}) => matchShortcut(key(code, { metaKey: true, ...extra }), { mac: true, typing: true });
    expect(m('KeyG', { shiftKey: true })).toBe('arrange-cards');
    expect(m('', { key: 'G', shiftKey: true })).toBe('arrange-cards');
    expect(m('KeyG')).toBeNull();
    expect(shortcutList(true).find((s) => s.id === 'arrange-cards')?.keys).toBe('⌘⇧G');
  });
  it('⌘⇧. / Ctrl+⇧. jumps to the next session that needs the user — also from a text field', () => {
    const m = (extra: Partial<ShortcutKey>, mac2 = true) => matchShortcut(key('Period', { shiftKey: true, ...extra }), { mac: mac2, typing: true });
    expect(m({ metaKey: true })).toBe('next-attention');
    expect(m({ ctrlKey: true }, false)).toBe('next-attention');
    expect(matchShortcut(key('', { key: '>', metaKey: true, shiftKey: true }), { mac: true, typing: true })).toBe('next-attention');
    expect(matchShortcut(key('Period', { metaKey: true }), { mac: true, typing: false })).toBeNull();
    expect(shortcutList(true).find((s) => s.id === 'next-attention')?.keys).toBe('⌘⇧.');
    expect(shortcutList(false).find((s) => s.id === 'next-attention')?.keys).toBe('Ctrl+⇧.');
  });
  it('platform detection and cheat-sheet labels', () => {
    expect(isMacPlatform({ platform: 'MacIntel' })).toBe(true);
    expect(isMacPlatform({ platform: 'Win32' })).toBe(false);
    // Off a Mac the symbols are spelled out (Ctrl+Shift+E, never Ctrl+⇧E).
    expect(modKeys('⇧E', true)).toBe('⌘⇧E');
    expect(modKeys('⇧E', false)).toBe('Ctrl+Shift+E');
    expect(modKeys('⌥⇧[', false)).toBe('Ctrl+Alt+Shift+[');
    expect(modKeys('⇧Enter', false)).toBe('Ctrl+Shift+Enter');
    expect(modKeys('↩', false)).toBe('Ctrl+Enter');
    expect(shortcutList(true).find((s) => s.id === 'palette')?.keys).toBe('⌘K');
    expect(shortcutList(false).find((s) => s.id === 'new-pane')?.keys).toBe('Ctrl+⇧O');
  });
  it('⌘1 … ⌘9 → the 고정됨 row index: plain modifier only, also mid-IME (by code)', () => {
    const m = (code: string, extra: Partial<ShortcutKey> & { repeat?: boolean } = {}, isMac = true) => matchPinShortcut(key(code, { metaKey: true, ...extra }), isMac);
    expect(m('Digit1')).toBe(0);
    expect(m('Digit9')).toBe(8);
    expect(m('Digit0')).toBeNull();
    expect(m('Numpad1')).toBeNull();
    expect(m('KeyK')).toBeNull();
    expect(m('Digit1', { shiftKey: true })).toBeNull();
    expect(m('Digit1', { altKey: true })).toBeNull();
    expect(m('Digit1', { ctrlKey: true })).toBeNull();
    expect(m('Digit1', { repeat: true })).toBe(0);
    // A Hangul syllable still composing in the composer: ⌘1 comes with isComposing true and must still open the row.
    expect(m('Digit1', { isComposing: true, key: '1' })).toBe(0);
    expect(m('Digit3', { keyCode: 229 })).toBe(2);
    expect(matchPinShortcut({ ...key(''), key: '3', metaKey: true, isComposing: true }, true)).toBeNull(); // mid-IME: by code only
    expect(matchPinShortcut(key('Digit2'), true)).toBeNull();
    expect(m('Digit2', {}, false)).toBeNull(); // ⌘ off Mac
    expect(matchPinShortcut(key('Digit2', { ctrlKey: true }), false)).toBe(1);
    expect(matchPinShortcut({ ...key(''), key: '3', metaKey: true }, true)).toBe(2); // no `code`: by key
    expect([pinKeyLabel(0, true), pinKeyLabel(8, false), pinKeyLabel(9, true)]).toEqual(['⌘1', 'Ctrl+9', null]);
  });

  it('pane keys: ⌘⇧Enter maximizes, ⌘⌥⇧[ / ] move, ⌘⇧E side panel — by physical key, also from a text field', () => {
    const m = (code: string, extra: Partial<ShortcutKey> = {}, typing = true) => matchShortcut(key(code, { metaKey: true, ...extra }), { mac: true, typing });
    expect(m('Enter', { shiftKey: true })).toBe('max-pane');
    expect(m('NumpadEnter', { shiftKey: true })).toBe('max-pane');
    expect(m('', { key: 'Enter', shiftKey: true })).toBe('max-pane');
    expect(m('Enter')).toBeNull(); // ⌘Enter stays the composer's send
    expect(m('BracketLeft', { shiftKey: true, altKey: true, key: '”' })).toBe('move-pane-left');
    expect(m('BracketRight', { shiftKey: true, altKey: true, key: '’' })).toBe('move-pane-right');
    expect(m('BracketLeft', { shiftKey: true })).toBeNull(); // ⌘⇧[ is the browser's tab switch
    expect(m('KeyE', { shiftKey: true, key: 'ㄸ' })).toBe('toggle-side');
    expect(m('KeyE')).toBeNull();
    expect(m('KeyE', { shiftKey: true, isComposing: true })).toBeNull();
    expect(matchShortcut(key('BracketLeft', { ctrlKey: true, altKey: true, shiftKey: true }), { mac: false, typing: true })).toBeNull(); // AltGr
    expect(matchShortcut(key('BracketLeft', { ctrlKey: true, altKey: true, shiftKey: true }), { mac: false, typing: false })).toBe('move-pane-left');
    expect(shortcutList(true).find((s) => s.id === 'max-pane')?.keys).toBe('⌘⇧Enter');
    expect(shortcutList(false).find((s) => s.id === 'move-pane-right')?.keys).toBe('Ctrl+Alt+⇧]');
    expect(shortcutList(true).find((s) => s.id === 'toggle-side')?.keys).toBe('⌘⇧E');
  });
  it('⌘⌥1 … ⌘⌥9 → the split pane index: by physical key (⌥ symbols, Korean input, mid-IME by code), never with Shift', () => {
    const m = (code: string, extra: Partial<ShortcutKey> = {}, opts = { mac: true, typing: true }) => matchPaneShortcut(key(code, { metaKey: true, altKey: true, ...extra }), opts);
    expect(m('Digit1', { key: '¡' })).toBe(0);
    expect(m('Digit9', { key: 'ª' })).toBe(8);
    expect(m('Digit0')).toBeNull();
    expect(m('Digit1', { altKey: false })).toBeNull(); // ⌘1 is the 고정됨 row
    expect(m('Digit1', { shiftKey: true })).toBeNull();
    expect(m('Digit1', { isComposing: true })).toBe(0);
    expect(m('Digit1', { keyCode: 229 })).toBe(0);
    expect(m('', { key: '2', isComposing: true })).toBeNull(); // mid-IME: by code only
    expect(m('Digit1', { ctrlKey: true })).toBeNull();
    expect(m('', { key: '2' })).toBe(1);
    expect(matchPaneShortcut(key('Digit3', { ctrlKey: true, altKey: true }), { mac: false, typing: false })).toBe(2);
    expect(matchPaneShortcut(key('Digit3', { ctrlKey: true, altKey: true }), { mac: false, typing: true })).toBeNull(); // AltGr
    expect(matchPinShortcut(key('Digit1', { metaKey: true, altKey: true }), true)).toBeNull();
  });
  it('Mac ⌃1 … ⌃9 / ⌃⌥1 … ⌃⌥9 match as ⌘ does (Safari keeps ⌘-digits): by code, mid-IME too; never ⌘⌃ together; off a Mac Ctrl only', () => {
    const ctrl = (code: string, extra: Partial<ShortcutKey> = {}) => key(code, { ctrlKey: true, ...extra });
    expect(matchPinShortcut(ctrl('Digit1'), true)).toBe(0);
    expect(matchPinShortcut(ctrl('Digit9', { key: '9' }), true)).toBe(8);
    expect(matchPinShortcut(ctrl('Digit1', { isComposing: true, key: 'Process' }), true)).toBe(0);
    expect(matchPinShortcut(ctrl('Digit2', { keyCode: 229 }), true)).toBe(1);
    expect(matchPinShortcut({ ...ctrl(''), key: '3', isComposing: true }, true)).toBeNull();
    expect(matchPinShortcut(ctrl('Digit1', { metaKey: true }), true)).toBeNull();
    expect(matchPinShortcut(ctrl('Digit1', { shiftKey: true }), true)).toBeNull();
    expect(matchPinShortcut(ctrl('Digit1', { altKey: true }), true)).toBeNull();
    expect(matchPaneShortcut(ctrl('Digit1', { altKey: true, key: '¡' }), { mac: true, typing: true })).toBe(0);
    expect(matchPaneShortcut(ctrl('Digit3', { altKey: true, isComposing: true }), { mac: true, typing: false })).toBe(2);
    expect(matchPaneShortcut(ctrl('Digit1', { altKey: true, metaKey: true }), { mac: true, typing: false })).toBeNull();
    // Off a Mac: Ctrl as before, ⌘ (Windows key) is not added.
    expect(matchPinShortcut(ctrl('Digit4'), false)).toBe(3);
    expect(matchPinShortcut(key('Digit4', { metaKey: true }), false)).toBeNull();
    expect(matchPinShortcut(ctrl('Digit4', { metaKey: true }), false)).toBeNull();
    expect(matchPaneShortcut(ctrl('Digit2', { altKey: true }), { mac: false, typing: false })).toBe(1);
    expect(matchPaneShortcut(key('Digit2', { metaKey: true, altKey: true }), { mac: false, typing: false })).toBeNull();
  });
  it('Safari (tab or Dock web app) shows ⌃1 on the 고정됨 rows; other Mac browsers ⌘1', () => {
    const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
    const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
    const EDGE = `${CHROME} Edg/141.0.0.0`;
    const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:144.0) Gecko/20100101 Firefox/144.0';
    expect([SAFARI, CHROME, EDGE, FIREFOX].map((userAgent) => isSafariBrowser({ userAgent }))).toEqual([true, false, false, false]);
    expect(isSafariBrowser({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0 Mobile/15E148 Safari/604.1' })).toBe(false);
    expect([pinKeyLabel(0, true, true), pinKeyLabel(8, true, false), pinKeyLabel(2, false, true), pinKeyLabel(9, true, true)]).toEqual(['⌃1', '⌘9', 'Ctrl+3', null]);
  });
});
