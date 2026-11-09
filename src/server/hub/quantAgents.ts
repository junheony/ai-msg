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

export interface AgentJob { name: string; stream: string; agent: string; account: string; accountBasis: string; start: string; end: string | null; status: JobStatus; statusBasis: string; what: string; result: string; evidence: string }
export interface AgentGroup { key: string; title: string; note: string; items: AgentJob[] }
export interface AgentFeed { asOf: string | null; groups: AgentGroup[]; /** Items the feed carried that had no name or no known status. */ dropped: number }
export interface AgentCards { feed: AgentFeed | null; reason: string | null }

const isStatus = (v: unknown): v is JobStatus => (JOB_STATUSES as readonly unknown[]).includes(v);
/** Evidence paths read from the home folder down (`jobs/…`); /mnt/data paths stay whole. A home path never leaves the server. */
const evidenceOf = (v: unknown): string => scrub(typeof v === 'string' ? v.replace(/^~\//, '') : '', 240) || '미확인';

function parseJob(o: Record<string, unknown>): AgentJob | null {
  const name = str(o.name, 120);
  if (!name || !isStatus(o.status)) return null;
  return {
    name: scrub(name, 120), stream: scrub(o.stream, 40), status: o.status,
    agent: scrub(o.agent, 40) || '미확인', account: scrub(o.account, 60) || '미확인', accountBasis: scrub(o.account_basis, 80),
    start: scrub(o.start_kst, 16) || '미확인', end: o.status === '진행중' ? null : scrub(o.end_kst, 16) || '미확인',
    statusBasis: scrub(o.status_basis, 120), what: scrub(o.what, 240) || '요약 미작성', result: scrub(o.result, 360) || '요약 미작성', evidence: evidenceOf(o.evidence),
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
      try { const feed = parseAgentFeed(JSON.parse(r.text) as unknown); return feed ? { feed, reason: null } : { feed: null, reason: '형식 오류' }; } catch { return { feed: null, reason: '형식 오류 (잘린 파일?)' }; }
    }, deps.now);
    cache.set(deps, c);
  }
  return (await c()).value ?? { feed: null, reason: '읽기 실패' };
}

const isLate = (feed: AgentFeed, now: number): boolean => feed.asOf === null || now - Date.parse(feed.asOf) > STALE_MS;
export const agentSource = (c: AgentCards, now: number, ms: number): HubSource => ({ name: 'quant_agent_cards.json', ok: c.feed !== null && !isLate(c.feed, now), ms, ...(c.feed === null ? { error: c.reason ?? '파일 없음' } : isLate(c.feed, now) ? { error: '갱신 늦음' } : {}) });

const count = (items: AgentJob[], s: JobStatus): number => items.filter((j) => j.status === s).length;
const countsText = (items: AgentJob[]): string => JOB_STATUSES.map((s) => `${s} ${count(items, s)}`).join(' · ');
const short = (t: string): string => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t) ? t.slice(5) : t);
/** `11-09 05:04 → 06:05`, `11-08 23:48 → 11-09 00:12`, `11-09 15:37 → 진행 중`. */
const span = (j: AgentJob): string => `${short(j.start)} → ${j.end === null ? '진행 중' : j.end.slice(0, 10) === j.start.slice(0, 10) && j.end.length === 16 ? j.end.slice(11) : short(j.end)}`;
const endMs = (j: AgentJob): number | null => { const iso = kstStamp(j.end); return iso === null ? null : Date.parse(iso); };

/** One job as a card: name + status badge, who and when, then what was done, the result and where the evidence is. */
export function jobCard(j: AgentJob): HubCardItem {
  const who = j.agent === '미확인' && j.account === '미확인' ? '에이전트·계정 미확인' : `${j.agent} · 계정 ${j.account}`;
  return {
    title: j.name, badge: j.status, badgeTone: TONE[j.status], sub: `${who} · ${span(j)} KST`, stack: true,
    rows: [{ label: '무엇을 했나', value: j.what }, { label: '결과', value: j.result }, { label: '근거', value: j.evidence, status: 'info' }],
    note: [j.stream, j.statusBasis ? `상태 근거: ${j.statusBasis}` : '', j.accountBasis ? `계정 근거: ${j.accountBasis}` : ''].filter(Boolean).join(' · '),
  };
}

/**
 * The count table, then per agent: running · failed · recently finished cards (open) and older finished ones (collapsed).
 * A section title never wraps, so it is the agent alone and the counts ride beside it as the short note (their own row on a phone).
 */
export function agentSections(c: AgentCards, now: number): HubSection[] {
  if (!c.feed) return [sec.text(TITLE, `작업 카드 자료 없음 (${c.reason ?? '파일 없음'}) — 10분 타이머(quant-agent-cards)와 상태 폴더를 확인.`, { open: true })];
  const { feed } = c;
  const all = feed.groups.flatMap((g) => g.items);
  const rows = [...feed.groups.map((g) => ({ title: g.title, items: g.items })), { title: '합계', items: all }].map((g) => [g.title, ...JOB_STATUSES.map((s) => String(count(g.items, s))), String(g.items.length)]);
  const note = [
    `기준 ${fmtKst(feed.asOf)}${isLate(feed, now) ? ` · ${agoFrom(feed.asOf, now)} — 10분 주기보다 늦음` : ''}`,
    '파일에서 읽은 그대로 — 진행중 = 프로세스 살아 있음 · 완료 = 보고서 있음 (판정이 NOT FOUND 여도 완료) · 실패 = BLOCKED 또는 보고서 없이 종료',
    '근거 경로는 /mnt/data 절대 경로 또는 홈 폴더 기준',
    '끝난 지 3일 넘은 완료 작업은 각 에이전트의 「이전 완료」 접힌 칸',
    ...feed.groups.filter((g) => g.note).map((g) => `${g.title}: ${g.note}`),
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
