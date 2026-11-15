import { describe, expect, it } from 'vitest';
import { buttonsOf, decideBucketOf } from './decide-rule';

describe('정하실 일 규칙 + 자동 승인', () => {
  it('a card the server marked 자동 승인 is auto, never the owner\'s; locked still wins', () => {
    const held = { id: 'h', from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: fix/a' };
    expect(decideBucketOf(held, {}).bucket).toBe('owner');
    expect(decideBucketOf({ ...held, autoOk: '머지 (테스트·빌드 통과 후)' }, {}).bucket).toBe('auto');
    expect(decideBucketOf({ ...held, autoOk: '머지', locked: 'mode quant' }, {}).bucket).toBe('locked');
  });

  it('Telegram: what stays the owner\'s under 자동 승인 gets 「MSG에서 열기」 only', () => {
    const merge = { id: 'h', from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: fix/a', detail: '' };
    expect(buttonsOf(merge, '머지')).toBe('decide');
    expect(buttonsOf({ ...merge, detail: 'nexus-engine 재시작 포함' }, '머지')).toBe('open');
    expect(buttonsOf({ ...merge, detail: '입금 주소 표시' }, '머지')).toBe('open');
    expect(buttonsOf({ ...merge, humanSummary: 'API 키 교체' }, '머지')).toBe('open');
    // a login stays one press (승인), it is the owner's but not one of the button-less risks
    expect(buttonsOf({ id: 'l', title: 'Suno account login', humanTitle: '음원 계정 로그인 정하기' }, '로그인')).toBe('decide');
  });
});
