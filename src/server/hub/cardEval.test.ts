import { describe, expect, it } from 'vitest';
import type { CardInput } from '../../shared/paperbook';
import { netRv2 } from '../../shared/paperbook';
import { evaluateCard, holdEnd, M5_MS, realized, RULES_NEXT_OPEN, RULES_RETEST, RULES_V2, type M5 } from './cardEval';
import { FOUR_H_MS } from './entryPlan';

const S = Date.UTC(2026, 10, 14, 0); // a 4H boundary: the signal bar's close
const card = (over: Partial<CardInput> = {}): CardInput => ({ id: 'c', key: 'k', sym: 'X', dir: 'LONG', triggerType: 'zone_touch', createdAt: S + 30 * 60_000, signalBarClose: S, expiresAt: S + 6 * FOUR_H_MS, entry: 100, sl: 95, t1: 115, ...over });
/** Flat 5m candles from `from` for `n` candles at `px`, with `set` overriding the candle at an index. */
const flat = (from: number, n: number, px: number, set: Record<number, Partial<{ o: number; h: number; l: number; c: number }>> = {}): M5[] =>
  Array.from({ length: n }, (_, i) => { const s = set[i] ?? {}; return [from + i * M5_MS, s.o ?? px, s.h ?? px, s.l ?? px, s.c ?? px] as M5; });

describe('card re-check (모의장부 v2)', () => {
  it('a limit never fills on candles from before the card existed (the 23 backfilled cards)', () => {
    // the candle at S..S+5m touches 100, but the card was made at S+30m
    const m5 = flat(S, 6 * 48 + 1, 105, { 0: { l: 99 } });
    const e = evaluateCard(card(), m5, S + 7 * FOUR_H_MS);
    expect(e.fillAt).toBeNull(); expect(e.outcome).toBe('no_fill'); expect(e.final).toBe(true);
  });
  it('a limit fills on a candle opened after creation, at the limit or a better open', () => {
    const m5 = flat(S, 20, 105, { 7: { l: 99.5 }, });
    expect(evaluateCard(card(), m5, S + 2 * 3_600_000)).toMatchObject({ outcome: 'open', fillAt: S + 7 * M5_MS, fillPx: 100 });
    const gap = flat(S, 20, 105, { 7: { o: 98, h: 98, l: 97, c: 98 } });
    expect(evaluateCard(card(), gap, S + 2 * 3_600_000)).toMatchObject({ outcome: 'open', fillPx: 98 });
  });
  it('on the fill candle a limit can be stopped but cannot reach the target', () => {
    const stop = flat(S, 20, 105, { 7: { l: 94 } });
    expect(evaluateCard(card(), stop, S + 2 * 3_600_000)).toMatchObject({ outcome: 'stop', exitPx: 95, final: true });
    const both = flat(S, 20, 105, { 7: { l: 99, h: 120 } });
    expect(evaluateCard(card(), both, S + 2 * 3_600_000).outcome).toBe('open');
    const next = flat(S, 20, 105, { 7: { l: 99 }, 8: { h: 116 } });
    expect(evaluateCard(card(), next, S + 2 * 3_600_000)).toMatchObject({ outcome: 'target', exitPx: 115 });
  });
  it('a close-type card fills at the close of the 4H bar that confirmed it; its net R comes from there (AKE: 1.8 < 2 → dropped)', () => {
    // AKE-like: frozen entry 0.0062879, the trigger 4H bar closed at 0.010381
    const c = card({ triggerType: 'close_reclaim', entry: 0.0062879, sl: 0.0055, t1: 0.0125, createdAt: S + 60_000 });
    const m5 = flat(S, 60, 0.0060, { 47: { h: 0.0105, c: 0.010381 } }); // 48 candles = one 4H bar, closing at 0.010381
    const e = evaluateCard(c, m5, S + 2 * FOUR_H_MS);
    expect(e.fillPx).toBe(0.010381); expect(e.fillAt).toBe(S + FOUR_H_MS);
    expect(e.netR).toBeCloseTo(netRv2('LONG', 0.010381, 0.0055, 0.0125)!, 9);
    expect(e.netR!).toBeLessThan(2); expect(e.outcome).toBe('dropped'); expect(e.final).toBe(true);
    // the same card frozen at the zone price would have shown a big R
    expect(netRv2('LONG', 0.0062879, 0.0055, 0.0125)!).toBeGreaterThan(7);
  });
  it('a close-type card with net R ≥ 2 from its close trades, and starts on the next candle', () => {
    const c = card({ triggerType: 'close_reclaim', entry: 100, sl: 95, t1: 130 });
    const m5 = flat(S, 60, 99, { 47: { c: 101 }, 48: { h: 131, l: 100 } });
    expect(evaluateCard(c, m5, S + 5 * FOUR_H_MS)).toMatchObject({ fillPx: 101, outcome: 'target', exitPx: 130 });
  });
  it('a 4H close past the stop before a fill invalidates', () => {
    const c = card({ triggerType: 'close_reclaim' });
    expect(evaluateCard(c, flat(S, 48, 94), S + 2 * FOUR_H_MS).outcome).toBe('invalidated');
  });
  it('a trade still open at the hold limit closes at that candle\'s close (timeout)', () => {
    const c = card();
    const n = (holdEnd(c) - S) / M5_MS;
    const m5 = flat(S, n + 5, 103, { 7: { l: 100 } });
    const e = evaluateCard(c, m5, holdEnd(c) + FOUR_H_MS);
    expect(e).toMatchObject({ outcome: 'timeout', exitAt: holdEnd(c), exitPx: 103, final: true });
  });
  it('realized R: move − fee + slippage both legs + funding (a long pays a positive rate)', () => {
    const r0 = realized('LONG', 100, 95, 115, 0, 10, []);
    expect(r0.realizedR).toBeCloseTo(3 - (215 * 0.0008) / 5, 9);
    const r1 = realized('LONG', 100, 95, 115, 0, 10, [{ t: 5, rate: 0.001 }, { t: 20, rate: 0.5 }]);
    expect(r1.fundingR).toBeCloseTo(-0.02, 9); // only the settlement inside (fill, exit]
    expect(realized('SHORT', 100, 105, 85, 0, 10, [{ t: 5, rate: 0.001 }]).fundingR).toBeCloseTo(0.02, 9);
  });
  it('without candles past the expiry the card stays waiting, not no_fill', () => {
    const e = evaluateCard(card(), flat(S, 20, 105), S + 7 * FOUR_H_MS);
    expect(e.outcome).toBe('waiting'); expect(e.final).toBe(false);
  });
  it('a fill at or past the stop has no R and is dropped', () => {
    expect(netRv2('LONG', 95, 95, 115)).toBeNull();
    expect(netRv2('SHORT', 106, 105, 85)).toBeNull();
    // a limit that opens below its stop: filled at the open, past the stop → no trade
    expect(evaluateCard(card(), flat(S, 20, 105, { 7: { o: 94, h: 94, l: 93, c: 94 } }), S + 2 * 3_600_000).outcome).toBe('dropped');
  });
});

