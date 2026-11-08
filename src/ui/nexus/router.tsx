/**
 * 허브 안 NEXUS 라우터 — 주소 한 줄: `/?nx=<대시보드 경로>&<대시보드 질의 그대로>#hash`
 *   /?nx=/crime&sym=GMT   ↔ 대시보드의 /crime?sym=GMT
 * 뒤로/앞으로(popstate)·새 탭 깊은 링크·검색이 전부 이 주소 위에서 돈다. `hub`·`nx` 두 키만 허브 몫이고
 * 나머지 질의는 대시보드 화면이 `location.search` 로 직접 읽던 그대로 맨 위에 둔다(화면 코드를 안 고친다).
 *
 * 대시보드 화면이 history.pushState/replaceState 로 제 주소를 쓰는 경우(~20 군데)를 위해, 마운트 동안 두 함수를
 * 감싸 `nx` 가 빠지거나(`?seed=`) 대시보드 절대 경로(`/coins/wallet?c=`)를 쓰면 허브 주소로 되돌린다.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';

import { HUB_PARAM, NEXUS_PASS_RE as PASS_RE, NEXUS_PROXY_PREFIX, NX_PARAM, nexusNativeHref, parseNexusNative } from '../../shared/nexus-native';

export { NX_PARAM, HUB_PARAM, NEXUS_PROXY_PREFIX };

export interface NexusLoc {
  path: string;
  search: URLSearchParams;
  hash: string;
  params?: Record<string, string | string[]>;
  /** 메뉴가 기억하는 구역(history.state.nxSec) — 두 구역에 보이는 화면(/watchers: 시그널·시스템)을 어느 줄에서 열었는지. 딥링크엔 없다. */
  sec?: string;
}
export interface NexusRouter {
  loc: NexusLoc;
  navigate: (href: string, opts?: { replace?: boolean; /** 메뉴 줄에서 열 때 그 구역을 history.state 에 적는다(뒤로/앞으로도 기억). */ sec?: string }) => void;
  refresh: () => void;
  tick: number;
}
export const NexusRouterContext = createContext<NexusRouter | null>(null);

export function useNexusRouter(): NexusRouter {
  const c = useContext(NexusRouterContext);
  if (!c) throw new Error('NexusRouterProvider 밖');
  return c;
}

/** 허브 주소(URL) → 대시보드 위치. */
export const parseNativeUrl = (u: URL): NexusLoc => parseNexusNative(u);

/** 대시보드 href(`/crime?sym=X#h`) → 허브 안 주소(`/?nx=/crime&sym=X#h`). 모드 안에서는 `hub=` 를 안 붙인다. */
export const toNative = (dashHref: string, withHub = false): string => nexusNativeHref(dashHref, withHub);

/** 화면 안 아무 href → 허브 안에서 쓸 href. 바깥 주소·프록시 자원은 그대로. 상대 주소는 지금 위치 기준. */
export function nativeHref(href: string, cur?: NexusLoc): string {
  if (!href) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return href;
  if (href.startsWith('#')) return href;
  if (href.startsWith(NEXUS_PROXY_PREFIX + '/') || href === NEXUS_PROXY_PREFIX) {
    const rest = href.slice(NEXUS_PROXY_PREFIX.length) || '/';
    return PASS_RE.test(rest) ? href : toNative(rest);
  }
  if (href.startsWith('/hub/') || href.startsWith('/?')) return href;
  if (PASS_RE.test(href)) return NEXUS_PROXY_PREFIX + href;
  if (href.startsWith('/')) return toNative(href);
  // 상대 주소(`?tab=x`, `coin/GMT`)
  const c = cur ?? readLoc();
  const u = new URL(href, `http://nx.local${c.path}?${c.search.toString()}`);
  return toNative(u.pathname + u.search + u.hash);
}

/* ───── 같은 종목 건네기 ─────
 * 화면 본문의 링크가 종목을 받는 화면(?sym=)으로 가는데 종목을 안 적었으면, 지금 보고 있는 종목을 붙인다.
 * 예) /coin/GMT 의 "크라임 →"(/crime) → /crime?sym=GMT. 원본 대시보드는 이 자리에서 종목을 떨어뜨렸다(CoinPage.tsx).
 * 메뉴(NexusNav)는 제외 — 메뉴는 화면을 '새로' 여는 길이라 종목을 끌고 가지 않는다. */
export const SYM_SCREENS: ReadonlySet<string> = new Set(['/crime', '/basket', '/coins/bubble', '/coins/team', '/garduri', '/orderflow', '/signal/cards', '/smallcap', '/listing']);
export function currentSym(loc: NexusLoc): string | null {
  const q = loc.search.get('sym');
  if (q) return q;
  const m = /^\/(coin|pools|lboard)\/([^/]+)$/.exec(loc.path);
  return m?.[2] ? decodeURIComponent(m[2]) : null;
}
export function carrySym(href: string, cur: NexusLoc): string {
  if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/?') || href.startsWith('/hub/')) return href;
  const sym = currentSym(cur);
  if (!sym) return href;
  const u = new URL(href, 'http://nx.local');
  if (!SYM_SCREENS.has(u.pathname) || u.searchParams.has('sym')) return href;
  u.searchParams.set('sym', sym);
  return u.pathname + u.search + u.hash;
}

