import { useEffect, useState } from 'react';
import type { PermissionDecision } from '../../shared/turn-types';
import { fileDiffsFor } from '../diff';
import type { PendingPermission } from '../state';
import { DiffList } from './DiffView';
import { Markdown } from './MessageView';

/**
 * How long a card stays in its "보내는 중…" state after a tap. The card normally unmounts on the server's
 * `*_resolved` message; if that never comes (dead socket) the buttons come back so the person can try
 * again, or see that it is stuck.
 */
export const CARD_PENDING_RESET_MS = 8_000;

/**
 * Tapping a button gives no feedback until the server answers, so people tap again. `pending` holds the
 * sent value until the request changes or the fallback timer fires (see CARD_PENDING_RESET_MS).
 */
export function usePending<T>(requestId: string) {
  const [pending, setPending] = useState<T | null>(null);
  useEffect(() => { setPending(null); }, [requestId]);
  useEffect(() => {
    if (pending === null) return;
    const t = setTimeout(() => setPending(null), CARD_PENDING_RESET_MS);
    return () => clearTimeout(t);
  }, [pending]);
  return [pending, setPending] as const;
}

const SENDING_NOTE = <span className="muted sending-note" role="status">보내는 중…</span>;

/** Where the ask comes from, in words: "ai-msg 폴더". The path and the session id are the tooltip (R2 P2: no raw ids). */
function scopeOf(req: PendingPermission): { text: string; title: string } {
  const name = req.cwd.replace(/\/+$/, '').split('/').pop()?.replace(/^[_.]+/, '') || req.cwd;
  return { text: `${name} 폴더`, title: [req.cwd, req.sessionId ? `세션 ${req.sessionId}` : '새 세션'].join('\n') };
}

/**
 * The one line a person reads to decide: a shell command as "$ npm test", else the file / address / pattern the tool
 * touches. Null when the input has none of these (an MCP tool's own fields): the input itself is shown then.
 */
