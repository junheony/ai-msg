import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FrozenSetup } from '../../shared/entry-plan';
import { EXCLUDED_DAY, type CardEval, type CardInput } from '../../shared/paperbook';
import { M5_MS } from './cardEval';
import { FOUR_H_MS } from './entryPlan';
import { advanceHit, hitKey, hitSegment, hitStatus, hitTimeRow, hitTradeOf, M1_MS, newHitRec, type HitRec, type HitTrade, type M1 } from './hitTime';
import { createHitTimeService, dueHits, observeTrade } from './hitTimeService';
import { createPaperbookService } from './paperbook';
import { buildScorecard } from './scorecard';

const S = Date.UTC(2026, 10, 15, 0);
const H = 3_600_000;
// LONG at 100, stop 90 (risk 10): 1R 110, 2R 120, final target 130
const trade = (over: Partial<HitTrade> = {}): HitTrade => ({ rule: 'v2', card: 'c', sym: 'X', dir: 'LONG', fillAt: S, fillPx: 100, sl: 90, t1: 130, intrabar: false, exitAt: null, ...over });
/** 1m candles from S: each [high, low] pair, flat at 100 otherwise. */
const bars = (from: number, hl: [number, number][]): M1[] => hl.map(([h, l], i) => [from + i * M1_MS, 100, h, l, 100]);
const flat = (from: number, n: number): M1[] => bars(from, Array.from({ length: n }, () => [101, 99] as [number, number]));

