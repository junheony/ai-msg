/** next/navigation 대신 — 허브 안 NEXUS 라우터(../router)에 붙인다. */
import { useContext } from 'react';
import { NexusRouterContext, type NexusLoc } from '../router';

export class NxRedirect extends Error {
  constructor(public readonly to: string, public readonly permanent = false) {
    super(`NEXUS redirect → ${to}`);
  }
}
export class NxNotFound extends Error {
  constructor() {
    super('NEXUS not found');
  }
}

/**
 * redirect()/notFound() 는 Next 에서 렌더 중 던지는 신호다. 여기서는 에러 경계로 던지면 React 가 콘솔에
 * 오류로 남기므로, 화면 뿌리(RouteView)가 등록한 신호기로 길을 안내하고 렌더는 '끝나지 않는 대기'로 멈춘다 —
 * 다음 화면이 이 컴포넌트를 내리면 그만이다. 신호기가 없을 때(테스트 등)만 옛 방식대로 던진다.
 */
export interface NxSignal { redirect: (to: string, permanent: boolean) => void; notFound: () => void }
let signal: NxSignal | null = null;
export function setNxSignal(s: NxSignal | null): void { signal = s; }
const NEVER: Promise<never> = new Promise(() => {});

export function redirect(to: string): never {
  if (!signal) throw new NxRedirect(to);
  signal.redirect(to, false);
  throw NEVER;
}
export function permanentRedirect(to: string): never {
  if (!signal) throw new NxRedirect(to, true);
  signal.redirect(to, true);
  throw NEVER;
}
export function notFound(): never {
  if (!signal) throw new NxNotFound();
  signal.notFound();
  throw NEVER;
}

function loc(): NexusLoc {
  const ctx = useContext(NexusRouterContext);
  if (!ctx) throw new Error('NexusRouterProvider 밖에서 next/navigation 훅을 썼다');
  return ctx.loc;
}

export function usePathname(): string {
  return loc().path;
}
export function useSearchParams(): URLSearchParams {
  return loc().search;
}
export function useParams<T extends Record<string, string | string[]> = Record<string, string | string[]>>(): T {
  return (loc().params ?? {}) as T;
}
export function useRouter() {
  const ctx = useContext(NexusRouterContext);
  if (!ctx) throw new Error('NexusRouterProvider 밖에서 useRouter 를 썼다');
  const { navigate } = ctx;
  return {
    push: (href: string) => navigate(href),
    replace: (href: string) => navigate(href, { replace: true }),
    back: () => history.back(),
    forward: () => history.forward(),
    refresh: () => ctx.refresh(),
    prefetch: (_href: string) => {},
  };
}
export function useSelectedLayoutSegment(): string | null {
  const p = loc().path.split('/').filter(Boolean);
  return p[0] ?? null;
}
