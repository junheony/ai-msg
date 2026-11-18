import { readFileSync } from 'node:fs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BTC_DOWN_SHORT_REG, type CardEval, type CardInput } from '../../shared/paperbook';
import { shadowFixture } from './__fixtures__/scorecard-shadow';
import { BTC_EMA_ALPHA, BTC4H_SINCE_FILE, btcDown4h, btcDownBar, btcRegimeChanges, createBtc4hService, firstCloseAfter, mergeBars } from './btcTrend';
import { FOUR_H_MS, type Bar } from './entryPlan';
import { buildScorecard, btcDownShortCheck, btcDownShortRow } from './scorecard';

/** buildScorecard's JSON on the fixture from main d72f6785 (before btcDownShort existed). */
const golden = readFileSync(new URL('./__fixtures__/scorecard-shadow.golden.json', import.meta.url), 'utf8').trimEnd();
const B0 = Date.UTC(2026, 9, 1); // first bar open (UTC-aligned 4h)
/** Bars with these closes, one every 4h from B0 (o = h = l = c: only the close is read). */
const barsOf = (closes: readonly number[], from = B0): Bar[] => closes.map((c, i) => [from + i * FOUR_H_MS, c, c, c, c]);
const closeAt = (bars: readonly Bar[], i: number) => bars[i]![0] + FOUR_H_MS;
/** A reference EMA over exactly the 150 bars ending at k (seeded at k−149), for checking the definition by hand. */
const emaRef = (cl: readonly number[], k: number) => { let e = cl[k - 149]!; for (let j = k - 148; j <= k; j++) e = BTC_EMA_ALPHA * cl[j]! + (1 - BTC_EMA_ALPHA) * e; return e; };

