/**
 * 서버 상태 (헬스 워치, scripts/msg-health.ts every minute → ~/.local/state/msg-health/latest.json): what the 개요 HUD
 * line and the 「서버 상태」 fold show. The server reads the file (server/health/view.ts); a watch that has not written for
 * HEALTH_STALE_MS is itself 주의 — the line never shows an old 정상.
 */
import { consequenceOf, subjectOf } from './consequence';
import { decideBucketOf } from './decide-rule';
import { resultShareOf } from './owner-share';

export type HealthLevel = 'ok' | 'warn' | 'bad';
export const HEALTH_WORD: Record<HealthLevel, string> = { ok: '정상', warn: '주의', bad: '위험' };
export const HEALTH_STALE_MS = 3 * 60_000;

export interface HealthCheck { id: string; label: string; level: HealthLevel; say: string; raw: string }
export interface HealthTally { at: string; auto24h: number; auto1h: number; owner: number; longWait: number; byWhat: Record<string, number> }

export interface HealthView {
  at: string;
  level: HealthLevel;
  word: string;
  say: string;
  /** The watch stopped writing (timer off, crashed): level is 주의 whatever the file says. */
  stale: boolean;
  checks: HealthCheck[];
  action: { act: 'none' | 'request' | 'card'; why: string; at: string; id?: string | null };
  approvals: HealthTally | null;
  incident: { restartAskedAt: string | null; requestId: string | null; cardId: string | null };
}

/** latest.json → the view, or null when it is not a watch file. `now` decides staleness. */
export function healthViewOf(raw: unknown, now: number): HealthView | null {
  const v = raw as Partial<HealthView> & { v?: number } | null;
  if (!v || v.v !== 1 || typeof v.at !== 'string' || !Array.isArray(v.checks) || (v.level !== 'ok' && v.level !== 'warn' && v.level !== 'bad')) return null;
  const at = Date.parse(v.at);
  const stale = !Number.isFinite(at) || now - at > HEALTH_STALE_MS;
  const level: HealthLevel = stale && v.level === 'ok' ? 'warn' : v.level;
  const mins = Number.isFinite(at) ? Math.max(0, Math.round((now - at) / 60_000)) : null;
  return {
    at: v.at, level, word: HEALTH_WORD[level],
    say: stale ? `점검이 ${mins === null ? '오래' : `${mins}분`} 멈췄어요 — 마지막: ${v.say ?? ''}` : String(v.say ?? ''),
    stale,
    checks: v.checks as HealthCheck[],
    action: v.action ?? { act: 'none', why: '', at: v.at },
    approvals: v.approvals ?? null,
    incident: v.incident ?? { restartAskedAt: null, requestId: null, cardId: null },
  };
}

/** The HUD's approval numbers, one line. */
export function tallyLine(t: HealthTally | null): string | null {
  if (!t) return null;
  return `자동 처리 ${t.auto24h}건 · 남은 승인 ${t.owner}건 · 오래 기다린 것 ${t.longWait}건`;
}

/** 오래 기다린 것: an owner card open longer than this. */
export const LONG_WAIT_MS = 24 * 60 * 60_000;
const AUTO_BY = 'msg-auto';

/**
 * 자동 처리 (msg-auto approvals, last 24h) · 남은 승인 (정하실 일: decide-rule's owner bucket) · 오래 기다린 것 (those over a
 * day) from a ctl/state answer. The watch writes it hourly; the 개요 runs it on its own read so it matches its lists.
 */
export function tallyOf(ctlState: unknown, now: number, heldExtra: Readonly<Record<string, unknown>> = {}): HealthTally | null {
  const ap = (ctlState as { approvals?: { pending?: unknown; decided?: unknown; held?: Record<string, unknown> } } | null)?.approvals;
  if (!ap || !Array.isArray(ap.pending)) return null;
  const held = { ...heldExtra, ...(ap.held && typeof ap.held === 'object' ? ap.held : {}) };
  let owner = 0, longWait = 0;
  for (const a of ap.pending as Parameters<typeof decideBucketOf>[0][]) {
    const b = decideBucketOf(a, held);
    if (b.bucket !== 'owner' || !b.share) continue;
    owner++;
    const at = Date.parse((a as { createdAt?: string }).createdAt ?? '');
    if (at && now - at > LONG_WAIT_MS) longWait++;
  }
  let auto24h = 0, auto1h = 0;
  const byWhat: Record<string, number> = {};
  for (const a of autoDecidedOf(ap.decided, now)) {
    const d = a.decision;
    const age = now - (Date.parse(d.at ?? '') || 0);
    auto24h++;
    if (age <= 3_600_000) auto1h++;
    const what = /자동 승인:\s*([^(—]+?)\s*(?:[(—]|$)/.exec(d.note ?? '')?.[1] ?? '기타';
    byWhat[what] = (byWhat[what] ?? 0) + 1;
  }
  return { at: new Date(now).toISOString(), auto24h, auto1h, owner, longWait, byWhat };
}


interface AutoDecided { id?: string; kind?: string; title?: string; humanTitle?: string | null; hook?: boolean; createdAt?: string; decision: { by?: string; status?: string; at?: string; note?: string; result?: string } }

/** msg-auto's approvals of the last 24h, newest first — the one set 자동 처리(24시간)'s number and its list both read. */
function autoDecidedOf(decided: unknown, now: number): AutoDecided[] {
  return ((Array.isArray(decided) ? decided : []) as Partial<AutoDecided>[])
    .filter((a): a is AutoDecided => {
      const d = a.decision;
      return !!d && d.by === AUTO_BY && d.status === 'approved' && now - (Date.parse(d.at ?? '') || 0) <= 86_400_000;
    })
    .sort((x, y) => (y.decision.at ?? '').localeCompare(x.decision.at ?? ''));
}

/** One 자동 처리 row: 「스크랩 영웅 스프라이트 머지 → 메인에 합쳐져요」 · 끝남 · when MSG approved it. */
export interface AutoDone { id: string; then: string; result: string; at: string }

/**
 * 자동 처리 기록 (X 팁 2026-11-18, https://x.com/RyanJLevy/status/2121996206138355842 "leave a record of what was done"):
 * what MSG approved by itself, in the 결과 한 줄's words (shared/consequence.ts), with how it ended (msg-autopilot's
 * result: 끝남 · 막힘) — never its raw note. Same rows as `tallyOf`'s auto24h.
 */
export function autoDoneOf(ctlState: unknown, now: number): AutoDone[] {
  const ap = (ctlState as { approvals?: { decided?: unknown } } | null)?.approvals;
  return autoDecidedOf(ap?.decided, now).map((a) => {
    const card = { kind: a.kind, title: a.title ?? '', humanTitle: a.humanTitle, hook: a.hook };
    const share = resultShareOf(card);
    const then = (share && consequenceOf(card, share).then) || `${subjectOf(a.humanTitle || a.title || '') ?? '이 요청'} → MSG가 대신 처리해요`;
    const word = /^\s*(끝남|막힘|실패|미룸)/.exec(a.decision.result ?? '')?.[1];
    return { id: a.id ?? a.decision.at ?? '', then, result: word ?? (a.decision.result ? '처리함' : '진행 중'), at: a.decision.at ?? '' };
  });
}
