/** 리스크 바: one read from MSG's own server (`GET /api/hub/risk`), polled only while the Trading room is open. */
import { useEffect, useState } from 'react';
import { loadErrorText } from '../plain';
import type { RiskView } from '../../../shared/risk-types';

export interface RiskApi { risk(): Promise<RiskView> }

export const liveRiskApi: RiskApi = {
  risk: async () => {
    const res = await fetch('/api/hub/risk', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } });
    const body = (await res.json().catch(() => null)) as (RiskView & { error?: string }) | null;
    if (!res.ok || !body || typeof body.state !== 'string') throw new Error(body?.error ?? `요청 실패 (${res.status})`);
    return body;
  },
};

export const RISK_POLL_MS = 60_000;

export interface RiskFeed { view: RiskView | null; error: string | null }

export function useRiskFeed(api: RiskApi = liveRiskApi, enabled = true): RiskFeed {
  const [feed, setFeed] = useState<RiskFeed>({ view: null, error: null });
  useEffect(() => {
    if (!enabled) return;
    let alive = true, busy = false, timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const poll = async () => {
      clearTimeout(timer);
      if (hidden() || busy) return;
      busy = true;
      try { const view = await api.risk(); if (alive) setFeed({ view, error: null }); }
      catch (e: unknown) { if (alive) setFeed((f) => ({ view: f.view, error: loadErrorText(e) })); }
      finally { busy = false; if (alive && !hidden()) timer = setTimeout(() => { void poll(); }, RISK_POLL_MS); }
    };
    const onVis = () => { if (!hidden()) void poll(); else clearTimeout(timer); };
    document.addEventListener('visibilitychange', onVis);
    void poll();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [api, enabled]);
  return feed;
}
