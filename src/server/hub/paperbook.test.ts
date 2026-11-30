import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FrozenSetup } from '../../shared/entry-plan';
import type { CardEval, CardInput } from '../../shared/paperbook';
import { M5_MS } from './cardEval';
import { FOUR_H_MS } from './entryPlan';
import { writeFile } from 'node:fs/promises';
import { bookEvents, cardFlags, cardId, cardOf, CATCHUP_PER_TICK, createPaperbookService, HALT_FILE, HALT_LOG_FILE, haltWindows, kstDay, markOpen, parseHalt, simulateBook, twinOf } from './paperbook';
import { parseEvents } from './tradeLog';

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
    expect((await readdir(dir)).sort()).toEqual(['book.json', 'cards.json', 'evals.json', 'flags.jsonl', 'live.json', 'replay.json', 'trade-events.jsonl', 'variants.json']);
    // `neu` (made at S+3h) would have filled on the S+1h candle under the old rules: flagged, not traded
    expect((await readFile(path.join(dir, 'flags.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l))).toMatchObject([{ flag: 'before_card_fill', card: cardId(neu), at: S + H, px: 101 }]);
    expect(JSON.parse(await readFile(path.join(dir, 'book.json'), 'utf8'))).toEqual({ v: 1, startedAt: S + 2 * H });
  });

  it('the record: every step goes to trade-events.jsonl once, lines are only appended, and the book is rebuilt from that file', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    let t = S + 2 * H;
    // 105 flat; a candle opened at S+3h touches 99 (fill at 100), one at S+5h reaches 116 (target 115)
    const kl = (from: number) => Array.from({ length: Math.min(1500, Math.floor((t - from) / M5_MS)) }, (_, i) => { const o = from + i * M5_MS; return [o, '105', o === S + 5 * H ? '116' : '105', o === S + 3 * H ? '99' : '105', '105']; });
    const fetchJson = async (u: string) => (new URL(u).pathname.endsWith('klines') ? kl(Number(new URL(u).searchParams.get('startTime'))) : []);
    const c = frozen(S + 2 * H + 60_000);
    const svc = createPaperbookService({ dir, fetchJson, cards: async () => [c], now: () => t });
    await svc.tick();
    t = S + 4 * H; await svc.tick();
    const file = path.join(dir, 'trade-events.jsonl');
    const first = await readFile(file, 'utf8');
    expect(parseEvents(first).map((e) => e.stage)).toEqual(['card', 'fill']);
    t = S + 6 * H; await svc.tick(); await svc.tick();
    const text = await readFile(file, 'utf8');
    expect(text.startsWith(first)).toBe(true); // appended, never rewritten
    const ev = parseEvents(text);
    expect(ev.map((e) => e.stage)).toEqual(['card', 'fill', 'exit', 'score']);
    expect(new Set(ev.map((e) => e.id)).size).toBe(ev.length);
    const [card, fill, exit, score] = ev;
    expect(card).toMatchObject({ book: 'live', at: c.createdAt, px: 100, sl: 95, t1: 115, fee: 0.0005, slip: 0.0003 });
    expect(fill).toMatchObject({ at: S + 3 * H, px: 100 });
    expect(fill!.costR).toBeCloseTo((100 * 0.0008) / 5, 12);
    expect(exit).toMatchObject({ at: S + 5 * H + M5_MS, px: 115, reason: 'target', moveR: 3 });
    expect(exit!.costR).toBeCloseTo((115 * 0.0008) / 5, 12);
    expect(score!.r).toBeCloseTo(3 - (215 * 0.0008) / 5, 12);
    expect(score!.costR! ).toBeCloseTo(fill!.costR! + exit!.costR!, 12);
    for (const e of ev) { expect(Number.isFinite(e.at)).toBe(true); expect(e.loggedAt).toBeGreaterThanOrEqual(e.at - 2 * H); }
    const snap = await svc.snapshot();
    expect(snap.live.trades[0]).toMatchObject({ status: 'closed', fillPx: 100, exitPx: 115, realizedR: score!.r });
    // the book reads the file: a fresh service over the same folder, with no working evals, shows the same trade
    await writeFile(path.join(dir, 'evals.json'), '{}');
    const again = createPaperbookService({ dir, fetchJson: async () => { throw new Error('offline'); }, cards: async () => [c], now: () => t });
    await again.tick();
    expect((await again.snapshot()).live.trades).toEqual(snap.live.trades);
    expect(snap.scorecard?.scored).toBe(1);
  });
  it('flags: the 23 소급 의심 marks go to flags.jsonl by card id, once; backfill.json and the record are left as they were', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    const c = frozen(S + 30 * 60_000);
    const marks = JSON.stringify([{ sym: 'XUSDT', dir: 'LONG', createdAt: c.createdAt }]);
    await writeFile(path.join(dir, 'backfill.json'), marks);
    const svc = createPaperbookService({ dir, fetchJson: async () => [], cards: async () => [c], now: () => S + 2 * H });
    await svc.tick(); await svc.tick();
    const lines = (await readFile(path.join(dir, 'flags.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ flag: 'backfill_suspect', card: cardId(c), sym: 'X', dir: 'LONG', createdAt: c.createdAt });
    expect(await readFile(path.join(dir, 'backfill.json'), 'utf8')).toBe(marks);
    expect(svc.auditOf(c)?.backfill).toBe(true);
  });
  it('기록 전용 btcDownShort (2026-11-18): with BTC 4h bars given, every file of the book (live.json mirror included) and both books are byte-for-byte the same; only the scorecard gains its last row and key', async () => {
    const run = async (btc4h?: { bars(): readonly [number, number, number, number, number][]; sinceMs?(): number | null }) => {
      const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
      let t = S + 2 * H;
      const kl = (from: number) => Array.from({ length: Math.min(1500, Math.floor((t - from) / M5_MS)) }, (_, i) => { const o = from + i * M5_MS; return [o, '105', o === S + 5 * H ? '116' : '105', o === S + 3 * H ? '99' : '105', '105']; });
      const fetchJson = async (u: string) => (new URL(u).pathname.endsWith('klines') ? kl(Number(new URL(u).searchParams.get('startTime'))) : []);
      const short = { ...frozen(S + 2 * H + 120_000, 110), key: 'X:SHORT:S110', dir: 'SHORT', sl: 115, t1: 95 } as unknown as FrozenSetup;
      const list = [frozen(S + 30 * 60_000), frozen(S + 2 * H + 60_000, 101), short];
      const svc = createPaperbookService({ dir, fetchJson, cards: async () => list, now: () => t, ...(btc4h ? { btc4h } : {}) });
      for (const at of [S + 2 * H, S + 4 * H, S + 6 * H, S + 7 * H]) { t = at; await svc.tick(); }
      const files: Record<string, string> = {};
      for (const name of (await readdir(dir)).sort()) files[name] = await readFile(path.join(dir, name), 'utf8');
      return { files, snap: await svc.snapshot() };
    };
    const falling = Array.from({ length: 300 }, (_, i) => [S + (i - 290) * FOUR_H_MS, 1, 1, 1, 90_000 * (1 - 0.003 * i)] as [number, number, number, number, number]);
    const a = await run(), b = await run({ bars: () => falling });
    expect(Object.keys(b.files)).toEqual(Object.keys(a.files));
    for (const k of Object.keys(a.files)) expect(b.files[k]).toBe(a.files[k]);
    expect(JSON.stringify(b.snap.live)).toBe(JSON.stringify(a.snap.live));
    expect(JSON.stringify(b.snap.replay)).toBe(JSON.stringify(a.snap.replay));
    const strip = (sc: typeof a.snap.scorecard) => { const { btcDownShortCheck: _x, ...rest } = sc!; return JSON.stringify({ ...rest, rows: rest.rows.slice(0, -1) }); };
    expect(strip(b.snap.scorecard)).toBe(strip(a.snap.scorecard));
    expect(b.snap.scorecard!.rows.at(-1)).toMatchObject({ key: 'btcDownShort', unknown: 0 }); // the short's fill was read as down
    expect(a.snap.scorecard!.rows.at(-1)!.unknown).toBeGreaterThan(0); // without bars it is unknown
    // the reader on (2026-11-18): before it has its since_ms nothing is judged; a since_ms after the fill leaves the short unknown
    const c = await run({ bars: () => falling, sinceMs: () => null }), d = await run({ bars: () => falling, sinceMs: () => S + 8 * H });
    for (const x of [c, d]) {
      for (const k of Object.keys(a.files)) expect(x.files[k]).toBe(a.files[k]);
      expect(strip(x.snap.scorecard)).toBe(strip(a.snap.scorecard));
      expect(x.snap.scorecard!.rows.at(-1)!.unknown).toBe(a.snap.scorecard!.rows.at(-1)!.unknown);
    }
    expect(d.snap.scorecard!.btcDownShortCheck).toMatchObject({ since: S + 8 * H, sinceMs: S + 8 * H });
  });
});

describe('markOpen — 미확정 포함 가격 (검열 편향)', () => {
  const open = (id: string, fillAt: number, mark?: [number, number]): CardEval => ({ id, outcome: 'open', final: false, fillAt, fillPx: 100, netR: 2.5, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: fillAt, ...(mark ? { markPx: mark[0], markAt: mark[1] } : {}) });
  const t = D + 10 * H;
  const cards = new Map([['a', card('a', D)], ['b', card('b', D)], ['y', { ...card('y', D), sym: 'Y' }]]);
  it('an open trade not re-checked yet takes the newest finished 5m close held for its coin (another card\'s fetch)', () => {
    const rec = new Map([['a', open('a', D + H)], ['y', open('y', D + H)]]);
    const bars = new Map([['b', [[t - 2 * M5_MS, 1, 1, 1, 101], [t - M5_MS, 1, 1, 1, 103], [t, 1, 1, 1, 999]] as [number, number, number, number, number][]]]);
    const m = markOpen(rec, new Map(), bars, cards, t);
    expect(m.get('a')).toMatchObject({ markPx: 103, markAt: t }); // the forming candle (opens at t) is not used
    expect(m.get('y')!.markPx).toBeUndefined(); // no candle held for Y: still 가격 대기
    expect(rec.get('a')!.markPx).toBeUndefined(); // the record itself is not changed
  });
  it('its own newer mark wins; a candle from before the fill or a closed trade is never used', () => {
    const rec = new Map([['a', open('a', D + H, undefined)], ['b', closed('b', D + H, D + 2 * H, 2)]]);
    const evals = new Map([['a', open('a', D + H, [105, t])]]);
    const bars = new Map([['b', [[t - 2 * M5_MS, 1, 1, 1, 101]] as [number, number, number, number, number][]]]);
    expect(markOpen(rec, evals, bars, cards, t).get('a')).toMatchObject({ markPx: 105, markAt: t });
    expect(markOpen(rec, new Map(), new Map([['b', [[D, 1, 1, 1, 90]] as [number, number, number, number, number][]]]), cards, t).get('a')!.markPx).toBeUndefined();
    expect(markOpen(rec, new Map(), bars, cards, t).get('b')).toEqual(rec.get('b'));
  });
});

describe('cardFlags', () => {
  const c = card('a', D);
  it('marks an old-rule fill on a candle from before the card, with its time and price', () => {
    const old: CardEval = { ...closed('a', D - M5_MS, D + H, -1), beforeCard: true };
    expect(cardFlags(c, [], old, D).map((x) => x.flag)).toEqual(['before_card_fill']);
    expect(cardFlags(c, [], closed('a', D, D + H, -1), D)).toEqual([]);
  });
});

describe('모의장부 v2 — the scorecard catch-up', () => {
  it('finished cards without old-rule results are re-run; one fetch covers the same coin\'s card frozen twice', async () => {
    const S = Date.UTC(2026, 10, 10, 0);
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    const mk = (at: number): FrozenSetup => ({ key: 'X:LONG:S100', sym: 'X', dir: 'LONG', tf: '4h', triggerType: 'zone_touch', createdAt: at, signalBarClose: Math.floor(at / FOUR_H_MS) * FOUR_H_MS, expiresAt: Math.floor(at / FOUR_H_MS) * FOUR_H_MS + 6 * FOUR_H_MS, entry: 100, sl: 95, t1: 115, t2: null, status: 'pending' } as unknown as FrozenSetup);
    const a = mk(S + 30 * 60_000), b = mk(S + 90 * 60_000); // one zone frozen twice in the same 4H bar
    const t = S + 40 * FOUR_H_MS;
    const done = (s: FrozenSetup) => [cardId(s), { id: cardId(s), outcome: 'no_fill', final: true, fillAt: null, fillPx: null, netR: null, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: 0 }];
    await writeFile(path.join(dir, 'book.json'), JSON.stringify({ v: 1, startedAt: t }));
    await writeFile(path.join(dir, 'evals.json'), JSON.stringify(Object.fromEntries([done(a), done(b)])));
    // both already held from before the twin guard (2026-11-15 v3): old twins stay, only new ones are merged
    await writeFile(path.join(dir, 'cards.json'), JSON.stringify([cardOf(a), cardOf(b)]));
    let klineCalls = 0;
    const fetchJson = async (u: string) => {
      const q = new URL(u);
      if (!q.pathname.endsWith('klines')) return [];
      klineCalls++;
      const from = Number(q.searchParams.get('startTime'));
      return Array.from({ length: 1500 }, (_, i) => { const o = from + i * M5_MS; return [o, '105', '105', '105', '105']; });
    };
    const svc = createPaperbookService({ dir, fetchJson, cards: async () => [a, b], now: () => t });
    await svc.tick();
    expect(klineCalls).toBe(1);
    const v = JSON.parse(await readFile(path.join(dir, 'variants.json'), 'utf8'));
    expect(Object.keys(v).sort()).toEqual([cardId(a), cardId(b)].sort());
    const sc = (await svc.snapshot()).scorecard!;
    expect(sc).toMatchObject({ total: 2, scored: 2 });
    expect(sc.rows.map((r) => r.n)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]); // + btcDownShort (2026-11-18, record only)
  });
  it('측정 줄 ①′ catch-up (2026-11-16): a close card owed only its next-open result gets it; the book\'s final result is not run again or rewritten', async () => {
    const S = Date.UTC(2026, 10, 10, 0);
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    const s = { key: 'Y:LONG:S100', sym: 'Y', dir: 'LONG', tf: '4h', triggerType: 'close_reclaim', createdAt: S + 60_000, signalBarClose: S, expiresAt: S + 6 * FOUR_H_MS, entry: 100, sl: 95, t1: 115, t2: null, status: 'pending' } as unknown as FrozenSetup;
    const id = cardId(s), t = S + 40 * FOUR_H_MS;
    // a stored final book result the candles below would NOT give (they never reach 115): kept as is
    const v2 = { id, outcome: 'target', final: true, fillAt: S + FOUR_H_MS, fillPx: 101, netR: 2.6, exitAt: S + 2 * FOUR_H_MS, exitPx: 115, realizedR: 2.5, costR: 0.03, fundingR: 0, through: S + 2 * FOUR_H_MS, funded: true };
    const fin = (o: string) => ({ id, outcome: o, final: true, fillAt: null, fillPx: null, netR: null, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: 0 });
    await writeFile(path.join(dir, 'book.json'), JSON.stringify({ v: 1, startedAt: t }));
    await writeFile(path.join(dir, 'evals.json'), JSON.stringify({ [id]: v2 }));
    await writeFile(path.join(dir, 'variants.json'), JSON.stringify({ [id]: { old: fin('no_fill'), closeFix: fin('no_fill'), retest: fin('no_fill') } }));
    const fetchJson = async (u: string) => { const q = new URL(u); if (!q.pathname.endsWith('klines')) return []; const from = Number(q.searchParams.get('startTime')); return Array.from({ length: 1500 }, (_, i) => [from + i * M5_MS, '105', '105', '105', '105']); };
    const svc = createPaperbookService({ dir, fetchJson, cards: async () => [s], now: () => t });
    const before = (await svc.snapshot()).scorecard;
    expect(before).toBeUndefined();
    await svc.tick();
    expect(JSON.parse(await readFile(path.join(dir, 'evals.json'), 'utf8'))[id]).toEqual(v2);
    const v = JSON.parse(await readFile(path.join(dir, 'variants.json'), 'utf8'))[id];
    expect(v.nextOpen).toMatchObject({ outcome: 'dropped', fillPx: 105, final: true }); // 105 next open: net R under 2
    const sc = (await svc.snapshot()).scorecard!;
    expect(sc.rows.find((r) => r.key === 'v2')).toMatchObject({ n: 1, evR: 2.5 });
    expect(sc.rows.find((r) => r.key === 'nextOpen')).toMatchObject({ n: 0, dropped: 1 });
    expect(sc.rows.find((r) => r.key === 'nextOpen')!.pending).toBeUndefined();
  });
});


