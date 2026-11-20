import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GOAL_ALIVE, GOAL_DAILY_CAP, GOAL_PER_TAB_DAY, LOOP_DEFAULTS, parseConfig } from './loop';
import { GOAL_PRIORITY, GOAL_TABS, LOOP_SKIP_TABS, goalRank, loopTodo, parseGoal, readGoals, goalWorkBrief, UI_EVIDENCE_RULE, type GoalGap } from './goals';
import { floorOf, uiEvidenceGap, type VerifyFacts } from './verify';
import { tabName } from './tabnext';
import { HUB_MODES, serverModeId } from '../../../ui/hub/modes';

const UI_TABS = [...new Set(HUB_MODES.map((m) => serverModeId(m.id)))];

describe('모든 탭이 루프 안에 있다', () => {
  it('every UI tab maps to a loop tab; only stable and updown are skipped', () => {
    for (const t of UI_TABS) expect(GOAL_TABS as readonly string[], t).toContain(t);
    expect([...LOOP_SKIP_TABS].sort()).toEqual(['stable', 'updown']);
    expect(serverModeId('x')).toBe('yapping');
    expect(serverModeId('telegram')).toBe('yapping');
  });
  it('design and home are named and ranked after the revenue tabs, MSG last', () => {
    expect(tabName('design')).toBe('디자인 갤러리');
    expect(tabName('home')).toBe('개요');
    expect(goalRank('blog')).toBe(0);
    expect(goalRank('design')).toBeGreaterThan(goalRank('ops'));
    expect(goalRank('design')).toBeLessThan(goalRank('msg'));
    expect(GOAL_PRIORITY.at(-1)).toBe('msg');
  });
  it('the cap defaults', () => {
    expect(GOAL_DAILY_CAP).toBe(24);
    expect(GOAL_PER_TAB_DAY).toBe(3);
    expect(GOAL_ALIVE).toBe(2);
    expect(LOOP_DEFAULTS).toMatchObject({ dailyCap: 18, dailyCapMax: 30, gradeDailyCap: 40 });
    // every active tab gets at least its one run a day, and most a second, inside the goal cap
    expect(GOAL_DAILY_CAP).toBeGreaterThanOrEqual((GOAL_TABS.length - LOOP_SKIP_TABS.size) * 1.5);
    expect(parseConfig({}).dailyCapMax).toBe(30);
  });
  it('gradeTabs default covers every tab the loop runs', () => {
    const run = GOAL_TABS.filter((t) => !LOOP_SKIP_TABS.has(t));
    for (const t of run) expect(LOOP_DEFAULTS.gradeTabs, t).toContain(t);
    for (const t of LOOP_SKIP_TABS) expect(LOOP_DEFAULTS.gradeTabs).not.toContain(t);
  });
  it('home and design parse as goals with open items and no owner item', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'goals-'));
    const body = '# t\n탭: design\n목표: (기본) 목표가 따로 없으면 이 탭의 파이프라인을 상용화 퀄리티로 자동화하는 게 목표. 재귀적으로 검증·개선한다.\n\n## 루프가 할 일\n- [ ] 화면 확인 — 1440 샷\n- [ ] 좁은 칼럼 — 1060 샷\n';
    await fs.writeFile(path.join(dir, 'design.md'), body);
    await fs.writeFile(path.join(dir, 'home.md'), body.replace('design', 'home'));
    const gs = await readGoals(dir);
    expect(gs.map((g) => g.tab).sort()).toEqual(['design', 'home']);
    expect(parseGoal(body, 'design.md')?.tab).toBe('design');
    expect(loopTodo(body).filter((i) => !i.done && !i.owner)).toHaveLength(2);
  });
});

describe('라이브 증거 없이는 화면 항목이 통과하지 못한다', () => {
  const all = ['shots/ops-1440.png', 'shots/ops-1060.png', 'shots/ops-390.png', 'shots/ops-detail-1440.png'];
  it('names what is missing', () => {
    expect(uiEvidenceGap('ops', all)).toEqual([]);
    expect(uiEvidenceGap('ops', [])).toEqual(['1440', '1024–1100', '390', '상세·펼친 보기']);
    expect(uiEvidenceGap('ops', ['a-1440.png', 'a-390.png', 'a-detail.png'])).toEqual(['1024–1100']);
    // collapsed only: no detail shot
    expect(uiEvidenceGap('ops', all.slice(0, 3))).toEqual(['상세·펼친 보기']);
  });
  it('X and Telegram both for yapping', () => {
    expect(uiEvidenceGap('yapping', all)).toEqual(['X 탭', 'Telegram 탭']);
    const two = ['x-1440.png', 'x-1060.png', 'x-390.png', 'x-detail.png', 'telegram-1440.png'];
    expect(uiEvidenceGap('yapping', two)).toEqual([]);
    expect(uiEvidenceGap('yapping', two.filter((s) => !s.startsWith('telegram')))).toEqual(['Telegram 탭']);
  });
  it('floorOf caps a UI goal run without shots, not one that is not about the screen', () => {
    const f = (o: Partial<VerifyFacts>): VerifyFacts => ({ status: 'done', statusLine: 'DONE', tests: null, commits: null, diffStat: null, diff: null, shots: [], secret: false, ...o });
    expect(floorOf(f({ uiTab: 'ops' }))).toMatchObject({ cap: 55 });
    expect(floorOf(f({ uiTab: 'ops' }))!.why).toContain('라이브 샷 부족');
    expect(floorOf(f({ uiTab: 'ops', shots: all }))).toBeNull();
    expect(floorOf(f({ uiTab: null }))).toBeNull();
  });
  it('the work brief carries the rule and the tab fences', () => {
    const g = (tab: string): GoalGap => ({ tab, goals: ['g'], source: '', where: null, file: `/x/${tab}.md`, alerts: [] });
    const b = (tab: string) => goalWorkBrief(g(tab), null, (p) => p).brief;
    expect(b('ops')).toContain(UI_EVIDENCE_RULE);
    expect(b('trading')).toContain('주문·키·장부·DB·risk.yaml·hold.json');
    expect(b('quant')).toContain('~/quant-status');
    expect(b('artist')).toContain('오너 몫');
    expect(b('yapping')).toContain('Telegram');
  });
});
