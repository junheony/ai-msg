/** 빌드가 옛 chunk 를 유예(기본 7일) 동안 남긴다 — 열린 탭의 lazy import 가 404 로 깨지지 않게. */
import { describe, expect, it } from 'vitest';
import { ASSET_GRACE_MS, planPrune } from './keepOldAssets';

const DAY = 86_400_000;
describe('planPrune', () => {
  it('이번 빌드에 없는 옛 파일: 처음 보면 남기고 지금 시각을 적는다', () => {
    const r = planPrune(['main-B.js'], ['main-A.js', 'main-B.js'], {}, 100 * DAY);
    expect(r.removed).toEqual([]);
    expect(r.kept).toEqual(['main-A.js']);
    expect(r.seen).toEqual({ 'main-A.js': 100 * DAY, 'main-B.js': 100 * DAY });
  });
  it('유예가 지난 옛 파일만 지우고, 유예 안 것은 처음 본 시각을 지킨다', () => {
    const seen = { 'old.js': 0, 'mid.js': 95 * DAY, 'main-B.js': 99 * DAY };
    const r = planPrune(['main-B.js'], ['old.js', 'mid.js', 'main-B.js'], seen, 100 * DAY, ASSET_GRACE_MS);
    expect(r.removed).toEqual(['old.js']);
    expect(r.kept).toEqual(['mid.js']);
    expect(r.seen['mid.js']).toBe(95 * DAY);
    expect(r.seen['main-B.js']).toBe(100 * DAY);
    expect('old.js' in r.seen).toBe(false);
  });
});
