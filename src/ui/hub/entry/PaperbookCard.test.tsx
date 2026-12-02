// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { simulateBook } from '../../../server/hub/paperbook';
import { BOOK_RULES, COST_V2, type CardEval, type CardInput, type PaperbookResponse } from '../../../shared/paperbook';
import { bookCounts, bookVerdict, PaperbookCard, SCORE_HIDDEN, SCORE_KO, scoreVerdict, splitNote, tradesTitle, withTrendLine } from './PaperbookCard';

afterEach(cleanup);
const D = Date.UTC(2026, 10, 15, 1), H = 3_600_000;
const card = (id: string, at: number): CardInput => ({ id, key: id, sym: `S${id}`, dir: 'LONG', triggerType: 'zone_touch', createdAt: at - 60_000, signalBarClose: at, expiresAt: at + 24 * H, entry: 100, sl: 95, t1: 115 });
const ev = (id: string, f: number, x: number | null, r: number | null): CardEval => ({ id, outcome: x === null ? 'open' : r! > 0 ? 'target' : 'stop', final: x !== null, fillAt: f, fillPx: 100, netR: 2.5, exitAt: x, exitPx: x === null ? null : r! > 0 ? 115 : 95, realizedR: r, costR: x === null ? null : 0.03, fundingR: x === null ? null : 0, through: f });
function view(spec: [string, number, number | null, number | null][]) {
  return simulateBook(spec.map(([id, f]) => card(id, f)), new Map(spec.map(([id, f, x, r]) => [id, ev(id, f, x, r)])), D + 12 * H);
}
const resp = (live: ReturnType<typeof view>, replay: ReturnType<typeof view>): PaperbookResponse => ({ paper_only: true, startedAt: D - H, updatedAt: D, rules: BOOK_RULES, cost: COST_V2, live, replay, lastError: null });

describe('PaperbookCard', () => {
  // a long symbol name, 3 losses (a halt), one skipped and one still open
  const live = view([['a', D, D + H, -1], ['b', D + H, D + 2 * H, -1], ['c', D + 2 * H, D + 3 * H, -1.02], ['d', D + 4 * H, null, null], ['e', D - 30 * 60_000, null, null]]);
  const replay = view([['r1', D - 48 * H, D - 47 * H, 2.4], ['r2', D - 46 * H, D - 45 * H, -1]]);

  it('headline and score row come from the same trades the fold lists', () => {
    const c = bookCounts(live);
    expect(c).toMatchObject({ closed: 3, open: 1, skipped: 1, halts: 1, wins: 0 });
    expect(live.score.closed).toBe(c.closed); expect(live.score.open).toBe(c.open); expect(live.score.skipped).toBe(c.skipped);
    render(<PaperbookCard data={resp(live, replay)} error={null} />);
    expect(screen.getByTestId('pb-verdict').textContent).toBe(bookVerdict(live));
    expect(screen.getByTestId('pb-verdict').textContent).toContain('오늘은 거래 정지 (3연속 손실)');
    expect(screen.getByTestId('pb-verdict').textContent).toContain(`끝난 모의 거래 ${c.closed}건`);
    const items = within(screen.getByTestId('pb-trades')).getAllByRole('listitem');
    expect(items).toHaveLength(live.trades.length);
    expect(items.filter((li) => li.className.includes('s-closed'))).toHaveLength(c.closed);
    expect(screen.getByTestId('pb-live').textContent).toContain(`종결 ${c.closed}`);
    expect(screen.getByTestId('pb-halts').textContent).toContain('3연속 손실');
  });
  it('a trade list title adds up: total = 종결 + 보유 + 건너뜀, the same numbers the score row shows', () => {
    for (const v of [live, replay]) {
      const c = bookCounts(v);
      expect(c.total).toBe(v.trades.length);
      expect(c.closed + c.open + c.skipped).toBe(c.total);
    }
    expect(tradesTitle('실시간 모의 거래', live)).toBe('실시간 모의 거래 5건 · 종결 3 · 보유 1 · 건너뜀 1');
    render(<PaperbookCard data={resp(live, replay)} error={null} />);
    const t = screen.getByTestId('pb-trades-title').textContent!;
    const n = (re: RegExp): number => Number(re.exec(t)?.[1] ?? 0);
    const total = n(/(\d+)건/), closed = n(/종결 (\d+)/), open = n(/보유 (\d+)/), skipped = n(/건너뜀 (\d+)/);
    expect(closed + open + skipped).toBe(total);
    expect(screen.getByTestId('pb-live').textContent).toContain(`종결 ${closed}`);
    expect(screen.getByTestId('pb-replay-trades-title').textContent).toBe('되돌려 본 거래 2건 · 종결 2');
  });
  it('신규 진입 중단 (halt.json): 켜져 있으면 배지 한 줄, 꺼져 있거나 옛 서버면 없음 — 버튼 없음', () => {
    render(<PaperbookCard data={{ ...resp(live, replay), halt: { on: true, since: D, note: null } }} error={null} />);
    expect(screen.getByTestId('pb-halted').textContent).toBe('신규 진입 중단');
    expect(screen.getByTestId('pb').querySelector('.ep-head button')).toBeNull();
    cleanup();
    render(<PaperbookCard data={{ ...resp(live, replay), halt: { on: false, since: null, note: null } }} error={null} />);
    expect(screen.queryByTestId('pb-halted')).toBeNull();
  });

  it('the replay is a separate block and its trades never appear in the live list', () => {
    render(<PaperbookCard data={resp(live, replay)} error={null} />);
    const liveSyms = within(screen.getByTestId('pb-trades')).getAllByRole('listitem').map((li) => li.querySelector('.en-sym')!.textContent);
    const replaySyms = within(screen.getByTestId('pb-replay-trades')).getAllByRole('listitem').map((li) => li.querySelector('.en-sym')!.textContent);
    expect(liveSyms.some((s) => replaySyms.includes(s))).toBe(false);
    expect(screen.getByTestId('pb-replay').textContent).toContain('실시간 기록과 따로');
    expect(screen.getByTestId('pb-replay-score').textContent).toContain('종결 2');
  });
  it('a new empty book says so; the card has no control and says it is paper', () => {
    const empty = view([]);
    render(<PaperbookCard data={resp(empty, empty)} error={null} />);
    expect(screen.getByTestId('pb-verdict').textContent).toBe('새 모의장부 · 아직 체결된 카드 없음');
    expect(screen.getByTestId('pb-badge').textContent).toContain('실제 주문 없음');
    expect(document.querySelectorAll('button, input, select, form')).toHaveLength(0);
  });
});

