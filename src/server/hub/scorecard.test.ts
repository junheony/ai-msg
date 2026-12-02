import { describe, expect, it } from 'vitest';
import type { CardEval, CardInput } from '../../shared/paperbook';
import { EXCLUDED_DAY, WITH_TREND_REG } from '../../shared/paperbook';
import { realized } from './cardEval';
import { buildScorecard, catchUpNotice, openCount, scoreRow, withTrendCheck, type VariantEvals } from './scorecard';
import { cardEvents, cardsFromEvents, evalsFromEvents, parseEvents } from './tradeLog';

const D = Date.UTC(2026, 10, 14, 1), H = 3_600_000;
const card = (id: string, over: Partial<CardInput> = {}): CardInput => ({ id, key: id, sym: id.toUpperCase(), dir: 'LONG', triggerType: 'zone_touch', createdAt: D, signalBarClose: D, expiresAt: D + 24 * H, entry: 100, sl: 95, t1: 115, ...over });
const shut = (id: string, r: number, over: Partial<CardEval> = {}): CardEval => ({ id, outcome: r > 0 ? 'target' : 'stop', final: true, fillAt: D + H, fillPx: 100, netR: 2.5, exitAt: D + 2 * H, exitPx: r > 0 ? 115 : 95, realizedR: r, costR: 0.04, fundingR: -0.01, through: 0, ...over });
const none = (id: string, outcome: CardEval['outcome']): CardEval => ({ id, outcome, final: true, fillAt: outcome === 'dropped' ? D : null, fillPx: outcome === 'dropped' ? 100 : null, netR: outcome === 'dropped' ? 1.7 : null, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: 0 });

describe('보정 전후 성적표', () => {
  it('one row: win rate, mean move before costs, expected value after costs and funding, sample size', () => {
    const row = scoreRow('v2', [{ c: card('a'), e: shut('a', 2.95) }, { c: card('b'), e: shut('b', -1.05) }, { c: card('c'), e: none('c', 'dropped') }]);
    expect(row).toMatchObject({ n: 2, wins: 1, winRate: 0.5, dropped: 1, dup: 0 });
    expect(row.evR).toBeCloseTo(0.95, 12);
    expect(row.avgR).toBeCloseTo(0.95 + 0.04 + 0.01, 12); // move = realized + cost − funding
    expect(row.costR).toBeCloseTo(0.04, 12); expect(row.fundingR).toBeCloseTo(-0.01, 12);
  });
  it('the same fill twice (one zone frozen twice) is one sample', () => {
    const row = scoreRow('v2', [{ c: card('a', { sym: 'X' }), e: shut('a', 2) }, { c: card('b', { sym: 'X' }), e: shut('b', 2) }]);
    expect(row).toMatchObject({ n: 1, dup: 1 });
  });
  it('every row is over the same finished cards; noFlag and closeFix leave the 소급 의심 cards out', () => {
    const cards = [card('a'), card('b'), card('c', { triggerType: 'close_reclaim' }), card('d')];
    const v2 = new Map([['a', shut('a', -1.05)], ['b', none('b', 'no_fill')], ['c', none('c', 'dropped')], ['d', shut('d', 2)]]);
    const variants = new Map<string, VariantEvals>([
      ['a', { old: shut('a', -1.05), closeFix: shut('a', -1.05) }],
      ['b', { old: shut('b', 2.9, { beforeCard: true }), closeFix: shut('b', 2.9, { beforeCard: true }) }], // the backfilled fill
      ['c', { old: shut('c', 15), closeFix: none('c', 'dropped'), retest: none('c', 'no_fill') }], // AKE-like: big R at the zone, dropped at the trigger close
      // d: variants not finished yet → d is in no row
    ]);
    const sc = buildScorecard(cards, v2, variants, new Set(['b']));
    expect(sc).toMatchObject({ total: 4, scored: 3, flagged: 1 });
    const [before, noFlag, closeFix, after] = sc.rows;
    expect(before).toMatchObject({ key: 'before', n: 3, wins: 2, beforeCard: 1 });
    expect(noFlag).toMatchObject({ key: 'noFlag', n: 2, wins: 1, beforeCard: 0 });
    expect(closeFix).toMatchObject({ key: 'closeFix', n: 1, wins: 0, dropped: 1 });
    expect(after).toMatchObject({ key: 'v2', n: 1, wins: 0, dropped: 1 });
  });
});

