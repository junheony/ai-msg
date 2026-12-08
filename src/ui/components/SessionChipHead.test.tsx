// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { HeadItem, SessionChipHead } from './SessionChipHead';
import { publishSessionAvatars } from './SessionIcon';

afterEach(() => { cleanup(); vi.useRealTimers(); publishSessionAvatars(new Map(), {}, null); });

const head = (over: { sessionKey?: string; onRename?: (t: string | null) => void; phone?: boolean; run?: () => void } = {}) => (
  <SessionChipHead title="세션 1" sessionKey={over.sessionKey ?? 's1'} phone={over.phone} {...(over.onRename ? { onRename: over.onRename } : {})}
    groups={(ctl) => [[<HeadItem key="a" label="첫째" run={over.run ?? (() => {})} ctl={ctl} />, <HeadItem key="b" label="둘째" run={() => {}} ctl={ctl} />]]} />
);
const startRename = () => {
  fireEvent.doubleClick(screen.getByTestId('session-chip-head'));
  const input = screen.getByLabelText('채팅 이름') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '새 이름' } });
  return input;
};

describe('SessionChipHead · clean identity', () => {
  it('shows the readable instruction title while rename keeps the original text', () => {
    const title = '# 작업 지시 — 세션 검색 개선';
    render(<SessionChipHead title={title} sessionKey="s1" onRename={() => {}} groups={(ctl) => [[<HeadItem key="rename" label="이름 바꾸기" run={ctl.rename} ctl={ctl} />]]} />);
    const chip = screen.getByTestId('session-chip-head');
    expect(chip.querySelector('.head-chip-title')?.textContent).toBe('세션 검색 개선');
    fireEvent.doubleClick(chip);
    expect((screen.getByLabelText('채팅 이름') as HTMLInputElement).value).toBe(title);
  });
  it('R2: the session name only — engine and model in its tooltip; equivalent folder slugs do not repeat the title', () => {
    const { rerender, container } = render(<SessionChipHead title="Agentic Harness" sessionKey="s1" engine="hermes" model="gpt-6-astra" cwd="/work/agentic-harness" groups={() => []} />);
    const chip = screen.getByTestId('session-chip-head');
    expect(chip.querySelectorAll('.head-avatar, .engine-mark, .head-engine-chip')).toHaveLength(0);
    expect(chip.querySelector('.head-chip-title')?.textContent).toBe('Agentic Harness');
    expect(chip.querySelector('.head-chip-title')?.getAttribute('title')).toContain('Hermes');
    expect(chip.querySelector('.head-chip-title')?.getAttribute('title')).toContain('gpt-6-astra');
    // R2: the head is cut at 760, so the whole title leads its tooltip.
    expect(chip.querySelector('.head-chip-title')?.getAttribute('title')?.split('\n')[0]).toBe('Agentic Harness');
    expect(chip.getAttribute('title')).toBe('Agentic Harness');
    expect(container.querySelector('.pane-head-main > .folder-chip')).toBeNull();
    rerender(<SessionChipHead title="다음 배포 준비" sessionKey="s1" engine="hermes" model="gpt-6-astra" cwd="/work/agentic-harness" groups={() => []} />);
    expect(screen.getByTestId('session-chip-head').getAttribute('title')).toContain('/work/agentic-harness');
    fireEvent.click(screen.getByTestId('session-chip-head'));
    expect(screen.getByRole('menuitem', { name: /폴더: 에이전트 작업/ })).toBeTruthy();
  });
  it('R2: a chosen avatar is not drawn in the head (the session list row keeps it and its picker)', () => {
    publishSessionAvatars(new Map([['s1', { color: 3, mono: 'Al', icon: 'glyph:anchor', iconId: 's1' }]]), { s1: 'glyph:anchor' }, vi.fn());
    render(<SessionChipHead title="작업" sessionKey="s1" engine="hermes" model="gpt-6-astra" groups={() => []} />);
    expect(screen.getByTestId('session-chip-head').querySelectorAll('.head-avatar, .engine-mark')).toHaveLength(0);
    expect(document.querySelector('.head-avatar-pick')).toBeNull();
  });
});

describe('SessionChipHead · 이름 바꾸기', () => {
  it('Enter saves, Esc cancels, a keyboard blur (Tab) saves', () => {
    const onRename = vi.fn();
    render(head({ onRename }));
    fireEvent.keyDown(startRename(), { key: 'Enter' });
    expect(onRename).toHaveBeenLastCalledWith('새 이름');
    fireEvent.keyDown(startRename(), { key: 'Escape' });
    expect(onRename).toHaveBeenCalledTimes(1);
    fireEvent.blur(startRename());
    expect(onRename).toHaveBeenCalledTimes(2);
  });

  it('a press elsewhere that switches the session (the same head kept) drops the edit', () => {
    vi.useFakeTimers();
    const onRename = vi.fn();
    const { rerender } = render(head({ onRename }));
    const input = startRename();
    fireEvent.pointerDown(document.body);
    fireEvent.blur(input);
    fireEvent.pointerUp(document.body);
    // The sidebar row's click switches the session before the deferred save runs.
    rerender(head({ onRename, sessionKey: 's2' }));
    fireEvent.click(document.body);
    act(() => { vi.runAllTimers(); });
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('채팅 이름')).toBeNull();
  });

  it('a press elsewhere that unmounts the head (Chat keys it by session) drops the edit; one that does not saves', () => {
    vi.useFakeTimers();
    const onRename = vi.fn();
    const { unmount } = render(head({ onRename }));
    let input = startRename();
    fireEvent.pointerDown(document.body);
    fireEvent.blur(input);
    fireEvent.pointerUp(document.body);
    unmount();
    act(() => { vi.runAllTimers(); });
    expect(onRename).not.toHaveBeenCalled();
    render(head({ onRename }));
    input = startRename();
    fireEvent.pointerDown(document.body);
    fireEvent.blur(input);
    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    act(() => { vi.runAllTimers(); });
    expect(onRename).toHaveBeenCalledWith('새 이름');
  });
});

describe('SessionChipHead · 폰 시트', () => {
  it('is a modal dialog in <body>: Tab stays inside, Esc closes and focus returns to the chip', () => {
    render(<div className="topbar">{head({ phone: true })}</div>);
    const chip = screen.getByTestId('session-chip-head');
    fireEvent.click(chip);
    const dialog = screen.getByRole('dialog', { name: '세션 메뉴' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.closest('.topbar')).toBeNull();
    const [first, second] = screen.getAllByRole('menuitem');
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first!, { key: 'Tab' });
    expect(screen.getByRole('dialog', { name: '세션 메뉴' })).toBeTruthy();
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second!, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second!, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '세션 메뉴' })).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it('a press on the scrim closes it; one inside the sheet does not', () => {
    render(head({ phone: true }));
    fireEvent.click(screen.getByTestId('session-chip-head'));
    const dialog = screen.getByRole('dialog', { name: '세션 메뉴' });
    fireEvent.pointerDown(dialog);
    expect(screen.getByRole('dialog', { name: '세션 메뉴' })).toBeTruthy();
    fireEvent.pointerDown(document.querySelector('.head-menu-scrim')!);
    expect(screen.queryByRole('dialog', { name: '세션 메뉴' })).toBeNull();
  });



  it('desktop keeps a role="menu" dropdown under the chip, Tab closes it', () => {
    render(head());
    fireEvent.click(screen.getByTestId('session-chip-head'));
    const menu = screen.getByRole('menu');
    expect(menu.closest('.head-chip-wrap')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(menu, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
