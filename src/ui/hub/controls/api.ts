import type { OrgActBody, OrgActResult } from '../../../shared/org-types';
import type { TabActResult, TabView } from '../../../server/hub/controls/tabnext.types';
import type { AskResult, CardAction, CardActResult, CardBody, ControlsState, CrosspostBody, CrosspostResult, EngineId, FactoryBody, FactoryResult, LaunchBody, LaunchResult, LoopStatus, MergeApproveResult, NextBody, NextDraft, NextResult, RunItem, RunStepsView } from './types';

/**
 * The hub controls' client. Reads are plain GETs; every write carries the CSRF value the last `state()` handed out and
 * `x-msg-confirm: yes` — callers only reach a write from a ConfirmDialog's confirm button.
 */
export interface CtlApi {
  state(): Promise<ControlsState>;
  runs(): Promise<RunItem[]>;
  read(runId: string, what: 'log' | 'report' | 'brief'): Promise<{ text: string; truncated?: boolean }>;
  /** Resolves 'already' when a retry after a restart found the request already handled (our first press, or someone else's). */
  decide(id: string, decision: 'approve' | 'reject', note: string): Promise<void | 'already'>;
  launch(body: LaunchBody): Promise<LaunchResult>;
  task(body: { bot: string; mode: string; text: string }): Promise<{ id: string; file: string }>;
  stop(runId: string, pid: number): Promise<void>;
  rerun(runId: string, engine: EngineId): Promise<LaunchResult>;
  /** Shorts 공장 크로스포스팅 할 일: 완료 · 지금 재시도 · 결정. */
  crosspost(body: CrosspostBody): Promise<CrosspostResult>;
  /** Shorts 공장 막힌 작업: 완료 표시 · 재시도 요청 · 결정 기록. */
  factory(body: FactoryBody): Promise<FactoryResult>;
  /** 진행 단계: the job's plan checklist + its commits. Optional: an older server/stub has none. */
  steps?(runId: string): Promise<RunStepsView>;
  /** 이 단계로 되돌리기 (owner only): one new revert commit on the job's own branch, queued for deploy. */
  revertStep?(runId: string, step: number): Promise<{ label: string; undone: number; queued: boolean }>;
  /** 다음 작업: the next brief drafted from a run's REPORT.md. Optional: an older client/stub has none. */
  nextDraft?(runId: string): Promise<NextDraft>;
  /** Start the (edited) draft, or — when it asks for a merge/deploy/push/delete/restart — file it to 정하실 일. */
  next?(body: NextBody): Promise<NextResult>;
  /** 자가 개선 루프 switch. */
  loop?(enabled: boolean): Promise<LoopStatus>;
  /** 즉시 정지: KILL file + SIGTERM to running loop jobs. */
  loopKill?(): Promise<{ stopped: string[] }>;
  /** 개요 카드 버튼 (POST cards/act). Optional: an older client/stub has none. */
  cardAct?(body: { action: CardAction; card: CardBody; note?: string; span?: 'day' | 'week' }): Promise<CardActResult>;
  /** 탭 다음 할 일 (GET tab/<mode>): 지금 상태 · 추천 카드 · 루프가 최근 한 일 · 이 탭의 결정과 누른 기록. */
  tab?(mode: string): Promise<TabView>;
  /** 추천 카드의 [실행] [다른 걸로] [보류]. */
  tabAct?(body: { mode: string; id: string; action: 'run' | 'other' | 'hold' }): Promise<TabActResult>;
  /** 탭 안의 [실행] (게임 다음 단계, 체크리스트 항목): the tab writes the brief, the server starts it (or files it to 정하실 일). */
  tabRun?(body: { mode: string; key: string; title: string; why?: string; brief: string }): Promise<TabActResult>;
  /** 정하실 일에 버튼으로 답하기. `apply`: what the choice changes, started as a job; absent = only recorded. */
  tabDecide?(body: { mode: string; key: string; question?: string; choice: string; note?: string; apply?: string }): Promise<TabActResult>;
  /** 운영 고리's buttons: the org loop's act.sh (POST /api/hub/org/act), same CSRF + confirm as every write here. */
  orgAct?(body: OrgActBody): Promise<OrgActResult>;
  /** 한눈에 「머지 승인」: msg-autopilot's held branch is released; its next tick tests and merges it (never a merge from here). */
  mergeApprove?(id: string): Promise<MergeApproveResult>;
  /** 한눈에 「보류」: written down on the server (who, when, which); the 개요 keeps it aside. */
  holdApproval?(id: string, undo?: boolean): Promise<{ ok: true; held: boolean }>;
  /** 업적 토스트를 봤다고 서버(hub-game.json)에 남긴다: 다른 기기에서 다시 뜨지 않는다. */
  seenBadges?(ids: string[]): Promise<{ seen: string[] }>;
  /** 봇 감사에서 고른 항목을 승인함 카드로 올린다 (적용은 안 함). */
  botAuditPick?(ids: string[]): Promise<{ say: string; filed: { id: string; approval: string }[]; ignored: string[] }>;
  /** 한눈에 바로 시키기: one line → its tab → a job (or 정하실 일 when it asks for something weighty). */
  ask?(text: string): Promise<AskResult>;
}

const BASE = '/api/hub/ctl/';