describe('btcDown4h — BTC 4h 하락 판정 (기록 전용 btcDownShort, 2026-11-18)', () => {
  it('DOWN: a steady fall — under the EMA50, the EMA lower than 24h ago, 24h return ≤ −1%', () => {
    const cl = Array.from({ length: 200 }, (_, i) => 100_000 * (1 - 0.003 * i)); // −0.3% a bar ≈ −1.8% a day
    const bars = barsOf(cl), k = 199;
    expect(cl[k]! < emaRef(cl, k)).toBe(true);
    expect(btcDown4h(bars, closeAt(bars, k))).toBe(true);
    expect(btcDown4h(bars, closeAt(bars, k) + FOUR_H_MS - 1)).toBe(true); // still bar k until the next one closes
  });
  it('sideways below a falling EMA (the 11-16 09:00 KST case): under the EMA, EMA falling, but 24h move > −1% → not down', () => {
    const fall = Array.from({ length: 180 }, (_, i) => 100_000 * (1 - 0.003 * i));
    const flat = Array.from({ length: 20 }, () => fall[179]! * 1.001); // flat just above the last low, still far under the EMA
    const cl = [...fall, ...flat], bars = barsOf(cl), k = 199;
    const e = emaRef(cl, k), eBack = emaRef(cl, k - 6);
    expect(cl[k]! < e && e < eBack).toBe(true); // the old "below a falling EMA50" test says down…
    expect(btcDown4h(bars, closeAt(bars, k))).toBe(false); // …the 24h return does not
  });
  it('above the EMA50 is never down, even after a −1% day', () => {
    const rise = Array.from({ length: 194 }, (_, i) => 100_000 * (1 + 0.003 * i));
    const dip = Array.from({ length: 6 }, (_, i) => rise[193]! * (1 - 0.003 * (i + 1))); // −1.8% over the last 24h
    const cl = [...rise, ...dip], bars = barsOf(cl), k = 199;
    expect(cl[k]! > emaRef(cl, k)).toBe(true);
    expect(cl[k]! / cl[k - 6]! - 1).toBeLessThan(-0.01);
    expect(btcDown4h(bars, closeAt(bars, k))).toBe(false);
  });
  it('unknown: fewer than 150 closed bars, a gap among the 150, a missing newest bar, no bars', () => {
    const cl = Array.from({ length: 200 }, (_, i) => 100_000 * (1 - 0.003 * i)), bars = barsOf(cl);
    expect(btcDownBar(bars, 148)).toBeNull(); // 149 bars
    expect(btcDownBar(bars, 149)).toBe(true); // exactly 150 for one bar…
    expect(btcDown4h(bars, closeAt(bars, 149))).toBeNull(); // …but the 3-bar rule needs bar 147's 150 too
    expect(btcDown4h(bars, closeAt(bars, 150))).toBeNull();
    expect(btcDown4h(bars, closeAt(bars, 151))).toBe(true); // 152 bars: k−2 = 149 has its 150
    expect(btcDown4h(bars.slice(0, 152), closeAt(bars, 151) - 1)).toBeNull(); // bar 151 not closed yet → 151 bars
    const gap = bars.filter((_, i) => i !== 120);
    expect(btcDown4h(gap, closeAt(bars, 199))).toBeNull();
    expect(btcDown4h(bars.slice(0, 190), closeAt(bars, 199))).toBeNull(); // the bars stop 9 bars before `at`
    expect(btcDown4h([], closeAt(bars, 199))).toBeNull();
    const bad = bars.map((b, i) => (i === 180 ? [b[0], b[1], b[2], b[3], NaN] as Bar : b));
    expect(btcDown4h(bad, closeAt(bars, 199))).toBeNull();
  });
  it('boundary: a 24h return of exactly −1.0% is down; −0.99% is not', () => {
    const fall = Array.from({ length: 193 }, (_, i) => 200 * (1 - 0.003 * i));
    const base = fall[192]!;
    const at = (last: number) => { const cl = [...fall, base, base, base, base, base, base, last]; return btcDownBar(barsOf(cl), 199); };
    // close_{k−6} = base; −1.0% exactly (the float ratio is −0.0100000…09, which is ≤ −0.010)
    expect(at(base * 0.99)).toBe(true);
    expect(at(base * 0.9901)).toBe(false);
  });
  describe('3봉 지속 (2026-11-18 오너 승인): down only after 3 closed 4h bars in a row', () => {
    // a long fall, 10 flat bars (24h return 0 → not down), then −0.6% a bar: the 1-bar condition is true from the 2nd drop on
    const fall = Array.from({ length: 180 }, (_, i) => 100_000 * (1 - 0.003 * i));
    const flat = Array.from({ length: 10 }, () => fall[179]!);
    const drop = Array.from({ length: 6 }, (_, i) => fall[179]! * 0.994 ** (i + 1));
    const bars = barsOf([...fall, ...flat, ...drop]);
    const d = (j: number) => 189 + j; // index of the j-th drop bar
    it('premise: the 1-bar condition is false at drop 1, true from drop 2', () => {
      expect([1, 2, 3, 4].map((j) => btcDownBar(bars, d(j)))).toEqual([false, true, true, true]);
    });
    it('2 bars down → not down; 3 bars down → down', () => {
      expect(btcDown4h(bars, closeAt(bars, d(2)))).toBe(false); // 1 of 3
      expect(btcDown4h(bars, closeAt(bars, d(3)))).toBe(false); // 2 of 3 (drop 1 is not)
      expect(btcDown4h(bars, closeAt(bars, d(4)))).toBe(true); // drops 2, 3, 4
      expect(btcDown4h(bars, closeAt(bars, d(4)) + FOUR_H_MS - 1)).toBe(true); // still bar d(4) until the next closes
    });
    it('any of the three unknown → unknown, even when another is false', () => {
      const missedMid = { missed: [bars[d(3)]![0]] };
      expect(btcDown4h(bars, closeAt(bars, d(4)), missedMid)).toBeNull(); // the middle bar unknown, the others down
      expect(btcDown4h(bars, closeAt(bars, d(3)), { missed: [bars[d(2)]![0]] })).toBeNull(); // d(1) false, d(2) unknown → unknown
      const bad = bars.map((b, i) => (i === d(3) ? [b[0], b[1], b[2], b[3], NaN] as Bar : b));
      expect(btcDown4h(bad, closeAt(bars, d(4)))).toBeNull();
      expect(btcDown4h(bars.filter((_, i) => i !== d(3)), closeAt(bars, d(4)))).toBeNull(); // a gap among the three
    });
    it('since_ms (no backfill): the oldest of the three must have closed at/after since', () => {
      const k = d(4), oldestClose = closeAt(bars, k - 2);
      expect(btcDown4h(bars, closeAt(bars, k), { since: oldestClose })).toBe(true); // boundary: closed exactly at since
      expect(btcDown4h(bars, closeAt(bars, k), { since: oldestClose + 1 })).toBeNull();
      expect(btcDown4h(bars, closeAt(bars, k), { since: oldestClose + FOUR_H_MS })).toBeNull();
      expect(btcDown4h(bars, closeAt(bars, k), { since: oldestClose - FOUR_H_MS })).toBe(true);
      expect(btcDown4h(bars, closeAt(bars, d(3)), { since: closeAt(bars, d(1)) })).toBe(false); // a known not-down stays known
    });
    it('firstCloseAfter: the next UTC 0/4/8/12/16/20 close, strictly after', () => {
      expect(firstCloseAfter(Date.UTC(2026, 10, 18, 7, 12))).toBe(Date.UTC(2026, 10, 18, 8));
      expect(firstCloseAfter(Date.UTC(2026, 10, 18, 8))).toBe(Date.UTC(2026, 10, 18, 12));
      expect(firstCloseAfter(Date.UTC(2026, 10, 18, 23, 59))).toBe(Date.UTC(2026, 10, 19, 0));
    });
  });
  it('regime changes: down → not down → down is 2 flips; unknown states are skipped', () => {
    const fall = Array.from({ length: 160 }, (_, i) => 100_000 * (1 - 0.003 * i));
    const flat = Array.from({ length: 12 }, () => fall[159]!);
    const fall2 = Array.from({ length: 12 }, (_, i) => fall[159]! * (1 - 0.004 * (i + 1)));
    const bars = barsOf([...fall, ...flat, ...fall2]);
    const since = closeAt(bars, 159), end = closeAt(bars, bars.length - 1);
    expect(btcDown4h(bars, since)).toBe(true);
    expect(btcRegimeChanges(bars, since, end)).toBe(2);
    expect(btcRegimeChanges(bars, since, closeAt(bars, 171))).toBe(1);
    expect(btcRegimeChanges([], since, end)).toBeNull();
  });
});

