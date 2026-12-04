// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { parseEventRanking } from '../../../shared/event-proposals';
import { EventRankingPanel } from './EventRankingPanel';

const NOW = Date.parse('2026-12-04T21:00:00+09:00');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'e1', sym: 'LDOUSDT', dir: 'LONG', family: 'liq_flush', createdAt: NOW - 3_600_000, firedAt: NOW - 3_600_000, entry: 0.842, status: 'holding', holdH: 72, stop: null, verify: 'shadow',
  prereg: { id: 'p1', sha256: '826e4214c0ffee' }, score: { expNetPct: 3.6, lo95Pct: 1.2, maePctP80: 4.1, rr: 0.88, rank: 1, nHist: 1722, bucket: '하락장' },
  reasons: ['이유 하나', '이유 둘', '이유 셋'], context: { owner: { distAtr: 0.8, src: '오너 지지선' }, flags: ['시장 동반 급락'] }, ...over,
});
const data = (rows: unknown[], extra: Record<string, unknown> = {}) => parseEventRanking({ at: NOW, rows, ...extra }, NOW);
const CONTROLS = 'button, select, input, textarea, form, iframe, [contenteditable], [role="button"], [role="switch"], [role="slider"], [role="tab"]';
afterEach(cleanup);

describe('이벤트 제안 panel', () => {
  it('shows the file\'s own numbers: R:R, 하한, verify badge, family tag, three reasons, owner level; no control', () => {
    const { container } = render(<EventRankingPanel data={data([row()])} error={null} now={NOW} />);
    const card = screen.getByTestId('ev-card-e1');
    expect(within(card).getByTestId('ev-rr').textContent).toBe('0.88R:R 점수');
    expect(card.textContent).toContain('+1.2%'); expect(card.textContent).toContain('평균 +3.6%'); expect(card.textContent).toContain('1,722건');
    expect(within(card).getByTestId('ev-verify').textContent).toBe('섀도우 관찰');
    expect(within(card).getByTestId('ev-family').textContent).toBe('청산성 급락');
    expect(within(card).getAllByRole('listitem').map((l) => l.textContent)).toEqual(expect.arrayContaining(['이유 하나', '이유 둘', '이유 셋']));
    expect(within(card).getByTestId('ev-ctx').textContent).toContain('0.8 ATR');
    expect(card.textContent).toContain('손절 없음 · 72시간 보유');
    expect(card.textContent).toContain('보유 중'); expect(card.textContent).toContain('정리 12/07');
    expect(container.querySelectorAll(CONTROLS).length).toBe(0);
    for (const d of container.querySelectorAll('details')) expect((d as HTMLDetailsElement).open).toBe(false);
    expect(screen.getByTestId('ev-panel').textContent).toContain('기존 S/R 제안은 게이트 판정 전까지 아래에 그대로');
  });
  it('a card with no score, no reasons and no context still draws (new or missing fields never break it)', () => {
    render(<EventRankingPanel data={data([{ sym: 'X', dir: 'SHORT', family: 'new_family' }])} error={null} now={NOW} />);
    const card = screen.getByTestId('ev-card-X:new_family:0');
    expect(within(card).getByTestId('ev-rr').textContent).toBe('—R:R 점수');
    expect(within(card).getByTestId('ev-family').textContent).toBe('new_family');
    expect(card.textContent).toContain('손절 없음');
  });
  it('closed rows go behind a fold and show the result the file recorded', () => {
    render(<EventRankingPanel data={data([row(), row({ id: 'e2', status: 'closed', result: { netPct: 3.9, grossPct: 4.2, fundingPct: -0.04, btcPct: 0.6 } })])} error={null} now={NOW} />);
    const fold = screen.getByTestId('ev-closed') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(within(fold).getByTestId('ev-result').textContent).toContain('+3.9% 순');
    expect(within(screen.getByTestId('ev-live')).getAllByTestId(/^ev-card-/)).toHaveLength(1);
  });
  it('missing file, empty list, stale and error each say so', () => {
    const { rerender } = render(<EventRankingPanel data={parseEventRanking(null, NOW)} error={null} now={NOW} />);
    expect(screen.getByTestId('ev-missing').textContent).toContain('기존 S/R 제안은 아래에 그대로');
    rerender(<EventRankingPanel data={data([])} error={null} now={NOW} />);
    expect(screen.getByTestId('ev-none').textContent).toContain('지금 이벤트 제안 없음');
    rerender(<EventRankingPanel data={parseEventRanking({ at: NOW - 3 * 3_600_000, rows: [] }, NOW)} error={null} now={NOW} />);
    expect(screen.getByTestId('ev-panel').textContent).toContain('2시간 넘게 갱신 없음');
    rerender(<EventRankingPanel data={null} error="ECONNREFUSED" now={NOW} />);
    expect(screen.getByTestId('ev-error').textContent).toContain('이벤트 제안 응답 없음');
    rerender(<EventRankingPanel data={null} error={null} now={NOW} />);
    expect(screen.queryByTestId('ev-panel')).toBeNull();
  });
  it('forward paper by family from the file is shown as is', () => {
    render(<EventRankingPanel data={data([row()], { forward: { liq_flush: { n: 12, meanPct: 0.8, lo95Pct: -0.4 } } })} error={null} now={NOW} />);
    expect(screen.getByTestId('ev-forward').textContent).toContain('청산성 급락 전진 페이퍼 12건 · 평균 +0.8% · 하한 −0.4%');
  });
});
