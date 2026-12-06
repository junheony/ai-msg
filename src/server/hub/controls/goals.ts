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
import { briefSections } from './brief-template';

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
export const GOAL_TABS = ['msg', 'nexus', 'trading', 'video', 'game', 'ops', 'updown', 'quant', 'yapping', 'home', 'blog', 'research', 'stable', 'artist', 'design', 'products', 'payback', 'stock'] as const;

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
const GOAL_DO = [
  '1. 목표의 각 기준마다 지금 값을 읽기 전용으로 확인한다 (파일·로그·허브 API 읽기만). 값을 못 찾으면 "못 찾음: 어디를 봤는지"를 적는다.',
  '2. 목표와의 차이가 가장 큰 기준 하나를 고르고, 그 차이를 줄일 다음 작업 하나를 구체적으로 쓴다 (폴더·파일·완료 조건).',
  '3. 열린 알림이 목표를 막고 있으면 그 원인을 한 줄로 적는다.',
];
const GOAL_REPORT = [
  '- REPORT 형식 (이 줄들을 그대로 쓴다): `현재: <기준별 지금 값 한 줄>`, `다음: <다음 작업 제목 한 줄>`',
  '- `## 다음 단계` 아래에 다음 작업을 1~3줄로 (루프가 이걸로 다음 작업을 만든다).',
];
const GOAL_AVOID = '금지: 실거래·주문·포지션 변경, 키·토큰 출력, ledger 수정, 파일 삭제, 서비스 재시작, 유료 생성, 공개 배포, push. 읽기와 이 잡 폴더에 쓰기만.';
const GOAL_ACTIONS = [...GOAL_DO, ...GOAL_REPORT, GOAL_AVOID];

/**
 * The read-only brief for one tab's gap job: measure now against the goal, propose the next job. `actions` is the part
 * the job does — the owner's goal ("deployed capital", "소액 라이브") is quoted, not an instruction, so it is not risk-checked.
 */
export function goalBrief(g: GoalGap, tilde: (p: string) => string): { title: string; brief: string; actions: string } {
  const title = `목표 점검: ${g.tab} — 목표와 지금의 차이`;
  const brief = [
    `# ${title}`, '',
    ...briefSections({
      goal: [
        `- 자가 개선 루프가 탭 목표(${tilde(g.file)})에서 만든 작업: 이 탭의 목표와 지금 상태의 차이를 재고, 그 차이를 줄일 다음 작업 하나를 제안한다.`,
        '- 목표 (오너 문서 그대로):', ...g.goals.map((x) => `  - ${x}`),
        ...(g.source ? [`- 출처: ${g.source}`] : []), ...(g.where ? [`- 현재 값 보는 곳: ${g.where}`] : []),
      ],
      context: [
        '- 지금 열린 알림 (허브 기준):', ...(g.alerts.length ? g.alerts.map((a) => `  - [${a.level}] ${a.text}${a.since ? ` (since ${a.since.slice(0, 16)})` : ''}`) : ['  - 없음']),
        ...(g.launch ? [
          `- 출시 체크리스트 (${tilde(g.launch.file)}, ${g.launch.done}/${g.launch.total} 완료):`,
          g.launch.next
            ? `  이번 회차는 다음 열린 항목 하나만 집는다: **${g.launch.next.group} · ${g.launch.next.text}**${g.launch.next.note ? ` — ${g.launch.next.note}` : ''}. 이 항목의 지금 상태와 완료 조건, 그걸 끝낼 다음 작업을 쓴다.`
            : '  모든 항목이 완료로 표시돼 있다. 완료 표시가 실제와 맞는지 하나씩 확인한다.',
        ] : []),
      ],
      done: [...GOAL_DO, ...GOAL_REPORT],
      avoid: [GOAL_AVOID],
      check: ['- 각 기준의 "지금 값"에 읽은 곳(파일·API)을 붙인다.'],
    }),
  ].join('\n').trimEnd();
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
  const done = [
    `1. 항목 "${item.text}" 를 완료 조건대로 끝낸다 (공개 웹 조사·문서 작성·초안까지. 조사 근거는 링크로 남긴다).`,
    `2. 만든 문서는 ~/wiki 아래(보통 research/)에 쓴다. ${tilde(g.launch!.file)} 의 항목 줄은 고치지 않는다 — \`[x]\` 는 채점 통과 뒤 루프가 찍는다.`,
    '3. 끝낸 뒤 바로 다음 열린 항목을 구체적으로 제안한다 (`## 다음 단계`).',
    '- REPORT 형식 (이 줄들을 그대로 쓴다): `현재: <이 항목의 결과 한 줄>`, `다음: <다음 작업 제목 한 줄>`',
  ];
  const avoid = '금지: 실거래·주문·포지션 변경, 키·토큰 출력, ledger 수정, 파일 삭제, 서비스 재시작, 유료 생성, 공개 배포, push.';
  const actions = ['## 할 일', ...done, '', avoid];
  const brief = [
    `# ${title}`, '',
    ...briefSections({
      goal: [
        `- 목표 점검이 같은 항목을 ${same}회 연속 제안하고도 아무도 하지 않아, 이번엔 읽기만 하지 않고 직접 한다: **${item.group} · ${item.text}**${item.note ? ` — ${item.note}` : ''}`,
        `- 목표 (오너 문서 그대로, ${tilde(g.file)}):`, ...g.goals.map((x) => `  - ${x}`),
      ],
      context: [`- 이번 항목: ${tilde(g.launch!.file)}, ${g.launch!.done}/${g.launch!.total} 완료`],
      done,
      avoid: [avoid],
      check: ['- 조사 근거 링크와 쓴 문서 경로를 REPORT 에 적는다.'],
    }),
  ].join('\n').trimEnd();
  return { title, brief, actions: actions.join('\n') };
}

