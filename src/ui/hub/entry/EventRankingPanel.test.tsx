// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { ARIA, ENTRY_NOW, entriesFixture, fcvFixture, wvpFixture } from '../../../test/entryFixture';
import { EMPTY_FUSION, type FusionRanking } from '../../../shared/fusion-ranking';
import { buildEventsView, type EventsView } from '../../../shared/event-proposals';
import type { EntryApi } from './api';
import type { EntryChartProps } from './EntryChart';
import { EntryView } from './EntryView';
import { EventRankingPanel } from './EventRankingPanel';

vi.mock('./EntryChart', () => ({ EntryChart: (p: EntryChartProps) => <div data-testid="en-chart" data-plan={p.plan.length} /> }));

const T = ENTRY_NOW;
const book = (id: string, o: Record<string, unknown> = {}) => ({ id, label: `${id} 북`, sha256: 'aa11', state: 'collecting', stateText: '표본 수집 중', closed: 0, open: 0, ok: true, lastRun: '12-07 16:39', lastRunMs: T - 60_000, gate: { rule: 'r', checks: {} }, histStats: { worstPct: -91.8 }, ...o });
const ev = (o: Record<string, unknown> = {}) => ({
  id: 'LDOUSDT:LONG:1', family: 'ev_e1a_btc_down_v1', sym: 'LDOUSDT', dir: 'LONG', prereg: { id: 'ev_e1a_btc_down_v1', sha256: 'aa11' }, createdAt: T - 3_600_000, entry: 0.842, holdH: 72, exitAt: T + 71 * 3_600_000, stop: null, status: 'triggered',
  triggerCtx: { trend: 'down', btcR4: -0.012, z1: -3.4, z4: -2.1, oi1: -0.03, oi4: -0.05, atrPct: 4.2 },
  score: { expNetPct: 3.58, lo95Pct: 1.89, maePctP80: -11.44, rr: 0.31, nHist: 1722, bucket: 'ev_e1a_btc_down_v1' }, reasons: ['이유 하나', '이유 둘', '이유 셋'], verify: 'shadow', ...o,
});
const mk = (events: unknown, o: { status?: unknown; fileAt?: number | null } = {}): EventsView => buildEventsView({
  events, fileAt: o.fileAt === undefined ? T - 60_000 : o.fileAt, preregSha: { ev_e1a_btc_down_v1: 'aa11' }, now: T,
  status: [{ from: 'fusion/status.json', raw: o.status ?? { liqDip: book('liq_dip_buy_v1'), eventBooks: { books: { ev_e1a_btc_down_v1: book('ev_e1a_btc_down_v1') } } } }],
});
const file = (events: unknown[]) => ({ updated: '2026-12-07 16:39 KST', schema: 's', events });
const CONTROLS = 'button, select, input, textarea, form, iframe, [contenteditable], [role="button"], [role="switch"], [role="slider"], [role="tab"]';
afterEach(cleanup);

