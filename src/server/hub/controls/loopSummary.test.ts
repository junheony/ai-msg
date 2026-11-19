import { describe, expect, it } from 'vitest';
import { findDevText } from '../../../shared/devtext';
import { loopSummary, reasonOf, sentBackOf } from './loopSummary';
import { buildTimeline } from './tabnext';

// 실제 영상 루프 줄 (~/.msg/loop/decisions.jsonl, 2026-11-13~11-19)
const REAL: [string, number, string][] = [
  ['haiku@c 72점 통과 — 현재 줄의 핵심 수치(283편, 최고 3,100, 업로드 대기 100)가 첨부된 evidence 파일 어디에도 없어 근거 경로를 댈 수 없음 · 교훈 2건', 72, '통과했어요. 남은 지적: 보고서 숫자를 근거 파일에서 확인할 수 없었어요. 교훈 2건을 남겼어요.'],
  ['haiku@a 58점 미달 — 알림 원인 근거가 어긋남: 보고서는 공장 루틴 last_run_at을 2026-11-17T17:07:16으로 적었지만 evidence/alert-cause.txt 원문에는 2026-11-17T19:06:28이 있고', 58, '기준 70점에 못 미쳤어요. 보고서 내용이 근거 원문과 달랐어요. 교훈 4건을 남겼어요.'],
  ["haiku@a 38점 미달 — 테스트 줄이 `evidence/query.txt` 끝줄을 원문 그대로 옮기지 않고 '47편 max 1700' 등 앞부분 요약을 섞었으며, `.command` 파일 저장과 `msg-report-line test` 실제 실행 출력이 없다(PATH 문제로 실행하지 않았다고만 적음)", 38, '기준 70점에 못 미쳤어요. 테스트 결과를 실제로 돌린 그대로 옮기지 않았어요. 교훈 4건을 남겼어요.'],
  ["REPORT에 '`msg-report-line` 출력은 아래 붙임'이라 적었으나 붙은 출력이 없다. 브리프가 요구한 형식 대조가 빠졌다(형식 문제).", 68, '기준 70점에 못 미쳤어요. 보고서 형식이 지시서와 달랐어요. 교훈 4건을 남겼어요.'],
  ["REPORT에 STATUS 줄 외 '요구 대조' 근거 중 일부(알림 원인 추정, 예약분 소진 추정)가 확인되지 않은 추정으로 쓰였다", 42, '기준 70점에 못 미쳤어요. 확인되지 않은 추정을 사실처럼 썼어요. 교훈 4건을 남겼어요.'],
  ['오너가 새 코드로 다시 채점: haiku@c 8점 미달 — 계속 멈춤 · 보고서가 STATUS 줄 없이 다른 작업 폴더(~/jobs/x) 기준 내용을 담은 채 제출', 8, '오너가 다시 채점했어요. 보고서가 이 작업의 결과와 맞지 않았어요. 교훈 4건을 남겼어요.'],
  // 2026-11-20 보강 (7일 채점 214건 중 이유 문장 없음 47 → 18): 실제 줄에서 자주 나온 지적
  ['haiku@c 6점 미달 — STATUS는 DONE이지만 목표 기준 ①~④ 중 1.xx bps(미달), 100M(미달), 펍덱 이벤트(미착수)가 모두 미완인데 완료로 닫음 — 요약의 \'미완\'과 STATUS가 모순 · 교훈 4건', 6, '기준 70점에 못 미쳤어요. 끝나지 않은 일을 완료로 보고했어요. 교훈 4건을 남겼어요.'],
  ["haiku@a 66점 미달 — 절차 누락: 조언 호출이 0번이고 '머지 작업이라 불필요'로 넘겼다. 브리프는 시작 시 계획 조언을 필수로 적어 두었다. · 교훈 4건", 66, '기준 70점에 못 미쳤어요. 정해진 절차를 건너뛰었어요. 교훈 4건을 남겼어요.'],
  ["haiku@c 42점 미달 — 브리프 목표 1(이벤트 전부 세팅)은 조사조차 하지 않고 '못 찾음'으로 끝내 핵심 요구를 거의 채우지 못함 · 교훈 4건", 42, '기준 70점에 못 미쳤어요. 지시서가 요구한 일 일부를 끝내지 못했어요. 교훈 4건을 남겼어요.'],
  ['haiku@a 42점 미달 — 형식: 테스트 근거 파일(evidence/ban-count.txt)의 실행 명령 기록(.command)과 msg-report-line 출력이 REPORT에 없다. · 교훈 4건', 42, '기준 70점에 못 미쳤어요. 보고서 형식이 지시서와 달랐어요. 교훈 4건을 남겼어요.'],
  ["haiku@a 62점 미달 — '판단 48h launched 39·graded 63' 수치가 인용한 evidence/stats.txt 에서 확인되지 않음 · 교훈 4건", 62, '기준 70점에 못 미쳤어요. 보고서 숫자를 근거 파일에서 확인할 수 없었어요. 교훈 4건을 남겼어요.'],
  ['haiku@a 72점 통과 — 알림 9건의 실시간 상태를 확인하지 못했다(허브 알림 API 미발견). · 교훈 2건', 72, '통과했어요. 남은 지적: 일부 상태를 직접 확인하지 못했어요. 교훈 2건을 남겼어요.'],
];