describe('종가형 ② 다음 봉 지정가 (RULES_RETEST)', () => {
  const c = card({ triggerType: 'close_reclaim', entry: 100, sl: 95, t1: 130, createdAt: S + 60_000 });
  it('after the confirming close, a limit at the zone fills on the next 4H bar, at the zone price', () => {
    const m5 = flat(S, 200, 102, { 47: { c: 103 }, 60: { l: 99.8 }, 70: { h: 131 } });
    expect(evaluateCard(c, m5, S + 5 * FOUR_H_MS, [], RULES_RETEST)).toMatchObject({ fillPx: 100, fillAt: S + 12 * M5_MS + FOUR_H_MS, outcome: 'target' });
    expect(evaluateCard(c, m5, S + 5 * FOUR_H_MS, [], RULES_V2)).toMatchObject({ fillPx: 103 });
  });
  it('no touch in the next 4H bar → no_fill, even if price comes back later', () => {
    const m5 = flat(S, 200, 102, { 47: { c: 103 }, 100: { l: 99 } });
    expect(evaluateCard(c, m5, S + 5 * FOUR_H_MS, [], RULES_RETEST)).toMatchObject({ outcome: 'no_fill', final: true, fillAt: null });
  });
  it('the retest bar can stop it on the fill candle', () => {
    const m5 = flat(S, 200, 102, { 47: { c: 103 }, 60: { l: 94 } });
    expect(evaluateCard(c, m5, S + 5 * FOUR_H_MS, [], RULES_RETEST)).toMatchObject({ outcome: 'stop', fillPx: 100, exitPx: 95 });
  });
  it('the retest bar not over yet → still waiting, not final', () => {
    const m5 = flat(S, 60, 102, { 47: { c: 103 } });
    expect(evaluateCard(c, m5, S + FOUR_H_MS + 60 * 60_000, [], RULES_RETEST).final).toBe(false);
  });
  it('a limit card is the same under both rules', () => {
    const m5 = flat(S, 200, 105, { 7: { l: 99.5 }, 30: { h: 116 } });
    expect(evaluateCard(card(), m5, S + 5 * FOUR_H_MS, [], RULES_RETEST)).toEqual(evaluateCard(card(), m5, S + 5 * FOUR_H_MS, [], RULES_V2));
  });
});

