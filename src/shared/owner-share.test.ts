import { describe, expect, it } from 'vitest';
import { heldMergeBranch, ownerShareOf } from './owner-share';

// real inbox titles from 2026-11-15
describe('ownerShareOf', () => {
  it.each([
    ['generic', 'Artist: Suno account, distributor, publish policy', null, '로그인'],
    ['generic', 'Security audit 2026-11-12: owner actions (sshd password off, ufw on)', null, '로그인'],
    ['generic', 'restart listing-hedged-ddari.service (A settle window 60cf31b)', null, '배포'],
    ['generic', 'Bithumb volmax live + dashboard (merged 2 cards)', '빗썸 거래량 봇 실거래 시작과 화면 교체', '실거래'],
    ['deploy', 'Deploy ioc-c123-live to quant seoul: dry 10min then live C1 IOC', null, '실거래'],
    ['generic', 'Server disk cleanup (merged 2 cards)', '서버 디스크 정리: 큰 파일 옮기기', '삭제'],
    ['generic', 'Merge feat/lhd-fast-merge-prep-20261115 into main (no restart)', null, '머지'],
    ['pr-merge', '머지 승인 필요: fix/entry-cards-paperbook-1115', null, '머지'],
    ['deploy', 'Deploy han_loop rank/inv-score patch', null, '배포'],
    ['generic', 'rotate the exchange API key', null, '키'],
  ] as const)('%s %s → %s', (kind, title, humanTitle, want) => {
    expect(ownerShareOf({ kind, title, humanTitle })).toBe(want);
  });

  it.each([
    ['NEXUS labels/watch/home row (merged 7 cards)', 'NEXUS 라벨·감시·알림 변경 적용 묶음'],
    ['BSC node replace decision (merged 4 cards)', 'BSC 노드를 새 데이터로 바꿀지 정하기'],
    ['trade-vs-sr: propose W6 shadow paper book (forward compare)', '실거래 비교 결과로 만든 규칙, 그림자 페이퍼로 시험할지'],
    ['IOC query attribution 원본 검증 증거 복구', '분석 원본 증거 복구 승인'],
    ['stable 법률 근거 원문 열람 + redlines 문서 갱신', null],
    ['문서만 고치기, 재시작 없이', null],
  ])('agent can carry on: %s', (title, humanTitle) => {
    expect(ownerShareOf({ kind: 'generic', title, humanTitle })).toBeNull();
  });

  it('reads the title, not a long detail that names things in passing', () => {
    expect(ownerShareOf({ kind: 'generic', title: '리포트 문구 정리', detail: 'restart 하지 않음, deploy 는 다음' })).toBeNull();
  });
});

describe('heldMergeBranch', () => {
  it('takes the branch of an autopilot hold card', () => {
    expect(heldMergeBranch({ kind: 'pr-merge', title: '머지 승인 필요: fix/entry-cards-paperbook-1115' })).toBe('fix/entry-cards-paperbook-1115');
  });
  it.each([
    ['generic', '머지 승인 필요: fix/a'],
    ['pr-merge', 'Merge feat/x into main'],
    ['pr-merge', '머지 승인 필요: --force'],
    ['pr-merge', '머지 승인 필요: main..evil'],
    ['pr-merge', '머지 승인 필요: a b'],
  ])('refuses %s %s', (kind, title) => {
    expect(heldMergeBranch({ kind, title })).toBeNull();
  });
});