describe('목표가 도달 시간 — one trade on 1m candles', () => {
  it('a 1m candle touching a target and the stop: the stop is first, that candle\'s targets are not counted', () => {
    const r = advanceHit(newHitRec(trade()), [...flat(S, 2), ...bars(S + 2 * M1_MS, [[131, 89]])], S + H);
    expect(r).toMatchObject({ end: 'stop', first: 'stop', hits: { sl: 3 } });
    expect(r.hits.t1).toBeUndefined(); expect(r.hits.r1).toBeUndefined();
    // a SHORT the same way round
    const s = advanceHit(newHitRec(trade({ dir: 'SHORT', sl: 110, t1: 70 })), bars(S, [[111, 69]]), S + H);
    expect(s).toMatchObject({ end: 'stop', first: 'stop', hits: { sl: 1 } });
  });
  it('levels in order, minutes to the end of the touching candle; the path ends at the final target', () => {
    const r = advanceHit(newHitRec(trade()), [...flat(S, 9), ...bars(S + 9 * M1_MS, [[111, 99]]), ...flat(S + 10 * M1_MS, 50), ...bars(S + 60 * M1_MS, [[135, 100]]), ...bars(S + 61 * M1_MS, [[101, 80]])], S + H * 3);
    expect(r).toMatchObject({ end: 'target', first: 'target', hits: { r1: 10, r2: 61, t1: 61 } });
    expect(r.hits.sl).toBeUndefined(); // after the target the trade is over
    expect(hitStatus(r, 'sl')).toBe('exited');
  });
  it('미도달 vs 청산 종료: an open trade\'s untouched level is "not yet", a closed one\'s "ended", a missing candle "unknown"', () => {
    const open = advanceHit(newHitRec(trade()), flat(S, 30), S + 30 * M1_MS);
    expect(open.end).toBe('open'); expect(hitStatus(open, 't1')).toBe('open'); expect(open.through).toBe(S + 30 * M1_MS);
    // the book closed it (hold limit) at S+20m: read up to there, then it is over without the target
    const exited = advanceHit(newHitRec(trade({ exitAt: S + 20 * M1_MS })), flat(S, 30), S + H);
    expect(exited).toMatchObject({ end: 'exit', through: S + 20 * M1_MS, first: null });
    expect(hitStatus(exited, 't1')).toBe('exited');
    const gap = advanceHit(newHitRec(trade()), [...flat(S, 5), ...flat(S + 7 * M1_MS, 5)], S + H);
    expect(gap).toMatchObject({ end: 'gap', through: S + 5 * M1_MS }); expect(hitStatus(gap, 't1')).toBe('unknown');
    // a candle still forming is not read
    expect(advanceHit(newHitRec(trade()), flat(S, 3), S + 2 * M1_MS + 30_000).through).toBe(S + 2 * M1_MS);
  });
  it('1m vs the book\'s 5m exit: the 1m path ends where 1m says, the book keeps its own exit (measurement only)', () => {
    // the book stopped this trade in the 5m candle S+5m..S+10m (exitAt = its close); on 1m the stop is the 2nd minute of it
    const stop = advanceHit(newHitRec(trade({ exitAt: S + 10 * M1_MS })), [...flat(S, 6), ...bars(S + 6 * M1_MS, [[101, 89]]), ...flat(S + 7 * M1_MS, 10)], S + H);
    expect(stop).toMatchObject({ end: 'stop', first: 'stop', hits: { sl: 7 }, through: S + 7 * M1_MS, exitAt: S + 10 * M1_MS });
    // a 5m candle touching both, booked as a stop by the book: on 1m the target came a minute earlier — the record says so
    const tgt = advanceHit(newHitRec(trade({ exitAt: S + 10 * M1_MS })), [...flat(S, 6), ...bars(S + 6 * M1_MS, [[131, 99], [101, 89]]), ...flat(S + 8 * M1_MS, 5)], S + H);
    expect(tgt).toMatchObject({ end: 'target', first: 'target', hits: { t1: 7 } });
    expect(tgt.hits.sl).toBeUndefined();
    expect(tgt.exitAt).toBe(S + 10 * M1_MS); // the book's exit is carried as it is, never changed here
  });
  it('a limit filled inside a 5m candle starts at the minute that held the price, and in that minute only the stop counts', () => {
    const t = trade({ intrabar: true });
    // minutes 0–1 above the limit, minute 2 touches 100 and 112 (1R not counted), minute 3 touches 111 again
    const m1 = [...bars(S, [[104, 101], [104, 101], [112, 100], [111, 100], [101, 99]]), ...flat(S + 5 * M1_MS, 3)];
    const r = advanceHit(newHitRec(t), m1, S + H);
    expect(r.startAt).toBe(S + 2 * M1_MS); expect(r.hits.r1).toBe(2);
    // not all of the fill candle in yet: wait
    expect(advanceHit(newHitRec(t), bars(S, [[104, 101]]), S + H).startAt).toBeNull();
    // the stop in the fill minute counts
    expect(advanceHit(newHitRec(t), bars(S, [[100, 89], ...flat(0, 4).map((b) => [b[2], b[3]] as [number, number])]), S + H)).toMatchObject({ end: 'stop', hits: { sl: 1 } });
  });
  it('hitTradeOf: a limit at its own price is intrabar; at the open past it, a close-type or a ①′ fill is not; no fill → none', () => {
    const c: CardInput = { id: 'a', key: 'a', sym: 'X', dir: 'LONG', triggerType: 'zone_touch', createdAt: S, signalBarClose: S, expiresAt: S + FOUR_H_MS, entry: 100, sl: 90, t1: 130 };
    const e = (o: Partial<CardEval>): CardEval => ({ id: 'a', outcome: 'open', final: false, fillAt: S, fillPx: 100, netR: 2.5, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: S, ...o });
    expect(hitTradeOf('v2', c, e({}))!.intrabar).toBe(true);
    expect(hitTradeOf('v2', c, e({ fillPx: 99 }))!.intrabar).toBe(false);
    expect(hitTradeOf('v2', { ...c, triggerType: 'close_reclaim' }, e({}))!.intrabar).toBe(false);
    expect(hitTradeOf('v2', c, e({ outcome: 'stop', final: true, exitAt: S + H, realizedR: -1 }))!.exitAt).toBe(S + H);
    expect(hitTradeOf('v2', c, e({ outcome: 'dropped', final: true }))).toBeNull();
    expect(hitTradeOf('v2', c, e({ outcome: 'waiting', fillAt: null, fillPx: null }))).toBeNull();
  });
});

