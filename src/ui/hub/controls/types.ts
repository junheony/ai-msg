/** What `/api/hub/ctl/*` returns. Type-only views of the server modules (erased from the bundle). */
import type { ApprovalItem } from '../../../server/hub/controls/approvals';
import type { EngineId, EngineState } from '../../../server/hub/controls/engines';
import type { RunItem, RunPid } from '../../../server/hub/controls/jobs';
import type { LoopDecision, LoopStatus } from '../../../server/hub/controls/loop';
import type { NextDraft, Risk } from '../../../server/hub/controls/next';

export type { ApprovalItem, EngineId, EngineState, LoopDecision, LoopStatus, NextDraft, Risk, RunItem, RunPid };

/** next.ts RISK_LABEL, repeated so the bundle does not pull in the server module. */
export const RISK_LABEL: Record<Risk, string> = { merge: '머지', deploy: '배포', push: 'push', delete: '삭제', restart: '서비스 재시작', trading: '트레이딩 제어' };

export interface ModeControls { locked: boolean; cwd: string | null; bot: string | null; pending: number }

export interface ControlsState {
  csrf: string;
  home: string;
  lockedLabel: string;
  lockedModes: string[];
  approvals: { pending: ApprovalItem[]; decided: ApprovalItem[] };
  engines: EngineState[];
  suggested: EngineId;
  modes: Record<string, ModeControls>;
  bots: string[];
  /** 자가 개선 루프; absent/null on an older server. */
  loop?: LoopStatus | null;
}

export interface NextBody { of: string; engine: EngineId; title: string; brief: string; cwd?: string }
/** 201 = started (`run`), 202 = filed to 정하실 일 (`queued`, the approval id). */
export type NextResult = LaunchResult | { queued: string; risks: Risk[] };

export interface LaunchBody { mode: string; engine: EngineId; brief: string; title?: string; cwd?: string }
export interface LaunchResult { run: RunItem; jobDir: string }

export interface CrosspostBody { id: string; op: 'done' | 'retry' | 'decide'; choice?: string }
export interface CrosspostResult { ok: true; id: string; op: CrosspostBody['op']; result: 'ok' | 'noop'; choice?: string; counts?: { bot: number; owner: number; decision: number; total: number } }

export interface FactoryBody { id: string; op: 'done' | 'retry' | 'decide'; choice?: string }
export interface FactoryResult { ok: true; id: string; op: FactoryBody['op']; result: 'ok' | 'noop'; choice?: string; counts?: { bot: number; owner: number; decision: number; total: number } }
