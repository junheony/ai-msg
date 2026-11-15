import { useEffect, useRef, useState } from 'react';
import { tr } from '../../locale';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { trapTab } from '../../components/Dialogs';
import { relTime } from '../time';
import { modeName } from './Approvals';
import { EnginePicker } from './Composer';
import { CtlConfirm, CtlLayer } from './Confirm';
import { absCwd, useCtl } from './context';
import type { EngineId, RunItem, RunPid, RunStepsView } from './types';

const ENGINE_LABEL: Record<string, string> = { claude: 'Claude', codex: 'Codex', hermes: 'Hermes' };
/** Three words a person needs: still going, finished, or it stopped without finishing (blocked, out of quota, no report). */
export type RunPhase = 'run' | 'end' | 'fail';
export const PHASE_LABEL: Record<RunPhase, string> = { run: '진행 중', end: '끝남', fail: '실패' };
export const phaseOf = (r: RunItem): RunPhase => (r.alive ? 'run' : r.limitHit || r.statusKind === 'blocked' || r.statusKind === 'none' ? 'fail' : 'end');

export function fmtElapsed(ms: number | null): string {
  if (ms === null || ms < 0) return '—';
  const m = Math.floor(ms / 60_000);
  if (m < 1) return '1분 미만';
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}시간 ${m % 60}분`;
  return `${Math.floor(h / 24)}일 ${h % 24}시간`;
}

const ADVISOR_NAME: Record<string, string> = { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet' };
/** 조언자 호출 한 줄: "3번 · Fable 3번" (실패가 있으면 "· 실패 1번"). */
export function advisorLine(a: NonNullable<RunItem['advisor']>): string {
  const by = Object.entries(a.byModel).map(([m, n]) => `${ADVISOR_NAME[m] ?? m} ${n}번`).join(' · ');
  return [`${a.calls}번`, by, a.failed ? `실패 ${a.failed}번` : ''].filter(Boolean).join(' · ');
}

/** The log tail (newest at the bottom, scrolled there) or REPORT.md rendered, in a sheet over the hub. */
export function RunViewer({ run, what, onClose }: { run: RunItem; what: 'log' | 'report'; onClose: () => void }) {
  const ctl = useCtl()!;
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const pre = useRef<HTMLPreElement>(null);
  // an activity line has no file to read: its detail is all there is
  const noFile = what === 'report' && !run.hasReport;
  const load = () => { if (noFile) return; ctl.feed.api.read(run.id, what).then((r) => { setText(r.text); setTruncated(!!r.truncated); setErr(null); }, (e: unknown) => setErr(e instanceof Error ? e.message : '읽지 못했어요')); };
  useEffect(load, [run.id, what]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (what === 'log' && pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [text, what]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <CtlLayer>
      <div className="modal-backdrop ctl-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={`modal ctl-modal ctl-viewer ${what}`} role="dialog" aria-modal="true" aria-label={`${run.title} ${what === 'log' ? '로그' : '보고서'}`} onKeyDown={trapTab} data-testid={`viewer-${what}`}>
          <div className="ctl-composer-head">
            <h2>{what === 'log' ? '로그 끝부분' : noFile ? '봇 기록' : 'REPORT.md'}</h2>
            <span className="ctl-muted ctl-ellip">{run.path}</span>
            {what === 'log' && <button type="button" className="ctl-btn ghost sm" onClick={load}>새로 읽기</button>}
            <button type="button" className="ctl-x" onClick={onClose} aria-label="닫기" autoFocus>×</button>
          </div>
          {what === 'report' && run.summary && <p className="ctl-summary" data-testid="viewer-summary">{run.summary}</p>}
          {noFile ? <p className="ctl-muted">{run.summary ? '봇이 남긴 기록이라 보고서 파일은 없어요.' : '보고서도, 봇이 남긴 설명도 없어요.'}</p> : err ? <p className="ctl-err">{err}</p> : text === null ? <p className="ctl-muted">읽는 중…</p> : what === 'log'
            ? <pre ref={pre} className="ctl-log">{truncated ? '… (앞부분 생략)\n' : ''}{text}</pre>
            : <div className="ctl-md"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>{text}</ReactMarkdown></div>}
        </div>
      </div>
    </CtlLayer>
  );
}


/** Plain time of a checkpoint: "오늘 14:05" / "11월 12일 14:05" (browser time zone). */
const stepTime = (iso: string, now: number): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return new Date(now).toDateString() === d.toDateString() ? `오늘 ${hm}` : `${d.getMonth() + 1}월 ${d.getDate()}일 ${hm}`;
};

/**
 * 진행 단계: the job's plan as a checklist, and the commits it made as steps. "이 단계로 되돌리기" (owner only, behind a
 * confirm) makes one new revert commit on the job's own branch and queues it for deploy — history is never rewritten, no
 * restart is forced. Not offered while the worker still runs.
 */
export function RunSteps({ run, now }: { run: RunItem; now: number }) {
  const ctl = useCtl()!;
  const api = ctl.feed.api;
  const [steps, setSteps] = useState<RunStepsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<number | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const load = () => { api.steps?.(run.id).then((s) => { setSteps(s); setErr(null); }, (e: unknown) => setErr(e instanceof Error ? e.message : '단계를 읽지 못했어요')); };
  useEffect(load, [run.id, run.alive]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!api.steps) return null;
  if (err) return <p className="ctl-err ctl-steps-note">{err}</p>;
  if (!steps) return <p className="ctl-muted ctl-steps-note">단계를 읽는 중…</p>;
  if (!steps.plan.length && !steps.checkpoints.length) return null;
  const last = steps.checkpoints[steps.checkpoints.length - 1]?.n ?? 0;
  const canRevert = !!api.revertStep && !run.alive && !run.locked;
  const done = steps.plan.filter((p) => p.done).length;
  return (
    <section className="ctl-steps" aria-label="진행 단계" data-testid="run-steps">
      {steps.plan.length > 0 && <>
        <h4 className="ctl-steps-h">계획 <span className="ctl-muted">{done}/{steps.plan.length} 끝남</span></h4>
        <ul className="ctl-plan">
          {steps.plan.map((p, i) => <li key={i} className={p.done ? 'done' : ''}><span className="ctl-tick" aria-hidden="true" /><span className="ctl-plan-t">{p.text}</span><span className="ctl-sr">{p.done ? ' (끝남)' : ' (남음)'}</span></li>)}
        </ul>
      </>}
      {steps.checkpoints.length > 0 && <>
        <h4 className="ctl-steps-h">저장된 단계 <span className="ctl-muted">{steps.checkpoints.length}개</span></h4>
        <ol className="ctl-cps">
          {steps.checkpoints.map((c) => (
            <li key={c.n} data-step={c.n}>
              <span className="ctl-cp-n">{c.n}단계</span>
              <span className="ctl-cp-t">{c.subject}</span>
              <span className="ctl-cp-at ctl-muted">{stepTime(c.at, now)}</span>
              {canRevert && !c.latest && <button type="button" className="ctl-btn ghost sm" onClick={() => setAsk(c.n)}>이 단계로 되돌리기</button>}
              {c.latest && <span className="ctl-muted ctl-cp-now">지금 여기</span>}
            </li>
          ))}
        </ol>
      </>}
      {said && <p className="ctl-steps-note" role="status">{said}</p>}
      {ask !== null && (
        <CtlConfirm title={`${ask}단계로 되돌릴까요?`} confirmLabel="되돌리기" tone="danger" onClose={() => setAsk(null)}
          onConfirm={async () => {
            const out = await api.revertStep!(run.id, ask);
            setSaid(`${ask}단계 이후 변경 ${out.undone}개를 취소하는 기록을 남겼어요.${out.queued ? ' 배포 대기열에 올렸어요.' : ''}`);
            load(); ctl.feed.refresh();
          }}>
          <p>{ask}단계 뒤에 쌓인 변경 {last - ask}개를 취소하는 <b>새 기록 한 개</b>를 만들어요.</p>
          <p className="ctl-muted">지난 기록은 지우지 않아요. 서버를 억지로 다시 켜지 않고, 배포 대기열에 올려 순서가 되면 한 번만 반영해요.</p>
        </CtlConfirm>
      )}
    </section>
  );
}

type Ask = { kind: 'stop'; run: RunItem; pid: RunPid } | { kind: 'rerun'; run: RunItem };

/**
 * One job as a person reads it: its title, 진행 중 / 끝남 / 실패, and how long. Folder, engine, ID, the raw status line
 * and the log / report / terminal / stop / rerun buttons wait under 자세히.
 */
function RunRow({ run, now, onView, onAsk }: { run: RunItem; now: number; onView: (w: 'log' | 'report') => void; onAsk: (a: Ask) => void }) {
  const ctl = useCtl()!;
  const [opened, setOpened] = useState(false);
  const home = ctl.feed.state?.home ?? '';
  const phase = phaseOf(run);
  const elapsed = run.alive && run.startedAt ? now - Date.parse(run.startedAt) : run.elapsedMs;
  const stoppable = run.pids.filter((p) => p.alive && p.stoppable);
  const cwd = run.cwd ?? run.path;
  const when = run.alive ? `${fmtElapsed(elapsed)}째` : `${relTime(run.endedAt ?? run.updatedAt, now)}${elapsed !== null && elapsed >= 0 ? ` · ${fmtElapsed(elapsed)} 걸림` : ''}`;
  return (
    <li className={`ctl-run ${phase}`} data-testid={`run-${run.id}`}>
      <div className="ctl-run-line">
        <b className="ctl-run-title" title={run.title}>{run.title}</b>
        <span className={`ctl-phase ${phase}`}>{PHASE_LABEL[phase]}</span>
      </div>
      <div className="ctl-run-when">{run.mode ? `${modeName(run.mode)} · ` : ''}{when}</div>
      <details className="ctl-run-more" onToggle={(e) => setOpened(e.currentTarget.open)}>
        <summary>자세히</summary>
        <dl className="ctl-dl">
          <div><dt>작업 폴더</dt><dd><code>{run.path}</code></dd></div>
          {run.cwd && run.cwd !== run.path && <div><dt>작업 위치</dt><dd><code>{run.cwd}</code></dd></div>}
          <div><dt>엔진</dt><dd>{run.engine ? ENGINE_LABEL[run.engine] : '—'}{run.account && run.engine === 'claude' ? ` ${run.account}` : ''}</dd></div>
          {run.advisor && <div><dt>조언</dt><dd>{advisorLine(run.advisor)}</dd></div>}
          <div><dt>보고</dt><dd>{run.status ?? (run.alive ? '아직 없음' : '보고 없음')}{run.limitHit ? ' · 한도 도달' : ''}</dd></div>
          <div><dt>ID</dt><dd><code>{run.id}</code>{run.pids.length > 0 && <> · PID {run.pids.map((p) => p.pid).join(', ')}</>}{run.launchedByMsg ? ' · MSG 가 시작' : ''}</dd></div>
        </dl>
        {opened && <RunSteps run={run} now={now} />}
        <div className="ctl-run-acts">
          {run.hasLog && <button type="button" className="ctl-btn ghost sm" onClick={() => onView('log')}>로그</button>}
          {run.hasReport && <button type="button" className="ctl-btn ghost sm" onClick={() => onView('report')}>보고서</button>}
          {ctl.openSession && run.sessionId && !run.locked && <button type="button" className="ctl-btn ghost sm" onClick={() => ctl.openSession!(run.sessionId!)} data-testid="run-continue">{tr('이어서 보기')}</button>}
          {ctl.openTerminal && !run.locked && <button type="button" className="ctl-btn ghost sm" onClick={() => ctl.openTerminal!(absCwd(home, cwd))}>터미널</button>}
          {run.locked ? <span className="ctl-lock-tag" title={run.locked}>{ctl.feed.state?.lockedLabel}</span> : <>
            {stoppable.map((p) => <button key={p.pid} type="button" className="ctl-btn ghost sm danger-text" onClick={() => onAsk({ kind: 'stop', run, pid: p })}>중지{stoppable.length > 1 ? ` ${p.pid}` : ''}</button>)}
            {!run.alive && <button type="button" className="ctl-btn ghost sm" onClick={() => onAsk({ kind: 'rerun', run })}>다시 실행</button>}
          </>}
        </div>
      </details>
    </li>
  );
}

function RerunConfirm({ run, onClose }: { run: RunItem; onClose: () => void }) {
  const ctl = useCtl()!;
  const st = ctl.feed.state!;
  const first = (id: string | null) => st.engines.find((e) => e.id === id && e.available)?.id ?? null;
  const [engine, setEngine] = useState<EngineId | null>(() => first(run.engine) ?? first(st.suggested) ?? st.engines.find((e) => e.available)?.id ?? null);
  return (
    <CtlConfirm title="같은 브리프로 다시 실행할까요?" confirmLabel="다시 실행" disabled={!engine} onClose={onClose}
      onConfirm={async () => { await ctl.feed.api.rerun(run.id, engine!); ctl.feed.refresh(); }}>
      <p><b>{run.title}</b></p>
      <p className="ctl-muted">새 작업 폴더를 만들고 BRIEF.md 를 그대로 옮겨 실행해요. 원래 폴더는 그대로 둡니다.</p>
      <EnginePicker engines={st.engines} value={engine} onChange={setEngine} name="rerun-engine" />
    </CtlConfirm>
  );
}

const RECENT = 12;

/**
 * 실행 관리, kept out of every page: a sheet opened only from 다음 작업's "실행 관리 보기", closed by default. Running
 * jobs first, then the latest finished ones; the rest on request. Stop (SIGTERM, verified PIDs only) and rerun sit
 * behind each job's 자세히 and a confirm.
 */
export function RunsDrawer({ now, onClose }: { now: number; onClose: () => void }) {
  const ctl = useCtl();
  const [view, setView] = useState<{ run: RunItem; what: 'log' | 'report' } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [all, setAll] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const layered = !!(view || ask);
  // The app's top bar stacks above the hub's dialog layer: the sheet starts under it so its head stays in view.
  const [top] = useState(() => Math.max(0, Math.round(document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0)));
  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => {
    if (layered) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [layered, onClose]);
  if (!ctl) return null;
  const runs = ctl.feed.runs ?? [];
  const going = runs.filter((r) => r.alive);
  const ended = runs.filter((r) => !r.alive);
  const shown = all ? ended : ended.slice(0, RECENT);
  const failed = ended.filter((r) => phaseOf(r) === 'fail').length;
  const row = (r: RunItem) => <RunRow key={r.id} run={r} now={now} onView={(what) => setView({ run: r, what })} onAsk={setAsk} />;
  return (
    <CtlLayer>
      <div className="modal-backdrop ctl-backdrop ctl-drawer-back" style={{ paddingTop: top }} onMouseDown={(e) => { if (e.target === e.currentTarget && !layered) onClose(); }}>
        <div className="modal ctl-modal ctl-drawer" role="dialog" aria-modal="true" aria-label="실행 관리" onKeyDown={trapTab} data-testid="runs-drawer">
          <div className="ctl-composer-head">
            <h2>실행 관리</h2>
            <span className="ctl-muted">{going.length ? `${going.length}개 진행 중` : '진행 중인 작업 없음'}{failed ? ` · 실패 ${failed}` : ''}</span>
            <button ref={closeRef} type="button" className="ctl-x" onClick={onClose} aria-label="닫기">×</button>
          </div>
          {!ctl.feed.runs ? <p className="ctl-muted">불러오는 중…</p> : runs.length === 0 ? <p className="ctl-empty">아직 맡긴 작업이 없어요. 개요의 추천 다음 작업에서 시작하세요.</p> : <>
            {going.length > 0 && <section className="ctl-run-group" aria-label="진행 중"><h3>진행 중</h3><ul className="ctl-run-list">{going.map(row)}</ul></section>}
            {ended.length > 0 && <section className="ctl-run-group" aria-label="지난 작업"><h3>지난 작업</h3><ul className="ctl-run-list">{shown.map(row)}</ul>
              {ended.length > shown.length && <button type="button" className="ctl-more" onClick={() => setAll(true)}>이전 작업도 보기</button>}
            </section>}
          </>}
        </div>
      </div>
      {view && <RunViewer run={view.run} what={view.what} onClose={() => setView(null)} />}
      {ask?.kind === 'stop' && (
        <CtlConfirm title="이 작업을 중지할까요?" confirmLabel="SIGTERM 보내기" tone="danger" onClose={() => setAsk(null)}
          onConfirm={async () => { await ctl.feed.api.stop(ask.run.id, ask.pid.pid); ctl.feed.refresh(); }}>
          <p><b>{ask.run.title}</b></p>
          <p className="ctl-muted">PID {ask.pid.pid} ({ask.pid.source === 'msg' ? 'MSG 가 시작한 프로세스' : `${ask.pid.file} 에 기록된 프로세스`}) 에 SIGTERM 만 보냅니다. 강제 종료는 하지 않아요.</p>
        </CtlConfirm>
      )}
      {ask?.kind === 'rerun' && <RerunConfirm run={ask.run} onClose={() => setAsk(null)} />}
    </CtlLayer>
  );
}