describe('측정 줄 ①′ · 확인 직후 첫 5분봉 시가 체결 (2026-11-16)', () => {
  const c = card({ triggerType: 'close_reclaim', entry: 100, sl: 95, t1: 130, createdAt: S + 60_000 });
  // the first 4H bar closes at 101 (confirms), the next 5m candle opens at 102
  const bars = (set: Record<number, Partial<{ o: number; h: number; l: number; c: number }>> = {}) => flat(S, 120, 101, { 47: { c: 101 }, 48: { o: 102, h: 102, l: 101.5, c: 102 }, ...set });
  it('fills at the open of the first 5m candle after the confirming close; ① (the book) keeps the close', () => {
    const t = S + 2 * FOUR_H_MS;
    expect(evaluateCard(c, bars(), t)).toMatchObject({ outcome: 'open', fillAt: S + FOUR_H_MS, fillPx: 101 });
    const e = evaluateCard(c, bars(), t, [], RULES_NEXT_OPEN);
    expect(e).toMatchObject({ outcome: 'open', fillAt: S + FOUR_H_MS, fillPx: 102 });
    expect(e.netR).toBeCloseTo(netRv2('LONG', 102, 95, 130)!, 12);
  });
  it('the gate reads the next open: a gap that leaves net R under 2 is dropped (not traded) though ① trades it', () => {
    const gap = bars({ 48: { o: 115, h: 115, l: 114, c: 115 } });
    expect(evaluateCard(c, gap, S + 2 * FOUR_H_MS).outcome).toBe('open');
    expect(evaluateCard(c, gap, S + 2 * FOUR_H_MS, [], RULES_NEXT_OPEN)).toMatchObject({ outcome: 'dropped', fillPx: 115, final: true });
  });
  it('that candle can stop it but not reach the target (as a limit fill); later candles can', () => {
    expect(evaluateCard(c, bars({ 48: { o: 102, h: 102, l: 94, c: 96 } }), S + 2 * FOUR_H_MS, [], RULES_NEXT_OPEN)).toMatchObject({ outcome: 'stop', exitPx: 95 });
    expect(evaluateCard(c, bars({ 48: { o: 102, h: 131, l: 101, c: 102 } }), S + 2 * FOUR_H_MS, [], RULES_NEXT_OPEN).outcome).toBe('open');
    expect(evaluateCard(c, bars({ 49: { h: 131 } }), S + 2 * FOUR_H_MS, [], RULES_NEXT_OPEN)).toMatchObject({ outcome: 'target', exitPx: 130 });
  });
  it('with no candle after the close yet it is still waiting, not filled', () => {
    expect(evaluateCard(c, bars().slice(0, 48), S + FOUR_H_MS, [], RULES_NEXT_OPEN)).toMatchObject({ outcome: 'waiting', fillAt: null });
  });
  it('a limit card is the same under ①′ as under the book', () => {
    const m5 = flat(S, 20, 105, { 7: { l: 99.5 } });
    expect(evaluateCard(card(), m5, S + 2 * 3_600_000, [], RULES_NEXT_OPEN)).toEqual(evaluateCard(card(), m5, S + 2 * 3_600_000));
  });
});

describe('미확정 거래의 마지막 가격 (검열 편향, 2026-11-16)', () => {
  it('a trade still open carries the last candle\'s close and when it closed; a closed one does not', () => {
    const m5 = flat(S, 20, 105, { 7: { l: 99.5 }, 19: { c: 103 } });
    expect(evaluateCard(card(), m5, S + 2 * 3_600_000)).toMatchObject({ outcome: 'open', markPx: 103, markAt: S + 20 * M5_MS });
    const shut = evaluateCard(card(), flat(S, 20, 105, { 7: { l: 99 }, 8: { h: 116 } }), S + 2 * 3_600_000);
    expect(shut.outcome).toBe('target'); expect(shut.markPx).toBeUndefined();
  });
  it('no mark before any candle after the fill (a close fill on the last candle so far)', () => {
    const c = card({ triggerType: 'close_reclaim', createdAt: S + 60_000 });
    const e = evaluateCard(c, flat(S, 48, 101), S + FOUR_H_MS);
    expect(e).toMatchObject({ outcome: 'open', fillAt: S + FOUR_H_MS }); expect(e.markPx).toBeUndefined();
  });
});
