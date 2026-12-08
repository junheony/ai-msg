/** What `/api/hub/ctl/*` returns. Type-only views of the server modules (erased from the bundle). */
import type { ApprovalItem } from '../../../server/hub/controls/approvals';
import type { TgSyncView } from '../../../server/push/TelegramDecideSync';
import type { EngineId, EngineState } from '../../../server/hub/controls/engines';
import type { RunItem, RunPid } from '../../../server/hub/controls/jobs';
import type { Checkpoint, PlanItem, RunSteps } from '../../../server/hub/controls/job-steps';
import type { LoopDecision, LoopStatus } from '../../../server/hub/controls/loop';
import type { NextDraft, Risk } from '../../../server/hub/controls/next';
import type { RouteEngine, RouteKind, RouteVerdict } from '../../../server/hub/controls/router';
import type { HoldWait } from '../../../server/hub/hold';
import type { WeeklyHeadlines } from '../../../server/hub/controls/boss';
import type { CardAction, CardActRecord, CardsView } from '../../../server/hub/controls/cardacts';
import type { HealthView } from '../../../shared/health-view';

/** The checkpoint as the screen gets it: no hash. */
export type StepCheckpoint = Omit<Checkpoint, 'sha'>;
export type RunStepsView = Omit<RunSteps, 'checkpoints'> & { checkpoints: StepCheckpoint[] };
export type { PlanItem };
export type { ApprovalItem, CardAction, CardActRecord, CardsView, EngineId, EngineState, LoopDecision, LoopStatus, NextDraft, Risk, RouteVerdict, RunItem, RunPid, WeeklyHeadlines };

/** next.ts RISK_LABEL, repeated so the bundle does not pull in the server module. */
export const RISK_LABEL: Record<Risk, string> = { merge: '머지', deploy: '배포', push: 'push', delete: '삭제', restart: '서비스 재시작', key: '키·시크릿', trading: '트레이딩 제어' };

