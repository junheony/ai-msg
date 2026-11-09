import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { advanceSetup, createEntryPlanService, FOUR_H_MS, freezeScenario, lastClosedBarClose, liveTouch, mergeUniverse, triggerTypeOf, zoneGone, type Bar, type FinderRow, type FinderScenario } from './entryPlan';

const T0 = lastClosedBarClose(Date.UTC(2026, 10, 9, 13)) + 600_000;
const LONG: FinderScenario = { dir: 'LONG', entry: 0.1, sl: 0.09, t1: 0.13, t2: 0.15, R1: 3, R2: 5, warn: [], Rbest: 5, ok: true };
const row = (over: Partial<FinderRow> = {}): FinderRow => ({ sym: 'ARIA', price: 0.11, atr: 0.01, sup: [0.1, 0.09], res: [0.13, 0.15], scenarios: [LONG], best: LONG, ...over });
const bar = (closeAt: number, h: number, l: number, c: number): Bar => [closeAt - FOUR_H_MS, c, h, l, c];

describe('freeze rules', () => {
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
    expect(advanceSetup(base(), [bar(c + FOUR_H_MS, 0.12, 0.099, 0.105)], T0 + FOUR_H_MS).status).toBe('triggered');
    expect(advanceSetup(base(), [bar(c + FOUR_H_MS, 0.12, 0.08, 0.085)], T0 + FOUR_H_MS).status).toBe('invalidated');
    expect(advanceSetup(base(), [], c + 7 * FOUR_H_MS).status).toBe('expired');
  });
  it('a triggered setup: the stop wins inside one bar, then t2 ends it', () => {
    const c = lastClosedBarClose(T0);
    const t = () => { const f = freezeScenario(row(), LONG, T0, 0.11); f.status = 'triggered'; return f; };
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
});