describe('모의장부 v3 — one card per zone, a short catch-up, one notice at its end', () => {
  const S = Date.UTC(2026, 10, 10, 0);
  const mk = (at: number, key = 'X:LONG:S100'): FrozenSetup => ({ key, sym: 'X', dir: 'LONG', tf: '4h', triggerType: 'zone_touch', createdAt: at, signalBarClose: Math.floor(at / FOUR_H_MS) * FOUR_H_MS, expiresAt: Math.floor(at / FOUR_H_MS) * FOUR_H_MS + 6 * FOUR_H_MS, entry: 100, sl: 95, t1: 115, t2: null, status: 'pending' } as unknown as FrozenSetup);
  const flat = async (u: string) => { const q = new URL(u); if (!q.pathname.endsWith('klines')) return []; const from = Number(q.searchParams.get('startTime')); return Array.from({ length: 1500 }, (_, i) => [from + i * M5_MS, '105', '105', '105', '105']); };

  it('twinOf: the same key made while the first card\'s window is open is a twin; after it, or another zone, is not', () => {
    const a = cardOf(mk(S + 60_000));
    expect(twinOf(cardOf(mk(S + 61_000)), [a])?.id).toBe(a.id); // 1 s later (the race)
    expect(twinOf(cardOf(mk(S + 5 * FOUR_H_MS)), [a])?.id).toBe(a.id); // still inside a's window
    expect(twinOf(cardOf(mk(S + 7 * FOUR_H_MS)), [a])).toBeUndefined(); // a's window is over
    expect(twinOf(cardOf(mk(S + 61_000, 'X:LONG:S90')), [a])).toBeUndefined(); // another zone
  });
  it('cardOf: against is the finder\'s 추세 역행 warning; no warn list means unknown', () => {
    expect(cardOf({ ...mk(S), warn: ['추세 역행'] } as FrozenSetup).against).toBe(true);
    expect(cardOf({ ...mk(S), warn: [] } as unknown as FrozenSetup).against).toBe(false);
    expect(cardOf(mk(S)).against).toBeUndefined();
  });
  it('a stored card without against takes it from its freeze record on the next tick', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    const a = { ...mk(S + 30 * 60_000), warn: ['추세 역행'] } as FrozenSetup;
    const { against: _, ...old } = cardOf(a);
    await writeFile(path.join(dir, 'cards.json'), JSON.stringify([old]));
    const svc = createPaperbookService({ dir, fetchJson: flat, cards: async () => [a], now: () => S + 2 * FOUR_H_MS });
    await svc.tick();
    expect(JSON.parse(await readFile(path.join(dir, 'cards.json'), 'utf8')).map((c: CardInput) => [c.id, c.against])).toEqual([[cardId(a), true]]);
  });
  it('a twin frozen while the first one is open is not taken in as a second card', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    const a = mk(S + 30 * 60_000), b = mk(S + 30 * 60_000 + 1200);
    const svc = createPaperbookService({ dir, fetchJson: flat, cards: async () => [a, b], now: () => S + 2 * FOUR_H_MS });
    await svc.tick();
    expect(JSON.parse(await readFile(path.join(dir, 'cards.json'), 'utf8')).map((c: CardInput) => c.id)).toEqual([cardId(a)]);
  });
  it(`the catch-up takes at most ${CATCHUP_PER_TICK} finished cards a tick, then sends one notice when nothing is owed`, async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    // ten finished cards of ten coins (no sibling sharing), all owed the scorecard's rule sets
    const ss = Array.from({ length: 10 }, (_, i) => ({ ...mk(S + 30 * 60_000, `C${i}:LONG:S100`), sym: `C${i}` }) as FrozenSetup);
    const t = S + 40 * FOUR_H_MS;
    await writeFile(path.join(dir, 'book.json'), JSON.stringify({ v: 1, startedAt: t }));
    await writeFile(path.join(dir, 'evals.json'), JSON.stringify(Object.fromEntries(ss.map((s) => [cardId(s), { id: cardId(s), outcome: 'no_fill', final: true, fillAt: null, fillPx: null, netR: null, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: 0 }]))));
    let klines = 0;
    const notices: number[] = [];
    const svc = createPaperbookService({ dir, fetchJson: async (u) => { if (u.includes('klines')) klines++; return flat(u); }, cards: async () => ss, now: () => t, onCatchUpDone: (sc) => notices.push(sc.scored) });
    await svc.tick();
    expect(klines).toBe(CATCHUP_PER_TICK);
    expect(notices).toEqual([]);
    for (let i = 0; i < 5; i++) await svc.tick();
    expect(notices).toEqual([10]); // once, with the full set
    expect((await svc.snapshot()).scorecard).toMatchObject({ total: 10, scored: 10 });
  });
  it('the catch-up takes the cards that can finish now first: ones waiting on an open trade do not hold the slots', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    const close = (i: number, at: number) => ({ ...mk(at, `W${i}:LONG:S100`), sym: `W${i}`, triggerType: 'close_reclaim' }) as unknown as FrozenSetup;
    // four old cards whose every rule set already ran and is still open (11-15: MAGMA ×3, a ② trade open to 11-18), three newer never run
    const waiting = [0, 1, 2, 3].map((i) => close(i, S + 30 * 60_000 + i));
    const fresh = [4, 5, 6].map((i) => close(i, S + 2 * FOUR_H_MS + i));
    const t = S + 40 * FOUR_H_MS;
    const fin = { outcome: 'no_fill', final: true, fillAt: null, fillPx: null, netR: null, exitAt: null, exitPx: null, realizedR: null, costR: null, fundingR: null, through: 0 };
    const openEv = (id: string) => ({ ...fin, id, outcome: 'open', final: false, fillAt: S, fillPx: 100, through: t - M5_MS });
    const all = [...waiting, ...fresh];
    await writeFile(path.join(dir, 'book.json'), JSON.stringify({ v: 1, startedAt: t }));
    await writeFile(path.join(dir, 'evals.json'), JSON.stringify(Object.fromEntries(all.map((s) => [cardId(s), { ...fin, id: cardId(s) }]))));
    await writeFile(path.join(dir, 'variants.json'), JSON.stringify(Object.fromEntries(waiting.map((s) => [cardId(s), { old: openEv(cardId(s)), closeFix: openEv(cardId(s)), retest: openEv(cardId(s)), nextOpen: openEv(cardId(s)) }]))));
    const syms: string[] = [];
    const svc = createPaperbookService({ dir, fetchJson: async (u) => { if (u.includes('klines')) syms.push(new URL(u).searchParams.get('symbol')!); return flat(u); }, cards: async () => all, now: () => t });
    await svc.tick();
    expect(syms.slice(0, 3)).toEqual(['W4USDT', 'W5USDT', 'W6USDT']);
    expect(syms.length).toBe(CATCHUP_PER_TICK);
  });
  it('no notice at start when nothing was owed', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    const notices: number[] = [];
    const svc = createPaperbookService({ dir, fetchJson: flat, cards: async () => [], onCatchUpDone: (sc) => notices.push(sc.scored) });
    await svc.tick(); await svc.tick();
    expect(notices).toEqual([]);
  });
  it('a snapshot asked during a long catch-up tick is answered before the tick ends (the tick gives the loop back)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-'));
    const ss = Array.from({ length: 8 }, (_, i) => ({ ...mk(S + 30 * 60_000, `C${i}:LONG:S100`), sym: `C${i}` }) as FrozenSetup);
    const t = S + 40 * FOUR_H_MS;
    await writeFile(path.join(dir, 'book.json'), JSON.stringify({ v: 1, startedAt: t }));
    const svc = createPaperbookService({ dir, fetchJson: flat, cards: async () => ss, now: () => t });
    await svc.snapshot(); // loaded
    const order: string[] = [];
    const ticking = svc.tick().then(() => order.push('tick'));
    await new Promise((r) => setImmediate(r));
    const snap = svc.snapshot().then(() => order.push('snapshot'));
    await Promise.all([ticking, snap]);
    expect(order).toEqual(['snapshot', 'tick']);
  });
});