/* ───────── 산출물 루프 (2026-11-20, 오너: "실제로 뭘 만들고 결과물을 내놓고 … 돈 벌 준비를 해야지") ───────── */

/** The goal file's own to-do list: `## 루프가 할 일` (a plain `- 항목` there is open too, like `- [ ] 항목`). */
export const LOOP_TODO_HEAD = '루프가 할 일';
export function loopTodo(markdown: string): LaunchItem[] {
  const items: LaunchItem[] = [];
  let inside = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const h = /^\s*##\s+(.+?)\s*$/.exec(raw);
    if (h) { inside = h[1]!.trim() === LOOP_TODO_HEAD; continue; }
    if (!inside) continue;
    const m = /^\s*[-*]\s*(?:\[([ xX])\]\s*)?(.+?)\s*$/.exec(raw);
    if (!m) continue;
    const owner = /^\[오너\]/.test(m[2]!) || /\(오너\)\s*$/.test(m[2]!);
    const [text, ...rest] = m[2]!.replace(/^\[오너\]\s*/, '').split(/\s+—\s+/);
    if (!text) continue;
    items.push({ group: LOOP_TODO_HEAD, text: text.slice(0, 160), note: rest.length ? rest.join(' — ').slice(0, 240) : null, done: !!m[1] && m[1] !== ' ', owner });
  }
  return items;
}

/**
 * Tabs whose product is someone else's (stable: 페이백레퍼럴 owns the launch, stable.md says the loop does no product work)
 * or on hold: the loop makes no goal jobs for them.
 */
export const LOOP_SKIP_TABS = new Set(['stable', 'updown']);

/**
 * Closest to money and a live launch first (owner, 2026-11-20): blog (애드포스트·조회수), video (쇼츠 생산·업로드 준비),
 * game (real builds), artist (발매 준비), products (the live products' board kept true, 2026-11-21), nexus (paper analysis
 * only), then the rest; MSG UI polish last.
 */
export const GOAL_PRIORITY = ['blog', 'video', 'game', 'artist', 'products', 'payback', 'stock', 'nexus', 'yapping', 'research', 'quant', 'trading', 'ops', 'home', 'design', 'msg'] as const;
export const goalRank = (tab: string): number => { const i = (GOAL_PRIORITY as readonly string[]).indexOf(tab); return i < 0 ? GOAL_PRIORITY.length : i; };

