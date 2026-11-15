// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LiveTicker, TICK_FOLDED, XpBars } from './HudParts';
import type { TickRow, XpRow } from './hud';

const xp = (who: string, bot: XpRow['bot'], level: number | null): XpRow => ({ key: who, who, bot, n: 1, xp: 10, level, toNext: level === null ? null : 40, done: level === null ? null : 5 });

describe('개요 XP 줄 (2차 P1-3 후속)', () => {
  afterEach(cleanup);

  it('a row whose level is hidden still shows the bot name, not just an icon', () => {
    render(<XpBars rows={[xp('OPS', 'ops', 9), xp('MSG 터미널', 'msg', null)]} />);
    const rows = [...document.querySelectorAll('.xp-row')];
    const shown = (el: Element) => [...el.querySelectorAll('.nm span')].filter((s) => !s.classList.contains('sr-only') && !s.classList.contains('hud-glyph')).map((s) => s.textContent);
    expect(shown(rows[1]!)).toContain('MSG 터미널');
    expect(rows[1]!.querySelector('.lv')).toBeNull();
    // with a level the icon + Lv carry the row; the name stays for screen readers
    expect(rows[0]!.querySelector('.sr-only')?.textContent).toBe('OPS');
    expect(rows[0]!.querySelector('.lv')?.textContent).toBe('Lv 9');
  });
});

describe('1440 라이브 접기', () => {
  afterEach(cleanup);
  const tick = (k: string): TickRow => ({ key: k, who: 'OPS', bot: 'ops', what: k, at: '2026-11-16T03:00:00Z', verb: '끝냄' });

  it('folded until 라이브 is pressed, then open', () => {
    render(<LiveTicker rows={['a', 'b', 'c', 'd'].map(tick)} now={0} onOpen={() => {}} />);
    const box = screen.getByTestId('hud-ticker');
    expect(TICK_FOLDED).toBe(2);
    expect(box.classList.contains('open')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /라이브/ }));
    expect(box.classList.contains('open')).toBe(true);
    expect(box.querySelectorAll('.tk-row')).toHaveLength(4);
  });
});
