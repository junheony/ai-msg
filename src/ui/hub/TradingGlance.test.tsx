// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { LimitRow } from '../../shared/risk-sizing';
import type { RiskView } from '../../shared/risk-types';
import type { TradingMerged, Ver2Book, Ver2Fill } from '../../shared/hub-types';
import { BOT_NOW, LEDGER_HEALTH, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY, PAPER_EQUITY, PAPER_EVENTS, PAPER_STATE, PAPER_TRADES, STATUS_8830 } from '../../server/hub/__fixtures__/trading-bots';
import { buildLedger, buildPaper, parseEquity } from '../../server/hub/cblabx';
import { buildRoom } from '../../server/hub/tradingRoom';
import type { BookView, PaperbookResponse } from '../../shared/paperbook';
import { findDevText } from '../../shared/devtext';
import { FEED_ROWS, activeBooks, gaugeTone, glanceChips, groupFills, retiredBooks, TradingGlance } from './TradingGlance';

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
    expect(screen.getByTestId('tg-feed').textContent).toContain('최근 모의 청산4건');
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

describe('세 카드 분리 (2026-11-22) — 지갑 · ver2 페이퍼 북 · 타점 모의장부 v2', () => {
  const books = [book('kpb_15m', { nTrades: 100, wins: 60, realized: 120, unrealized: 7 })];
  const live = (o: Partial<BookView['score']> = {}): BookView => ({
    startEquity: 10_000, equity: 10_321, halts: [], trades: [],
    score: { closed: 11, wins: 5, losses: 6, winRate: 5 / 11, avgR: 0.1, pnlUsd: 321, pnlPct: 0.0321, maxDdUsd: 50, maxDdPct: 0.005, open: 9, skipped: 0, halts: 0, ...o },
    today: { day: '2026-11-22', pnlUsd: 0, streak: 0, halted: null }, cards: { total: 30, evaluated: 30, waiting: 5, dropped: 2, noFill: 3, invalidated: 0, dup: 0 },
  });
  const paper = (halt: PaperbookResponse['halt']): PaperbookResponse => ({
    paper_only: true, startedAt: 0, updatedAt: 0, rules: { startEquity: 10_000, riskPct: 0.01, dayLossPct: 0.03, lossStreak: 3 }, cost: {} as PaperbookResponse['cost'],
    live: live(), replay: { ...live({ closed: 777, pnlPct: -0.555, open: 0 }) }, lastError: null, ...(halt ? { halt } : {}),
  });
  const hitRisk = () => ({ error: null, view: { totalUsdt: 18_951.41, limits: { rows: [row('day', 0.4), row('week', 7.6, 'hit'), row('drawdown', 3.2, 'hit')], worst: 'hit', sleeveMultiplier: 0, halted: true, banner: '이번 주 손실 한도에 닿음 — 새 제안 크기는 0 으로 표시합니다 (주문은 나가지 않음)' }, outliers: [{ t: Date.UTC(2026, 10, 18, 5, 13), v: 0.02, why: 'low' }], shiftAt: Date.UTC(2026, 10, 20, 18, 18) } as unknown as RiskView });
  const draw = (entry: Parameters<typeof TradingGlance>[0]['entry']) => render(<TradingGlance t={merged(books, [fill(1)], 100)} binance={null} risk={hitRisk()} entry={entry} />);

  it('지갑 카드: 잔고·선·한도·배너·고정 문구만 — 페이퍼 칩·피드·「모의」「페이퍼 북 합」 없음', () => {
    draw({ data: paper({ on: false, since: null, note: null }), error: null });
    const w = screen.getByTestId('tg-wallet');
    expect(w.textContent).toContain('바이낸스 지갑');
    expect(w.textContent).toContain('내 바이낸스 잔고 (입출금 포함)');
    expect(screen.getByTestId('tg-wallet-note').textContent).toBe('표시만 · 주문·강제 청산 없음 · 페이퍼 북 합이 아님 · 입출금은 손익이 아님');
    expect(w.querySelector('[data-testid="tg-chips"], [data-testid="tg-feed"], [data-testid="tg-entry-chips"]')).toBeNull();
    expect(w.querySelector('[data-testid="tg-calm"]')!.textContent).toContain('이번 주 손실 한도에 닿음'); // 배너는 지갑 카드 안에만
    expect(screen.getByTestId('tg-paper').textContent).not.toContain('한도에 닿음');
    expect(screen.getByTestId('tg-entry').textContent).not.toContain('한도');
    // 고정 문구의 「페이퍼 북 합이 아님」 말고는 「모의」「페이퍼 북 합」 없음
    expect(w.textContent!.replace('페이퍼 북 합이 아님', '')).not.toMatch(/모의|페이퍼 북 합/);
    expect(screen.getByTestId('tg-outliers').textContent).toContain('이상치');
    expect(screen.getByTestId('tg-shift').textContent).toContain('그때부터 다시 재요');
  });

  it('페이퍼 북 카드: 칩·승률 힌트·피드가 여기 · 타점 카드는 실시간 북만(되돌려 본 결과 숫자 없음) · 숫자를 서로 더하지 않음', () => {
    draw({ data: paper({ on: false, since: null, note: null }), error: null });
    const pb = screen.getByTestId('tg-paper');
    expect(pb.textContent).toContain('ver2 페이퍼 북');
    expect(pb.querySelector('[data-testid="tg-chips"]')).not.toBeNull();
    expect(pb.querySelector('[data-testid="tg-feed"]')).not.toBeNull();
    expect(screen.getByTestId('tg-winrate-hint').textContent).toContain('청산만 · 열린 평가 제외 · 북별로 보면 다름');
    const e = screen.getByTestId('tg-entry');
    expect(e.textContent).toContain('타점 모의장부 v2');
    expect(screen.getByTestId('tg-entry-pnl').textContent).toBe('+3.2%');
    expect(screen.getByTestId('tg-entry-closed').textContent).toBe('11건');
    expect(e.textContent).not.toMatch(/777|55\.5/); // replay
    expect(e.textContent).not.toContain('$'); // 북 합 자산·지갑 잔고 같은 달러 합계 없음
    expect(pb.textContent).not.toContain('11건'); // 타점 숫자가 페이퍼 북에 섞이지 않음
    expect(screen.getByTestId('tg-wallet').textContent).not.toContain('$120'); // 페이퍼 실현이 지갑에 없음
    expect(screen.queryByTestId('tg-halted')).toBeNull();
    expect(screen.getByTestId('tg-entry').dataset.halt).toBe('off');
  });

  it('신규 진입 중단: 켜져 있으면 타점 카드에 보이고(토글 버튼 없음), 모르는 응답이면 「확인 불가」 · 화면에 개발자 글자 없음', () => {
    draw({ data: paper({ on: true, since: 1, note: null }), error: null });
    expect(screen.getByTestId('tg-halted').textContent).toContain('신규 진입 중단');
    expect(screen.getByTestId('tg-entry').textContent).not.toContain('모의 · 실제 주문 없음'); // 화면 머리 한 곳(tr-paper-only)에서만
    expect(screen.getByTestId('tg-entry').querySelector('button, input')).toBeNull();
    const lines = [...screen.getByTestId('tr-glance').querySelectorAll('h2, h3, p, .tg-chip, .tc-state, .tc-fig-k, .tc-time, summary')].map((x) => x.textContent ?? '');
    expect(lines.flatMap((l) => findDevText(l).map((h) => `${h.kind}:${h.text} ← ${l}`))).toEqual([]);
    cleanup();
    draw({ data: paper(undefined), error: null });
    expect(screen.getByTestId('tg-halt-unknown').textContent).toContain('확인 불가');
    cleanup();
    draw({ data: null, error: '요청 실패 (502)' });
    expect(screen.getByTestId('tg-halt-unknown')).toBeTruthy();
    expect(screen.getByTestId('tg-entry').textContent).toContain('읽지 못했어요');
  });
});