describe('the card event log → the book', () => {
  it('rebuilds each eval from its lines alone (waiting, open, closed, dropped, no fill)', () => {
    const cs = { a: card('a'), b: card('b'), c: card('c'), d: card('d'), e: card('e') };
    const evs: Record<string, CardEval> = {
      a: { ...none('a', 'waiting'), final: false }, b: { ...shut('b', 0), outcome: 'open', final: false, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null },
      c: shut('c', 2.9), d: none('d', 'dropped'), e: none('e', 'no_fill'),
    };
    const lines = Object.values(cs).flatMap((c) => cardEvents(c, evs[c.id]!, 'live', D));
    const text = lines.map((l) => JSON.stringify(l)).join('\n') + '\n{torn';
    const back = evalsFromEvents(parseEvents(text));
    const pick = (e: CardEval) => ({ outcome: e.outcome, final: e.final, fillAt: e.fillAt, fillPx: e.fillPx, netR: e.netR, exitAt: e.exitAt, exitPx: e.exitPx, realizedR: e.realizedR, costR: e.costR, fundingR: e.fundingR });
    for (const id of Object.keys(cs)) expect(pick(back.get(id)!)).toEqual(pick(evs[id]!));
    expect(cardsFromEvents(parseEvents(text))).toEqual(Object.values(cs));
  });
  it('the first line per id wins (a later different line for the same step is ignored)', () => {
    const c = card('a');
    const one = cardEvents(c, shut('a', 2), 'live', D), two = cardEvents(c, shut('a', -1), 'live', D + H);
    const back = evalsFromEvents(parseEvents([...one, ...two].map((l) => JSON.stringify(l)).join('\n')));
    expect(back.get('a')!.realizedR).toBe(2);
  });
  it('an open trade has no exit or score line yet; a dropped card says why', () => {
    const open = cardEvents(card('a'), { ...shut('a', 0), outcome: 'open', final: false, exitAt: null, exitPx: null, realizedR: null }, 'live', D);
    expect(open.map((e) => e.stage)).toEqual(['card', 'fill']);
    expect(cardEvents(card('b'), none('b', 'dropped'), 'replay', D).at(-1)).toMatchObject({ stage: 'drop', reason: 'below_min_r', r: 1.7, book: 'replay' });
  });
});

