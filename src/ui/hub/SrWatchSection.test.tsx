// @vitest-environment jsdom
/** 「감시 중 / 진입자리」: 진입자리가 맨 위, 내 감시 8개는 따로, 2시간 넘으면 낡음, 읽기 전용 · 모의 거래만 · 영어 이름표 없음. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { SrWatchSection, watchStamp } from './SrWatchSection';
import { SrPaperCard } from './SrPaperCard';
import { cleanWatch } from '../../shared/sr-watch';
import { WATCH_DOC, WATCH_NOW } from '../../shared/sr-watch.fixture';
import { buildBook, type SrPaperView } from '../../shared/sr-paper';

afterEach(cleanup);
const watch = (over: Record<string, unknown> = {}) => cleanWatch(WATCH_DOC(over));

describe('SrWatchSection', () => {
  it('shows the market line: BTC regime, SR file freshness, update time, counts', () => {
    render(<SrWatchSection watch={watch()} now={WATCH_NOW} />);
    expect(screen.getByTestId('sw-btc').textContent).toContain('하락(200일선 아래)');
    expect(screen.getByTestId('sw-btc').textContent).toContain('−32.8%');
    expect(screen.getByTestId('sw-sr').textContent).toContain('정상');
    expect(screen.getByTestId('sw-updated').textContent).toContain('12/10 08:15');
    expect(screen.getByTestId('sw-counts').textContent).toContain('진입자리 2');
    expect(screen.getByTestId('sw-gates').textContent).toContain('하락장 롱 금지·숏만');
    expect(screen.queryByTestId('sw-stale')).toBeNull();
    expect(screen.getByTestId('sw-paper').textContent).toBe('모의 거래만');
  });
  it('진입자리 rows come first with entry, 손절, 목표, 손익비, 점수, 북, crime flag and reason', () => {
    render(<SrWatchSection watch={watch()} now={WATCH_NOW} />);
    const rows = within(screen.getByTestId('sw-entry-list')).getAllByTestId('sw-row');
    expect(rows.map((r) => within(r).getByText(/^(SOMI|POWER)$/).textContent)).toEqual(['SOMI', 'POWER']);
    const somi = rows[0]!;
    expect(within(somi).getByTestId('sw-entry').textContent).toContain('0.15010');
    expect(within(somi).getByTestId('sw-sl').textContent).toContain('0.14036');
    expect(within(somi).getByTestId('sw-rr').textContent).toContain('3.59');
    expect(within(somi).getByTestId('sw-score').textContent).toContain('60');
    expect(within(somi).getByTestId('sw-book').textContent).toContain('기준 · 하락장');
    expect(within(somi).getByTestId('sw-mine')).toBeTruthy();
    expect(within(somi).getByTestId('sw-why').textContent).toContain('진입 ~9시간');
    const power = rows[1]!;
    expect(within(power).getByTestId('sw-crime-flag').textContent).toBe('크라임 경보');
    expect(within(power).getByTestId('sw-entry').textContent).toContain('0.087480 · 0.10267');
  });
  it('내 감시 코인 are grouped on their own; 관망 non-watched coins are only counted', () => {
    render(<SrWatchSection watch={watch()} now={WATCH_NOW} />);
    const mine = within(screen.getByTestId('sw-mine-list')).getAllByTestId('sw-watched-line');
    expect(mine.map((l) => l.querySelector('b')!.textContent)).toEqual(['SOMI', 'ARIA']);
    expect(within(screen.getByTestId('sw-near-list')).getAllByTestId('sw-watched-line').map((l) => l.querySelector('b')!.textContent)).toEqual(['DOGE']);
  });
  it('virtual positions: summary, open (waiting / filled), closed, recent alerts in plain Korean', () => {
    render(<SrWatchSection watch={watch()} now={WATCH_NOW} />);
    expect(screen.getByTestId('sw-vsum').textContent).toContain('진행 2');
    expect(screen.getByTestId('sw-vsum').textContent).toContain('+1.35R');
    const open = within(screen.getByTestId('sw-vopen')).getAllByTestId('sw-vpos');
    expect(open[0]!.textContent).toContain('체결'); expect(open[1]!.textContent).toContain('체결 대기'); expect(open[1]!.textContent).toContain('0/2 체결');
    expect(within(screen.getByTestId('sw-vclosed')).getByTestId('sw-closed').textContent).toContain('목표 도달');
    const al = screen.getByTestId('sw-alerts');
    expect(al.textContent).toContain('SOMI 롱 진입자리 · 기준/하락장');
    expect(within(al).getByTestId('sw-undelivered').textContent).toBe('전송 못 함');
  });
  it('older than 2 hours → 낡음 band, the numbers stay but are said to be old', () => {
    render(<SrWatchSection watch={watch()} now={WATCH_NOW + 2 * 3_600_000} />);
    expect(screen.getByTestId('sw-stale').textContent).toContain('낡음');
    expect(screen.getByTestId('sw-stale').textContent).toContain('3시간 전');
    expect(screen.getByTestId('sw').getAttribute('data-stale')).toBe('1');
    expect(screen.getByTestId('sw-updated').textContent).toContain('낡음');
  });
  it('SR file stale is said apart from the watch being stale', () => {
    render(<SrWatchSection watch={watch({ sr_stale: true, sr_age_h: 30 })} now={WATCH_NOW} />);
    expect(screen.getByTestId('sw-sr').textContent).toContain('낡음');
    expect(screen.queryByTestId('sw-stale')).toBeNull();
  });
  it('missing or unreadable → 낡음 band and no numbers, not a broken card', () => {
    render(<SrWatchSection watch={null} now={WATCH_NOW} />);
    expect(screen.getByTestId('sw-stale').textContent).toContain('읽지 못했어요');
    expect(screen.queryByTestId('sw-entry-list')).toBeNull();
    expect(screen.getByTestId('sw-paper')).toBeTruthy();
  });
  it('an older server without the field shows nothing', () => {
    const { container } = render(<SrWatchSection watch={undefined} now={WATCH_NOW} />);
    expect(container.textContent).toBe('');
  });
  it('empty lists say so', () => {
    render(<SrWatchSection watch={watch({ rows: [], virtual: { summary: {}, open: [], closed: [] }, recent_alerts: [] })} now={WATCH_NOW} />);
    expect(screen.getByTestId('sw-entry-empty')).toBeTruthy(); expect(screen.getByTestId('sw-vopen-empty')).toBeTruthy();
    expect(screen.getByTestId('sw-vclosed-empty')).toBeTruthy(); expect(screen.getByTestId('sw-alerts-empty')).toBeTruthy();
  });
  it('read only, no developer strings, no English internal labels', () => {
    const { container } = render(<SrWatchSection watch={watch()} now={WATCH_NOW} />);
    expect(container.querySelectorAll('button, form, input, select, textarea, a[href]').length).toBe(0);
    expect(container.textContent).not.toMatch(/PAPER|\.json|\.md|\.sh|sr_|v1|v4|\bSL\b|\bTP\b|R:R|undefined|null|NaN/);
  });
  it('watchStamp short form', () => { expect(watchStamp('2026-12-10 02:16 KST')).toBe('12/10 02:16'); expect(watchStamp(null)).toBe('—'); });
});

describe('inside the SR paper card', () => {
  const view = (o: Partial<SrPaperView> = {}): SrPaperView => ({
    generatedAt: new Date(WATCH_NOW).toISOString(),
    snapshots: { ops: { name: 'o', createdAt: new Date(WATCH_NOW - 3_600_000).toISOString(), fromFile: true }, loop: null },
    maxAgeH: 30, books: [buildBook('v1', { label: '기준 북 v1 (비교용)', rule: '손절 0.5ATR' }, null, null, WATCH_NOW)], notes: [], loop: null, research: null, ...o,
  });
  it('the watch section is the first block, under the head, with the 모의 거래만 badge kept', () => {
    render(<SrPaperCard view={view({ watch: watch() })} now={WATCH_NOW} />);
    const card = screen.getByTestId('sr-paper');
    const secs = [...card.querySelectorAll(':scope > section')].map((s) => s.getAttribute('aria-label'));
    expect(secs[0]).toBe('감시 중 / 진입자리');
    expect(screen.getByTestId('sp-paper-only').textContent).toBe('모의 거래만');
  });
  it('without the field the card is the same as before', () => {
    render(<SrPaperCard view={view()} now={WATCH_NOW} />);
    expect(screen.queryByTestId('sw')).toBeNull();
  });
});
