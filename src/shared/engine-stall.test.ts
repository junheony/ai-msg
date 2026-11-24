import { describe, expect, it } from 'vitest';
import { ENGINE_STALE_MS, judgeStall, pollAgeS, stallError, stallLine, stallWords } from './engine-stall';

describe('engine stall', () => {
  it('reads KST stamps and never goes negative', () => {
    expect(pollAgeS('2026-11-25 04:00', '2026-11-25 04:06')).toBe(360);
    expect(pollAgeS('2026-11-25 04:00:10', '2026-11-25 04:00:00')).toBe(0);
    expect(pollAgeS('yesterday', '2026-11-25 04:00')).toBeNull();
  });
  it('fresh → no stall; 6 min old → stall; exactly 5 min is still fine', () => {
    expect(judgeStall({ lastPollKst: '2026-11-25 04:01:30', nowKst: '2026-11-25 04:02:00' })).toBeNull();
    expect(judgeStall({ lastPollKst: '2026-11-25 04:00:00', nowKst: '2026-11-25 04:05:00' })).toBeNull();
    expect(judgeStall({ lastPollKst: '2026-11-25 03:56', nowKst: '2026-11-25 04:02' })).toEqual({ ageS: 360, why: 'poll' });
    expect(ENGINE_STALE_MS).toBe(300_000);
  });
  it('health stale=true or ok=false stalls even when the stamps look fresh; unknown ages are not stalls', () => {
    expect(judgeStall({ lastPollKst: '2026-11-25 04:02', nowKst: '2026-11-25 04:02', healthStale: true })).toEqual({ ageS: 0, why: 'health' });
    expect(judgeStall({ healthOk: false })).toEqual({ ageS: null, why: 'health' });
    expect(judgeStall({ lastPollKst: null, nowKst: null })).toBeNull();
    expect(judgeStall({ lastPollKst: '2026-11-25 04:02', nowKst: '2026-11-25 04:02', healthAgeS: 900 })).toEqual({ ageS: 900, why: 'poll' });
  });
  it('words: minutes, hours, days', () => {
    expect(stallWords(360)).toBe('6분'); expect(stallWords(3 * 3600)).toBe('3시간'); expect(stallWords(3 * 86400)).toBe('3일'); expect(stallWords(null)).toBe('시각 미상');
    expect(stallLine('페이퍼 엔진', { ageS: 3 * 3600, why: 'poll' })).toBe('페이퍼 엔진 멈춤 · 마지막 확인 3시간 전');
    expect(stallLine('원장', { ageS: 600, why: 'poll' })).toBe('원장 멈춤 · 마지막 확인 10분 전');
    expect(stallError({ ageS: 7200, why: 'poll' })).toBe('엔진 멈춤 2시간');
    expect(stallError({ ageS: 30, why: 'health' })).toBe('엔진 멈춤 (상태 점검이 멈춤으로 보고)');
  });
});