/**
 * An item the loop may not do itself: marked `[오너]` / `(오너)`, or its own words ask for a trading control, a key, a
 * deploy/payment/public release (forbiddenAsk, `ask`). It stays in the file for the owner; the loop takes the next one.
 */
export function ownerItem(i: LaunchItem, ask: (text: string) => string | null): boolean {
  if (i.owner || /\(오너\)\s*$/.test(i.text) || /\(오너\)\s*$/.test(i.note ?? '')) return true;
  return !!ask(`${i.text}${i.note ? ` — ${i.note}` : ''}`);
}

export interface GoalPick { item: LaunchItem; file: string; done: number; total: number; skipped: number }

/**
 * The item this tab's next goal job does: the goal file's `## 루프가 할 일` first, then the tab's checklist (never
 * stable-launch.md), the first open one that is not the owner's and not `busy` (an item a running job already holds).
 * Null = nothing open the loop may take: the job then picks the next step itself (goalWorkBrief).
 */
export async function pickGoalItem(g: TabGoal & { launch?: GoalLaunch }, ask: (text: string) => string | null, busy: (key: string) => boolean = () => false): Promise<GoalPick | null> {
  const lists: { file: string; items: LaunchItem[] }[] = [];
  const own = await fs.readFile(g.file, 'utf8').catch(() => '');
  lists.push({ file: g.file, items: loopTodo(own) });
  if (g.launch && !/stable-launch\.md$/.test(g.launch.file)) {
    const t = await fs.readFile(g.launch.file, 'utf8').catch(() => '');
    lists.push({ file: g.launch.file, items: parseLaunch(t).items });
  }
  let skipped = 0;
  for (const l of lists) {
    for (const i of l.items) {
      if (i.done) continue;
      if (ownerItem(i, ask)) { skipped++; continue; }
      if (busy(`${path.basename(l.file)}:${i.text}`)) continue;
      return { item: i, file: l.file, done: l.items.filter((x) => x.done).length, total: l.items.length, skipped };
    }
  }
  return null;
}
export const pickKey = (p: GoalPick): string => `${path.basename(p.file)}:${p.item.text}`.slice(0, 200);

