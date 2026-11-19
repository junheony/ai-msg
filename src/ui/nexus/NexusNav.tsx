/**
 * NEXUS 하나의 메뉴 — 대시보드 lib/v2/ia.ts(5구역 · 하위 탭 · 더보기 · 보관)를 그대로 읽어 허브 안에 한 줄로 그린다.
 * 대시보드 TopNav 의 로고·상태 알약·시계는 허브 머리(.ph)가 맡으므로 여기 없다. 폰에서는 고정 탭바 대신 같은 줄을 가로로 민다
 * (허브의 폰 내비와 겹치지 않게).
 *
 * 2026-11-09 더보기 복구(오너 t277u "더보기 칸이 왜 없어졌지"):
 *  - 더보기 버튼은 스크롤 줄 **밖** 오른쪽에 고정 — 폰(390)에서도 늘 보이고, 팝업이 줄(overflow)에 잘리지 않는다.
 *  - 버튼 글자는 "⋯ 더보기 N" 으로 고정(aria-label·aria-expanded·aria-haspopup·aria-controls). 더보기 안 화면을 보고 있어도 버튼을 그 이름으로 바꾸지 않고,
 *    줄 안에 선택 알약(`nexus-more-selected`)을 따로 둔다 — 지금 화면 맥락과 "나머지 화면 열기" 가 섞이지 않게.
 *  - 두 구역에 보이는 화면(/watchers: 시그널 정본 · 시스템 mirror)은 연 줄(history.state.nxSec)에 머문다. 딥링크는 ia.ts 기본(정본 구역).
 *  - 시스템 줄(2026-11-10 t300c 합치기): 대시보드 menu.ts 의 하위탭 6개(시스템·실행·무장·수집기·화면 건강·감시기 현황 + 허브 AWS·노드)를
 *    허브가 3뷰 알약으로 덮어 그린다 — 한눈에(/sys) · 수집·노드(/scanners = 수집기 + AWS·노드) · 실행·감시·화면(/exec = 실행·무장 + 감시기 현황 + 화면 건강).
 *    옛 주소 /health·/watchers 는 더보기 「옛 하위탭(합쳐짐)」 묶음에 남는다(삭제 아님). menu.ts 자체는 그대로.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ARCHIVE, SECTIONS, SUB_VISIBLE, locate } from '@nexus-dash/lib/v2/ia';

// lib/v2/ia.ts 의 모양(대시보드 모듈은 `declare module` 로 any 라 여기서 다시 적는다)
type Sub = { href: string; label: string; also?: string[]; g?: string };
type Section = { key: string; href: string; label: string; short: string; q: string; subs: Sub[]; more: Sub[]; extra: string[] };
import CoinSearch from '@nexus-dash/components/v2/CoinSearch';
import Link from './shims/link';
import { useNexusRouter } from './router';

/** 옛 허브 알약 "AWS·노드" 의 자리 — 이제 수집·노드 뷰 안 구획(/sys#aws-health 는 여기로 넘어간다). */
export const AWS_HEALTH_HREF = '/scanners#aws-health';
export const AWS_HEALTH_LABEL = 'AWS·노드';

/** 시스템 구역 3뷰(허브 override). `also` 는 그 뷰로 켜지는 다른 주소. */
export const SYS_VIEWS: Sub[] = [
  { href: '/sys', label: '한눈에' }, // /system(탭 없음)은 대시보드 IA 상 성적›돈 판정 also 이고 화면 자체가 /sys 로 넘어간다
  { href: '/scanners', label: '수집·노드', also: ['/system?tab=scanners'] },
  { href: '/exec', label: '실행·감시·화면' },
];
export const SYS_VIEW_TITLE: Record<string, string> = {
  '/sys': '옛 「시스템」 + 수집기·AWS 노드·감시기·화면 건강 요약 카드',
  '/scanners': '옛 「수집기」 + 「AWS·노드」 를 한 뷰로',
  '/exec': '옛 「실행·무장」 + 「감시기 현황」 + 「화면 건강」 을 한 뷰로',
};
/** 합쳐진 옛 하위탭 — 주소는 그대로 열리고 더보기 묶음에 남는다. */
export const SYS_OLD_G = '옛 하위탭(합쳐짐)';
export const SYS_OLD: Sub[] = [
  { href: '/health', label: '화면 건강(옛 주소 → 실행·감시·화면)', also: ['/system?tab=health'], g: SYS_OLD_G },
  { href: '/watchers', label: '감시기 현황(옛 주소 → 실행·감시·화면)', g: SYS_OLD_G },
];