describe('PaperbookCard progress', () => {
  it('cards not checked yet are not called waiting', () => {
    const v = simulateBook([card('x', D), card('y', D)], new Map([['x', { ...ev('x', D, null, null), outcome: 'waiting' as const, fillAt: null, fillPx: null }]]), D);
    render(<PaperbookCard data={resp(v, v)} error={null} />);
    expect(screen.getByTestId('pb-today').textContent).toContain('카드 2장 · 확인 전 1 · 체결 대기 1');
  });
});

describe('PaperbookCard 보정 전후 성적표', () => {
  it('four rows over the same cards; the headline numbers are the rows\' own', async () => {
    const { buildScorecard } = await import('../../../server/hub/scorecard');
    const cs = [card('a', D), card('b', D), card('c', D)];
    const shut = (id: string, r: number, extra = {}) => ({ ...ev(id, D, D + H, r), fundingR: -0.01, ...extra });
    const v2 = new Map([['a', shut('a', -1.05)], ['b', { ...shut('b', 0), outcome: 'no_fill' as const, fillAt: null, fillPx: null, exitAt: null, realizedR: null }], ['c', shut('c', 2.9)]]);
    const variants = new Map([['a', { old: shut('a', -1.05), closeFix: shut('a', -1.05) }], ['b', { old: shut('b', 2.9, { beforeCard: true as const }), closeFix: shut('b', 2.9) }], ['c', { old: shut('c', 2.9), closeFix: shut('c', 2.9) }]]);
    const sc = buildScorecard(cs, v2, variants, new Set(['b']));
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    const before = sc.rows.find((r) => r.key === 'before')!, after = sc.rows.find((r) => r.key === 'v2')!;
    const verdict = screen.getByTestId('pb-sc-verdict').textContent!;
    expect(verdict).toBe(scoreVerdict(sc));
    expect(verdict).toContain(`보정 전 +${before.evR!.toFixed(2)}R`);
    expect(verdict).toContain(`지금 규칙 +${after.evR!.toFixed(2)}R`);
    const shown = sc.rows.filter((r) => !SCORE_HIDDEN.includes(r.key));
    for (const r of shown) {
      const row = screen.getByTestId(`pb-sc-${r.key}`);
      expect(row.textContent).toContain(SCORE_KO[r.key]);
      expect(row.querySelectorAll('b')[0]!.textContent).toBe(String(r.n));
    }
    expect(within(screen.getAllByRole('table')[0]!).getAllByRole('row')).toHaveLength(1 + shown.length);
    // 기록 전용 btcDownShort (2026-11-18): in the data, not on the screen — the table keeps its 8 rows
    expect(sc.rows.at(-1)!.key).toBe('btcDownShort');
    expect(shown).toHaveLength(8);
    expect(screen.queryByTestId('pb-sc-btcDownShort')).toBeNull();
    expect(screen.queryByText(SCORE_KO.btcDownShort)).toBeNull();
    expect(screen.getByTestId('pb-sc-note').textContent).toContain(`같은 카드 ${sc.scored}장`);
    expect(screen.getByTestId('pb-sc-note').textContent).toContain('1건은 카드가 생기기 전 봉에서 체결');
  });
  it('the ② row still waiting for close cards says 계산 중 with the count, and shows no number', async () => {
    const { buildScorecard } = await import('../../../server/hub/scorecard');
    const cs = [card('a', D), { ...card('d', D), triggerType: 'close_reclaim' as const }];
    const shut = (id: string, r: number) => ({ ...ev(id, D, D + H, r), fundingR: 0 });
    const sc = buildScorecard(cs, new Map([['a', shut('a', 2)], ['d', shut('d', 1)]]), new Map([['a', { old: shut('a', 2), closeFix: shut('a', 2) }], ['d', { old: shut('d', 1), closeFix: shut('d', 1) }]]), new Set());
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    expect(screen.getByTestId('pb-sc-retest-pending').textContent).toBe('계산 중 · 남은 카드 1장');
    expect(screen.getByTestId('pb-sc-v2').querySelectorAll('b')[0]!.textContent).toBe('2');
  });
  it('the 선별 후보 line is the forward check\'s own numbers, and the note counts the cards left out for no trend flag', async () => {
    const { buildScorecard } = await import('../../../server/hub/scorecard');
    const { WITH_TREND_REG } = await import('../../../shared/paperbook');
    const at = WITH_TREND_REG.since + H; // the test's first whole 4H block (purgedSplit testFrom)
    const cs = [{ ...card('a', at + H), against: false }, { ...card('b', at + H), against: true }, card('c', D)];
    const shut = (id: string, at0: number, r: number) => ({ ...ev(id, at0, at0 + H, r), fundingR: 0 });
    const e = new Map([['a', shut('a', at + 2 * H, 2)], ['b', shut('b', at + 2 * H, -1)], ['c', shut('c', D, 1)]]);
    const sc = buildScorecard(cs, e, new Map([...e].map(([k, v]) => [k, { old: v, closeFix: v }])), new Set());
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    const line = screen.getByTestId('pb-sc-withtrend').textContent!;
    expect(line).toBe(withTrendLine(sc));
    expect(line).toContain(`추세 역행 뺌 +2.00R(1건) · 전체 +0.50R(2건)`);
    expect(line).toContain('지금 롱 1건');
    expect(line).toContain('4H 묶음 20개, 5일 이상');
    expect(screen.getByTestId('pb-sc-withTrend').querySelectorAll('b')[0]!.textContent).toBe('1');
    expect(screen.getByTestId('pb-sc-note').textContent).toContain('추세 표시가 저장되기 전 카드 1장을 뺐습니다');
  });
  it('the ①·①′ compare block shows the scorecard\'s own compare numbers (with open trades, without 11/14), and no table number twice', async () => {
    const { buildScorecard } = await import('../../../server/hub/scorecard');
    const d14 = Date.UTC(2026, 10, 14, 3), d15 = Date.UTC(2026, 10, 15, 3);
    const cc = (id: string, at: number) => ({ ...card(id, at), triggerType: 'close_reclaim' as const });
    const cs = [cc('a', d14), cc('b', d15), cc('o', d15)];
    const shut = (id: string, at0: number, r: number) => ({ ...ev(id, at0, at0 + H, r), fundingR: 0 });
    const open = { ...ev('o', d15 + H, null, null), markPx: 97.5, markAt: d15 + 2 * H };
    const e = new Map<string, CardEval>([['a', shut('a', d14, 2)], ['b', shut('b', d15, -1)], ['o', open]]);
    const sc = buildScorecard(cs, e, new Map([...e].map(([k, v]) => [k, { old: v, closeFix: v, retest: v, nextOpen: v }])), new Set());
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    for (const r of sc.compare!) {
      const open = screen.getByTestId(`pb-cmp-${r.key}-open`).textContent!, noday = screen.getByTestId(`pb-cmp-${r.key}-noday`).textContent!;
      expect(open).toContain(`${r.withOpen.n}건`); expect(open).toContain(`진행 중 ${r.withOpen.open}`);
      expect(noday).toContain(`${r.noDay.n}건`);
    }
    const v2 = sc.compare!.find((r) => r.key === 'v2')!;
    expect(v2.withOpen).toMatchObject({ n: 3, closed: 2, open: 1, unmarked: 0 }); expect(v2.noDay.n).toBe(1);
    expect(screen.getByTestId('pb-cmp-v2-open').textContent).not.toContain('가격 대기');
    expect(screen.getByTestId('pb-compare').textContent).toContain('11/14 빼고');
    expect(within(screen.getByTestId('pb-compare')).queryAllByText(/^표본$/)).toHaveLength(0);
  });
  it('an open trade with no price yet is said in the cell (가격 대기), not hidden as 진행 중 0', async () => {
    const { buildScorecard } = await import('../../../server/hub/scorecard');
    const cs = [{ ...card('o', D), triggerType: 'close_reclaim' as const }];
    const e = new Map<string, CardEval>([['o', ev('o', D + H, null, null)]]);
    const sc = buildScorecard(cs, e, new Map([...e].map(([k, v]) => [k, { old: v, closeFix: v, retest: v, nextOpen: v }])), new Set());
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    expect(screen.getByTestId('pb-cmp-v2-open').textContent).toContain('진행 중 0 · 가격 대기 1');
  });
  it('목표가 도달 시간: the block shows the scorecard\'s own hit numbers three ways and says it is measurement only', async () => {
    const { buildScorecard } = await import('../../../server/hub/scorecard');
    const { hitKey, hitTradeOf, newHitRec } = await import('../../../server/hub/hitTime');
    const d14 = Date.UTC(2026, 10, 14, 3), d15 = Date.UTC(2026, 10, 15, 3);
    const cs = [card('a', d14), card('b', d15), card('o', d15 + H)];
    const e = new Map<string, CardEval>([['a', ev('a', d14, d14 + 30 * H, 2)], ['b', ev('b', d15, d15 + H, -1)], ['o', { ...ev('o', d15 + H, null, null), markPx: 101, markAt: d15 + 2 * H }]]);
    const hits = new Map(cs.map((c) => { const t = hitTradeOf('v2', c, e.get(c.id))!; return [hitKey('v2', c.id), { ...newHitRec(t), startAt: t.fillAt, through: t.fillAt + 30 * H, ...(c.id === 'a' ? { end: 'target' as const, first: 'target' as const, hits: { r1: 45, r2: 190, t1: 600 } } : c.id === 'b' ? { end: 'stop' as const, first: 'stop' as const, hits: { sl: 60 } } : { hits: { r1: 10 } }) }]; }));
    const sc = buildScorecard(cs, e, new Map([...e].map(([k, v]) => [k, { old: v, closeFix: v }])), new Set(), hits);
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    const row = sc.hitTime!.find((r) => r.key === 'v2')!;
    expect([row.final.n, row.withOpen.n, row.noDay.n]).toEqual([2, 3, 1]);
    expect(screen.getByTestId('pb-hit-t1-final').textContent).toBe('10시간 넷 중 셋은 10시간 안 · 닿음 1/2');
    expect(screen.getByTestId('pb-hit-r1-withOpen').textContent).toContain('닿음 2/3');
    expect(screen.getByTestId('pb-hit-sl-noDay').textContent).toContain('1시간');
    expect(screen.getByTestId('pb-hit-first-final').textContent).toContain('목표 50%');
    expect(screen.getByTestId('pb-hit-first-final').textContent).toContain('손절 50% · 2건');
    // a reached the target at 10h, b stopped at 1h (a known "no" for every window)
    const rates = within(screen.getByTestId('pb-hit-in-final')).getAllByRole('cell').slice(1).map((x) => x.textContent);
    expect(rates).toEqual(['0% 2건 중 0', '0% 2건 중 0', '50% 2건 중 1', '50% 2건 중 1']);
    expect(screen.getByTestId('pb-hit').textContent).toContain('11/14 빼고');
    expect(screen.getByTestId('pb-hit-why').textContent).toContain('검증할 근거로만');
    expect(screen.getByTestId('pb-hit-why').closest('details')).not.toBeNull();
    // the N-hour rates are not repeated in the fold
    expect(screen.getByTestId('pb-hit-more').textContent).not.toContain('2건 중');
    expect(screen.getByTestId('pb-hit-ends').textContent).toContain('최종 목표 1 · 손절 1 · 기간 만료 0');
    // ①′: these are limit cards, so the same trades (its rows read ①'s records); the switch says which one is shown
    expect(screen.getByTestId('pb-hit-pick-v2').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('pb-hit-pick-nextOpen'));
    expect(screen.getByTestId('pb-hit-pick-nextOpen').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('pb-hit-t1-final').textContent).toBe('10시간 넷 중 셋은 10시간 안 · 닿음 1/2');
  });
  it('an older server without a scorecard shows no block', () => {
    render(<PaperbookCard data={resp(view([]), view([]))} error={null} />);
    expect(screen.queryByTestId('pb-scorecard')).toBeNull();
  });
});

