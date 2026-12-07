import { describe, expect, it } from 'vitest';
import { fingerprint, gateUnchanged, reportNoChange, type GateInput } from './token-gate';

const OK = '# REPORT\n결과: 변경 없음 — 점검 항목 12개 모두 정상\n\nSTATUS: DONE\n';
const base: GateInput = { enabled: true, fp: fingerprint(['a', 1]), prev: { fp: fingerprint(['a', 1]), at: '2026-12-07T00:00:00Z' }, prevEnded: true, prevStatus: 'done', prevReport: OK, anomaly: false, nowMs: Date.parse('2026-12-07T06:00:00Z') };

describe('fingerprint', () => {
  it('같은 입력은 같고, 한 글자·한 숫자만 달라도 다르다', () => {
    expect(fingerprint(['a', 1, null])).toBe(fingerprint(['a', 1, null]));
    expect(fingerprint(['a', 1])).not.toBe(fingerprint(['a', 2]));
    expect(fingerprint(['ab', ''])).not.toBe(fingerprint(['a', 'b']));
  });
});

describe('reportNoChange', () => {
  it('변경·이상 없음이라고 적고 DONE 인 보고만', () => {
    expect(reportNoChange(OK)).toBe(true);
    expect(reportNoChange(null)).toBe(false);
    expect(reportNoChange('결과: 변경 없음\nSTATUS: BLOCKED: 키 필요')).toBe(false);
    expect(reportNoChange('결과: 변경 없음\n(STATUS 줄 없음)')).toBe(false);
  });
  it('발견·경고·승인 대기가 같이 있으면 변화 없음이 아니다', () => {
    expect(reportNoChange('변경 없음, 그러나 이상 발견: 포트 응답 없음\nSTATUS: DONE')).toBe(false);
    expect(reportNoChange('코드 변경 없음\n승인 대기: x1\nSTATUS: DONE')).toBe(false);
    expect(reportNoChange('커밋 3개로 화면을 고쳤다\nSTATUS: DONE')).toBe(false);
  });
});

describe('gateUnchanged — 세 경우', () => {
  it('같은 입력 → 건너뜀', () => {
    const r = gateUnchanged(base);
    expect(r.skip).toBe(true);
    expect(r.why).toContain('건너뜀');
  });
  it('바뀐 입력 → 실행', () => {
    expect(gateUnchanged({ ...base, fp: fingerprint(['a', 2]) })).toMatchObject({ skip: false, why: expect.stringContaining('바뀜') });
  });
  it('이상 → 실행 (down 알림, 막힌 지난 실행, 변경이 있던 지난 보고, 지문 없음, TTL 지남)', () => {
    expect(gateUnchanged({ ...base, anomaly: true }).skip).toBe(false);
    expect(gateUnchanged({ ...base, prevStatus: 'blocked' }).skip).toBe(false);
    expect(gateUnchanged({ ...base, prevReport: '커밋 2개\nSTATUS: DONE' }).skip).toBe(false);
    expect(gateUnchanged({ ...base, prevReport: null }).skip).toBe(false);
    expect(gateUnchanged({ ...base, prevEnded: false }).skip).toBe(false);
    expect(gateUnchanged({ ...base, prev: null }).skip).toBe(false);
    expect(gateUnchanged({ ...base, nowMs: Date.parse('2026-12-08T01:00:00Z') }).skip).toBe(false);
  });
  it('설정이 꺼져 있으면 항상 실행', () => {
    expect(gateUnchanged({ ...base, enabled: false }).skip).toBe(false);
  });
});
