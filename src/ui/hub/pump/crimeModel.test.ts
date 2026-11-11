import { describe, expect, it } from 'vitest';
import type { CrimeCaseRow } from '../../../shared/crime-types';
import { countsOf, filterCases, gainText, hoursText, isPumpHash, kstShort, pumpHashCase, retraceText, signedPct, sparkPoints, KIND_CLASS } from './crimeModel';

const row = (id: string, k: CrimeCaseRow['displayKind'], inPeriod = true): CrimeCaseRow => ({ id, symbol: 'AUSDT', coin: 'A', displayKind: k, strategyLabel: '윅 스파이크', strategyWhy: '', lowKst: null, ignitionKst: null, peakKst: null, peakGainPct: 1, hoursToPeak: 1, retracePct: 1, spark: [], source: 'detector', inPeriod, chartNames: [] });
describe('crime model', () => {
  it('keeps the #teardown hash (and #pump alias, with a case id)', () => {
    expect(isPumpHash('#teardown')).toBe(true); expect(isPumpHash('#pump')).toBe(true); expect(isPumpHash('#teardown=DOS_fail')).toBe(true); expect(isPumpHash('#flow')).toBe(false);
    expect(pumpHashCase('#teardown=DOS_fail')).toBe('DOS_fail'); expect(pumpHashCase('#teardown')).toBeNull();
  });
  it('formats numbers in Korean units', () => {
    expect(gainText(219.4)).toBe('+219%'); expect(gainText(-31.2)).toBe('-31%'); expect(gainText(null)).toBe('—');
    expect(hoursText(15.84)).toBe('15.8시간'); expect(hoursText(72)).toBe('3.0일'); expect(retraceText(90.4)).toBe('90% 반납'); expect(retraceText(112)).toBe('전부 반납');
    expect(kstShort('2026-11-08T13:15:00+09:00')).toBe('11-08 13:15'); expect(signedPct(-0.0213)).toBe('-2.1%');
  });
  it('the three class labels never use 성공/실패', () => { expect(Object.keys(KIND_CLASS).join()).not.toMatch(/성공|실패/); });
  it('filter counts add up to the shown total', () => {
    const cs = [row('A_1', '지속 펌핑'), row('B_1', '단발 스파이크'), row('C_1', '급락'), row('D_1', '단발 스파이크', false)];
    const shown = filterCases(cs, 'all', true), c = countsOf(shown);
    expect(c.all).toBe(3); expect(c['지속 펌핑'] + c['단발 스파이크'] + c.급락).toBe(c.all); expect(filterCases(shown, '단발 스파이크', false)).toHaveLength(c['단발 스파이크']);
    expect(countsOf(filterCases(cs, 'all', false)).all).toBe(4);
  });
  it('sparkline points stay inside the box', () => {
    expect(sparkPoints([1])).toBe(''); const pts = sparkPoints([5, 9, 1, 3]).split(' ').map((p) => p.split(',').map(Number));
    expect(pts).toHaveLength(4); for (const [x, y] of pts) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(84); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(24); }
  });
});