describe('목표가 도달 시간 — the N-hour rate\'s denominator (trades that could be watched that long)', () => {
  const rec = (o: Partial<HitRec>): HitRec => ({ ...newHitRec(trade()), startAt: S, ...o });
  it('touched in time / ended sooner / watched long enough count; an open trade watched less, or a gap before it, does not', () => {
    const recs = [
      rec({ end: 'target', first: 'target', hits: { r1: 20, r2: 40, t1: 30 }, through: S + 30 * M1_MS }), // hit within 1h
      rec({ end: 'stop', first: 'stop', hits: { sl: 50 }, through: S + 50 * M1_MS }), // ended before 1h: known "no"
      rec({ end: 'open', through: S + 2 * H }), // watched 2h: in for 1h, out for 4h and up
      rec({ end: 'open', through: S + 5 * H, hits: { r1: 200 } }), // in for 1h and 4h
      rec({ end: 'gap', through: S + 30 * M1_MS }), // broke at 30m: out everywhere
      rec({ end: 'target', first: 'target', hits: { t1: 600 }, through: S + 10 * H }), // hit at 10h: "no" for 1h and 4h, "yes" from 12h
    ];
    const g = hitSegment(recs, false);
    expect(g.within.t1.map((w) => [w.hours, w.n, w.hit])).toEqual([[1, 5, 1], [4, 4, 1], [12, 3, 2], [24, 3, 2]]);
    expect(g.within.t1[0]!.rate).toBeCloseTo(0.2, 9);
    expect(g.levels.t1).toMatchObject({ n: 6, hit: 2, median: 315 });
    expect(g.levels.r1.p75).toBeCloseTo(155, 9); // 20, 200 → 20 + 0.75 × 180
    expect([g.targetFirst, g.stopFirst, g.neither]).toEqual([2, 1, 3]);
    expect(g.ends).toEqual({ target: 2, stop: 1, exit: 0, gap: 1, open: 2 });
    expect(g.within.t1.map((w) => w.left)).toEqual([1, 2, 3, 3]); // n + left = measured in every window
    for (const w of g.within.t1) expect(w.n + w.left).toBe(g.measured);
    // finished only: the paths still being read are left out, but still in `n`
    const f = hitSegment(recs, true);
    expect([f.n, f.measured]).toEqual([6, 4]);
    // no 1m record yet: in `n`, not measured
    expect(hitSegment([undefined, recs[0]], false)).toMatchObject({ n: 2, measured: 1 });
  });
});

