import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { goalOrder, GOAL_ALIVE, GOAL_DAILY_CAP, GOAL_PER_TAB_DAY, LOOP_DEFAULTS, parseConfig } from './loop';
import { GOAL_PRIORITY, GOAL_TABS, LOOP_SKIP_TABS, goalRank, loopTodo, parseGoal, readGoals, goalWorkBrief, UI_EVIDENCE_RULE, type GoalGap } from './goals';
import { floorOf, reportClaimsUiWork, touchesUiWork, tabOfRun, uiEvidenceGap, rulesVerdict, type VerifyFacts } from './verify';
import { tabCoverageLines } from './report-line';
import { serverTabKey } from '../../../shared/tab-key';
import { tabName } from './tabnext';
import { HUB_MODES, serverModeId } from '../../../ui/hub/modes';

// 위키 is a reading room onto the handoff wiki: it makes nothing, so the loop has no goal for it
const UI_TABS = [...new Set(HUB_MODES.map((m) => serverModeId(m.id)))].filter((t) => t !== 'wiki');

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
    expect(GOAL_PER_TAB_DAY).toBe(2);
    expect(GOAL_ALIVE).toBe(2);
    expect(LOOP_DEFAULTS).toMatchObject({ dailyCap: 18, dailyCapMax: 30, gradeDailyCap: 40 });
    // every active tab gets at least its one run a day, and most a second, inside the goal cap
    expect(GOAL_DAILY_CAP).toBeGreaterThanOrEqual((GOAL_TABS.length - LOOP_SKIP_TABS.size) * 1.5);
    expect(parseConfig({}).dailyCapMax).toBe(30);
  });
  it('goal-run caps come from config.json (goalDailyCap/goalPerTabDay), with 24 / 2 as the defaults (2026-12-07)', () => {
    expect(LOOP_DEFAULTS).toMatchObject({ goalDailyCap: 24, goalPerTabDay: 2 });
    expect(parseConfig({})).toMatchObject({ goalDailyCap: 24, goalPerTabDay: 2 });
    expect(parseConfig({ goalDailyCap: 10, goalPerTabDay: 1 })).toMatchObject({ goalDailyCap: 10, goalPerTabDay: 1 });
    // out of range falls back to the default
    expect(parseConfig({ goalDailyCap: 9999, goalPerTabDay: 99 })).toMatchObject({ goalDailyCap: 24, goalPerTabDay: 2 });
  });
  it('라이브 프로덕트 is a loop tab with its own grade, inside the same cap', () => {
    expect(GOAL_TABS).toEqual(expect.arrayContaining(['products', 'payback', 'stock']));
    for (const t of ['products', 'payback', 'stock'] as const) {
      expect(LOOP_SKIP_TABS.has(t)).toBe(false);
      expect(LOOP_DEFAULTS.gradeTabs).toContain(t);
    }
    expect(tabName('products')).toBe('라이브 프로덕트');
    expect(tabName('payback')).toBe('Payback');
    expect(tabName('stock')).toBe('Stock Terminal');
    expect(GOAL_DAILY_CAP).toBe(24);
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
    expect(b('game')).toContain('MSG 화면 변경 없음');
    expect(b('ops')).not.toContain('MSG 화면 변경 없음');
  });
  it('a goal job carries its lessons in the brief, not in the actions (P1-5: goal jobs had none)', () => {
    const g: GoalGap = { tab: 'ops', goals: ['g'], source: '', where: null, file: '/x/ops.md', alerts: [] };
    const sec = '## 같은 실수 반복 — 금지 (자동 포함)\n- 금지: x\n<!-- msg-lessons: test-evidence -->';
    const w = goalWorkBrief(g, null, (p) => p, { lessons: sec });
    expect(w.brief).toContain(sec);
    expect(w.actions).not.toContain('msg-lessons');
    expect(goalWorkBrief(g, null, (p) => p, { lessons: '  ' }).brief).toBe(goalWorkBrief(g, null, (p) => p).brief);
  });
});

