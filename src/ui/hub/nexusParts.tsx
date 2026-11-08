/**
 * NEXUS 홈 요약 building blocks shared by the overview sections (src/ui/nexus/NexusOverview.tsx) and the coin view
 * (NexusCoins.tsx). Native: every link goes through the dashboard Link shim → `/?hub=nexus&nx=…` (종목 유지, 뒤로가기 보존).
 * 대시보드 CSS 가 `.nxr .v/.t/.n/.b/.lead` 같은 맨 클래스를 가두어 쓰므로 여기서는 nxo-/nx- 이름만 쓴다.
 */
import type { ReactNode } from 'react';
import { parseNexusNative } from '../../shared/nexus-native';
import Link from '../nexus/shims/link';

/** 서버가 준 href 는 허브 주소(`/?hub=nexus&nx=/sys`)일 수도, 대시보드 길(`/sys`)일 수도 있다 → 대시보드 길로 통일(Link 가 종목을 얹고 허브 주소로 바꾼다). */
export function dashPath(href: string | null | undefined): string | null {
  if (!href) return null;
  if (href.startsWith('/?')) {
    try {
      const p = parseNexusNative(new URL(href, 'http://nx.local'));
      const qs = p.search.toString();
      return `${p.path}${qs ? `?${qs}` : ''}${p.hash}`;
    } catch { return null; }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null; // 바깥 주소는 요약에서 안 쓴다
  return href;
}

/** 화면 안 링크 — 네이티브 라우터(종목 유지, 뒤로가기 보존). */
export const Go = ({ href, children, className = 'nx-ext', title }: { href: string; children: ReactNode; className?: string; title?: string }) => {
  const p = dashPath(href);
  if (!p) return null;
  return <Link href={p} className={className} title={title}>{children}<span className="nx-chev" aria-hidden="true">›</span></Link>;
};
/** The coin view's name for the same link (it used to open a frame; now every page is native). */
export const Ext = Go;
export const Empty = ({ text }: { text: string }) => <div className="nx-empty">{text}</div>;
export const Sec = ({ title, note, right, children, testid }: { title: string; note?: ReactNode; right?: ReactNode; children: ReactNode; testid: string }) => (
  <section className="nxo-sec" data-testid={testid}>
    <div className="nxo-sh"><span className="nxo-title">{title}</span>{note !== undefined && <span className="nxo-note">{note}</span>}{right !== undefined && <span className="nxo-right">{right}</span>}</div>
    <div className="nxo-body">{children}</div>
  </section>
);
