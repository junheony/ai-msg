/**
 * 탭별 목표 (~/wiki/goals/<tab>.md): what each hub tab is for, in the owner's own words with the source line. The
 * 자가 개선 루프 plans from the gap — the goal, the tab's open alerts (hub-history.json) and the last goal job's
 * REPORT (`현재:` / `다음:`) — and the overview shows the same three lines. A tab with no file has no goal: nothing
 * here invents one.
 *
 * File format (lines, any order; `목표:` may repeat):
 *   탭: quant
 *   목표: Sharpe ≥ 1.0 …
 *   출처: ~/quant-engine/GOAL.md:3
 *   현재 보는 곳: /mnt/data/re_g1/…  (optional: where the job reads the current value)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseLaunch, type LaunchItem } from '../../../shared/launch-checklist';

export interface TabGoal { tab: string; goals: string[]; source: string; where: string | null; file: string }
export interface TabAlert { level: 'down' | 'warn' | 'info'; text: string; since: string }
/**
 * The tab's 출시 체크리스트 next to the goal, when it has one: the next open item and the count. `<tab>-launch.md` for a
 * product, `<tab>-live-ready.md` for a trading tab's 라이브 준비 (same format; the first one found wins).
 */
export interface GoalLaunch { next: LaunchItem | null; done: number; total: number; file: string }
export const CHECKLIST_SUFFIXES = ['-launch.md', '-live-ready.md'] as const;
export interface GoalGap extends TabGoal { alerts: TabAlert[]; launch?: GoalLaunch }

/** Tab ids a goal file may name (src/ui/hub/modes.ts). The job itself runs as an 'ops' job in its own folder (read-only). */
export const GOAL_TABS = ['msg', 'nexus', 'trading', 'video', 'game', 'ops', 'updown', 'quant', 'yapping', 'home', 'blog', 'research', 'stable'] as const;

export function parseGoal(text: string, file: string): TabGoal | null {
  const val = (k: string) => [...text.matchAll(new RegExp(`^\\s*[-*]?\\s*${k}\\s*:\\s*(.+?)\\s*$`, 'gm'))].map((m) => m[1]!);
  const tab = val('탭')[0]?.toLowerCase() ?? path.basename(file, '.md');
  const goals = val('목표').map((g) => g.slice(0, 300)).slice(0, 6);
  if (!(GOAL_TABS as readonly string[]).includes(tab) || !goals.length) return null;
  return { tab, goals, source: (val('출처')[0] ?? '').slice(0, 200), where: val('현재 보는 곳')[0]?.slice(0, 200) ?? null, file };
}

export async function readGoals(dir: string): Promise<TabGoal[]> {
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith('.md') && n !== 'README.md' && !CHECKLIST_SUFFIXES.some((x) => n.endsWith(x))).sort();
  const out: TabGoal[] = [];
  for (const n of names) {
    const g = parseGoal(await fs.readFile(path.join(dir, n), 'utf8').catch(() => ''), path.join(dir, n));
    if (g && !out.some((x) => x.tab === g.tab)) out.push(g);
  }
  return out;
}

