import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FrozenSetup } from '../../shared/entry-plan';
import type { CardEval, CardInput } from '../../shared/paperbook';
import { M5_MS } from './cardEval';
import { FOUR_H_MS } from './entryPlan';
import { bookEvents, cardId, createPaperbookService, kstDay, simulateBook } from './paperbook';

const D = Date.UTC(2026, 10, 14, 1); // 10:00 KST
const H = 3_600_000;
const card = (id: string, at: number): CardInput => ({ id, key: id, sym: 'X', dir: 'LONG', triggerType: 'zone_touch', createdAt: at, signalBarClose: at, expiresAt: at + 6 * FOUR_H_MS, entry: 100, sl: 95, t1: 115 });
const closed = (id: string, fillAt: number, exitAt: number, r: number): CardEval => ({ id, outcome: r > 0 ? 'target' : 'stop', final: true, fillAt, fillPx: 100, netR: 2.5, exitAt, exitPx: r > 0 ? 115 : 95, realizedR: r, costR: 0.03, fundingR: 0, through: exitAt });

function book(spec: [string, number, number, number][]) {
  const cards = spec.map(([id, f]) => card(id, f - 60_000));
  const evals = new Map(spec.map(([id, f, x, r]) => [id, closed(id, f, x, r)] as const));
  return simulateBook(cards, evals, D + 20 * H);
}

describe('모의장부 v2 — the book', () => {
  it('risks 1% of the book per trade and compounds', () => {
    const v = book([['a', D, D + H, 2], ['b', D + 2 * H, D + 3 * H, -1]]);
    const a = v.trades.find((t) => t.id === 'a')!, b = v.trades.find((t) => t.id === 'b')!;
    expect(a.riskUsd).toBe(100); expect(a.pnlUsd).toBe(200);
    expect(b.riskUsd).toBeCloseTo(102, 9); expect(b.pnlUsd).toBeCloseTo(-102, 9);
    expect(v.equity).toBeCloseTo(10_098, 9);
    expect(v.score).toMatchObject({ closed: 2, wins: 1, losses: 1, winRate: 0.5, avgR: 0.5 });
    expect(v.score.maxDdUsd).toBeCloseTo(102, 9);
  });
  it('3 losses in a row stop the day: later entries that day are skipped, the next day trades again', () => {
    const v = book([['a', D, D + H, -1], ['b', D + H, D + 2 * H, -0.5], ['c', D + 2 * H, D + 3 * H, -0.2], ['d', D + 4 * H, D + 5 * H, 3], ['e', D + 24 * H, D + 25 * H, 2]]);
    expect(v.halts).toEqual([{ day: kstDay(D), at: D + 3 * H, reason: 'loss_streak' }]);
    expect(v.trades.find((t) => t.id === 'd')).toMatchObject({ status: 'skipped', skipReason: 'loss_streak', riskUsd: 0 });
    expect(v.trades.find((t) => t.id === 'e')!.status).toBe('closed');
    expect(v.score.skipped).toBe(1);
  });
  it('−3% on the day stops it before 3 losses', () => {
    const v = book([['a', D, D + H, -1.6], ['b', D + H, D + 2 * H, -1.5], ['c', D + 3 * H, D + 4 * H, 2]]);
    expect(v.halts[0]!.reason).toBe('day_loss');
    expect(v.trades.find((t) => t.id === 'c')!.status).toBe('skipped');
  });
  it('a trade opened before the halt runs on; a win resets the streak', () => {
    const v = book([['a', D, D + H, -1], ['b', D + H, D + 2 * H, 1], ['c', D + 2 * H, D + 3 * H, -1], ['d', D + 3 * H, D + 4 * H, -1]]);
    expect(v.halts).toHaveLength(0);
  });
  it('exits come before entries at the same instant; the event lines say each step once', () => {
    const v = book([['a', D, D + H, -1], ['b', D + H, D + 2 * H, -1], ['c', D + 2 * H, D + 3 * H, -1], ['d', D + 3 * H, D + 4 * H, 1]]);
    const ev = bookEvents(v);
    expect(ev.map((e) => e.kind)).toEqual(['entry', 'exit', 'entry', 'exit', 'entry', 'exit', 'halt', 'skip']);
    expect(new Set(ev.map((e) => e.id)).size).toBe(ev.length);
  });
  it('one position per coin and direction: the same zone frozen twice is one trade, not two', () => {
    const cards = [card('a', D), card('b', D + 60_000)];
    const evals = new Map([['a', closed('a', D + H, D + 3 * H, -1)], ['b', closed('b', D + H, D + 3 * H, -1)]]);
    const v = simulateBook(cards, evals, D + 5 * H);
    expect(v.trades).toHaveLength(1); expect(v.cards.dup).toBe(1); expect(v.score.closed).toBe(1);
    // after the first closes, the same side can trade again
    const w = simulateBook(cards, new Map([['a', closed('a', D + H, D + 2 * H, -1)], ['b', closed('b', D + 2 * H, D + 3 * H, 1)]]), D + 5 * H);
    expect(w.trades).toHaveLength(2); expect(w.cards.dup).toBe(0);
  });
  it('dropped / no-fill / invalidated cards never trade but are counted', () => {
    const cards = [card('a', D), card('b', D), card('c', D), card('d', D)];
    const base = { final: true, fillAt: null, fillPx: null, netR: null, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: 0 };
    const evals = new Map<string, CardEval>([['a', { ...base, id: 'a', outcome: 'dropped', fillAt: D, fillPx: 100, netR: 1.8 }], ['b', { ...base, id: 'b', outcome: 'no_fill' }], ['c', { ...base, id: 'c', outcome: 'invalidated' }]]);
    const v = simulateBook(cards, evals, D);
    expect(v.trades).toHaveLength(0);
    expect(v.cards).toEqual({ total: 4, evaluated: 3, waiting: 0, dropped: 1, noFill: 1, invalidated: 1, dup: 0 }); // d not checked yet
  });
});

