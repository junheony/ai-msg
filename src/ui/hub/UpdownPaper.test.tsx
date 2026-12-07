// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { UdStrategy, UpdownPaperView } from '../../shared/updown-paper';
import { UpdownPaper, usd } from './UpdownPaper';

afterEach(cleanup);

const row = (id: string, o: Partial<UdStrategy> = {}): UdStrategy => ({
  id, label: id, rule: `${id} 규칙`, blurb: `${id} 한 줄`, lane: 'ETH 30초', compare: false, n: 0, w: 0, l: 0, winRate: null, pnl: 0, ev: null, avgPayout: null, lastSignal: null, stop: false, stopFrom: 60, todayN: 0, todayPnl: 0, recent: [], ...o,
});
const NOW = Date.parse('2026-12-07T06:20:00Z');
const view = (o: Partial<UpdownPaperView> = {}): UpdownPaperView => ({
  phase: 'running', windowText: '12-07 09:00 ~ 03-07 09:00', asOf: '2026-12-07T06:19:50Z',
  hero: { pnl: 271, todayPnl: 271, todayN: 17, n: 17, w: 11, l: 6, winRate: 11 / 17, breakEven: 0.57, uniqueN: 11, uniqueW: 7, uniquePnl: 165 },
  series: [{ t: NOW - 3_600_000, v: 72 }, { t: NOW - 1_800_000, v: -28 }, { t: NOW - 600_000, v: 271 }],
  active: [row('N2', { n: 2, w: 2, winRate: 1, pnl: 160, recent: [77, 83], lastSignal: '12-07 14:20', ev: 0.8, avgPayout: 0.8, blurb: 'BTC 5분 급등(+0.1%↑·거래량 급증) → BTC 30초 하락' }), row('C1', { n: 2, w: 1, l: 1, winRate: 0.5, pnl: -28, stop: true, recent: [72, -100], blurb: 'ETH 5분 급등(+0.2%↑·거래량 급증) → ETH 30초 하락' })],
  idle: [row('A3', { blurb: 'ETH 5분 매도가 몰리면(-0.1%↓·거래량 급증) → ETH 30초 상승' }), row('FR22 · 60초', { lane: 'ETH 60초', blurb: 'FR22와 같은 신호 → ETH 60초 하락' })],
  compare: [row('T009NF', { compare: true, n: 1, l: 1, winRate: 0, pnl: -100, recent: [-100], blurb: '호가 하한만 뺀 T009 → ETH 60초 하락' })],
  runner: { ok: true, text: '러너 4개 정상', pending: 1 },
  ...o,
});