describe('btcDownShort 줄 — 기록 전용, 기존 줄은 그대로', () => {
  const H = 3_600_000;
  const cl = Array.from({ length: 300 }, (_, i) => (i < 250 ? 100_000 * (1 - 0.003 * i) : 100_000 * (1 - 0.003 * 249) * 1.0005 ** (i - 249)));
  const bars = barsOf(cl); // down through bar 249's close, then a slow rise (not down)
  const downAt = closeAt(bars, 240), upAt = closeAt(bars, 280);
  const card = (id: string, dir: 'LONG' | 'SHORT', createdAt: number): CardInput => ({ id, key: id, sym: id, dir, triggerType: 'zone_touch', createdAt, signalBarClose: createdAt, expiresAt: createdAt + 24 * H, entry: 100, sl: 105, t1: 88 });
  const ev = (id: string, fillAt: number | null, r: number): CardEval => ({ id, outcome: fillAt === null ? 'no_fill' : r > 0 ? 'target' : 'stop', final: true, fillAt, fillPx: fillAt === null ? null : 100, netR: 2.4, exitAt: fillAt === null ? null : fillAt + H, exitPx: 100, realizedR: fillAt === null ? null : r, costR: 0.03, fundingR: 0, through: 0 });

  it('a SHORT is taken only when BTC was down at its fill; LONGs and unfilled cards are as v2; an unknown short is left out and counted', () => {
    const cs = [card('s1', 'SHORT', downAt - H), card('s2', 'SHORT', upAt - H), card('l1', 'LONG', upAt - H), card('s3', 'SHORT', closeAt(bars, 100)), card('s4', 'SHORT', upAt)];
    const v2 = new Map([['s1', ev('s1', downAt + 5 * 60_000, 2)], ['s2', ev('s2', upAt, -1)], ['l1', ev('l1', upAt, 2.2)], ['s3', ev('s3', closeAt(bars, 100), -1)], ['s4', ev('s4', null, 0)]]);
    const row = btcDownShortRow(cs, v2, bars);
    expect(row).toMatchObject({ key: 'btcDownShort', n: 2, wins: 2, unknown: 1 }); // s1 + l1; s2 skipped; s3 unknown (bar 100: < 150 bars)
    expect(btcDownShortRow(cs, v2, [])).toMatchObject({ n: 1, unknown: 3 }); // no BTC bars: every filled short unknown
  });
  it('the forward check counts only cards made at/after its registration, and is ready after 2 regime changes', () => {
    const reg = { since: downAt - 2 * H, minRegimeChanges: 2 };
    const cs = [card('old', 'SHORT', reg.since - 1), card('s1', 'SHORT', downAt - H), card('s2', 'SHORT', upAt - H)];
    const v2 = new Map([['old', ev('old', downAt, 2)], ['s1', ev('s1', downAt, 2)], ['s2', ev('s2', upAt, -1)]]);
    const w = btcDownShortCheck(cs, v2, bars, reg);
    expect(w).toMatchObject({ since: reg.since, shorts: { taken: 1, skipped: 1, unknown: 0 }, regimeChanges: 1, ready: false, downNow: false, lastBarClose: closeAt(bars, 299) });
    expect(w.v2.n).toBe(2); expect(w.btcDownShort.n).toBe(1);
    expect(BTC_DOWN_SHORT_REG).toMatchObject({ since: Date.UTC(2026, 10, 18, 5, 0), minRegimeChanges: 2 }); // 2026-11-18 14:00 KST
  });
  it('since_ms wins over BTC_DOWN_SHORT_REG.since: cards and regime flips counted from it, shorts filled before it unknown; exposed as sinceMs', () => {
    const sinceMs = closeAt(bars, 241); // the reader came on after the s1 fill (bar 240's close)
    const cs = [card('s1', 'SHORT', downAt - H), card('s5', 'SHORT', closeAt(bars, 245) - H), card('s2', 'SHORT', upAt - H)];
    const v2 = new Map([['s1', ev('s1', downAt + 5 * 60_000, 2)], ['s5', ev('s5', closeAt(bars, 245), 2)], ['s2', ev('s2', upAt, -1)]]);
    expect(btcDownShortRow(cs, v2, bars)).toMatchObject({ n: 2, unknown: 0 }); // the pure definition: s1 + s5 down, s2 skipped
    expect(btcDownShortRow(cs, v2, bars, { since: sinceMs })).toMatchObject({ n: 1, unknown: 1 }); // s1 before since_ms → unknown
    const w = btcDownShortCheck(cs, v2, bars, { since: downAt - 2 * H, minRegimeChanges: 2 }, undefined, { since: sinceMs });
    expect(w).toMatchObject({ since: sinceMs, sinceMs, shorts: { taken: 1, skipped: 1, unknown: 0 } }); // s1 made before since_ms: not in the check
    expect(btcDownShortCheck(cs, v2, bars).sinceMs).toBeNull(); // no reader: the constant, sinceMs null
    expect(btcDownShortCheck(cs, v2, bars).since).toBe(BTC_DOWN_SHORT_REG.since);
    const sc = buildScorecard([], new Map(), new Map(), new Set(), undefined, bars, { since: sinceMs });
    expect(sc.btcDownShortCheck).toMatchObject({ since: sinceMs, sinceMs });
  });
  it('byte-for-byte: every existing scorecard field is what main d72f6785 gave on the same fixture; the new row is only appended', () => {
    const f = shadowFixture();
    for (const btc of [[], barsOf(Array.from({ length: 400 }, (_, i) => 100_000 * (1 - 0.001 * i)), Date.UTC(2026, 9, 20))]) {
      const sc = buildScorecard(f.cards, f.v2, f.variants, f.flagged, undefined, btc);
      const { btcDownShortCheck: added, ...rest } = sc;
      expect(added).toBeDefined();
      expect(sc.rows.at(-1)!.key).toBe('btcDownShort');
      expect(JSON.stringify({ ...rest, rows: sc.rows.slice(0, -1) })).toBe(golden);
      expect(Object.keys(sc).at(-1)).toBe('btcDownShortCheck');
    }
  });
  it('the new row with no BTC bars is v2 over the LONGs and the unfilled cards (every filled short unknown)', () => {
    const f = shadowFixture();
    const sc = buildScorecard(f.cards, f.v2, f.variants, f.flagged);
    const shortsFilled = f.cards.filter((c) => c.dir === 'SHORT' && f.v2.get(c.id)!.final && f.v2.get(c.id)!.fillAt !== null && f.variants.get(c.id)?.old.final && f.variants.get(c.id)?.closeFix.final);
    expect(sc.rows.at(-1)!.unknown).toBe(shortsFilled.length);
  });
});

