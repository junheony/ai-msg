import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { advanceSetup, backoffUntil, BACKOFF_BASE_MS, bannedUntil, createEntryPlanService, FINDER_CHUNK, isRateLimited, decorateRow, FOUR_H_MS, freezeBlocked, freezeScenario, gradeRow, lastClosedBarClose, liveTouch, mergeUniverse, pickBatch, PRIORITY_FRESH_MS, PRIORITY_SLOTS, ROTATION_PER_TICK, triggerTypeOf, zoneGone, SR_BASE, type Bar, type FinderRow, type FinderScenario } from './entryPlan';

const T0 = lastClosedBarClose(Date.UTC(2026, 10, 9, 13)) + 600_000;
const LONG: FinderScenario = { dir: 'LONG', entry: 0.1, sl: 0.09, t1: 0.13, t2: 0.15, R1: 3, R2: 5, warn: [], Rbest: 5, ok: true };
const row = (over: Partial<FinderRow> = {}): FinderRow => ({ sym: 'ARIA', price: 0.11, atr: 0.01, sup: [0.1, 0.09], res: [0.13, 0.15], scenarios: [LONG], best: LONG, ...over });
const bar = (closeAt: number, h: number, l: number, c: number): Bar => [closeAt - FOUR_H_MS, c, h, l, c];

