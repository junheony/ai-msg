import { describe, expect, it } from 'vitest';
import type { PumpCase } from '../../../shared/pump-types';
import { caseCounts, caseTitle, chartUrl, filterCases, gainText, hoursText, isPumpHash, kstShort, oiMeaning, phaseTitle, pumpHashCase, signedPct } from './pumpModel';
import { minutesText, partText, sweepCostText } from '../flow/flowModel';

const c = (symbol: string, kind: PumpCase['kind'], required = false): PumpCase => ({ id: `${symbol}_${kind}`, symbol, kind, required } as PumpCase);
const ALL = [c('JCTUSDT', 'success', true), c('JCTUSDT', 'failed_pump', true), c('AGTUSDT', 'success', true), c('ELSAUSDT', 'success', true), c('ARIAUSDT', 'success', true), c('TINYUSDT', 'success'), c('DOSUSDT', 'failed_pump')];

describe('pumpModel', () => {
  it('routes #teardown and #pump only', () => {
    for (const h of ['#teardown', '#pump', '#teardown=JCT_main']) expect(isPumpHash(h)).toBe(true);
    for (const h of ['#flow', '#teardown/x', '', '#pumpx']) expect(isPumpHash(h)).toBe(false);
    expect(pumpHashCase('#teardown=JCT_main')).toBe('JCT_main'); expect(pumpHashCase('#teardown')).toBeNull(); expect(pumpHashCase('#pump=../x')).toBeNull();
  });
  it('formats gains, hours, pct and KST stamps', () => {
    expect(gainText(7.4968)).toBe('+750%'); expect(gainText(null)).toBe('—');
    expect(hoursText(15.84)).toBe('15.8시간'); expect(hoursText(72)).toBe('3.0일'); expect(hoursText(null)).toBe('—');
    expect(signedPct(0.44)).toBe('+0.4%'); expect(signedPct(-3.21)).toBe('-3.2%'); expect(signedPct(null)).toBe('—');
    expect(kstShort('2026-11-08T13:15:00+09:00')).toBe('11-08 13:15'); expect(kstShort(null)).toBe('—');
    expect(oiMeaning('long_liquidation')).toBe('롱 청산'); expect(oiMeaning('weird')).toBe('weird'); expect(phaseTitle({ name: 'dump', label: 'x' })).toBe('하락');
  });
  it('counts come from the same set the list shows, and filters partition it', () => {
    const n = caseCounts(ALL);
    expect(n).toMatchObject({ total: 7, success: 5, failed: 2 });
    expect(n.required.sort()).toEqual(['AGTUSDT', 'ARIAUSDT', 'ELSAUSDT', 'JCTUSDT']);
    expect(filterCases(ALL, 'all')).toHaveLength(n.total);
    expect(filterCases(ALL, 'success')).toHaveLength(n.success); expect(filterCases(ALL, 'failed_pump')).toHaveLength(n.failed);
    expect(filterCases(ALL, 'success').some((x) => x.symbol === 'TINYUSDT')).toBe(true);
  });
  it('tells a duplicated symbol\'s two cases apart', () => {
    expect(caseTitle(ALL[0]!, ALL)).toBe('JCT · 본 펌프'); expect(caseTitle(ALL[1]!, ALL)).toBe('JCT · 실패 시도'); expect(caseTitle(ALL[3]!, ALL)).toBe('ELSA');
  });
  it('builds chart URLs on the hub path only', () => { expect(chartUrl('ARIAUSDT_20261111_flow.png')).toBe('/api/hub/pump/chart/ARIAUSDT_20261111_flow.png'); expect(chartUrl('../x')).not.toContain('../'); });
});

describe('driver view text helpers', () => {
  it('converts minutes', () => {
    expect(minutesText(null)).toBe('—'); expect(minutesText(0.4)).toBe('<1분'); expect(minutesText(12.4)).toBe('12분'); expect(minutesText(75)).toBe('1시간 15분'); expect(minutesText(600)).toBe('10시간+');
  });
  it('marks a truncated sweep cost as a floor', () => {
    expect(sweepCostText({ cost: 1_234_567, truncated: false })).toBe('$1.23M'); expect(sweepCostText({ cost: 1_234_567, truncated: true })).toBe('≥ $1.23M'); expect(sweepCostText({ cost: null, truncated: true })).toBe('—');
  });
  it('part percent', () => { expect(partText(0.904)).toBe('90%'); expect(partText(null)).toBe('—'); });
});
