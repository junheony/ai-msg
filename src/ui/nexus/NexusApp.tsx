/**
 * 허브 NEXUS 모드의 몸통 — 대시보드 화면 143개가 여기서 네이티브로 그려진다(iframe 없음, 문서 하나, 스크롤러 하나).
 *   NexusRouterProvider(주소) → NexusNav(메뉴 한 벌) → 제목 자리(옛 ObsNav 의 #obs-navsub/#obs-navhead) → 화면 → CoinDrawer
 * 대시보드 소스는 빌드 때 nexus-native.vite.ts 가 그대로 넣는다. 여기서는 Next 가 하던 일(라우팅·레이아웃·에러 경계)만 한다.
 */
import { Component, Suspense, lazy, useEffect, useMemo, useState, type ComponentType, type ErrorInfo, type MouseEvent, type ReactNode } from 'react';
import '@nexus-dash/app/globals.css';
import '@nexus-dash/components/obs/obs.css';
import '@nexus-dash/components/obs/research.css';
import '@nexus-dash/components/obs/today.css';
import '@nexus-dash/components/obs/kol-review.css';
import '@nexus-dash/components/obs/themes.css';
import '@nexus-dash/components/obs/polish0930.css';
import '@nexus-dash/components/obs/term.css';
import '@nexus-dash/components/obs/polish1004.css';
import '@nexus-dash/components/obs/polish1004-a.css';
import '@nexus-dash/components/obs/polish1004-b.css';
import '@nexus-dash/components/obs/polish1004-c.css';
import '@nexus-dash/components/obs/polish1004-d.css';
import '@nexus-dash/components/obs/polish1013.css';
import '@nexus-dash/components/obs/hubs7.css';
import '@nexus-dash/components/obs/frame.css';
import '@nexus-dash/components/v2/nav.css';
import '@nexus-dash/components/v2/v2.css';
import './nexus-native.css';
import CoinDrawer from '@nexus-dash/components/obs/r2/CoinDrawer';
import { GROUPS, HUBS } from '@nexus-dash/components/obs/groups';
import { NexusRouterProvider, isPlainClick, nativeHref, useNexusRouter, type NexusLoc, carrySym } from './router';
import { matchRoute, type NxRoute } from './routes';
import { NxNotFound, NxRedirect, setNxSignal } from './shims/navigation';
import { READONLY_EVENT } from './shims/fetch';
import { NexusNav } from './NexusNav';
import Link from './shims/link';
import type { HubMode } from '../../shared/hub-types';
import { NexusOverview } from './NexusOverview';
import { NexusModeCtx } from './nexusModeCtx';
import { isChunkLoadError, withChunkRetry } from '../chunkReload';

/** 허브가 넘기는 요약 자료(mode.nexus·page·alerts) 와 시각 — 홈 `/` 에서만 쓴다. */
export type NexusAppProps = { mode?: HubMode; now: number };

/* ───────── 묶음 표식(data-section) — 대시보드 ThemeRoot 가 <html> 에 붙이던 것을 .nxr 에 붙인다 ───────── */
function sectionOf(path: string): string {
  const p = (path || '/').split('?')[0]!;
  for (const g of GROUPS as { n: string; screens: { href: string }[] }[]) {
    for (const s of g.screens) if (s.href === p || (s.href !== '/' && p.startsWith(s.href + '/'))) return g.n;
  }
  for (const h of HUBS as { path: string; tabs: { href?: string }[] }[]) {
    if (h.path === p && h.tabs[0]?.href && h.tabs[0].href !== p) return sectionOf(h.tabs[0].href);
  }
  return '00';
}

/** 허브의 밝기(html[data-theme] 가 있으면 그것, 없으면 기기 설정) → 대시보드 껍데기 dark/light */
function useDashTheme(): 'dark' | 'light' {
  const read = () => {
    const forced = document.documentElement.getAttribute('data-theme');
    if (forced === 'light' || forced === 'dark') return forced;
    return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  };
  const [theme, setTheme] = useState<'dark' | 'light'>(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia?.('(prefers-color-scheme: light)');
    const onMq = () => setTheme(read());
    mq?.addEventListener?.('change', onMq);
    return () => { mo.disconnect(); mq?.removeEventListener?.('change', onMq); };
  }, []);
  return theme;
}

/* ───────── 화면 로더 ───────── */
type PageProps = { params: Record<string, string | string[]>; searchParams: Record<string, string | string[]> };
const LAZY = new Map<string, ComponentType<PageProps>>();
function lazyFor(route: NxRoute): ComponentType<PageProps> {
  let c = LAZY.get(route.path);
  if (!c) {
    // 낡은 chunk(재배포 뒤 열린 탭)면 한 번 새로 읽는다. 실패한 lazy 는 버려 '다시 그리기'가 진짜로 다시 받게 한다.
    const load = withChunkRetry(route.load);
    c = lazy(() => load().then((m) => ({ default: (m.default ?? (() => null)) as ComponentType<PageProps> }), (err: unknown) => { LAZY.delete(route.path); throw err; }));
    LAZY.set(route.path, c);
  }
  return c;
}