/** `결과:` from a goal job's REPORT: the one easy Korean line the overview shows ("블로그: 글 18편 조회수 수집 시작, 어제 합계 N회"). */
export function goalResultLine(report: string): string | null {
  return /^\s*[-*]?\s*\**결과\**\s*[:：]\s*(.+?)\s*$/m.exec(report)?.[1]?.replace(/\*\*|`/g, '').trim().slice(0, 160) || null;
}

/** What a tab's job may never do, put into its brief (the trading / research tabs are UI and readability work only). */
export const TAB_FENCE: Record<string, string> = {
  trading: '이 탭 항목은 화면·가독성·표시만 고친다. 주문·키·장부·DB·risk.yaml·hold.json·엔진 재시작은 하지 않는다.',
  quant: '이 탭 항목은 화면·가독성·표시만 고친다. ~/quant-status 와 수집기·타이머·주문은 건드리지 않는다.',
  nexus: '이 탭 항목은 화면·가독성·표시와 페이퍼 분석만 한다. 주문·키·장부·DB·hold.json·엔진 재시작은 하지 않는다.',
  artist: '가입·결제·공개 발행은 오너 몫이다: `[오너]` 로만 적고 하지 않는다.',
  game: '게임 산출물 항목은 MSG 화면을 바꾸지 않는다: REPORT 에 "MSG 화면 변경 없음" 한 줄을 적는다. 게임 화면 샷은 게임 폴더 산출물이지 MSG 화면 샷이 아니다. MSG 화면(src/ui)을 고쳤을 때만 아래 화면 증거 규칙을 따른다.',
  products: '이 탭 항목은 ~/wiki/products/*.md 상태 파일과 화면만 고친다. BBai·Aipet·SoH 의 코드·서버·DB·크론·배포·플래그는 읽기만 하고, 헬스 확인은 GET 만 한다. 시크릿·env 값은 변수 이름만 적는다.',
};
/** The live-evidence rule of every item that changes a tab's screen (verify.ts uiEvidenceGap grades by it). */
export const UI_EVIDENCE_RULE = '화면을 만지는 항목이면 채점 전에 마지막 커밋을 빌드해 라이브 샷을 이 잡 폴더(shots/)에 남긴다: 1440, 1024–1100(좁은 칼럼, 예 1060), 390 폭 각각 한 장과, 상세·펼친 보기 한 장(접힌 채만 찍으면 통과하지 못한다). 파일 이름에 폭과 detail/펼침을 넣는다(예: `shots/ops-1440.png`, `shots/ops-1060.png`, `shots/ops-390.png`, `shots/ops-detail-1440.png`). 가장 긴 실데이터로 글자가 옆 칸과 겹치지 않는지 본다.';

/**
 * The goal job (always a work job now, never a read-only check): it does one item and leaves something to show — a
 * file, a commit, a measured number. With no open item it chooses the next step closest to revenue or a launch, writes
 * it under `## 루프가 할 일` as `- [ ] 항목 — 완료 조건`, and does it in the same run. `actions` is what the risk check
 * reads (fixed text plus the item): the owner's goal lines are quoted, not instructions.
 */
/** `lessons`: the loop's lesson section for this item (loop-learn.ts lessonBrief), placed after the goal and before the work. */
export function goalWorkBrief(g: GoalGap, pick: GoalPick | null, tilde: (p: string) => string, o: { recentNext?: string[]; label?: string; lessons?: string } = {}): { title: string; brief: string; actions: string } {
  const name = o.label ?? g.tab;
  const title = (pick ? `목표 실행: ${name} — ${pick.item.text}` : `목표 실행: ${name} — 돈에 가장 가까운 다음 한 걸음`).slice(0, 110);
  const where = tilde(g.file);
  const doItem = pick ? [
    `1. 이번 항목: **${pick.item.text}**${pick.item.note ? ` — ${pick.item.note}` : ''} (${tilde(pick.file)}). 완료 조건대로 끝낸다.`,
  ] : [
    `1. 열린 항목이 없다. 아래 목표·최근 제안·파이프라인을 보고 매출에 가장 가까운 다음 한 걸음 하나를 고른다 (우선: 블로그 애드포스트 준비·조회수 수집, 쇼츠 자동 생산·업로드 준비 패키지, 게임 실제 빌드, 발매 준비 자료, nexus 페이퍼·비실전 분석. MSG 화면 다듬기는 맨 끝).`,
    `   ${where} 의 \`## ${LOOP_TODO_HEAD}\` 아래(없으면 파일 끝에 그 제목을 만든다)에 \`- [ ] <항목> — <완료 조건: 측정 가능한 산출물>\` 한 줄로 적고, 이 실행에서 바로 한다. \`목표:\` 줄과 다른 사람이 쓴 줄은 고치지 않는다(지어내지 않는다).`,
    '   오너만 할 수 있는 것(실전 거래·주문·키·입금·결제·코인 올리기·공개 발행·계정 가입)은 `- [ ] [오너] <항목>` 으로만 적고 `msg-approve request` 로 카드를 올린 뒤, 루프가 할 수 있는 다른 한 걸음을 고른다.',
  ];
  const actions = [
    '## 할 일 (산출물 작업 — 읽기만 하고 끝내지 않는다)',
    ...doItem,
    ...(TAB_FENCE[g.tab] ? [`   탭 제한: ${TAB_FENCE[g.tab]}`] : []),
    `   ${UI_EVIDENCE_RULE}${g.tab === 'yapping' ? ' X 탭과 Telegram 탭 화면이 따로면 둘 다 찍는다(파일 이름에 x / telegram).' : ''}`,
    '2. 눈에 보이는 결과를 남긴다: 새 파일(문서·데이터·빌드·패키지), 커밋, 또는 측정 숫자(조회수·건수·점수). 이 잡 폴더의 `out/` 아래나 그 제품 폴더에 쓴다. 검증 명령은 `msg-evidence <이름> -- <명령>` 으로 돌려 evidence/ 에 남긴다(명령줄·종료 코드·끝줄이 자동 기록된다).',
    '3. 항목 줄의 `[ ]` 는 직접 `[x]` 로 바꾸지 않는다: 채점이 통과하면 루프가 `- [x] … → 결과: <첫 산출물 경로>` 로 찍고, 미달이면 작업이 찍은 `[x]` 는 `[ ]` 로 되돌린다. 다른 항목은 건드리지 않는다.',
    '4. 산출물이 하나도 없으면 DONE 이 아니다: `STATUS: BLOCKED: <무엇이 막았나>` 로 닫는다. "읽기 전용 조사 완료" 로 DONE 하지 않는다.', '',
    '## REPORT 형식 (이 줄들을 그대로 쓴다)',
    `- \`결과: ${name}: <쉬운 한국어 한 줄, 숫자 포함 — 예: 글 18편 조회수 수집 시작, 어제 합계 412회>\``,
    '- `산출물: <경로>` (파일·폴더마다 한 줄, 커밋이면 `산출물: <해시> (<레포>)`)',
    '- `현재: <이 항목의 결과 한 줄>`', '- `다음: <다음 한 걸음 제목 한 줄>`',
    '- `## 다음 단계` 아래 1~3줄.', '',
    '금지: 실전 거래·주문·포지션 변경, 키·토큰 사용이나 출력, 입금·이체, 결제, 코인 배포, 공개 출시(유튜브 공개·가입·결제), ledger 수정, 파일 삭제, 서비스 재시작, push 는 하지 않는다. 필요하면 msg-approve request 로 올린다.',
  ];
  const iRep = actions.indexOf('## REPORT 형식 (이 줄들을 그대로 쓴다)');
  const doLines = actions.slice(1, iRep - 1);
  const repLines = actions.slice(iRep + 1, -2);
  const brief = [
    `# ${title}`, '',
    ...briefSections({
      goal: [
        `- 자가 개선 루프가 탭 목표(${where})에서 만든 산출물 작업: 조사·제안만 하고 끝내지 않고 결과물을 하나 만들어 남긴다.${pick ? ` 이번 항목: **${pick.item.group} · ${pick.item.text}**${pick.item.note ? ` — ${pick.item.note}` : ''}` : ''}`,
        '- 목표 (오너 문서 그대로):', ...g.goals.map((x) => `  - ${x}`),
        ...(g.source ? [`- 출처: ${g.source}`] : []), ...(g.where ? [`- 현재 값 보는 곳: ${g.where}`] : []),
      ],
      context: [
        '- 지금 열린 알림 (허브 기준):', ...(g.alerts.length ? g.alerts.map((a) => `  - [${a.level}] ${a.text}`) : ['  - 없음']),
        ...(pick ? [`- 이번 항목 (${tilde(pick.file)}, ${pick.done}/${pick.total} 완료${pick.skipped ? `, 오너 몫이라 건너뛴 항목 ${pick.skipped}개` : ''})`] : []),
        ...(o.recentNext?.length ? ['- 최근 보고서의 다음 제안 (참고):', ...o.recentNext.map((x) => `  - ${x}`)] : []),
        ...(o.lessons?.trim() ? ['', o.lessons.trim(), ''] : []),
      ],
      done: [...doLines, ...repLines],
      avoid: [actions[actions.length - 1]!],
      check: ['- 산출물 경로와 `msg-evidence` 로 남긴 확인 명령·끝줄을 REPORT 에 적는다.'],
    }),
  ].join('\n').trimEnd();
  return { title, brief, actions: actions.join('\n') };
}

/* ───────── [x] 는 루프만 (2026-11-20: yapping 목표 잡이 42점 미달인데 스스로 `[x]` 를 찍어 항목이 끝난 것처럼 보였다) ───────── */

/** What the loop keeps about a goal job's item at launch: the files it may touch, the picked item, the items there before. */
export interface GoalPickRec { files: string[]; text: string | null; before: Record<string, string[]>; at: string; /** runs that ended ungraded and were settled as a miss */ closed?: string[] }

const ITEM_LINE = /^(\s*[-*]\s*)(?:\[([ xX])\]\s*)?(.+?)\s*$/;
/** The item text as loopTodo / parseLaunch key it (no `[오너]`, before ` — `), without a ` → 결과: …` a run added. */
const itemText = (body: string): string => (body.replace(/^\[오너\]\s*/, '').replace(/\s+→\s*결과\s*[:：].*$/, '').split(/\s+—\s+/)[0] ?? '').slice(0, 160);

/** Checklist lines of a goal file: every `- [ ]`/`- [x]`, and a bare `- 항목` under `## 루프가 할 일`. */
function itemLines(md: string): { at: number; done: boolean; text: string }[] {
  const out: { at: number; done: boolean; text: string }[] = [];
  let todo = false;
  md.split('\n').forEach((raw, at) => {
    const h = /^\s*##\s+(.+?)\s*$/.exec(raw);
    if (h) { todo = h[1]!.trim() === LOOP_TODO_HEAD; return; }
    const m = ITEM_LINE.exec(raw);
    if (!m || (!m[2] && !todo)) return;
    const text = itemText(m[3]!);
    if (text) out.push({ at, done: !!m[2] && m[2] !== ' ', text });
  });
  return out;
}
export const itemTexts = (md: string): string[] => itemLines(md).map((l) => l.text);

/**
 * The markdown with the item `text` ticked (`→ 결과: <result>` added when there is none) or unticked (a run's `→ 결과:`
 * dropped: the grade did not take it). Null: no such line, or it already is that way. Pure.
 */
export function setItemDone(md: string, text: string, done: boolean, result?: string | null): string | null {
  const lines = md.split('\n');
  const l = itemLines(md).find((x) => x.text === text.slice(0, 160));
  if (!l || l.done === done) return null;
  const m = ITEM_LINE.exec(lines[l.at]!)!;
  let body = m[3]!;
  if (done) { if (result && !/→\s*결과\s*[:：]/.test(body)) body = `${body} → 결과: ${result}`; }
  else body = body.replace(/\s+→\s*결과\s*[:：].*$/, '');
  lines[l.at] = `${m[1]}[${done ? 'x' : ' '}] ${body}`;
  return lines.join('\n');
}

/** The launch snapshot: every item text in each goal file the job may tick. */
export async function goalPickRec(files: string[], text: string | null, at: string): Promise<GoalPickRec> {
  const before: Record<string, string[]> = {};
  for (const f of files) before[f] = itemTexts(await fs.readFile(f, 'utf8').catch(() => ''));
  return { files, text, before, at };
}

/**
 * After the grade: a pass ticks the picked item (or, with none picked, the items the run added); a miss unticks the
 * same items if the run ticked them itself. Items that were there before and are not the pick are never touched (an
 * owner's tick mid-run stays). Returns what changed, as `file:item`.
 */
export async function settleGoalItem(rec: GoalPickRec, pass: boolean, result: string | null): Promise<{ ticked: string[]; unticked: string[] }> {
  const ticked: string[] = [], unticked: string[] = [];
  for (const f of rec.files) {
    let md = await fs.readFile(f, 'utf8').catch(() => null);
    if (md === null) continue;
    const before = new Set(rec.before[f] ?? []);
    const targets = rec.text ? [rec.text] : itemTexts(md).filter((t) => !before.has(t));
    let changed = false;
    for (const t of targets) {
      const next = setItemDone(md, t, pass, pass ? result : null);
      if (next === null) continue;
      md = next; changed = true;
      (pass ? ticked : unticked).push(`${path.basename(f)}:${t}`);
    }
    if (changed) await fs.writeFile(f, md);
  }
  return { ticked, unticked };
}
