/** 융합 제안 랭킹 `GET /api/hub/entry/fusion` — a read-only view of tr-fusion's ranking.json (written elsewhere, paper only). A missing or broken file = empty list. */
import { readFile, stat } from 'node:fs/promises';
import { EMPTY_FUSION, parseFusionRanking, type FusionRanking } from '../../shared/fusion-ranking';

export const FUSION_PATH = '/api/hub/entry/fusion';
const MAX_BYTES = 512 * 1024;
export interface FusionRankingService { view(): Promise<FusionRanking> }

export function createFusionRanking(deps: { file: string; now?: () => number }): FusionRankingService {
  const now = deps.now ?? Date.now;
  return {
    async view() {
      try {
        const s = await stat(deps.file);
        if (!s.isFile() || s.size > MAX_BYTES) return EMPTY_FUSION;
        return parseFusionRanking(JSON.parse(await readFile(deps.file, 'utf8')), now());
      } catch { return EMPTY_FUSION; }
    },
  };
}

export async function serveFusion(svc: FusionRankingService, method: string | undefined, res: import('node:http').ServerResponse): Promise<void> {
  if (method !== 'GET' && method !== 'HEAD') { res.statusCode = 405; res.setHeader('content-type', 'application/json'); res.end('{"error":"method not allowed"}'); return; }
  const body = JSON.stringify(await svc.view());
  res.statusCode = 200; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(method === 'HEAD' ? undefined : body);
}
