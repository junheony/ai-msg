import { describe, expect, it } from 'vitest';
import { EMPTY_EVENTS, parseEventProposal, parseEventRanking } from './event-proposals';

const NOW = Date.parse('2026-12-04T21:00:00+09:00');
const full = {
  id: 'liq_flush:LDO:1', sym: 'LDOUSDT', dir: 'LONG', family: 'liq_flush', familyVer: 1, kind: 'liq_flush', trigger: 'event',
  createdAt: NOW - 3_600_000, entry: 0.842, status: 'triggered', holdH: 72, exitRule: 'T+72h 5분 봉 시가', stop: null,
  prereg: { id: 'p1', sha256: '826e4214c0ffee' }, triggerCtx: { z1: -4.2, r1: -0.064, atrPct: 5.8, oiChg1h: -0.031, oiNow: 1, oiPrev: 2 },
  context: { regime: { trend: '하락장', volTercile: 3, btc4h: -1.4, marketFlush: true }, funding: { rate: -0.0002, z: -1.2 }, basisZ: -0.4, lsTopZ: 0.3, owner: { nearestSupport: 0.82, nearestResistance: null, distAtr: 0.8, src: '오너 지지선' }, flags: ['시장 동반 급락', 7] },
  score: { expNetPct: 3.6, lo95Pct: 1.2, maePctP80: 4.1, rr: 0.88, rank: 1, nHist: 1722, bucket: '하락장' }, reasons: ['a', 'b', 'c', 'd'], verify: 'shadow',
};

describe('parseEventProposal', () => {
  it('reads the draft schema as is: score and reasons come through untouched, exit time is only creation + hold', () => {
    const p = parseEventProposal(full)!;
    expect(p.sym).toBe('LDOUSDT'); expect(p.family).toBe('liq_flush'); expect(p.status).toBe('holding');
    expect(p.score).toEqual({ expNetPct: 3.6, lo95Pct: 1.2, maePctP80: 4.1, rr: 0.88, rank: 1, nHist: 1722, bucket: '하락장' });
    expect(p.reasons).toEqual(['a', 'b', 'c']); expect(p.verify).toBe('shadow');
    expect(p.exitAt).toBe(NOW - 3_600_000 + 72 * 3_600_000);
    expect(p.context!.flags).toEqual(['시장 동반 급락']); expect(p.context!.fundingZ).toBe(-1.2); expect(p.context!.owner!.distAtr).toBe(0.8);
    expect(p.prereg!.sha256).toBe('826e4214c0ffee'); expect(p.stop).toBeNull();
  });
  it('does not make a score up: missing score stays null', () => {
    const p = parseEventProposal({ sym: 'X', dir: 'LONG', family: 'f' })!;
    expect(p.score).toBeNull(); expect(p.verify).toBeNull(); expect(p.reasons).toEqual([]); expect(p.exitAt).toBeNull();
  });
  it('skips what is not a proposal and what has the wrong shape; an unknown verify word is null', () => {
    expect(parseEventProposal(null)).toBeNull(); expect(parseEventProposal({ sym: 'X', dir: 'UP', family: 'f' })).toBeNull(); expect(parseEventProposal({ sym: 'X', dir: 'LONG' })).toBeNull();
    const p = parseEventProposal({ ...full, verify: 'bogus', score: { rr: 'x', lo95Pct: 1 }, entry: '1', createdAt: 'now' })!;
    expect(p.verify).toBeNull(); expect(p.score!.rr).toBeNull(); expect(p.score!.lo95Pct).toBe(1); expect(p.entry).toBeNull(); expect(p.createdAt).toBeNull();
  });
  it('seconds are taken as seconds; unknown extra fields are ignored', () => {
    const p = parseEventProposal({ ...full, createdAt: 1_796_000_000, newField: { deep: 1 } })!;
    expect(p.createdAt).toBe(1_796_000_000_000);
  });
});

describe('parseEventRanking', () => {
  it('reads a bare array, or proposals / rows / events; missing or junk = empty', () => {
    expect(parseEventRanking([full], NOW).rows).toHaveLength(1);
    for (const k of ['proposals', 'rows', 'events']) expect(parseEventRanking({ [k]: [full] }, NOW).rows).toHaveLength(1);
    expect(parseEventRanking(null, NOW)).toBe(EMPTY_EVENTS); expect(parseEventRanking('x', NOW)).toBe(EMPTY_EVENTS);
    expect(parseEventRanking({}, NOW).rows).toEqual([]);
  });
  it('the file\'s own rank wins; without it: verify state, then lower bound, then R:R', () => {
    const mk = (id: string, verify: string, lo: number | null, rr: number | null, rank?: number) => ({ ...full, id, sym: id, verify, score: { lo95Pct: lo, rr, rank } });
    const noRank = parseEventRanking({ rows: [mk('B', 'shadow', 1, 1), mk('A', 'validated', -1, 0), mk('C', 'shadow', 2, 0), mk('D', 'failed', 9, 9), mk('E', 'shadow', 2, 3)] }, NOW).rows.map((r) => r.id);
    expect(noRank).toEqual(['A', 'E', 'C', 'B', 'D']);
    const ranked = parseEventRanking({ rows: [mk('B', 'shadow', 1, 1, 2), mk('A', 'failed', -1, 0, 1)] }, NOW).rows.map((r) => r.id);
    expect(ranked).toEqual(['A', 'B']);
  });
  it('stale after two hours; forward paper by family is passed through', () => {
    expect(parseEventRanking({ at: NOW - 3 * 3_600_000, rows: [] }, NOW).state).toBe('stale');
    const r = parseEventRanking({ at: NOW, forward: { liq_flush: { n: 12, meanPct: 0.8, lo95Pct: -0.4 }, bad: 3 }, rows: [] }, NOW);
    expect(r.state).toBe('ready'); expect(r.forward).toEqual({ liq_flush: { n: 12, meanPct: 0.8, lo95Pct: -0.4 } });
  });
  it('caps the list at 60 rows', () => {
    expect(parseEventRanking({ rows: Array.from({ length: 80 }, (_, i) => ({ ...full, id: `i${i}` })) }, NOW).rows).toHaveLength(60);
  });
});
