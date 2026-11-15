import { describe, expect, it } from 'vitest';
import { doneTotals, hubModeOf, hubModeOfRun } from './run-hub-mode';

describe('which hub bot a run belongs to', () => {
  it('its own mode, X and Telegram as the one 수다 bot, else a mode word in its name; else none', () => {
    expect(hubModeOf('trading')).toBe('trading');
    expect(hubModeOf('telegram')).toBe('yapping');
    expect(hubModeOf('grok')).toBeNull();
    expect(hubModeOfRun({ mode: null, name: 'msg-quant-copy-20261116' })).toBe('quant');
    expect(hubModeOfRun({ mode: null, name: 'grokbot-thread' })).toBeNull();
    // a word, not a substring: "gamer" is not 게임
    expect(hubModeOfRun({ mode: null, name: 'gamer-notes' })).toBeNull();
  });

  it('doneTotals counts finished runs only, per bot', () => {
    expect(doneTotals([
      { mode: 'trading', statusKind: 'done' }, { mode: 'trading', statusKind: 'done' }, { mode: 'trading', statusKind: 'partial' },
      { mode: 'x', statusKind: 'done' }, { mode: null, name: 'grok', statusKind: 'done' },
    ])).toEqual({ trading: 2, yapping: 1 });
  });
});