describe('TradingGlance — 엔진 멈춤 · 은퇴 북 · 기록 공백 (2026-11-25)', () => {
  const live = book('kpb_15m', { nTrades: 100, wins: 60, realized: 120, unrealized: 5 });
  const old = book('zoo3_l20dca_1h', { nTrades: 40, wins: 10, realized: -300, unrealized: -50, openN: 1, retired: true });
  const rk = () => risk([row('day', 0), row('week', 0), row('drawdown', 0)]);

  it('은퇴 북은 칩 합계에서 빠지고, 같은 집합이 실현·청산 수·승률에 쓰인다 (헤드라인 = 목록)', () => {
    const t = merged([live, old], [fill(1)], 100);
    expect(activeBooks(t.ver2.paper.books).map((b) => b.id)).toEqual(['kpb_15m']);
    expect(retiredBooks(t.ver2.paper.books).map((b) => b.id)).toEqual(['zoo3_l20dca_1h']);
    expect(glanceChips(t)).toMatchObject({ realized: 120, unrealized: 5, closes: 100, winPct: 60 });
    render(<TradingGlance t={t} binance={null} risk={rk()} />);
    expect(screen.getByTestId('tg-closes').textContent).toBe('100건');
    expect(screen.getByTestId('tg-feed').dataset.total).toBe(String(glanceChips(t).closes));
  });

  it('은퇴 북을 따로 적고, 열린 포지션은 숨기지 않는다', () => {
    const t = merged([live, old], [fill(1)], 100);
    const paper = { ...t.ver2.paper, open: [{ book: 'zoo3_l20dca_1h', sym: 'LINK', side: 'long', entry: 1, stop: null, tp: null, qty: 1, entryKst: null, mark: 1, upnl: -50, upnlPct: null }] };
    render(<TradingGlance t={{ ...t, ver2: { ...t.ver2, paper } }} binance={null} risk={rk()} />);
    const r = screen.getByTestId('tg-retired');
    expect(r.textContent).toContain('은퇴 북 1개');
    expect(r.textContent).toContain('LINK');
    expect(r.textContent).toContain('열린 포지션 1건');
  });

  it('은퇴 북이 없으면 은퇴 줄도 없다', () => {
    render(<TradingGlance t={merged([live], [fill(1)], 100)} binance={null} risk={rk()} />);
    expect(screen.queryByTestId('tg-retired')).toBeNull();
    expect(screen.queryByTestId('tg-stalls')).toBeNull();
  });

  it('엔진이 멈추면 페이퍼 엔진·원장 경고가 danger 줄로 나온다', () => {
    const t = merged([live], [fill(1)], 100);
    const stalled: TradingMerged = { ...t, ver2: { paper: { ...t.ver2.paper, stall: { ageS: 3 * 3600, why: 'poll' } }, ledger: { ...t.ver2.ledger, stall: { ageS: 7200, why: 'poll' } } } };
    render(<TradingGlance t={stalled} binance={null} risk={rk()} />);
    expect(screen.getByTestId('tg-stall-paper').textContent).toBe('페이퍼 엔진 멈춤 · 마지막 확인 3시간 전');
    expect(screen.getByTestId('tg-stall-ledger').textContent).toBe('원장 멈춤 · 마지막 확인 2시간 전');
  });

  it('기록 공백이 있는 게이지는 한도 상태 대신 「기록 공백 (HH:MM~HH:MM)」', () => {
    const gap = { from: 1, to: 2, label: '02:10~04:40' };
    render(<TradingGlance t={merged([live], [fill(1)], 100)} binance={null} risk={risk([{ ...row('day', null, 'off'), gap }, row('week', 0), row('drawdown', 0)])} />);
    expect(screen.getByTestId('tg-gap-day').textContent).toBe('기록 공백 (02:10~04:40)');
    expect(screen.getByTestId('tg-gauge-day').dataset.used).toBe('0');
    expect(screen.queryByTestId('tg-gap-week')).toBeNull();
  });
});