describe('종가형 진입 비교 (v3)', () => {
  it('(b) retest uses the close-type card\'s re-entry result, limit cards keep v2; (c) zoneOnly is the limit cards alone', () => {
    const cards = [card('a'), card('b', { triggerType: 'close_reclaim' }), card('c', { triggerType: 'close_rejection', dir: 'SHORT' })];
    const v2 = new Map([['a', shut('a', 2)], ['b', shut('b', -1.05, { fillPx: 101 })], ['c', shut('c', -1.05, { fillPx: 99 })]]);
    const variants = new Map<string, VariantEvals>([
      ['a', { old: shut('a', 2), closeFix: shut('a', 2) }],
      ['b', { old: shut('b', 2), closeFix: shut('b', -1.05), retest: shut('b', 2.8) }],
      ['c', { old: shut('c', 2), closeFix: shut('c', -1.05), retest: none('c', 'no_fill') }],
    ]);
    const sc = buildScorecard(cards, v2, variants, new Set());
    expect(sc).toMatchObject({ total: 3, scored: 3 });
    const by = Object.fromEntries(sc.rows.map((r) => [r.key, r]));
    expect(sc.rows.map((r) => r.key)).toEqual(['before', 'noFlag', 'closeFix', 'v2', 'nextOpen', 'retest', 'zoneOnly', 'withTrend', 'btcDownShort']); // 2026-11-18: the record-only row is appended last
    expect(by.v2).toMatchObject({ n: 3, wins: 1 });
    expect(by.retest).toMatchObject({ n: 2, wins: 2 });
    expect(by.zoneOnly).toMatchObject({ n: 1, wins: 1 });
    expect(by.retest!.pending).toBeUndefined();
  });
  it('a close card still waiting for its ② result keeps ① and the old rows whole; only the ② row waits (계산 중), empty', () => {
    const cards = [card('a'), card('d', { triggerType: 'close_reclaim' })];
    const v2 = new Map([['a', shut('a', 2)], ['d', shut('d', 3, { fillPx: 101 })]]);
    const variants = new Map<string, VariantEvals>([['a', { old: shut('a', 2), closeFix: shut('a', 2) }], ['d', { old: shut('d', 3), closeFix: shut('d', 3) }]]);
    const sc = buildScorecard(cards, v2, variants, new Set());
    const by = Object.fromEntries(sc.rows.map((r) => [r.key, r]));
    expect(sc.scored).toBe(2);
    expect(by.v2).toMatchObject({ n: 2 }); expect(by.before).toMatchObject({ n: 2 });
    expect(by.retest).toMatchObject({ n: 0, evR: null, pending: 1 });
    expect(by.zoneOnly).toMatchObject({ n: 1 });
  });
  it('the catch-up notice carries the very numbers of the rows it names', () => {
    const cards = [card('a'), card('b', { triggerType: 'close_reclaim' })];
    const sc = buildScorecard(cards, new Map([['a', shut('a', 2)], ['b', shut('b', -1, { fillPx: 101 })]]), new Map([['a', { old: shut('a', 2), closeFix: shut('a', 2) }], ['b', { old: shut('b', 2), closeFix: shut('b', -1), retest: shut('b', 3) }]]), new Set());
    const n = catchUpNotice(sc);
    const by = Object.fromEntries(sc.rows.map((r) => [r.key, r]));
    expect(n).toMatchObject({ kind: 'notice', sessionId: null, tag: 'paperbook-catchup' });
    expect(n.body).toBe(`성적표 다 채움 · 카드 2장 · 지금 규칙 +${by.v2!.evR!.toFixed(2)}R(${by.v2!.n}건) · 종가형 ② 다음 봉 지정가 +${by.retest!.evR!.toFixed(2)}R(${by.retest!.n}건) · ③ 종가형 끄기 +${by.zoneOnly!.evR!.toFixed(2)}R(${by.zoneOnly!.n}건)`);
  });
});

