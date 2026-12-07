/**
 * 탭마다 "다음 할 일" (owner 2026-11-10 23:18: "뭐 어쩌라는거야? 저기서 실행을 할 수 있게 해줘야하는거 아님?").
 * Every tab page opens with:
 *   - 지금 상태: one sentence from the tab's own status (state word, the worst alert, last activity),
 *   - 다음 할 일: 1~3 cards — why, how long — each with [실행] [다른 걸로] [보류]. 실행 writes the brief and starts a job
 *     (jobs.create → claude-pick seat; Codex, then Hermes, when every seat is spent), the card then says 진행 중 → 끝남,
 *   - 루프가 최근 한 일: the last 7 days of the self-improvement loop for that tab (launched → graded score, sent back,
 *     autopilot repairs), so the owner sees what the recursive loop actually did.
 * Cards come from the tab's goal file (~/wiki/goals/<tab>.md, its `## 루프가 할 일` / checklist lines) and the tab's own
 * alerts, ranked by a cheap model (Haiku, Sonnet when asked; never Fable) and cached per (goal, facts) hash; with no model,
 * or while it is writing, the same facts become cards by rule. Nothing here invents work the facts do not point at.
 *
 * The other buttons tabs carry go through here too:
 *   - tab/run   — a tab's own [실행] (a game's next step, a checklist item): the tab writes the brief, this starts it,
 *   - tab/decide — a 정하실 일 answered with a button (NEXUS 선택지, 스테이블 브랜드명): kept in ~/.msg/hub-tabs.json and,
 *     when the tab says what the choice changes (`apply`), a job that makes that change.
 * A brief that asks for a merge, a deploy, a push, a delete, a restart, a key or a trade is not started: it is filed to
 * 정하실 일 (the same rule as 다음 작업). Trading never starts a job from here; QUANT starts read-only research only
 * (분석·백테스트·리서치, guard.ts RESEARCH_MODES) — a real order, a key, a delete or a deploy still goes to 정하실 일.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalsService } from './approvals';
import { pickEngine } from './cardacts';
import type { EngineState } from './engines';
import { isLockedMode, isResearchMode, LOCKED_LABEL } from './guard';
import { JobError, type JobsService, type RunItem } from './jobs';
import { RISK_LABEL, risksOf, type Risk } from './next';
import { readPipe } from './pipeline';
import { isAgentText, scrubAgent } from '../../../shared/human-text';
import { dropSecrets } from '../../../shared/devtext';
import { isRegrade, loopRaw, loopSummary } from './loopSummary';

import type { PipeView, TabAct, TabDecision, TabRec, TabTimelineItem, TabView } from './tabnext.types';
import { briefSections } from './brief-template';
export type { PipeView, TabAct, TabDecision, TabRec, TabTimelineItem, TabView };

export interface TabStore {
  acts: TabAct[];
  /** rec id → held until (ISO). */
  held: Record<string, string>;
  /** rec id → skipped (다른 걸로) at. */
  skipped: Record<string, string>;
  /** mode → key → the owner's answer. */
  decisions: Record<string, Record<string, TabDecision>>;
}

export interface TabFacts {
  state: string | null;
  stateLabel: string | null;
  lastActivity: string | null;
  alerts: { level: string; text: string }[];
  metrics: Record<string, string>;
}

export type RecModel = (prompt: string) => Promise<string>;

export interface TabNextDeps {
  /** `~/.msg` */
  root: string;
  home: string;
  jobs: JobsService;
  approvals: ApprovalsService;
  engines: () => Promise<EngineState[]>;
  modes: readonly string[];
  /** The tab's status facts (the hub status pass); null = unknown. */
  facts?: (mode: string) => Promise<TabFacts | null>;
  /** Haiku/Sonnet once; absent = rule cards only. */
  model?: RecModel | null;
  now?: () => number;
  log?: (m: string) => void;
}

const DAY = 86_400_000;
/** Hub pages that are not status modes but still have a goal file and buttons (their jobs run as MSG's). */
const PAGE_TABS = ['stable', 'blog', 'artist', 'design', 'products'];
const KEEP_ACTS = 400;
const KEY_RE = /^[A-Za-z0-9가-힣:._@/ -]{1,200}$/;
const HOLD_MS = 3 * DAY;
const TIMELINE_MS = 7 * DAY;
const REC_CACHE_MS = 30 * 60_000;