function searchObj(sp: URLSearchParams): Record<string, string | string[]> {
  const o: Record<string, string | string[]> = {};
  for (const [k, v] of sp) {
    const cur = o[k];
    if (cur === undefined) o[k] = v;
    else o[k] = Array.isArray(cur) ? [...cur, v] : [cur, v];
  }
  return o;
}

/* ───────── 에러 경계: redirect()/notFound() 는 길 안내, 그 밖은 화면 하나의 고장(허브 전체가 죽지 않게) ───────── */
class RouteBoundary extends Component<{ children: ReactNode; onRedirect: (to: string) => void; resetKey: string }, { err: unknown }> {
  state = { err: null as unknown };
  static getDerivedStateFromError(err: unknown) { return { err }; }
  componentDidCatch(err: unknown, info: ErrorInfo) {
    if (!(err instanceof NxRedirect) && !(err instanceof NxNotFound)) console.error('[nexus] 화면 오류', err, info.componentStack);
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.err) this.setState({ err: null });
  }
  render() {
    const { err } = this.state;
    if (err instanceof NxRedirect) return <Redirector to={err.to} go={this.props.onRedirect} />;
    if (err instanceof NxNotFound) return <NotFoundView />;
    if (err) return <ErrorView err={err} retry={() => this.setState({ err: null })} />;
    return this.props.children;
  }
}
function Redirector({ to, go }: { to: string; go: (to: string) => void }) {
  useEffect(() => { go(to); }, [to, go]);
  return <div className="nx-note" role="status">이동 중 → {to}</div>;
}
function NotFoundView() {
  const { loc } = useNexusRouter();
  return (
    <section className="nx-state" data-testid="nexus-notfound">
      <h2>화면 없음</h2>
      <p>NEXUS 에 <code>{loc.path}</code> 라는 화면은 없다. 주소를 확인하거나 메뉴·찾기(/)로 가자.</p>
      <p><Link href="/">홈으로</Link> · <Link href="/legacy">모든 화면 목록</Link></p>
    </section>
  );
}
function ErrorView({ err, retry }: { err: unknown; retry: () => void }) {
  const msg = err instanceof Error ? err.message : String(err);
  // 새로 읽기를 한 번 했는데도 chunk 를 못 받았다 — 화면 고장이 아니라 배포가 바뀐 것. 다시 그리기 대신 새로고침을 건넨다.
  if (isChunkLoadError(err)) return (
    <section className="nx-state warn" role="alert" data-testid="nexus-error" data-kind="chunk">
      <h2>새 버전이 배포됐다 — 이 화면 파일을 다시 받아야 한다</h2>
      <p>열려 있던 탭이 옛 빌드의 파일을 찾았다. 새로고침하면 새 빌드로 열린다(입력·설정은 그대로).</p>
      <pre>{msg.slice(0, 300)}</pre>
      <p><button type="button" className="nx-btn" onClick={() => window.location.reload()}>새로고침</button> <button type="button" className="nx-btn" onClick={retry}>다시 그리기</button></p>
    </section>
  );
  return (
    <section className="nx-state bad" role="alert" data-testid="nexus-error">
      <h2>이 화면을 그리다 멈췄다</h2>
      <p>화면 하나의 고장이다 — 다른 NEXUS 화면과 허브는 그대로 쓸 수 있다.</p>
      <pre>{msg.slice(0, 300)}</pre>
      <p><button type="button" className="nx-btn" onClick={retry}>다시 그리기</button></p>
    </section>
  );
}
function LoadingView({ what }: { what: string }) {
  return <div className="nx-note nx-loading" role="status" aria-live="polite">{what} 화면 불러오는 중…</div>;
}