/** history.state 에 적힌 구역 키(없으면 undefined). 다른 코드가 쓴 state 는 건드리지 않는다. */
export function secOfState(state: unknown): string | undefined {
  const v = state && typeof state === 'object' ? (state as { nxSec?: unknown }).nxSec : undefined;
  return typeof v === 'string' && /^[a-z]{1,16}$/.test(v) ? v : undefined;
}

export function readLoc(): NexusLoc {
  const loc = parseNativeUrl(new URL(window.location.href));
  const sec = secOfState(history.state);
  return sec ? { ...loc, sec } : loc;
}

export function isPlainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/**
 * 대시보드 코드가 쓴 history 주소를 허브 꼴로. 같은 원점이 아니면 손대지 않는다.
 *  - `/?nx=…`                   그대로
 *  - `/?seed=…` (nx 가 빠짐)     지금 nx 를 다시 끼운다
 *  - `/coins/wallet?c=…`         nx=/coins/wallet 로 옮긴다
 */
export function normalizeHistoryUrl(url: string | URL, curPath: string): string | URL {
  let u: URL;
  try { u = new URL(String(url), window.location.href); } catch { return url; }
  if (u.origin !== window.location.origin) return url;
  if (u.pathname.startsWith('/hub/')) return url;
  if (u.pathname === '/' || u.pathname === '') {
    if (u.searchParams.has(NX_PARAM)) return url;
    const sp = new URLSearchParams(u.search);
    const out = new URLSearchParams();
    out.set(NX_PARAM, curPath);
    for (const [k, v] of sp) if (k !== HUB_PARAM) out.append(k, v);
    return `/?${out.toString().replace(/%2F/g, '/')}${u.hash}`;
  }
  return toNative(u.pathname + u.search + u.hash);
}

const sameLoc = (a: NexusLoc, b: NexusLoc) => a.path === b.path && a.hash === b.hash && a.sec === b.sec && a.search.toString() === b.search.toString();

export function NexusRouterProvider({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState<NexusLoc>(() => readLoc());
  const [tick, setTick] = useState(0);
  const locRef = useRef(loc);
  locRef.current = loc;

  const sync = useCallback(() => {
    const next = readLoc();
    if (!sameLoc(locRef.current, next)) setLoc(next);
  }, []);

  useEffect(() => {
    window.addEventListener('popstate', sync);
    const push = history.pushState;
    const replace = history.replaceState;
    const wrap = (orig: typeof history.pushState) =>
      function (this: History, data: unknown, title: string, url?: string | URL | null) {
        const fixed = url === undefined || url === null ? url : normalizeHistoryUrl(url, locRef.current.path);
        // 화면이 제 질의(?tab=)만 바꾸는 pushState 에는 state 가 없다 — 메뉴 구역 기억을 같은 화면 안에서는 잇는다.
        const sec = locRef.current.sec;
        const keep = (data === null || data === undefined) && sec && (fixed === undefined || fixed === null || parseNativeUrl(new URL(String(fixed), window.location.href)).path === locRef.current.path);
        const r = orig.call(this, keep ? { nxSec: sec } : data, title, fixed);
        queueMicrotask(sync);
        return r;
      };
    history.pushState = wrap(push);
    history.replaceState = wrap(replace);
    return () => {
      window.removeEventListener('popstate', sync);
      history.pushState = push;
      history.replaceState = replace;
      // 모드를 떠난다 — 대시보드 질의를 주소에서 걷는다(hub 키만 남긴다)
      try {
        const u = new URL(window.location.href);
        const keep = new URLSearchParams();
        const hub = u.searchParams.get(HUB_PARAM);
        if (hub) keep.set(HUB_PARAM, hub);
        const qs = keep.toString();
        replace.call(history, history.state, '', u.pathname + (qs ? `?${qs}` : ''));
      } catch { /* 주소는 그대로 */ }
    };
  }, [sync]);

  const navigate = useCallback((href: string, opts?: { replace?: boolean; sec?: string }) => {
    const target = nativeHref(href, locRef.current);
    const state = opts?.sec ? { nxSec: opts.sec } : null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//') || target.startsWith('/hub/')) {
      window.location.assign(target);
      return;
    }
    if (target.startsWith('#')) {
      history.pushState(state ?? history.state, '', target);
      return;
    }
    const cur = window.location.pathname + window.location.search + window.location.hash;
    const same = target === cur;
    (opts?.replace || same ? history.replaceState : history.pushState).call(history, state, '', target);
    sync();
  }, [sync]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // 화면이 바뀌면 허브의 단 하나의 스크롤러(.hub-main)를 맨 위로; #hash 면 그 자리로
  const lastPath = useRef<string>(loc.path);
  useEffect(() => {
    if (lastPath.current !== loc.path) {
      lastPath.current = loc.path;
      if (!loc.hash) document.querySelector('.hub-main')?.scrollTo({ top: 0 });
    }
    if (loc.hash) {
      const id = decodeURIComponent(loc.hash.slice(1));
      const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 80);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [loc.path, loc.hash]);

  const value = useMemo<NexusRouter>(() => ({ loc, navigate, refresh, tick }), [loc, navigate, refresh, tick]);
  return <NexusRouterContext.Provider value={value}>{children}</NexusRouterContext.Provider>;
}
