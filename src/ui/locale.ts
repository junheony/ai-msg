import { useSyncExternalStore } from 'react';
import { parseEdition, type Edition } from '../shared/edition';
import { EN } from './i18n/en/shell';

/**
 * Edition + language of this browser. The owner edition is Korean and has no toggle (the screen stays as it was). The
 * sale edition is English first with a Korean toggle; the choice is kept in this browser. The server's `/api/me` says
 * which edition it runs (`MSG_EDITION`); the last answer is remembered so a reload paints in the right language at once.
 */
export type Locale = 'ko' | 'en';
export const EDITION_KEY = 'deck.edition';
export const LOCALE_KEY = 'deck.locale';

const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* not kept */ } };

let edition: Edition = parseEdition(read(EDITION_KEY) ?? (typeof import.meta !== 'undefined' ? (import.meta as { env?: { VITE_MSG_EDITION?: string } }).env?.VITE_MSG_EDITION : undefined));
let chosen: Locale | null = read(LOCALE_KEY) === 'ko' ? 'ko' : read(LOCALE_KEY) === 'en' ? 'en' : null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const getEdition = (): Edition => edition;
export const getLocale = (): Locale => (edition === 'sale' ? chosen ?? 'en' : 'ko');

export function setEdition(e: Edition): void {
  if (e === edition) return;
  edition = e;
  write(EDITION_KEY, e);
  emit();
}
/** Sale edition only; the owner edition stays Korean. */
export function setLocale(l: Locale): void {
  if (edition !== 'sale' || l === getLocale()) return;
  chosen = l;
  write(LOCALE_KEY, l);
  emit();
}
/** Test hook: back to the owner edition with nothing remembered. */
export function resetLocale(e: Edition = 'owner'): void { edition = e; chosen = null; emit(); }

export const useEdition = (): Edition => useSyncExternalStore(subscribe, getEdition, getEdition);
export const useLocale = (): Locale => useSyncExternalStore(subscribe, getLocale, getLocale);

/**
 * The screen text for a Korean source string: itself in Korean, the English line from the dictionary otherwise. A string
 * with no entry falls back to the Korean (never blank, never a key). `{name}` placeholders take `vars`.
 */
export function tr(ko: string, vars?: Record<string, string | number>): string {
  const s = getLocale() === 'en' ? EN[ko] ?? ko : ko;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
