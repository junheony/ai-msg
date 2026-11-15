// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { failedReads, fetchErrorLine, RETRY_SAY, TradingFetchErrors } from './TradingFetchErrors';

afterEach(cleanup);
const down = { view: null, error: 'signal timed out' };
const up = { view: {} as never, error: null };

describe('TradingFetchErrors', () => {
  it('three reads failing the same way read as one Korean line with no English, named once each', () => {
    const names = failedReads({ binance: down, risk: down, vc: down });
    expect(names).toEqual(['내 계좌', '위험', '홀드']);
    render(<TradingFetchErrors names={names} />);
    const line = screen.getByTestId('tr-fetch-err').textContent!;
    expect(line).toBe(`${fetchErrorLine(names)} · 3곳`);
    // the polling note is the retry mark's tooltip, not words on the line (390 HUD)
    expect(screen.getByRole('img', { name: RETRY_SAY }).getAttribute('title')).toBe(RETRY_SAY);
    expect(line).not.toMatch(/[A-Za-z]/);
    // the Trading room stays control-free: no retry button, the reads poll on their own
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
  it('a read that still has a (stale) view is not counted; a guest has no account read; nothing failed → nothing drawn', () => {
    expect(failedReads({ binance: { view: {} as never, error: 'x' }, risk: down, vc: up })).toEqual(['위험']);
    expect(failedReads({ binance: null, risk: down, vc: down })).toEqual(['위험', '홀드']);
    const { container } = render(<TradingFetchErrors names={failedReads({ binance: up, risk: up, vc: { view: null, error: null } })} />);
    expect(container.innerHTML).toBe('');
  });
});
