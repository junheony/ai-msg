import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrgSnapshot } from '../../shared/org-types';

const POLL_MS = 30_000;

/** The org loop's state for the 운영 고리 (GET /api/hub/org). null = not read (no route, no files, or a bad answer): the
 *  map then shows those roles as 연결 안 됨 and runs on the hub's own feeds. */
export async function fetchOrg(): Promise<OrgSnapshot | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const r = await fetch('/api/hub/org', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (!r.ok) return null;
    const b = await r.json() as Partial<OrgSnapshot> | null;
    return b && b.linked === true && Array.isArray(b.jobs) ? b as OrgSnapshot : null;
  } catch { return null; }
}

/**
 * The org state, polled every 30 s, and a way to read it again now (after one of the 운영 고리's buttons). The state is
 * undefined until the first answer, so the map can say 읽는 중 instead of 연결 안 됨 for those first seconds.
 */
export function useOrgFeed(): { org: OrgSnapshot | null | undefined; refresh: () => void } {
  const [org, setOrg] = useState<OrgSnapshot | null | undefined>(undefined);
  const pullRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    let live = true;
    const pull = () => { void fetchOrg().then((o) => { if (live) setOrg(o); }); };
    pullRef.current = pull;
    pull();
    const id = window.setInterval(pull, POLL_MS);
    return () => { live = false; pullRef.current = () => undefined; window.clearInterval(id); };
  }, []);
  const refresh = useCallback(() => pullRef.current(), []);
  return { org, refresh };
}

/** undefined until the first answer, so the map can say 읽는 중 instead of 연결 안 됨 for those first seconds. */
export function useOrg(): OrgSnapshot | null | undefined {
  return useOrgFeed().org;
}