describe('PaperbookCard 성적표 · 실시간 / 되돌려 본 결과 (liveSplit)', () => {
  const shut = (id: string, at0: number, r: number) => ({ ...ev(id, at0, at0 + H, r), fundingR: 0 });
  async function scoreOf(cs: CardInput[], e: Map<string, CardEval>, startedAt: number | undefined, cap: { from: number | null } = { from: null }) {
    const { buildScorecard } = await import('../../../server/hub/scorecard');
    return buildScorecard(cs, e, new Map([...e].map(([k, v]) => [k, { old: v, closeFix: v }])), new Set(), undefined, [], {}, startedAt, cap);
  }
  it('the live side is the counted number, the replay side is labelled 참고 and apart; both are the server\'s own rows', async () => {
    // started at D: c1·c2 made after (live), r1 before (replay)
    const cs = [card('c1', D + H), card('c2', D + 2 * H), card('r1', D - 24 * H)];
    const e = new Map([['c1', shut('c1', D + 2 * H, -1)], ['c2', shut('c2', D + 3 * H, 0.5)], ['r1', shut('r1', D - 23 * H, 2.4)]]);
    const sc = await scoreOf(cs, e, D);
    const s = sc.liveSplit!;
    expect([s.live.n, s.replay.n]).toEqual([2, 1]);
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    const live = screen.getByTestId('pb-split-live'), replay = screen.getByTestId('pb-split-replay');
    expect(live.textContent).toContain('실시간 모의 거래');
    expect(live.textContent).toContain('11/15 10:00 이후 만든 카드 · 성적으로 셉니다');
    expect(screen.getByTestId('pb-split-live-ev').textContent).toBe('−0.25R');
    expect(screen.getByTestId('pb-split-live-ev').className).toBe('neg');
    expect(screen.getByTestId('pb-split-live-facts').textContent).toBe('2건 · 승률 50% · 평균 −0.22R 가격만');
    expect(replay.textContent).toContain('과거 카드로 되돌려 본 결과');
    expect(replay.textContent).toContain('참고 · 실시간 기록과 따로, 성적에 더하지 않음');
    expect(screen.getByTestId('pb-split-replay-ev').textContent).toBe('+2.40R');
    // the split sits right under the scorecard headline, live first
    const block = screen.getByTestId('pb-split');
    expect(block.previousElementSibling).toBe(screen.getByTestId('pb-sc-verdict'));
    expect(block.firstElementChild).toBe(live);
    // the table's v2 row and the two halves are one set: the note says so with the numbers, and they add up
    const v2 = sc.rows.find((r) => r.key === 'v2')!;
    expect(s.live.n + s.replay.n).toBe(v2.n);
    expect(screen.getByTestId('pb-sc-note').textContent).toContain('표의 지금 장부 규칙 줄(3건)은 실시간 2건과 되돌려 본 1건을 합친 것입니다.');
    expect(splitNote(sc)).not.toContain('한 번만');
  });
  it('the scorecard headline leads with the live number; the mixed 보정 전후 line is marked 참고', async () => {
    const cs = [card('c1', D + H), card('c2', D + 2 * H), card('r1', D - 24 * H)];
    const e = new Map([['c1', shut('c1', D + 2 * H, -1)], ['c2', shut('c2', D + 3 * H, 0.5)], ['r1', shut('r1', D - 23 * H, 2.4)]]);
    const sc = await scoreOf(cs, e, D);
    expect(scoreVerdict(sc).startsWith('지금 규칙 실시간 −0.25R(2건)')).toBe(true);
    expect(scoreVerdict(sc)).toContain('참고');
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    expect(screen.getByTestId('pb-sc-verdict').textContent).toBe(scoreVerdict(sc));
    expect(screen.getByTestId('pb-sc-verdict').textContent!.startsWith('지금 규칙 실시간')).toBe(true);
  });
  it('when the server cut is BOOK_CAP.from, the live label shows that time, not the book start', async () => {
    const from = Date.parse('2026-12-02T02:25:00+09:00');
    const cs = [card('old', from - 24 * H), card('live', from + H)];
    const e = new Map([['old', shut('old', from - 23 * H, 2.4)], ['live', shut('live', from + 2 * H, -1)]]);
    const sc = await scoreOf(cs, e, D, { from });
    expect(sc.liveSplit!.startedAt).toBe(from);
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    expect(screen.getByTestId('pb-split-live').textContent).toContain('12/02 02:25 이후 만든 카드 · 성적으로 셉니다');
    expect(screen.getByTestId('pb-sc-verdict').textContent!.startsWith('지금 규칙 실시간')).toBe(true);
    expect(screen.getByTestId('pb-split-live-facts').textContent).toContain('1건');
    expect(screen.getByTestId('pb-split-replay-facts').textContent).toContain('1건');
  });
  it('a fill shared by a card on each side of the start is in both halves but once in the table — the note counts it', async () => {
    const a = { ...card('a', D + H), sym: 'SAME' }, b = { ...card('b', D - H), sym: 'SAME' };
    const e = new Map([['a', shut('a', D + 2 * H, 1)], ['b', shut('b', D + 2 * H, 1)]]);
    const sc = await scoreOf([a, b], e, D);
    expect([sc.liveSplit!.live.n, sc.liveSplit!.replay.n, sc.rows.find((r) => r.key === 'v2')!.n]).toEqual([1, 1, 1]);
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    expect(screen.getByTestId('pb-sc-note').textContent).toContain('표의 지금 장부 규칙 줄(1건)은 실시간 1건과 되돌려 본 1건을 합친 것입니다 (같은 체결이 양쪽 카드에 걸친 1건은 표에서 한 번만 셉니다).');
  });
  it('no finished live trade yet: an empty line (with what is still open), never a number; the replay stays as 참고', async () => {
    const cs = [card('r1', D - 24 * H)];
    const sc = await scoreOf(cs, new Map([['r1', shut('r1', D - 23 * H, 2.4)]]), D);
    const withOpen = { ...sc, liveSplit: { ...sc.liveSplit!, live: { ...sc.liveSplit!.live, open: 2 } } };
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: withOpen }} error={null} />);
    expect(screen.getByTestId('pb-split-live-empty').textContent).toBe('아직 끝난 실시간 거래가 없습니다 · 진행 중 2건');
    expect(screen.queryByTestId('pb-split-live-ev')).toBeNull();
    expect(screen.getByTestId('pb-split-live').textContent).not.toMatch(/\dR|%/);
    expect(screen.getByTestId('pb-split-replay-ev').textContent).toBe('+2.40R');
    // halves that do not meet the table row (cannot happen from one scorecard) say no sum at all
    expect(splitNote({ ...sc, liveSplit: { ...sc.liveSplit!, replay: { ...sc.liveSplit!.replay, n: 0 } } })).toBe('');
  });
  it('a server without liveSplit draws no split and no split sentence', async () => {
    const sc = await scoreOf([card('a', D)], new Map([['a', shut('a', D, 1)]]), undefined);
    expect(sc.liveSplit).toBeUndefined();
    render(<PaperbookCard data={{ ...resp(view([]), view([])), scorecard: sc }} error={null} />);
    expect(screen.queryByTestId('pb-split')).toBeNull();
    expect(screen.getByTestId('pb-sc-note').textContent).not.toContain('실시간');
  });
});
