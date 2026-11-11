import { describe, expect, it } from 'vitest';
import type { FlowTargetsView } from '../../../shared/flow-types';
import { bandsOf, chartCandles, recentRange } from './TargetChart';

const base: FlowTargetsView = {
  candles: [], levels: [{ id: 'sw', price: 1.2, lo: 1.19, hi: 1.21, kind: 'swing', side: 'up', label: '이전 고점' }],
  plan: null, weakness: { dir: 'long', score: 0, active: false, signals: [] }, zone: null, asOf: null,
};

describe('bandsOf', () => {
  it('lists levels only when there is no plan and no zone', () => {
    expect(bandsOf(base).map((b) => b.id)).toEqual(['sw']);
  });
  it('adds entry, stop and the partial-profit zone when present', () => {
    const t: FlowTargetsView = {
      ...base, plan: { dir: 'long', entry: 1, stop: 0.9, risk: 0.1, r: [] },
      weakness: { dir: 'long', score: 2, active: true, signals: [{ key: 'net', label: '순매수 감소', on: true }] }, zone: { lo: 1.3, hi: 1.35 },
    };
    const b = bandsOf(t);
    expect(b.map((x) => x.id)).toEqual(['sw', 'entry', 'stop', 'zone']);
    expect(b.find((x) => x.id === 'zone')!.hover).toContain('순매수 감소');
    expect(b.find((x) => x.id === 'stop')!.hover).toContain('1R');
  });
});

const bar = (i: number, step: number): [number, number, number, number, number] => [i * step, 1, 1, 1, 1];
describe('default zoom', () => {
  it('shows the last 12 h of 15 m bars (48) plus a little room, not the whole history', () => {
    const c = Array.from({ length: 192 }, (_, i) => bar(i, 900_000));
    expect(recentRange(c)).toEqual({ from: 191 - 48, to: 196 });
  });
  it('follows the bar size: hourly bars → 12 bars', () => {
    const c = Array.from({ length: 96 }, (_, i) => bar(i, 3_600_000));
    expect(recentRange(c)).toEqual({ from: 83, to: 100 });
  });
  it('shows everything when there is less history than the window', () => {
    const c = Array.from({ length: 20 }, (_, i) => bar(i, 900_000));
    expect(recentRange(c)).toEqual({ from: 0, to: 24 });
  });
  it('draws 15 m candles when the server sent them, else hourly', () => {
    const hourly = [bar(0, 1), bar(1, 1)], m15 = Array.from({ length: 10 }, (_, i) => bar(i, 1));
    expect(chartCandles({ ...base, candles: hourly })).toBe(hourly);
    expect(chartCandles({ ...base, candles: hourly, candles15: m15 })).toBe(m15);
    expect(chartCandles({ ...base, candles: hourly, candles15: m15.slice(0, 3) })).toBe(hourly);
  });
});