describe('이벤트 제안 panel', () => {
  it('shows the file\'s numbers as is — R:R, 기대 순수익(하한), 역행폭, 이유 그대로, 진입·청산 KST, 손절 없음, 위험 문구 — and has no control', () => {
    const { container } = render(<EventRankingPanel data={mk(file([ev()]))} error={null} now={T} />);
    const card = screen.getByTestId('ev-card-LDOUSDT:LONG:1');
    expect(within(card).getByTestId('ev-rr').textContent).toBe('0.31R:R 점수');
    expect(card.textContent).toContain('+3.58%'); expect(card.textContent).toContain('95% 하한 +1.89%'); expect(card.textContent).toContain('11.44%'); expect(card.textContent).toContain('1,722건');
    expect(within(card).getAllByRole('listitem').map((l) => l.textContent)).toEqual(expect.arrayContaining(['이유 하나', '이유 둘', '이유 셋']));
    expect(within(card).getByTestId('ev-verify').textContent).toBe('섀도우 관찰');
    expect(within(card).getByTestId('ev-gate').textContent).toContain('표본 수집 중');
    expect(card.textContent).toContain('진입 0.842'); expect(card.textContent).toContain('청산 예정 11/12 05:30 KST'); expect(card.textContent).toContain('손절 없음(고정 보유) · 72시간');
    expect(within(card).getByTestId('ev-risk').textContent).toContain('과거 최악 −91.8% 거래');
    expect(within(card).getByTestId('ev-ctx').textContent).toContain('BTC 장세 하락'); expect(within(card).getByTestId('ev-ctx').textContent).toContain('BTC 4h −1.2%');
    expect(container.querySelectorAll(CONTROLS).length).toBe(0);
    for (const d of container.querySelectorAll('details')) expect((d as HTMLDetailsElement).open).toBe(false);
  });
  it('book summary rows: closed/open, mean, state text, checks as ✓/✗ words, last run', () => {
    render(<EventRankingPanel data={mk(file([]), { status: { liqDip: book('liq_dip_buy_v1', { open: 283, gate: { checks: { 평균: true, 하한: false } } }) } })} error={null} now={T} />);
    const row = screen.getByTestId('ev-book-liq_dip_buy_v1');
    expect(row.textContent).toContain('진행 283'); expect(row.textContent).toContain('표본 수집 중'); expect(row.textContent).toContain('✓ 평균'); expect(row.textContent).toContain('✗ 하한'); expect(row.textContent).toContain('1분 전');
    expect(screen.getByTestId('ev-none')).toBeTruthy();
  });
  it('a card without score/ctx still draws and shows — instead of a made-up number', () => {
    render(<EventRankingPanel data={mk(file([ev({ id: 'N', score: null, triggerCtx: null, reasons: [] })]))} error={null} now={T} />);
    const c = screen.getByTestId('ev-card-N'); expect(within(c).getByTestId('ev-rr').textContent).toBe('—R:R 점수'); expect(c.textContent).not.toContain('NaN');
  });
  it('hash mismatch hides the numbers and says 규칙 해시 불일치; closed trades sit in a fold with the result', () => {
    render(<EventRankingPanel data={mk(file([ev({ id: 'H', prereg: { id: 'ev_e1a_btc_down_v1', sha256: 'ff00' } }), ev({ id: 'C', status: 'closed', result: { exit: 0.9, grossPct: 7, netPct: 6.84, fundingPct: -0.1, btcPct: 1.2, closedAt: T } })]))} error={null} now={T} />);
    const h = screen.getByTestId('ev-card-H'); expect(within(h).getByTestId('ev-hash').textContent).toContain('규칙 해시 불일치'); expect(within(h).queryByTestId('ev-rr')).toBeNull(); expect(h.textContent).not.toContain('3.58');
    const fold = screen.getByTestId('ev-closed') as HTMLDetailsElement; expect(fold.open).toBe(false); expect(within(fold).getByTestId('ev-result').textContent).toContain('+6.84% 순');
  });
  it('파일 없음 / ok:false 수집 중단 / 지연 each show a badge', () => {
    const { rerender } = render(<EventRankingPanel data={mk(null, { fileAt: null, status: {} })} error={null} now={T} />);
    expect(screen.getByTestId('ev-missing').textContent).toContain('파일 없음'); expect(screen.queryByTestId('ev-books')).toBeNull();
    rerender(<EventRankingPanel data={mk(file([]), { status: { liqDip: book('liq_dip_buy_v1', { ok: false, error: 'API 오류' }) } })} error={null} now={T} />);
    expect(screen.getByTestId('ev-stopped').textContent).toContain('수집 중단'); expect(screen.getByTestId('ev-stopped-any')).toBeTruthy();
    rerender(<EventRankingPanel data={mk(file([]), { fileAt: T - 16 * 60_000, status: { liqDip: book('liq_dip_buy_v1', { lastRunMs: T - 20 * 60_000 }) } })} error={null} now={T} />);
    expect(screen.getByTestId('ev-late').textContent).toBe('지연'); expect(screen.getByTestId('ev-late-file').textContent).toContain('지연');
    rerender(<EventRankingPanel data={null} error="ECONNREFUSED" now={T} />); expect(screen.getByTestId('ev-error').textContent).toContain('이벤트 제안 응답 없음');
    rerender(<EventRankingPanel data={null} error={null} now={T} />); expect(screen.queryByTestId('ev-panel')).toBeNull();
  });
});

