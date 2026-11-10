import { describe, expect, it } from 'vitest';
import { chg1, covText, mxEvidence, onsetText } from './crimeMx';
import { axUsd } from '../HomeHero';

describe('크라임 매트릭스 허브판 순수 함수', () => {
  it('확신 칩 하나: hi 만 추정, 라벨만 있으면 미확인, 라벨 없으면 칩 없음 — 확인으로 올리지 않는다', () => {
    expect(mxEvidence({ hi: true, nLab: 3 })).toBe('추정');
    expect(mxEvidence({ hi: false, nLab: 1 })).toBe('미확인');
    expect(mxEvidence({ hi: false, nLab: 0 })).toBeNull();
  });
  it('24h 는 부호 + 소수 한 자리, 커버리지는 100 에서 자른다', () => {
    expect(chg1(12.345)).toBe('+12.3%');
    expect(chg1(-0.04)).toBe('-0.0%');
    expect(chg1(null)).toBeNull();
    expect(covText(105)).toBe('100%');
    expect(covText(87.6)).toBe('88%');
    expect(covText(null)).toBeNull();
  });
  it('라벨 시작: 하루 안은 시:분, 넘으면 월/일 시:분', () => {
    const now = Date.UTC(2026, 10, 11, 0, 0);
    expect(onsetText(now / 1000 - 3600, now)).toMatch(/^\d\d:\d\d$/);
    expect(onsetText(now / 1000 - 3 * 86400, now)).toMatch(/^\d\d\/\d\d \d\d:\d\d$/);
    expect(onsetText(null, now)).toBeNull();
  });
  it('홈 달러 축 0 은 "0"', () => {
    expect(axUsd(0)).toBe('0');
    expect(axUsd(-100)).not.toContain('$');
  });
});