export class CtlError extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** The server is (re)starting: the proxy's 502/504, the starting placeholder's 503, or the connection itself gone (fetch rejects). */
export const RESTARTING_TEXT = '서버가 다시 켜지는 중이에요 · 곧 다시 시도해요';
export const isRestarting = (e: unknown): boolean => (e instanceof CtlError ? e.status === 502 || e.status === 503 || e.status === 504 : e instanceof TypeError);
/** Waits between the automatic retries of an approval press: ~3 min in all — the measured restart (listen after 2m14s on 2026-11-16) must fit. */
export const RESTART_RETRY_MS = [2000, 4000, 8000, ...Array<number>(11).fill(15000)];
const restartListeners = new Set<(waiting: boolean) => void>();
/** Lets a screen say "다시 켜지는 중" while a press is being retried. */
export const onCtlRestarting = (fn: (waiting: boolean) => void): (() => void) => { restartListeners.add(fn); return () => { restartListeners.delete(fn); }; };

/**
 * Runs an approval write, retrying while the server restarts. Safe against a double approval: the server claims a pending
 * request with one atomic rename (approvals.decide), so a retry after a lost answer gets 409 "이미 처리된 요청". After at
 * least one retry that most likely is our own first press — but it could be another decider, so the caller gets `done`
 * (the "already handled" marker) and says so neutrally instead of claiming it recorded the approval.
 */
export async function withRestartRetry<T>(run: () => Promise<T>, done: T, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  let retried = false;
  try {
    for (let i = 0; ; i++) {
      try { return await run(); } catch (e) {
        if (retried && e instanceof CtlError && e.status === 409) return done;
        if (!isRestarting(e)) throw e;
        if (i >= RESTART_RETRY_MS.length) throw new CtlError(503, RESTARTING_TEXT);
        retried = true;
        restartListeners.forEach((f) => f(true));
        await sleep(RESTART_RETRY_MS[i]!);
      }
    }
  } finally { if (retried) restartListeners.forEach((f) => f(false)); }
}

async function body<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new CtlError(res.status, data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export function createCtlApi(fetchFn: typeof fetch = (...a) => fetch(...a)): CtlApi {
  let csrf = '';
  const get = <T,>(p: string) => fetchFn(BASE + p, { credentials: 'same-origin', cache: 'no-store' }).then((r) => body<T>(r));
  const post = async <T,>(p: string, data: unknown): Promise<T> => {
    if (!csrf) await api.state();
    return body<T>(await fetchFn(p.startsWith('/') ? p : BASE + p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-msg-csrf': csrf, 'x-msg-confirm': 'yes' }, body: JSON.stringify(data) }));
  };
  const api: CtlApi = {
    async state() {
      const s = await get<ControlsState>('state');
      // An older server (or a stub) answering something else: no controls rather than a broken page.
      if (!s || typeof s.csrf !== 'string' || !Array.isArray(s.approvals?.pending) || !Array.isArray(s.approvals?.decided) || !Array.isArray(s.engines) || !s.modes) throw new CtlError(502, '허브 제어를 지원하지 않는 서버');
      csrf = s.csrf;
      return s;
    },
    async runs() { const r = (await get<{ runs: RunItem[] }>('runs')).runs; if (!Array.isArray(r)) throw new CtlError(502, '허브 제어를 지원하지 않는 서버'); return r; },
    read: (id, what) => get(`runs/${encodeURIComponent(id)}/${what}`),
    async decide(id, decision, note) { return withRestartRetry<void | 'already'>(async () => { await post(`approvals/${encodeURIComponent(id)}/decide`, { decision, note }); }, 'already'); },
    launch: (b) => post('jobs', b),
    task: (b) => post('tasks', b),
    async stop(id, pid) { await post(`runs/${encodeURIComponent(id)}/stop`, { pid }); },
    rerun: (id, engine) => post(`runs/${encodeURIComponent(id)}/rerun`, { engine }),
    crosspost: (b) => post('shorts/crosspost', b.op === 'decide' ? { id: b.id, op: b.op, choice: b.choice } : { id: b.id, op: b.op }),
    factory: (b) => post('shorts/factory', b.op === 'decide' ? { id: b.id, op: b.op, choice: b.choice } : { id: b.id, op: b.op }),
    steps: (id) => get(`runs/${encodeURIComponent(id)}/steps`),
    revertStep: (id, step) => post(`runs/${encodeURIComponent(id)}/revert`, { step }),
    nextDraft: (id) => get(`runs/${encodeURIComponent(id)}/next`),
    next: (b) => post('next', b),
    async loop(enabled) { return (await post<{ status: LoopStatus }>('loop', { enabled })).status; },
    loopKill: () => post('loop/kill', {}),
    orgAct: (b) => post('/api/hub/org/act', b),
    cardAct: (b) => post('cards/act', b),
    tab: (mode) => get(`tab/${encodeURIComponent(mode)}`),
    tabAct: (b) => post('tab/act', b),
    tabRun: (b) => post('tab/run', b),
    tabDecide: (b) => post('tab/decide', b),
    mergeApprove: (id) => withRestartRetry(() => post<MergeApproveResult>(`approvals/${encodeURIComponent(id)}/merge`, {}), { say: '이미 처리된 요청이에요' } as MergeApproveResult),
    holdApproval: (id, undo) => post(`approvals/${encodeURIComponent(id)}/hold`, undo ? { undo: true } : {}),
    seenBadges: (ids) => post('game/seen', { ids }),
    botAuditPick: (ids) => post('bot-audit/pick', { ids }),
    ask: (text) => post('ask', { text }),
  };
  return api;
}

export const liveCtlApi = createCtlApi();