describe('선별 후보 · 추세 역행 뺌 (v4, 사전 등록)', () => {
  const v = (id: string): VariantEvals => ({ old: shut(id, 1), closeFix: shut(id, 1) });
  it('the withTrend row is v2 over the cards not against the trend; unknown flags are left out and counted', () => {
    const cards = [card('a', { against: false }), card('b', { against: true }), card('c'), card('d', { against: false, dir: 'SHORT' })];
    const v2 = new Map([['a', shut('a', 2)], ['b', shut('b', -1.05)], ['c', shut('c', -1.05)], ['d', shut('d', -1.05)]]);
    const sc = buildScorecard(cards, v2, new Map(cards.map((c) => [c.id, v(c.id)])), new Set());
    const by = Object.fromEntries(sc.rows.map((r) => [r.key, r]));
    expect(by.withTrend).toMatchObject({ n: 2, wins: 1, unknown: 1 });
    expect(by.withTrend!.evR).toBeCloseTo((2 - 1.05) / 2, 12);
    expect(by.v2).toMatchObject({ n: 4 }); // the book's own row is unchanged by the flag
  });
  it('the forward check counts only cards from the first whole 4H block after the registration, and is ready at 30 with-trend trades with 10 longs over 20 4H blocks and 5 days', () => {
    const at = Date.UTC(2026, 10, 15, 16); // since = 15:00 UTC sits inside the 12–16 block: the test starts at 16:00
    const mk = (i: number, dir: 'LONG' | 'SHORT', createdAt: number) => card(`k${i}`, { against: false, dir, createdAt, signalBarClose: createdAt });
    const before = [mk(0, 'LONG', at - 1)];
    const after = Array.from({ length: 30 }, (_, i) => mk(i + 1, i < 9 ? 'LONG' : 'SHORT', at + i * 4 * H)); // one per 4H block, 5 days
    const ev = new Map([...before, ...after].map((c) => [c.id, shut(c.id, 1, { fillAt: c.createdAt + H })]));
    const w = withTrendCheck([...before, ...after], ev);
    expect(w).toMatchObject({ since: WITH_TREND_REG.since, testFrom: at, longs: 9, ready: false });
    expect(w.withTrend.n).toBe(30); expect(w.v2.n).toBe(30); // the card before `since` is in neither
    const ten = [...after, mk(99, 'LONG', at + 99)];
    ev.set('k99', shut('k99', 1, { fillAt: at + 99 + H }));
    expect(withTrendCheck(ten, ev)).toMatchObject({ longs: 10, blocks: 30, days: 5, ready: true });
  });
  it('교차 리뷰 2026-11-16: 30 trades with 10 longs are not ready when they come from a few 4H blocks or days; blocks count the row\'s own trades', () => {
    const at = Date.UTC(2026, 10, 15, 16);
    const mk = (i: number, dir: 'LONG' | 'SHORT', createdAt: number) => card(`b${i}`, { against: false, dir, createdAt, signalBarClose: createdAt });
    const burst = Array.from({ length: 40 }, (_, i) => mk(i, i < 12 ? 'LONG' : 'SHORT', at + (i % 10) * 60_000)); // all in one 4H block
    const ev = new Map(burst.map((c) => [c.id, shut(c.id, 1, { fillAt: c.createdAt + H })]));
    expect(withTrendCheck(burst, ev)).toMatchObject({ longs: 12, blocks: 1, days: 1, ready: false });
    const w = withTrendCheck(burst, ev);
    expect(w.withTrend.n).toBe(40); // n, longs and blocks all come from the same counted trades
  });
  it('the scorecard carries the same forward check as withTrendCheck over its finished cards (one source for both numbers)', () => {
    const at = Date.UTC(2026, 10, 15, 16);
    const cards = [card('a', { against: false, createdAt: at + 1 }), card('b', { against: true, createdAt: at + 2 })];
    const v2 = new Map([['a', shut('a', 2, { fillAt: at + H })], ['b', shut('b', -1.05, { fillAt: at + 2 * H })]]);
    const sc = buildScorecard(cards, v2, new Map(cards.map((c) => [c.id, v(c.id)])), new Set());
    expect(sc.withTrendCheck).toEqual(withTrendCheck(cards, v2));
    expect(sc.withTrendCheck!.withTrend.evR).toBe(sc.rows.find((r) => r.key === 'withTrend')!.evR);
  });
});