/** 허브에만 있는 화면의 메뉴 자리(routes.ts HUB_ROUTES). 구역 하위 탭 줄 맨 앞에 붙는다. */
export const HUB_SUBS: Record<string, Sub[]> = {
  coins: [{ href: '/forensic', label: '포렌식·대량이동' }, { href: '/underwater', label: '손실 큰손 입금' }],
  sys: [{ href: '/live-ready', label: '실거래 준비' }],
};

const hit = (u: Sub, p: string) => u.href === p || (u.also || []).includes(p);

/** 주소 → 구역·하위 탭. `sec` 힌트(연 줄)가 그 화면을 품고 있으면 힌트 구역을 쓴다(mirror 화면의 맥락 유지). */
export function locateWithHint(path: string, tab: string | null, sec: string | undefined): { sec: Section; sub: Sub | null } {
  for (const [k, subs] of Object.entries(HUB_SUBS)) {
    const sub = subs.find((u) => hit(u, path));
    if (sub) return { sec: (SECTIONS as Section[]).find((s) => s.key === k)!, sub };
  }
  const base = locate(path, tab) as { sec: Section; sub: Sub | null };
  if (!sec || sec === base.sec.key) return base;
  const hinted = (SECTIONS as Section[]).find((s) => s.key === sec);
  if (!hinted) return base;
  const sub = [...hinted.subs, ...hinted.more].find((u) => hit(u, path));
  return sub ? { sec: hinted, sub } : base;
}

