import { describe, expect, it } from 'vitest';
import type { FlowTargetsView } from '../../../shared/flow-types';
import { bandsOf } from './TargetChart';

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
