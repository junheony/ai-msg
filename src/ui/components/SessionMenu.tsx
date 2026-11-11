import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { SessionEntry } from '../../shared/session-types';

/** A Grok Bot app conversation: `source`, or (an index written before `source` existed) its `grokbot-` id. */
export const isGrokBotEntry = (s: { source?: SessionEntry['source']; sessionId?: string }): boolean => s.source === 'grokbot' || !!s.sessionId?.startsWith('grokbot-');

/**
 * Why deck cannot delete this session (null = it can): the trash only moves Claude transcripts. GPT / Gemini /
 * Codex-app sessions live in those tools' own folders, which deck never writes.
 */
export function deleteBlockedReason(s: Pick<SessionEntry, 'imported' | 'engine' | 'account'> & { source?: SessionEntry['source']; sessionId?: string }): string | null {
  if (isGrokBotEntry(s)) return 'Grok Bot 앱 기록은 MSG에서 지울 수 없어요';
  if (s.imported && s.engine === 'grok') return 'Grok CLI 기록은 MSG에서 지울 수 없어요';
  if (s.imported && s.engine === 'gemini') return 'agy 기록은 MSG에서 지울 수 없어요';
  if (s.imported) return 'Codex 앱 기록은 MSG에서 지울 수 없어요';
  if (s.engine === 'codex' || s.account === 'gpt') return 'GPT 대화 기록은 Codex 폴더에 있어 MSG에서 지울 수 없어요';
  if (s.engine === 'hermes' || s.account === 'hermes') return 'Hermes 대화 기록은 MSG에서 지울 수 없어요';
  if (s.engine === 'gemini') return 'Gemini 대화 기록은 MSG에서 지울 수 없어요';
  if (s.engine === 'grok') return 'Grok 대화 기록은 MSG에서 지울 수 없어요';
  return null;
}

/** 삭제 deck cannot do: disabled, with the reason as a second line (a touch screen shows no title tooltip). */
export function BlockedDeleteItem({ reason }: { reason: string }) {
  const id = useId();
  return (
    <button type="button" role="menuitem" className="danger" aria-disabled="true" aria-label="삭제…" aria-describedby={id} title={reason}>
      삭제…<span id={id} className="menu-note">{reason}</span>
    </button>
  );
}

/** Roving focus: the item index a key moves to (wrapping), or null for keys the menu does not move on. */
export function menuStep(current: number, key: string, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowDown') return current < 0 ? 0 : (current + 1) % count;
  if (key === 'ArrowUp') return current < 0 ? count - 1 : (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

const ITEMS = '[role^="menuitem"]'; // menuitemcheckbox / menuitemradio rows too

/** Gap a lifted menu keeps from the window's edges. */
const EDGE = 8;

/**
 * Lifts an open menu out of the boxes that clip it: it stays where its CSS puts it (under or over its button), but as
 * `position: fixed`, moved back inside the window when it would cross an edge. Without this a menu in the session
 * column (overflow: auto) was cut where the column ends — a long folder name in the + menu reached under the left
 * nav. Re-placed on resize, on a scroll outside the menu, and when its size changes.
 */
function useViewportPlacement(ref: { current: HTMLElement | null }, on: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const place = () => {
      for (const k of ['position', 'left', 'top', 'right', 'bottom'] as const) el.style[k] = '';
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return; // not laid out (jsdom, display: none)
      const left = Math.max(EDGE, Math.min(r.left, window.innerWidth - r.width - EDGE));
      const top = Math.max(EDGE, Math.min(r.top, window.innerHeight - r.height - EDGE));
      Object.assign(el.style, { position: 'fixed', right: 'auto', bottom: 'auto', left: '0px', top: '0px' });
      // A transformed / contained ancestor moves the fixed origin: measure where 0,0 landed and offset by it.
      const o = el.getBoundingClientRect();
      el.style.left = `${left - o.left}px`;
      el.style.top = `${top - o.top}px`;
    };
    place();
    const onScroll = (e: Event) => { if (!(e.target instanceof Node && el.contains(e.target))) place(); };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place());
    ro?.observe(el);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
      ro?.disconnect();
    };
  }, [on]);
}

/**
 * A row / title menu (the sidebar ⋯, the chat title ⌄): the first item takes focus, ↑/↓ (Home/End) move it, Enter
 * activates (a button), Esc or Tab closes and Esc puts focus back on the button that opened it (the sibling with
 * aria-haspopup="menu", or `opener`). A click outside closes it too. `modal` (the phone's bottom sheet, a dialog around
 * the list): Tab / Shift+Tab wrap over the items instead of closing, and a press anywhere in the dialog stays inside.
 */
export function MenuList({ className = 'session-menu', label, onClose, opener, modal = false, children }: { className?: string; label?: string; onClose: () => void; opener?: () => HTMLElement | null; modal?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const trigger = () => (opener ? opener() : ref.current?.parentElement?.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? null);
  // The phone's bottom sheet (modal) is placed by its own dialog.
  useViewportPlacement(ref, !modal);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(ITEMS)?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      const inside = modal ? ref.current?.parentElement : ref.current;
      if (!inside?.contains(t) && !trigger()?.contains(t)) closeRef.current();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      const t = trigger();
      onClose();
      t?.focus();
      return;
    }
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []);
    if (e.key === 'Tab') {
      if (!modal) { onClose(); return; }
      const next = menuStep(items.indexOf(document.activeElement as HTMLElement), e.shiftKey ? 'ArrowUp' : 'ArrowDown', items.length);
      e.preventDefault();
      if (next !== null) items[next]?.focus();
      return;
    }
    const next = menuStep(items.indexOf(document.activeElement as HTMLElement), e.key, items.length);
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
  };
  return (
    <div ref={ref} className={className} role="menu" aria-label={label} onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}
