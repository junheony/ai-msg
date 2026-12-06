import { describe, expect, it } from 'vitest';
import { buildBook, cleanResearch, dayOfKst, kstDay, newestSnapshot, snapshotAgeH, type RawProposal, type RawResult } from './sr-paper';

const NOW = Date.parse('2026-12-04T12:00:00Z'); // 12/04 21:00 KST
const meta = { label: '기준 북', rule: '규칙' };
const prop = (id: string, symbol: string, side: string, ts: string, ms: number): RawProposal => ({ id, symbol, side, entry: 1, sl: 0.9, tp: 1.2, rr: 2, ts_kst: ts, ts_ms: ms });

describe('buildBook', () => {
  const props = [
    prop('a', 'AAAUSDT', 'long', '2026-12-02 01:24 KST', 1), prop('b', 'BBBUSDT', 'short', '2026-12-02 01:24 KST', 2),
    prop('c', 'CCCUSDT', 'long', '2026-12-03 09:18 KST', 3), prop('d', 'DDDUSDT', 'short', '2026-12-04 09:00 KST', 4),
  ];
  const results: RawResult[] = [
    { id: 'a', status: 'sl', net_R: -1.02, exit_ts: 10, resolved_kst: '2026-12-03 09:18 KST' },
    { id: 'b', status: 'expired' },
    { id: 'c', status: 'tp', net_R: 1.5, exit_ts: 20, resolved_kst: '2026-12-04 09:14 KST' },
  ];
  it('counts only filled trades in the stats, keeps expired and open apart', () => {
    const b = buildBook('v1', meta, props, results, NOW);
    expect(b).toMatchObject({ book: 'v1', journal: true, proposals: 4, filled: 2, expired: 1, pending: 1, wins: 1, losses: 1, winPct: 50, sumR: 0.48, meanR: 0.24, bestR: 1.5, worstR: -1.02, target: 100 });
    expect(b.last).toMatchObject({ symbol: 'CCCUSDT', state: 'tp', netR: 1.5 });
  });
  it('shows today\'s proposals when there are some, else the latest day', () => {
    const today = buildBook('v1', meta, props, results, NOW);
    expect(today).toMatchObject({ shownDay: '2026-12-04', shownIsToday: true });
    expect(today.shown.map((p) => p.symbol)).toEqual(['DDDUSDT']);
    const later = buildBook('v1', meta, props.slice(0, 3), results, NOW);
    expect(later).toMatchObject({ shownDay: '2026-12-03', shownIsToday: false });
  });
  it('a book with no journal is empty, not zero-percent', () => {
    const b = buildBook('v3a', meta, null, null, NOW);
    expect(b).toMatchObject({ journal: false, proposals: 0, filled: 0, winPct: null, meanR: null, sumR: null, shownDay: null, shown: [] });
  });
  it('ignores rows without id, symbol or side, and a net_R that is not a number', () => {
    const b = buildBook('v1', meta, [{ id: 'x', symbol: 'XUSDT', side: 'sideways' }, { symbol: 'YUSDT', side: 'long' }, prop('z', 'ZUSDT', 'long', '2026-12-04 09:00 KST', 5)], [{ id: 'z', status: 'sl', net_R: 'bad' }], NOW);
    expect(b.proposals).toBe(1);
    expect(b.filled).toBe(0);
  });
});

describe('time helpers', () => {
  it('reads the KST day from a KST stamp and from epoch ms', () => {
    expect(dayOfKst('2026-12-04 09:14 KST')).toBe('2026-12-04');
    expect(dayOfKst('garbage')).toBeNull();
    expect(kstDay(Date.parse('2026-12-03T16:00:00Z'))).toBe('2026-12-04');
  });
  it('snapshot age and the newest of two snapshots', () => {
    const ops = { name: 'o', createdAt: '2026-12-02T13:07:00Z', fromFile: true };
    const loop = { name: 'l', createdAt: '2026-12-04T11:44:00Z', fromFile: true };
    expect(snapshotAgeH(ops, NOW)).toBeCloseTo(46.9, 0);
    expect(snapshotAgeH(null, NOW)).toBeNull();
    expect(newestSnapshot({ snapshots: { ops, loop } })).toMatchObject({ from: 'loop' });
    expect(newestSnapshot({ snapshots: { ops, loop: null } })).toMatchObject({ from: 'ops' });
    expect(newestSnapshot({ snapshots: { ops: null, loop: null } })).toBeNull();
    expect(newestSnapshot({ snapshots: { ops: { name: 'o', createdAt: 'nope', fromFile: false }, loop } })).toMatchObject({ from: 'loop' });
  });
});

describe('cleanResearch', () => {
  it('keeps the verdict and the variants, drops what is not a shape', () => {
    const r = cleanResearch({ verdict: '통과한 전략 없음', test_opens: 10, variants: [{ name: 'v4', mean_r: 0.12, n: 406, ci_low: -0.01, ci_high: 0.238, passed: false }, { nope: 1 }, 'x'], extra: 'dropped' });
    expect(r).toMatchObject({ verdict: '통과한 전략 없음', testOpens: 10, variants: [{ name: 'v4', meanR: 0.12, n: 406, ciLow: -0.01, ciHigh: 0.238, passed: false }] });
    expect(r!.variants).toHaveLength(1);
    expect(cleanResearch({ no: 'verdict' })).toBeNull();
    expect(cleanResearch('x')).toBeNull();
  });
});
