/**
 * NEXUS inside MSG: the dashboard (127.0.0.1:3005, Next.js) is reached only through the hub's own embed proxy, so
 * every link the NEXUS tab shows is a same-origin path under this prefix and opens inside the tab — never the
 * loopback-only `:3005` host that a browser cannot reach.
 */
export const NEXUS_EMBED_PREFIX = '/hub/p/nexus';
/** `/?hub=nexus&nx=/crime` opens the tab on that dashboard page. */
export const NEXUS_VIEW_PARAM = 'nx';

/** `/hub/p/nexus/crime?sym=X` → `/crime?sym=X`; `/hub/p/nexus` or `/hub/p/nexus/` → `/`; null for anything else. */
export function nexusViewOf(href: string | null | undefined): string | null {
  if (!href) return null;
  let s = href;
  try { if (/^https?:\/\//i.test(s)) s = new URL(s).pathname + new URL(s).search; } catch { return null; }
  if (s === NEXUS_EMBED_PREFIX) return '/';
  if (!s.startsWith(`${NEXUS_EMBED_PREFIX}/`)) return null;
  return s.slice(NEXUS_EMBED_PREFIX.length) || '/';
}

/** A dashboard page path (`/crime?sym=X`) → the same-origin address the frame loads; a stray outside URL is left alone. */
export function nexusEmbedHref(view: string): string {
  if (/^https?:\/\//i.test(view)) return view;
  const v = view.startsWith('/') ? view : `/${view}`;
  return `${NEXUS_EMBED_PREFIX}${v}`;
}

/** Only `/path?query#hash` shapes are accepted as a view (no scheme, no `//host`); null otherwise. */
export function cleanNexusView(v: string | null | undefined): string | null {
  if (!v || !v.startsWith('/') || v.startsWith('//') || /[\s<>"'\\]/.test(v)) return null;
  return v.length > 512 ? null : v;
}

/** Korean names for the dashboard's pages (lib/v2/menu.ts), shown in the frame bar instead of a raw path. */
export const NEXUS_PAGE_KO: Record<string, string> = {
  '/': '대시보드 홈', '/listing': '상장', '/arb': '갭', '/coins': '지갑', '/alerts': '알림', '/crime': '크라임', '/smallcap': '소형캡 판독',
  '/basket': '바스켓 분석', '/paper-pnl': '모의 손익', '/sys': '시스템', '/perf': '성능', '/exec': '실행', '/desk': '데스크', '/coins/team': '팀 지갑',
  '/coins/wallet': '지갑 상세', '/coins/flow': '자금 흐름', '/garduri': '가두리', '/signal': '신호', '/signal/cards': '신호 카드', '/kol': 'KOL',
  '/wallets': '지갑 목록', '/wallet-funding': '지갑 자금', '/tokens': '코인', '/halts': '입출금 중단', '/blocked': '막힌 경로', '/positions': '포지션',
  '/ddari': '따리', '/pulse': '펌프', '/radar': '레이더', '/status': '상태', '/health': '건강', '/today': '오늘', '/hub': '허브', '/go': '실거래 준비',
};

/** `/crime?sym=FET` → `크라임 · FET`; an unknown page shows its first path word in plain letters. */
export function nexusViewLabel(view: string): string {
  const q = view.indexOf('?');
  const path = (q < 0 ? view : view.slice(0, q)).replace(/\/+$/, '') || '/';
  const base = NEXUS_PAGE_KO[path] ?? path.slice(1).replace(/[-_/]+/g, ' ');
  const sym = q < 0 ? null : new URLSearchParams(view.slice(q)).get('sym');
  return sym ? `${base} · ${sym}` : base;
}
