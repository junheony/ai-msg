import type { WikiDoc, WikiIndex, WikiSearch } from '../../../shared/wiki-types';

export interface WikiApi {
  index(): Promise<WikiIndex>;
  doc(path: string): Promise<WikiDoc | null>;
  search(q: string): Promise<WikiSearch>;
}

async function get<T>(query: string, allow404 = false): Promise<T | null> {
  const response = await fetch(`/api/hub/wiki${query}`, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } });
  if (response.status === 404 && allow404) return null;
  if (response.status === 404) throw new Error('이 서버에는 아직 위키 탭이 없어요. 서버가 업데이트되면 여기에 실려요.');
  if (!response.ok) throw new Error(`서버가 응답하지 않았어요 (${response.status}). 잠시 뒤 다시 불러와 보세요.`);
  return await response.json() as T;
}

export const liveWikiApi: WikiApi = {
  async index() {
    const body = await get<Partial<WikiIndex>>('');
    if (!body || !Array.isArray(body.docs) || typeof body.file !== 'string') throw new Error('서버 응답이 위키 형식과 달라요. 서버가 업데이트되면 다시 불러와 보세요.');
    return body as WikiIndex;
  },
  doc: (path) => get<WikiDoc>(`?path=${encodeURIComponent(path)}`, true),
  async search(q) {
    const body = await get<Partial<WikiSearch>>(`?q=${encodeURIComponent(q)}`);
    if (!body || !Array.isArray(body.hits)) throw new Error('서버 응답이 위키 형식과 달라요.');
    return body as WikiSearch;
  },
};