describe('목표가 도달 시간 — the scorecard row, the same trades as the compare row', () => {
  const card = (id: string, fillAt: number, triggerType: CardInput['triggerType'] = 'zone_touch'): CardInput => ({ id, key: id, sym: id, dir: 'LONG', triggerType, createdAt: fillAt - H, signalBarClose: fillAt - H, expiresAt: fillAt + FOUR_H_MS, entry: 100, sl: 90, t1: 130 });
  const ev = (id: string, fillAt: number, open = false): CardEval => (open
    ? { id, outcome: 'open', final: false, fillAt, fillPx: 99, netR: 2.5, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: fillAt, markPx: 101, markAt: fillAt + H }
    : { id, outcome: 'target', final: true, fillAt, fillPx: 99, netR: 2.5, exitAt: fillAt + H, exitPx: 130, realizedR: 2.9, costR: 0.05, fundingR: 0, through: fillAt + H });
  // 2026-11-14 00:00 KST = 11-13 15:00 UTC: in the day; one second before = 11-13 KST
  const DAY0 = Date.UTC(2026, 10, 13, 15, 0);
  const cards = [card('a', DAY0), card('b', DAY0 - 1000), card('c', S), card('d', S + H), card('e', S + 2 * H, 'close_reclaim')];
  const v2 = new Map<string, CardEval>([['a', ev('a', DAY0)], ['b', ev('b', DAY0 - 1000)], ['c', ev('c', S)], ['d', ev('d', S + H, true)], ['e', ev('e', S + 2 * H)]]);
  const variants = new Map(cards.map((c) => [c.id, { old: v2.get(c.id)!, closeFix: v2.get(c.id)!, ...(c.triggerType !== 'zone_touch' ? { retest: v2.get(c.id)!, nextOpen: v2.get(c.id)! } : {}) }]));
  const hits = new Map<string, HitRec>();
  for (const c of cards) {
    const t = hitTradeOf('v2', c, v2.get(c.id))!;
    hits.set(hitKey('v2', c.id), { ...newHitRec(t), startAt: t.fillAt, end: c.id === 'd' ? 'open' : 'target', first: c.id === 'd' ? null : 'target', hits: c.id === 'd' ? {} : { r1: 10, r2: 20, t1: 30 }, through: t.fillAt + 2 * H });
    if (c.triggerType !== 'zone_touch') hits.set(hitKey('nextOpen', c.id), { ...hits.get(hitKey('v2', c.id))!, rule: 'nextOpen' });
  }
  it('finished = the ① row\'s trades, with open = the 미확정 포함 count\'s, the day left out by KST fill time', () => {
    const sc = buildScorecard(cards, v2, variants, new Set(), hits);
    const row = sc.hitTime!.find((r) => r.key === 'v2')!, cmp = sc.compare!.find((r) => r.key === 'v2')!;
    expect(row.final.n).toBe(cmp.final.n);
    expect(row.withOpen.n).toBe(cmp.withOpen.n + cmp.withOpen.unmarked);
    expect(row.noDay.n).toBe(cmp.noDay.n);
    expect([row.final.n, row.withOpen.n, row.noDay.n]).toEqual([4, 5, 3]);
    expect(EXCLUDED_DAY).toBe('2026-11-14');
    // b (23:59:59 on 11-13 KST) stays, a (00:00 on 11-14 KST) goes
    const noA = hitTimeRow('v2', cards.filter((c) => c.id !== 'd').map((c) => ({ c, e: v2.get(c.id)! })), [], hits, 0);
    expect(noA.noDay.n).toBe(3);
    const onlyB = hitTimeRow('v2', [{ c: cards[1]!, e: v2.get('b')! }], [], hits, 0), onlyA = hitTimeRow('v2', [{ c: cards[0]!, e: v2.get('a')! }], [], hits, 0);
    expect([onlyB.noDay.n, onlyA.noDay.n]).toEqual([1, 0]);
    // ①′: a limit card reads ①'s record, a close card its own
    expect(sc.hitTime!.find((r) => r.key === 'nextOpen')!.final.measured).toBe(4);
  });
  it('a record of another fill (the eval moved) is not used; the open trade counts with what was read so far', () => {
    const moved = new Map(hits); moved.set(hitKey('v2', 'c'), { ...hits.get(hitKey('v2', 'c'))!, fillPx: 98 });
    const row = buildScorecard(cards, v2, variants, new Set(), moved).hitTime!.find((r) => r.key === 'v2')!;
    expect(row.final.measured).toBe(3);
    expect(row.withOpen.measured).toBe(4); // a, b, e + the open d
  });
  it('장부 v2 결과 불변: the rows, the compare block and the forward check are the same with or without the 1m records', () => {
    const { hitTime: _h, ...withHits } = buildScorecard(cards, v2, variants, new Set(), hits);
    expect(withHits).toEqual(buildScorecard(cards, v2, variants, new Set()));
    expect(buildScorecard(cards, v2, variants, new Set()).hitTime).toBeUndefined();
  });
});

