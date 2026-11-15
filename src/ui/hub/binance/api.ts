/** 내 바이낸스: one read from MSG's own server (`GET /api/hub/binance`), which holds the read-only key and its minute cache. */
import { useEffect, useState } from 'react';
import type { BinanceAccountView } from '../../../shared/binance-types';
import { loadErrorText } from '../plain';

export interface BinanceApi { account(): Promise<BinanceAccountView> }

export const liveBinanceApi: BinanceApi = {
  account: async () => {
    const res = await fetch('/api/hub/binance', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } });
    const body = (await res.json().catch(() => null)) as (BinanceAccountView & { error?: string }) | null;
    if (!res.ok || !body || typeof body.state !== 'string') throw new Error(body?.error ?? `요청 실패 (${res.status})`);
    return body;
  },
};

/** The server reads Binance at most once a minute; asking more often would only return the cached answer. */
export const BINANCE_POLL_MS = 60_000;

export interface BinanceFeed { view: BinanceAccountView | null; error: string | null }

/**
 * Polls only while the Trading room is open (`enabled`) and the browser tab is visible — Binance is never read for a
 * page nobody is looking at. Coming back to the tab reads at once.
 */
export function useBinanceFeed(api: BinanceApi = liveBinanceApi, enabled = true): BinanceFeed {
  const [feed, setFeed] = useState<BinanceFeed>({ view: null, error: null });
  useEffect(() => {
    if (!enabled) return;
    let alive = true, busy = false, timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const poll = async () => {
      clearTimeout(timer);
      if (hidden() || busy) return;
      busy = true;
      try { const view = await api.account(); if (alive) setFeed({ view, error: null }); }
      catch (e: unknown) { if (alive) setFeed((f) => ({ view: f.view, error: loadErrorText(e) })); }
      finally { busy = false; if (alive && !hidden()) timer = setTimeout(() => { void poll(); }, BINANCE_POLL_MS); }
    };
    const onVis = () => { if (!hidden()) void poll(); else clearTimeout(timer); };
    document.addEventListener('visibilitychange', onVis);
    void poll();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [api, enabled]);
  return feed;
}