export function NexusNav() {
  const { loc } = useNexusRouter();
  const path = loc.path;
  const tab = loc.search.get('tab');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      // ⌘K/Ctrl+K 는 허브 전체 명령판(세션 검색)이 쓴다 — 여기서 같이 열면 두 겹이 뜬다(2026-11-09 키보드 검증에서 확인). NEXUS 찾기는 '/' 와 버튼.
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const moreRef = useRef<HTMLDetailsElement | null>(null);
  const moreBtnRef = useRef<HTMLElement | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    const close = (e: Event) => {
      const el = moreRef.current;
      if (!el || !el.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return;
        el.open = false;
        moreBtnRef.current?.focus(); // 초점은 연 버튼으로 돌아온다
      } else if (!el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);

  // 팝업 항목을 고르면 닫는다 — 지금 보는 화면(주소가 안 바뀌어 details 가 다시 그려지지 않는 경우)을 골라도 같다
  const closeMore = () => { if (moreRef.current) moreRef.current.open = false; };
  const at = useMemo(() => locateWithHint(path, tab, loc.sec), [path, tab, loc.sec]);
  const sec = at.sec;
  const sysRow = sec.key === 'sys';
  // 시스템 구역: 하위탭 6 → 3뷰. 지금 주소(+?tab=)로 켜질 알약을 다시 고른다(옛 주소는 더보기 묶음 항목으로 켜진다).
  const cur = tab ? `${path}?tab=${tab}` : path;
  const sysAll = [...SYS_VIEWS, ...SYS_OLD];
  const subOn: Sub | null = sysRow ? (sysAll.find((u) => u.href === path || (u.also || []).includes(cur) || (u.also || []).includes(path)) ?? null) : at.sub;
  const isOn = (h: string) => subOn?.href === h;
  const shown: Sub[] = sysRow ? SYS_VIEWS : [...(HUB_SUBS[sec.key] ?? []), ...sec.subs.slice(0, SUB_VISIBLE)];
  const folded: Sub[] = sysRow ? [...SYS_OLD, ...sec.more] : [...sec.subs.slice(SUB_VISIBLE), ...sec.more];
  const groups: { g: string; items: Sub[] }[] = [];
  for (const u of folded) {
    const g = u.g || '주요';
    const last = groups.find((x) => x.g === g);
    if (last) last.items.push(u); else groups.push({ g, items: [u] });
  }
  const arch: Sub[] = sec.key === 'home' ? (ARCHIVE as Sub[]) : [];
  const foldOn = folded.find((u) => isOn(u.href));
  const link = (u: Sub, cls: string, extra?: { testid?: string; title?: string }) => (
    <Link carry={false} sec={sec.key} key={u.href} href={u.href} className={cls + (isOn(u.href) ? ' on' : '')} aria-current={isOn(u.href) ? 'page' : undefined} data-testid={extra?.testid ?? (sysRow && SYS_VIEW_TITLE[u.href] ? `nexus-sys-view-${u.href.slice(1)}` : undefined)} title={extra?.title ?? (sysRow ? SYS_VIEW_TITLE[u.href] : undefined)}>{u.label}</Link>
  );
  const popId = `nxn-pop-${sec.key}`;
  const moreCount = folded.length;

  // 선택 알약이 줄 밖에 있으면(폰) 그 자리로 민다 — 세로 스크롤은 건드리지 않는다(scrollIntoView 대신 scrollLeft)
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const row = scrollRef.current;
    const on = row?.querySelector<HTMLElement>('.nxn-sub.on');
    if (!row || !on) return;
    const left = on.offsetLeft - row.offsetLeft;
    const right = left + on.offsetWidth;
    if (left < row.scrollLeft) row.scrollLeft = Math.max(0, left - 8);
    else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth + 8;
  }, [path, tab, sec.key]);

  return (
    <div className="nxn" data-testid="nexus-nav" data-section={sec.key}>
      <nav className="nxn-secs" aria-label="NEXUS 구역">
        {(SECTIONS as Section[]).map((s) => (
          <Link carry={false} sec={s.key} key={s.key} href={s.href} className={'nxn-sec' + (s.key === sec.key ? ' on' : '')} aria-current={s.key === sec.key ? 'page' : undefined} title={s.q}>{s.label}</Link>
        ))}
        <button type="button" className="nxn-find" onClick={() => setOpen(true)} aria-label="코인·화면 찾기 (단축키 /)" title="코인·화면 찾기 — 단축키 / (⌘K 는 허브 명령판)">
          <span aria-hidden="true">⌕</span><span className="t">코인·화면 찾기</span><kbd>/</kbd>
        </button>
      </nav>
      {shown.length + folded.length > 0 ? (
        <nav className="nxn-subs" aria-label={`${sec.label} 하위 메뉴`}>
          <div className="nxn-scroll" ref={scrollRef}>
            {shown.map((u) => link(u, 'nxn-sub'))}
            {foldOn ? link(foldOn, 'nxn-sub nxn-more-sel', { testid: 'nexus-more-selected', title: `더보기 안 화면 · ${foldOn.g || '주요'}` }) : null}
            {!subOn && path !== sec.href ? <span className="nxn-sub nxn-here" title={path}>이 화면: {path}</span> : null}
          </div>
          {folded.length || arch.length ? (
            <details className="nxn-more" key={sec.key + path + (tab || '')} ref={moreRef} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
              <summary
                ref={moreBtnRef as React.RefObject<HTMLElement>}
                className={'nxn-sub nxn-more-btn' + (moreOpen ? ' open' : '')}
                data-testid="nexus-more"
                role="button"
                aria-haspopup="true"
                aria-expanded={moreOpen}
                aria-controls={popId}
                aria-label={`${sec.label} 더보기 ${moreCount}개${arch.length ? ` · 보관 ${arch.length}개` : ''}`}
                title={`${sec.label} 나머지 화면 ${moreCount}개${arch.length ? ' · 보관' : ''}`}
              >
                <span aria-hidden="true">⋯</span> 더보기 <em className="nxn-n">{moreCount}</em>
              </summary>
              <div className="nxn-pop" id={popId} data-testid="nexus-more-pop">
                {groups.map((gr) => (
                  <details key={gr.g} className="nxn-grp" open={gr.items.some((u) => isOn(u.href))}>
                    <summary className="nxn-g">{gr.g}<em>{gr.items.length}</em></summary>
                    {gr.items.map((u) => <span key={u.href} className="nxn-row" onClick={closeMore}>{link(u, 'nxn-it')}</span>)}
                  </details>
                ))}
                {arch.length ? (
                  <details className="nxn-arch">
                    <summary>안 쓰는 옛 화면 {arch.length}개 — 메뉴에서 뺐고, 옛 주소로 열면 그대로 열림</summary>
                    {arch.map((u) => <Link carry={false} sec={sec.key} key={u.href} href={u.href} className="nxn-it" title={u.href} onClick={closeMore}>{u.label}</Link>)}
                  </details>
                ) : null}
              </div>
            </details>
          ) : null}
        </nav>
      ) : null}
      {open ? <CoinSearch onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