describe('모의장부 v2 — the service', () => {
  const S = Date.UTC(2026, 10, 14, 0);
  const frozen = (at: number, entry = 100): FrozenSetup => ({ key: `X:LONG:S${entry}`, sym: 'X', dir: 'LONG', tf: '4h', triggerType: 'zone_touch', createdAt: at, signalBarClose: Math.floor(at / FOUR_H_MS) * FOUR_H_MS, expiresAt: Math.floor(at / FOUR_H_MS) * FOUR_H_MS + 6 * FOUR_H_MS, entry, sl: 95, t1: 115, t2: null, status: 'pending' } as unknown as FrozenSetup);
  it('splits live (made after the book started) from replay, writes only its own folder, and calls only public GETs', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    let t = S + 2 * H;
    const urls: string[] = [];
    // candles: 105 flat, the candle at S+1h touches 99 (a fill for a card made before it)
    const kl = (from: number) => Array.from({ length: Math.min(1500, Math.floor((t - from) / M5_MS)) }, (_, i) => { const o = from + i * M5_MS; return [o, '105', o === S + H ? '105' : '105', o === S + H ? '99' : '105', '105']; });
    const fetchJson = async (u: string) => { urls.push(u); const q = new URL(u); return q.pathname.endsWith('klines') ? kl(Number(q.searchParams.get('startTime'))) : []; };
    const old = frozen(S + 30 * 60_000), neu = frozen(S + 3 * H, 101);
    let list = [old];
    const svc = createPaperbookService({ dir, fetchJson, cards: async () => list, now: () => t });
    await svc.tick(); // book starts at S+2h: `old` is replay
    t = S + 4 * H; list = [old, neu];
    await svc.tick();
    const snap = await svc.snapshot();
    expect(snap.paper_only).toBe(true);
    expect(snap.startedAt).toBe(S + 2 * H);
    expect(snap.replay.cards.total).toBe(1); expect(snap.live.cards.total).toBe(1);
    expect(snap.replay.trades.map((x) => x.id)).toEqual([cardId(old)]);
    expect(snap.live.trades).toHaveLength(0); // never mixed
    expect(svc.auditOf(old)).toMatchObject({ outcome: 'open', fillPx: 100, pass: true, backfill: false });
    expect(urls.every((u) => u.startsWith('https://fapi.binance.com/fapi/v1/'))).toBe(true);
    expect((await readdir(dir)).sort()).toEqual(['book.json', 'cards.json', 'evals.json', 'live.json', 'replay.json']);
    expect(JSON.parse(await readFile(path.join(dir, 'book.json'), 'utf8'))).toEqual({ v: 1, startedAt: S + 2 * H });
  });
});