describe('BTC 4h reader (server.ts starts it, 2026-11-18 owner approval)', () => {
  /** A fake klines endpoint over constant bars up to the forming one at `t()`; no network. */
  const fakeKlines = (t: () => number, urls: string[]) => async (u: string) => {
    urls.push(u);
    const q = new URL(u), lastOpen = Math.floor(t() / FOUR_H_MS) * FOUR_H_MS; // the forming bar
    const limit = Number(q.searchParams.get('limit'));
    const from = q.searchParams.get('startTime') ? Number(q.searchParams.get('startTime')) : lastOpen - (limit - 1) * FOUR_H_MS;
    const out: unknown[][] = [];
    for (let o = from; o <= lastOpen && out.length < limit; o += FOUR_H_MS) out.push([o, '1', '1', '1', '1', '0']);
    return out;
  };
  it('reads 200 bars first (weight 2), then tops up 10 at a time only after a new 4h bar has closed; keeps closed bars only', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'btc4h-'));
    let t = Date.UTC(2026, 10, 18, 5, 30);
    const urls: string[] = [];
    const svc = createBtc4hService({ dir, fetchJson: fakeKlines(() => t, urls), now: () => t });
    await svc.tick();
    expect(urls[0]).toMatch(/symbol=BTCUSDT&interval=4h&limit=200$/);
    expect(svc.bars()).toHaveLength(199); // the forming bar is left out
    await svc.tick();
    expect(urls).toHaveLength(1); // nothing new closed
    t += 3 * FOUR_H_MS; // three more bars closed (08:00, 12:00, 16:00 UTC)
    await svc.tick();
    expect(urls[1]).toMatch(/startTime=\d+&limit=10$/);
    expect(svc.bars()).toHaveLength(202);
    const disk = JSON.parse(await readFile(path.join(dir, 'btc-4h.json'), 'utf8'));
    expect(disk.bars).toHaveLength(202);
    // a failure leaves the bars as they were
    const broken = createBtc4hService({ dir, fetchJson: async () => { throw new Error('HTTP 429'); }, now: () => t + FOUR_H_MS });
    await broken.tick();
    expect(broken.bars()).toHaveLength(202);
  });
  it('since_ms = the first 4h close after the reader is first on, written once; a restart keeps it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'btc4h-'));
    let t = Date.UTC(2026, 10, 18, 9, 41);
    const svc = createBtc4hService({ dir, fetchJson: fakeKlines(() => t, []), now: () => t });
    expect(svc.sinceMs()).toBeNull(); // not run yet
    await svc.tick();
    expect(svc.sinceMs()).toBe(Date.UTC(2026, 10, 18, 12)); // 21:00 KST
    const onDisk = JSON.parse(await readFile(path.join(dir, BTC4H_SINCE_FILE), 'utf8'));
    expect(onDisk).toMatchObject({ v: 1, sinceMs: Date.UTC(2026, 10, 18, 12), firstOnAt: Date.UTC(2026, 10, 18, 9, 41) });
    t += 3 * 24 * 3_600_000; // a restart days later
    const again = createBtc4hService({ dir, fetchJson: fakeKlines(() => t, []), now: () => t });
    await again.tick();
    expect(again.sinceMs()).toBe(Date.UTC(2026, 10, 18, 12));
    expect(await readFile(path.join(dir, BTC4H_SINCE_FILE), 'utf8')).toBe(JSON.stringify(onDisk));
    // the first 199 bars all closed before since_ms: none of them is judged
    const bars = again.bars(), since = again.sinceMs()!;
    expect(bars.filter((b) => b[0] + FOUR_H_MS < since).length).toBeGreaterThanOrEqual(199);
    for (const b of bars) if (b[0] + 3 * FOUR_H_MS < since) expect(btcDown4h(bars, b[0] + FOUR_H_MS, { since })).toBeNull();
  });
  it('the shared IP budget: over 1800 this minute or a cooldown skips the round (no read), and it backs off', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'btc4h-'));
    let t = Date.UTC(2026, 10, 18, 5, 30, 10);
    const urls: string[] = [];
    let peek = { used: 1801, cooldownUntil: 0 };
    const svc = createBtc4hService({ dir, fetchJson: fakeKlines(() => t, urls), budget: { peek: async () => peek }, now: () => t });
    await svc.tick();
    expect(urls).toHaveLength(0); // 1801 > 1800
    peek = { used: 1800, cooldownUntil: 0 };
    t += 20_000; await svc.tick();
    expect(urls).toHaveLength(0); // still backing off until the next minute
    t = Date.UTC(2026, 10, 18, 5, 31); await svc.tick();
    expect(urls).toHaveLength(1); // 1800 is not over
    t += 3 * FOUR_H_MS;
    peek = { used: 0, cooldownUntil: t + 10 * 60_000 };
    await svc.tick();
    t += 5 * 60_000; peek = { used: 0, cooldownUntil: 0 }; await svc.tick(); // the cooldown read before still holds
    expect(urls).toHaveLength(1);
    t += 6 * 60_000; await svc.tick();
    expect(urls).toHaveLength(2);
  });
  it('a pool "every host limited" answer pauses until its end; a rate-limit answer at least 5 min', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'btc4h-'));
    let t = Date.UTC(2026, 10, 18, 5, 30);
    let calls = 0;
    const busy = Object.assign(new Error('binance pool: every host limited'), { until: t + 20 * 60_000 });
    const svc = createBtc4hService({ dir, fetchJson: async () => { calls++; throw busy; }, now: () => t });
    await svc.tick();
    t += 19 * 60_000; await svc.tick();
    expect(calls).toBe(1);
    t += 2 * 60_000; await svc.tick();
    expect(calls).toBe(2);
  });
  it('a bar read only after its own 4h had passed (closed at/after since_ms) is kept as missed → judged unknown', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'btc4h-'));
    let t = Date.UTC(2026, 10, 18, 5, 30);
    const svc = createBtc4hService({ dir, fetchJson: fakeKlines(() => t, []), now: () => t });
    await svc.tick(); // since = 08:00 UTC
    t = Date.UTC(2026, 10, 18, 8, 1); await svc.tick(); // the 04:00 bar (close 08:00 = since) on time
    expect(svc.missed()).toEqual([]);
    t = Date.UTC(2026, 10, 18, 20, 1); await svc.tick(); // down from 08:01 to 20:00: 08:00 and 12:00 bars came late, 16:00 on time
    expect(svc.missed()).toEqual([Date.UTC(2026, 10, 18, 8), Date.UTC(2026, 10, 18, 12)]);
    const again = createBtc4hService({ dir, fetchJson: fakeKlines(() => t, []), now: () => t });
    await again.tick();
    expect(again.missed()).toEqual(svc.missed());
  });
  it('mergeBars keeps order, drops repeats, forming and bad bars', () => {
    const have = barsOf([1, 2, 3]);
    const got: Bar[] = [...barsOf([3, 4, 5], B0 + 2 * FOUR_H_MS), [B0 + 5 * FOUR_H_MS, 1, 1, 1, NaN]];
    expect(mergeBars(have, got, B0 + 5 * FOUR_H_MS).map((b) => b[4])).toEqual([1, 2, 3, 4, 5]);
    expect(mergeBars(have, got, B0 + 4 * FOUR_H_MS + 1).map((b) => b[4])).toEqual([1, 2, 3, 4]);
  });
});
