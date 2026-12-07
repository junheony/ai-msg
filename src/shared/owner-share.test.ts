import { describe, expect, it } from 'vitest';
import { consequenceOf } from './consequence';
import { buttonsOf, decideBucketOf } from './decide-rule';
import { heldMergeBranch, ownerShareOf, resultShareOf } from './owner-share';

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

// X 팁 2026-11-18 (결과가 있는 곳에만 관문): the 개요's top card read 「… 메인 합치기 대기 → 실제 돈으로 거래가 나가요」 for a
// merge because its branch is named feat/live-rail-1116. Real live-inbox cards, as they are on 2026-11-18.
describe('resultShareOf — what the card says will happen', () => {
  const liveRail = { id: '20261116T090019Z-4-3-feat-live-rail-1116', kind: 'generic', from: 'msg-boss', title: '머지 대기 4.3시간: feat/live-rail-1116', humanTitle: null };

  it('a merge whose only "live" is in its branch name merges code: 메인에 합쳐져요, not 실제 돈', () => {
    expect(resultShareOf(liveRail)).toBe('머지');
    const b = decideBucketOf(liveRail, {});
    expect(b.share).toBe('머지');
    expect(consequenceOf(liveRail, b.share!, { branch: b.branch }).then).toBe('이 변경을 승인하면 메인에 합쳐져요');
    expect(consequenceOf(liveRail, b.share!, { branch: b.branch }).undo).toBe('되돌리기 가능');
    // the owner reads plain words only — no branch, slug, hash or status code on the top card
    const c = consequenceOf(liveRail, b.share!, { branch: b.branch });
    expect(`${c.then} ${c.undo}`).not.toMatch(/[/\\_`{}<>=]|\b[a-z0-9]+(?:-[a-z0-9]+)+\b|\b[0-9a-f]{7,}\b|\b(?:DONE|BLOCKED|pending|approved|undefined|null|live)\b/i);
    expect(resultShareOf({ kind: 'pr-merge', title: 'Merge feat/live-rail-1116 into main' })).toBe('머지');
    expect(resultShareOf({ kind: 'pr-merge', title: 'feat/live-rail-1116' })).toBe('머지');
  });

  it('who decides does not change: the card stays the owner\'s, Telegram still opens it in MSG only', () => {
    expect(ownerShareOf(liveRail)).toBe('실거래');
    expect(decideBucketOf(liveRail, {}).bucket).toBe('owner');
    expect(buttonsOf({ ...liveRail, detail: '' }, decideBucketOf(liveRail, {}).share)).toBe('open');
  });

  it.each([
    ['generic', 'Bithumb volmax live + dashboard (merged 2 cards)', '빗썸 거래량 봇 실거래 시작과 화면 교체'],
    ['deploy', 'Deploy ioc-c123-live to quant seoul: dry 10min then live C1 IOC (50만 account)', '소액 IOC 라이브 테스트 서울 배포'],
    ['deploy', 'ioc-c123-live: add T_HS/T_CB priority tiers + V_BN veto A/B (proposal only)', 'IOC 라이브에 트리거 3개 소액 추가'],
    ['generic', 'cheon tick-ratio stage1 go-live (after account setup)', '천억 계정 틱비율 1단계 시작'],
    ['generic', 'Merge feat/x into main and go live', null],
    ['generic', '머지 후 실거래 켜기: feat/live-rail-1116', null],
    ['generic', 'Deploy feat/live-rail-1116 to quant seoul', null],
    ['pr-merge', 'Merge feat/live-rail-1116 and switch the bot to live', null],
    ['generic', '머지 대기: feat/live-rail-1116', '실거래 켜는 변경 합치기'],
  ] as const)('a real trading card stays 실제 돈: %s', (kind, title, humanTitle) => {
    const a = { id: 'x', kind, title, humanTitle };
    expect(resultShareOf(a)).toBe('실거래');
    expect(consequenceOf(a, decideBucketOf(a, {}).share!).then ?? '실제 돈으로 거래가 나가요').toContain('실제 돈으로 거래가 나가요');
  });
});
