/** 실시간 플로우 감시 reads: `GET /api/hub/flow` (the server holds the streams), `POST` to replace the symbol list. */
import type { FlowConfig, FlowSnapshot, FlowUniverseView } from '../../../shared/flow-types';

export const FLOW_POLL_MS = 3_000;
export interface FlowApi {
  snapshot(): Promise<FlowSnapshot>;
  save(csrf: string, config: FlowConfig): Promise<FlowConfig>;
  /** The 크라임 감시 universe for the picker (read once per screen). */
  universe?(): Promise<FlowUniverseView>;
}
async function body<T>(res: Response): Promise<T> {
  const b = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(b?.error ?? `요청 실패 (${res.status})`);
  if (!b) throw new Error('빈 응답');
  return b;
}
export const liveFlowApi: FlowApi = {
  universe: async () => body<FlowUniverseView>(await fetch('/api/hub/flow/universe', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })),
  snapshot: async () => body<FlowSnapshot>(await fetch('/api/hub/flow', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })),
  save: async (csrf, config) => (await body<{ config: FlowConfig }>(await fetch('/api/hub/flow', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-msg-csrf': csrf }, body: JSON.stringify(config) }))).config,
};
