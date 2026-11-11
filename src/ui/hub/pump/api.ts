/** 운전 역분해 read: `GET /api/hub/pump` (the server reads ~/job-pump-casestudy in place; nothing here writes). */
import type { PumpView } from '../../../shared/pump-types';

export const PUMP_POLL_MS = 30_000;
export interface PumpApi { view(): Promise<PumpView> }
export const livePumpApi: PumpApi = {
  view: async () => {
    const res = await fetch('/api/hub/pump', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
    const b = (await res.json().catch(() => null)) as (PumpView & { error?: string }) | null;
    if (!res.ok) throw new Error(b?.error ?? `요청 실패 (${res.status})`);
    if (!b) throw new Error('빈 응답');
    return b;
  },
};
