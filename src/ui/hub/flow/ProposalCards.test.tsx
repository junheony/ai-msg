// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ProposalCards, staleReason } from './ProposalCards';
import type { FlowProposal } from '../../../shared/flow-types';

const NOW = Date.UTC(2026, 10, 12, 0, 0);
const P = (id: string, created: number | null, validUntil: number | null): FlowProposal => ({ id, side: 'range', symbol: 'ARIAUSDT', type: 'box', entry: null, stop: null, t1: null, t2: null, box: { lo: 0.255, hi: 0.28, pivot: 0.27 }, validUntil, status: '대기', created });
describe('ProposalCards stale fold', () => {
  it('an old card without valid_until is folded under 「오래된 고정」, a fresh one stays a card', () => {
    render(<ProposalCards list={[P('P1', NOW - 30 * 3_600_000, null), P('P2', NOW - 3_600_000, null)]} symbol="ARIAUSDT" now={NOW} />);
    expect(screen.getAllByTestId('fw-prop')).toHaveLength(1);
    expect(screen.getByTestId('fw-stale').textContent).toContain('오래된 고정 1건');
    expect(screen.getByTestId('fw-prop-old').textContent).toContain('오래됨');
  });
  it('the real P1 (created 00:05 KST, no valid_until, seen 03:26) is folded; so are frozen, expired and out-of-box calls', () => {
    const HR = 3_600_000, kst = (h: number, m: number) => Date.UTC(2026, 10, 11, h - 9, m) + 24 * HR;
    const now = kst(3, 26), p1 = P('P1', kst(0, 5), null);
    expect(staleReason(p1, now, 0.2615)).toBe('만든 지 오래됨');
    expect(staleReason(P('Pn', now - HR, null), now, 0.2615)).toBeNull();
    expect(staleReason({ ...P('Pf', now - HR, null), status: '동결' }, now, 0.2615)).toBe('동결 상태');
    expect(staleReason(P('Pe', now - HR, now - 1), now, 0.2615)).toBe('유효 시간 지남');
    expect(staleReason(P('Pb', now - HR, null), now, 0.2851)).toBe('박스권 이탈');
    expect(staleReason({ ...P('Ps', now - HR, null), side: 'short', box: null, stop: 0.2885 }, now, 0.29)).toBe('손절가 이탈');
    cleanup();
    render(<ProposalCards list={[p1, { ...P('P2', now - HR, now - 1), side: 'short' }]} symbol="ARIAUSDT" now={now} px={0.2615} />);
    expect(screen.queryAllByTestId('fw-prop')).toHaveLength(0);
    expect(screen.getByTestId('fw-stale').textContent).toContain('오래된 고정 2건');
  });
});