export function inputLine(toolName: string, input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const r = input as Record<string, unknown>;
  if (typeof r.command === 'string' && r.command.trim()) return `$ ${r.command.trim()}`;
  if (toolName === 'Bash') return null;
  for (const k of ['file_path', 'notebook_path', 'path', 'url', 'pattern', 'query']) {
    const v = r[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

const SESSION_NOTE = <div className="permission-session-note" role="status" data-testid="session-note">이 세션에서는 다시 묻지 않아요</div>;

/**
 * 계획 모드: ExitPlanMode asks to leave plan mode with its plan. 'session' = approve and auto-accept edits,
 * 'once' = approve and keep asking, 'deny' = keep planning (the server maps these, TurnRunner/ClaudeEngine).
 */
function PlanCard({ req, onDecide }: { req: PendingPermission; onDecide: (requestId: string, decision: PermissionDecision) => void }) {
  const raw = req.input && typeof req.input === 'object' ? (req.input as { plan?: unknown }).plan : undefined;
  const plan = typeof raw === 'string' ? raw : '';
  const [pending, setPending] = usePending<PermissionDecision>(req.requestId);
  const decide = (d: PermissionDecision) => { setPending(d); onDecide(req.requestId, d); };
  return (
    <div className="permission-card plan-card" role="group" aria-label="계획 승인" data-testid="plan-card">
      <div className="permission-head"><span className="dot" aria-hidden="true" />계획 승인</div>
      <div className="permission-scope muted" title={scopeOf(req).title}>{scopeOf(req).text}</div>
      <div className="plan-body">{plan ? <Markdown text={plan} /> : <span className="muted">계획 내용이 없습니다.</span>}</div>
      <div className={pending ? 'permission-actions sending' : 'permission-actions'}>
        <button type="button" className="btn deny" disabled={!!pending} onClick={() => decide('deny')}>계속 계획</button>
        <button type="button" className="btn ghost" disabled={!!pending} title="진행하되 도구 호출마다 묻습니다" onClick={() => decide('once')}>승인하고 진행 · 수동 승인</button>
        <button type="button" className="btn primary" disabled={!!pending} title="진행하며 파일 편집은 묻지 않고 허용합니다" onClick={() => decide('session')}>승인하고 진행 · 편집 자동 승인</button>
        {pending && SENDING_NOTE}
      </div>
    </div>
  );
}

export function PermissionCard({ req, onDecide }: { req: PendingPermission; onDecide: (requestId: string, decision: PermissionDecision) => void }) {
  // Split so each variant owns its hooks (no hook sits behind the early return).
  return req.toolName === 'ExitPlanMode' ? <PlanCard req={req} onDecide={onDecide} /> : <ToolPermissionCard req={req} onDecide={onDecide} />;
}

function ToolPermissionCard({ req, onDecide }: { req: PendingPermission; onDecide: (requestId: string, decision: PermissionDecision) => void }) {
  const [pending, setPending] = usePending<PermissionDecision>(req.requestId);
  const decide = (d: PermissionDecision) => { setPending(d); onDecide(req.requestId, d); };
  const input = JSON.stringify(req.input, null, 2);
  const raw = input.length > 2000 ? input.slice(0, 2000) + '\n…' : input;
  // Edit / Write / … asks show the change they would make, like the tool call card will.
  const diffs = fileDiffsFor(req.toolName, req.input, null);
  const line = diffs ? null : inputLine(req.toolName, req.input);
  const scope = scopeOf(req);
  return (
    <div className="permission-card" role="group" aria-label={`권한 요청 ${req.toolName}`}>
      <div className="permission-head"><span className="dot" aria-hidden="true" />권한 요청 <strong>{req.toolName}</strong></div>
      {/* Review I3: prompts from every session reach every tab — say which one this is (the folder; path and id in the tooltip). */}
      <div className="permission-scope muted" data-testid="permission-scope" title={scope.title}>{scope.text}</div>
      {req.title && <div className="permission-title">{req.title}</div>}
      {req.decisionReason && <div className="permission-reason muted">이유: {req.decisionReason}</div>}
      {req.blockedPath && <div className="permission-path muted">경로: {req.blockedPath}</div>}
      {diffs && <DiffList diffs={diffs} cwd={req.cwd} />}
      {line && <code className="permission-cmd" data-testid="permission-cmd">{line}</code>}
      {/* The raw input folds away whenever there is something readable above it (R2 P1-4: no JSON on the card's face). */}
      {diffs || line ? (
        <details className="permission-raw">
          <summary>자세히</summary>
          <pre>{raw}</pre>
        </details>
      ) : <pre>{raw}</pre>}
      <div className={pending ? 'permission-actions sending' : 'permission-actions'}>
        {/* defaultToNo: the card opens on 거부 so a stray Enter cannot approve. */}
        <button type="button" className="btn deny" autoFocus={req.defaultToNo} disabled={!!pending} data-chosen={pending === 'deny' || undefined} onClick={() => decide('deny')}>거부</button>
        {/* Review I4: only when an SDK suggestion can be kept for the session. What it covers (a whole Bash command can be
            long) is the tooltip; the card says it once, in the label (R2 P1-3: the line under it repeated the label). */}
        {req.allowSession && <button type="button" className="btn ghost session-allow" title={req.sessionLabel ?? undefined} disabled={!!pending} data-chosen={pending === 'session' || undefined} onClick={() => decide('session')}>이 세션 동안 허용</button>}
        <button type="button" className="btn primary" disabled={!!pending} data-chosen={pending === 'once' || undefined} onClick={() => decide('once')}>허용 1회</button>
        {/* The pressed one stays lit (data-chosen) while the others dim. 이 세션 동안 허용 says what it means instead of 보내는 중… (one status line, not two). */}
        {pending && pending !== 'session' && SENDING_NOTE}
      </div>
      {pending === 'session' && SESSION_NOTE}
    </div>
  );
}