/** router.ts KIND_LABEL / ENGINE_LABEL, repeated for the same reason. */
export const KIND_LABEL: Record<RouteKind, string> = { code: '코드', research: '리서치', design: '디자인', ops: '운영' };
export const ENGINE_LABEL: Record<RouteEngine, string> = { sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable', codex: 'Codex' };

/** The router's verdict in one line: "MSG 허브 · 디자인 · 긴급 2 · Fable". */
export const routeText = (v: RouteVerdict) => [v.project ?? '프로젝트 미정', KIND_LABEL[v.kind], `긴급 ${v.urgency}`, ENGINE_LABEL[v.engine]].join(' · ');

/** A pending request this old folds under 오래됨 (승인함) and leaves 정하실 일: it is still there, just not up front. */
export const APPROVAL_OLD_MS = 24 * 3600_000;
/** Past this a request is left out of the 개요 list altogether (it stays in its tab's 승인함). */
export const APPROVAL_STALE_MS = 48 * 3600_000;
export const isStaleApproval = (a: Pick<ApprovalItem, 'createdAt'>, now: number): boolean => now - Date.parse(a.createdAt) > APPROVAL_STALE_MS;
export const isOldApproval = (a: Pick<ApprovalItem, 'createdAt'>, now: number): boolean => now - Date.parse(a.createdAt) > APPROVAL_OLD_MS;

/** `doneTotal`: finished runs of this bot over every run (shared/run-hub-mode.ts) — the HUD level; absent = level hidden. */
export interface ModeControls { locked: boolean; cwd: string | null; bot: string | null; pending: number; doneTotal?: number }

export interface ControlsState {
  csrf: string;
  home: string;
  lockedLabel: string;
  lockedModes: string[];
  /** `held`: 보류 kept on the server (approvals-held.json) — the 개요 and the Telegram card read the same. */
  approvals: { pending: ApprovalItem[]; decided: ApprovalItem[]; held?: Record<string, { at: string; by: string }> };
  engines: EngineState[];
  suggested: EngineId;
  modes: Record<string, ModeControls>;
  bots: string[];
  /** 자가 개선 루프; absent/null on an older server. */
  loop?: LoopStatus | null;
  /** 보스·사용량 감사의 주간 한 줄; absent/null on an older server or before the first Friday. */
  weekly?: WeeklyHeadlines | null;
  /** 주간 봇 감사의 고를 목록 (botAuditStore.ts); absent/null on an older server or before the first run. */
  botAudit?: BotAuditView | null;
  /** 로컬 LLM 카운터 (localLlm.ts, last 7 days); absent/null on an older server. */
  localLlm?: LocalLlmView | null;
  /** 개요 카드 버튼: recent presses, muted alerts, tidied cards; absent/null on an older server. */
  cards?: CardsView | null;
  /** 새는 곳 rows waiting on an open owner decision or a set time (hold.ts); absent on an older server. */
  waits?: HoldWait[];
  /** 한눈에 > 루프 건강 (http.ts GlanceLoop); absent on an older server. */
  /** tgSync: 텔레와 같음 — the Telegram mirror's count (server push/TelegramDecideSync.ts); null = not running. */
  /** health: 서버 상태 — the 헬스 워치's latest.json (shared/health-view.ts); null = no watch file. */
  glance?: { loop: GlanceLoop | null; tgSync?: TgSyncView | null; health?: HealthView | null } | null;
}

/** msg-autopilot's last 24 hours and its hold list: every number on 루프 건강 is the length of one of these. */
export interface GlanceLoop { merged: string[]; blocked: { branch: string; why: string }[]; held: { branch: string; why: string }[]; released: string[] }
/** 한눈에 바로 시키기: 201 = a job (`run`) in `mode`, 202 = filed to 정하실 일 (`queued`). */
export type AskResult = CardActResult & { mode: string };
/** 「머지 승인」: the hold is released and the next autopilot tick merges it (`queued`). */
export interface MergeApproveResult { item: ApprovalItem; queued: true; say: string }

/** A card as the 개요 sends it with a button press (cardacts.ts CardRef, every field optional but the key). */
export interface CardBody { key: string; mode?: string | null; who?: string; text?: string; why?: string | null; runId?: string | null; approvalId?: string | null }
/** 201 = a job started (`run`), 202 = filed to 정하실 일 (`queued`), 200 = muted, tidied or restored. `say`: the card's sentence. */
export interface CardActResult { record: CardActRecord; run?: RunItem; jobDir?: string; queued?: string; risks?: Risk[]; say: string }

/** `model`: Claude's model (the router's suggestion unless the owner changed the engine). */
export interface NextBody { of: string; engine: EngineId; title: string; brief: string; cwd?: string; model?: 'sonnet' | 'opus' | 'fable' }
/** 201 = started (`run`), 202 = filed to 정하실 일 (`queued`, the approval id). */
export type NextResult = LaunchResult | { queued: string; risks: Risk[] };

export interface LaunchBody { mode: string; engine: EngineId; brief: string; title?: string; cwd?: string }
export interface LaunchResult { run: RunItem; jobDir: string }

export interface CrosspostBody { id: string; op: 'done' | 'retry' | 'decide'; choice?: string }
export interface CrosspostResult { ok: true; id: string; op: CrosspostBody['op']; result: 'ok' | 'noop'; choice?: string; counts?: { bot: number; owner: number; decision: number; total: number } }

export interface FactoryBody { id: string; op: 'done' | 'retry' | 'decide'; choice?: string }
export interface FactoryResult { ok: true; id: string; op: FactoryBody['op']; result: 'ok' | 'noop'; choice?: string; counts?: { bot: number; owner: number; decision: number; total: number } }

/** 봇 감사 한 건 — the same shape botAudit.ts writes; `id` is only for picking and is never shown. */
export interface BotAuditItem { id: string; kind: string; problem: string; evidence: string; saving: string; action: string; weight: number }
/** 로컬 LLM — what the EVO box answered instead of Claude, and how often it had to hand back. */
export interface LocalLlmView {
  days: number; calls: number; ok: number; fallback: number; tokensSaved: number; breaker: boolean; enabled: boolean;
  jobs: { job: string; calls: number; ok: number; fallback: number; avgMs: number; tokens: number }[];
}
export interface BotAuditView { at: string; items: BotAuditItem[] }
