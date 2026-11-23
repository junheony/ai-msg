import { describe, expect, it } from 'vitest';
import { productIcon } from './productIcon';

describe('productIcon', () => {
  it('maps a title naming a product tab to its rail icon', () => {
    expect(productIcon('NEXUS 대시보드 정리')).toBe('nodes');
    expect(productIcon('QUANT')).toBe('bars');
    expect(productIcon('DWF QUANT 백테스트')).toBe('bars');
    expect(productIcon('X bot')).toBe('growth');
    expect(productIcon('영상자동화')).toBe('clapper');
    expect(productIcon('Game Studio')).toBe('gamepad');
    expect(productIcon('MSG 터미널 디자인')).toBe('terminal');
  });
  it('leaves other titles to the monogram', () => {
    expect(productIcon('')).toBeNull();
    expect(productIcon('리서치 노트')).toBeNull();
    expect(productIcon('Xenon 실험')).toBeNull();
    expect(productIcon('세금 계산')).toBeNull();
  });
});