describe('freeze rules', () => {
  it('one card per coin·direction·zone: blocked while the same one is active, or the same key is still in its window (the scan/tick race)', () => {
    const f = freezeScenario(row(), LONG, T0, 0.11);
    expect(freezeBlocked([f], [], f.sym, 'LONG', f.key, T0)).toBe(true);
    expect(freezeBlocked([], [f], f.sym, 'LONG', f.key, T0 + 1200)).toBe(true);
    expect(freezeBlocked([], [f], f.sym, 'LONG', f.key, f.expiresAt)).toBe(false); // window over, signal bar new
    expect(freezeBlocked([], [f], f.sym, 'LONG', 'ARIA:LONG:S0.200000', T0 + 7 * FOUR_H_MS)).toBe(false);
    expect(freezeBlocked([], [], f.sym, 'LONG', f.key, T0)).toBe(false);
  });
  it('records 4H, signal bar, trigger, 6-bar expiry and invalidation at the stop', () => {
    const f = freezeScenario(row(), LONG, T0, 0.11);
    expect(f.key).toBe('ARIA:LONG:S0.100000');
    expect(f.signalBarClose).toBe(lastClosedBarClose(T0));
    expect(f.expiresAt).toBe(f.signalBarClose + 6 * FOUR_H_MS);
    expect(f.triggerType).toBe('zone_touch');
    expect(f.invalidation).toEqual({ side: 'close_below', level: 0.09 });
  });
  it('the trigger is a limit from the right side, a close back through it from the wrong side', () => {
    expect(triggerTypeOf('LONG', 0.1, 0.12)).toBe('zone_touch');
    expect(triggerTypeOf('LONG', 0.1, 0.09)).toBe('close_reclaim');
    expect(triggerTypeOf('SHORT', 0.1, 0.09)).toBe('zone_touch');
    expect(triggerTypeOf('SHORT', 0.1, 0.12)).toBe('close_rejection');
  });
  it('a pending setup: touch triggers; a close beyond the stop invalidates; no touch expires', () => {
    const base = () => freezeScenario(row(), LONG, T0, 0.11), c = lastClosedBarClose(T0);
    expect(advanceSetup(base(), [bar(c + 2 * FOUR_H_MS, 0.12, 0.099, 0.105)], T0 + 2 * FOUR_H_MS).status).toBe('triggered'); // a bar opened after the freeze
    expect(advanceSetup(base(), [bar(c + FOUR_H_MS, 0.12, 0.08, 0.085)], T0 + FOUR_H_MS).status).toBe('invalidated');
    expect(advanceSetup(base(), [], c + 7 * FOUR_H_MS).status).toBe('expired');
  });
  it('no backfill: a low from before the freeze does not fill a limit; a touch on a later bar does', () => {
    const c = lastClosedBarClose(T0);
    const f = () => freezeScenario(row(), LONG, T0, 0.11); // frozen mid-bar, price 0.11 above the 0.1 limit
    expect(f().triggerType).toBe('zone_touch');
    const inProgress = bar(c + FOUR_H_MS, 0.12, 0.095, 0.105); // opens at c < T0: its low 0.095 may predate the card
    expect(advanceSetup(f(), [inProgress], T0 + FOUR_H_MS).status).toBe('pending');
    expect(advanceSetup(f(), [inProgress, bar(c + 2 * FOUR_H_MS, 0.12, 0.099, 0.105)], T0 + 2 * FOUR_H_MS).status).toBe('triggered');
  });
  it('2026-11-15 fixes: the fill bar can stop a limit but not reach its target; a bar from the expiry on expires before it can invalidate', () => {
    const c = lastClosedBarClose(T0), f = () => freezeScenario(row(), LONG, T0, 0.11);
    expect(advanceSetup(f(), [bar(c + 2 * FOUR_H_MS, 0.12, 0.085, 0.105)], T0 + 2 * FOUR_H_MS).status).toBe('stopped'); // touch and stop in one bar
    const g = advanceSetup(f(), [bar(c + 2 * FOUR_H_MS, 0.14, 0.099, 0.12)], T0 + 2 * FOUR_H_MS); // its high 0.14 may predate the fill
    expect(g.status).toBe('triggered'); expect(g.t1Hit).toBe(false);
    const late = f();
    expect(advanceSetup(late, [bar(late.expiresAt + FOUR_H_MS, 0.12, 0.08, 0.085)], late.expiresAt + FOUR_H_MS).status).toBe('expired');
  });
  it('close_reclaim still triggers on the close of the bar in progress (a close is after the freeze)', () => {
    const c = lastClosedBarClose(T0), g = freezeScenario(row(), LONG, T0, 0.09);
    expect(g.triggerType).toBe('close_reclaim');
    expect(advanceSetup(g, [bar(c + FOUR_H_MS, 0.12, 0.095, 0.105)], T0 + FOUR_H_MS).status).toBe('triggered');
  });
  it('a triggered setup: the stop wins inside one bar, then t2 ends it', () => {
    const c = lastClosedBarClose(T0);
    const t = () => { const f = freezeScenario(row(), LONG, T0, 0.11); f.status = 'triggered'; f.statusAt = c; return f; }; // filled at the close of bar c
    expect(advanceSetup(t(), [bar(c + FOUR_H_MS, 0.16, 0.08, 0.12)], T0).status).toBe('stopped');
    const f = advanceSetup(t(), [bar(c + FOUR_H_MS, 0.14, 0.1, 0.13)], T0);
    expect(f.status).toBe('triggered'); expect(f.t1Hit).toBe(true);
    expect(advanceSetup(f, [bar(c + 2 * FOUR_H_MS, 0.16, 0.12, 0.15)], T0).status).toBe('target');
  });
  it('liveTouch only fills a limit', () => {
    const f = freezeScenario(row(), LONG, T0, 0.11); liveTouch(f, 0.099, T0 + 1); expect(f.status).toBe('triggered');
    const g = freezeScenario(row(), LONG, T0, 0.09); liveTouch(g, 0.08, T0 + 1); expect(g.status).toBe('pending');
  });
  it('a zone is gone only when the finder could have listed it and did not', () => {
    const f = freezeScenario(row(), LONG, T0, 0.11);
    expect(zoneGone(f, row())).toBe(false);
    expect(zoneGone(f, row({ price: 0.102, sup: [0.08, 0.07] }))).toBe(false); // too near the price to be listed
    expect(zoneGone(f, row({ price: 0.13, sup: [0.125, 0.12] }))).toBe(false); // beyond the two nearest
    expect(zoneGone(f, row({ price: 0.13, sup: [0.11, 0.08] }))).toBe(true);
  });
  it('the universe merges crime∩perps with the base lists and counts each', () => {
    const { symbols, counts } = mergeUniverse(['ARIAUSDT', 'NEW', 'NOPERP'], new Set(['ARIAUSDT', 'NEWUSDT']));
    expect(symbols).toContain('NEW'); expect(symbols).toContain('LYN'); expect(symbols).not.toContain('NOPERP');
    expect(counts.crime).toBe(3); expect(counts.crimeEligible).toBe(2); expect(counts.total).toBe(symbols.length);
  });
  it('SR_BASE keeps majors including SOL/XRP/DOGE/BNB/LINK/AVAX on the universe even with an empty crime board', () => {
    const alts = ['SOL', 'XRP', 'DOGE', 'BNB', 'LINK', 'AVAX'];
    expect(SR_BASE).toEqual(expect.arrayContaining(['BTC', 'ETH', ...alts]));
    const { symbols, counts } = mergeUniverse([], new Set());
    for (const s of alts) expect(symbols).toContain(s);
    expect(counts.base).toBe(SR_BASE.length); // FINDER_CORE is a subset of SR_BASE
  });
});

