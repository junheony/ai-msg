/**
 * 이벤트 제안 `GET /api/hub/entry/events` — tr-fusion 이 쓴 파일을 **읽기만** 한다 (계약: analysis/plan/event-proposal.schema.md @ 02c8938).
 * 매 요청마다 파일을 다시 읽는다(캐시 없음) — 그래서 status.json 만 바뀌어도 코드 변경이나 재시작 없이 북 요약이 바뀐다.
 * 없거나 깨진 파일은 던지지 않고 state:'missing' 으로 답한다. 쓰기·주문·제어 없음.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { buildEventsView, EMPTY_EVENTS, type EventsView } from '../../shared/event-proposals';

export const EVENTS_PATH = '/api/hub/entry/events';
const MAX_BYTES = 2 * 1024 * 1024;
export interface EventProposalsService { view(): Promise<EventsView> }
export interface EventProposalsDeps {
  /** `<entryStateDir>/fusion-ev` — events.json 이 있는 곳. */ evDir: string;
  /** `<entryStateDir>/fusion` — status.json · ranking.json (북 요약). */ fusionDir: string;
  /** `~/tr-fusion/prereg` — 동결 규칙(contentSha256). 없으면 해시 대조는 북의 sha256 으로만. */ preregDir?: string;
  now?: () => number;
}

async function readJson(file: string): Promise<{ raw: unknown; mtime: number } | null> {
  try {
    const s = await stat(file);
    if (!s.isFile() || s.size > MAX_BYTES) return null;
    return { raw: JSON.parse(await readFile(file, 'utf8')), mtime: s.mtimeMs };
  } catch { return null; }
}

/** `<id>_<날짜>.json` 의 `id` → `contentSha256`. 날짜가 여러 개면 나중 것이 이긴다. */
async function readPrereg(dir: string | undefined): Promise<Record<string, string>> {
  if (!dir) return {};
  const out: Record<string, string> = {};
  try {
    for (const f of (await readdir(dir)).filter((n) => /^[a-z0-9_]+_\d{8}\.json$/.test(n)).sort()) {
      const j = await readJson(path.join(dir, f));
      const o = j?.raw && typeof j.raw === 'object' ? (j.raw as Record<string, unknown>) : null;
      if (o && typeof o.id === 'string' && typeof o.contentSha256 === 'string') out[o.id] = o.contentSha256;
    }
  } catch { /* none */ }
  return out;
}

export function createEventProposals(deps: EventProposalsDeps): EventProposalsService {
  const now = deps.now ?? Date.now;
  return {
    async view() {
      try {
        const ev = await readJson(path.join(deps.evDir, 'events.json'));
        const status: Array<{ from: string; raw: unknown }> = [];
        for (const [from, file] of [['fusion/status.json', path.join(deps.fusionDir, 'status.json')], ['fusion/ranking.json', path.join(deps.fusionDir, 'ranking.json')], ['fusion-ev/status.json', path.join(deps.evDir, 'status.json')]] as const) {
          const j = await readJson(file); if (j) status.push({ from, raw: j.raw });
        }
        return buildEventsView({ events: ev?.raw ?? null, fileAt: ev?.mtime ?? null, status, preregSha: await readPrereg(deps.preregDir), now: now() });
      } catch { return { ...EMPTY_EVENTS, at: now() }; }
    },
  };
}

export async function serveEvents(svc: EventProposalsService, method: string | undefined, res: import('node:http').ServerResponse): Promise<void> {
  if (method !== 'GET' && method !== 'HEAD') { res.statusCode = 405; res.setHeader('content-type', 'application/json'); res.end('{"error":"method not allowed"}'); return; }
  const body = JSON.stringify(await svc.view());
  res.statusCode = 200; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(method === 'HEAD' ? undefined : body);
}
