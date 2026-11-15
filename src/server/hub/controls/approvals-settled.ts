// 지난 일 (owner 2026-11-15 21:08 "세션에서 계속 대화를 하고 지나간 건데 여기 남아 있으면 의미가 없다"): a pending card the
// owner's sessions already moved past. Nothing moves and nothing is decided — the card keeps its file in pending/ and the
// 승인함 still shows it; only the 개요 reads it under 지난 일 instead of 정하실 일. Three facts settle a card:
//   1. later work: a job briefed at least 30 minutes after the card names the card, its job, or (for a merged card) one of
//      the cards it merged — the conversation went on and work carried it
//   2. a newer ask: a later card from a job of the same topic (`han-opt-20261115` → `han-opt-20261115-pm`)
//   3. age: no answer for SETTLE_AGE_MS
// Locked cards are decided in their own chat and stay as they are.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalItem } from './approvals';
import { topicOf } from './approvals-tidy';

export const SETTLE_AGE_MS = 48 * 3600_000;
/** A brief written this soon after the card is the filing job's own follow-up, not the owner moving on. */
export const SETTLE_LATER_MS = 30 * 60_000;
/** A brief naming this many open cards is a card-tidying job: it lists cards, it does not carry one. */
const SWEEP_IDS = 3;
/** Filers that are not one job's work (a sweeper, the autopilot, a CLI): their name says nothing about the topic. */
const GENERIC_FROM = /^(?:msg-(?:autopilot|loop|boss|owner-cards-[a-z]+|usage-audit|approvals)|codex|claude|grok|manual|owner|ops-\d+)$/;

export type SettledBy = 'later-work' | 'newer-card' | 'age';
/** `reason` is what the owner reads; `job` (the later job or card) is only for 자세히. */
export interface Settled { by: SettledBy; reason: string; job?: string }

export interface SettleBrief { name: string; at: number; title: string; text: string }
export interface SettleCard { id: string; from: string; createdAt: string; title: string; humanTitle?: string; detail: string }
/** A filing job's report (`<home>/jobs/<name>/out/REPORT.md` or `REPORT.md`): only for why a card is still open. */
export interface SettleReport { at: number; text: string }
export interface SettleFacts { briefs: SettleBrief[]; cards: SettleCard[]; now: number; reports?: Record<string, SettleReport> }

const MERGED = /합친 카드:\s*([^\n]+)/;
const ID_IN = /\b\d{8}T\d{6}Z-[a-z0-9-]+/g;

/** The cards a merged card was built from (`합친 카드: <id>(…), <id>`), as far as they are on disk. */
const partsOf = (a: { detail: string }, byId: Map<string, SettleCard>): SettleCard[] => {
  const line = MERGED.exec(a.detail)?.[1] ?? '';
  return [...new Set(line.match(ID_IN) ?? [])].flatMap((id) => { const c = byId.get(id); return c ? [c] : []; });
};

/** A line that only fences the work off (건드리지 마라·금지·읽기 전용) or says it still waits (승인 대기·보류·아직) does not carry it. */
const FENCE = /건드리지|수정하지|손대지|하지 ?마|금지|읽기 ?전용|대기|보류|아직|기다리|read-?only|do not|don't|pending|waiting/i;
/** A brief carries a card when a line that is not a fence names the card, its job, or a merged part. */
const carries = (text: string, names: string[]): boolean => {
  // a whole name only: `video-automation` is not `wiki/bots/video-automation.md`, `content-autopilot` not `msg-content-autopilot-…`
  const res = names.map((n) => new RegExp(`(?<![\\w.-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`));
  return text.split('\n').some((l) => !FENCE.test(l) && res.some((re) => re.test(l)));
};