describe('측정 보강 2026-11-16 · ①′ 다음 5분봉 시가 · 미확정 포함 · 11/14 빼고', () => {
  const close = (id: string, over: Partial<CardInput> = {}) => card(id, { triggerType: 'close_reclaim', ...over });
  const fin = (id: string): VariantEvals => ({ old: shut(id, 1), closeFix: shut(id, 1), retest: shut(id, 1) });
  it('the ①′ row takes the close card\'s next-open result and a limit card\'s v2; it sits right under ①', () => {
    const cards = [card('a'), close('b')];
    const v2 = new Map([['a', shut('a', 2)], ['b', shut('b', 2.5, { fillPx: 101 })]]);
    const sc = buildScorecard(cards, v2, new Map([['a', fin('a')], ['b', { ...fin('b'), nextOpen: shut('b', -1.05, { fillPx: 102 }) }]]), new Set());
    const keys = sc.rows.map((r) => r.key);
    expect(keys.indexOf('nextOpen')).toBe(keys.indexOf('v2') + 1);
    const by = Object.fromEntries(sc.rows.map((r) => [r.key, r]));
    expect(by.nextOpen).toMatchObject({ n: 2, wins: 1 }); expect(by.nextOpen!.evR).toBeCloseTo((2 - 1.05) / 2, 12);
    expect(by.v2!.evR).toBeCloseTo(2.25, 12);
  });
  it('while a close card has no ①′ result the ①′ row and its compare cells wait (계산 중) and ① stays whole', () => {
    const cards = [card('a'), close('b')];
    const sc = buildScorecard(cards, new Map([['a', shut('a', 2)], ['b', shut('b', 3, { fillPx: 101 })]]), new Map([['a', fin('a')], ['b', fin('b')]]), new Set());
    expect(sc.rows.find((r) => r.key === 'nextOpen')).toMatchObject({ n: 0, pending: 1 });
    const [v2c, nx] = sc.compare!;
    expect(v2c!.final).toMatchObject({ n: 2 });
    expect(nx!.final.pending).toBe(1); expect(nx!.noDay.pending).toBe(1); expect(nx!.withOpen).toMatchObject({ pending: 1, evR: null });
  });
  it('the compare table\'s 확정만 cell is the very row above it (one set, one number)', () => {
    const cards = [card('a'), close('b'), close('c', { dir: 'SHORT' })];
    const v2 = new Map([['a', shut('a', 2)], ['b', shut('b', -1, { fillPx: 101 })], ['c', shut('c', 2.2, { fillPx: 99 })]]);
    const sc = buildScorecard(cards, v2, new Map([['a', fin('a')], ['b', { ...fin('b'), nextOpen: shut('b', -1.1, { fillPx: 102 }) }], ['c', { ...fin('c'), nextOpen: shut('c', 2.1, { fillPx: 98.5 }) }]]), new Set());
    for (const k of ['v2', 'nextOpen'] as const) expect(sc.compare!.find((x) => x.key === k)!.final).toEqual(sc.rows.find((r) => r.key === k));
  });
  it('미확정 포함: a card left out of the rows (a rule set unfinished) and an open trade at its last price both count; one with no price yet is counted apart', () => {
    const cards = [card('a'), card('b', { sym: 'B' }), card('o', { sym: 'O' }), card('u', { sym: 'U' })];
    const open = (id: string, mark?: number): CardEval => ({ ...shut(id, 0), outcome: 'open', final: false, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, ...(mark ? { markPx: mark, markAt: D + 3 * H } : {}) });
    const v2 = new Map([['a', shut('a', 2)], ['b', shut('b', -1.05)], ['o', open('o', 105)], ['u', open('u')]]);
    // b's old-rule results are not final: b is in no row (censored) but in 미확정 포함
    const sc = buildScorecard(cards, v2, new Map([['a', fin('a')], ['b', { old: { ...shut('b', 1), final: false }, closeFix: shut('b', 1) }]]), new Set());
    const c = sc.compare!.find((x) => x.key === 'v2')!;
    expect(c.final).toMatchObject({ n: 1 });
    const mtm = realized('LONG', 100, 95, 105, D + H, D + 3 * H, []).realizedR;
    expect(c.withOpen).toMatchObject({ n: 3, closed: 2, open: 1, unmarked: 1 });
    expect(c.withOpen.evR).toBeCloseTo((2 - 1.05 + mtm) / 3, 12);
    expect(mtm).toBeLessThan(1); expect(mtm).toBeGreaterThan(0.9); // +5 on a 5 risk, less fee + slippage both legs
  });
  it('openCount counts the same fill once, as the rows do', () => {
    expect(openCount([{ c: card('a', { sym: 'X' }), e: shut('a', 2) }, { c: card('b', { sym: 'X' }), e: shut('b', 2) }])).toMatchObject({ n: 1, closed: 1 });
  });
  it('11/14 빼고 drops the trades filled on 2026-11-14 KST: 00:00 KST (11-13 15:00 UTC) is out, 23:59:59 KST the day before is in', () => {
    expect(EXCLUDED_DAY).toBe('2026-11-14');
    const kst0 = Date.UTC(2026, 10, 13, 15), kstEnd = Date.UTC(2026, 10, 14, 15);
    const cards = [card('in1', { sym: 'A' }), card('out1', { sym: 'B' }), card('out2', { sym: 'C' }), card('in2', { sym: 'E' })];
    const v2 = new Map([['in1', shut('in1', 2, { fillAt: kst0 - 1 })], ['out1', shut('out1', -1.05, { fillAt: kst0 })], ['out2', shut('out2', -1.05, { fillAt: kstEnd - 1 })], ['in2', shut('in2', 1, { fillAt: kstEnd })]]);
    const sc = buildScorecard(cards, v2, new Map(cards.map((c) => [c.id, fin(c.id)])), new Set());
    const c = sc.compare!.find((x) => x.key === 'v2')!;
    expect(c.day).toBe('2026-11-14');
    expect(c.final.n).toBe(4); expect(c.noDay.n).toBe(2); expect(c.noDay.evR).toBeCloseTo(1.5, 12);
  });
});