describe('수용 시험 5 — 기존 S/R 제안 패널은 변경 없음 (회귀)', () => {
  const fusion: FusionRanking = { ...EMPTY_FUSION, state: 'ready', at: T, atKst: '2026-11-09 06:30 KST', nav: 40000, navStart: 40000, openRiskPct: 1, watchCount: 3,
    rows: [{ rank: 1, coin: 'ARIA', dir: 'LONG', setup: 'zone_touch', status: 'pending', score: 0.2, evLo: -0.05, pWin: 0.4, rr1: 2, rr2: 4, kelly: 0.02, riskUsd: 100, entry: 0.12, stop: 0.11, t1: 0.13, t2: 0.14, ageMin: 5, validUntil: null, createdKst: '11/09 06:25', ownerLevel: false, validated: false, why: ['지지'] }] };
  const api = (events: boolean): EntryApi => ({
    entries: vi.fn(async () => entriesFixture([ARIA])), fcv: vi.fn(async (s: string, tf: '1h' | '4h') => fcvFixture(s, tf, 0.1234)), wvp: vi.fn(async (s: string) => wvpFixture(s, 0.1234)),
    cycle: vi.fn(async (s: string) => ({ symbol: `${s}USDT`, cycle: null, reason: '없음' })), fusion: vi.fn(async () => fusion),
    ...(events ? { events: vi.fn(async () => mk(file([ev()]))) } : {}),
  });
  it('the 융합 제안 랭킹 panel renders the same with and without the event panel, and the event panel sits above it; the S/R panel has no 이벤트 tag', async () => {
    const a = render(<EntryView api={api(false)} now={T} hash="#entry=ARIA" />);
    const without = (await a.findByTestId('fusion-ranking')).innerHTML; a.unmount();
    const b = render(<EntryView api={api(true)} now={T} hash="#entry=ARIA" />);
    const fr = await b.findByTestId('fusion-ranking'); await waitFor(() => expect(screen.getByTestId('ev-panel')).toBeTruthy());
    expect(fr.innerHTML).toBe(without);
    expect(fr.textContent).not.toContain('이벤트');
    expect(screen.getByTestId('ev-panel').compareDocumentPosition(fr) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('청산 급락 북 카드 (2026-12-10)', () => {
  const diag = { nClusters: 7, meanPerClusterPct: -11.2908, meanExLargestClusterPct: -14.5863, largestCluster: { T: 1, kst: '2026-12-05 08:00 KST', n: 276, meanNetPct: 8.482, sharePct: 97.87 } };
  const row = (o: Record<string, unknown>) => {
    render(<EventRankingPanel data={mk(file([]), { status: { liqDip: book('liq_dip_buy_v1', { closed: 282, open: 13, meanNetPct: 7.9912, ...o }) } })} error={null} now={T} />);
    return screen.getByTestId('ev-book-liq_dip_buy_v1');
  };
  it('한 시간에 몰렸다는 경고와 시간대 기준 평균 · 최대 덩어리 빼면 · 가장 큰 덩어리, 구간은 표본 블록 부족', () => {
    const r = row({ lo95Pct: null, hi95Pct: null, hourClusterDiag: diag });
    expect(within(r).getByTestId('ev-cluster').textContent).toBe('282건 중 276건이 12/05 08:00 한 시간에 진입해서, 사실상 사건 1개짜리 표본이에요');
    expect(within(r).getByTestId('ev-cl-per').textContent).toBe('−11.29%'); expect(within(r).getByTestId('ev-cl-ex').textContent).toBe('−14.59%');
    expect(within(r).getByTestId('ev-cl-big').textContent).toBe('12/05 08:00 KST · 276건 (97.9%)');
    expect(r.textContent).toContain('시간대 기준 평균'); expect(r.textContent).toContain('최대 덩어리 빼면');
    expect(within(r).getByTestId('ev-ci').textContent).toContain('표본 블록 부족'); expect(r.textContent).toContain('+7.99%'); expect(r.textContent).not.toContain('하한');
    expect(r.textContent).not.toMatch(/hourClusterDiag|meanPerCluster|largestCluster|nClusters|null|NaN|undefined/);
  });
  it('하한 = 상한 (퇴화) 이어도 표본 블록 부족', () => {
    const r = row({ lo95Pct: 7.9912, hi95Pct: 7.9912 });
    expect(within(r).getByTestId('ev-ci').textContent).toContain('표본 블록 부족'); expect(r.textContent).not.toContain('하한');
  });
  it('몰림이 50% 미만이면 경고 없음, 진단 필드가 없으면 예전 그대로 (하한만 있으면 하한)', () => {
    const r = row({ lo95Pct: 1.5, hourClusterDiag: { ...diag, largestCluster: { ...diag.largestCluster, n: 100, sharePct: 35.46 } } });
    expect(within(r).queryByTestId('ev-cluster')).toBeNull(); expect(within(r).getByTestId('ev-ci').textContent).toContain('하한 +1.50%');
    cleanup();
    const old = row({ lo95Pct: 1.5 });
    expect(within(old).queryByTestId('ev-cluster')).toBeNull(); expect(within(old).queryByTestId('ev-cluster-stats')).toBeNull(); expect(old.textContent).toContain('하한 +1.50%');
  });
});
