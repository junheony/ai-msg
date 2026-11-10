import { createContext, useContext, useState, type ReactNode } from 'react';
import type { PipeView, TabRec, TabTimelineItem } from '../../../server/hub/controls/tabnext.types';
import { CtlConfirm } from './Confirm';
import { useCtl } from './context';
import { RunViewer } from './Runs';
import { TabRunButton, TabRunState, useTab } from './TabButtons';
import type { RunItem } from './types';
import './tabnext.css';

/**
 * 탭 맨 위 (owner 2026-11-10 23:18): 지금 상태 한 줄, 다음 할 일 1~3장 [실행 · 다른 걸로 · 보류], 루프가 알아서 하는 일,
 * 루프가 최근 한 일 (7일: 무엇을 했고 점수가 어떻게 변했나). Every page renders <TabTop/> right under its header;
 * HubView says which tab (none on the 개요, 리서치, Trading room).
 */
const TopCtx = createContext<{ mode: string; now: number } | null>(null);
export function TabTopProvider({ value, children }: { value: { mode: string; now: number } | null; children: ReactNode }) {
  return <TopCtx.Provider value={value}>{children}</TopCtx.Provider>;
}
export function TabTop() {
  const v = useContext(TopCtx);
  return v ? <TabNext mode={v.mode} now={v.now} /> : null;
}

const KIND_WORD: Record<TabTimelineItem['kind'], string> = { launched: '시작', graded: '채점', 'sent-back': '돌려보냄', repair: '수리', owner: '오너' };
const LOCK_WORD = 'QUANT 채팅에서 승인';

export const kst = (iso: string): string => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
const errText = (e: unknown, plain = '보내지 못했어요') => (e instanceof Error && /[가-힣]/.test(e.message) ? e.message : plain);

function RecCard({ mode, rec, n, locked, onDone }: { mode: string; rec: TabRec; n: number; locked: boolean; onDone: () => void }) {
  const ctl = useCtl()!;
  const api = ctl.feed.api;
  const [ask, setAsk] = useState(false);
  const [said, setSaid] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const [busy, setBusy] = useState(false);
  const quiet = async (action: 'other' | 'hold') => {
    setBusy(true);
    try { const out = await api.tabAct!({ mode, id: rec.id, action }); setSaid({ text: out.say, tone: 'ok' }); onDone(); } catch (e) { setSaid({ text: errText(e), tone: 'bad' }); } finally { setBusy(false); }
  };
  const owner = rec.lane === 'owner';
  return (
    <li className="tn-rec" data-rec={rec.id} data-lane={rec.lane}>
      <span className="tn-n" aria-hidden="true">{n}</span>
      <div className="tn-body">
        <p className="tn-title">{rec.title}</p>
        <p className="tn-why">{rec.why}{rec.eta && <span className="tn-eta"> · 예상 {rec.eta}</span>}{owner && <span className="tn-own"> · 오너 결정 필요</span>}</p>
        <span className="cb-row">
          {locked
            ? <span className="tn-lock">{LOCK_WORD}</span>
            : <button type="button" className="cb-btn solid" data-tab-act="run" disabled={busy} onClick={() => setAsk(true)}>{owner ? '정하실 일로 올리기' : '실행'}</button>}
          <button type="button" className="cb-btn" data-tab-act="other" disabled={busy} onClick={() => void quiet('other')}>다른 걸로</button>
          <button type="button" className="cb-btn" data-tab-act="hold" disabled={busy} onClick={() => void quiet('hold')}>보류</button>
          <TabRunState mode={mode} itemKey={rec.id} />
        </span>
        {said && <span className={`cb-said ${said.tone}`} role="status">{said.text}</span>}
      </div>
      {ask && (
        <CtlConfirm title={`${owner ? '정하실 일로 올리기' : '실행'}: ${rec.title}`.slice(0, 90)} confirmLabel={owner ? '올리기' : '시작'} onClose={() => setAsk(false)} onConfirm={async () => {
          // 실패는 확인 창 안 한 줄로만 (서버의 영어 기술 문구는 보이지 않게, 카드에 같은 말을 또 띄우지 않음)
          try { const out = await api.tabAct!({ mode, id: rec.id, action: 'run' }); setSaid({ text: out.say, tone: 'ok' }); onDone(); ctl.feed.refresh(); } catch (e) { throw new Error(errText(e, '시작하지 못했어요. 잠시 뒤 다시 눌러 주세요.')); }
        }}>
          <p>{owner ? '오너가 정해야 하는 일이라 승인함에 올려요. 승인하면 그때 작업이 시작돼요.' : '지시서를 자동으로 써서 에이전트가 바로 시작해요. 끝나면 이 카드에서 결과를 볼 수 있어요.'}</p>
          <p className="ctl-muted">왜: {rec.why}</p>
          <p className="ctl-muted">합치기·배포·삭제·키·실거래는 시작하지 않고 정하실 일로 올려요.</p>
        </CtlConfirm>
      )}
    </li>
  );
}

