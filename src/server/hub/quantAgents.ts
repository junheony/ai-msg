/**
 * QUANT agent work cards: every job Claude Code (accounts a·b·c), GPT (Codex · Hermes) and the QUANT bot ran for the
 * QUANT / IOC research stream, one card per job, grouped by agent. A read-only script outside this repo
 * (.local/share/quant-agent-cards/refresh.py on a 10-minute user timer) rebuilds the feed from the job folders —
 * STATUS lines, file times, account.txt, live processes — and this module only reads that one file: bounded,
 * validated, never executed. The status words are the feed's own (진행중 · 완료 · 실패). A missing, oversized or
 * malformed feed is null + a reason, never a zero count; a late feed says how late.
 */
import path from 'node:path';
import type { HubCardItem, HubSection, HubSource } from '../../shared/hub-types';
import { CONCLUSION_TONE, GENERIC_TITLE, OWNER_STEP, createTitleStore, plainJob, type Curated, type PlainJob } from './quantCardText';
import { isAgentText } from '../../shared/human-text';
import { boundedRead, kstStamp } from './quantResearch';
import { DAY_MS, SLOW_CACHE_MS, agoFrom, fmtKst, isObj, objs, scrub, sec, slowCache, str, type HubDeps } from './shared';

export const AGENT_CARDS_FILE = '.local/state/quant_agent_cards.json';
const MAX_FEED = 524_288;
const MAX_ITEMS = 300;
/** The timer runs every 10 minutes; three missed runs is late. */
const STALE_MS = 30 * 60_000;
/** Finished jobs older than this fold into a collapsed section so the page stays readable on a phone. */
const RECENT_MS = 3 * DAY_MS;
const TITLE = '에이전트별 작업 현황';

