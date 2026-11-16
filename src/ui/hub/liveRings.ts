/**
 * 메뉴 중복 제거 (2026-11-16): the 개요's bot rail stopped being a menu, so the ring that said 작업 중 / 정하실 일 moved to the
 * sidebar and tab bar icons. Those live outside the 개요 (App → HubRail) and get only the status feed; the moving runs and the
 * open decisions are read by the 개요. It publishes the counts here and the rail reads them.
 *
 * A count older than FRESH_MS is dropped (the 개요 is not on screen to re-read it), so a ring never spins on an old reading —
 * the rail then shows what the status feed alone knows (장애 / 주의).
 */
import { useSyncExternalStore } from 'react';
import type { HubModeId } from '../../shared/hub-types';

export interface LiveCount { work: number; wait: number }
type Snap = { at: number; by: Partial<Record<HubModeId, LiveCount>> } | null;

export const FRESH_MS = 3 * 60_000;
let snap: Snap = null;
const subs = new Set<() => void>();

export function publishLive(by: Partial<Record<HubModeId, LiveCount>>, at = Date.now()): void {
  const prev = snap?.by ?? {};
  const same = snap && Object.keys(by).length === Object.keys(prev).length
    && (Object.keys(by) as HubModeId[]).every((k) => prev[k]?.work === by[k]?.work && prev[k]?.wait === by[k]?.wait);
  snap = { at, by: same ? prev : by };
  if (!same) for (const f of subs) f();
}

/** The counts for one bot, or zero when nothing fresh was published. */
export function liveOf(id: HubModeId | null, now = Date.now()): LiveCount {
  if (!id || !snap || now - snap.at > FRESH_MS) return { work: 0, wait: 0 };
  return snap.by[id] ?? { work: 0, wait: 0 };
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const get = () => snap;
export function useLive(): Snap { return useSyncExternalStore(subscribe, get, get); }

/** Tests only. */
export function resetLive(): void { snap = null; for (const f of subs) f(); }
