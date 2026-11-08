// @vitest-environment jsdom
/**
 * NEXUS 메뉴 더보기 복구(오너 t277u) — 실제 ia.ts/menu.ts 를 읽어 그린다(고정값 아님).
 *  - 더보기 버튼은 늘 "⋯ 더보기 N" 이고(선택 화면 이름으로 바뀌지 않음) aria 가 붙는다
 *  - 더보기 안 화면(/watchers)을 보면 줄 안에 선택 알약이 따로 생기고 버튼은 그대로
 *  - /watchers 딥링크는 시그널(정본), 시스템 줄에서 열면(history.state.nxSec) 시스템에 머문다
 *  - Esc 는 팝업을 닫고 초점을 버튼으로 · 바깥 클릭도 닫는다 · 팝업 항목 클릭은 구역을 history.state 에 남긴다
 *  - 시스템 줄 허브 알약 AWS·노드 → /sys#aws-health
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NexusNav } from './NexusNav';
import { NexusRouterProvider } from './router';

const go = (url: string, state: unknown = null) => history.replaceState(state, '', url);
const mount = () => render(<NexusRouterProvider><NexusNav /></NexusRouterProvider>);
afterEach(() => { cleanup(); go('/'); });

describe('NexusNav 더보기', () => {
  it('/watchers 딥링크: 시그널 구역 · 선택 알약 "감시기 현황" · 더보기 버튼은 "더보기 N" 그대로 + aria', () => {
    go('/?hub=nexus&nx=%2Fwatchers');
    mount();
    expect(screen.getByTestId('nexus-nav').getAttribute('data-section')).toBe('signal');
    const sel = screen.getByTestId('nexus-more-selected');
    expect(sel.textContent).toBe('감시기 현황'); expect(sel.classList.contains('on')).toBe(true); expect(sel.getAttribute('aria-current')).toBe('page');
    const more = screen.getByTestId('nexus-more');
    expect(more.textContent).toMatch(/^⋯ 더보기 \d+$/);
    expect(more.textContent).not.toMatch(/감시기/);
    expect(more.getAttribute('aria-haspopup')).toBe('true'); expect(more.getAttribute('aria-expanded')).toBe('false'); expect(more.getAttribute('aria-label')).toMatch(/^시그널 더보기 \d+개$/);
    expect(document.getElementById(more.getAttribute('aria-controls')!)).toBe(screen.getByTestId('nexus-more-pop'));
    // 팝업 안에 선택 항목이 있고 그 묶음은 펼쳐져 있다
    const pop = screen.getByTestId('nexus-more-pop');
    const it = within(pop).getByText('감시기 현황');
    expect(it.classList.contains('on')).toBe(true); expect(it.closest('details')!.hasAttribute('open')).toBe(true);
  });
  it('시스템 줄에서 연 /watchers(history.state.nxSec=sys): 시스템 구역에 머물고 선택 알약 · AWS·노드 알약도 보인다', () => {
    go('/?hub=nexus&nx=%2Fwatchers', { nxSec: 'sys' });
    mount();
    expect(screen.getByTestId('nexus-nav').getAttribute('data-section')).toBe('sys');
    // 시스템 줄에선 감시기 현황이 접히지 않은 알약(5개 ≤ SUB_VISIBLE)이라 선택 알약은 따로 없다
    expect(screen.queryByTestId('nexus-more-selected')).toBeNull();
    const on = screen.getByText('감시기 현황', { selector: 'a.nxn-sub' });
    expect(on.classList.contains('on')).toBe(true); expect(on.getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('nexus-aws-pill').getAttribute('href')).toBe('/?nx=/sys#aws-health'); // 모드 안에선 hub= 를 안 붙인다(router.tsx toNative)
    expect(screen.getByTestId('nexus-more').getAttribute('aria-label')).toMatch(/^시스템 더보기 \d+개$/);
  });
  it('엉뚱한 nxSec(그 구역에 없는 화면)은 무시한다', () => {
    go('/?hub=nexus&nx=%2Fwatchers', { nxSec: 'crime' });
    mount();
    expect(screen.getByTestId('nexus-nav').getAttribute('data-section')).toBe('signal');
  });
  it('열기/Esc(초점 복귀)/바깥 클릭 · 항목 클릭은 구역을 history.state 에 남긴다', () => {
    go('/?hub=nexus&nx=%2Fsys');
    mount();
    const details = screen.getByTestId('nexus-more').closest('details') as HTMLDetailsElement;
    const btn = screen.getByTestId('nexus-more');
    details.open = true; fireEvent(details, new Event('toggle'));
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(details.open).toBe(false); expect(document.activeElement).toBe(btn);
    details.open = true;
    fireEvent.pointerDown(document.body);
    expect(details.open).toBe(false);
    details.open = true;
    const first = screen.getByTestId('nexus-more-pop').querySelector<HTMLAnchorElement>('a.nxn-it')!;
    const target = new URL(first.href, 'http://x').searchParams.get('nx')!;
    fireEvent.pointerDown(first);
    expect(details.open).toBe(true); // 안쪽은 닫지 않는다
    fireEvent.click(first);
    expect(new URL(window.location.href).searchParams.get('nx')).toBe(target);
    expect(history.state).toEqual({ nxSec: 'sys' });
    expect(screen.getByTestId('nexus-more-selected').textContent).toBe(first.textContent);
    expect(screen.getByTestId('nexus-more').textContent).toMatch(/^⋯ 더보기 \d+$/); // 버튼 이름은 그대로
  });
  it('팝업에서 지금 보는 화면(켜진 항목)을 다시 골라도 주소·선택 알약은 그대로이고 팝업은 닫힌다', () => {
    go('/?hub=nexus&nx=%2Fwatchers');
    mount();
    const details = screen.getByTestId('nexus-more').closest('details') as HTMLDetailsElement;
    details.open = true;
    const on = screen.getByTestId('nexus-more-pop').querySelector<HTMLAnchorElement>('a.nxn-it.on')!;
    expect(on.textContent).toBe('감시기 현황');
    fireEvent.click(on);
    expect(new URL(window.location.href).searchParams.get('nx')).toBe('/watchers');
    expect(details.open).toBe(false);
    expect(screen.getByTestId('nexus-more-selected').textContent).toBe('감시기 현황');
    expect(screen.getByTestId('nexus-more').textContent).toMatch(/^⋯ 더보기 \d+$/);
  });
  it('AWS·노드 알약: /sys#aws-health 로 가고 켜지며, 시스템 알약은 꺼진다 · 뒤로 가면 돌아온다', async () => {
    go('/?hub=nexus&nx=%2Fsys');
    mount();
    const sysPill = screen.getByText('시스템', { selector: 'a.nxn-sub' });
    expect(sysPill.classList.contains('on')).toBe(true);
    fireEvent.click(screen.getByTestId('nexus-aws-pill'));
    await screen.findByTestId('nexus-aws-pill');
    expect(window.location.hash).toBe('#aws-health');
    expect(screen.getByTestId('nexus-aws-pill').classList.contains('on')).toBe(true);
    expect(screen.getByText('시스템', { selector: 'a.nxn-sub' }).classList.contains('on')).toBe(false);
    expect(history.state).toEqual({ nxSec: 'sys' });
  });
  it("찾기: '/' 는 코인·화면 찾기를 열고 ⌘K/Ctrl+K 는 허브 명령판 몫이라 건드리지 않는다(두 겹 방지)", () => {
    go('/?hub=nexus&nx=%2Fsys');
    mount();
    const ev = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog', { name: '코인·화면 찾기' })).toBeNull();
    fireEvent.keyDown(window, { key: '/' });
    expect(screen.getByRole('dialog', { name: '코인·화면 찾기' })).toBeTruthy(); // CoinSearch 가 그려졌다
    expect(screen.getByRole('button', { name: /코인·화면 찾기/ }).textContent).toContain('/');
  });
  it('구역에 더보기가 없으면 버튼도 없다(없는 걸 그리지 않음) — 모든 구역에서 더보기 수 = 접힌 하위 + more', async () => {
    const { SECTIONS, SUB_VISIBLE } = await import('@nexus-dash/lib/v2/ia');
    for (const s of SECTIONS as { key: string; href: string; subs: unknown[]; more: unknown[] }[]) {
      go('/?hub=nexus&nx=' + encodeURIComponent(s.href));
      const r = mount();
      const n = Math.max(0, s.subs.length - SUB_VISIBLE) + s.more.length;
      const btn = r.queryByTestId('nexus-more');
      if (n === 0 && s.key !== 'home') expect(btn).toBeNull();
      else expect(btn!.textContent).toBe(`⋯ 더보기 ${n}`);
      r.unmount();
    }
  });
});
