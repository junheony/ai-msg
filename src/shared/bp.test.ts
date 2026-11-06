import { describe, expect, it } from 'vitest';
import { fmtBp, pctBp, signedPctToBp, usd1kBp } from './bp';

describe('bp', () => {
  it('converts a dollars-per-$1k edge: +$55 per $1k is +550bp', () => {
    expect(usd1kBp(55)).toBe('+550bp');
    expect(usd1kBp(91.93)).toBe('+919bp');
    expect(usd1kBp(-1.2)).toBe('−12bp');
    expect(usd1kBp(0.35)).toBe('+3.5bp');
    expect(usd1kBp(null)).toBe('—');
  });
  it('converts a percent edge, with thousands separators and no sign on zero', () => {
    expect(pctBp(0.17)).toBe('+17bp');
    expect(pctBp(14.47)).toBe('+1,447bp');
    expect(pctBp(-0.19)).toBe('−19bp');
    expect(pctBp(0)).toBe('0bp');
    expect(pctBp(5, false)).toBe('500bp');
    expect(fmtBp(Number.NaN)).toBe('—');
  });
  it('rewrites only signed percents in upstream text', () => {
    expect(signedPctToBp('이체 도착 후에도 순 +5.55%')).toBe('이체 도착 후에도 순 +555bp');
    expect(signedPctToBp('갭 +22.63%')).toBe('갭 +2,263bp');
    expect(signedPctToBp('PROM HTX→업비트 +14.47% · 10-30 21:47')).toBe('PROM HTX→업비트 +1,447bp · 10-30 21:47');
    expect(signedPctToBp('김프 −0.4% 맞음 83%')).toBe('김프 −40bp 맞음 83%');
    expect(signedPctToBp('10-30 21:47')).toBe('10-30 21:47');
  });
});

describe('routeKo', () => {
  it('names known routes and never shows an unknown ledger key', async () => {
    const { routeKo } = await import('./nexus-words');
    expect(routeKo('kr_gap')).toBe('국내갭');
    expect(routeKo('gap_exec_pass')).toBe('실행 따리');
    expect(routeKo('new_route_x')).toBe('');
    expect(routeKo('수동')).toBe('수동');
  });
});