describe('grade (audit X3)', () => {
  // IDOL on 2026-11-10: 1차 R≈1.0, 2차 R≈4.9 → the finder said ok (max(R1, R2) ≥ 2) while the card showed ~1R
  const IDOL: FinderScenario = { dir: 'LONG', entry: 0.1, sl: 0.09, t1: 0.11, t2: 0.149, R1: 1, R2: 4.9, warn: [], Rbest: 4.9, ok: true };
  it('ok follows 1차 순 R ≥ min_R, not the finder\'s max(R1, R2)', () => {
    const g = gradeRow(row({ scenarios: [IDOL], best: IDOL }));
    expect(g.scenarios![0]!.ok).toBe(false); expect(g.best).toBeNull(); expect(g.no_setup).toBe(true);
    const k = gradeRow(row());
    expect(k.scenarios![0]!.ok).toBe(true); expect(k.best?.dir).toBe('LONG'); expect(k.no_setup).toBe(false);
  });
  it('costs count: a gross 2.0R first target is under the 2R gate', () => {
    const edge: FinderScenario = { ...IDOL, t1: 0.12, R1: 2, Rbest: 4.9 };
    expect(gradeRow(row({ scenarios: [edge], best: edge })).scenarios![0]!.ok).toBe(false);
    expect(gradeRow(row({ scenarios: [edge], best: edge }), 1.9).scenarios![0]!.ok).toBe(true);
  });
  it('a frozen setup is graded the same way (stays shown, no longer counted 조건 충족)', () => {
    const f = freezeScenario(row(), IDOL, T0, 0.11);
    const d = decorateRow(row({ scenarios: [], best: null }), [f]);
    expect(d.best?.frozen?.key).toBe(f.key); expect(d.best?.ok).toBe(false);
  });
});

