import { describe, expect, it } from 'vitest';
import { autoApproveOf, ownerOnlyWhy, type AutoInput } from './auto-approve';

const auto = (a: Partial<AutoInput> & { title: string }) => autoApproveOf({ kind: 'generic', ...a });
const isAuto = (a: Partial<AutoInput> & { title: string }) => auto(a).auto;

describe('자동 승인 규칙 (오너 2026-11-16)', () => {
  it('takes the safe kinds: a merge, an MSG restart, a move, an install, a text fix, a re-run', () => {
    expect(auto({ kind: 'pr-merge', title: 'Merge feat/x-tips-1115 (flags default 0)', detail: 'tests: 974 passed, 0 failed' })).toMatchObject({ auto: true, what: 'merge' });
    expect(auto({ title: 'ai-msg.service 재시작' })).toMatchObject({ auto: true, what: 'restart' });
    expect(auto({ title: 'MSG 허브 재시작해서 새 화면 반영' })).toMatchObject({ auto: true, what: 'restart' });
    expect(auto({ title: '큰 로그 파일 옮기기 (/data 로 mv)' })).toMatchObject({ auto: true, what: 'move' });
    expect(auto({ title: 'msg-boss 타이머 설치' })).toMatchObject({ auto: true, what: 'install' });
    expect(auto({ title: '개요 문구 고치기' })).toMatchObject({ auto: true, what: 'text' });
    expect(auto({ title: '스크린샷 다시 찍기 재시도' })).toMatchObject({ auto: true, what: 'rerun' });
  });

  it('anything not on the safe list stays the owner\'s (default deny)', () => {
    expect(auto({ title: 'Artist: 곡 만들기 정책 정하기' })).toEqual({ auto: false, why: '자동 처리 목록에 없는 일' });
    expect(auto({ title: '' })).toMatchObject({ auto: false });
  });

  it('money, orders, deposits and live trading are the owner\'s even when the title reads safe', () => {
    for (const t of ['실거래 켜고 머지', 'go-live 전환 머지', '주문 크기 늘리는 설정 머지', '입금 주소 문구 고치기', '출금 재시도', 'real order 재실행', '레버리지 설정 문구']) expect(isAuto({ title: t })).toBe(false);
    expect(auto({ title: '봇 문구 고치기', detail: '바이낸스 잔고 표시도 같이' }).auto).toBe(false);
  });

  it('keys, logins, deletion, forced restarts, ARMED/FSD are the owner\'s', () => {
    expect(ownerOnlyWhy({ title: 'API 키 교체 후 재시작' })).toBe('키·비밀 값');
    expect(ownerOnlyWhy({ title: '.env 옮기기' })).toBe('키·비밀 값');
    expect(ownerOnlyWhy({ title: 'gh 로그인 후 머지' })).toBe('로그인·계정');
    expect(ownerOnlyWhy({ title: '오래된 로그 삭제' })).toBe('삭제');
    expect(ownerOnlyWhy({ title: 'Server disk cleanup (merged 2 cards)' })).toBe('삭제');
    expect(ownerOnlyWhy({ title: 'ai-msg 강제 재시작' })).toBe('강제 재시작·종료');
    expect(ownerOnlyWhy({ title: 'msg-x kill 후 재시작' })).toBe('강제 재시작·종료');
    expect(ownerOnlyWhy({ title: 'ARMED 켜는 루프 설치' })).toBe('ARMED·FSD');
    expect(ownerOnlyWhy({ title: 'FSD 루프 설치' })).toBe('ARMED·FSD');
  });

  it('every protected unit and port is the owner\'s', () => {
    for (const u of ['cblabx-web.service 재시작', 'trading-status 재시작', 'go-live-status 재시작', 'hermes-gateway 재시작', 'nexus-engine 재시작', 'fsd-supervisor 재시작', 'collectors 재시작', 'ob-collector 옮기기']) expect(isAuto({ title: u })).toBe(false);
    for (const p of [8771, 8783, 8792, 8793, 8830]) expect(ownerOnlyWhy({ title: `포트 ${p} 서비스 재시작` })).toBe('보호된 서비스·포트');
    expect(ownerOnlyWhy({ title: 'risk.yaml 문구 고치기' })).toBe('NEXUS·트레이딩 쪽 변경');
  });

  it('a move is not a delete; a delete is not a move', () => {
    expect(isAuto({ title: '큰 파일 /data 로 옮기기 (mv + 링크)' })).toBe(true);
    expect(isAuto({ title: '큰 파일 옮기고 원본 지우기' })).toBe(false);
    expect(isAuto({ title: 'move logs then rm -rf old' })).toBe(false);
  });

  it('a restart is automatic only for MSG\'s own units', () => {
    expect(isAuto({ title: 'msg-autopilot.timer 재시작' })).toBe(true);
    expect(auto({ title: 'restart listing-hedged-ddari.service' }).auto).toBe(false);
    expect(auto({ title: 'yapping-bot.service 재시작' })).toEqual({ auto: false, why: 'MSG 밖 서비스 재시작' });
    expect(auto({ title: '봇 재시작' })).toEqual({ auto: false, why: 'MSG 밖 서비스 재시작' });
    expect(auto({ title: 'ai-msg.service 와 perp-store.service 재시작' }).auto).toBe(false);
  });

  it('a merge whose card says a check still fails is not automatic', () => {
    expect(auto({ kind: 'pr-merge', title: 'Merge grok/brawl-q1113 into main', detail: 'flat gate still fails both sizes' })).toEqual({ auto: false, why: '테스트·검사가 아직 실패' });
    expect(isAuto({ kind: 'pr-merge', title: 'Merge feat/a', detail: '빌드 실패' })).toBe(false);
    expect(isAuto({ kind: 'pr-merge', title: 'Merge feat/a', detail: '161 passed, 0 failed' })).toBe(true);
  });

  it('a card that asks the owner to choose stays the owner\'s even when its title says 머지 (no auto loop)', () => {
    // the live card an auto job filed on 2026-11-16 01:52 when the repo had no main
    expect(auto({ title: '머지 대상 브랜치 지정 필요: feat/x-tips-1115', detail: '자동 승인으로 답할 수 없는 질문: 대상 = feat/crosspost-fable-1112 | master 택1. 근거 ~/jobs/20261116-task/REPORT.md' })).toEqual({ auto: false, why: '오너가 골라야 하는 질문' });
    expect(isAuto({ title: '머지: feat/a', detail: '어느 브랜치에 합칠지 정해 주세요' })).toBe(false);
    expect(isAuto({ title: '머지: feat/a', detail: '테스트 통과, main 에 합칩니다' })).toBe(true);
  });

  it('the msg-autopilot held-merge boilerplate is not a delete ask; hold.json is the owner\'s own hold', () => {
    const detail = 'msg-autopilot: fix/a 는 BRIEF "오너 승인" 라 자동 머지하지 않습니다. 워크트리: ~/ai-msg-a\n머지해도 되면 승인해 주세요. 풀려면 ~/.msg/autopilot/hold.json 의 항목을 지우고 표식을 정리하면 됩니다.';
    expect(auto({ kind: 'pr-merge', title: '머지 승인 필요: fix/a', detail })).toMatchObject({ auto: true, what: 'merge' });
    expect(auto({ kind: 'pr-merge', title: '머지 승인 필요: fix/a', detail: detail.replace('BRIEF "오너 승인"', 'hold.json · 오너가 보류') })).toEqual({ auto: false, why: '오너가 직접 보류한 브랜치' });
  });

  it('a merge that changes these rules, or touches trading code, needs the owner (files read from the diff)', () => {
    for (const f of ['src/shared/auto-approve.ts', 'src/shared/decide-rule.ts', 'src/shared/owner-share.ts', 'src/server/hub/controls/guard.ts', 'src/server/hub/controls/approvals.ts']) {
      expect(auto({ kind: 'pr-merge', title: '머지 승인 필요: fix/a', extra: `src/ui/x.tsx\n${f}` })).toEqual({ auto: false, why: '자동 승인·잠금 규칙 자체를 바꿈' });
    }
    expect(isAuto({ kind: 'pr-merge', title: '머지 승인 필요: fix/a', extra: 'src/shared/binance-notional.ts' })).toBe(false);
    expect(isAuto({ kind: 'pr-merge', title: '머지 승인 필요: fix/a', extra: 'src/ui/hub/Glance.tsx\nfix: 개요 줄바꿈' })).toBe(true);
  });

  it('a deploy to another server is the owner\'s', () => {
    expect(ownerOnlyWhy({ kind: 'deploy', title: '배포', deploy: { target: 'yapping-bot' } })).toBe('다른 서버 배포');
    expect(ownerOnlyWhy({ kind: 'deploy', title: '배포', deploy: { target: 'ai-msg-bot' } })).toBeNull();
    expect(ownerOnlyWhy({ title: '공개 배포 머지' })).toBe('공개 게시·외부 배포');
  });
});
