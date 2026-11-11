import { describe, expect, it } from 'vitest';
import type { Proposal, PropOutcome } from '../../../shared/proposal-types';
import { diffLower, mean, meanCi, sd, zInv } from './stats';
import { buildStats } from './service';
import { aProposal } from './testkit';

describe('stats', () => {
  it('mean / sd / z', () => { expect(mean([1, 2, 3])).toBe(2); expect(sd([1, 2, 3])).toBeCloseTo(1, 9); expect(zInv(0.975)).toBeCloseTo(1.96, 2); });
  it('meanCi brackets the mean and shrinks with n', () => {
    const a = Array.from({ length: 50 }, (_, i) => (i % 2 ? 1 : -1)), b = Array.from({ length: 5000 }, (_, i) => (i % 2 ? 1 : -1));
    expect(meanCi(a).lo).toBeLessThan(0); expect(meanCi(a).hi).toBeGreaterThan(0);
    expect(meanCi(b).hi - meanCi(b).lo).toBeLessThan(meanCi(a).hi - meanCi(a).lo);
  });
  it('diffLower is below the raw difference and above it for a bigger alpha', () => {
    const x = Array.from({ length: 200 }, (_, i) => 0.3 + (i % 5 - 2) * 0.4), y = Array.from({ length: 200 }, (_, i) => (i % 5 - 2) * 0.4);
    expect(diffLower(x, y, 0.05)).toBeLessThan(mean(x) - mean(y)); expect(diffLower(x, y, 0.0167)).toBeLessThan(diffLower(x, y, 0.05));
    expect(diffLower(x, y, 0.05)).toBeGreaterThan(0);
  });
});

const closed = (ver: number, outcome: PropOutcome | null, r: number, tags: string[] = []): Proposal => ({
  ...aProposal(), ver,
  result: outcome ? { outcome, r, fill: 1, exit: 1, grossR: r, costR: 0, fundingR: 0, mfeR: 0, maeR: 0, holdBars: 1, firedAt: 0, closedAt: 0 } : null,
  post: { verdict: outcome === 'target' ? 'win' : outcome === 'stopped' ? 'loss' : outcome === 'timeout' ? 'noreach' : 'unfired', tags, note: '' },
});

describe('buildStats (headline numbers = the table below them)', () => {
  const list = [closed(1, 'target', 1), closed(1, 'stopped', -1.1, ['휩쏘']), closed(2, 'stopped', -1.1, ['휩쏘', '흐름 반전']), closed(2, 'target', 0.9), closed(2, null, 0, ['유효기한 내 미도달'])];
  const s = buildStats(list);
  it('summary equals the sum of the per-version rows', () => {
    expect(s.byVersion.reduce((a, v) => a + v.n, 0)).toBe(s.summary.n);
    expect(s.byVersion.reduce((a, v) => a + v.wins, 0)).toBe(s.summary.wins);
    expect(s.byVersion.reduce((a, v) => a + v.losses, 0)).toBe(s.summary.losses);
    expect(s.byVersion.reduce((a, v) => a + v.sumR, 0)).toBeCloseTo(s.summary.sumR, 9);
  });
  it('every closed record is counted once: scored + unfired = list length', () => {
    expect(s.summary.n + s.byVersion.reduce((a, v) => a + v.unfired, 0)).toBe(list.length);
  });
  it('versions are listed newest first; the failure tally counts each loss tag', () => {
    expect(s.byVersion.map((v) => v.ver)).toEqual([2, 1]);
    expect(s.topFails[0]).toEqual({ tag: '휩쏘', count: 2 });
    // a proposal that never fired is a miss, not a loss: it is counted in `unfired`, not in the failure tally
    expect(s.topFails.map((t) => t.tag)).not.toContain('유효기한 내 미도달');
  });
});
