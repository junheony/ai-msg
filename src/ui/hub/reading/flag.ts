/// <reference types="vite/client" />
/**
 * 읽을거리 개편 (2026-11-28 디자이너 패스, 기본 꺼짐): 리서치 · 디자인 갤러리 탭을 '서고 색인' 화면으로 보여 준다.
 * 켜는 법: `VITE_HUB_READING=1` 로 빌드하거나, 주소에 `?reading=1` 을 한 번 붙인다(이 브라우저에 남고 `?reading=0` 으로 끈다).
 * 서버 기능 목록(hello.features)을 쓰지 않는 까닭: 병목 개편 브랜치가 같은 줄을 고쳐서, 합칠 때 충돌이 없게 UI 안에서만 정한다.
 */
export const READING_KEY = 'msg.hub.reading';

export function readingOn(loc: { search: string } | undefined = typeof location === 'undefined' ? undefined : location, store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined = safeStorage()): boolean {
  const q = loc ? new URLSearchParams(loc.search).get('reading') : null;
  if (q === '1') store?.setItem(READING_KEY, '1');
  if (q === '0') store?.removeItem(READING_KEY);
  if (q === '1' || q === '0') return q === '1';
  return store?.getItem(READING_KEY) === '1' || import.meta.env?.VITE_HUB_READING === '1';
}

function safeStorage(): Storage | undefined {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; }
}
