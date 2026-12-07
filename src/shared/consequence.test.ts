import { describe, expect, it } from 'vitest';
import { consequenceOf, subjectOf } from './consequence';
import { OWNER_SHARES } from './owner-share';

/** What the owner must never read on a card: a path, a branch, a slug, an id, a status code, a function name. */
export const DEV_TEXT = /[/\\_`{}<>=]|\b[a-z0-9]+(?:-[a-z0-9]+)+\b|\b[0-9a-f]{7,}\b|\b(?:DONE|BLOCKED|pending|approved|undefined|null)\b|\w+\(\)/;

describe('승인 카드 결과 한 줄', () => {
  it('says what pressing 승인 changes, by the card\'s own kind and words', () => {
    expect(consequenceOf({ kind: 'deploy', title: '배포 승인: 영상 공장 새 버전' }, '배포').then).toBe('영상 공장 새 버전을 승인하면 실제 서버에 올라가요');
    expect(consequenceOf({ title: 'Restart hermes-gateway', humanTitle: 'Hermes 재시작으로 새 알림 토픽 무시하게 하기' }, '배포').then).toBe('Hermes를 승인하면 한 번 다시 켜져요');
    expect(consequenceOf({ title: 'Unity Hub 로그인 부탁드려요' }, '로그인', { who: '터미널' }).then).toBe('Unity Hub 로그인을 승인하면 터미널의 기다리던 작업이 이어져요');
    expect(consequenceOf({ kind: 'pr-merge', title: '머지 승인 필요: grok/msg-game-tab-1112' }, '머지', { branch: 'grok/msg-game-tab-1112' }).then).toBe('이 변경을 승인하면 검사 통과 시 메인에 합쳐져요');
    expect(consequenceOf({ title: 'bbai 빌드물 약 86G 정리' }, '삭제').then).toBe('bbai 빌드물 약 86G 정리를 승인하면 실제로 지워져요');
    expect(consequenceOf({ title: 'x', humanTitle: '빗썸 거래량 봇 실거래 시작' }, '실거래').then).toBe('빗썸 거래량 봇 실거래 시작을 승인하면 실제 돈으로 거래가 나가요');
    expect(consequenceOf({ title: '배포', hook: true }, '배포').then).toBe('이 요청을 승인하면 요청한 쪽이 바로 실행해요');
  });

  it('a scope line for this one card and whether it can be undone', () => {
    expect(consequenceOf({ title: 'BSC node replace decision (merged 4 cards)', humanTitle: 'BSC 노드를 새 데이터로 바꿀지 정하기' }, '배포').scope).toBe('묶음 4건 함께');
    expect(consequenceOf({ kind: 'pr-merge', title: 'm', pr: { files: 3 } }, '머지').scope).toBe('파일 3개');
    expect(consequenceOf({ kind: 'deploy', title: 'd', deploy: { target: 'quant seoul /home/ubuntu/jobs/x' } }, '배포').scope).toBe('이 요청 1건만');
    expect(consequenceOf({ kind: 'deploy', title: 'd', deploy: { target: '서울 서버' } }, '배포').scope).toBe('서울 서버에만');
    const undo = Object.fromEntries(OWNER_SHARES.map((s) => [s, consequenceOf({ title: 'x' }, s).undo]));
    expect(undo).toEqual({ 실거래: '되돌리기 불가', 키: '되돌리기 불가', 삭제: '되돌리기 불가', 배포: '되돌리기 가능', 머지: '되돌리기 가능', 로그인: '되돌릴 것 없음' });
  });

  it('never puts a branch, a path, a slug or an id on the card — those fall back to 이 변경 / 이 요청', () => {
    const raw = [
      { kind: 'pr-merge', title: 'Merge feat/public-p0-20261112 + feat/dash-productize-20261112' },
      { kind: 'deploy', title: 'Deploy ioc-c123-live to quant seoul', deploy: { target: 'quant seoul /home/ubuntu/jobs/ioc-c123-live-20261115', version: 'deploy.tar sha256 4b10242085c7' } },
      { title: 'restart listing-hedged-ddari.service (A settle window 60cf31b)' },
      { title: 'Enable btc_decouple_watch scan timer' },
      { title: '정하실 일: 담당 점검: OPS 담당 — 서브3(맥북) 정지 · launchd 프로세스 없음 · 하트비트 10분 전' },
    ];
    for (const a of raw) for (const s of OWNER_SHARES) {
      const c = consequenceOf(a, s, { who: '터미널' });
      expect(`${c.then ?? ''} ${c.scope} ${c.undo}`).not.toMatch(DEV_TEXT);
    }
    expect(consequenceOf(raw[0]!, '머지').subjectFrom).toBe('generic');
    expect(subjectOf('restart listing-hedged-ddari.service')).toBeNull();
  });

  it('a card that asks for a choice has no one result: then is null and the card keeps its own words', () => {
    expect(consequenceOf({ title: 'Sub printer cleanup (merged 4 cards)', humanTitle: '서브 프린터를 어떻게 할지 정하기' }, '삭제')).toEqual({ then: null, scope: '묶음 4건 함께', undo: '되돌리기 불가', subjectFrom: 'card' });
    expect(consequenceOf({ title: 'Han live decisions', humanTitle: 'Han 실거래 관련 결정 한 번에' }, '실거래').then).toBeNull();
    expect(consequenceOf({ title: 'x', humanTitle: '상장 모의 따리 프로그램을 한 번 다시 켜도 될까요' }, '배포').then).toBe('상장 모의 따리 프로그램을 승인하면 한 번 다시 켜져요');
  });

  it('never says what the card does not carry (a downtime, an auto deploy)', () => {
    for (const s of OWNER_SHARES) {
      const c = consequenceOf({ title: 'Hermes 재시작', kind: 'pr-merge' }, s);
      expect(c.then ?? '').not.toMatch(/초|끊김|자동 배포/);
    }
  });
});
