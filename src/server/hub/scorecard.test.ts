import { describe, expect, it } from 'vitest';
import type { CardEval, CardInput } from '../../shared/paperbook';
import { buildScorecard, catchUpNotice, scoreRow, type VariantEvals } from './scorecard';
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
    expect(sc.rows.map((r) => r.key)).toEqual(['before', 'noFlag', 'closeFix', 'v2', 'retest', 'zoneOnly']);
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
