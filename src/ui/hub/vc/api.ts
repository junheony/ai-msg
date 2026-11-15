/** VC / 토큰 레이어: `GET /api/hub/edge-vc` (코어 홀드 출구 사다리 · FDV · 언락). Trading room 이 열려 있을 때만 읽는다. */
import { useEffect, useState } from 'react';
import { loadErrorText } from '../plain';
import type { EdgeVcView } from '../../../server/hub/edgeVc';

export type { EdgeVcView };
export interface EdgeVcApi { get(symbols?: readonly string[]): Promise<EdgeVcView> }

export const liveEdgeVcApi: EdgeVcApi = {
  get: async (symbols = []) => {
    const q = symbols.length ? `?symbols=${encodeURIComponent(symbols.join(','))}` : '';
    const res = await fetch(`/api/hub/edge-vc${q}`, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(25_000), headers: { accept: 'application/json' } });
    const body = (await res.json().catch(() => null)) as (EdgeVcView & { error?: string }) | null;
    if (!res.ok || !body || !Array.isArray(body.core)) throw new Error(body?.error ?? `요청 실패 (${res.status})`);
    return body;
  },
};

export const EDGE_VC_POLL_MS = 120_000;
export interface EdgeVcFeed { view: EdgeVcView | null; error: string | null }

export function useEdgeVcFeed(api: EdgeVcApi = liveEdgeVcApi, enabled = true, symbols: readonly string[] = []): EdgeVcFeed {
  const [feed, setFeed] = useState<EdgeVcFeed>({ view: null, error: null });
  const key = symbols.join(',');
  useEffect(() => {
    if (!enabled) return;
    let alive = true, busy = false, timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const poll = async () => {
      clearTimeout(timer);
      if (hidden() || busy) return;
      busy = true;
      try { const view = await api.get(key ? key.split(',') : []); if (alive) setFeed({ view, error: null }); }
      catch (e: unknown) { if (alive) setFeed((f) => ({ view: f.view, error: loadErrorText(e) })); }
      finally { busy = false; if (alive && !hidden()) timer = setTimeout(() => { void poll(); }, EDGE_VC_POLL_MS); }
    };
    const onVis = () => { if (!hidden()) void poll(); else clearTimeout(timer); };
    document.addEventListener('visibilitychange', onVis);
    void poll();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [api, enabled, key]);
  return feed;
}