function RouteView({ mode, now }: NexusAppProps) {
  const { loc, navigate, tick } = useNexusRouter();
  const m = useMemo(() => matchRoute(loc.path), [loc.path]);
  const key = `${loc.path}?${loc.search.toString()}#${tick}`;
  // 화면 코드가 notFound() 를 부르면 여기 표시가 켜진다(화면 키가 바뀌면 꺼진다).
  const [nfKey, setNfKey] = useState<string | null>(null);
  // redirect()/notFound() 신호기 — 자식이 그리기 전에 등록돼야 하므로 렌더 중에 건다.
  setNxSignal({
    redirect: (to) => queueMicrotask(() => navigate(to, { replace: true })),
    notFound: () => queueMicrotask(() => setNfKey(key)),
  });
  useEffect(() => () => setNxSignal(null), []);
  if (!m || nfKey === key) return <NotFoundView />;
  // 홈 `/` = 허브 요약(NexusOverview, 908fad9 NexusHome 복원). 대시보드 원본 받은편지함은 그 안에 접혀 있다. 다른 142 경로는 대시보드 화면 그대로.
  if (loc.path === '/' && mode) return <NexusOverview mode={mode} now={now} />;
  const Page = lazyFor(m.route);
  const props: PageProps = { params: m.params, searchParams: searchObj(loc.search) };
  return (
    <RouteBoundary resetKey={key} onRedirect={(to) => navigate(to, { replace: true })}>
      <Suspense fallback={<LoadingView what={loc.path} />}>
        {/* 화면 키 = 경로 + 매개변수: 같은 화면의 ?sym= 만 바뀌면 다시 마운트하지 않는다(상태 유지). */}
        <Page key={loc.path} {...props} />
      </Suspense>
    </RouteBoundary>
  );
}

/* ───────── 읽기 전용 띠: 대시보드의 쓰기 버튼이 눌리면 조용히 실패하지 않고 말한다 ───────── */
function ReadOnlyBanner() {
  const [hit, setHit] = useState<{ url: string; method: string } | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ url: string; method: string }>).detail;
      setHit(d);
      if (t) clearTimeout(t);
      t = setTimeout(() => setHit(null), 8000);
    };
    window.addEventListener(READONLY_EVENT, on);
    return () => { window.removeEventListener(READONLY_EVENT, on); if (t) clearTimeout(t); };
  }, []);
  if (!hit) return null;
  return (
    <div className="nx-ro" role="alert" data-testid="nexus-readonly">
      <b>읽기 전용</b> 허브 안의 NEXUS 는 보기만 한다 — <code>{hit.method} {hit.url.replace(/^\/hub\/p\/nexus/, '')}</code> 는 보내지 않았다.
      <button type="button" className="nx-btn" onClick={() => setHit(null)} aria-label="닫기">닫기</button>
    </div>
  );
}

/* ───────── 화면 안의 맨 <a href="/…"> 도 화면 안에서 이동한다 ───────── */
function onBodyClick(e: MouseEvent<HTMLDivElement>, loc: NexusLoc, navigate: (h: string) => void) {
  if (e.defaultPrevented || !isPlainClick(e)) return;
  const a = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null;
  if (!a || a.hasAttribute('data-nx-href') || a.target || a.hasAttribute('download')) return;
  const raw = carrySym(a.getAttribute('href') ?? '', loc);
  const native = nativeHref(raw, loc);
  if (native === raw || !native.startsWith('/?')) return;
  e.preventDefault();
  navigate(raw);
}

/** 윗줄 제목 자리를 두지 않는 화면(합친 뷰) */
const SLOTLESS: ReadonlySet<string> = new Set(['/exec']);

function Body({ mode, now }: NexusAppProps) {
  const { loc, navigate } = useNexusRouter();
  const theme = useDashTheme();
  const section = useMemo(() => sectionOf(loc.path), [loc.path]);
  return (
    <div className="nxr" data-theme={theme} data-section={section} data-testid="nexus-native" data-nx-path={loc.path} onClick={(e) => onBodyClick(e, loc, navigate)}>
      <NexusNav />
      <ReadOnlyBanner />
      {/* 옛 화면(ObsNav)의 제목 자리 — 화면이 Head/HubStrip 을 portal 로 꽂는다(components/obs/NavSlot.tsx) */}
      {/* 합친 뷰(/exec = 실행 + 감시기 현황 + 화면 건강)에서는 자리를 비워 둔다 — 끼워 넣은 화면 건강의 Head 가 윗줄로 튀어 올라 뷰 제목처럼 보이지 않게, 제 구획 안에 제자리 그림(NavSlot 의 fallback) */}
      <nav className="obs-nav h7-nav h7-one nx-legacy nx-slotbar" aria-label="화면 제목">
        <div className="h7-bar"><div className="h7-row2"><div className="h7-sub" id={SLOTLESS.has(loc.path) ? undefined : 'obs-navsub'} /><div className="h7-head" id={SLOTLESS.has(loc.path) ? undefined : 'obs-navhead'} /></div></div>
      </nav>
      <main className="nx-page" data-testid="nexus-page">
        <RouteView mode={mode} now={now} />
      </main>
      <CoinDrawer />
    </div>
  );
}

export function NexusApp({ mode, now }: NexusAppProps) {
  const ctx = useMemo(() => ({ mode, now }), [mode, now]);
  return (
    <NexusRouterProvider>
      <NexusModeCtx.Provider value={ctx}>
        <Body mode={mode} now={now} />
      </NexusModeCtx.Provider>
    </NexusRouterProvider>
  );
}
export default NexusApp;
