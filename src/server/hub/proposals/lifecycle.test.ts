import { describe, expect, it } from 'vitest';
import type { Bar5, Proposal } from '../../../shared/proposal-types';
import { BAR_MS } from './rules';
import { advance, estimateFunding, expireByClock, freeze, isOpen, summarize } from './lifecycle';
import { aProposal, T0 } from './testkit';

const bar = (i: number, o: number, h: number, l: number, c: number): Bar5 => ({ t: T0 + i * BAR_MS, o, h, l, c, buy: null, sell: null, oi: null });
/** A hand-set long: level = entry 100, stop 99, T1 101.3, T2 102.5. */
const long = (over: Partial<Proposal> = {}): Proposal => ({
  ...aProposal(), trigger: 'close_reclaim', dir: 'LONG', level: 100, entry: 100, sl: 99, t1: 101.3, t2: 102.5, touchTol: 0.2,
  signalClose: T0, checkedTo: T0, expiresAt: T0 + 24 * BAR_MS, maxHoldAt: T0 + 96 * BAR_MS, fundingRate: 0, status: 'pending', fill: null, firedAt: null, result: null, ...over,
});
const short = (over: Partial<Proposal> = {}): Proposal => long({ dir: 'SHORT', sl: 101, t1: 98.7, t2: 97.5, ...over });

describe('freeze', () => {
  it('records the version, window and the estimate flag; starts pending', () => {
    const p = aProposal();
    expect(p.ver).toBe(1); expect(p.status).toBe('pending'); expect(p.estimated).toBe(true);
    expect(p.expiresAt).toBe(p.signalClose + 24 * BAR_MS);
    expect(p.maxHoldAt).toBe(p.signalClose + 96 * BAR_MS);
    expect(p.id).toBe(`ARIA:LONG:${p.kind}:${p.signalClose}`);
  });
  it('advance never touches the frozen levels or the version', () => {
    const p = long(); const frozen = { entry: p.entry, sl: p.sl, t1: p.t1, t2: p.t2, ver: p.ver, condition: p.condition };
    advance(p, [bar(0, 99.9, 100.6, 99.8, 100.4), bar(1, 100.4, 101.5, 100.3, 101.4)]);
    expect({ entry: p.entry, sl: p.sl, t1: p.t1, t2: p.t2, ver: p.ver, condition: p.condition }).toEqual(frozen);
  });
});

describe('advance — close_reclaim', () => {
  it('waits while no bar closes above the level', () => {
    const p = advance(long(), [bar(0, 99.6, 100.2, 99.5, 99.9)]);
    expect(p.status).toBe('pending'); expect(p.fill).toBeNull();
  });
  it('fires at the close above the level, then hits T1 → target with positive net R below gross', () => {
    const p = advance(long(), [bar(0, 99.9, 100.3, 99.8, 100.2), bar(1, 100.2, 101.4, 100.1, 101.2)]);
    expect(p.status).toBe('target'); expect(p.fill).toBe(100.2); expect(p.result!.exit).toBe(101.3);
    expect(p.result!.r).toBeGreaterThan(0); expect(p.result!.r).toBeLessThan(p.result!.grossR);
  });
  it('stop is checked before the target inside one bar', () => {
    const p = advance(long(), [bar(0, 99.9, 100.3, 99.8, 100.2), bar(1, 100.2, 101.6, 98.9, 100)]);
    expect(p.status).toBe('stopped'); expect(p.result!.exit).toBe(99);
  });
  it('a gap down through the stop exits at the open, not at the stop', () => {
    const p = advance(long(), [bar(0, 99.9, 100.3, 99.8, 100.2), bar(1, 98.5, 98.7, 98.2, 98.4)]);
    expect(p.status).toBe('stopped'); expect(p.result!.exit).toBe(98.5);
    expect(p.result!.r).toBeLessThan(-1);
  });
  it('a close below the stop before any fill invalidates', () => {
    const p = advance(long(), [bar(0, 99.9, 100, 98.6, 98.8)]);
    expect(p.status).toBe('invalidated'); expect(p.result).toBeNull();
  });
  it('chase guard: a fill already past T1 or >0.5R from the frozen entry is invalidated', () => {
    expect(advance(long(), [bar(0, 100, 102, 99.9, 101.5)]).status).toBe('invalidated');
    expect(advance(long(), [bar(0, 100, 100.8, 99.9, 100.7)]).status).toBe('invalidated');
  });
  it('pending expires once the window has passed', () => {
    const p = long(); const bars = Array.from({ length: 26 }, (_, i) => bar(i, 99.5, 99.8, 99.3, 99.5));
    advance(p, bars);
    expect(p.status).toBe('expired'); expect(p.statusAt).toBe(p.expiresAt);
  });
  it('a fired position still open at maxHold is closed at market as a timeout', () => {
    const p = long({ maxHoldAt: T0 + 4 * BAR_MS });
    advance(p, [bar(0, 99.9, 100.3, 99.8, 100.2), bar(1, 100.2, 100.5, 100, 100.3), bar(2, 100.3, 100.6, 100.1, 100.4), bar(3, 100.4, 100.6, 100.2, 100.45)]);
    expect(p.status).toBe('expired'); expect(p.result!.outcome).toBe('timeout'); expect(p.result!.exit).toBe(100.45);
  });
  it('bars already consumed (closeAt ≤ checkedTo) are ignored, so a replay is idempotent', () => {
    const bars = [bar(0, 99.9, 100.3, 99.8, 100.2), bar(1, 100.2, 101.4, 100.1, 101.2)];
    const once = advance(long(), bars); const snap = JSON.stringify(once);
    expect(JSON.stringify(advance(once, bars))).toBe(snap);
  });
});

