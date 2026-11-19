/** routes.gen.ts(생성) 위에서 경로를 맞춘다. 고정 → 동적(:sym) → 포괄(*) 순. */
import { ROUTES, type NxRoute } from './routes.gen';

export type { NxRoute };

/** 허브에만 있는 NEXUS 화면(대시보드 app/ 에 없음 — 생성 파일 밖). 메뉴 자리는 NexusNav 의 HUB_SUBS. */
export const HUB_ROUTES: NxRoute[] = [
  { path: '/forensic', kind: 'client', file: 'hub:nexus/forensic/ForensicBoard.tsx', load: () => import('./forensic/ForensicBoard') },
  { path: '/underwater', kind: 'client', file: 'hub:nexus/underwater/UnderwaterBoard.tsx', load: () => import('./underwater/UnderwaterBoard') },
  { path: '/live-ready', kind: 'client', file: 'hub:nexus/live-ready/LiveReadyBoard.tsx', load: () => import('./live-ready/LiveReadyBoard') },
];

interface Compiled { route: NxRoute; segs: string[]; dyn: number; catchAll: boolean }

const COMPILED: Compiled[] = [...HUB_ROUTES, ...ROUTES].map((route) => {
  const segs = route.path.split('/').filter(Boolean);
  return { route, segs, dyn: segs.filter((s) => s.startsWith(':')).length, catchAll: segs.some((s) => s.startsWith('*')) };
}).sort((a, b) => Number(a.catchAll) - Number(b.catchAll) || a.dyn - b.dyn || b.segs.length - a.segs.length);

export function matchRoute(path: string): { route: NxRoute; params: Record<string, string | string[]> } | null {
  const parts = path.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  for (const c of COMPILED) {
    const params: Record<string, string | string[]> = {};
    let ok = true;
    for (let i = 0; i < c.segs.length; i++) {
      const s = c.segs[i]!;
      if (s.startsWith('*')) { params[s.slice(1)] = parts.slice(i); break; }
      const p = parts[i];
      if (p === undefined) { ok = false; break; }
      if (s.startsWith(':')) params[s.slice(1)] = p;
      else if (s !== p) { ok = false; break; }
    }
    if (ok && (c.catchAll || parts.length === c.segs.length)) return { route: c.route, params };
  }
  return null;
}
