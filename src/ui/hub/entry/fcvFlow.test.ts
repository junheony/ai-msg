import { describe, expect, it } from 'vitest';
import raw from '../../../test/fixtures/elsa_fcv_4h.json';
import { effectiveFlow, fixFcv, flowLabels, nearestSupportBelow, type FcvFlowFeed } from './fcvFlow';

const feed = (): FcvFlowFeed => JSON.parse(JSON.stringify(raw)) as FcvFlowFeed;

describe('ELSAUSDT 4H (captured feed, 2026-11-10)', () => {
  it('the feed itself says 정배열 with the close under VWMA and no 지지★: the bug this guards', () => {
    const d = feed(), n = d.bars.length - 1;
    expect(d.bars[n]![4]!).toBeLessThan(d.vwma[n]!);
    expect(d.table!.sup).toBeNull();
    expect(d.flow_labels!.at(-1)!.state).toBe(1);
  });
  it('after the fix: not 정배열, the last label is no longer 상승, and a real support below the price shows', () => {
    const d = fixFcv(feed());
    const last = d.table!.last!;
    expect(d.table!.flow).not.toBe(1);
    expect(d.flow_labels!.at(-1)?.state).not.toBe(1);
    expect(d.table!.sup).not.toBeNull();
    expect(d.table!.sup!.top).toBeLessThanOrEqual(last);
    expect(d.table!.sup!.src).toBe('VAL');
    expect(d.table!.sup!.bot).toBeCloseTo(0.06254, 3);
    expect(d.zones).toContain(d.table!.sup);
  });
  it('the POC above the price stays resistance (the zone flip the feed already had right)', () => {
    const d = fixFcv(feed());
    const poc = d.zones.find((z) => z.poc)!;
    expect(poc.bot).toBeGreaterThan(d.table!.last!);
    expect(poc.side).toBe('res');
  });
  it('the old signal is marked stale, and a second pass changes nothing', () => {
    const d = fixFcv(feed());
    expect(d.table!.sig?.stale).toBe(true);
    const zones = d.zones.length;
    fixFcv(d);
    expect(d.zones.length).toBe(zones);
  });
});

describe('rules', () => {
  it('flow counts only while the close agrees with it; a bar without VWMA keeps its raw flow', () => {
    expect(effectiveFlow([1, 1, -1, -1, 1], [9, 11, 11, 9, 5], [10, 10, 10, 10, null])).toEqual([0, 1, 0, -1, 1]);
  });
  it('labels never fall on the forming bar and keep their spacing', () => {
    expect(flowLabels([0, 1, 1, 0, 1], [10, 20, 30, 40, 50], 3, 2).map((l) => l.t)).toEqual([20, 40]);
    expect(flowLabels([0, 1], [10, 20], 0, 2)).toEqual([]);
    expect(flowLabels([0, 1, 0], [10, 20, 30], 2, 5).map((l) => l.state)).toEqual([1, 0]); // spacing never hides the current state
  });
  it('support falls back peak → VAL → channel, and never returns a level above the price', () => {
    const vp = { bot: 1, step: 1, rows: [1, 20, 1, 100, 1] };
    expect(nearestSupportBelow({ vp, va: { vah: 5, val: 1.5 } }, 3.5)!.src).toBe('peak');
    expect(nearestSupportBelow({ vp: { bot: 1, step: 1, rows: [1, 1, 1, 100] }, va: { vah: 5, val: 1.5 } }, 3.5)!.src).toBe('VAL');
    expect(nearestSupportBelow({ va: { vah: 5, val: 4 }, channels: { dn: 2 } }, 3.5)!.src).toBe('channel');
    expect(nearestSupportBelow({ va: { vah: 5, val: 4 }, channels: { dn: 4 } }, 3.5)).toBeNull();
  });
});