describe('전진 판정 · 학습 라벨 누수 막기 (2026-11-16)', () => {
  const at = Date.UTC(2026, 10, 15, 16), since = WITH_TREND_REG.since;
  const v = (id: string): VariantEvals => ({ old: shut(id, 1), closeFix: shut(id, 1) });
  it('learns only from trades before the registration whose result was known when the test started; open-then purges, the embargo is left out', () => {
    const early = Date.UTC(2026, 10, 15, 0);
    const cards = [
      card('ok', { sym: 'A', against: false, createdAt: early }),
      card('late', { sym: 'B', against: false, createdAt: early + 4 * H }), // closes after the test start → its block is purged
      card('emb', { sym: 'C', against: false, createdAt: since - H }), // 14:00 UTC: in the embargo
      card('gap', { sym: 'D', against: false, createdAt: since + 1 }), // after the registration, before the first whole block
      card('t', { sym: 'E', against: false, createdAt: at }),
    ];
    const v2 = new Map([
      ['ok', shut('ok', 2, { fillAt: early + H, exitAt: at })], ['late', shut('late', 3, { fillAt: early + 5 * H, exitAt: at + 1 })],
      ['emb', shut('emb', 2, { fillAt: since - H + 1, exitAt: since - 1 })], ['gap', shut('gap', 2, { fillAt: since + 2, exitAt: since + 3 })], ['t', shut('t', -1.05, { fillAt: at + 1, exitAt: at + H })],
    ]);
    const w = withTrendCheck(cards, v2, WITH_TREND_REG, cards);
    expect(w).toMatchObject({ testFrom: at, gap: 1, learn: { n: 1, purged: 1, embargoed: 1 } });
    expect(w.learn!.evR).toBe(2);
    expect(w.withTrend.n).toBe(1); expect(w.v2.n).toBe(1); // only the test card is judged
  });
  it('the forward check shows the test with its open trades at their last price next to the finished ones', () => {
    const cards = [card('a', { sym: 'A', against: false, createdAt: at }), card('b', { sym: 'B', against: false, createdAt: at + H }), card('c', { sym: 'C', against: true, createdAt: at + 2 * H })];
    const v2 = new Map<string, CardEval>([['a', shut('a', 2, { fillAt: at + 1 })], ['b', { ...shut('b', 0), outcome: 'open', final: false, fillAt: at + H + 1, exitAt: null, exitPx: null, realizedR: null, markPx: 96, markAt: at + 2 * H }], ['c', shut('c', -1.05, { fillAt: at + 2 * H + 1 })]]);
    const sc = buildScorecard(cards, v2, new Map(cards.map((c) => [c.id, v(c.id)])), new Set());
    const w = sc.withTrendCheck!;
    expect(w.withTrend.n).toBe(1); // finished only
    expect(w.withOpen!.withTrend).toMatchObject({ n: 2, closed: 1, open: 1 });
    expect(w.withOpen!.v2).toMatchObject({ n: 3, closed: 2, open: 1 });
    expect(w.withOpen!.withTrend.evR!).toBeLessThan(w.withTrend.evR!);
  });
});

