// @vitest-environment jsdom
/** 「감시 중 / 진입자리」 (차트와 합친 한 화면): 한눈에 위쪽 한 줄, 진입자리가 목록 맨 위, 내 감시 8개 칩, 고르면 차트·숫자가 바뀐다, 2시간 넘으면 낡음, 읽기 전용 · 모의 거래만. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { SrWatchSection, alertHeadline, chartLevels, entryGapPct, pickRanges, rangeMarks, watchStamp } from './SrWatchSection';
import { SrPaperCard } from './SrPaperCard';
import { cleanWatch } from '../../shared/sr-watch';
import { WATCH_DOC, WATCH_NOW } from '../../shared/sr-watch.fixture';
import { buildBook, type SrPaperView } from '../../shared/sr-paper';
import type { SrApi } from './sr/api';
import type { SrRange } from '../../shared/sr-types';
import type { ReplayCandle } from '../../shared/replay-types';

// 차트는 따로 시험돼 있다: 여기선 무엇을 그리라고 넘겼는지만 본다.
const charts: { levels: { price: number; label: string; tone: string }[]; ranges: SrRange[]; n: number }[] = [];
vi.mock('./sr/SrChart', () => ({
  SrChart: (p: { levels?: { price: number; label: string; tone: string }[]; ranges: SrRange[]; candles: unknown[] }) => {
    charts.push({ levels: [...(p.levels ?? [])], ranges: p.ranges, n: p.candles.length });
    return <div data-testid="sr-chart-stub">{(p.levels ?? []).map((l) => <i key={l.label + l.price} data-tone={l.tone}>{l.label}</i>) as ReactNode}</div>;
  },
}));

afterEach(() => { cleanup(); charts.length = 0; });
const watch = (over: Record<string, unknown> = {}) => cleanWatch(WATCH_DOC(over));
const candle = (i: number, c: number): ReplayCandle => ({ t: i * 3_600_000, o: c, h: c * 1.01, l: c * 0.99, c, v: 1, q: 1, tb: null });
const zone = (id: string, low: number, high: number, tier: number, side: 'support' | 'resistance' = 'support'): SrRange => ({ id, symbol: 'X', side, low, high, mid: (low + high) / 2, score: 1, tier, tfHits: {}, timeframe: '1h', createdAt: null, expiresAt: null, invalidateBelow: null, invalidateAbove: null, notes: [] });
const fakeApi = (over: Partial<SrApi> = {}): SrApi => ({
  klines: async () => Array.from({ length: 200 }, (_, i) => candle(i, 0.15 + i * 0.00005)),
  sr: async () => ({ ranges: [zone('a', 0.145, 0.15, 4), zone('b', 0.16, 0.162, 1, 'resistance'), zone('c', 9, 10, 5)] } as never),
  ...over,
});
const ui = (w = watch(), now = WATCH_NOW, api = fakeApi()) => render(<SrWatchSection watch={w} now={now} api={api} />);

describe('pure helpers', () => {
  it('rangeMarks: 손절이 왼쪽, 목표가 오른쪽, 숏도 같은 방향으로 읽힌다', () => {
    const long = rangeMarks({ entries: [0.15], sl: 0.14, tp: 0.18 }, 0.16)!;
    expect(long.entry).toBeCloseTo(0.25, 5); expect(long.price).toBeCloseTo(0.5, 5);
    const short = rangeMarks({ entries: [100], sl: 110, tp: 70 }, 105)!;
    expect(short.entry).toBeCloseTo(0.25, 5); expect(short.price).toBeCloseTo(0.125, 5);
    expect(rangeMarks({ entries: [0.15], sl: 0.14, tp: 0.18 }, 0.5)!.price).toBe(1);
    expect(rangeMarks({ entries: [], sl: 1, tp: 2 }, 1)).toBeNull();
    expect(rangeMarks({ entries: [1], sl: 1, tp: 1 }, 1)).toBeNull();
  });
  it('entryGapPct / alertHeadline / watchStamp', () => {
    expect(entryGapPct({ entries: [0.15] }, 0.16)).toBeCloseTo(-6.25, 2);
    expect(entryGapPct({ entries: [0.15] }, null)).toBeNull();
    expect(alertHeadline('SOMI 롱 진입자리 · 기준/하락장 · 0.1501 / 손절 0.14')).toBe('SOMI 롱 진입자리 · 기준/하락장');
    expect(watchStamp('2026-12-10 02:16 KST')).toBe('12/10 02:16'); expect(watchStamp(null)).toBe('—');
  });
  it('chartLevels: 진입(2분할이면 둘) · 손절 · 목표 · 가상 체결가', () => {
    const w = watch()!;
    expect(chartLevels(w.rows[0]!, []).map((l) => `${l.tone}:${l.label}`)).toEqual(['entry:진입', 'sl:손절', 'tp:목표']);
    expect(chartLevels(w.rows[1]!, []).map((l) => l.label)).toEqual(['진입 1', '진입 2', '손절', '목표']);
    expect(chartLevels(w.rows[0]!, w.virtual.open).map((l) => l.tone)).toContain('fill');
    expect(chartLevels(w.rows[3]!, [])).toEqual([]);
  });
  it('pickRanges: 가격 범위에 겹치는 3등급 이상만, 등급 높은 순, 최대 4개', () => {
    const cs = Array.from({ length: 10 }, (_, i) => candle(i, 0.15));
    const got = pickRanges([zone('far', 9, 10, 5), zone('weak', 0.15, 0.151, 2), zone('t3', 0.149, 0.1495, 3), zone('t4', 0.15, 0.152, 4)], cs, []);
    expect(got.map((r) => r.id)).toEqual(['t4', 't3']);
    expect(pickRanges(Array.from({ length: 9 }, (_, i) => zone(`z${i}`, 0.15, 0.151, 3)), cs, [])).toHaveLength(4);
    expect(pickRanges([zone('a', 0.15, 0.151, 3)], [], [])).toEqual([]);
  });
});

describe('한눈에 보이는 위쪽 한 줄', () => {
  it('BTC 국면 · SR 파일 · 감시 갱신 · 상태 · 가상 포지션 요약', () => {
    ui();
    expect(screen.getByTestId('sw-btc').textContent).toContain('하락(200일선 아래)');
    expect(screen.getByTestId('sw-btc').textContent).toContain('−32.8%');
    expect(screen.getByTestId('sw-sr').textContent).toContain('정상');
    expect(screen.getByTestId('sw-updated').textContent).toContain('12/10 08:15');
    expect(screen.getByTestId('sw-counts').textContent).toContain('진입자리 2');
    expect(screen.getByTestId('sw-vsum').textContent).toContain('진행 2');
    expect(screen.getByTestId('sw-vsum').textContent).toContain('+1.35R');
    expect(screen.queryByTestId('sw-stale')).toBeNull();
    expect(screen.getByTestId('sw-paper').textContent).toBe('모의 거래만');
  });
  it('최근 알림은 한 줄 머리말만, 못 보낸 건 표시', () => {
    ui(watch({ recent_alerts: [{ ts_kst: '2026-12-10 02:17 KST', delivered: false, text: '[PAPER] APE TP1 도달 · 0.05' }] }));
    expect(screen.getByTestId('sw-latest').textContent).toContain('APE 목표1 도달 · 0.05');
    expect(screen.getByTestId('sw-undelivered')).toBeTruthy();
  });
});

describe('목록 · 내 감시 · 고르기', () => {
  it('진입자리가 목록 맨 위, 근접이 그 아래, 관망 코인은 목록에 없다', () => {
    ui();
    const picks = screen.getAllByTestId('sw-pick').map((b) => b.getAttribute('data-base'));
    expect(picks).toEqual(['SOMI', 'POWER', 'DOGE']);
    expect(screen.getAllByTestId('sw-bar').length).toBe(2);
  });
  it('내 감시 코인은 칩으로 따로 (진입자리 · 관망 모두)', () => {
    ui();
    const chips = within(screen.getByTestId('sw-mine-list')).getAllByTestId('sw-mine');
    expect(chips.map((c) => c.getAttribute('data-base'))).toEqual(['SOMI', 'ARIA']);
    expect(chips[1]!.textContent).toContain('하락');
  });
  it('처음엔 첫 진입자리가 골라져 있고, 숫자 · 사유가 보인다', async () => {
    ui();
    const st = screen.getByTestId('sw-stage');
    expect(st.getAttribute('data-base')).toBe('SOMI');
    expect(within(st).getByTestId('sw-entry').textContent).toContain('0.15010');
    expect(within(st).getByTestId('sw-sl').textContent).toContain('0.14036');
    expect(within(st).getByTestId('sw-rr').textContent).toContain('3.59');
    expect(within(st).getByTestId('sw-score').textContent).toContain('60');
    expect(within(st).getByTestId('sw-book').textContent).toContain('기준 · 하락장');
    expect(within(st).getByTestId('sw-own')).toBeTruthy();
    expect(within(st).getByTestId('sw-why').textContent).toContain('진입 ~9시간');
    expect(within(st).getByTestId('sw-gap').textContent).toMatch(/진입가까지 −\d/);
    await waitFor(() => expect(screen.getByTestId('sr-chart-stub')).toBeTruthy());
    const last = charts.at(-1)!;
    expect(last.levels.map((l) => l.label)).toEqual(['진입', '손절', '목표', '가상 체결']);
    expect(last.n).toBe(140);
    expect(last.ranges.map((r) => r.id)).toEqual(['a']);
  });
  it('다른 코인을 고르면 차트와 숫자가 바뀐다 (크라임 경보 · 2분할)', async () => {
    ui();
    fireEvent.click(screen.getAllByTestId('sw-pick').find((b) => b.getAttribute('data-base') === 'POWER')!);
    const st = screen.getByTestId('sw-stage');
    expect(st.getAttribute('data-base')).toBe('POWER');
    expect(within(st).getByTestId('sw-entry').textContent).toContain('0.087480 · 0.10267');
    expect(within(st).getAllByTestId('sw-crime-flag').length).toBeGreaterThan(0);
    expect(within(st).getByTestId('sw-mypos').textContent).toContain('체결 대기');
    await waitFor(() => expect(charts.at(-1)!.levels.map((l) => l.label)).toEqual(['진입 1', '진입 2', '손절', '목표']));
    expect(screen.getAllByTestId('sw-pick').find((b) => b.getAttribute('data-base') === 'POWER')!.getAttribute('aria-pressed')).toBe('true');
  });
  it('내 감시 관망 코인을 고르면 셋업 대신 추세 · 존 거리를 보여준다', () => {
    ui();
    fireEvent.click(within(screen.getByTestId('sw-mine-list')).getAllByTestId('sw-mine')[1]!);
    const nums = screen.getByTestId('sw-nums');
    expect(nums.textContent).toContain('하락'); expect(nums.textContent).toContain('0.6ATR'); expect(nums.textContent).toContain('진입 셋업 없음');
    expect(screen.queryByTestId('sw-entry')).toBeNull();
  });
  it('캔들을 못 받으면 말로 알리고 숫자는 그대로', async () => {
    ui(watch(), WATCH_NOW, fakeApi({ klines: async () => { throw new Error('x'); } }));
    await waitFor(() => expect(screen.getByTestId('sw-chart-err').textContent).toContain('캔들을 받지 못했어요'));
    expect(screen.getByTestId('sw-entry')).toBeTruthy();
  });
});

describe('자세히 (접힘)', () => {
  it('기본은 접혀 있고, 열면 가상 포지션 · 종료 · 알림 전체', () => {
    ui();
    const more = screen.getByTestId('sw-more') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    const open = within(screen.getByTestId('sw-vopen')).getAllByTestId('sw-vpos');
    expect(open[0]!.textContent).toContain('체결'); expect(open[1]!.textContent).toContain('체결 대기'); expect(open[1]!.textContent).toContain('0/2 체결');
    expect(within(screen.getByTestId('sw-vclosed')).getByTestId('sw-closed').textContent).toContain('목표 도달');
    expect(screen.getByTestId('sw-alerts').textContent).toContain('SOMI 롱 진입자리 · 기준/하락장');
  });
  it('비어 있으면 그렇다고 말한다', () => {
    ui(watch({ rows: [], virtual: { summary: {}, open: [], closed: [] }, recent_alerts: [] }));
    expect(screen.getByTestId('sw-vopen-empty')).toBeTruthy(); expect(screen.getByTestId('sw-vclosed-empty')).toBeTruthy(); expect(screen.getByTestId('sw-alerts-empty')).toBeTruthy();
  });
});

describe('낡음 · 없음 · 읽기 전용', () => {
  it('2시간 넘으면 낡음 띠, 숫자는 그때 기준이라고 말한다', () => {
    ui(watch(), WATCH_NOW + 2 * 3_600_000);
    expect(screen.getByTestId('sw-stale').textContent).toContain('낡음');
    expect(screen.getByTestId('sw-stale').textContent).toContain('3시간 전');
    expect(screen.getByTestId('sw').getAttribute('data-stale')).toBe('1');
    expect(screen.getByTestId('sw-updated').textContent).toContain('낡음');
  });
  it('SR 파일 낡음은 감시 낡음과 따로 말한다', () => {
    ui(watch({ sr_stale: true, sr_age_h: 30 }));
    expect(screen.getByTestId('sw-sr').textContent).toContain('낡음');
    expect(screen.queryByTestId('sw-stale')).toBeNull();
  });
  it('파일이 없으면 낡음 띠만, 숫자 · 차트 없음', () => {
    ui(null);
    expect(screen.getByTestId('sw-stale').textContent).toContain('읽지 못했어요');
    expect(screen.queryByTestId('sw-stage')).toBeNull();
    expect(screen.getByTestId('sw-paper')).toBeTruthy();
  });
  it('이 필드를 모르는 예전 서버면 아무것도 안 그린다', () => {
    const { container } = render(<SrWatchSection watch={undefined} now={WATCH_NOW} api={fakeApi()} />);
    expect(container.textContent).toBe('');
  });
  it('읽기 전용: 주문 · 입력 · 링크 없음, 개발자 문자열 없음', () => {
    const { container } = ui();
    expect(container.querySelectorAll('form, input, select, textarea, a[href]').length).toBe(0);
    const names = [...container.querySelectorAll('button')].map((b) => b.className);
    expect(names.every((c) => c === 'sw-pick' || c === 'sw-mine')).toBe(true);
    expect(container.textContent).not.toMatch(/주문|매수하기|매도하기|PAPER|\.json|\.md|\.sh|sr_|v1|v4|\bSL\b|\bTP\b|R:R|undefined|null|NaN/);
  });
});

describe('SR 페이퍼 카드 안에서', () => {
  const view = (o: Partial<SrPaperView> = {}): SrPaperView => ({
    generatedAt: new Date(WATCH_NOW).toISOString(),
    snapshots: { ops: { name: 'o', createdAt: new Date(WATCH_NOW - 3_600_000).toISOString(), fromFile: true }, loop: null },
    maxAgeH: 30, books: [buildBook('v1', { label: '기준 북 v1 (비교용)', rule: '손절 0.5ATR' }, null, null, WATCH_NOW)], notes: [], loop: null, research: null, ...o,
  });
  it('감시 섹션이 카드의 첫 덩어리이고 모의 거래만 배지가 남는다', () => {
    render(<SrPaperCard view={view({ watch: watch() })} now={WATCH_NOW} srApi={fakeApi()} />);
    const secs = [...screen.getByTestId('sr-paper').querySelectorAll(':scope > section')].map((s) => s.getAttribute('aria-label'));
    expect(secs[0]).toBe('감시 중 / 진입자리');
    expect(screen.getByTestId('sp-paper-only').textContent).toBe('모의 거래만');
  });
  it('필드가 없으면 카드는 예전과 같다', () => {
    render(<SrPaperCard view={view()} now={WATCH_NOW} />);
    expect(screen.queryByTestId('sw')).toBeNull();
  });
});

describe('수수료 뺀 R · 중복 제외 (2026-12-10)', () => {
  const pos = (over: Record<string, unknown>) => ({ symbol: 'EDENUSDT', base: 'EDEN', side: 'long', books: ['v1'], status: 'open', entries: [1], legs: ['filled'], avg_fill: 1, sl: 0.9, tp: 1.2, realized_R: 0, ...over });
  const withDups = () => watch({
    virtual: {
      summary: { active: 3, open: 2, pending: 1, closed_filled: 1, expired: 0, wins: 0, total_R: -1.017, total_net_R: -1.2, dups_active: 2 },
      open: [pos({ net_R: -0.18 }), pos({ dup_of: 'a', net_R: -0.18 }), pos({ status: 'pending', legs: ['pending'], avg_fill: null, dup_of: 'a' })],
      closed: [{ symbol: 'AAAUSDT', base: 'AAA', side: 'long', books: ['v4'], status: 'sl', net_R: -1.1, avg_fill: 1, exit: { status: 'sl', ts_kst: '2026-12-09 20:00 KST', px: 0.9, R: -1.0 } }],
    },
  });
  it('「진행」 은 중복을 뺀 수, 「중복 N개 제외」 를 따로, 합계 옆에 수수료 뺀 합계', () => {
    ui(withDups());
    const s = screen.getByTestId('sw-vsum').textContent!;
    expect(s).toContain('진행 1'); expect(s).toContain('체결 1 · 대기 0'); expect(s).not.toContain('진행 3');
    expect(screen.getByTestId('sw-vdup').textContent).toBe('중복 2개 제외');
    expect(s).toContain('−1.02R'); expect(screen.getByTestId('sw-vnet-total').textContent).toBe('−1.20R');
  });
  it('건별: 수수료 뺀 R, 중복 표시, 종료 건의 수수료 뺀 R', () => {
    ui(withDups());
    const rows = screen.getAllByTestId('sw-vpos');
    expect(within(rows[0]!).getByTestId('sw-vnet').textContent).toBe('−0.18R'); expect(within(rows[0]!).queryByTestId('sw-dup')).toBeNull();
    expect(within(rows[1]!).getByTestId('sw-dup').textContent).toBe('중복'); expect(within(rows[2]!).getByTestId('sw-dup')).toBeTruthy();
    expect(screen.getByTestId('sw-cnet').textContent).toContain('−1.10R');
  });
  it('예전 기록은 예전 그대로: 진행 2, 중복 · 수수료 문구 없음', () => {
    ui();
    expect(screen.getByTestId('sw-vsum').textContent).toContain('진행 2');
    expect(screen.queryByTestId('sw-vdup')).toBeNull(); expect(screen.queryByTestId('sw-vnet-total')).toBeNull(); expect(screen.queryByTestId('sw-vnet')).toBeNull();
  });
});