export const JOB_STATUSES = ['진행중', '완료', '실패'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
const TONE: Record<JobStatus, 'info' | 'ok' | 'bad'> = { 진행중: 'info', 완료: 'ok', 실패: 'bad' };

/** A correcting job marks an older one: `discarded` (its numbers were wrong) or `history` (still true then, a newer result exists). byTitle / byConclusion are filled from the feed once read. */
export interface Superseded { by: string; kind: 'discarded' | 'history'; reason: string; discarded: string; byTitle: string | null; byConclusion: string | null }
export interface AgentJob { id: string; name: string; stream: string; agent: string; account: string; accountBasis: string; start: string; end: string | null; status: JobStatus; statusBasis: string; what: string; result: string; evidence: string; /** The owner's words (quantCardText.ts); absent until read. */ plain?: PlainJob; superseded?: Superseded; /** The registry's own hand-written title, numbers, next step, owner decision. */ curated?: Curated }
export interface AgentGroup { key: string; title: string; note: string; items: AgentJob[] }
export interface AgentFeed { asOf: string | null; groups: AgentGroup[]; /** Items the feed carried that had no name or no known status. */ dropped: number }
export interface AgentCards { feed: AgentFeed | null; reason: string | null }

const isStatus = (v: unknown): v is JobStatus => (JOB_STATUSES as readonly unknown[]).includes(v);
/** Evidence paths read from the home folder down (`jobs/…`); /mnt/data paths stay whole. A home path never leaves the server. */
const evidenceOf = (v: unknown): string => scrub(typeof v === 'string' ? v.replace(/^~\//, '') : '', 240) || '미확인';

/** The feed files every ~/jobs folder under 인접 연구; one that is about the IOC study is IOC 연구. */
const streamOf = (o: Record<string, unknown>): string => {
  const st = scrub(o.stream, 40);
  return st === '인접 연구' && /(?:^|[-_\s/])ioc|IOC/i.test(`${str(o.name, 120) ?? ''} ${str(o.evidence, 240) ?? ''}`) && !/msg-/.test(str(o.name, 120) ?? '') ? 'IOC 연구' : st;
};

function parseSuperseded(o: Record<string, unknown>): Superseded | undefined {
  const s = o.superseded;
  if (!isObj(s) || (s.kind !== 'discarded' && s.kind !== 'history')) return undefined;
  const by = str(s.by, 120);
  return by ? { by, kind: s.kind, reason: scrub(s.reason, 80), discarded: s.kind === 'discarded' ? scrub(o.result_discarded, 360) : '', byTitle: null, byConclusion: null } : undefined;
}

function parseCurated(o: Record<string, unknown>): Curated | undefined {
  const title = scrub(o.title, 60), next = scrub(o.next, 200), decide = scrub(o.decide, 200), strategy = scrub(o.strategy, 40);
  const numbers = Array.isArray(o.numbers) ? o.numbers.slice(0, 4).map((n) => scrub(n, 120)).filter(Boolean) : [];
  return title || next || decide || strategy || numbers.length ? { ...(title ? { title } : {}), ...(numbers.length ? { numbers } : {}), ...(next ? { next } : {}), ...(decide ? { decide } : {}), ...(strategy ? { strategy } : {}) } : undefined;
}

function parseJob(o: Record<string, unknown>): AgentJob | null {
  const name = str(o.name, 120);
  if (!name || !isStatus(o.status)) return null;
  return {
    id: scrub(o.id, 120) || scrub(name, 120), name: scrub(name, 120), stream: streamOf(o), status: o.status,
    agent: scrub(o.agent, 40) || '미확인', account: scrub(o.account, 60) || '미확인', accountBasis: scrub(o.account_basis, 80),
    start: scrub(o.start_kst, 16) || '미확인', end: o.status === '진행중' ? null : scrub(o.end_kst, 16) || '미확인',
    statusBasis: scrub(o.status_basis, 120), what: scrub(o.what, 240) || '요약 미작성', result: scrub(o.result, 720) || '요약 미작성', evidence: evidenceOf(o.evidence),
    ...(parseSuperseded(o) ? { superseded: parseSuperseded(o)! } : {}), ...(parseCurated(o) ? { curated: parseCurated(o)! } : {}),
  };
}

/** The feed as written by refresh.py → groups of jobs; anything that is not that shape → null. */
export function parseAgentFeed(data: unknown): AgentFeed | null {
  if (!isObj(data) || !Array.isArray(data.groups)) return null;
  let dropped = 0;
  const groups = objs(data.groups).flatMap((g): AgentGroup[] => {
    const key = str(g.key, 20); const title = str(g.title, 60);
    if (!key || !title) return [];
    const raw = objs(g.items).slice(0, MAX_ITEMS);
    const items = raw.map(parseJob).filter((j): j is AgentJob => j !== null);
    dropped += raw.length - items.length;
    return [{ key, title: scrub(title, 60), note: scrub(g.note, 160), items }];
  });
  if (!groups.length) return null;
  const at = typeof data.as_of === 'string' ? Date.parse(data.as_of) : NaN;
  return { asOf: Number.isFinite(at) ? new Date(at).toISOString() : null, groups, dropped };
}

type Cache = ReturnType<typeof slowCache<AgentCards>>;
const cache = new WeakMap<HubDeps, Cache>();
/** The parsed feed, kept 60 s per deps (the file changes every 10 minutes). */
export async function readAgentCards(deps: HubDeps): Promise<AgentCards> {
  let c = cache.get(deps);
  if (!c) {
    c = slowCache<AgentCards>(SLOW_CACHE_MS.quant, async () => {
      const r = await boundedRead(deps, path.join(deps.home, AGENT_CARDS_FILE), MAX_FEED);
      if (r.text === null) return { feed: null, reason: r.reason ?? '파일 없음' };
      let feed: AgentFeed | null;
      try { feed = parseAgentFeed(JSON.parse(r.text) as unknown); } catch { return { feed: null, reason: '형식 오류 (잘린 파일?)' }; }
      if (!feed) return { feed: null, reason: '형식 오류' };
      await plainAll(deps, feed);
      return { feed, reason: null };
    }, deps.now);
    cache.set(deps, c);
  }
  return (await c()).value ?? { feed: null, reason: '읽기 실패' };
}

/** A REPORT's summary and next step sit at the top: read files up to MAX_REPORT whole and keep the first HEAD chars. */
const MAX_REPORT = 262_144;
const HEAD = 24_000;
async function reportHead(deps: HubDeps, file: string): Promise<string | null> {
  const size = await deps.fileSize?.(file).catch(() => null) ?? null;
  if (size !== null && size > MAX_REPORT) return null;
  const text = await deps.readText(file).catch(() => null);
  return text === null || text.length > MAX_REPORT ? null : text.slice(0, HEAD);
}
type TitleStore = ReturnType<typeof createTitleStore>;
const titleStores = new Map<string, TitleStore>();
/** Tests and previews hand in their own title store (no write to the real .msg). */
export const useTitleStore = (home: string, store: TitleStore): void => { titleStores.set(home, store); };
/** The REPORT a job's evidence points at: the file itself, or REPORT.md in the folder. */
export function reportPath(home: string, evidence: string): string | null {
  if (!evidence || evidence === '미확인') return null;
  const abs = evidence.startsWith('/') ? evidence : path.join(home, evidence);
  return /\.md$/i.test(abs) ? abs : /\.(?:log|json|txt)$/i.test(abs) ? null : path.join(abs, 'REPORT.md');
}
/** Every job in the owner's words: its REPORT read (bounded), titles kept once made. */
async function plainAll(deps: HubDeps, feed: AgentFeed): Promise<void> {
  let store = titleStores.get(deps.home);
  if (!store) { store = createTitleStore(deps.home); titleStores.set(deps.home, store); }
  const saved = await store.load();
  const jobs = feed.groups.flatMap((g) => g.items);
  await Promise.all(jobs.map(async (j) => {
    const file = reportPath(deps.home, j.evidence);
    const report = file ? await reportHead(deps, file) : null;
    j.plain = plainJob(j, report, saved[j.id] ?? null);
    if (j.plain.title !== GENERIC_TITLE) store!.keep(j.id, j.plain.title);
  }));
  markSuperseded(jobs);
  await store.flush();
}

/**
 * Jobs a correcting job has marked: the discarded one drops its conclusion, its REPORT numbers and its next step (they
 * stand on the error), keeping only what the feed says still holds; a `history` one keeps its verdict but points at the newer card.
 */
export function markSuperseded(jobs: AgentJob[]): void {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  for (const j of jobs) {
    const s = j.superseded;
    if (!s) continue;
    const by = byId.get(s.by);
    s.byTitle = by?.plain?.title ?? null;
    s.byConclusion = by?.plain?.conclusion ?? null;
    if (s.kind === 'discarded' && j.plain) j.plain = { ...j.plain, conclusion: '폐기됨', numbers: [], next: null };
  }
}

/** Where the IOC study stands, from the feed: running jobs, and the newest finished one with its conclusion. */
/** IOC study jobs now running, and the last two that reached a verdict (newest first) — a 찾음 then its backtest. */
export function iocStanding(c: AgentCards): { running: AgentJob[]; latest: AgentJob | null; recent: AgentJob[] } | null {
  if (!c.feed) return null;
  const ioc = c.feed.groups.flatMap((g) => g.items).filter((j) => j.stream === 'IOC 연구');
  const done = ioc.filter((j) => j.status === '완료' && j.plain && ['찾음', '못 찾음', '통과', '실패', '일부만'].includes(j.plain.conclusion)).sort((a, b) => (b.end ?? '').localeCompare(a.end ?? ''));
  return { running: ioc.filter((j) => j.status === '진행중'), latest: done[0] ?? null, recent: done.slice(0, 2) };
}

const isLate = (feed: AgentFeed, now: number): boolean => feed.asOf === null || now - Date.parse(feed.asOf) > STALE_MS;
export const agentSource = (c: AgentCards, now: number, ms: number): HubSource => ({ name: 'quant_agent_cards.json', ok: c.feed !== null && !isLate(c.feed, now), ms, ...(c.feed === null ? { error: c.reason ?? '파일 없음' } : isLate(c.feed, now) ? { error: '갱신 늦음' } : {}) });

const count = (items: AgentJob[], s: JobStatus): number => items.filter((j) => j.status === s).length;
const countsText = (items: AgentJob[]): string => JOB_STATUSES.map((s) => `${s} ${count(items, s)}`).join(' · ');
const short = (t: string): string => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t) ? t.slice(5) : t);
/** `11-09 05:04 → 06:05`, `11-08 23:48 → 11-09 00:12`, `11-09 15:37 → 진행 중`. */
const span = (j: AgentJob): string => `${short(j.start)} → ${j.end === null ? '진행 중' : j.end.slice(0, 10) === j.start.slice(0, 10) && j.end.length === 16 ? j.end.slice(11) : short(j.end)}`;
const endMs = (j: AgentJob): number | null => { const iso = kstStamp(j.end); return iso === null ? null : Date.parse(iso); };

/** The 다음 할 일 of a finished job as a read-only research brief (the QUANT tab starts it from the card). */
export function nextBrief(j: AgentJob, next: string): string {
  return [
    `- 앞선 작업: "${j.plain?.title ?? j.name}" — 보고서 ${j.evidence === '미확인' ? '(경로 미확인)' : j.evidence.startsWith('/') ? j.evidence : `~/${j.evidence}`} 를 먼저 읽는다.`,
    `- 그 보고서가 제안한 다음 할 일: ${next}`,
    '- 저장된 자료로 분석·백테스트만 한다. 앞선 작업 폴더는 읽기만 하고, 새 작업 폴더에 코드·결과를 쓴다.',
    '- REPORT.md 맨 위: 무엇을 확인했나 / 결론(찾음·못 찾음·통과·실패) / 핵심 숫자(단위) / 어느 전략 / 다음 할 일.',
  ].join('\n');
}

/** One job as a card: plain title + conclusion badge, who and when, the five plain rows; ids and paths fold into 근거. */
export function jobCard(j: AgentJob): HubCardItem {
  const p = j.plain ?? plainJob(j, null);
  const owner = !!p.next && OWNER_STEP.test(p.next);
  // `codex · gpt-6-astra`: the model slug stays in 근거
  const account = j.account.split(/\s*·\s*/).filter((w) => !isAgentText(w)).join(' · ') || '미확인';
  const who = j.agent === '미확인' && account === '미확인' ? '에이전트 미확인' : `${j.agent}${account !== '미확인' ? ` · 계정 ${account}` : ''}`;
  const sup = j.superseded;
  const ref = sup ? (sup.byTitle ? `「${sup.byTitle}」 결과` : '정정 보고서') : '';
  const rows: HubCardItem['rows'] = [
    { label: '무엇을 확인했나', value: p.checked },
    ...(sup?.kind === 'discarded'
      ? [{ label: '결론', value: `폐기됨: ${sup.reason || '정정됨'} — ${ref} 참고`, status: CONCLUSION_TONE['폐기됨'] }, ...(p.line ? [{ label: '아직 유효한 것', value: p.line }] : [])]
      : [{ label: '결론', value: p.line ? `${p.conclusion} — ${p.line}` : p.conclusion, status: CONCLUSION_TONE[p.conclusion] },
        ...(sup ? [{ label: '이력', value: `당시 결과입니다. 최신: ${ref}${sup.byConclusion ? ` — ${sup.byConclusion}` : ''}${sup.reason ? ` (${sup.reason})` : ''}` }] : [])]),
    ...(p.numbers.length ? [{ label: '핵심 숫자', value: p.numbers.join('\n') }] : []),
    ...(p.strategy ? [{ label: '어느 전략', value: p.strategy }] : []),
    { label: '다음 할 일', value: sup ? `${ref}를 따릅니다` : p.next ? (owner ? `${p.next} — 오너 승인 필요 (QUANT 채팅)` : p.next) : p.conclusion === '진행 중' ? '끝나면 결과를 보고 정합니다' : '보고서에 다음 할 일이 적혀 있지 않음' },
  ];
  const detail = [`원래 이름: ${j.name}`, ...(sup?.discarded ? [`폐기된 예전 결론: ${sup.discarded}`] : []), ...(account !== j.account ? [`계정: ${j.account}`] : []), `보고서: ${j.evidence}`, j.statusBasis ? `상태 근거: ${j.statusBasis}` : '', j.accountBasis ? `계정 근거: ${j.accountBasis}` : '', j.stream ? `분류: ${j.stream}` : ''].filter(Boolean).join('\n');
  return {
    title: p.title, badge: sup?.kind === 'history' ? '이력' : p.conclusion, badgeTone: sup?.kind === 'history' ? 'info' : CONCLUSION_TONE[p.conclusion], sub: `${who} · ${span(j)} KST`, stack: true, rows, detail,
    ...(p.next && !owner && !sup && j.status === '완료' ? { run: { mode: 'quant', key: `quant:job:${j.id.replace(/[^A-Za-z0-9가-힣:._@/ -]/g, '-')}`.slice(0, 200), title: `${p.title} — 다음 단계`, why: p.next, brief: nextBrief(j, p.next), label: '다음 단계 실행' } } : {}),
  };
}

/**
 * The count table, then per agent: running · failed · recently finished cards (open) and older finished ones (collapsed).
 * A section title never wraps, so it is the agent alone and the counts ride beside it as the short note (their own row on a phone).
 */
export function agentSections(c: AgentCards, now: number): HubSection[] {
  if (!c.feed) return [sec.text(TITLE, `작업 카드 자료 없음 (${c.reason ?? '파일 없음'}) — 10분마다 도는 작업 카드 갱신이 멈췄는지 확인.`, { open: true })];
  const { feed } = c;
  const all = feed.groups.flatMap((g) => g.items);
  const rows = [...feed.groups.map((g) => ({ title: g.title, items: g.items })), { title: '합계', items: all }].map((g) => [g.title, ...JOB_STATUSES.map((s) => String(count(g.items, s))), String(g.items.length)]);
  const note = [
    `기준 ${fmtKst(feed.asOf)}${isLate(feed, now) ? ` · ${agoFrom(feed.asOf, now)} — 10분 주기보다 늦음` : ''}`,
    '진행중 = 아직 돌고 있음 · 완료 = 보고서 있음 (결론이 “못 찾음”이어도 완료) · 실패 = 막혔거나 보고서 없이 끝남 · 카드 배지는 보고서의 결론',
    '끝난 지 3일 넘은 완료 작업은 각 에이전트의 “이전 완료” 접힌 칸',
    ...(feed.dropped ? [`형식 오류 ${feed.dropped}건 제외`] : []),
  ].join(' · ');
  const out: HubSection[] = [sec.table(TITLE, ['에이전트', ...JOB_STATUSES, '합계'], rows, { open: true, num: [1, 2, 3, 4], note })];
  const cutoff = (feed.asOf ? Date.parse(feed.asOf) : now) - RECENT_MS;
  for (const g of feed.groups) {
    const isOld = (j: AgentJob): boolean => { const end = endMs(j); return j.status === '완료' && end !== null && end < cutoff; };
    const old = g.items.filter(isOld);
    const recent = g.items.filter((j) => !isOld(j));
    const note = countsText(g.items);
    if (recent.length) out.push(sec.cards(g.title, recent.map(jobCard), { cols: 3, open: true, note }));
    else out.push(sec.text(g.title, g.items.length ? '최근 3일 안에 진행·실패·완료한 작업 없음 — 이전 완료는 바로 아래.' : '기록된 작업 없음.', { open: true, note }));
    if (old.length) out.push(sec.cards(`${g.title} 이전 완료`, old.map(jobCard), { cols: 3, open: false, note: '3일 이전에 끝난 작업 · 최신순' }));
  }
  return out;
}