describe('service', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  it('the plan and its R do not move while the finder re-picks levels off a moving price, and survive a restart', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plan-')); dirs.push(dir);
    let price = 0.11, scen = LONG;
    let t = T0;
    const fetchJson = async (url: string): Promise<unknown> => {
      if (url.includes('/lab/api/entries')) return { ts_kst: 'x', cfg: {}, data: [row({ price, scenarios: [scen], best: scen })] };
      if (url.includes('exchangeInfo')) return { symbols: [] };
      if (url.includes('radar')) return { rows: [] };
      if (url.includes('ticker/price')) return [{ symbol: 'ARIAUSDT', price: String(price) }];
      if (url.includes('klines')) return [];
      throw new Error(url);
    };
    const mk = () => createEntryPlanService({ stateDir: dir, fetchJson, now: () => t });
    const svc = mk();
    await svc.tick();
    const a = (await svc.snapshot(['ARIA'])).data[0]!.best!;
    expect(a.frozen?.status).toBe('pending');
    price = 0.104; t += 60_000;
    scen = { ...LONG, entry: 0.095, sl: 0.085, t1: 0.11, t2: 0.12, R1: 0.99, R2: 2.5, Rbest: 2.5 };
    await svc.tick();
    const b = (await svc.snapshot(['ARIA'])).data[0]!.best!;
    expect([b.entry, b.sl, b.t1, b.R1]).toEqual([a.entry, a.sl, a.t1, a.R1]);
    const again = (await mk().tick().then(async () => { const s = mk(); await s.tick(); return s.snapshot(['ARIA']); })).data[0]!.best!;
    expect(again.R1).toBe(a.R1);
  });
  it('a page asking for a coin while the tick scans it freezes one card, not two (the snapshot/tick race: 439 of 882 cards)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plan-')); dirs.push(dir);
    const fetchJson = async (url: string): Promise<unknown> => {
      await new Promise((r) => setTimeout(r, 5)); // every call takes a moment, so both scans sit between check and push
      if (url.includes('/lab/api/entries')) return { ts_kst: 'x', cfg: {}, data: [row({ scenarios: [LONG], best: LONG })] };
      if (url.includes('exchangeInfo')) return { symbols: [] };
      if (url.includes('radar')) return { rows: [] };
      if (url.includes('ticker/price')) return [{ symbol: 'ARIAUSDT', price: '0.11' }];
      return [];
    };
    const svc = createEntryPlanService({ stateDir: dir, fetchJson, now: () => T0 });
    await Promise.all([svc.tick(), svc.snapshot(['ARIA']), svc.snapshot(['ARIA'])]);
    expect((await svc.cards()).filter((f) => f.dir === 'LONG').length).toBe(1);
  });
  it('a scenario the finder calls ok on its second target alone is not frozen', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plan-')); dirs.push(dir);
    const weak: FinderScenario = { ...LONG, t1: 0.11, R1: 1, R2: 4.9, Rbest: 4.9, ok: true };
    const fetchJson = async (url: string): Promise<unknown> => {
      if (url.includes('/lab/api/entries')) return { ts_kst: 'x', cfg: { min_R: 2 }, data: [row({ scenarios: [weak], best: weak })] };
      if (url.includes('exchangeInfo')) return { symbols: [] };
      if (url.includes('radar')) return { rows: [] };
      if (url.includes('ticker/price')) return [{ symbol: 'ARIAUSDT', price: '0.11' }];
      return [];
    };
    const svc = createEntryPlanService({ stateDir: dir, fetchJson, now: () => T0 });
    await svc.tick();
    const r = (await svc.snapshot(['ARIA'])).data[0]!;
    expect(r.best).toBeNull(); expect(r.no_setup).toBe(true); expect(r.scenarios![0]!.frozen).toBeUndefined();
  });

  it('rotates over the whole universe in small equal chunks, no core list first, and every symbol gets its turn', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plan-')); dirs.push(dir);
    const crime = Array.from({ length: 70 }, (_, i) => `Z${String(i).padStart(2, '0')}`);
    const asked: string[][] = [];
    const fetchJson = async (url: string): Promise<unknown> => {
      if (url.includes('/lab/api/entries')) { const syms = new URL(url).searchParams.get('symbols')!.split(','); asked.push(syms); return { ts_kst: 'x', cfg: {}, data: syms.map((sym) => ({ sym, price: 1, atr: 0.1, sup: [], res: [], scenarios: [], best: null, no_setup: true })) }; }
      if (url.includes('exchangeInfo')) return { symbols: crime.map((c) => ({ symbol: `${c}USDT`, contractType: 'PERPETUAL', status: 'TRADING', quoteAsset: 'USDT' })) };
      if (url.includes('radar')) return { rows: crime.map((sym) => ({ sym })) };
      if (url.includes('ticker/price')) return [];
      return [];
    };
    const svc = createEntryPlanService({ stateDir: dir, fetchJson, now: () => T0 });
    await svc.tick();
    const total = (await svc.snapshot(null)).pass.total;
    expect(total).toBeGreaterThan(100); // 70 crime + the base lists, one flat list
    expect(asked[0]).toHaveLength(FINDER_CHUNK);
    expect(asked[0]![0]).toBe([...asked[0]!].sort()[0]); // sorted, not LYN ARIA ELSA… first
    for (let i = 1; i * FINDER_CHUNK < total; i++) await svc.tick();
    expect(asked.every((c) => c.length <= FINDER_CHUNK)).toBe(true);
    const seen = asked.flat();
    expect(new Set(seen).size).toBe(total); expect(seen).toHaveLength(total); // each once per pass
    expect((await svc.snapshot(null)).scanned).toBe(total);
  });
  it('a 418 ban pauses every Binance-bound call, keeps the cached rows and says why; a restart serves the cache', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plan-')); dirs.push(dir);
    let t = T0, banned = false, calls = 0;
    const until = T0 + 20 * 60_000;
    const fetchJson = async (url: string): Promise<unknown> => {
      calls++;
      if (banned && !url.includes('radar')) throw new Error(`HTTP 418 {"code":-1003,"msg":"Way too many requests; IP(1.2.3.4) banned until ${until}."}`);
      if (url.includes('/lab/api/entries')) return { ts_kst: 'x', cfg: {}, data: [row()] };
      if (url.includes('exchangeInfo')) return { symbols: [] };
      if (url.includes('radar')) return { rows: [] };
      if (url.includes('ticker/price')) return [{ symbol: 'ARIAUSDT', price: '0.11' }];
      return [];
    };
    const svc = createEntryPlanService({ stateDir: dir, fetchJson, now: () => t });
    await svc.tick();
    expect((await svc.snapshot(null)).scanned).toBeGreaterThan(0);
    banned = true; t += 11 * 60_000; // universe due again
    await svc.tick();
    const s = await svc.snapshot(null);
    expect(s.lastError).toMatch(/418/); expect(s.backoffUntil).toBeGreaterThanOrEqual(until);
    expect(s.data.some((r) => r.sym === 'ARIA' && r.best)).toBe(true);
    calls = 0; t += 60_000;
    await svc.tick(); await svc.snapshot(['NEWCOIN']);
    expect(calls).toBe(0); // paused: nothing goes out, not even the on-demand coin
    const fresh = createEntryPlanService({ stateDir: dir, fetchJson, now: () => t });
    const r = await fresh.snapshot(null);
    expect(r.scanned).toBeGreaterThan(0); expect(r.cacheAt).toBe(T0); expect(r.data.find((x) => x.sym === 'ARIA')?.best?.frozen).toBeDefined();
  });
  it('with no cache and no scan, active frozen setups still show as cards', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plan-')); dirs.push(dir);
    const f = freezeScenario(row({ sym: 'IDOLUSDT' }), LONG, T0, 0.11);
    writeFileSync(path.join(dir, 'entry-frozen.json'), JSON.stringify({ active: [f], history: [] }));
    const svc = createEntryPlanService({ stateDir: dir, fetchJson: async () => { throw new Error('HTTP 502 {"error":"시세를 받지 못했습니다"}'); }, now: () => T0 });
    await svc.tick();
    const s = await svc.snapshot(null);
    expect(s.scanned).toBe(0); expect(s.frozenOnly).toBe(1); expect(s.lastError).toMatch(/502/);
    expect(s.data[0]).toMatchObject({ sym: 'IDOL', frozenOnly: true }); expect(s.data[0]!.best?.frozen?.status).toBe('pending');
  });
  it('rate-limit parsing and backoff', () => {
    expect(isRateLimited('HTTP 429 x')).toBe(true); expect(isRateLimited('HTTP 404')).toBe(false); expect(isRateLimited('{"code":-1003}')).toBe(true);
    expect(bannedUntil('IP(1.2.3.4) banned until 1794275871432.')).toBe(1794275871432);
    expect(backoffUntil(0, 1, 'HTTP 429')).toBe(BACKOFF_BASE_MS);
    expect(backoffUntil(0, 3, 'HTTP 429')).toBe(4 * BACKOFF_BASE_MS);
    expect(backoffUntil(0, 99, 'HTTP 429')).toBe(30 * 60_000);
    expect(backoffUntil(0, 1, 'banned until 1794275871432')).toBe(1794275871432 + 5_000);
  });
});

