/**
 * 허브 안 NEXUS 네이티브 주소 — 서버(수집기 링크)와 브라우저(라우터)가 같은 규칙을 쓴다.
 *   대시보드 /crime?sym=GMT#x  ↔  허브 /?hub=nexus&nx=/crime&sym=GMT#x
 * `hub`·`nx` 두 키만 허브 몫. 대시보드 질의는 그대로 맨 위에 둔다(화면이 location.search 로 읽는다).
 */
export const NX_PARAM = 'nx';
export const HUB_PARAM = 'hub';
export const NEXUS_PROXY_PREFIX = '/hub/p/nexus';
/** 프록시가 그대로 흘려보내는 자원 뿌리 — 화면이 아니다 */
export const NEXUS_PASS_RE = /^\/(api|_next|icons|logos|static|sw\.js|manifest)(\/|$|\?)/;

export const normNxPath = (p: string): string => {
  let s = p || '/';
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
  return s;
};

/** 대시보드 href → 허브 주소. `withHub` 면 `hub=nexus` 를 앞에 둔다(허브 밖에서 모드까지 여는 깊은 링크). */
export function nexusNativeHref(dashHref: string, withHub = true): string {
  const u = new URL(dashHref, 'http://nx.local');
  const sp = new URLSearchParams();
  if (withHub) sp.set(HUB_PARAM, 'nexus');
  sp.set(NX_PARAM, normNxPath(u.pathname));
  for (const [k, v] of u.searchParams) if (k !== NX_PARAM && k !== HUB_PARAM) sp.append(k, v);
  return `/?${sp.toString().replace(/%2F/g, '/')}${u.hash}`;
}

export interface NexusParsed { path: string; search: URLSearchParams; hash: string }

/** 허브 주소 → 대시보드 위치. `nx=/a?b=1` 옛 꼴도 받는다. */
export function parseNexusNative(u: URL): NexusParsed {
  const sp = new URLSearchParams(u.search);
  const raw = sp.get(NX_PARAM) ?? '/';
  sp.delete(NX_PARAM);
  sp.delete(HUB_PARAM);
  let path = raw;
  const qi = raw.indexOf('?');
  if (qi >= 0) {
    path = raw.slice(0, qi);
    for (const [k, v] of new URLSearchParams(raw.slice(qi + 1))) if (!sp.has(k)) sp.set(k, v);
  }
  return { path: normNxPath(path), search: sp, hash: u.hash };
}
