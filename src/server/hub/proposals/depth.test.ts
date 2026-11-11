import { describe, expect, it } from 'vitest';
import { biggest, depthNote, sweepCost, type Level } from './depth';

const asks: Level[] = [[100.1, 1000], [100.5, 5000], [101, 200], [101.5, 100]];
const bids: Level[] = [[99.9, 800], [99.5, 9000], [99, 100]];
describe('depth', () => {
  it('sweepCost sums USD up to the price', () => { expect(sweepCost(asks, 100.5, 'ask')).toBeCloseTo(100.1 * 1000 + 100.5 * 5000, 6); expect(sweepCost(bids, 99.5, 'bid')).toBeCloseTo(99.9 * 800 + 99.5 * 9000, 6); });
  it('biggest picks the largest USD level inside the band, or null', () => { expect(biggest(asks, 100, 101)!.price).toBe(100.5); expect(biggest(asks, 200, 300)).toBeNull(); });
  it('long note: wall behind the entry, wall in front of T1, sweep cost', () => {
    const n = depthNote('LONG', { entry: 100, sl: 99.2, t1: 101.3 }, bids, asks)!;
    expect(n).toContain('매수벽'); expect(n).toContain('매도벽'); expect(n).toContain('스윕');
  });
  it('an empty book gives no note instead of a guess', () => { expect(depthNote('LONG', { entry: 100, sl: 99, t1: 101 }, [], asks)).toBeNull(); });
});