describe('루프 기록 쉬운 요약 (loopSummary)', () => {
  it.each(REAL)('graded line → plain sentences with no dev words: %s', (why, score, want) => {
    const s = loopSummary({ act: 'graded', why, score, learned: /교훈 2건/.test(why) ? 2 : 4 });
    expect(s).toBe(want);
    expect(findDevText(s)).toEqual([]);
    expect(s).not.toMatch(/evidence|PATH|\.txt|T\d\d:\d\d|msg-|alert|~\//);
  });
  it('never makes up a reason: an unknown complaint says the gap to 70 from the score itself', () => {
    expect(reasonOf('zzz')).toBeNull();
    expect(loopSummary({ act: 'graded', why: '무언가 이상함', score: 50, learned: 0 })).toBe('기준 70점에 20점 모자랐어요. 지적 내용은 자세히에 있어요.');
    expect(loopSummary({ act: 'graded', why: '무언가 이상함', score: 76, learned: 2 })).toBe('통과했어요. 기준보다 6점 높았어요. 교훈 2건을 남겼어요.');
    expect(loopSummary({ act: 'graded', why: '무언가 이상함', score: 70 })).toBe('기준 점수 그대로 통과했어요.');
    expect(loopSummary({ act: 'graded', why: '오너가 새 코드로 다시 채점: 무언가', score: 8 })).toBe('오너가 다시 채점했어요. 기준 70점에 62점 모자랐어요. 지적 내용은 자세히에 있어요.');
  });
  it('does not misread a passing mention as the complaint (비밀값 오탐 · 형식은 갖춤)', () => {
    expect(reasonOf('증거 부족: 승인 대기 48건과 비밀값 오탐 24건을 원인별로 나눴다고 적었지만 분류 결과가 아니라 개수 나열에 그친다')).toBe('보고서 숫자를 근거 파일에서 확인할 수 없었어요.');
    expect(reasonOf("REPORT 의 '고친 것'·'남은 일' 등 형식 항목은 대체로 맞으나, 원인 주장을 뒷받침할 증거 파일이 없다")).toBe('보고서 숫자를 근거 파일에서 확인할 수 없었어요.');
  });
  it('sent-back reads the loop round', () => {
    expect(sentBackOf('검증 38점 → 돌려보냄 2/2 (읽기 전용) · Claude c 주간 65%')).toEqual({ score: 38, round: 2, max: 2 });
    expect(loopSummary({ act: 'sent-back', why: '검증 38점 → 돌려보냄 2/2 (읽기 전용)' })).toBe('점수가 낮아 다시 하도록 돌려보냈어요. 2번째 (최대 2번).');
  });
  it('buildTimeline puts the summary on the row and the raw line under 자세히', () => {
    const now = Date.parse('2026-11-19T12:00:00Z');
    const tl = buildTimeline('video', { decisions: [
      { ts: '2026-11-19T08:01:01.193Z', act: 'graded', run: 'jobs:20261119-video', score: 72, learned: 2, why: REAL[0]![0] },
      { ts: '2026-11-19T08:01:20.000Z', act: 'sent-back', run: 'jobs:20261119-video', why: '검증 60점 → 돌려보냄 1/2 (읽기 전용)' },
    ], verdicts: [], ticks: [{ ts: '2026-11-19T08:45:25Z', acts: [{ ok: true, item: 'jobs:20261119-video-4', act: '오너 몫 (승인함에 이미 있음)', result: '답을 기다림 · 자동 수리 안 보냄' }] }] }, [], now);
    const [tick, back, graded] = tl.items;
    expect(graded!.summary).toBe(REAL[0]![2]);
    expect(graded!.detail).toContain('2026-11-19T08:01:01.193Z · graded · jobs:20261119-video · score=72 · haiku@c 72점 통과');
    expect(back!.summary).toBe('점수가 낮아 다시 하도록 돌려보냈어요. 1번째 (최대 2번).');
    expect(tick!.summary).toBe('오너가 정할 일이라 승인함에서 답을 기다려요.');
  });
});
