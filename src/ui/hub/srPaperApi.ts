import { useEffect, useState } from 'react';
import type { SrPaperView } from '../../shared/sr-paper';

const POLL_MS = 60_000;

/** 트레이딩 요약 「SR · 켈리 페이퍼」 (GET /api/hub/sr-paper). null = 읽지 못함 (라우트 없음 · 잘못된 답 · 이 허브 빌드가 아님). */
export async function fetchSrPaper(): Promise<SrPaperView | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const r = await fetch('/api/hub/sr-paper', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (!r.ok) return null;
    const b = await r.json() as Partial<SrPaperView> | null;
    return b && Array.isArray(b.books) && b.snapshots && typeof b.generatedAt === 'string' ? b as SrPaperView : null;
  } catch { return null; }
}

export interface SrPaperApi { read: () => Promise<SrPaperView | null> }
export const liveSrPaperApi: SrPaperApi = { read: fetchSrPaper };

/** 화면 데이터, 1분마다. undefined = 첫 답 전 (자리만), null = 읽지 못함 (이전 값이 있으면 그걸 유지). */
export function useSrPaper(api: SrPaperApi = liveSrPaperApi, enabled = true): SrPaperView | null | undefined {
  const [v, setV] = useState<SrPaperView | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    const pull = () => { void api.read().then((x) => { if (live) setV((prev) => x ?? (prev ?? null)); }); };
    pull();
    const id = window.setInterval(pull, POLL_MS);
    return () => { live = false; window.clearInterval(id); };
  }, [api, enabled]);
  return v;
}
