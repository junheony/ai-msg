// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { LimitRow } from '../../shared/risk-sizing';
import type { RiskView } from '../../shared/risk-types';
import type { TradingMerged, Ver2Book, Ver2Fill } from '../../shared/hub-types';
import { BOT_NOW, LEDGER_HEALTH, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY, PAPER_EQUITY, PAPER_EVENTS, PAPER_STATE, PAPER_TRADES, STATUS_8830 } from '../../server/hub/__fixtures__/trading-bots';
import { buildLedger, buildPaper, parseEquity } from '../../server/hub/cblabx';
import { buildRoom } from '../../server/hub/tradingRoom';
import { FEED_ROWS, gaugeTone, glanceChips, groupFills, TradingGlance } from './TradingGlance';

afterEach(cleanup);
const H = 3_600_000;
const book = (id: string, o: Partial<Ver2Book> = {}): Ver2Book => ({ id, label: id, strategy: id, tf: '1h', symbols: ['BTCUSDT'], cashStart: 60_000, equity: 60_000, realized: 0, unrealized: 0, nTrades: 0, wins: 0, netPnl: 0, avgR: null, maxDdPct: 0, openN: 0, lastBarKst: null, signalsSeen: null, spark: [], ...o });
const fill = (i: number, o: Partial<Ver2Fill> = {}): Ver2Fill => ({ exitKst: `2026-11-16 0${i}:00:00`, exitTs: 1_000 + i, book: 'kpb_15m', sym: 'BTC', side: 'long', reason: 'tp', pnl: 10, src: 'paper', ...o });
function merged(books: Ver2Book[], fills: Ver2Fill[] | undefined, fillTotal: number | null = null): TradingMerged {
  const paper = buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS);
  return {
    room: buildRoom({ status: STATUS_8830, snapshot: null, statusError: null }, BOT_NOW),
    ver2: { paper: { ...paper, books, fills, fillTotal }, ledger: buildLedger(LEDGER_HEALTH, null, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY) },
  };
}
const row = (key: LimitRow['key'], used: number | null, state: LimitRow['state'] = 'ok'): LimitRow => ({ key, limit: key === 'drawdown' ? -0.1 : -0.03, value: used === null ? null : -used * 0.03, used, state });
const risk = (rows: LimitRow[], spark?: RiskView['spark']) => ({ error: null, view: { totalUsdt: 48_617.58, limits: { rows, worst: 'ok', sleeveMultiplier: 1, halted: false, banner: null }, spark } as unknown as RiskView });