describe('신규 진입 중단 (halt.json, 2026-11-22)', () => {
  const S = Date.UTC(2026, 10, 14, 0);
  const frozen = (sym: string, at: number): FrozenSetup => ({ key: `${sym}:LONG:S100`, sym, dir: 'LONG', tf: '4h', triggerType: 'zone_touch', createdAt: at, signalBarClose: Math.floor(at / FOUR_H_MS) * FOUR_H_MS, expiresAt: Math.floor(at / FOUR_H_MS) * FOUR_H_MS + 6 * FOUR_H_MS, entry: 100, sl: 95, t1: 115, t2: null, status: 'pending' } as unknown as FrozenSetup);
  // per coin: the candle that dips to 99 (fill), and the one that reaches 116 (T1) or 94 (SL); flat 105 otherwise
  const path5m: Record<string, { fill: number; t1?: number; sl?: number }> = {
    A: { fill: S + 3 * H, t1: S + 6 * H }, W: { fill: S + 3 * H, sl: S + 6 * H }, B: { fill: S + 5 * H }, C: { fill: S + 10 * H },
  };
  function setup() {
    let t = S + 2 * H;
    const fetchJson = async (u: string) => {
      const q = new URL(u);
      if (!q.pathname.endsWith('klines')) return [];
      const sym = q.searchParams.get('symbol')!.replace(/USDT$/, ''), p = path5m[sym]!, from = Number(q.searchParams.get('startTime'));
      return Array.from({ length: Math.max(0, Math.min(1500, Math.floor((t - from) / M5_MS))) }, (_, i) => {
        const o = from + i * M5_MS;
        return [o, '105', o === p.t1 ? '116' : '105', o === p.fill ? '99' : o === p.sl ? '94' : '105', o === p.sl ? '94' : '105'];
      });
    };
    return { fetchJson, at: (x: number) => { t = x; }, now: () => t };
  }

  it('parseHalt: no file = off · {"halted":true} = on · {"halted":false} = off · a broken file counts as on', () => {
    expect(parseHalt(null)).toEqual({ on: false, note: null });
    expect(parseHalt('{"halted":true,"note":"주말 쉬기"}')).toEqual({ on: true, note: '주말 쉬기' });
    expect(parseHalt('{"halted":false}')).toEqual({ on: false, note: null });
    expect(parseHalt('').on).toBe(true);
    expect(parseHalt('{"halted":"yes"}').on).toBe(true);
    expect(haltWindows([{ id: 'on:1', at: 1, kind: 'on' }, { id: 'on:2', at: 2, kind: 'on' }, { id: 'off:5', at: 5, kind: 'off' }, { id: 'on:9', at: 9, kind: 'on' }])).toEqual([{ from: 1, to: 5 }, { from: 9, to: null }]);
  });

  it('on: no new fill is booked, the trades already open still close at T1 and SL; off again: new fills trade as before', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-halt-'));
    const s = setup();
    let list: FrozenSetup[] = [];
    const svc = createPaperbookService({ dir, fetchJson: s.fetchJson, cards: async () => list, now: s.now });
    await svc.tick(); // the book starts at S+2h
    const a = frozen('A', S + 2 * H + 600_000), w = frozen('W', S + 2 * H + 600_000);
    list = [a, w]; s.at(S + 4 * H);
    await svc.tick();
    let snap = await svc.snapshot();
    expect(snap.halt).toEqual({ on: false, since: null, note: null });
    expect(snap.live.trades.map((x) => [x.sym, x.status])).toEqual(expect.arrayContaining([['A', 'open'], ['W', 'open']]));

    await writeFile(path.join(dir, HALT_FILE), JSON.stringify({ halted: true, note: '오너 수동' }));
    const b = frozen('B', S + 4 * H + 600_000);
    list = [a, w, b]; s.at(S + 7 * H);
    await svc.tick();
    snap = await svc.snapshot();
    expect(snap.halt).toEqual({ on: true, since: S + 7 * H, note: '오너 수동' });
    const by = (sym: string) => snap.live.trades.find((x) => x.sym === sym)!;
    expect(by('B')).toMatchObject({ status: 'skipped', skipReason: 'manual', riskUsd: 0 });
    expect(snap.live.trades.filter((x) => x.status === 'open')).toHaveLength(0); // 신규 체결 0
    expect(by('A')).toMatchObject({ status: 'closed', outcome: 'target' });
    expect(by('W')).toMatchObject({ status: 'closed', outcome: 'stop' });
    expect(snap.live.halts).toEqual([]); // the owner's switch is not a day halt

    await writeFile(path.join(dir, HALT_FILE), JSON.stringify({ halted: false }));
    s.at(S + 9 * H);
    await svc.tick(); // the switch is seen off at S+9h
    const c = frozen('C', S + 9 * H + 600_000);
    list = [a, w, b, c]; s.at(S + 11 * H);
    await svc.tick();
    snap = await svc.snapshot();
    expect(snap.halt).toEqual({ on: false, since: null, note: null });
    expect(snap.live.trades.find((x) => x.sym === 'C')).toMatchObject({ status: 'open' });
    expect(snap.live.trades.find((x) => x.sym === 'B')).toMatchObject({ status: 'skipped', skipReason: 'manual' }); // stays skipped
    const log = (await readFile(path.join(dir, HALT_LOG_FILE), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(log.map((l) => [l.kind, l.at])).toEqual([['on', S + 7 * H], ['off', S + 9 * H]]);
    // the book never writes the switch itself
    expect(JSON.parse(await readFile(path.join(dir, HALT_FILE), 'utf8'))).toEqual({ halted: false });
  });

  it('a restart keeps the windows: the halt log is read back and a fill learned while on stays skipped', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-halt-'));
    const s = setup();
    let list: FrozenSetup[] = [];
    const svc = createPaperbookService({ dir, fetchJson: s.fetchJson, cards: async () => list, now: s.now });
    await svc.tick();
    await writeFile(path.join(dir, HALT_FILE), '{"halted":true}');
    const b = frozen('B', S + 4 * H + 600_000);
    list = [b]; s.at(S + 6 * H);
    await svc.tick();
    await writeFile(path.join(dir, HALT_FILE), '{"halted":false}');
    s.at(S + 7 * H);
    const again = createPaperbookService({ dir, fetchJson: s.fetchJson, cards: async () => list, now: s.now });
    await again.tick();
    expect((await again.snapshot()).live.trades.find((x) => x.sym === 'B')).toMatchObject({ status: 'skipped', skipReason: 'manual' });
  });

  it('no halt file: the same cards trade as before (the switch changes nothing when absent)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pb-halt-'));
    const s = setup();
    let list: FrozenSetup[] = [];
    const svc = createPaperbookService({ dir, fetchJson: s.fetchJson, cards: async () => list, now: s.now });
    await svc.tick();
    list = [frozen('B', S + 4 * H + 600_000)]; s.at(S + 7 * H);
    await svc.tick();
    const snap = await svc.snapshot();
    expect(snap.halt?.on).toBe(false);
    expect(snap.live.trades.find((x) => x.sym === 'B')).toMatchObject({ status: 'open' });
    expect(await readdir(dir)).not.toContain(HALT_LOG_FILE);
  });

  it('일 −3%: on the live tick the day halt skips a later fill that day, open trades run on (the switch is a second, separate stop)', () => {
    const D0 = Date.UTC(2026, 10, 14, 1);
    const cs = [card('a', D0), card('b', D0 + H), card('c', D0 + 3 * H)].map((c, i) => ({ ...c, sym: `S${i}` }));
    const ev = new Map([['a', closed('a', D0 + 60_000, D0 + 2 * H, -1.6)], ['b', closed('b', D0 + H + 60_000, D0 + 2.5 * H, -1.5)], ['c', { ...closed('c', D0 + 3 * H + 60_000, 0, 0), outcome: 'open' as const, final: false, exitAt: null, exitPx: null, realizedR: null }]]);
    const v = simulateBook(cs, ev, D0 + 4 * H, undefined, { windows: [] });
    expect(v.today.halted).toBe('day_loss');
    expect(v.trades.find((t) => t.id === 'c')).toMatchObject({ status: 'skipped', skipReason: 'day_loss' });
    // the boundary: exactly −3.00% of the day's opening equity stops the day, −2.99% does not
    const edge = (r: number) => simulateBook([card('p', D0), { ...card('q', D0 + 2 * H), sym: 'Q' }], new Map([['p', closed('p', D0 + 60_000, D0 + H, r)], ['q', closed('q', D0 + 2 * H + 60_000, D0 + 3 * H, 1)]]), D0 + 4 * H);
    expect(edge(-3).trades.find((t) => t.id === 'q')!.status).toBe('skipped');
    expect(edge(-2.99).trades.find((t) => t.id === 'q')!.status).toBe('closed');
    // a fill learned inside a halt window is skipped even though its candle came before the switch
    const w = simulateBook([card('x', D0)], new Map([['x', { ...closed('x', D0 + 60_000, 0, 0), outcome: 'open' as const, final: false, exitAt: null, exitPx: null, realizedR: null }]]), D0 + 4 * H, undefined, { windows: [{ from: D0 + H, to: null }], learnedAt: new Map([['x', D0 + 2 * H]]) });
    expect(w.trades[0]).toMatchObject({ status: 'skipped', skipReason: 'manual' });
  });
});

