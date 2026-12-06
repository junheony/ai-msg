// @vitest-environment jsdom
/** 트레이딩 요약 「SR · 켈리 페이퍼」: 낡은 데이터는 말로 경고하고, 북은 체결 건 기준으로만 말하고, 읽기 전용이다. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { SrPaperCard, fmtAge, fmtPct, fmtPx, fmtR, fmtStamp, snapVerdict, srPaperHealth } from './SrPaperCard';
import { buildBook, type SrPaperView } from '../../shared/sr-paper';

afterEach(cleanup);
const NOW = Date.parse('2026-12-04T12:00:00Z'); // 12/04 21:00 KST
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const P = (id: string, sym: string, ts: string, ms: number) => ({ id, symbol: sym, side: 'long', entry: 0.02257, sl: 0.0193, tp: 0.028965, rr: 1.957, ts_kst: ts, ts_ms: ms });
const v1 = () => buildBook('v1', { label: '기준 북 v1 (비교용)', rule: '손절 0.5ATR' }, [P('a', 'AAAUSDT', '2026-12-03 09:18 KST', 1), P('b', 'BBBUSDT', '2026-12-04 09:14 KST', 2)], [{ id: 'a', status: 'sl', net_R: -1.0115, exit_ts: 3, resolved_kst: '2026-12-04 09:14 KST' }], NOW);
const v3 = () => buildBook('v3a', { label: '병렬 북 v3a (전진만)', rule: '손절 1.5ATR' }, null, null, NOW);
const view = (o: Partial<SrPaperView> = {}): SrPaperView => ({
  generatedAt: new Date(NOW).toISOString(),
  snapshots: { ops: { name: 'o', createdAt: hoursAgo(0.6), fromFile: true }, loop: { name: 'l', createdAt: hoursAgo(2), fromFile: true } },
  maxAgeH: 30, books: [v1(), v3()], notes: [],
  research: { updated: '2026-12-04 21:00', testOpens: 10, verdict: '통과한 SR 전략은 아직 없어요', nextStep: 'v3a 100건 대기', variants: [{ name: 'v4 겹침 존', meanR: 0.12, n: 406, ciLow: -0.01, ciHigh: 0.238, passed: false, note: null }] },
  ...o,
});

describe('number and time shapes', () => {
  it('R, percent, price, age and stamp each have one shape', () => {
    expect(fmtR(0.1204)).toBe('+0.12R'); expect(fmtR(-1.0115)).toBe('−1.01R'); expect(fmtR(0)).toBe('0.00R'); expect(fmtR(null)).toBe('—');
    expect(fmtPct(47.4)).toBe('47%'); expect(fmtPct(null)).toBe('—');
    expect(fmtPx(77257.64)).toBe('77,257.6'); expect(fmtPx(2.8909)).toBe('2.8909'); expect(fmtPx(0.006623)).toBe('0.006623'); expect(fmtPx(null)).toBe('—');
    expect(fmtAge(0.2)).toBe('12분 전'); expect(fmtAge(5)).toBe('5시간 전'); expect(fmtAge(47.9)).toBe('2일 전'); expect(fmtAge(null)).toBe('나이 모름');
    expect(fmtStamp('2026-12-04T11:44:08Z')).toBe('12/04 20:44');
  });
  it('snapshot verdict: 3h fine, under the limit 오래됨, past it 낡음', () => {
    expect(snapVerdict(1, 30)).toEqual({ tone: 'ok', word: '정상' });
    expect(snapVerdict(10, 30)).toEqual({ tone: 'warn', word: '오래됨' });
    expect(snapVerdict(35, 30)).toEqual({ tone: 'bad', word: '낡음' });
    expect(snapVerdict(null, 30)).toEqual({ tone: 'off', word: '없음' });
  });
});

describe('srPaperHealth', () => {
  it('fresh → 정상, no warnings', () => { expect(srPaperHealth(view(), NOW)).toMatchObject({ state: '정상', tone: 'ok', warnings: [] }); });
  it('ops stale but the loop\'s own snapshot fresh → 운영 SR 낡음 (bad), and says the loop keeps going', () => {
    const h = srPaperHealth(view({ snapshots: { ops: { name: 'o', createdAt: hoursAgo(35), fromFile: true }, loop: { name: 'l', createdAt: hoursAgo(1), fromFile: true } } }), NOW);
    expect(h).toMatchObject({ state: '운영 SR 낡음', tone: 'bad' });
    expect(h.warnings.map((w) => w.text).join(' ')).toMatch(/운영 SR은 35시간 전 값/);
    expect(h.warnings.map((w) => w.text).join(' ')).toMatch(/자체 스냅샷/);
  });
  it('every snapshot past the limit → 제안 멈춤', () => {
    const old = { name: 'o', createdAt: hoursAgo(35), fromFile: true };
    const h = srPaperHealth(view({ snapshots: { ops: old, loop: null } }), NOW);
    expect(h.state).toBe('제안 멈춤');
    expect(h.warnings[0]!.text).toMatch(/새 제안이 멈춰/);
  });
  it('no snapshot at all → 제안 멈춤', () => { expect(srPaperHealth(view({ snapshots: { ops: null, loop: null } }), NOW).state).toBe('제안 멈춤'); });
});

describe('SrPaperCard', () => {
  it('first load keeps the place, a failed read says so in one line', () => {
    render(<SrPaperCard view={undefined} now={NOW} />);
    expect(screen.getByTestId('sr-paper').getAttribute('aria-busy')).toBe('true');
    cleanup();
    render(<SrPaperCard view={null} now={NOW} />);
    expect(screen.getByText('페이퍼 기록을 읽지 못했어요. 잠시 뒤 다시 확인해요.')).toBeTruthy();
    expect(screen.getByTestId('sr-paper').textContent).toContain('모의 거래만');
  });
  it('fresh data: PAPER 배지, 두 스냅샷 줄, 두 북, 제안, 연구 상태', () => {
    render(<SrPaperCard view={view()} now={NOW} />);
    const card = screen.getByTestId('sr-paper');
    expect(within(card).getByTestId('sp-paper-only').textContent).toBe('모의 거래만');
    expect(within(card).queryByTestId('sp-warn')).toBeNull();
    expect(within(card).getByTestId('sp-snap-운영 SR').textContent).toContain('36분 전');
    expect(within(card).getByTestId('sp-snap-루프 자체').textContent).toContain('2시간 전');
    const b1 = within(card).getByTestId('sp-book-v1');
    expect(b1.textContent).toContain('체결 건 / 목표 100건');
    expect(b1.textContent).toContain('−1.01R');
    expect(within(card).getByTestId('sp-book-v1-few').textContent).toContain('표본 부족');
    expect(within(card).getByTestId('sp-book-v3a-empty').textContent).toContain('200일선');
    expect(within(card).getByTestId('sp-props-v1').textContent).toContain('오늘 제안 (12/04)');
    expect(within(card).getByTestId('sp-research').textContent).toContain('열람 10회');
  });
  it('stale ops: a visible warning (role=alert) and the 낡음 word on that row only', () => {
    render(<SrPaperCard view={view({ snapshots: { ops: { name: 'o', createdAt: hoursAgo(50), fromFile: true }, loop: { name: 'l', createdAt: hoursAgo(1), fromFile: true } } })} now={NOW} />);
    const warns = screen.getAllByTestId('sp-warn');
    expect(warns[0]!.getAttribute('role')).toBe('alert');
    expect(warns[0]!.textContent).toMatch(/2일 전 값/);
    expect(screen.getByTestId('sp-snap-운영 SR').textContent).toContain('낡음');
    expect(screen.getByTestId('sp-snap-루프 자체').textContent).toContain('정상');
  });
  it('a read note from the server is shown, not hidden', () => {
    render(<SrPaperCard view={view({ notes: ['v1 결과 기록을 읽지 못했어요'] })} now={NOW} />);
    expect(screen.getByTestId('sp-notes').textContent).toContain('v1 결과 기록을 읽지 못했어요');
  });
  it('read-only: no button, form, input or link; and no English state words', () => {
    const { container } = render(<SrPaperCard view={view()} now={NOW} />);
    expect(container.querySelectorAll('button, form, input, select, textarea, a[href]').length).toBe(0);
    expect(container.textContent).not.toMatch(/stale|forward|pending|expired|PAPER ONLY|LIVE/);
  });
});
