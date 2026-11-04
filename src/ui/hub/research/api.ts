import type { ResearchResponse } from '../../../shared/research-types';

export interface ResearchApi { get(): Promise<ResearchResponse> }

export const liveResearchApi: ResearchApi = {
  async get() {
    const response = await fetch('/api/hub/research', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (response.status === 404) throw new Error('이 서버에는 아직 리서치 자료가 없어요. 서버가 업데이트되면 여기에 글이 실려요.');
    if (!response.ok) throw new Error(`서버가 응답하지 않았어요 (${response.status}). 잠시 뒤 다시 불러와 보세요.`);
    const body = await response.json() as Partial<ResearchResponse>;
    // A proxy or an older build can answer 200 with something else; one panel must not take the whole page down with it.
    if (!Array.isArray(body.articles) || !Array.isArray(body.sources) || !body.files || !body.skipped) throw new Error('서버 응답이 리서치 자료 형식과 달라요. 서버가 업데이트되면 다시 불러와 보세요.');
    return body as ResearchResponse;
  },
};
