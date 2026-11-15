// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TickLine, TICK_EVERY_MS } from './HudParts';
import type { TickRow } from './hud';

const T = Date.parse('2026-11-16T03:00:00Z');
const row = (k: string, what: string, min: number): TickRow => ({ key: `d:${k}`, who: 'OPS', bot: 'ops', what, at: new Date(T - min * 60_000).toISOString(), verb: '끝냄' });

describe('390 한 줄 티커 (2차 P0-2)', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('no rows → nothing drawn (no empty strip, no made-up line)', () => {
    const { container } = render(<TickLine rows={[]} now={T} onOpen={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the newest line, the next one every 4s, and holds while hovered', () => {
    vi.useFakeTimers();
    render(<TickLine rows={[row('a', '첫 줄', 1), row('b', '둘째 줄', 2)]} now={T} onOpen={() => {}} />);
    const box = screen.getByTestId('hud-tickline');
    expect(box.textContent).toContain('첫 줄');
    act(() => { vi.advanceTimersByTime(TICK_EVERY_MS); });
    expect(box.textContent).toContain('둘째 줄');
    fireEvent.mouseEnter(box);
    act(() => { vi.advanceTimersByTime(TICK_EVERY_MS * 3); });
    expect(box.textContent).toContain('둘째 줄');
  });

  it('a tap opens the line it shows', () => {
    const onOpen = vi.fn();
    render(<TickLine rows={[row('a', '첫 줄', 1)]} now={T} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ key: 'd:a' }));
  });
});