/** The goal file's name for a hub mode (stable's checklist lives in stable-launch.md). */
export const GOAL_FILE: Record<string, string> = { nexus: 'nexus', video: 'video', game: 'game', quant: 'quant', stable: 'stable', trading: 'trading', ops: 'ops', updown: 'updown', yapping: 'yapping', blog: 'blog', msg: 'msg', research: 'research', artist: 'artist', home: 'home', design: 'design', products: 'products', payback: 'payback', stock: 'stock' };

const TAB_NAME: Record<string, string> = { nexus: 'NEXUS', video: '영상', game: '게임', quant: 'QUANT', stable: '스테이블 후원', trading: '트레이딩', ops: 'OPS', updown: 'UPDOWN', yapping: 'SNS 성과', blog: '블로그', artist: 'AI 아티스트', msg: 'MSG', research: '리서치', home: '개요', design: '디자인 갤러리', products: '라이브 프로덕트', payback: 'Payback', stock: 'Stock Terminal' };
export const tabName = (m: string) => TAB_NAME[m] ?? m;

const agoText = (ms: number): string | null => (!Number.isFinite(ms) || ms < 0 ? null : ms < 60_000 ? '방금' : ms < 3600_000 ? `${Math.round(ms / 60_000)}분 전` : ms < DAY ? `${Math.round(ms / 3600_000)}시간 전` : `${Math.round(ms / DAY)}일 전`);
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);

const FENCE = '금지: 실거래·트레이딩 제어·키 사용, 원장 수정, 비밀값 출력. 머지·배포·push·삭제·서비스 재시작은 직접 하지 않고 `msg-approve request` 로 승인함에 올린다. 사람이 보는 화면 글은 쉬운 한국어(작업 id·브랜치·타이머 이름 금지).';
/** A research tab's (QUANT) job is read-only whatever its brief says. */
const RESEARCH_FENCE = '읽기 전용 연구: 저장된 자료로 분석·백테스트·리서치만 한다. 주문(모의 주문 엔진 포함)·수집기·타이머를 켜거나 끄지 않고, 다른 작업 폴더와 원장 파일은 읽기만 한다. 결론은 찾음/못 찾음/통과/실패 중 하나와 단위 붙은 숫자로 쓴다(평균·중앙값 표기 금지).';

/** The brief a tab's 실행 starts: the tab, what to do, why, the fence. */
export function tabBrief(mode: string, title: string, why: string, body: string): string {
  return [
    `# ${tabName(mode)}: ${title}`,
    '',
    ...briefSections({
      goal: [`- ${title}${why ? ` — 왜: ${why}` : ''}`],
      context: [`- 오너가 MSG 허브 ${tabName(mode)} 탭의 '다음 할 일'에서 [실행]을 눌렀다.`, `- 탭 목표 파일: ~/wiki/goals/${GOAL_FILE[mode] ?? mode}.md (먼저 읽는다)`],
      done: [body.trim() || `- ${title}`, '- REPORT.md 첫 줄: 무엇을 했고 무엇이 바뀌었는지 한 문장(쉬운 한국어).'],
      avoid: [FENCE, ...(isResearchMode(mode) ? [RESEARCH_FENCE] : [])],
      check: ['- 실제로 돌린 명령과 끝줄 숫자를 REPORT 에 남긴다.'],
    }),
  ].join('\n').trimEnd();
}

/* ───────── goal file → rule cards ───────── */

/** `- [ ] …` (open checklist) and `## 루프가 할 일` / `## 다음` bullets of a goal file, in order. */
export function goalTodos(md: string): { text: string; owner: boolean }[] {
  const out: { text: string; owner: boolean }[] = [];
  let section = '';
  for (const raw of md.split('\n')) {
    const line = raw.trim();
    const h = /^#{2,4}\s+(.*)$/.exec(line);
    if (h) { section = h[1]!; continue; }
    const box = /^[-*]\s+\[ \]\s+(.+)$/.exec(line);
    const todoSection = /할 일|다음|todo|next|체크/i.test(section);
    const bullet = todoSection ? /^[-*]\s+(?!\[x\])(.+)$/i.exec(line) : null;
    const text = (box?.[1] ?? bullet?.[1] ?? '').replace(/\s+/g, ' ').trim();
    if (!text || text.length < 4) continue;
    const owner = /오너|승인|결정|정하|실거래|입금|키\b|배포/.test(text) || /오너|정하실/.test(section);
    out.push({ text: text.slice(0, 200), owner });
  }
  return out;
}

