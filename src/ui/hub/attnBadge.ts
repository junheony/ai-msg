/**
 * 확인 필요 배지: the rail lives outside the hub page (App → HubRail), the list is built inside it (HubView, from the
 * controls feed). HubView publishes the length of the one list it builds — the same `attentionOf` result the page shows —
 * and the rail reads it here. Nothing else counts: the badge is never a second count of its own.
 *
 * null = no list right now (the flag is off, the hub is not on screen, or nothing was published yet): the rail shows no
 * badge rather than an old number. 0 shows no badge either.
 */
import { useSyncExternalStore } from 'react';

let count: number | null = null;
const subs = new Set<() => void>();

export function publishAttention(n: number | null): void {
  if (n === count) return;
  count = n;
  for (const f of subs) f();
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const get = () => count;
export function useAttentionCount(): number | null { return useSyncExternalStore(subscribe, get, get); }
/** Tests only. */
export function resetAttention(): void { publishAttention(null); }