describe('advance — short, reject, zone_touch', () => {
  it('a short mirrors the long', () => {
    const p = advance(short(), [bar(0, 100.1, 100.2, 99.7, 99.8), bar(1, 99.8, 99.9, 98.6, 98.8)]);
    expect(p.status).toBe('target'); expect(p.result!.exit).toBe(98.7); expect(p.result!.r).toBeGreaterThan(0);
  });
  it('reject: a retest that closes back away fires; one that closes through does not', () => {
    const ok = advance(long({ trigger: 'reject' }), [bar(0, 100.4, 100.5, 99.9, 100.3)]);
    expect(ok.status).toBe('triggered'); expect(ok.fill).toBe(100.3);
    expect(advance(long({ trigger: 'reject' }), [bar(0, 100.4, 100.5, 99.5, 99.7)]).status).toBe('pending');
  });
  it('zone_touch fills at the level when price trades to it; no target credit in the fill bar', () => {
    const p = advance(long({ trigger: 'zone_touch' }), [bar(0, 100.6, 101.5, 99.95, 101.2)]);
    expect(p.status).toBe('triggered'); expect(p.fill).toBe(100);
  });
  it('zone_touch: the fill bar that also trades through the stop is a stop-out, not an invalidation', () => {
    const p = advance(long({ trigger: 'zone_touch' }), [bar(0, 100.5, 100.6, 98.8, 98.9)]);
    expect(p.status).toBe('stopped'); expect(p.result!.exit).toBe(99); expect(p.result!.r).toBeLessThan(-1);
  });
});

describe('scoring', () => {
  it('a stop is worse than −1R by the costs; costs are fee both sides + slippage', () => {
    const p = advance(long(), [bar(0, 99.9, 100.3, 99.8, 100.2), bar(1, 100.2, 100.3, 98.9, 99)]);
    expect(p.result!.grossR).toBeCloseTo((99 - 100.2) / 1, 6);
    expect(p.result!.costR).toBeGreaterThan(0); expect(p.result!.r).toBeCloseTo(p.result!.grossR - p.result!.costR - p.result!.fundingR, 9);
  });
  it('funding: a long pays a positive rate at each funding time held, a short receives it', () => {
    const sum = (from: number, to: number) => (from < T0 + 3 * BAR_MS && to >= T0 + 3 * BAR_MS ? 0.01 : 0);
    const l = advance(long({ maxHoldAt: T0 + 5 * BAR_MS }), [bar(0, 99.9, 100.3, 99.8, 100.2), bar(1, 100.2, 100.4, 100, 100.2), bar(2, 100.2, 100.4, 100, 100.2), bar(3, 100.2, 100.4, 100, 100.2), bar(4, 100.2, 100.4, 100, 100.2)], sum);
    const s = advance(short({ maxHoldAt: T0 + 5 * BAR_MS }), [bar(0, 100.1, 100.2, 99.7, 99.8), bar(1, 99.8, 100, 99.6, 99.8), bar(2, 99.8, 100, 99.6, 99.8), bar(3, 99.8, 100, 99.6, 99.8), bar(4, 99.8, 100, 99.6, 99.8)], sum);
    expect(l.result!.fundingR).toBeGreaterThan(0); expect(s.result!.fundingR).toBeLessThan(0);
  });
  it('estimateFunding counts 8h boundaries in (from, to]', () => {
    const H = 3_600_000, e = estimateFunding(0.0001);
    expect(e(7 * H, 9 * H)).toBeCloseTo(0.0001, 12); expect(e(1 * H, 7 * H)).toBe(0); expect(e(0, 24 * H)).toBeCloseTo(0.0003, 12);
  });
  it('expireByClock only ever moves a stale pending item', () => {
    const p = long(); expect(expireByClock(p, p.expiresAt).status).toBe('pending');
    expect(expireByClock(p, p.expiresAt + BAR_MS).status).toBe('expired');
    const t = long({ status: 'triggered' }); expect(expireByClock(t, t.expiresAt + 10 * BAR_MS).status).toBe('triggered');
    expect(isOpen(t)).toBe(true);
  });
  it('summarize: wins, losses, timeouts, hit rate and mean R come from the same list', () => {
    const r = (outcome: 'target' | 'stopped' | 'timeout', r: number) => ({ result: { outcome, r } as never });
    const s = summarize([r('target', 1), r('target', 0.8), r('stopped', -1.1), r('timeout', 0.1), { result: null }]);
    expect(s).toMatchObject({ n: 4, wins: 2, losses: 1, timeouts: 1, hitRate: 0.5 });
    expect(s.avgR).toBeCloseTo(0.2, 9); expect(s.sumR).toBeCloseTo(0.8, 9);
    expect(summarize([])).toMatchObject({ n: 0, hitRate: null, avgR: null });
  });
});