describe('목표가 도달 시간 — the 1m reader', () => {
  it('observeTrade: a closed trade gets its exit; read past the exit or a moved fill starts over', () => {
    const recs = new Map<string, HitRec>();
    expect(observeTrade(recs, trade())).toBe(true);
    expect(observeTrade(recs, trade())).toBe(false);
    recs.set('v2:c', { ...recs.get('v2:c')!, startAt: S, through: S + 30 * M1_MS });
    observeTrade(recs, trade({ exitAt: S + 40 * M1_MS }));
    expect(recs.get('v2:c')).toMatchObject({ exitAt: S + 40 * M1_MS, through: S + 30 * M1_MS, end: 'open' });
    recs.set('v2:c', { ...recs.get('v2:c')!, exitAt: null });
    observeTrade(recs, trade({ exitAt: S + 20 * M1_MS }));
    expect(recs.get('v2:c')).toMatchObject({ exitAt: S + 20 * M1_MS, through: S, startAt: S });
    observeTrade(recs, trade({ fillPx: 101 }));
    expect(recs.get('v2:c')!.fillPx).toBe(101);
  });
  it('dueHits: open paths with candles left, the least watched first; a caught-up open trade waits 5 minutes', () => {
    const recs = new Map<string, HitRec>([
      ['v2:a', { ...newHitRec(trade({ card: 'a' })), through: S + 10 * H }],
      ['v2:b', { ...newHitRec(trade({ card: 'b' })), through: S + H }],
      ['v2:c', { ...newHitRec(trade({ card: 'c' })), end: 'stop' }],
      ['v2:d', { ...newHitRec(trade({ card: 'd', exitAt: S + H })), through: S + H }],
    ]);
    expect(dueHits(recs, new Map(), S + 20 * H).map((r) => r.card)).toEqual(['b', 'a']);
    const t = S + 10 * H + 2 * M1_MS;
    expect(dueHits(recs, new Map([['v2:a', t - M1_MS]]), t).map((r) => r.card)).toEqual(['b']);
  });
  it('reads 1m klines from where each path stopped, writes only its own file, and the book\'s files are the same with or without it', async () => {
    const T0 = Date.UTC(2026, 10, 14, 0);
    const frozen = (at: number): FrozenSetup => ({ key: 'X:LONG:S100', sym: 'X', dir: 'LONG', tf: '4h', triggerType: 'zone_touch', createdAt: at, signalBarClose: Math.floor(at / FOUR_H_MS) * FOUR_H_MS, expiresAt: Math.floor(at / FOUR_H_MS) * FOUR_H_MS + 6 * FOUR_H_MS, entry: 100, sl: 95, t1: 115, t2: null, status: 'pending' } as unknown as FrozenSetup);
    let t = T0 + 4 * H;
    // 5m: flat 105, the S+1h candle dips to 99 (the fill); 1m: the same, then 111 at S+2h (2R) — the trade stays open
    const k5 = (from: number) => Array.from({ length: Math.min(1500, Math.floor((t - from) / M5_MS)) }, (_, i) => { const o = from + i * M5_MS; return [o, '105', o === T0 + 2 * H ? '111' : '105', o === T0 + H ? '99' : '105', '105']; });
    const k1 = (from: number, limit: number) => Array.from({ length: Math.min(limit, Math.floor((t - from) / M1_MS)) }, (_, i) => { const o = from + i * M1_MS; return [o, '105', o === T0 + 2 * H ? '111' : '105', o === T0 + H + 2 * M1_MS ? '99' : '105', '105']; });
    const urls: string[] = [];
    const fetchJson = async (u: string) => {
      urls.push(u); const q = new URL(u);
      if (!q.pathname.endsWith('klines')) return [];
      const from = Number(q.searchParams.get('startTime'));
      return q.searchParams.get('interval') === '1m' ? k1(from, Number(q.searchParams.get('limit'))) : k5(from);
    };
    const run = async (withHit: boolean) => {
      const root = await mkdtemp(path.join(tmpdir(), 'hit-')), bookDir = path.join(root, 'book'), hitDir = path.join(root, 'hit');
      t = T0 + 4 * H;
      const hitTime = withHit ? createHitTimeService({ dir: hitDir, fetchJson, now: () => t }) : undefined;
      const svc = createPaperbookService({ dir: bookDir, fetchJson, cards: async () => [frozen(T0 + 30 * 60_000)], now: () => t, ...(hitTime ? { hitTime } : {}) });
      await svc.tick(); await hitTime?.tick(); await svc.tick();
      const snap = await svc.snapshot();
      const files = Object.fromEntries(await Promise.all(['evals.json', 'live.json', 'replay.json', 'trade-events.jsonl', 'variants.json'].map(async (n) => [n, await readFile(path.join(bookDir, n), 'utf8')])));
      return { snap, files, root, hitTime };
    };
    const a = await run(false);
    urls.length = 0;
    const b = await run(true);
    expect(b.files).toEqual(a.files); // 장부 v2 결과 불변
    expect(b.snap.replay).toEqual(a.snap.replay);
    expect(await readdir(path.join(b.root, 'hit'))).toEqual(['hit-times.json']);
    const one = urls.filter((u) => u.includes('interval=1m'));
    expect(one).toHaveLength(1);
    expect(one[0]).toBe(`https://fapi.binance.com/fapi/v1/klines?symbol=XUSDT&interval=1m&startTime=${T0 + H}&limit=1000`);
    const rec = b.hitTime!.recs().get('v2:X:LONG:S100@' + (T0 + 30 * 60_000))!;
    // 1R = 105 (risk 5): the minute after the fill minute; 2R = 110: the 111 at S+2h
    expect(rec).toMatchObject({ startAt: T0 + H + 2 * M1_MS, end: 'open', hits: { r1: 2, r2: 59 } });
    const row = b.snap.scorecard!.hitTime!.find((r) => r.key === 'v2')!;
    expect(row.withOpen).toMatchObject({ n: 1, measured: 1 });
    expect(a.snap.scorecard!.hitTime).toBeUndefined();
  });
});