describe("동시 보유 한도 (BOOK_CAP, 2026-11-30)", () => {
  // 8 coins filling within minutes of each other before any exit (the 11/21 00:05 KST cluster), all stopped later
  const burst = (n: number, from: number) => {
    const cs = Array.from({ length: n }, (_, i) => ({ ...card(`c${i}`, from - 60_000), sym: `S${i}` }));
    const evals = new Map(cs.map((c, i) => [c.id, closed(c.id, from + i * 60_000, from + 2 * H, -1)] as const));
    return { cs, evals };
  };
  it("off by default (from: null): the book is exactly as before — every fill of the burst is a trade", () => {
    const { cs, evals } = burst(8, D);
    const v = simulateBook(cs, evals, D + 5 * H);
    expect(v.trades.filter((t) => t.status === "closed")).toHaveLength(8);
    expect(simulateBook(cs, evals, D + 5 * H, undefined, undefined, { maxOpen: 5, from: null })).toEqual(v);
  });
  it("on: at most maxOpen book trades open at once; the rest are skipped as max_open and risk nothing", () => {
    const { cs, evals } = burst(8, D);
    const v = simulateBook(cs, evals, D + 5 * H, undefined, undefined, { maxOpen: 5, from: D });
    expect(v.trades.filter((t) => t.status === "closed")).toHaveLength(5);
    expect(v.trades.filter((t) => t.skipReason === "max_open")).toHaveLength(3);
    expect(v.trades.filter((t) => t.status === "skipped").every((t) => t.riskUsd === 0)).toBe(true);
    expect(v.equity).toBeCloseTo(10_000 - 500, 6); // 5 × 1% stopped, not 8
  });
  it("fills before `from` are never re-cut, and a closed trade frees its slot", () => {
    const { cs, evals } = burst(8, D);
    expect(simulateBook(cs, evals, D + 5 * H, undefined, undefined, { maxOpen: 5, from: D + 3 * H }).score.closed).toBe(8);
    // the next KST day (the burst halted its own day): the burst closed at D+2H, so the slots are free again
    const later = { ...card("z", D + 24 * H), sym: "Z" };
    const ev2 = new Map([...evals, ["z", closed("z", D + 24 * H, D + 25 * H, 2)] as const]);
    const w = simulateBook([...cs, later], ev2, D + 30 * H, undefined, undefined, { maxOpen: 5, from: D });
    expect(w.trades.find((t) => t.id === "z")!.status).toBe("closed");
  });
});
