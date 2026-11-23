export const APP_TITLE = 'MSG';

/**
 * The browser tab / PWA window title: the focused chat's title (Desktop shows it in the window bar), after the
 * status mark — ● while any turn runs, ✓ when one finished while the tab was hidden. `waiting` (승인 대기, the
 * needsYou list's count) leads as "(2)", the way a mail tab shows unread, so a background tab says a session is stuck.
 */
export function tabTitle(mark: '●' | '✓' | null, chat: string | null | undefined, waiting = 0): string {
  const name = chat?.trim();
  const base = name ? `${name} — ${APP_TITLE}` : APP_TITLE;
  const marked = mark ? `${mark} ${base}` : base;
  return waiting > 0 ? `(${waiting}) ${marked}` : marked;
}