/** The open alerts per tab from hub-history.json (`open`: key → {mode, level, text, since}). */
export function openAlerts(raw: unknown): Map<string, TabAlert[]> {
  const out = new Map<string, TabAlert[]>();
  const open = raw && typeof raw === 'object' ? (raw as { open?: unknown }).open : null;
  if (!open || typeof open !== 'object') return out;
  for (const v of Object.values(open as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const a = v as Record<string, unknown>;
    if (typeof a.mode !== 'string' || typeof a.text !== 'string') continue;
    const level = a.level === 'down' || a.level === 'warn' ? a.level : 'info';
    out.set(a.mode, [...(out.get(a.mode) ?? []), { level, text: a.text.slice(0, 160), since: typeof a.since === 'string' ? a.since : '' }]);
  }
  return out;
}

/** The goals with their alerts, the worst first (down, then warn count). */
export async function goalGaps(o: { goalsDir: string; historyFile: string }): Promise<GoalGap[]> {
  const goals = await readGoals(o.goalsDir);
  const alerts = openAlerts(await fs.readFile(o.historyFile, 'utf8').then((t) => JSON.parse(t) as unknown, () => null));
  const score = (g: GoalGap) => g.alerts.filter((a) => a.level === 'down').length * 100 + g.alerts.filter((a) => a.level === 'warn').length;
  const launchOf = async (g: TabGoal): Promise<GoalLaunch | undefined> => {
    for (const suffix of CHECKLIST_SUFFIXES) {
      const file = path.join(path.dirname(g.file), `${g.tab}${suffix}`);
      const text = await fs.readFile(file, 'utf8').catch(() => null);
      if (text === null) continue;
      const { next, done, total } = parseLaunch(text);
      return total ? { next, done, total, file } : undefined;
    }
    return undefined;
  };
  const out = await Promise.all(goals.map(async (g): Promise<GoalGap> => {
    const launch = await launchOf(g);
    return { ...g, alerts: alerts.get(g.tab) ?? [], ...(launch ? { launch } : {}) };
  }));
  return out.sort((a, b) => score(b) - score(a));
}

/** `현재:` and `다음:` from a goal job's REPORT (first of each). */
export function goalReportLines(report: string): { now: string | null; next: string | null } {
  const one = (k: string) => new RegExp(`^\\s*[-*]?\\s*\\**${k}\\**\\s*:\\s*(.+?)\\s*$`, 'm').exec(report)?.[1]?.replace(/\*\*/g, '').trim().slice(0, 160) || null;
  return { now: one('현재'), next: one('다음(?: 작업)?') };
}

/** What the goal job itself does (fixed, read-only): the risk check reads this, not the quoted goals and alerts. */
const GOAL_ACTIONS = [
  '## 할 일',
  '1. 목표의 각 기준마다 지금 값을 읽기 전용으로 확인한다 (파일·로그·허브 API 읽기만). 값을 못 찾으면 "못 찾음: 어디를 봤는지"를 적는다.',
  '2. 목표와의 차이가 가장 큰 기준 하나를 고르고, 그 차이를 줄일 다음 작업 하나를 구체적으로 쓴다 (폴더·파일·완료 조건).',
  '3. 열린 알림이 목표를 막고 있으면 그 원인을 한 줄로 적는다.', '',
  '## REPORT 형식 (이 줄들을 그대로 쓴다)',
  '- `현재: <기준별 지금 값 한 줄>`',
  '- `다음: <다음 작업 제목 한 줄>`',
  '- `## 다음 단계` 아래에 다음 작업을 1~3줄로 (루프가 이걸로 다음 작업을 만든다).', '',
  '금지: 실거래·주문·포지션 변경, 키·토큰 출력, ledger 수정, 파일 삭제, 서비스 재시작, 유료 생성, 공개 배포, push. 읽기와 이 잡 폴더에 쓰기만.',
];

/**
 * The read-only brief for one tab's gap job: measure now against the goal, propose the next job. `actions` is the part
 * the job does — the owner's goal ("deployed capital", "소액 라이브") is quoted, not an instruction, so it is not risk-checked.
 */
export function goalBrief(g: GoalGap, tilde: (p: string) => string): { title: string; brief: string; actions: string } {
  const title = `목표 점검: ${g.tab} — 목표와 지금의 차이`;
  const brief = [
    `# ${title}`, '',
    `자가 개선 루프가 탭 목표(${tilde(g.file)})에서 만든 작업입니다. 이 탭의 목표와 지금 상태의 차이를 재고, 그 차이를 줄일 다음 작업 하나를 제안합니다.`, '',
    '## 목표 (오너 문서 그대로)',
    ...g.goals.map((x) => `- ${x}`),
    g.source ? `출처: ${g.source}` : '',
    g.where ? `현재 값 보는 곳: ${g.where}` : '',
    '',
    '## 지금 열린 알림 (허브 기준)',
    ...(g.alerts.length ? g.alerts.map((a) => `- [${a.level}] ${a.text}${a.since ? ` (since ${a.since.slice(0, 16)})` : ''}`) : ['- 없음']),
    '',
    ...(g.launch ? [
      `## 출시 체크리스트 (${tilde(g.launch.file)}, ${g.launch.done}/${g.launch.total} 완료)`,
      g.launch.next
        ? `이번 회차는 다음 열린 항목 하나만 집는다: **${g.launch.next.group} · ${g.launch.next.text}**${g.launch.next.note ? ` — ${g.launch.next.note}` : ''}. 이 항목의 지금 상태와 완료 조건, 그걸 끝낼 다음 작업을 쓴다.`
        : '모든 항목이 완료로 표시돼 있다. 완료 표시가 실제와 맞는지 하나씩 확인한다.',
      '',
    ] : []),
    ...GOAL_ACTIONS,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  return { title, brief, actions: GOAL_ACTIONS.join('\n') };
}

/** The same open checklist item at 2+ goal runs in a row: the check keeps proposing it and nothing ever does it, so the job does it. */
export const GOAL_EXEC_AFTER = 2;
export const goalItemKey = (g: GoalGap): string | null => (g.launch?.next ? `${g.launch.next.group} · ${g.launch.next.text}`.slice(0, 200) : null);

/**
 * The job that really does the open item (not read-only): web research and writing the item's document under ~/wiki, then
 * ticking only that item. Sonnet, no router. Its `actions` carry the same fixed prohibitions as the check, so the risk check is the same.
 */
export function goalExecBrief(g: GoalGap, tilde: (p: string) => string, same: number): { title: string; brief: string; actions: string } {
  const item = g.launch!.next!;
  const title = `목표 실행: ${g.tab} — ${item.text}`.slice(0, 110);
  const actions = [
    '## 할 일',
    `1. 항목 "${item.text}" 를 완료 조건대로 끝낸다 (공개 웹 조사·문서 작성·초안까지. 조사 근거는 링크로 남긴다).`,
    `2. 만든 문서는 ~/wiki 아래(보통 research/)에 쓰고, ${tilde(g.launch!.file)} 에서 이 항목 한 줄만 \`- [x]\` 로 바꾼다. 다른 항목은 건드리지 않는다.`,
    '3. 끝낸 뒤 바로 다음 열린 항목을 구체적으로 제안한다 (`## 다음 단계`).', '',
    '## REPORT 형식 (이 줄들을 그대로 쓴다)',
    '- `현재: <이 항목의 결과 한 줄>`', '- `다음: <다음 작업 제목 한 줄>`', '',
    '금지: 실거래·주문·포지션 변경, 키·토큰 출력, ledger 수정, 파일 삭제, 서비스 재시작, 유료 생성, 공개 배포, push.',
  ];
  const brief = [
    `# ${title}`, '',
    `자가 개선 루프가 만든 작업입니다. 목표 점검이 같은 항목을 ${same}회 연속 제안하고도 아무도 하지 않아, 이번엔 읽기만 하지 않고 직접 합니다.`, '',
    `## 목표 (오너 문서 그대로, ${tilde(g.file)})`, ...g.goals.map((x) => `- ${x}`), '',
    `## 이번 항목 (${tilde(g.launch!.file)}, ${g.launch!.done}/${g.launch!.total} 완료)`,
    `**${item.group} · ${item.text}**${item.note ? ` — ${item.note}` : ''}`, '',
    ...actions,
  ].join('\n');
  return { title, brief, actions: actions.join('\n') };
}
