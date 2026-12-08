// @vitest-environment jsdom
/**
 * 오너 12/8 22:12: 개요에서 오너의 눈길을 끄는 항목은 전부 "무슨 일 · 왜 멈췄나 · 왜 자동이 아닌가 · 승인하면"이 읽히는 문장이고,
 * 버튼은 하나, 이름은 구체적이어야 한다 (맨 "승인"·"거절"·"보기" 금지). 같은 실수가 되풀이되지 않게 pre-push 에서도 돈다.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApprovalItem } from '../../server/hub/controls/approvals';
import { DecisionList } from './DecisionList';
import { clarityOf, decisionsOf, loopItemsOf, NO_REASON } from './decisionClarity';

const NOW = Date.parse('2026-12-08T13:10:00Z');
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
let n = 0;
const appr = (o: Partial<ApprovalItem>): ApprovalItem => ({
  id: `a${++n}`, from: 'test', mode: 'msg', kind: 'generic', title: '요청', detail: '', links: [], createdAt: ago(1), locked: null, hook: false, ...o,
} as ApprovalItem);

const BARE = /^(승인|거절|보기|확인|결정|머지 승인|배포 승인|승인 대기)$/;

const LOOP_DETAIL = `오늘 루프가 실행하지 않고 멈춘 초안을 한 장에 모읍니다. 승인 = 이 묶음 전부 진행, 거절 = 전부 버림.

### 다음 작업 — 자동 처리: 브레인 머지 r21 머지 (머지·삭제)
자가 개선 루프가 만든 다음 작업 초안입니다. 머지·삭제 가 들어 있어 실행하지 않았습니다.
이전 작업: \`~/jobs/20261208-r21\` (STATUS: DONE).

### 목표 실행: products — 헬스 원인 기록 (배포·키·시크릿)
탭 목표에서 만든 작업에 배포·키·시크릿 가 들어 있어 실행하지 않았습니다.
`;

const STALLED_DETAIL = `msg-health (헬스 워치): 서버 작업이 보고 없이 멈췄거나 제한 시간을 넘겼어요.
오너나 담당 봇이 확인해 주세요. 자동으로 다시 시작하지는 않습니다.

- msg-tabs-r13b-20261208 · 담당 봇 ai-msg · 프로세스가 없고 REPORT가 없습니다
- nox-verify-20261208-bless · 담당 봇 nox · 프로세스가 없고 REPORT가 없습니다
`;

const FIXTURE: ApprovalItem[] = [
  appr({ title: '확인 필요: 서버 작업이 보고 없이 멈췄어요 — 어떻게 할지 정해 주세요', detail: STALLED_DETAIL, from: 'msg-health', createdAt: ago(2) }),
  appr({ title: '자가 개선 루프 묶음 2026-12-08 · 2건', detail: LOOP_DETAIL, from: 'msg-loop', createdAt: ago(3) }),
  appr({ title: 'game test env', humanTitle: '게임 테스트 환경 복구 승인', humanSummary: '테스트 도구가 빠져 검증을 시작할 수 없어요. 승인하면 의존성을 복구하고 테스트와 빌드를 다시 확인해요.', createdAt: ago(4) }),
  appr({ title: 'blog deploy', humanTitle: '블로그 화면 수정 반영', humanSummary: '좁은 화면의 날짜 탐색을 고쳤어요. 승인하면 검토한 수정을 운영 화면에 반영해요.', kind: 'deploy', mode: 'blog', git: { repo: 'x', head: 'job/blog-layout', base: 'main' }, createdAt: ago(5) }),
  appr({ title: 'reasonless card with nothing to say', createdAt: ago(0.5) }),
];

afterEach(cleanup);

describe('결정 문장 (decisionClarity)', () => {
  it('루프 묶음: 초안 제목과 "… 들어 있어 실행하지 않았습니다" 를 읽는다 (보고서 안의 다른 ### 는 초안이 아님)', () => {
    const items = loopItemsOf(`${LOOP_DETAIL}\n## Result card\n### 1. Visual\n`);
    expect(items.map((i) => i.title)).toEqual(['브레인 머지 r21 머지', 'products — 헬스 원인 기록']);
    const l = clarityOf(FIXTURE[1]!);
    expect(l.what).toContain('브레인 머지');
    expect(l.what).not.toContain('r21');
    expect(l.why).toContain('들어 있어 루프가 실행하지 않았어요');
    expect(l.rule).toContain('루프가 스스로 실행하지 않는 규칙');
    expect(l.then).toContain('전부 진행');
  });

  it('보고 없이 멈춘 작업: 작업 이름·담당 봇·이유를 적는다', () => {
    const l = clarityOf(FIXTURE[0]!);
    expect(l.what).toContain('MSG 탭 정리 1건');
    expect(l.what).not.toMatch(/msg-tabs|r13b/);
    expect(l.why).toContain('프로세스가 없고 작업 보고가 없습니다');
    expect(l.action.label).toBe('멈춘 작업 2건 내용 보기');
  });

  it('이유가 데이터에 없으면 "이유 기록 없음 — 로그 보기"', () => {
    expect(clarityOf(FIXTURE[4]!).why).toBeNull();
  });

  it('급한 순서: 새로 올라온 것부터', () => {
    const lines = decisionsOf(FIXTURE, NOW);
    expect(lines[0]!.item.id).toBe(FIXTURE[4]!.id); // 0.5시간 전 카드가 가장 새것
  });
});

describe('개요 결정 목록: 모든 항목에 이유와 구체적인 버튼 하나', () => {
  it('항목마다 왜 멈췄나·왜 자동이 아닌가·승인하면 이 비어 있지 않고, 버튼은 하나이며 맨 분류 단어가 아니다', () => {
    const lines = decisionsOf([...FIXTURE, appr({ title: 'extra one', createdAt: ago(7) }), appr({ title: 'extra two', createdAt: ago(8) })], NOW);
    render(<DecisionList lines={lines} now={NOW} canAct onApprove={() => {}} onOpenInbox={() => {}} />);
    const items = [...document.querySelectorAll('li.dl-item')];
    expect(items.length).toBe(Math.min(lines.length, 3)); // 개요는 급한 3건, 나머지는 승인함
    for (const li of items) {
      const q = within(li as HTMLElement);
      for (const id of ['dl-what', 'dl-why', 'dl-rule', 'dl-then']) {
        expect((q.getByTestId(id).textContent ?? '').trim().length, id).toBeGreaterThan(6);
      }
      const buttons = q.getAllByTestId('dl-action');
      expect(buttons).toHaveLength(1);
      const label = (buttons[0]!.textContent ?? '').trim();
      expect(BARE.test(label), `bare label: ${label}`).toBe(false);
      expect(label.length).toBeGreaterThan(5);
    }
    // 이유 없는 카드는 "이유 기록 없음 — 로그 보기"
    expect(screen.getAllByTestId('dl-why').some((e) => e.textContent === NO_REASON)).toBe(true);
  });

  it('맨 승인·거절 버튼과 나머지 타일, 서버 주의 줄은 없다', () => {
    render(<DecisionList lines={decisionsOf(FIXTURE, NOW)} now={NOW} canAct onApprove={() => {}} onOpenInbox={() => {}} />);
    expect(screen.queryByRole('button', { name: '승인' })).toBeNull();
    expect(screen.queryByRole('button', { name: '거절' })).toBeNull();
    expect(screen.queryByTestId('hud-rest')).toBeNull();
  });

  // 오너 규칙 12/8 23:47: 화면에 개발자 글자(경로·확장자·함수/변수·슬러그·브랜치·커밋·STATUS/REPORT 같은 영어 내부 말) 금지
  it('개발자 글자가 목록에도, 열어 본 내용에도 없다', () => {
    const lines = decisionsOf(FIXTURE, NOW);
    render(<DecisionList lines={lines} now={NOW} canAct onApprove={() => {}} onOpenInbox={() => {}} />);
    for (const b of screen.getAllByTestId('dl-action')) if (b.getAttribute('data-decision-act') === 'view') fireEvent.click(b);
    const shown = document.querySelector('[data-testid="decision-list"]')!.textContent ?? '';
    const DEV = /[~\\]|\/[\w.-]+|\b[\w-]+\.(?:md|sh|tsx?|jsx?|mjs|json|css|py|txt|log|service)\b|\b[a-z]+(?:[A-Z][a-z0-9]+)+\b|\b[a-z0-9]+_[a-z0-9_]+\b|\b[a-z][a-z0-9]*(?:-[a-z0-9]+)+\b|\b[0-9a-f]{7,40}\b|\b(?:STATUS|REPORT|BRIEF|BLOCKED|DONE|HTTP)\b|\b(?:feat|fix|chore|grok|codex)\/|\b[a-z]{3,}\b/;
    expect(shown.match(DEV)?.[0] ?? null, `개발자 글자: ${shown.match(DEV)?.[0]}`).toBeNull();
    // 항목마다 한국어 낱말이 문장을 이룬다
    for (const li of document.querySelectorAll('li.dl-item')) expect(/[가-힣]{2,}/.test(li.querySelector('[data-testid="dl-what"]')!.textContent ?? '')).toBe(true);
  });
});
