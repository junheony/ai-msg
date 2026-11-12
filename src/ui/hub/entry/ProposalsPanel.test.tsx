// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { Proposal, ProposalsResponse } from '../../../shared/proposal-types';
import { aProposal } from '../../../server/hub/proposals/testkit';
import { buildStats } from '../../../server/hub/proposals/service';
import { counts, plainCondition, ProposalsPanel, PROPOSAL_ESTIMATE, PROPOSAL_NOT_PASSED, verdictOf } from './ProposalsPanel';

afterEach(cleanup);
const mk = (i: number, over: Partial<Proposal> = {}): Proposal => ({ ...aProposal(), id: `S${i}:LONG:breakout:${i}`, sym: `S${i}`, createdAt: 1_800_000_000_000 + i * 1000, ...over });
const closed = (i: number, outcome: 'target' | 'stopped', r: number, ver = 1): Proposal => ({
  ...mk(100 + i, { ver, status: outcome }),
  result: { outcome, r, fill: 1, exit: 1, grossR: r, costR: 0, fundingR: 0, mfeR: 0, maeR: 0, holdBars: 3, firedAt: 0, closedAt: 0 },
  post: { verdict: outcome === 'target' ? 'win' : 'loss', tags: outcome === 'stopped' ? ['휩쏘'] : ['T1 빠른 도달'], note: '메모' },
});
const resp = (active: Proposal[], recent: Proposal[], gatePass: boolean | null = false): ProposalsResponse => ({
  paper_only: true, estimated: true, ts_kst: '2026-11-12 01:00:00 KST', ver: 2, active, recent, ...buildStats(recent),
  scan: { universe: 330, scanned: 120, perTick: 60, tickMs: 60_000, lastAt: 1, lastError: null, backoffUntil: null },
  improvement: { current: 2, lastChange: { ver: 2, at: 1_800_000_000_000, note: 'v2 — slMinPct 0.008→0.02' }, recentTrials: [{ at: 1_800_000_000_000, decision: 'reject', label: 't1R 1.3→2', reason: '현행보다 낮음' }], lastReviewAt: 1_800_000_000_000, gatePass },
});

describe('ProposalsPanel', () => {
  const active = [...Array.from({ length: 11 }, (_, i) => mk(i)), mk(50, { status: 'triggered' }), mk(51, { status: 'target' })];
  const data = resp(active, [closed(1, 'target', 1), closed(2, 'stopped', -1.1), closed(3, 'stopped', -1.1, 2)]);

  it('headline counts equal the cards: progress = shown + folded, and finished items are not counted as progress', () => {
    const c = counts(data);
    expect(c.live).toBe(12); expect(c.pending).toBe(11); expect(c.triggered).toBe(1); expect(c.shown + c.folded).toBe(c.live);
    render(<ProposalsPanel data={data} error={null} />);
    const inList = within(screen.getByTestId('ep-cards')).getAllByRole('listitem').filter((e) => e.getAttribute('data-testid')?.startsWith('ep-card-')).length;
    const inMore = within(screen.getByTestId('ep-more')).getAllByRole('listitem').length;
    expect(inList).toBe(c.shown); expect(inMore).toBe(c.folded);
    expect(screen.getByTestId('ep-count').textContent).toContain(`진행 ${c.live}`);
    expect(screen.queryByTestId('ep-card-S51:LONG:breakout:51')).toBeNull();
  });
  it('no item appears in two lists', () => {
    render(<ProposalsPanel data={data} error={null} />);
    const ids = [...document.querySelectorAll('[data-testid^="ep-card-"]')].map((e) => e.getAttribute('data-testid'));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('the triggered one is listed first', () => {
    render(<ProposalsPanel data={data} error={null} />);
    expect(within(screen.getByTestId('ep-cards')).getAllByRole('listitem')[0]!.getAttribute('data-testid')).toBe('ep-card-S50:LONG:breakout:50');
  });
  it('the headline hit rate and the version table come from the same records', () => {
    render(<ProposalsPanel data={data} error={null} />);
    const rows = within(screen.getByTestId('ep-versions')).getAllByRole('row').slice(1);
    const sumN = rows.reduce((a, r) => a + Number(r.querySelectorAll('td')[0]!.textContent), 0);
    expect(sumN).toBe(data.summary.n);
    expect(screen.getByTestId('ep-count').textContent).toContain(`종결 ${data.summary.n}`);
    expect(screen.getByTestId('ep-fails').textContent).toContain('휩쏘 2');
  });
  it('labels the estimate and the failed backtest; shows the improvement card; offers no control', () => {
    const { container } = render(<ProposalsPanel data={data} error={null} />);
    expect(screen.getByTestId('ep-badge').textContent).toBe(`${PROPOSAL_ESTIMATE} · ${PROPOSAL_NOT_PASSED}`);
    expect(screen.getByTestId('ep-gate').textContent).toContain('미통과');
    const imp = screen.getByTestId('ep-improve');
    expect(imp.textContent).toContain('현재 2판'); expect(imp.textContent).toContain('최근 변경 2판');
    expect((imp as HTMLDetailsElement).open).toBe(false);
    expect(screen.getByTestId('ep-trials').textContent).toContain('기각');
    expect(container.querySelectorAll('button, select, input, textarea, form, [role="button"]').length).toBe(0);
  });
  it('a card carries entry, stop, T1, T2, the one-line condition, the rule version and a collapsed rationale', () => {
    render(<ProposalsPanel data={resp([mk(1)], [])} error={null} />);
    const card = screen.getByTestId('ep-card-S1:LONG:breakout:1');
    for (const k of ['진입', '손절', '1차', '2차']) expect(card.textContent).toContain(k);
    expect(card.querySelector('.ep-cond')!.textContent).toContain('손절');
    expect(card.querySelector('.ep-ver')!.textContent).toBe('1판');
    expect((card.querySelector('.ep-why') as HTMLDetailsElement).open).toBe(false);
  });
  it('the headline sentence uses the same counts as the cards, and no English keys or version ids show', () => {
    render(<ProposalsPanel data={data} error={null} />);
    const c = counts(data);
    expect(screen.getByTestId('ep-verdict').textContent).toBe(verdictOf(c));
    expect(screen.getByTestId('ep-verdict').textContent).toContain(`발동한 제안 ${c.triggered}건`); expect(screen.getByTestId('ep-verdict').textContent).toContain(`${c.pending}건`);
    const txt = screen.getByTestId('ep').textContent!;
    expect(txt).not.toMatch(/\bT[12]\b|\bv\d\b|OOS|slMinPct/);
    expect(verdictOf(counts(resp([], [])))).toContain('없습니다');
  });
  it('the closed fold says when it holds only the latest part of all closed records', () => {
    render(<ProposalsPanel data={resp([], [closed(1, 'target', 1)])} error={null} />);
    expect(screen.getByTestId('ep-closed').textContent).toContain('최근 종결 1');
    expect(plainCondition('71218.1 재테스트 실패 시 롱 · 손절 69793.7 · T1 73069.8 → T2 74779.0')).toBe('71218.1 재테스트 실패 시 롱 · 손절 69793.7 · 1차 목표 73069.8 · 2차 목표 74779.0');
  });
  it('empty and error states say so instead of showing blanks', () => {
    render(<ProposalsPanel data={resp([], [])} error={null} />); expect(screen.getByTestId('ep-empty')).toBeTruthy(); cleanup();
    render(<ProposalsPanel data={null} error="boom" />); expect(screen.getByTestId('ep').textContent).toContain('응답 없음');
  });
});
