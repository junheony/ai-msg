/**
 * NEXUS 하나의 메뉴 — 대시보드 lib/v2/ia.ts(5구역 · 하위 탭 · ⋯ · 보관)를 그대로 읽어 허브 안에 한 줄로 그린다.
 * 대시보드 TopNav 의 로고·상태 알약·시계는 허브 머리(.ph)가 맡으므로 여기 없다. 폰에서는 고정 탭바 대신 같은 줄을 가로로 민다
 * (허브의 폰 내비와 겹치지 않게).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ARCHIVE, SECTIONS, SUB_VISIBLE, locate } from '@nexus-dash/lib/v2/ia';

// lib/v2/ia.ts 의 모양(대시보드 모듈은 `declare module` 로 any 라 여기서 다시 적는다)
type Sub = { href: string; label: string; also?: string[]; g?: string };
type Section = { key: string; href: string; label: string; short: string; q: string; subs: Sub[]; more: Sub[]; extra: string[] };
import CoinSearch from '@nexus-dash/components/v2/CoinSearch';
import Link from './shims/link';
import { useNexusRouter } from './router';

export function NexusNav() {
  const { loc } = useNexusRouter();
  const path = loc.path;
  const tab = loc.search.get('tab');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === '/' && !typing) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const moreRef = useRef<HTMLDetailsElement | null>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const el = moreRef.current;
      if (!el || !el.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);

  const at = useMemo(() => locate(path, tab) as { sec: Section; sub: Sub | null }, [path, tab]);
  const sec = at.sec;
  const subOn = at.sub;
  const isOn = (h: string) => subOn?.href === h;
  const shown: Sub[] = sec.subs.slice(0, SUB_VISIBLE);
  const folded: Sub[] = [...sec.subs.slice(SUB_VISIBLE), ...sec.more];
  const groups: { g: string; items: Sub[] }[] = [];
  for (const u of folded) {
    const g = u.g || '주요';
    const last = groups.find((x) => x.g === g);
    if (last) last.items.push(u); else groups.push({ g, items: [u] });
  }
  const arch: Sub[] = sec.key === 'home' ? (ARCHIVE as Sub[]) : [];
  const foldOn = folded.find((u) => isOn(u.href));
  const link = (u: Sub, cls: string) => (
    <Link carry={false} key={u.href} href={u.href} className={cls + (isOn(u.href) ? ' on' : '')} aria-current={isOn(u.href) ? 'page' : undefined}>{u.label}</Link>
  );

  return (
    <div className="nxn" data-testid="nexus-nav" data-section={sec.key}>
      <nav className="nxn-secs" aria-label="NEXUS 구역">
        {(SECTIONS as Section[]).map((s) => (
          <Link carry={false} key={s.key} href={s.href} className={'nxn-sec' + (s.key === sec.key ? ' on' : '')} aria-current={s.key === sec.key ? 'page' : undefined} title={s.q}>{s.label}</Link>
        ))}
        <button type="button" className="nxn-find" onClick={() => setOpen(true)} aria-label="코인·화면 찾기 (⌘K)">
          <span aria-hidden="true">⌕</span><span className="t">코인·화면 찾기</span><kbd>⌘K</kbd>
        </button>
      </nav>
      {shown.length + folded.length > 0 ? (
        <nav className="nxn-subs" aria-label={`${sec.label} 하위 메뉴`}>
          {shown.map((u) => link(u, 'nxn-sub'))}
          {folded.length || arch.length ? (
            <details className="nxn-more" key={path + (tab || '')} ref={moreRef}>
              <summary className={'nxn-sub' + (foldOn ? ' on' : '')} title={`${sec.label} 나머지 화면${arch.length ? ' · 보관' : ''}`}>⋯{foldOn ? ` ${foldOn.label}` : ''}</summary>
              <div className="nxn-pop">
                {groups.map((gr) => (
                  <details key={gr.g} className="nxn-grp" open={gr.items.some((u) => isOn(u.href))}>
                    <summary className="nxn-g">{gr.g}<em>{gr.items.length}</em></summary>
                    {gr.items.map((u) => <span key={u.href} className="nxn-row">{link(u, 'nxn-it')}</span>)}
                  </details>
                ))}
                {arch.length ? (
                  <details className="nxn-arch">
                    <summary>보관 {arch.length}개 — 쓸모 없어 뺀 화면(주소는 그대로)</summary>
                    {arch.map((u) => <Link carry={false} key={u.href} href={u.href} className="nxn-it" title={u.href}>{u.label}</Link>)}
                  </details>
                ) : null}
              </div>
            </details>
          ) : null}
          {!subOn && path !== sec.href ? <span className="nxn-sub nxn-here" title={path}>이 화면: {path}</span> : null}
        </nav>
      ) : null}
      {open ? <CoinSearch onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
