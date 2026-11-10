// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MenuList } from './SessionMenu';

/** jsdom has no layout: each menu reports the box its CSS would give it (fixed at 0,0 → the containing block's origin). */
function layout(natural: { left: number; top: number; width: number; height: number }) {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('role') !== 'menu') return new DOMRect(0, 0, 0, 0);
    const fixed = this.style.position === 'fixed';
    const left = fixed ? parseFloat(this.style.left) : natural.left;
    const top = fixed ? parseFloat(this.style.top) : natural.top;
    return new DOMRect(left, top, natural.width, natural.height);
  });
}

describe('MenuList placement', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('a menu that would cross the left edge is lifted to position: fixed and moved back inside the window', () => {
    layout({ left: -120, top: 100, width: 300, height: 200 });
    render(<MenuList label="새 세션" onClose={() => {}}><button type="button" role="menuitem">a</button></MenuList>);
    const menu = screen.getByRole('menu');
    expect(menu.style.position).toBe('fixed');
    expect(menu.style.left).toBe('8px');
    expect(menu.style.top).toBe('100px');
  });

  it('one past the bottom-right corner comes back inside too', () => {
    layout({ left: window.innerWidth - 100, top: window.innerHeight - 50, width: 300, height: 200 });
    render(<MenuList label="m" onClose={() => {}}><button type="button" role="menuitem">a</button></MenuList>);
    const menu = screen.getByRole('menu');
    expect(menu.style.left).toBe(`${window.innerWidth - 308}px`);
    expect(menu.style.top).toBe(`${window.innerHeight - 208}px`);
  });

  it('the phone sheet (modal) is left to its dialog', () => {
    layout({ left: -120, top: 100, width: 300, height: 200 });
    render(<MenuList label="m" modal onClose={() => {}}><button type="button" role="menuitem">a</button></MenuList>);
    expect(screen.getByRole('menu').style.position).toBe('');
  });
});