describe('UpdownPaper', () => {
  it('leads with the cumulative P&L, then today / win rate / trades, and says what break-even is', () => {
    render(<UpdownPaper v={view()} now={NOW} />);
    expect(screen.getByTestId('ud-pnl').textContent).toBe('+$271');
    expect(screen.getByTestId('ud-pnl').className).toContain('up');
    const t = screen.getByTestId('updown-paper').textContent ?? '';
    expect(t).toContain('64.7%');
    expect(t).toContain('11승 6패');
    expect(t).toContain('본전 승률 57% 넘음');
    expect(t).toContain('한 번씩만 세면 11건 · 7승 4패 · +$165');
  });

  it('lists active strategies in the given order with signed, colored P&L, and folds idle and compare rows', () => {
    render(<UpdownPaper v={view()} now={NOW} />);
    const rows = screen.getAllByTestId('ud-row').map((r) => r.getAttribute('data-strategy'));
    expect(rows).toEqual(['N2', 'C1', 'T009NF']); // compare rows live in their own folded group, after the active ones
    const idle = screen.getByTestId('ud-idle') as HTMLDetailsElement;
    expect(idle.open).toBe(false);
    expect(idle.textContent).toContain('아직 거래가 없는 전략 2개');
    expect(idle.textContent).toContain('FR22 · 60초');
    const cmp = screen.getByTestId('ud-compare') as HTMLDetailsElement;
    expect(cmp.open).toBe(false);
    expect(cmp.textContent).toContain('합계에 넣지 않아요');
    const n2 = screen.getAllByTestId('ud-row')[0]!;
    expect(within(n2).getByText('+$160').className).toContain('up');
    expect(within(screen.getAllByTestId('ud-row')[1]!).getByText(`${'\u2212'}$28`).className).toContain('down');
  });

  it('shows a one-line description under the name on every row, even when the row is closed', () => {
    render(<UpdownPaper v={view()} now={NOW} />);
    const n2 = screen.getAllByTestId('ud-row')[0] as HTMLDetailsElement;
    expect(n2.open).toBe(false);
    expect(n2.querySelector('.ud-blurb')?.textContent).toBe('BTC 5분 급등(+0.1%↑·거래량 급증) → BTC 30초 하락');
    expect(n2.querySelector('summary')!.textContent).toContain('BTC 5분 급등');
    const idle = screen.getByTestId('ud-idle');
    expect(idle.textContent).toContain('ETH 5분 매도가 몰리면');
    expect(idle.textContent).toContain('FR22와 같은 신호 → ETH 60초 하락');
    const cmp = screen.getByTestId('ud-compare');
    expect(cmp.textContent).toContain('호가 하한만 뺀 T009 → ETH 60초 하락');
  });

  it('shows the stop badge only on the row that reached it, and expands to the rule and detail', () => {
    render(<UpdownPaper v={view()} now={NOW} />);
    expect(screen.getAllByText('중지 기준 도달')).toHaveLength(1);
    const n2 = screen.getAllByTestId('ud-row')[0] as HTMLDetailsElement;
    expect(n2.open).toBe(false);
    fireEvent.click(n2.querySelector('summary')!);
    n2.open = true;
    expect(n2.textContent).toContain('N2 규칙');
    expect(n2.textContent).toContain('평균 배당률');
    expect(n2.querySelectorAll('.ud-dots i')).toHaveLength(2);
  });

  it('uses no jargon from the old page', () => {
    render(<UpdownPaper v={view()} now={NOW} />);
    const t = screen.getByTestId('updown-paper').textContent ?? '';
    expect(t).not.toMatch(/켈리|그림자|기대값|깃발/);
  });

  it('before any trade it says so instead of showing $0, and draws no chart; before the window it names the start', () => {
    const empty = view({ hero: { pnl: 0, todayPnl: 0, todayN: 0, n: 0, w: 0, l: 0, winRate: null, breakEven: null, uniqueN: null, uniqueW: null, uniquePnl: null }, series: [], active: [], phase: 'before' });
    const { container } = render(<UpdownPaper v={empty} now={NOW} />);
    expect(screen.getByTestId('ud-pnl').textContent).toBe('—');
    expect(container.textContent).toContain('09:00 ~ 03-07 09:00 (KST)에 시작해요');
    expect(container.querySelector('svg.ud-chev + *, figure.ud-chart')).toBeNull();
    expect(screen.queryByTestId('ud-overlap')).toBeNull();
  });

  it('hides the overlap line when there is no overlap number, and warns in words when a runner is down', () => {
    render(<UpdownPaper v={view({ hero: { ...view().hero, uniqueN: null, uniqueW: null, uniquePnl: null }, runner: { ok: false, text: '러너 확인 필요', pending: 0 } })} now={NOW} />);
    expect(screen.queryByTestId('ud-overlap')).toBeNull();
    expect(screen.getByTestId('ud-foot').textContent).toContain('러너 확인 필요');
    expect(screen.getByTestId('ud-foot').textContent).toContain('실주문 없음');
    expect(screen.getByTestId('ud-foot').querySelector('.ud-dot.bad')).not.toBeNull();
  });

  it('formats money with a real minus sign and no cents', () => {
    expect(usd(-28)).toBe(`${'\u2212'}$28`);
    expect(usd(1234.4)).toBe('+$1,234');
    expect(usd(0)).toBe('$0');
  });
});
