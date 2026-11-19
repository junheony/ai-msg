import { describe, expect, it } from 'vitest';
import { againstBaseline, COLLECT_LAYOUT, judgeLayout, marksOf, NARROW_MAX, SWEEP_RULES, sweepKey, sweepSelector, type LayoutSnapshot } from './layout-sweep';

const hit = (sel: string, width: number, lines: number, chars: number, mark: string, panel?: number) => ({ sel, text: '본문', width, lines, chars, mark, ...(panel ? { panel } : {}) });

describe('layout sweep', () => {
  it('one finding per selector, with the count and the tallest hit', () => {
    const d: LayoutSnapshot = { narrow: [hit('li > span.tn-text', 89, 6, 40, 's0'), hit('li > span.tn-text', 89, 19, 120, 's1')], short: [], half: [] };
    const v = judgeLayout(d, 'video', '1280');
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ rule: 'narrow-tall', tab: 'video', viewport: '1280', selector: 'li > span.tn-text', measured: '폭 89px · 19줄', count: 2, source: 'runtime' });
  });
  it('each rule says what it measured in plain words', () => {
    const d: LayoutSnapshot = { narrow: [], short: [hit('td.sf-ld-text', 200, 3, 21, 's2')], half: [hit('ol.tn-tl-list', 291, 8, 0, 's3', 942)] };
    const v = judgeLayout(d, 'ops', '1024');
    expect(v.map((x) => x.rule)).toEqual(['short-lines', 'half-empty']);
    expect(v[0]!.measured).toBe('한 줄 7.0자 (21자 · 3줄)');
    expect(v[1]!.measured).toBe('목록 291px / 패널 942px');
    expect(v.every((x) => !('count' in x))).toBe(true);
  });
  it('marks every hit for the screenshot outline', () => {
    expect(marksOf({ narrow: [hit('a', 1, 4, 20, 's0')], short: [hit('b', 1, 4, 20, 's1')], half: [hit('c', 1, 4, 0, 's2', 9)] })).toEqual(['s0', 's1', 's2']);
  });
  it('the in-page collector carries the thresholds and has a label for each rule', () => {
    expect(COLLECT_LAYOUT).toContain(`w < ${NARROW_MAX}`);
    expect(Object.keys(SWEEP_RULES)).toEqual(['narrow-tall', 'short-lines', 'half-empty']);
    expect(() => new Function(`return ${COLLECT_LAYOUT.replace(/^\(\(\) => \{/, '(() => { return { narrow: [], short: [], half: [] };')}`)).not.toThrow();
  });
});

describe('layout sweep baseline', () => {
  const v = (selector: string, viewport = '390') => ({ rule: 'font-min-12' as const, tab: 'trading-entry', viewport, selector, measured: '10.8px', expected: '≥ 12px', message: '', source: 'runtime' as const });
  it('cuts the data part off a data-testid so a new card in a known list is the same finding', () => {
    expect(sweepSelector('[data-testid="ep-card-OPN:LONG:retest_reject:1795067400000"] > div.ep-meta > small')).toBe('[data-testid="ep-card-*"] > div.ep-meta > small');
    expect(sweepSelector('[data-testid="sf-ledger-yt-dlp"] > td')).toBe('[data-testid="sf-ledger-*"] > td');
    expect(sweepSelector('[data-testid="tab-timeline"] > ol')).toBe('[data-testid="tab-timeline"] > ol');
    expect(sweepKey(v('[data-testid="ep-card-A:LONG:x:1"] > small'))).toBe(sweepKey(v('[data-testid="ep-card-B:SHORT:y:2"] > small')));
  });
  it('fails only on keys outside the baseline and lists the ones that went away', () => {
    const base = [sweepKey(v('[data-testid="ep-card-A:1"] > small')), sweepKey(v('span.gone'))];
    const r = againstBaseline([v('[data-testid="ep-card-Z:9"] > small'), v('span.new', '1440')], base);
    expect(r.fresh.map((x) => x.selector)).toEqual(['span.new']);
    expect(r.gone).toEqual([sweepKey(v('span.gone'))]);
    expect(r.keys).toHaveLength(2);
  });
});