describe('TradingGlance (목업 2차)', () => {
  const books = [book('kpb_15m', { nTrades: 100, wins: 60, realized: 120 }), book('zoo3_a', { nTrades: 45, wins: 15, realized: -20 })];

  it('칩의 청산 수와 승률은 북 합계 한 집합에서 — 피드 원본 전체 수(fillTotal)와 같아야 하는 숫자', () => {
    const t = merged(books, [fill(1)], 145);
    expect(glanceChips(t)).toMatchObject({ closes: 145, winPct: 52, realized: 100 });
    render(<TradingGlance t={t} binance={null} risk={risk([row('day', 0), row('week', 0), row('drawdown', 0)])} />);
    expect(screen.getByTestId('tg-closes').textContent).toBe('145건');
    expect(screen.getByTestId('tg-feed').dataset.total).toBe(String(glanceChips(t).closes));
    // 같은 숫자를 두 번 쓰지 않는다: 피드 머리에는 전체 수가 없다
    expect(screen.getByTestId('tg-feed').textContent).not.toContain('145');
  });

  it('두 원본이 어긋나도 화면엔 숫자 하나 — 칩은 북 합계(승률과 같은 집합), 피드는 전체 수를 쓰지 않음', () => {
    render(<TradingGlance t={merged(books, [fill(1)], 150)} binance={null} risk={risk([])} />);
    expect(screen.getByTestId('tg-closes').textContent).toBe('145건');
    expect(screen.getByTestId('tr-glance').textContent).not.toContain('150');
  });

  it('피드: 장부 청산만, 최대 4줄, 손절 줄에 stop 표시 — 없으면 빈 상태(지어 넣지 않음)', () => {
    const fills = [fill(6, { reason: 'stop', pnl: -5 }), fill(5), fill(4, { reason: 'partial-stop' }), fill(3), fill(2), fill(1)];
    render(<TradingGlance t={merged(books, fills, 6)} binance={null} risk={risk([])} />);
    const rows = screen.getAllByTestId('tg-feed-row');
    expect(rows).toHaveLength(FEED_ROWS);
    expect(screen.getByTestId('tg-feed').dataset.rows).toBe(String(rows.length));
    expect(rows.map((r) => r.classList.contains('stop'))).toEqual([true, false, true, false]);
    expect(rows[0]!.textContent).toContain('−$5.00');
    cleanup();
    render(<TradingGlance t={merged(books, undefined)} binance={null} risk={risk([])} />);
    expect(screen.queryAllByTestId('tg-feed-row')).toHaveLength(0);
    expect(screen.getByTestId('tg-feed').textContent).toContain('모의 장부에 아직 청산이 없어요');
  });

  it('게이지: 한도 줄 아래 「NN% 사용」 칩이 따로 — 0% 도 0% 로 채움 · 색은 50/80 경계', () => {
    render(<TradingGlance t={merged(books, [])} binance={null} risk={risk([row('day', 0.23), row('week', 0), row('drawdown', 0)])} />);
    expect(screen.getByTestId('tg-used-day').textContent).toBe('23% 사용');
    expect(screen.getByTestId('tg-used-week').textContent).toBe('0% 사용');
    expect(screen.getByTestId('tg-gauge-day').textContent).toContain('한도 −3%');
    expect(screen.getByTestId('tg-gauge-drawdown').textContent).toContain('한도 −10%');
    expect([gaugeTone(49), gaugeTone(50), gaugeTone(80), gaugeTone(81)]).toEqual(['ok', 'warn', 'warn', 'bad']);
  });

  it('피드: 같은 시각·같은 사유는 한 묶음 행(합계는 실제 손익 합), 펼치면 각 행 — 헤드라인 건수와 같은 집합', () => {
    const at = (i: number, o: Partial<Ver2Fill>) => fill(i, { exitKst: '2026-11-16 09:00:00', ...o });
    const fills = [at(4, { reason: 'stop', pnl: -300.5, sym: 'A' }), at(3, { reason: 'stop', pnl: -400, sym: 'B' }), at(2, { reason: 'stop', pnl: -500.25, sym: 'C' }), fill(1, { exitKst: '2026-11-16 08:00:00', pnl: 7 })];
    render(<TradingGlance t={merged(books, fills, 4)} binance={null} risk={risk([])} />);
    const rows = screen.getAllByTestId('tg-feed-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.dataset.group).toBe('3');
    expect(rows[0]!.querySelector('summary')!.textContent).toContain('09:00손절 3건−$1,200.75');
    expect(rows[0]!.querySelectorAll('[data-testid="tg-feed-sub"]')).toHaveLength(3);
    expect(screen.getByTestId('tg-feed').dataset.fills).toBe('4');
    expect(screen.getByTestId('tg-feed').textContent).toContain('최근 청산 4건');
  });

  it('묶음 합계는 화면에 보이는(센트 반올림) 행 값의 합 — 원본 합을 반올림한 값과 1센트 어긋나지 않는다', () => {
    const at = (i: number, pnl: number) => fill(i, { exitKst: '2026-11-16 09:00:00', reason: 'stop', pnl, sym: `S${i}` });
    const g = groupFills([at(4, -287.374), at(3, -312.756), at(2, -310.314), at(1, -305.198)])[0]!;
    expect(Math.round(g.pnl * 100)).toBe(-28737 - 31276 - 31031 - 30520);
    expect(g.pnl).not.toBe(-287.374 - 312.756 - 310.314 - 305.198);
  });

  it('스파크라인: 12시간 넘게 빈 곳은 점선 구간으로만, 손님에겐 계좌 카드 없음', () => {
    const spark = [{ t: 0, v: 100 }, { t: H, v: 101 }, { t: 30 * H, v: 102 }, { t: 31 * H, v: 103 }];
    render(<TradingGlance t={merged(books, [])} binance={null} risk={risk([], spark)} />);
    expect(screen.getAllByTestId('tg-spark-gap')).toHaveLength(1);
    expect(screen.getByTestId('tg-spark').dataset.gaps).toBe('1');
    cleanup();
    render(<TradingGlance t={merged(books, [])} binance={null} risk={risk([], spark)} guest />);
    expect(screen.queryByTestId('tg-binance')).toBeNull();
  });
});