describe('priority (owner 2026-11-10: positions → setups → equal rotation)', () => {
  const U = Array.from({ length: 40 }, (_, i) => `C${String(i).padStart(2, '0')}`);
  const never = () => undefined;
  it('due positions first, then due setups (oldest scan first), at most PRIORITY_SLOTS; the rotation fills the rest', () => {
    const scanned: Record<string, number> = { S1: T0 - 60 * 60_000, S2: T0 - 20 * 60_000, S3: T0 - 1_000 };
    const p = pickBatch({ universe: U, cursor: 0, perTick: 10, positions: ['BTCUSDT', 'eth'], setups: ['S2', 'S1', 'S3', 'BTC'], scannedAt: (s) => scanned[s], now: T0 });
    expect(p.prio).toEqual(['BTC', 'ETH', 'S1', 'S2']); // S3 is fresh; BTC once
    expect(p.rotation).toEqual(U.slice(0, 6));
    expect(p.take).toHaveLength(10); expect(p.consumed).toBe(6);
  });
  it('priority never takes the whole tick: the rotation always moves', () => {
    const many = Array.from({ length: 30 }, (_, i) => `P${i}`);
    const p = pickBatch({ universe: U, cursor: 35, perTick: ROTATION_PER_TICK, positions: many, setups: many, scannedAt: never, now: T0 });
    expect(p.prio).toHaveLength(PRIORITY_SLOTS);
    expect(p.rotation).toEqual(['C35', 'C36', 'C37', 'C38', 'C39']);
    expect(pickBatch({ universe: U, cursor: 38, perTick: 10, positions: [], setups: [], scannedAt: never, now: T0 }).rotation).toEqual(['C38', 'C39']); // the pass ends; no wrap inside a tick
  });
  it('the rotation is one flat list: a priority coin met at the cursor is passed (scanned anyway), nobody else is skipped', () => {
    const p = pickBatch({ universe: U, cursor: 2, perTick: 4, positions: ['C03'], setups: [], scannedAt: never, now: T0 });
    expect(p.prio).toEqual(['C03']);
    expect(p.rotation).toEqual(['C02', 'C04', 'C05']); expect(p.consumed).toBe(4);
  });
  it('a position scanned within 5 min is not due; a setup within 15 min is not due', () => {
    const p = pickBatch({ universe: U, cursor: 0, perTick: 10, positions: ['A1'], setups: ['B1'], scannedAt: (s) => (s === 'A1' ? T0 - PRIORITY_FRESH_MS.position + 1 : T0 - PRIORITY_FRESH_MS.setup + 1), now: T0 });
    expect(p.prio).toEqual([]); expect(p.rotation).toHaveLength(10);
  });

  it('service: my open position coin goes out in the first chunk, setups next, the rotation keeps moving; the snapshot says so', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plan-')); 
    try {
      const crime = Array.from({ length: 60 }, (_, i) => `Z${String(i).padStart(2, '0')}`);
      const asked: string[][] = [];
      const fetchJson = async (url: string): Promise<unknown> => {
        if (url.includes('/lab/api/entries')) {
          const syms = new URL(url).searchParams.get('symbols')!.split(','); asked.push(syms);
          return { ts_kst: 'x', cfg: {}, data: syms.map((sym) => (sym === 'Z50' ? row({ sym }) : { sym, price: 1, atr: 0.1, sup: [], res: [], scenarios: [], best: null, no_setup: true })) };
        }
        if (url.includes('exchangeInfo')) return { symbols: crime.map((c) => ({ symbol: `${c}USDT`, contractType: 'PERPETUAL', status: 'TRADING', quoteAsset: 'USDT' })) };
        if (url.includes('radar')) return { rows: crime.map((sym) => ({ sym })) };
        return [];
      };
      let t = T0;
      const egress = [{ id: 'aws', label: 'AWS', via: 'socks' as const, state: 'ok' as const, used: 40, cap: 1500, backoffUntil: null, lastError: null, lastOkAt: T0, requests: 3 }];
      const svc = createEntryPlanService({ stateDir: dir, fetchJson, now: () => t, positions: () => ['Z59'], egress: () => egress });
      await svc.tick();
      expect(asked[0]![0]).toBe('Z59');
      expect(asked[0]).toHaveLength(ROTATION_PER_TICK);
      // the rotation reaches Z50, which has a setup: from then on it is a priority coin, re-scanned when due
      for (let i = 0; i < 20 && !asked.flat().includes('Z50'); i++) { t += 60_000; await svc.tick(); }
      const snap = await svc.snapshot(null);
      expect(snap.prio.positions).toBe(1); expect(snap.prio.setups).toBeGreaterThanOrEqual(1);
      expect(snap.egress).toEqual(egress);
      const cursorBefore = snap.pass.cursor;
      t += PRIORITY_FRESH_MS.setup; await svc.tick();
      expect(asked.at(-1)!.slice(0, 2)).toEqual(['Z59', 'Z50']);
      const after = await svc.snapshot(null);
      expect(after.prio.lastTick).toEqual(['Z59', 'Z50']);
      expect(after.pass.cursor).not.toBe(cursorBefore);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
