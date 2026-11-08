/**
 * 대시보드 코드의 `fetch(` 는 빌드 때 이 함수로 바뀐다(nexus-native.vite.ts).
 *  - `/api/…` 같은 뿌리 절대 주소 → 허브의 읽기 전용 프록시 `/hub/p/nexus/api/…`
 *  - GET/HEAD 가 아닌 요청은 보내지 않고 403 응답을 지어 돌려준다 + `nexus:readonly` 이벤트 —
 *    화면은 "읽기 전용" 띠로 알린다. 대시보드의 쓰기 버튼(알림 켜기·토글)이 허브에서 조용히 성공한 척하지 않게.
 */
export const NEXUS_PROXY = '/hub/p/nexus';
export const READONLY_EVENT = 'nexus:readonly';

export function nexusApiUrl(u: string): string {
  if (u.startsWith('/') && !u.startsWith('//') && !u.startsWith(NEXUS_PROXY + '/') && !u.startsWith('/hub/')) return NEXUS_PROXY + u;
  return u;
}

export function __nxFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let url: string;
  let method = init?.method;
  if (typeof input === 'string') url = input;
  else if (input instanceof URL) url = input.href;
  else { url = input.url; method = method ?? input.method; }
  method = (method ?? 'GET').toUpperCase();
  const target = nexusApiUrl(url);
  if (method !== 'GET' && method !== 'HEAD') {
    try {
      window.dispatchEvent(new CustomEvent(READONLY_EVENT, { detail: { url: target, method } }));
    } catch { /* non-browser */ }
    return Promise.resolve(new Response(JSON.stringify({ ok: false, error: 'read_only', detail: '허브 안의 NEXUS 는 읽기 전용이다' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    }));
  }
  if (typeof input === 'string' || input instanceof URL) return fetch(target, init);
  return fetch(new Request(target, input), init);
}
