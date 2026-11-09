import { useEffect, useRef, useState } from 'react';
import { trapTab } from '../../components/Dialogs';
import { EnginePicker } from './Composer';
import { CtlLayer } from './Confirm';
import type { ControlsFeed } from './useControls';
import { ENGINE_LABEL, RISK_LABEL, routeText, type EngineId, type NextDraft, type Risk } from './types';

type Step = 'load' | 'edit' | 'confirm' | 'done';

/** The same words the server checks (next.ts risksOf) are judged there again; this only says it up front. */
const riskText = (r: Risk[]) => r.map((k) => RISK_LABEL[k]).join(', ');

/**
 * 다음 작업: the next brief, drafted by the server from a finished or blocked run's REPORT.md. The owner reads and edits
 * it, picks the engine, then confirms. A draft that asks for a merge, deploy, push, delete, restart or a trading
 * control is never started: confirming files it to 정하실 일 (the server decides on the text actually sent).
 */
export function NextTask({ feed, runId, onClose, onShowRuns }: { feed: ControlsFeed; runId: string; onClose: () => void; onShowRuns?: () => void }) {
  const st = feed.state;
  const [step, setStep] = useState<Step>('load');
  const [draft, setDraft] = useState<NextDraft | null>(null);
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [engine, setEngine] = useState<EngineId | null>(() => (st ? (st.engines.find((e) => e.id === st.suggested && e.available)?.id ?? st.engines.find((e) => e.available)?.id ?? null) : null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; sub: string; raw: string } | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let off = false;
    if (!feed.api.nextDraft) { setError('이 서버는 다음 작업 초안을 만들지 않아요'); setStep('edit'); return; }
    feed.api.nextDraft(runId).then(
      (d) => {
        if (off) return;
        setDraft(d); setTitle(d.title); setBrief(d.brief); setStep('edit');
        // the router's engine, when that engine is free (Codex → codex, the Claude models → claude)
        const want: EngineId | null = d.route ? (d.route.engine === 'codex' ? 'codex' : 'claude') : null;
        if (want && st?.engines.some((e) => e.id === want && e.available)) setEngine(want);
      },
      (e: unknown) => { if (off) return; setError(e instanceof Error ? e.message : '초안을 만들지 못했어요'); setStep('edit'); },
    );
    return () => { off = true; };
  }, [feed.api, runId]);
  useEffect(() => { if (step === 'edit') ref.current?.focus(); }, [step]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing && !busy) { e.preventDefault(); e.stopPropagation(); if (step === 'confirm') setStep('edit'); else onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onClose, step]);

  const risks = draft?.risks ?? [];
  const eng = st?.engines.find((e) => e.id === engine) ?? null;
  const route = draft?.route ?? null;
  // Claude runs on the router's model; a Codex verdict or another engine keeps the account default
  const model = engine === 'claude' && route && route.engine !== 'codex' ? route.engine : undefined;
  const engLabel = `${eng?.label ?? ''}${model ? ` · ${ENGINE_LABEL[model]}` : ''}`;
  const ready = !!draft && brief.trim().length > 0 && (risks.length > 0 || !!eng?.available);
  const send = async () => {
    if (!draft || !feed.api.next) return;
    setBusy(true); setError(null);
    try {
      const out = await feed.api.next({ of: draft.of, engine: engine ?? 'claude', title: title.trim() || draft.title, brief, cwd: draft.cwd ?? undefined, ...(model ? { model } : {}) });
      if ('queued' in out) setDone({ text: '정하실 일로 보냈어요', sub: `${riskText(out.risks)} 이(가) 들어 있어 바로 시작하지 않았어요. 승인함에서 정하세요.`, raw: out.queued });
      else setDone({ text: '다음 작업을 시작했어요', sub: '진행 상황은 실행 관리에서 볼 수 있어요.', raw: `${out.jobDir} · ${engLabel}${out.run.account ? ` ${out.run.account}` : ''}` });
      setStep('done');
      feed.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '보내지 못했어요');
      setStep('edit');
    } finally { setBusy(false); }
  };

  return (
    <CtlLayer>
      <div className="modal-backdrop ctl-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy && step !== 'confirm') onClose(); }}>
        <div className="modal ctl-modal ctl-composer ctl-next" role="dialog" aria-modal="true" aria-label="다음 작업" onKeyDown={trapTab} data-testid="next-task">
          <div className="ctl-composer-head">
            <h2>다음 작업</h2>
            {draft && <span className="ctl-muted ctl-ellip">{draft.from.length ? `REPORT의 ${draft.from.join(', ')}에서` : '보고서에 남은 항목 없음'}</span>}
            <button type="button" className="ctl-x" onClick={onClose} aria-label="닫기" disabled={busy}>×</button>
          </div>
          {step === 'load' ? <p className="ctl-muted" role="status">초안을 만드는 중…</p> : step === 'done' && done ? (
            <div className="ctl-done" role="status">
              <p className="ctl-done-h">{done.text}</p>
              <p className="ctl-muted">{done.sub}</p>
              <details className="ctl-run-more"><summary>자세히</summary><code>{done.raw}</code></details>
              <div className="ctl-actions">
                {onShowRuns && !risks.length && <button type="button" className="ctl-btn ghost" onClick={() => { onClose(); onShowRuns(); }}>실행 관리 보기</button>}
                <button type="button" className="ctl-btn solid" onClick={onClose}>닫기</button>
              </div>
            </div>
          ) : step === 'confirm' && draft ? (
            <div className="ctl-review" data-testid="next-confirm">
              <p className="ctl-review-q">{risks.length ? '정하실 일로 보낼까요?' : '이대로 시작할까요?'}</p>
              {risks.length > 0 && <p className="ctl-risk" role="note">{riskText(risks)}이(가) 들어 있어 실행하지 않고 승인함에 올립니다.</p>}
              <dl className="ctl-dl">
                <div><dt>제목</dt><dd>{title.trim() || draft.title}</dd></div>
                {route && <div><dt>라우터</dt><dd>{routeText(route)}</dd></div>}
                {!risks.length && <div><dt>엔진</dt><dd>{engLabel}</dd></div>}
                <div><dt>작업 폴더</dt><dd><code>{draft.cwd ?? '새 작업 폴더'}</code></dd></div>
                <div><dt>이어 받는 작업</dt><dd><code>{draft.of}</code></dd></div>
              </dl>
              <pre className="ctl-brief-preview">{brief}</pre>
              <div className="ctl-actions">
                <button type="button" className="ctl-btn ghost" onClick={() => setStep('edit')} disabled={busy}>고치기</button>
                <button type="button" className="ctl-btn solid" onClick={() => void send()} disabled={busy}>{busy ? '보내는 중…' : risks.length ? '승인함에 올리기' : '시작'}</button>
              </div>
            </div>
          ) : (
            <form className="ctl-form" onSubmit={(e) => { e.preventDefault(); if (ready) setStep('confirm'); }}>
              {draft?.empty && <p className="ctl-hint">보고서에 다음 단계나 남은 약점이 없어요. 할 일을 직접 적어 주세요.</p>}
              {route && (
                <p className="ctl-route" data-testid="next-route">
                  <span className="ctl-route-h">라우터</span> {routeText(route)}
                  <span className="ctl-route-why">{route.why}</span>
                </p>
              )}
              {risks.length > 0 && <p className="ctl-risk" role="note" data-testid="next-risk">{riskText(risks)}이(가) 들어 있어 시작하지 않고 정하실 일로 갑니다.</p>}
              <label className="ctl-field"><span>제목</span><input className="ctl-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} disabled={!draft} /></label>
              <label className="ctl-field"><span>브리프</span><textarea ref={ref} className="ctl-input ctl-textarea" value={brief} onChange={(e) => setBrief(e.target.value)} rows={10} maxLength={20000} disabled={!draft} /></label>
              {st && !risks.length && <EnginePicker engines={st.engines} value={engine} onChange={setEngine} name="next-engine" />}
              {error && <p className="ctl-err" role="alert">{error}</p>}
              <div className="ctl-actions">
                <button type="button" className="ctl-btn ghost" onClick={onClose}>취소</button>
                <button type="submit" className="ctl-btn solid" disabled={!ready}>{risks.length ? '승인함에 올리기 전 확인' : '시작 전 확인'}</button>
              </div>
            </form>
          )}
        </div>
      </div>
    </CtlLayer>
  );
}
