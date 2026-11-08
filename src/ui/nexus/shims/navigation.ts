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

export function redirect(to: string): never {
  throw new NxRedirect(to);
}
export function permanentRedirect(to: string): never {
  throw new NxRedirect(to, true);
}
export function notFound(): never {
  throw new NxNotFound();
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