describe('전진 판정 · 마지막 가격은 학습 쪽에 안 들어감 · 옛 기준 나란히', () => {
  const at = Date.UTC(2026, 10, 15, 16), since = WITH_TREND_REG.since;
  it('an open trade before the registration (with a last price) purges its block; its price is never learned from', () => {
    const b = Date.UTC(2026, 10, 15, 4);
    const cards = [card('o', { sym: 'O', against: false, createdAt: b }), card('k', { sym: 'K', against: false, createdAt: b + H }), card('z', { sym: 'Z', against: false, createdAt: b - 4 * H })];
    const v2 = new Map<string, CardEval>([
      ['o', { ...shut('o', 0), outcome: 'open', final: false, exitAt: null, exitPx: null, realizedR: null, markPx: 140, markAt: at }],
      ['k', shut('k', 2, { fillAt: b + 2 * H, exitAt: b + 3 * H })], ['z', shut('z', -1.05, { fillAt: b - 3 * H, exitAt: b - 2 * H })],
    ]);
    const w = withTrendCheck([cards[1]!, cards[2]!], v2, WITH_TREND_REG, cards);
    expect(w.learn).toMatchObject({ n: 1, purged: 2, open: 0 }); // o and k (same block) purged; z learned
    expect(w.learn!.evR).toBe(-1.05);
  });
  it('the old cut (from `since` itself) is shown once next to the new one, with the rule version', () => {
    const cards = [card('g', { sym: 'G', against: false, createdAt: since + 1 }), card('t', { sym: 'T', against: false, createdAt: at })];
    const v2 = new Map([['g', shut('g', 3, { fillAt: since + 2 })], ['t', shut('t', -1.05, { fillAt: at + 1 })]]);
    const w = withTrendCheck(cards, v2);
    expect(w.rule).toMatch(/^purged-4h-v1/);
    expect(w.withTrend.n).toBe(1); expect(w.asBefore!.withTrend.n).toBe(2); expect(w.gap).toBe(1);
  });
});

describe("liveSplit (2026-11-30, cut 2026-12-02)", () => {
  const cards = [card("a", { createdAt: D }), card("b", { createdAt: D + 10 * H }), card("c", { createdAt: D + 11 * H })];
  const v2 = new Map([["a", shut("a", 2)], ["b", shut("b", -1, { fillAt: D + 12 * H, exitAt: D + 13 * H })], ["c", shut("c", -1, { fillAt: D + 14 * H, exitAt: D + 15 * H })]]);
  const variants = new Map<string, VariantEvals>(cards.map((c) => [c.id, { old: v2.get(c.id)!, closeFix: v2.get(c.id)! }]));
  it("splits the v2 row at the live book start when the cap is off; absent without startedAt, every other key unchanged", () => {
    const plain = buildScorecard(cards, v2, variants, new Set(), undefined, [], {}, undefined, { from: null });
    expect(plain.liveSplit).toBeUndefined();
    const sc = buildScorecard(cards, v2, variants, new Set(), undefined, [], {}, D + 5 * H, { from: null });
    const { liveSplit, ...rest } = sc;
    expect(rest).toEqual(plain);
    expect(liveSplit).toMatchObject({ startedAt: D + 5 * H, live: { n: 2, wins: 0 }, replay: { n: 1, wins: 1 } });
    expect(Object.keys(sc).at(-1)).toBe("liveSplit");
  });
  it("when BOOK_CAP.from is set, the cut is `from`, not the book start — cards before it are retro", () => {
    const from = D + 10.5 * H; // between b and c
    const sc = buildScorecard(cards, v2, variants, new Set(), undefined, [], {}, D, { from });
    expect(sc.liveSplit).toMatchObject({ startedAt: from, live: { n: 1, wins: 0 }, replay: { n: 2, wins: 1 } });
    // a later book start still yields the cap cut
    expect(buildScorecard(cards, v2, variants, new Set(), undefined, [], {}, D + 5 * H, { from }).liveSplit!.startedAt).toBe(from);
  });
});