function Timeline({ items, score }: { items: TabTimelineItem[]; score: { last: number | null; delta: number | null; runs: number } | null }) {
  const ctl = useCtl();
  const [all, setAll] = useState(false);
  const [report, setReport] = useState<RunItem | null>(null);
  const shown = all ? items : items.slice(0, 4);
  const runOf = (id: string | null | undefined) => (id ? ctl?.feed.runs?.find((r) => r.id === id) ?? null : null);
  return (
    <div className="tn-tl" data-testid="tab-timeline">
      <p className="tn-h">
        루프가 최근 한 일 <span className="tn-sub">7일 · {items.length}건</span>
        {score && score.last !== null && <span className="tn-score" data-score={score.last}>최근 점수 {score.last}{score.delta !== null && <b className={score.delta >= 0 ? 'up' : 'down'}> {signed(score.delta)}</b>}<span className="tn-sub"> · 채점 {score.runs}회</span></span>}
      </p>
      {items.length === 0
        ? <p className="tn-empty">지난 7일 동안 루프가 이 탭에서 한 일이 없어요. [실행]을 누르면 여기에 기록돼요.</p>
        : (
          <ol className="tn-tl-list">
            {shown.map((t, i) => {
              const run = runOf(t.runId);
              return (
                <li key={`${t.at}-${i}`} className={`tn-tl-row k-${t.kind}`}>
                  <span className="tn-when">{kst(t.at)}</span>
                  <span className="tn-kind">{KIND_WORD[t.kind]}</span>
                  <span className="tn-text" title={t.text}>{t.text}</span>
                  <span className="tn-end">
                    {typeof t.score === 'number' && <span className={`tn-pt ${t.pass ? 'ok' : 'bad'}`}>{t.score}점{typeof t.delta === 'number' && ` (${signed(t.delta)})`}</span>}
                    {run?.hasReport && <button type="button" className="ov-link" onClick={() => setReport(run)}>결과</button>}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      {items.length > 4 && <button type="button" className="cb-btn more" onClick={() => setAll((a) => !a)}>{all ? '접기' : `나머지 ${items.length - 4}건 보기`}</button>}
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </div>
  );
}

const STAGE_TONE: Record<PipeView['stages'][number]['status'], string> = { 자동: 'ok', 반자동: 'semi', 수동: 'manual', 멈춤: 'bad' };

/**
 * 콘텐츠 탭 자동화율 (owner 2026-11-11 02:02 "완전 자동화로 벌써 다 가능한거 아냐?"): one line under 지금 상태 —
 * 자동화율 N% · 막힌 단계 · 다음 할 일 [실행] — and the stage table folded under it (단계 · 자동/반자동/수동/멈춤 ·
 * 마지막 성공 · 사람 손이 남은 이유). Stages come from ~/wiki/pipelines.json (pipeline.ts).
 */
export function PipeLine({ mode, pipe }: { mode: string; pipe: PipeView }) {
  const auto = pipe.stages.filter((s) => s.status === '자동').length;
  return (
    <div className="tn-pipe" data-testid="tab-pipe" data-rate={pipe.rate}>
      <p className="tn-pipe-line">
        <b className="tn-rate" data-tone={pipe.rate >= 80 ? 'ok' : pipe.rate >= 50 ? 'semi' : 'bad'}>자동화율 {pipe.rate}%</b>
        <span className="tn-sub">{pipe.stages.length}단계 중 자동 {auto}</span>
        {pipe.blocked
          ? <span>막힌 단계 <b className={`tn-st ${STAGE_TONE[pipe.blocked.status]}`}>{pipe.blocked.label} · {pipe.blocked.status}</b></span>
          : <span>막힌 단계 없음</span>}
        {pipe.next && (
          <span className="tn-pipe-next">
            다음 할 일: {pipe.next.title}{pipe.next.owner && <span className="tn-own"> · 오너 로그인·계정이 걸리면 정하실 일로 올려요</span>}
            <TabRunButton mode={mode} itemKey={pipe.next.key} title={pipe.next.title} why={pipe.next.why} brief={pipe.next.brief} />
          </span>
        )}
      </p>
      <details className="tn-stages">
        <summary>단계표 보기{pipe.note ? <span className="tn-sub"> · {pipe.note}</span> : null}</summary>
        <ol>
          {pipe.stages.map((st) => (
            <li key={st.key} className="tn-stage" data-status={st.status}>
              <span className="tn-stage-name">{st.label}</span>
              <b className={`tn-st ${STAGE_TONE[st.status]}`}>{st.status}</b>
              <span className="tn-when">{st.last ? `마지막 성공 ${kst(st.last)}` : '기록 없음'}</span>
              <span className="tn-stage-why">{st.status === '자동' ? (st.trigger ?? '') : (st.human ?? st.trigger ?? '')}</span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

export function TabNext({ mode }: { mode: string; now: number }) {
  const ctl = useCtl();
  const { view, error, refresh } = useTab(mode);
  if (!ctl?.feed.api.tab) return null;
  if (!view) return <section className="tn" data-testid="tab-next" aria-busy="true"><p className="tn-now">{error ? `다음 할 일을 불러오지 못했어요 · ${error}` : '다음 할 일을 고르는 중…'}</p></section>;
  return (
    <section className="tn" data-testid="tab-next" data-mode={mode} aria-label="다음 할 일">
      <p className="tn-now"><b>지금 상태</b>{view.now}</p>
      {view.pipe && <PipeLine mode={mode} pipe={view.pipe} />}
      <div className="tn-recs">
        <p className="tn-h">다음 할 일 <span className="tn-sub">{view.by === 'model' ? '목표와 지금 상태로 고름' : '목표 파일과 경보에서 고름'}</span></p>
        {view.recs.length === 0
          ? <p className="tn-empty">지금 추천할 일이 없어요. 목표 파일의 열린 항목이 다 끝났거나 보류했어요.</p>
          : <ol className="tn-list">{view.recs.map((r, i) => <RecCard key={r.id} mode={mode} rec={r} n={i + 1} locked={view.locked} onDone={refresh} />)}</ol>}
        {/* 스테이블은 체크리스트가 같은 항목을 '루프가 알아서 진행'으로 보여 준다 — 두 번 금지 */}
        {view.auto.length > 0 && mode !== 'stable' && (
          <details className="tn-auto">
            <summary>루프가 알아서 할 일 {view.auto.length}개</summary>
            <ul>{view.auto.map((r) => <li key={r.id}>{r.title} <span className="tn-sub">· 예상 {r.eta}</span></li>)}</ul>
          </details>
        )}
      </div>
      <Timeline items={view.timeline} score={view.score} />
    </section>
  );
}
