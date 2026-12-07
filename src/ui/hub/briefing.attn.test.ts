import { describe, expect, it } from 'vitest';
import { humanAttnWho, looksRawId, stallCauseWord, stallName } from './briefing';

describe('attention titles from item metadata, never invented', () => {
  it('maps a raw loop id to the tab word plus the item\'s own cause', () => {
    expect(looksRawId('yapping 12 04:2')).toBe(true);
    expect(stallName('yapping 12 04:2', null, [])).toBe('야핑');
    expect(stallCauseWord('채점 기준 미달로 멈춤 (마지막 22점)')).toBe('채점 기준 미달');
    expect(humanAttnWho('yapping 12 04:2', null, '채점 기준 미달로 멈춤 (마지막 22점)', null)).toBe('야핑 · 채점 기준 미달');
  });
  it('keeps a human stall name already on the item', () => {
    expect(humanAttnWho('영상 목표 점검 · 11/5', null, '채점 기준 미달로 멈춤 (마지막 38점)', 'video')).toBe('영상 목표 점검 · 11/5');
  });
  it('does not invent a cause when the item has none', () => {
    expect(humanAttnWho('yapping 12 04:2', null, '', null)).toBe('야핑');
  });
});
