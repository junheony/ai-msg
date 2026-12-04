import { useEffect, useState } from 'react';
import type { InfraView } from '../../shared/infra-health';

const POLL_MS = 60_000;

/** 개요 인프라 상태판 (GET /api/hub/infra). null = not read (no route, bad answer, or the hub is not this build). */
export async function fetchInfra(): Promise<InfraView | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const r = await fetch('/api/hub/infra', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (!r.ok) return null;
    const b = await r.json() as Partial<InfraView> | null;
    return b && Array.isArray(b.devices) && b.tailnet && Array.isArray(b.tailnet.devices) ? b as InfraView : null;
  } catch { return null; }
}

/** The board's data, polled every minute. undefined until the first answer (the strip stays quiet), null = could not read. */
export function useInfra(): InfraView | null | undefined {
  const [v, setV] = useState<InfraView | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const pull = () => { void fetchInfra().then((x) => { if (live) setV((prev) => x ?? (prev ?? null)); }); };
    pull();
    const id = window.setInterval(pull, POLL_MS);
    return () => { live = false; window.clearInterval(id); };
  }, []);
  return v;
}