describe('명시 탭 키 · 판정 불가 · 회전 · 탭별 줄', () => {
  it('a run belongs to its goal root or mode, never to its name', () => {
    expect(tabOfRun({ loop: { root: 'goal:trading:2026-11-20:1' }, mode: 'ops' })).toBe('trading');
    expect(tabOfRun({ mode: 'telegram' })).toBe('yapping');
    expect(tabOfRun({ mode: 'x' })).toBe('yapping');
    expect(tabOfRun({})).toBeUndefined();
    expect(serverTabKey('design')).toBe('design');
    const v = rulesVerdict({ run: { id: 'jobs:a', name: 'design-fix-trading', path: '~/jobs/a', account: 'a', loop: { root: 'goal:design:d:1' } }, facts: { status: 'done', statusLine: 'DONE', tests: null, commits: null, diffStat: null, diff: null, shots: [], secret: false }, attempt: 1, now: 't', why: 'cap' });
    expect(v.tab).toBe('design');
  });
  it('a shot with an unreadable name is 판정 불가, not a miss; no shot at all is a miss', () => {
    expect(uiEvidenceGap('ops', ['shots/screen.png'])).toEqual([]);
    expect(uiEvidenceGap('ops', ['shots/screen.png', 'ops-1440.png'])).toEqual([]);
    expect(uiEvidenceGap('ops', [])).toHaveLength(4);
  });
  it('rotation: at cap 18 every tab with an open item gets a run, home and msg included', () => {
    const run = GOAL_TABS.filter((t) => !LOOP_SKIP_TABS.has(t));
    const gaps = run.map((tab): GoalGap => ({ tab, goals: ['g'], source: '', where: null, file: `/x/${tab}.md`, alerts: [] }));
    const n = new Map<string, number>(), at = new Map<string, string>();
    for (let i = 0; i < 18; i++) {
      const g = goalOrder([...gaps], (t) => n.get(t) ?? 0, (t) => at.get(t) ?? '').find((x) => (n.get(x.tab) ?? 0) < GOAL_PER_TAB_DAY)!;
      n.set(g.tab, (n.get(g.tab) ?? 0) + 1); at.set(g.tab, String(i).padStart(3, '0'));
    }
    for (const t of run) expect(n.get(t) ?? 0, t).toBeGreaterThanOrEqual(1);
    expect(n.get('home')).toBeGreaterThanOrEqual(1);
    expect(n.get('msg')).toBeGreaterThanOrEqual(1);
  });
  it('a down alert on a tab with no run today goes first', () => {
    const mk = (tab: string, down: boolean): GoalGap => ({ tab, goals: ['g'], source: '', where: null, file: 'f', alerts: down ? [{ level: 'down', text: 'x', since: '' }] : [] });
    expect(goalOrder([mk('blog', false), mk('home', true)], () => 0, () => '')[0]!.tab).toBe('home');
    expect(goalOrder([mk('blog', false), mk('home', true)], (t) => (t === 'home' ? 1 : 0), () => '')[0]!.tab).toBe('blog');
  });
  it('the per-tab line counts launches today, verdicts in 24h and open items', () => {
    const day = '2026-11-20', ts = '2026-11-20T05:00:00Z', kst = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
    const lines = tabCoverageLines({ tabs: ['home', 'design'], decisions: JSON.stringify({ act: 'launched', goal: 'home', ts }) + '\n', verdicts: JSON.stringify({ tab: 'home', ts }) + '\nnot json\n', openItems: { home: 3, design: null }, day, nowMs: Date.parse('2026-11-20T09:00:00Z'), kstDay: kst });
    expect(lines).toEqual(['home: 실행 1 · 판정 1 · 열린 항목 3', 'design: 실행 0 · 판정 0 · 열린 항목 파일 없음']);
  });
  it('the live goal files exist with an open item (home, design, ops, msg)', async () => {
    const dir = path.join(os.homedir(), 'wiki', 'goals');
    for (const t of ['home', 'design', 'ops', 'msg']) {
      const md = await fs.readFile(path.join(dir, `${t}.md`), 'utf8').catch(() => null);
      if (md === null) continue; // a machine without the wiki
      expect(loopTodo(md).filter((i) => !i.done && !i.owner).length, t).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('reportClaimsUiWork — a report that denies touching the screen is not a screen job', () => {
  it('"UI 변경 없음"·"해당 없음"·"안 돌림" 줄만 있으면 화면 일이 아니다', () => {
    expect(reportClaimsUiWork('- 화면 샷·디자인 린트 → 해당 없음 — UI 변경 없음\n스크린샷: 없음\n디자인 린트: 안 돌림 — 화면 변경 없음')).toBe(false);
    expect(reportClaimsUiWork('- 샷·화면 변경 없음 — 디자인 린트·화면 검증은 해당 없음(UI 코드 변경 0).')).toBe(false);
    expect(reportClaimsUiWork(null)).toBe(false);
    expect(reportClaimsUiWork('BUILD_WIN exit=0 · BUILD_MAC exit=0')).toBe(false);
  });
  it('실제로 화면을 만졌다고 쓴 줄이 하나라도 있으면 화면 일이다', () => {
    expect(reportClaimsUiWork('- 화면: 상세 패널 줄바꿈 수정\n- 해당 없음')).toBe(true);
    expect(reportClaimsUiWork('1440 샷 → 했다')).toBe(true);
    expect(reportClaimsUiWork('UI 코드 변경 120줄')).toBe(true);
  });
});

describe('reportClaimsUiWork — 12/06~07 blog 리서치: "화면 실행 없음" 은 화면 일이 아니다 (라이브 샷 55점 캡 오판)', () => {
  const blog = '스크린샷: 없음 — Markdown 문서 보완만 수행했다.\n- 후속 화면 로그에 차수 포함·실패 보존 → 화면 실행 없음; 문서 검증에 적용했다.\n- HTTP 서버 없이 작업·UI 변경 시 화면 증거 → HTTP 서버·UI 변경 없음.';
  it('화면 실행·검증·증거가 없었다고 쓴 줄은 부정으로 읽는다', () => {
    expect(reportClaimsUiWork(blog, 'blog')).toBe(false);
    expect(touchesUiWork('blog', null, blog)).toBe(false);
    expect(reportClaimsUiWork('화면 검증은 하지 않았다 — 수집만', 'research')).toBe(false);
  });
  it('품질 기준은 그대로: 화면을 바꿨다는 줄이나 src/ui diff 는 여전히 화면 일이다', () => {
    expect(reportClaimsUiWork(`${blog}\n- 화면: 상세 패널 줄바꿈 수정`, 'blog')).toBe(true);
    expect(touchesUiWork('blog', ' src/ui/hub/Blog.tsx | 4 ++--', blog)).toBe(true);
    expect(uiEvidenceGap('blog', ['shots/blog-1440.png', 'shots/blog-390.png'])).toEqual(['1024–1100', '상세·펼친 보기']);
  });
});

describe('reportClaimsUiWork — game 탭은 보고서 문장이 아니라 MSG UI 경로 diff 로만 화면 일을 센다', () => {
  const cases = [
    '결과: game: Neon Apex 발매 준비 묶음 완성 — 상점 문구 EN·KO 1벌, 스크린샷 3장(1280x720), 자체 점검 11개 항목 전부 통과.\n스크린샷: /home/max/jobs/20261126-game/out/store-pack/ (게임 화면, 빌드 sha cdc079f9)',
    '- `python3 out/check_itch.py` → 12개 PASS: 외부 리소스 요청 0, viewport meta 있음, 스크린샷 3장 1280x720.\n오너가 화면에서 이름이 다르면 맞춰 넣으면 된다.',
    '- 패키지는 구버전 빌드 기준으로 통과다. 지금 패키지를 그대로 올리면 폰 점검·스크린샷도 구버전 기준이다.',
  ];
  it('사례 3건(20261126-game, 20261126-game-2, 20261128-game-neon-apex-itch-v2-6)은 화면 일이 아니다', () => {
    for (const c of cases) expect(reportClaimsUiWork(c, 'game')).toBe(false);
  });
  it('다른 탭은 같은 문장이 그대로 화면 일이고, game 이어도 src/ui 를 바꾼 diff 는 화면 일로 남는다', () => {
    for (const c of cases.slice(0, 2)) expect(reportClaimsUiWork(c, 'ops')).toBe(true);
    const uiDiff = ' src/ui/tabs/GameTab.tsx | 12 ++++--\n 1 file changed, 8 insertions(+), 4 deletions(-)';
    const gameDiff = ' out/store-pack/cover.png | Bin 0 -> 9000 bytes\n 1 file changed';
    for (const c of cases) expect(touchesUiWork('game', gameDiff, c)).toBe(false);
    expect(touchesUiWork('game', uiDiff, '- 화면: 상세 패널 줄바꿈 수정')).toBe(true);
    expect(touchesUiWork('ops', gameDiff, cases[0]!)).toBe(true);
    expect(touchesUiWork(null, uiDiff, cases[0]!)).toBe(false);
  });
});

describe('touchesUiWork — 12/02~12/04 game 사례 3건 (Neon Apex 조회수 수집·집계, MSG 화면 안 만짐)', () => {
  const cases = [
    '화면 변경 없음 — 바꾼 파일: out/daily/ 아래 위 5개와 schedule 2개뿐(화면 코드 render_table.py 는 game-2 커밋 6a0d20d 그대로). 샷·디자인 린트는 해당 없음\n스크린샷: 없음',
    '스크린샷: 없음 — 화면을 바꾸지 않았다(러너·타이머 파일뿐). 허브 경고 neon-apex-phone-check(빌드 후 소스 수정)는 범위 밖이라 보고만 한다.',
    '스크린샷: 없음 — UI 변경 없음. 디자인 린트·화면 검증·디자이너 점검은 적용하지 않는다.\n요구 대조: UI 빌드·샷·디자인 린트·화면 검증 → 안 했다 — 이번 작업은 보고서 형식 수정으로 UI 조건 비적용.',
  ];
  it('20261202-game-neon-apex-1, 20261203-game-neon-apex-1, 20261204-1-2-game-neon-apex 는 화면 일이 아니라 샷 캡이 없다', () => {
    for (const c of cases) {
      expect(touchesUiWork('game', null, c)).toBe(false);
      const f = { status: 'done', statusLine: 'DONE', shots: [], uiTab: touchesUiWork('game', null, c) ? 'game' : null } as unknown as VerifyFacts;
      expect(floorOf(f)).toBeNull();
    }
  });
});
