import type { DesignRefsResponse } from '../../../shared/design-types';

export interface DesignApi { get(): Promise<DesignRefsResponse> }

export const liveDesignApi: DesignApi = {
  async get() {
    const response = await fetch('/api/hub/design-refs', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (response.status === 404) throw new Error('이 서버에는 아직 디자인 갤러리가 없어요. 서버가 업데이트되면 여기에 실려요.');
    if (!response.ok) throw new Error(`서버가 응답하지 않았어요 (${response.status}). 잠시 뒤 다시 불러와 보세요.`);
    const body = await response.json() as Partial<DesignRefsResponse>;
    if (!Array.isArray(body.items) || typeof body.file !== 'string') throw new Error('서버 응답이 디자인 갤러리 형식과 달라요. 서버가 업데이트되면 다시 불러와 보세요.');
    return body as DesignRefsResponse;
  },
};