const plain = (s: string, n = 40): string => { const t = s.replace(/[`*_#]/g, '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** card id → why it is past. Cards that are still the owner's are absent. */
export function settledVerdicts(pending: ApprovalItem[], f: SettleFacts): Map<string, Settled> {
  const out = new Map<string, Settled>();
  const byId = new Map(f.cards.map((c) => [c.id, c]));
  for (const p of pending) if (!byId.has(p.id)) byId.set(p.id, p);
  const openIds = pending.map((p) => p.id);
  // briefs that list several open cards are tidy jobs (this one included): never "later work" for any of them
  const briefs = f.briefs.filter((b) => openIds.filter((id) => b.text.includes(id)).length < SWEEP_IDS);
  for (const a of pending) {
    if (a.locked || a.decision) continue;
    const at = Date.parse(a.createdAt);
    if (!Number.isFinite(at)) continue;
    const parts = partsOf(a, byId);
    const jobs = [a, ...parts].map((c) => c.from).filter((n) => n.length >= 8 && !GENERIC_FROM.test(n));
    const ids = [a.id, ...parts.map((c) => c.id)];
    const names = [...ids, ...jobs];
    const later = briefs.filter((b) => b.at >= at + SETTLE_LATER_MS && !jobs.includes(b.name) && carries(b.text, names))
      .sort((x, y) => y.at - x.at)[0];
    if (later) { out.set(a.id, { by: 'later-work', reason: `그 뒤 다른 작업이 이어서 다뤘어요 · ${plain(later.title)}`, job: later.name }); continue; }
    const topics = jobs.map(topicOf).filter((t) => t.length >= 6);
    const newer = topics.length ? f.cards.filter((c) => c.id !== a.id && Date.parse(c.createdAt) > at && !jobs.includes(c.from) && !GENERIC_FROM.test(c.from))
      .filter((c) => { const t = topicOf(c.from); return topics.some((x) => t === x || t.startsWith(`${x}-`) || x.startsWith(`${t}-`)); })
      .sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0] : undefined;
    if (newer) { out.set(a.id, { by: 'newer-card', reason: `같은 일의 더 나중 요청이 있어요 · ${plain(newer.humanTitle || newer.title)}`, job: newer.id }); continue; }
    if (f.now - at > SETTLE_AGE_MS) out.set(a.id, { by: 'age', reason: '이틀 넘게 답이 없었고, 그사이 일이 다르게 흘렀어요' });
  }
  return out;
}

const hhmm = (ms: number): string => new Date(ms + 9 * 3600_000).toISOString().slice(11, 16);
const agoKo = (ms: number): string => (ms < 3600_000 ? `${Math.max(1, Math.round(ms / 60_000))}분` : ms < 48 * 3600_000 ? `${Math.round(ms / 3600_000)}시간` : `${Math.round(ms / 86_400_000)}일`);

/**
 * card id → one line on why it is still the owner's, from that card's own facts (owner 2026-11-15 23:20: every row read
 * "그 뒤로 이어서 한 작업이 없어요"). First that holds: the filing job stopped waiting on it, a later brief said to wait for
 * it, the filing job ended (done or blocked) and left only this, or nothing named it since — with how long ago.
 */
export function stillReasons(pending: ApprovalItem[], f: SettleFacts): Map<string, string> {
  const out = new Map<string, string>();
  const briefOf = new Map(f.briefs.map((b) => [b.name, b]));
  const openIds = pending.map((p) => p.id);
  // a brief listing several open cards (a tidy job) says 대기 about all of them: it tells nothing about one
  const briefs = f.briefs.filter((b) => openIds.filter((id) => b.text.includes(id)).length < SWEEP_IDS);
  for (const a of pending) {
    if (a.locked || a.decision) continue;
    const at = Date.parse(a.createdAt);
    if (!Number.isFinite(at)) continue;
    const job = a.from && a.from.length >= 4 && !GENERIC_FROM.test(a.from) ? a.from : null;
    const rep = job ? f.reports?.[job] : undefined;
    const jobTitle = job ? plain(briefOf.get(job)?.title || job, 36) : '';
    const idRe = new RegExp(`(?<![\\w.-])${a.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    if (rep && /승인\s*대기/.test(rep.text) && idRe.test(rep.text)) {
      out.set(a.id, `올린 작업(${jobTitle})이 ${hhmm(rep.at)} 보고서에 이 승인을 기다린다고 적고 멈췄어요`);
      continue;
    }
    const waiting = briefs.filter((b) => b.at >= at && b.name !== job && b.text.split('\n').some((l) => FENCE.test(l) && (idRe.test(l) || (job !== null && l.includes(job)))))
      .sort((x, y) => y.at - x.at)[0];
    if (waiting) { out.set(a.id, `${hhmm(waiting.at)} ${plain(waiting.title, 36)} 작업이 이 일은 기다리라고 적고 손대지 않았어요`); continue; }
    const status = rep ? /STATUS:\s*(DONE|BLOCKED|PARTIAL)/.exec(rep.text)?.[1] : undefined;
    if (status === 'BLOCKED') { out.set(a.id, `올린 작업(${jobTitle})이 막힌 채 끝나서 이 결정이 없으면 다시 못 가요`); continue; }
    if (status) { out.set(a.id, `올린 작업(${jobTitle})은 ${hhmm(rep!.at)}에 끝났고 이 결정만 남았어요`); continue; }
    out.set(a.id, `올린 지 ${agoKo(f.now - at)}, 그사이 이 일을 이어받은 작업이 없어요`);
  }
  return out;
}

const firstHeading = (text: string): string => /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? '';

/**
 * Live facts, read-only: `<home>/jobs/<name>/BRIEF.md` newer than `since`, and every card under `<root>/approvals/*`
 * (a merged card's parts live in superseded/). Briefs are read again only when their mtime moves.
 */
export function createSettleFacts(o: { home: string; root: string; now?: () => number; everyMs?: number }) {
  const now = o.now ?? Date.now;
  const every = o.everyMs ?? 5 * 60_000;
  const briefCache = new Map<string, { mtime: number; b: SettleBrief }>();
  let cards: SettleCard[] = [];
  let at = -Infinity;
  let since = Infinity;
  const readCards = async (): Promise<SettleCard[]> => {
    const out: SettleCard[] = [];
    for (const dir of ['pending', 'decided', 'superseded']) {
      const base = path.join(o.root, 'approvals', dir);
      const names = (await fs.readdir(base).catch(() => [] as string[])).filter((n) => n.endsWith('.json') && !n.startsWith('.'));
      for (const n of names) {
        try {
          const r = JSON.parse(await fs.readFile(path.join(base, n), 'utf8')) as Record<string, unknown>;
          const s = (k: string): string => (typeof r[k] === 'string' ? r[k] as string : '');
          if (s('id') && s('createdAt')) out.push({ id: s('id'), from: s('from'), createdAt: s('createdAt'), title: s('title'), humanTitle: s('humanTitle') || undefined, detail: s('detail').slice(0, 4000) });
        } catch { /* a half-written card: skipped */ }
      }
    }
    return out;
  };
  const readBriefs = async (from: number): Promise<SettleBrief[]> => {
    const jobs = path.join(o.home, 'jobs');
    const names = await fs.readdir(jobs).catch(() => [] as string[]);
    const out: SettleBrief[] = [];
    for (const name of names) {
      const file = path.join(jobs, name, 'BRIEF.md');
      const st = await fs.stat(file).catch(() => null);
      if (!st || st.mtimeMs < from) continue;
      const hit = briefCache.get(file);
      if (hit && hit.mtime === st.mtimeMs) { out.push(hit.b); continue; }
      const text = (await fs.readFile(file, 'utf8').catch(() => '')).slice(0, 40_000);
      const b = { name, at: st.mtimeMs, title: firstHeading(text) || name, text };
      briefCache.set(file, { mtime: st.mtimeMs, b });
      out.push(b);
    }
    return out;
  };
  const reportCache = new Map<string, { mtime: number; r: SettleReport }>();
  const readReports = async (jobs: string[]): Promise<Record<string, SettleReport>> => {
    const out: Record<string, SettleReport> = {};
    for (const name of [...new Set(jobs)]) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,120}$/.test(name)) continue;
      for (const file of [path.join(o.home, 'jobs', name, 'out', 'REPORT.md'), path.join(o.home, 'jobs', name, 'REPORT.md')]) {
        const st = await fs.stat(file).catch(() => null);
        if (!st) continue;
        const hit = reportCache.get(file);
        if (hit && hit.mtime === st.mtimeMs) { out[name] = hit.r; break; }
        const r = { at: st.mtimeMs, text: (await fs.readFile(file, 'utf8').catch(() => '')).slice(0, 20_000) };
        reportCache.set(file, { mtime: st.mtimeMs, r });
        out[name] = r;
        break;
      }
    }
    return out;
  };
  let briefs: SettleBrief[] = [];
  let reports: Record<string, SettleReport> = {};
  return async (pending: ApprovalItem[]): Promise<SettleFacts> => {
    const oldest = Math.min(...pending.map((p) => Date.parse(p.createdAt)).filter(Number.isFinite));
    if (now() - at >= every || oldest < since) {
      since = Number.isFinite(oldest) ? oldest : now();
      [cards, briefs, reports] = await Promise.all([readCards(), readBriefs(since), readReports(pending.map((p) => p.from))]);
      at = now();
    }
    return { briefs, cards, now: now(), reports };
  };
}
