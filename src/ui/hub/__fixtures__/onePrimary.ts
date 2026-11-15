import type { TabRec, TabView } from '../../../server/hub/controls/tabnext.types';

/**
 * 재채점 P0-2 (2026-11-15): 한 화면의 채운(주) 버튼은 하나. 채운 버튼 = `.solid` 가 붙은 버튼·링크 (cb-btn · ctl-btn 둘 다).
 * 확인 창([role=dialog]) 안은 그 순간 화면을 덮는 다른 화면이라 세지 않는다. 접힌 칸 안도 센다 — 펼치면 같은 화면이다.
 */
export function filledButtons(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(':is(button, a).solid')].filter((e) => !e.closest('[role="dialog"]'));
}
export const filledLabels = (root: ParentNode): string[] => filledButtons(root).map((e) => e.textContent?.trim() ?? '');

const rec = (n: number, over: Partial<TabRec> = {}): TabRec => ({ id: `r${n}`, title: `추천 일 ${n}`, why: `이유 ${n}`, eta: '10분', lane: 'go', brief: '- 할 일', from: 'goal', ...over });
/** 추천 3장 + 루프가 알아서 할 일 1개: 예전 공통 블록이 채운 「실행」 3개를 그리던 모양. */
export const tabView = (mode: string, over: Partial<TabView> = {}): TabView => ({
  mode, now: '지금 상태 한 줄', recs: [rec(1), rec(2), rec(3)], auto: [rec(4, { auto: true })], timeline: [], score: null,
  acts: [], decisions: {}, held: [], by: 'rule', locked: false, ...over,
});
