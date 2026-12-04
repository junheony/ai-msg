/** 이벤트 제안 `GET /api/hub/entry/events` — a read-only view of tr-fusion's events.json (written elsewhere, paper only). A missing or broken file = empty list. */
import { readFile, stat } from 'node:fs/promises';
import { EMPTY_EVENTS, parseEventRanking, type EventRanking } from '../../shared/event-proposals';

export const EVENTS_PATH = '/api/hub/entry/events';
const MAX_BYTES = 1024 * 1024;
export interface EventProposalsService { view(): Promise<EventRanking> }

export function createEventProposals(deps: { file: string; now?: () => number }): EventProposalsService {
  const now = deps.now ?? Date.now;
  return {
    async view() {
      try {
        const s = await stat(deps.file);
        if (!s.isFile() || s.size > MAX_BYTES) return EMPTY_EVENTS;
        return parseEventRanking(JSON.parse(await readFile(deps.file, 'utf8')), now());
      } catch { return EMPTY_EVENTS; }
    },
  };
}

export async function serveEvents(svc: EventProposalsService, method: string | undefined, res: import('node:http').ServerResponse): Promise<void> {
  if (method !== 'GET' && method !== 'HEAD') { res.statusCode = 405; res.setHeader('content-type', 'application/json'); res.end('{"error":"method not allowed"}'); return; }
  const body = JSON.stringify(await svc.view());
  res.statusCode = 200; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(method === 'HEAD' ? undefined : body);
}
