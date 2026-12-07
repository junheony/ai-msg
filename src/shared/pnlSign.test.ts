import { describe, expect, it } from 'vitest';
import { pnlSign } from './pnlSign';

describe('pnlSign · 손익 숫자는 부호만', () => {
  it('+ 는 up, −/- 는 down, 부호 없는 값은 zero', () => {
    expect(pnlSign('+12,866원')).toBe('up');
    expect(pnlSign('+$785.53')).toBe('up');
    expect(pnlSign('+ $20.98')).toBe('up');
    expect(pnlSign(467.89)).toBe('up');
    expect(pnlSign('−1,805원')).toBe('down');
    expect(pnlSign('-1,805원')).toBe('down');
    expect(pnlSign('-$40.64')).toBe('down');
    expect(pnlSign(-112.33)).toBe('down');
    expect(pnlSign('(1,805원)')).toBe('down');
    expect(pnlSign('34%')).toBe('zero');
    expect(pnlSign('64ms')).toBe('zero');
    expect(pnlSign('60%대')).toBe('zero');
    expect(pnlSign('0원')).toBe('zero');
    expect(pnlSign(0)).toBe('zero');
    expect(pnlSign(null)).toBe('zero');
    expect(pnlSign('')).toBe('zero');
  });
});
