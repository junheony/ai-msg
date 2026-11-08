/**
 * 포지션 코칭: one read of MSG's own server (`GET /api/hub/binance/coach`, same login cookie as the account read).
 * The server builds the cards at most once a minute and its FDV / candle sources are cached longer, so the panel asks
 * every 5 minutes, only while the Trading room is open, the tab is visible and there is at least one position.
 */
import { useEffect, useState } from 'react';
import type { BinanceCoachView } from '../../../shared/binance-coach-types';

export interface BinanceCoachApi { coach(): Promise<BinanceCoachView> }

export const liveBinanceCoachApi: BinanceCoachApi = {
  coach: async () => {
    const res = await fetch('/api/hub/binance/coach', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(30_000), headers: { accept: 'application/json' } });
    const body = (await res.json().catch(() => null)) as (BinanceCoachView & { error?: string }) | null;
    if (!res.ok || !body || !Array.isArray(body.positions)) throw new Error(body?.error ?? `요청 실패 (${res.status})`);
    return body;
  },
};

export const COACH_POLL_MS = 5 * 60_000;

export interface BinanceCoachFeed { view: BinanceCoachView | null; error: string | null; loading: boolean }

export function useBinanceCoachFeed(api: BinanceCoachApi = liveBinanceCoachApi, enabled = true): BinanceCoachFeed {
  const [feed, setFeed] = useState<BinanceCoachFeed>({ view: null, error: null, loading: false });
  useEffect(() => {
    if (!enabled) return;
    let alive = true, busy = false, timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const poll = async () => {
      clearTimeout(timer);
      if (hidden() || busy) return;
      busy = true;
      setFeed((f) => ({ ...f, loading: true }));
      try { const view = await api.coach(); if (alive) setFeed({ view, error: null, loading: false }); }
      catch (e: unknown) { if (alive) setFeed((f) => ({ view: f.view, error: e instanceof Error ? e.message : String(e), loading: false })); }
      finally { busy = false; if (alive && !hidden()) timer = setTimeout(() => { void poll(); }, COACH_POLL_MS); }
    };
    const onVis = () => { if (!hidden()) void poll(); else clearTimeout(timer); };
    document.addEventListener('visibilitychange', onVis);
    void poll();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [api, enabled]);
  return feed;
}
