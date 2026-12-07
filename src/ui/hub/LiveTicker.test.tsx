// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitTicks, LiveTicker, TICK_CHAR_BUDGET, TICK_WHAT_MAX } from './HudParts';
import { TICK_ROWS, type TickRow } from './hud';

describe('1440 라이브 (P2-1)', () => {
  afterEach(cleanup);
  const tick = (k: string): TickRow => ({ key: k, who: 'OPS', bot: 'ops', what: k, at: '2026-11-16T03:00:00Z', verb: '끝냄' });

  it('shows every real row it is given (up to four), never a filler', () => {
    expect(TICK_ROWS).toBe(4);
    render(<LiveTicker rows={['a', 'b', 'c', 'd'].map(tick)} now={0} onOpen={() => {}} />);
    expect(screen.getByTestId('hud-ticker').querySelectorAll('.tk-row')).toHaveLength(4);
    cleanup();
    render(<LiveTicker rows={['a', 'b'].map(tick)} now={0} onOpen={() => {}} />);
    expect(screen.getByTestId('hud-ticker').querySelectorAll('.tk-row')).toHaveLength(2);
  });

  it('「▸ 자세히」 sits in the feed title line, at its end, and toggles', () => {
    const onToggle = vi.fn();
    const { rerender } = render(<LiveTicker rows={[tick('a')]} now={0} onOpen={() => {}} more={{ open: false, onToggle }} />);
    const head = screen.getByTestId('hud-ticker').querySelector('.tk-head')!;
    const btn = screen.getByTestId('hud-more');
    expect(btn.parentElement).toBe(head);
    expect(head.lastElementChild).toBe(btn);
    expect(btn.textContent).toBe('▸ 자세히');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledOnce();
    rerender(<LiveTicker rows={[tick('a')]} now={0} onOpen={() => {}} more={{ open: true, onToggle }} />);
    expect(screen.getByTestId('hud-more').getAttribute('aria-expanded')).toBe('true');
  });

  it('a long line is cut to the cap with …, the whole line kept in its title', () => {
    const long = '텔레그램 탭 작업을 최신 본선 위로 다시 올리기';
    render(<LiveTicker rows={[{ ...tick('a'), what: long }, { ...tick('b'), what: '짧은 줄' }]} now={0} onOpen={() => {}} />);
    const whats = [...document.querySelectorAll('.tk-row .what')].map((e) => e.textContent!);
    expect(whats[0]).toBe(`${[...long].slice(0, TICK_WHAT_MAX).join('').trimEnd()}…`);
    expect(whats[1]).toBe('짧은 줄');
    expect(document.querySelector('.tk-row button')!.getAttribute('title')).toContain(long);
  });

  it('takes rows only while they fit the first-screen character budget; always at least the newest one', () => {
    const at = '2026-11-16T03:00:00Z', now = Date.parse(at);
    const short = ['a', 'b', 'c', 'd'].map((k) => ({ ...tick(k), what: `짧은 줄 ${k}`, at }));
    expect(fitTicks(short, now)).toHaveLength(4);
    const long = ['a', 'b', 'c', 'd'].map((k) => ({ ...tick(k), who: '그록봇', bot: null, verb: '하는 중' as const, what: `아주 긴 작업 이름이 여기에 계속 이어집니다 ${k}`, at }));
    const fit = fitTicks(long, now);
    expect(fit.length).toBeLessThan(4);
    expect(fit.map((r) => r.key)).toEqual(['a', 'b', 'c', 'd'].slice(0, fit.length)); // newest first, never reordered
    // what the rows draw (name, cut line, verb, time) stays inside the budget
    render(<LiveTicker rows={long} now={now} onOpen={() => {}} />);
    const drawn = [...document.querySelectorAll('.tk-row')].map((e) => e.textContent!.replace(/\s+/g, '')).join('');
    expect(document.querySelectorAll('.tk-row')).toHaveLength(fit.length);
    expect([...drawn].length).toBeLessThanOrEqual(TICK_CHAR_BUDGET);
    expect(fitTicks([{ ...long[0]!, what: 'x'.repeat(200) }], now)).toHaveLength(1);
  });
});
