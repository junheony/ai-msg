// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProposalCards } from './ProposalCards';
import type { FlowProposal } from '../../../shared/flow-types';

const NOW = Date.UTC(2026, 10, 12, 0, 0);
const P = (id: string, created: number | null, validUntil: number | null): FlowProposal => ({ id, side: 'range', symbol: 'ARIAUSDT', type: 'box', entry: null, stop: null, t1: null, t2: null, box: { lo: 0.255, hi: 0.28, pivot: 0.27 }, validUntil, status: '대기', created });
describe('ProposalCards stale fold', () => {
  it('an old card without valid_until is folded under 「오래된 고정」, a fresh one stays a card', () => {
    render(<ProposalCards list={[P('P1', NOW - 30 * 3_600_000, null), P('P2', NOW - 3_600_000, null)]} symbol="ARIAUSDT" now={NOW} />);
    expect(screen.getAllByTestId('fw-prop')).toHaveLength(1);
    expect(screen.getByTestId('fw-stale').textContent).toContain('오래된 고정 1개');
    expect(screen.getByTestId('fw-prop-old').textContent).toContain('오래됨');
  });
});