const ETA_BY_WORD: [RegExp, string][] = [[/조사|확인|점검|비교|읽/, '20분'], [/초안|질문지|정리|문서/, '30분'], [/구현|만들|재설계|고치|수정|테스트넷|컨트랙트/, '1~2시간']];
export const etaOf = (t: string): string => ETA_BY_WORD.find(([re]) => re.test(t))?.[1] ?? '40분';

/** One card per problem: the same title once the numbers (미확인 3분 → 4분) and quotes are set aside, or one wholly inside the other. */
const recKey = (t: string): string => t.replace(/\d+/g, '#').replace(/[\s'"`·.,:()]/g, '');
export function dedupeRecs(recs: TabRec[]): TabRec[] {
  const out: TabRec[] = [];
  for (const r of recs) {
    const k = recKey(r.title);
    if (out.some((x) => { const o = recKey(x.title); return x.id === r.id || o === k || (Math.min(o.length, k.length) >= 8 && (o.includes(k) || k.includes(o))); })) continue;
    out.push(r);
  }
  return out;
}

/** A card title the owner reads: unit names, file names and slugs go (they stay in the brief the agent gets). */
const plainTitle = (text: string, fallback: string): string => (isAgentText(text) ? scrubAgent(text) ?? fallback : text);

/** Cards by rule: the worst alerts first (fix), then the goal file's open items. */
export function ruleRecs(mode: string, facts: TabFacts | null, todos: { text: string; owner: boolean }[]): TabRec[] {
  const out: TabRec[] = [];
  for (const a of (facts?.alerts ?? []).filter((x) => x.level === 'bad' || x.level === 'warn').slice(0, 2)) {
    const t = clip(a.text, 120);
    out.push({
      id: `alert:${sha(`${mode}:${t}`)}`, title: `'${plainTitle(t, `${tabName(mode)} 경보`)}' 원인 찾아 고치기`, why: `${tabName(mode)} 탭에 ${a.level === 'bad' ? '장애' : '주의'}로 떠 있어요`, eta: '40분', lane: 'go', from: 'alert',
      brief: `- 탭 경보 '${t}' 의 원인을 찾는다(로그·상태 파일·타이머 기록).\n- 고칠 수 있으면 git worktree 브랜치에서 고치고 같은 증상이 사라졌는지 다시 확인한다.\n- 고치지 못하면 원인과 오너가 할 일을 한 줄로 남긴다.`,
    });
  }
  for (const t of todos) {
    if (out.length >= 6) break;
    out.push({
      id: `goal:${sha(`${mode}:${t.text}`)}`, title: plainTitle(t.text.split(/\s+[—–]\s+/)[0]!.replace(/`/g, ''), `${tabName(mode)} 목표 항목`).slice(0, 90), why: '탭 목표 파일에 아직 열려 있는 항목이에요', eta: etaOf(t.text), lane: t.owner ? 'owner' : 'go', from: 'goal',
      brief: `- 목표 항목 "${t.text}" 를 진행한다. 오너 결정이 필요한 부분은 하지 않고 선택지 2~3개와 추천안을 REPORT 에 적는다.`,
    });
  }
  return dedupeRecs(out);
}

/** The model's prompt: goal + facts + rule cards → 1~3 picks, JSON only. */
export function recPrompt(mode: string, goal: string, facts: TabFacts | null, rules: TabRec[]): string {
  return [
    `너는 MSG 허브 '${tabName(mode)}' 탭의 다음 할 일을 고른다. 아래 목표와 지금 상태를 보고 가장 효과가 큰 일 1~3개를 고른다.`,
    '규칙: 쉬운 한국어, 제목·이유는 해요체("…했어요", "…해야 해요"). 작업 id·브랜치·타이머 이름·파일 경로를 제목/이유에 쓰지 않는다. 실거래·키·입금·삭제·배포는 lane "owner". 나머지는 lane "go".',
    '판정(통과·불통과·찾음·못 찾음·시작 전·진행 중)은 지금 상태에 그 말이 적힌 것만 쓴다. "7/7일" 같은 진행 숫자는 판정이 아니다 — 추측해서 통과·시작 전이라고 쓰지 않는다.',
    ...(isResearchMode(mode) ? ['이 탭에서 읽기 전용 분석·백테스트·리서치는 lane "go"(버튼으로 바로 실행). 실주문·키·삭제·배포만 "owner".'] : []),
    '후보 id 를 고르면 그 id 를 그대로 쓰고, 새로 제안하면 id 는 "new:<짧은영문>".',
    '출력은 JSON 배열 하나만: [{"id":"…","title":"…(40자 이내)","why":"…(한 줄)","eta":"20분|40분|1시간|2시간","lane":"go|owner","todo":"에이전트가 할 일 2~4줄"}]',
    '',
    '## 목표 파일 (앞부분)', goal.slice(0, 3500),
    '', '## 지금 상태', JSON.stringify(facts ?? {}).slice(0, 2500),
    '', '## 후보', JSON.stringify(rules.map((r) => ({ id: r.id, title: r.title, lane: r.lane }))).slice(0, 3000),
  ].join('\n');
}

/** `byRisk`: the lane comes from the risk words alone (a research tab: the model's "owner" on a backtest is not kept). */
export function parseRecs(text: string, rules: TabRec[], byRisk = false): TabRec[] {
  const m = /\[[\s\S]*\]/.exec(text);
  if (!m) return [];
  let arr: unknown;
  try { arr = JSON.parse(m[0]); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const out: TabRec[] = [];
  for (const x of arr.slice(0, 3)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const title = clip(o.title, 90);
    if (!title || /\b(?:jobs?:|feat\/|fix\/|\.timer|\.service)\b|20\d{6}-/.test(title)) continue;
    const base = rules.find((r) => r.id === o.id);
    const lane = (!byRisk && (o.lane === 'owner' || base?.lane === 'owner')) || risksOf(`${title}\n${clip(o.todo, 800)}`).length ? 'owner' : 'go';
    out.push({
      id: base?.id ?? `model:${sha(title)}`, title, why: clip(o.why, 160) || base?.why || '', eta: clip(o.eta, 12) || base?.eta || '40분', lane,
      brief: clip(o.todo, 1200) ? String(o.todo).slice(0, 1200) : base?.brief ?? `- ${title}`, from: base ? base.from : 'model',
    });
  }
  return out;
}

/** A next-step title that reads as already done ("…했어요"): a to-do card must not say that. */
export const PAST_TITLE = /(?:했|았|었|랐|렸|쳤|웠|췄|냈|왔|갔)(?:어요|습니다)[.!]?$/;

/**
 * Sanity check for the local box's picks (localLlm.ts): at least one usable pick, and no title written in the past tense — the box
 * tends to report "…돌렸어요" for work that is still to do. Anything else goes to Haiku.
 */
export function recAnswerOk(text: string): boolean {
  const got = parseRecs(text, []);
  return got.length > 0 && got.every((r) => !PAST_TITLE.test(r.title.trim()));
}

/* ───────── loop records → timeline ───────── */

async function readJsonl(file: string, maxBytes = 2_000_000): Promise<Record<string, unknown>[]> {
  try {
    const fh = await fs.open(file, 'r');
    try {
      const st = await fh.stat();
      const len = Math.min(st.size, maxBytes);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, st.size - len);
      return buf.toString('utf8').split('\n').flatMap((l) => { try { const o = JSON.parse(l) as unknown; return o && typeof o === 'object' ? [o as Record<string, unknown>] : []; } catch { return []; } });
    } finally { await fh.close(); }
  } catch { return []; }
}

/** A loop line's run/goal belongs to this mode: `goal:<mode>:…`, the run's own mode, or the job name ending in -<mode>. */
export function lineMode(o: Record<string, unknown>, runModes: Map<string, string | null>): string | null {
  const goal = typeof o.goal === 'string' ? o.goal : typeof o.root === 'string' && o.root.startsWith('goal:') ? o.root.split(':')[1]! : typeof o.run === 'string' && o.run.startsWith('goal:') ? o.run.split(':')[1]! : null;
  if (goal) return goal;
  const run = typeof o.run === 'string' ? o.run : null;
  const name = run?.replace(/^jobs:/, '') ?? '';
  const m = /-(nexus|video|game|quant|stable|ops|updown|yapping|blog|artist|trading)(?:-\d+)?$/.exec(name);
  // the name's tab wins: goal-check jobs are launched with the generic `ops` worker mode (2026-11-16: game checks showed on OPS)
  if (m) return m[1]!;
  if (run && runModes.has(run)) return runModes.get(run) ?? null;
  return null;
}

/** Job folders / stamped ids and "(repo ~/x)" asides are for agents: the timeline never shows them (owner 2026-11-10 "너네끼리 써"). */
const stripAgentIds = (s: string) => s.replace(/\s*\((?:repo|cwd)\s[^)]*\)/g, '').replace(/\b\d{8}T\d{6}Z?-[\w-]+/g, '').replace(/\s+(?:를|을)\s+기다림/g, ' 답을 기다려요').replace(/\s{2,}/g, ' ').trim();
const humanWhy = (s: string) => stripAgentIds(s).replace(/\b(?:jobs?|wt|design):[\w.-]+/g, '').replace(/\b(?:feat|fix)\/[\w.-]+/g, '').replace(/~\/[\w./-]+/g, '').replace(/·\s*Claude [a-c][^·]*/g, '').replace(/·\s*라우터[^·]*/g, '').replace(/\s{2,}/g, ' ').trim();

/** The loop's last 7 days for one mode: launched, graded (score + change), sent back, autopilot repairs. */
export function buildTimeline(mode: string, lines: { decisions: Record<string, unknown>[]; verdicts: Record<string, unknown>[]; ticks: Record<string, unknown>[] }, runs: RunItem[], now: number): { items: TabTimelineItem[]; score: TabView['score'] } {
  const runModes = new Map<string, string | null>(runs.map((r) => [r.id, r.mode]));
  const runTitle = new Map(runs.map((r) => [r.id, clip(r.humanTitle ?? r.title, 80)]));
  const since = now - TIMELINE_MS;
  const items: TabTimelineItem[] = [];
  const scores: number[] = [];
  for (const o of lines.decisions) {
    const at = typeof o.ts === 'string' ? o.ts : '';
    if (!(Date.parse(at) > since)) continue;
    if (lineMode(o, runModes) !== mode) continue;
    const run = typeof o.run === 'string' && !o.run.startsWith('goal:') ? o.run : null;
    const name = run ? runTitle.get(run) || '작업' : '목표 점검';
    const why0 = typeof o.why === 'string' ? o.why : '';
    const plain = { summary: loopSummary({ act: String(o.act), why: why0, score: typeof o.score === 'number' ? o.score : null, learned: typeof o.learned === 'number' ? o.learned : null, goal: !!o.goal, name }), detail: dropSecrets(loopRaw(o)) };
    if (o.act === 'launched') items.push({ at, kind: 'launched', text: `${o.goal ? '목표 점검' : name} 시작`, runId: run, ...plain });
    else if (o.act === 'graded') {
      const score = typeof o.score === 'number' ? o.score : null;
      const prev = scores.length ? scores[scores.length - 1]! : null;
      if (score !== null) scores.push(score);
      const why = humanWhy(clip(o.why, 240)).replace(/^\S+@\S+\s*/, '').replace(/^(?:작업\s*채점\s*[—-]\s*)?\d+\s*점\s*(?:통과|미달|실패)?\s*[—·-]?\s*/, '');
      items.push({ at, kind: 'graded', score, delta: score !== null && prev !== null ? score - prev : null, pass: score !== null ? score >= 70 : null, text: `${name} 채점 — ${why.slice(0, 140)}`, runId: run, ...plain, ...(isRegrade(why0) ? { regrade: true } : {}) });
    } else if (o.act === 'sent-back') items.push({ at, kind: 'sent-back', text: `${name} 돌려보냄 — ${humanWhy(clip(o.why, 160))}`, runId: run, ...plain });
    else if (o.act === 'repair' || o.act === 'repaired') items.push({ at, kind: 'repair', text: `${name} 수리 — ${humanWhy(clip(o.why, 160))}`, runId: run, ...plain });
  }
  for (const t of lines.ticks) {
    const at = typeof t.ts === 'string' ? t.ts : '';
    if (!(Date.parse(at) > since) || !Array.isArray(t.acts)) continue;
    for (const a of t.acts as Record<string, unknown>[]) {
      if (a.ok !== true) continue;
      const item = typeof a.item === 'string' ? a.item : '';
      if (lineMode({ run: item }, runModes) !== mode) continue;
      const said = `${typeof a.act === 'string' ? a.act : ''} — ${typeof a.result === 'string' ? a.result : ''}`;
      items.push({ at, kind: 'repair', text: `자동 처리: ${humanWhy(clip(a.act, 60))} — ${humanWhy(clip(a.result, 120))}`, runId: item.startsWith('jobs:') ? item : null, summary: loopSummary({ act: 'tick', why: said }), detail: dropSecrets([at, 'autopilot', item, said].filter(Boolean).join(' · ').slice(0, 800)) });
    }
  }
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const score = scores.length ? { last: scores[scores.length - 1]!, delta: scores.length > 1 ? scores[scores.length - 1]! - scores[0]! : null, runs: scores.length } : null;
  return { items: items.slice(0, 40), score };
}

/* ───────── the service ───────── */

export function createTabNext(deps: TabNextDeps) {
  const now = deps.now ?? Date.now;
  const file = path.join(deps.root, 'hub-tabs.json');
  let chain: Promise<unknown> = Promise.resolve();
  const recCache = new Map<string, { at: number; sig: string; recs: TabRec[]; by: 'model' | 'rule' }>();
  const writing = new Set<string>();

  async function read(): Promise<TabStore> {
    try {
      const o = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<TabStore>;
      return { acts: Array.isArray(o.acts) ? o.acts : [], held: o.held ?? {}, skipped: o.skipped ?? {}, decisions: o.decisions ?? {} };
    } catch { return { acts: [], held: {}, skipped: {}, decisions: {} }; }
  }
  async function write(s: TabStore): Promise<void> {
    await fs.mkdir(deps.root, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ ...s, acts: s.acts.slice(-KEEP_ACTS) }, null, 1) + '\n', { mode: 0o600 });
    await fs.rename(tmp, file);
  }
  const update = <T,>(fn: (s: TabStore) => Promise<T>): Promise<T> => {
    const next = chain.then(async () => { const s = await read(); const out = await fn(s); await write(s); return out; });
    chain = next.catch(() => undefined);
    return next;
  };

  const checkMode = (mode: string): string => {
    if (!deps.modes.includes(mode) && !PAGE_TABS.includes(mode)) throw new JobError(400, '알 수 없는 탭');
    return mode;
  };
  const jobMode = (mode: string): string => {
    if (isLockedMode(mode) && !isResearchMode(mode)) throw new JobError(403, `${LOCKED_LABEL} · 이 탭은 해당 채팅에서 정합니다`);
    return deps.modes.includes(mode) ? mode : 'msg';
  };

  async function goalText(mode: string): Promise<string> {
    const names = mode === 'stable' ? ['stable', 'stable-launch'] : [GOAL_FILE[mode] ?? mode];
    const parts = await Promise.all(names.map((n) => fs.readFile(path.join(deps.home, 'wiki', 'goals', `${n}.md`), 'utf8').catch(() => '')));
    return parts.join('\n\n');
  }

  /** Start a brief (or file it to 정하실 일 when it asks for something weighty). */
  async function start(s: TabStore, mode: string, key: string, title: string, why: string, body: string, kind: TabAct['kind'], extra: Partial<TabAct> = {}): Promise<{ act: TabAct; run?: RunItem; jobDir?: string; queued?: string; risks?: Risk[]; say: string }> {
    const jm = jobMode(mode);
    const brief = tabBrief(mode, title, why, body);
    const at = new Date(now()).toISOString();
    const act: TabAct = { id: `${at.replace(/[-:.]/g, '')}-${s.acts.length}`, mode, key, kind, at, title: title.slice(0, 120), ...extra };
    const risks = risksOf(`${title}\n${body}`);
    if (risks.length) {
      const words = risks.map((k) => RISK_LABEL[k]).join('·');
      const queued = await deps.approvals.request({ title: `${tabName(mode)}: ${title} (${words})`.slice(0, 200), from: 'owner(hub)', mode: jm, detail: `${tabName(mode)} 탭의 [실행]에 ${words} 가 들어 있어 바로 시작하지 않고 정하실 일로 올렸습니다. 승인하면 이 지시대로 작업을 시작해도 된다는 뜻입니다.\n\n${brief}`.slice(0, 4000), key: `tab:${mode}:${key}` });
      act.queued = queued;
      s.acts.push(act);
      return { act, queued, risks, say: `${words} 이(가) 들어 있어 바로 시작하지 않고 정하실 일로 올렸어요` };
    }
    const engine = pickEngine(await deps.engines());
    const out = await deps.jobs.create({ mode: jm, engine, brief, title: `${tabName(mode)}: ${title}`.slice(0, 120), cwd: '', ...(isResearchMode(mode) ? { research: true } : {}) });
    act.runId = out.run.id;
    s.acts.push(act);
    return { act, run: out.run, jobDir: out.jobDir, say: '작업을 시작했어요' };
  }

  /** `known`: the facts the caller already read — the 지금 상태 line and the cards must come from the same read (a flapping alert made UPDOWN say 장애 and offer no card). */
  async function recsFor(mode: string, s: TabStore, known?: TabFacts | null): Promise<{ recs: TabRec[]; auto: TabRec[]; by: 'model' | 'rule'; open: number }> {
    const [goal, facts] = await Promise.all([goalText(mode), known !== undefined ? known : deps.facts ? deps.facts(mode).catch(() => null) : null]);
    const todos = goalTodos(goal);
    const rules = ruleRecs(mode, facts, todos);
    // counts in alert text move every pass (유닛 실패 4 → 5): the model is asked again only when the kind of problem changes
    // a verdict that changes the tab's metric words (진행 → 불통과, 진행 없음 → 찾음) asks again too
    const sig = sha(`${goal}\n${JSON.stringify((facts?.alerts ?? []).map((x) => `${x.level}:${x.text.replace(/\d+/g, '#')}`))}\n${JSON.stringify(Object.entries(facts?.metrics ?? {}).map(([k, v]) => `${k}:${v.replace(/\d+/g, '#')}`))}`);
    let hit = recCache.get(mode);
    if (!hit || hit.sig !== sig || now() - hit.at > REC_CACHE_MS) {
      hit = { at: now(), sig, recs: rules, by: 'rule' };
      recCache.set(mode, hit);
      if (deps.model && !writing.has(mode) && goal.trim()) {
        writing.add(mode);
        const model = deps.model;
        void model(recPrompt(mode, goal, facts, rules)).then((txt) => {
          const got = parseRecs(txt, rules, isResearchMode(mode));
          if (got.length) recCache.set(mode, { at: now(), sig, recs: got, by: 'model' });
        }).catch((e: unknown) => deps.log?.(`tabnext ${mode}: model failed ${e instanceof Error ? e.message.slice(0, 120) : e}`)).finally(() => writing.delete(mode));
      }
    }
    const t = now();
    const live = (r: TabRec) => !(s.held[r.id] && Date.parse(s.held[r.id]!) > t) && !s.skipped[r.id];
    // what the loop runs by itself (goal items without an owner word) is shown as "루프가 알아서", not as a button
    const pool = dedupeRecs([...hit.recs, ...rules.filter((r) => !hit!.recs.some((x) => x.id === r.id))]).filter(live);
    const recs = pool.slice(0, 3);
    const auto = rules.filter((r) => r.from === 'goal' && r.lane === 'go' && !recs.some((x) => x.id === r.id)).slice(0, 5).map((r) => ({ ...r, auto: true }));
    return { recs, auto, by: hit.by, open: todos.length };
  }

  /** 지금 상태: the state word, how many problems, when it last moved — the alerts themselves stay in the page's 주의. */
  function nowLine(mode: string, facts: TabFacts | null, open: number): string {
    if (!facts) return open ? `목표 항목 ${open}개가 아직 열려 있어요` : `${tabName(mode)} 탭에는 상태 한 줄이 없어요 · 아래 화면이 지금 상태예요`;
    const word = facts.stateLabel ?? ({ ok: '정상', warn: '주의', down: '장애', idle: '대기', unknown: '미확인' } as Record<string, string>)[facts.state ?? 'unknown'] ?? '미확인';
    const bad = facts.alerts.filter((a) => a.level === 'bad').length, warn = facts.alerts.filter((a) => a.level === 'warn').length;
    const ago = facts.lastActivity ? agoText(now() - Date.parse(facts.lastActivity)) : null;
    return [word, bad + warn ? `걸린 문제 ${bad + warn}건${bad ? `(급함 ${bad})` : ''}` : '걸린 문제 없음', ago ? `마지막 움직임 ${ago}` : null, open ? `목표 항목 ${open}개 열림` : null].filter(Boolean).join(' · ');
  }

  return {
    async view(modeRaw: string): Promise<TabView> {
      const mode = checkMode(modeRaw);
      const s = await read();
      const [facts, runs, decisions, ticks, pipe] = await Promise.all([
        deps.facts ? deps.facts(mode).catch(() => null) : null,
        deps.jobs.list().catch(() => [] as RunItem[]),
        readJsonl(path.join(deps.root, 'loop', 'decisions.jsonl')),
        readJsonl(path.join(deps.root, 'autopilot', 'ticks.jsonl')),
        readPipe(mode, deps.home, now()).catch(() => null),
      ]);
      // buildTimeline reads decisions and ticks only; the grades it shows are the `graded` decision lines
      const verdicts: Record<string, unknown>[] = [];
      const { recs, auto, by, open } = await recsFor(mode, s, facts);
      const tl = buildTimeline(mode, { decisions, verdicts, ticks }, runs, now());
      const t = now();
      return {
        mode, now: nowLine(mode, facts, open), pipe, recs, auto, timeline: tl.items, score: tl.score,
        acts: s.acts.filter((a) => a.mode === mode && t - Date.parse(a.at) < TIMELINE_MS),
        decisions: s.decisions[mode] ?? {},
        held: Object.entries(s.held).filter(([, u]) => Date.parse(u) > t).map(([k]) => k),
        by, locked: isLockedMode(mode) && !isResearchMode(mode),
      };
    },

    /** A rec card's buttons: 실행 / 다른 걸로 / 보류. */
    async act(modeRaw: string, recId: string, action: 'run' | 'other' | 'hold') {
      const mode = checkMode(modeRaw);
      return update(async (s) => {
        const at = new Date(now()).toISOString();
        if (action === 'hold') { s.held[recId] = new Date(now() + HOLD_MS).toISOString(); s.acts.push({ id: `${at}-h`, mode, key: recId, kind: 'hold', at }); return { say: '사흘 동안 보류했어요' }; }
        if (action === 'other') { s.skipped[recId] = at; s.acts.push({ id: `${at}-o`, mode, key: recId, kind: 'other', at }); return { say: '다른 추천으로 바꿨어요' }; }
        const { recs } = await recsFor(mode, s);
        const r = recs.find((x) => x.id === recId);
        if (!r) throw new JobError(404, '추천이 바뀌었어요 — 새로고침해 주세요');
        if (r.lane === 'owner') {
          const queued = await deps.approvals.request({ title: `${tabName(mode)}: ${r.title}`.slice(0, 200), from: 'owner(hub)', mode: jobMode(mode), detail: `${r.why}\n\n${tabBrief(mode, r.title, r.why, r.brief)}`.slice(0, 4000), key: `tab:${mode}:${r.id}` });
          const act: TabAct = { id: `${at}-q`, mode, key: r.id, kind: 'run', at, queued, title: r.title };
          s.acts.push(act);
          return { act, queued, say: '오너 결정이 필요한 일이라 정하실 일로 올렸어요' };
        }
        return start(s, mode, r.id, r.title, r.why, r.brief, 'run');
      });
    },

    /** A tab's own [실행] (a game's next step, a checklist item). */
    async run(modeRaw: string, o: { key: string; title: string; why?: string; brief: string }) {
      const mode = checkMode(modeRaw);
      const key = clip(o.key, 200);
      if (!KEY_RE.test(key)) throw new JobError(400, '어느 항목인지 알 수 없습니다');
      const title = clip(o.title, 160);
      if (!title) throw new JobError(400, '무엇을 할지 적어 주세요');
      return update((s) => start(s, mode, key, title, clip(o.why, 400), String(o.brief ?? '').slice(0, 8000), 'run'));
    },

    /** A 정하실 일 answered with a button; `apply` = what to change, started as a job (or filed when it is weighty). */
    async decide(modeRaw: string, o: { key: string; question?: string; choice: string; note?: string; apply?: string }) {
      const mode = checkMode(modeRaw);
      const key = clip(o.key, 200);
      if (!KEY_RE.test(key)) throw new JobError(400, '어느 항목인지 알 수 없습니다');
      const choice = clip(o.choice, 200);
      if (!choice) throw new JobError(400, '고른 답이 없습니다');
      return update(async (s) => {
        const at = new Date(now()).toISOString();
        const d: TabDecision = { choice, at, ...(o.note ? { note: clip(o.note, 500) } : {}), ...(o.question ? { question: clip(o.question, 300) } : {}) };
        (s.decisions[mode] ??= {})[key] = d;
        const apply = String(o.apply ?? '').slice(0, 6000).trim();
        if (!apply) { s.acts.push({ id: `${at}-d`, mode, key, kind: 'decide', at, choice }); return { decision: d, say: `'${choice}'(으)로 정했어요` }; }
        const out = await start(s, mode, key, `결정 반영: ${clip(o.question, 80) || key} → ${choice}`, `오너가 '${choice}' 를 골랐어요`, `- 오너 결정: ${o.question ? `"${clip(o.question, 300)}" → ` : ''}"${choice}"${o.note ? `\n- 오너 메모: ${clip(o.note, 500)}` : ''}\n${apply}`, 'decide', { choice });
        if (out.run) d.runId = out.run.id;
        if (out.queued) d.queued = out.queued;
        return { decision: d, ...out, say: out.queued ? out.say : `'${choice}'(으)로 정했고, 반영 작업을 시작했어요` };
      });
    },
  };
}

export type TabNextService = ReturnType<typeof createTabNext>;
