import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { quantText } from '../quantText';
import { Ic } from '../HudParts';
import '../hud.css';
import { haeyo } from '../../../shared/haeyo';
import type { PipeView, TabRec, TabTimelineItem } from '../../../server/hub/controls/tabnext.types';
import { CtlConfirm } from './Confirm';
import { HEAD_CHIP_MODES } from '../HeadChip';
import { useCtl } from './context';
import { RunViewer } from './Runs';
import { TabRunButton, TabRunState, useTab } from './TabButtons';
import type { RunItem } from './types';
import { TabFocus, type TabFocusFacts } from './TabFocus';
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
/** 영상·게임·블로그·AI 아티스트 (탭 개편 1차 11-15): 결론 한 줄 → 핵심 숫자 → 지금 할 일 1개 → 나머지 접힘 (TabFocus). */
export const FOCUS_MODES: ReadonlySet<string> = new Set(['video', 'game', 'blog', 'artist']);
/** 공통 블록이 TabFocus 인 탭: 위 넷 + X·Telegram(yapping)·스테이블 (재채점 P0-2/3 11-15) · 라이브 프로덕트 (11-21). 이들은 결론 줄을 페이지가 직접 그린다. */
const TOP_FOCUS_MODES: ReadonlySet<string> = new Set([...FOCUS_MODES, 'yapping', 'stable', 'products']);
export function TabTop({ focus }: { focus?: TabFocusFacts } = {}) {
  const v = useContext(TopCtx);
  // 조작이 없는 화면(손님·읽기 전용)에도 페이지가 맡긴 고정 카드(예: 스테이블 정하실 일, 텔레그램 포워딩)는 그대로 보인다
  if (!v) return <>{focus?.pin ?? null}{focus?.side ?? null}{focus?.after ?? null}</>;
  return TOP_FOCUS_MODES.has(v.mode) ? <TabFocus mode={v.mode} facts={focus ?? { say: null }} /> : <TabNext mode={v.mode} now={v.now} />;
}

export const KIND_WORD: Record<TabTimelineItem['kind'], string> = { launched: '시작', graded: '채점', 'sent-back': '돌려보냄', repair: '수리', owner: '오너' };
const LOCK_WORD = 'QUANT 채팅에서 승인';

export const kst = (iso: string): string => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
const errText = (e: unknown, plain = '보내지 못했어요') => (e instanceof Error && /[가-힣]/.test(e.message) ? e.message : plain);

/** QUANT (owner 11-15): pinned = the one card under the hero (big primary button); row = a plain line inside the 다음 할 일 fold. */
type RecVariant = 'card' | 'pinned' | 'row';
export function RecCard({ mode, rec, n, locked, onDone, variant = 'card' }: { mode: string; rec: TabRec; n: number; locked: boolean; onDone: () => void; variant?: RecVariant }) {
  const ctl = useCtl()!;
  const api = ctl.feed.api;
  const [ask, setAsk] = useState(false);
  const [said, setSaid] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState(false);
  const quiet = async (action: 'other' | 'hold') => {
    setBusy(true);
    try { const out = await api.tabAct!({ mode, id: rec.id, action }); setSaid({ text: out.say, tone: 'ok' }); onDone(); } catch (e) { setSaid({ text: errText(e), tone: 'bad' }); } finally { setBusy(false); }
  };
  const owner = rec.lane === 'owner';
  // QUANT 고정 카드의 주 버튼 이름 (오너 11-15): 「실행」 대신 「방향 정하기」. 이름만 다르고 하는 일(확인 창 → 작업 시작)은 같다.
  const runWord = mode === 'quant' && variant === 'pinned' ? '방향 정하기' : '실행';
  return (
    <li className={`tn-rec${variant === 'card' ? '' : ` tn-rec-${variant}`}`} data-rec={rec.id} data-lane={rec.lane}>
      {variant === 'card' && <span className="tn-n" aria-hidden="true">{n}</span>}
      <div className="tn-body">
        {variant === 'pinned' && (
          <p className="qn-tags" data-testid="qn-tags">
            {rec.eta && <span className="qn-tag">예상 {rec.eta}</span>}
          </p>
        )}
        {variant === 'pinned'
          ? <div className="qn-trow"><p className="tn-title">{rec.title}</p><button type="button" className="qn-info" aria-expanded={why} aria-label="설명 보기" title="설명 보기" onClick={() => setWhy((v) => !v)}><Ic n="info" size={16} /></button></div>
          : <p className="tn-title">{rec.title}</p>}
        {variant === 'pinned' ? (why && <p className="qn-whytxt" data-testid="tn-why">{haeyo(rec.why)}{owner && ' · 오너 결정 필요'}</p>) : <p className="tn-why">{haeyo(rec.why)}{variant === 'card' && rec.eta && <span className="tn-eta"> · 예상 {rec.eta}</span>}{owner && <span className="tn-own"> · 오너 결정 필요</span>}</p>}
        {variant === 'row' && rec.eta && <p className="tn-eta-l">예상 {rec.eta}</p>}
        <span className="cb-row">
          {locked
            ? <span className="tn-lock">{LOCK_WORD}</span>
            : <button type="button" className={variant === 'pinned' ? 'cb-btn solid primary' : variant === 'row' ? 'cb-btn ghost' : 'cb-btn solid'} data-tab-act="run" disabled={busy} onClick={() => setAsk(true)}>{owner ? '정하실 일로 올리기' : runWord}</button>}
          <button type="button" className={variant === 'card' ? 'cb-btn' : variant === 'row' ? 'cb-btn link' : 'cb-btn ghost'} data-tab-act="other" disabled={busy} onClick={() => void quiet('other')}>다른 걸로</button>
          <button type="button" className={variant === 'card' ? 'cb-btn' : variant === 'pinned' ? 'cb-btn ghost' : 'cb-btn link'} data-tab-act="hold" disabled={busy} onClick={() => void quiet('hold')}>보류</button>
          <TabRunState mode={mode} itemKey={rec.id} />
        </span>
        {said && <span className={`cb-said ${said.tone}`} role="status">{said.text}</span>}
      </div>
      {ask && (
        <CtlConfirm title={`${owner ? '정하실 일로 올리기' : runWord}: ${rec.title}`.slice(0, 90)} confirmLabel={owner ? '올리기' : '시작'} onClose={() => setAsk(false)} onConfirm={async () => {
          // 실패는 확인 창 안 한 줄로만 (서버의 영어 기술 문구는 보이지 않게, 카드에 같은 말을 또 띄우지 않음)
          try { const out = await api.tabAct!({ mode, id: rec.id, action: 'run' }); setSaid({ text: out.say, tone: 'ok' }); onDone(); ctl.feed.refresh(); } catch (e) { throw new Error(errText(e, '시작하지 못했어요. 잠시 뒤 다시 눌러 주세요.')); }
        }}>
          <p>{owner ? '오너가 정해야 하는 일이라 승인함에 올려요. 승인하면 그때 작업이 시작돼요.' : '지시서를 자동으로 써서 에이전트가 바로 시작해요. 끝나면 이 카드에서 결과를 볼 수 있어요.'}</p>
          <p className="ctl-muted">왜: {haeyo(rec.why)}</p>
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
              return <TimelineRow key={`${t.at}-${i}`} item={t} at={t.at} onReport={run?.hasReport ? () => setReport(run) : null} />;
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
export function PipeLine({ mode, pipe, quiet = false }: { mode: string; pipe: PipeView; quiet?: boolean }) {
  const auto = pipe.stages.filter((s) => s.status === '자동').length;
  return (
    <div className="tn-pipe" data-testid="tab-pipe" data-rate={pipe.rate}>
      <p className="tn-pipe-line">
        <b className="tn-rate" data-tone={quiet ? 'quiet' : pipe.rate >= 80 ? 'ok' : pipe.rate >= 50 ? 'semi' : 'bad'}>자동화율 {pipe.rate}%</b>
        <span className="tn-sub">{pipe.stages.length}단계 중 자동 {auto}</span>
        {pipe.blocked
          ? <span>막힌 단계 <b className={`tn-st ${STAGE_TONE[pipe.blocked.status]}`}>{pipe.blocked.label} · {pipe.blocked.status}</b></span>
          : <span>막힌 단계 없음</span>}
        {pipe.next && (
          <span className="tn-pipe-next">
            다음 할 일: {pipe.next.title}{pipe.next.owner && <span className="tn-own"> · 오너 로그인·계정이 걸리면 정하실 일로 올려요</span>}
            <TabRunButton mode={mode} itemKey={pipe.next.key} title={pipe.next.title} why={pipe.next.why} brief={pipe.next.brief} solid={!quiet} />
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
  // 실패는 결론보다 작은 한 줄로, 서버가 준 영어 원문(예: not in preview)은 빼고 (ALL-TABS X P0-2)
  // 못 읽음은 머리 오른쪽 칩 하나가 맡는다 (r11) — 본문에 오류 패널을 또 세우지 않는다
  if (!view && error && HEAD_CHIP_MODES.has(mode)) return null;
  if (!view) return <section className="tn" data-testid="tab-next" aria-busy="true" data-err={error ? '' : undefined}><p className="tn-now">{error ? (/[가-힣]/.test(error) ? `다음 할 일을 불러오지 못했어요 · ${error}` : '다음 할 일을 불러오지 못했어요') : '다음 할 일을 고르는 중…'}</p></section>;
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

/** 「…정해 주세요」 · 「오너가 정한다」: 모델이 lane 을 go 로 써도 오너가 고를 일이다 (오너 11-15: 3번 카드가 다른 카드와 똑같아 보임). */
export const OWNER_DECISION_RE = /정해\s*주세요|오너가\s*정(?:한다|해야|할)|오너\s*결정|골라\s*(?:주세요|달라)/;
export const isOwnerDecision = (r: TabRec): boolean => r.lane === 'owner' || OWNER_DECISION_RE.test(`${r.title} ${r.why}`);

/** QUANT 맨 위 고정 카드 하나: 오너 결정이 있으면 그것, 없으면 첫 추천. 나머지는 접힌 줄로. */
export function splitRecs(recs: TabRec[]): { pinned: TabRec | null; decide: boolean; rest: TabRec[] } {
  const d = recs.find(isOwnerDecision) ?? null;
  const pinned = d ?? recs[0] ?? null;
  return { pinned, decide: !!d, rest: recs.filter((r) => r !== pinned) };
}

/**
 * 루프 기록 한 줄 (영상·게임 등 접힘, QUANT 접힘, 다른 탭 맨 위 공용 — 2026-11-19 오너 "몇번째임?"): 시각 · 종류는 고정 폭,
 * 본문은 남는 폭을 다 쓰고 2줄에서 말줄임 — 넘칠 때만 [더 보기]로 펼침 —, 점수 · 결과는 오른쪽 끝. 좁은 칸(520px 미만)에서는
 * 본문이 아래 줄로 내려가 칸 전체를 쓴다 (tabnext.css). 한 줄 묶음(group)이면 몇 번 · 언제부터 언제까지를 본문 뒤에.
 */
export function TimelineRow({ item, at, group, onReport }: { item?: TabTimelineItem; at?: string; group?: TimelineGroup; onReport?: (() => void) | null }) {
  const t = group ? group.latest : item!;
  const when = group ? group.last : at ?? t.at;
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const text = group ? group.text : t.text;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setLong(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  const toggle = () => setOpen((o) => !o);
  return (
    <li className={`tn-tl-row k-${t.kind}${open ? ' open' : ''}${long || open ? ' long' : ''}`}>
      <span className="tn-when">{kst(when)}</span>
      <span className="tn-kind">{KIND_WORD[t.kind]}</span>
      <div className="tn-tl-body">
        <span ref={ref} className="tn-text" onClick={long || open ? toggle : undefined}>
          {text}{group && group.n > 1 && <span className="tn-sub"> · {group.n}회 ({day(group.first)}~{day(group.last)})</span>}
        </span>
        {(long || open) && <button type="button" className="tn-more" aria-expanded={open} onClick={toggle}>{open ? '접기' : '더 보기'}</button>}
      </div>
      <span className="tn-end">
        {typeof t.score === 'number' && <span className={`tn-pt ${t.pass ? 'ok' : 'bad'}`}>{t.score}점{typeof t.delta === 'number' && ` (${signed(t.delta)})`}</span>}
        {onReport && <button type="button" className="ov-link" onClick={onReport}>결과</button>}
      </span>
    </li>
  );
}

/** 같은 일(종류 + 문구)을 한 줄로: 「목표 점검 시작」 5번이면 5회 · 처음~마지막. items 는 최신순, 결과도 최신순. */
export interface TimelineGroup { kind: TabTimelineItem['kind']; text: string; n: number; first: string; last: string; latest: TabTimelineItem }
export function groupTimeline(items: TabTimelineItem[]): TimelineGroup[] {
  const by = new Map<string, TimelineGroup>();
  for (const t of items) {
    const k = `${t.kind}\u0000${t.text}`;
    const g = by.get(k);
    if (!g) by.set(k, { kind: t.kind, text: t.text, n: 1, first: t.at, last: t.at, latest: t });
    else { g.n++; if (t.at < g.first) g.first = t.at; if (t.at > g.last) { g.last = t.at; g.latest = t; } }
  }
  return [...by.values()].sort((a, b) => (a.last < b.last ? 1 : -1));
}
/** 결과가 있는 줄: 채점 · 돌려보냄 · 수리 · 오너 결정, 또는 점수가 붙은 것. 그냥 「시작」은 결과가 아니다. */
export const isResult = (t: TabTimelineItem): boolean => t.kind !== 'launched' || typeof t.score === 'number';
const day = (iso: string) => kst(iso).split(' ')[0]!;

/**
 * QUANT 의 탭 맨 위 (오너 11-15): 실계좌 머리 바로 아래 「정하실 일」(또는 첫 추천) 한 장 — 큰 실행 버튼 —,
 * 그 밑에 between(승인함 한 줄), 다른 추천 · 루프가 알아서 할 일은 한 번 접힌 「다음 할 일」 안에 줄로.
 * 「지금 상태」 줄은 헤더의 상태 표시와 같은 말이라 쓰지 않는다. 루프 기록은 아래쪽 QuantLoopLog 로.
 */
export const QN_SLOW_MS = 15_000;

export function QuantNext({ mode, between, readOnly = false }: { mode: string; between?: ReactNode; readOnly?: boolean }) {
  const ctl = useCtl();
  const { view, error, refresh } = useTab(mode);
  // 서버가 늦으면 「고르는 중…」에 멈춰 보이지 않게: 15초가 지나면 늦다고 말하고 다시 부를 버튼을 준다 (2026-11-16 라이브: 1분 넘게 멈춤).
  const [slow, setSlow] = useState(false);
  useEffect(() => { if (view) { setSlow(false); return undefined; } const t = setTimeout(() => setSlow(true), QN_SLOW_MS); return () => clearTimeout(t); }, [view]);
  if (!ctl?.feed.api.tab) return <>{between}</>;
  if (!view) return <><section className="qn" data-testid="tab-next" aria-busy={!error && !slow}><p className="qn-wait">{error ? `다음 할 일을 불러오지 못했어요 · ${readOnly ? '확인 불가' : error}` : slow ? '다음 할 일을 불러오는 데 오래 걸리고 있어요.' : '다음 할 일을 고르는 중…'}{(error || slow) && <> <button type="button" className="qn-retry" onClick={refresh} data-testid="qn-retry">다시 불러오기</button></>}</p></section>{between}</>;
  if (readOnly) return <section className="qn" data-testid="tab-next" aria-label="다음 할 일">
    {view.recs.length + view.auto.length === 0 ? <p className="qn-wait">지금 확인할 다음 일이 없어요.</p> : <ul className="qo-readonly-list">
      {view.recs.map((r) => <li key={r.id}><span>{quantText(r.title)}</span>{r.why && <details><summary>설명</summary><p>{quantText(r.why)}</p></details>}</li>)}
      {view.auto.map((r) => <li key={r.id}>{quantText(r.title)}</li>)}
    </ul>}
  </section>;
  const { pinned, decide, rest } = splitRecs(view.recs);
  const more = rest.length + view.auto.length;
  return (
    <>
      <section className="qn" data-testid="tab-next" data-mode={mode} aria-label={decide ? '정하실 일' : '다음 할 일'}>
        {pinned
          ? (
            <div className={`qn-pin${decide ? ' decide' : ''}`} data-testid={decide ? 'owner-decision' : 'next-pinned'}>
              <p className="qn-k">{decide ? '정하실 일' : '다음 할 일'}</p>
              <ol className="tn-list"><RecCard mode={mode} rec={pinned} n={1} locked={view.locked} onDone={refresh} variant="pinned" /></ol>
            </div>
          )
          : <p className="qn-wait">지금 정하실 일도, 추천할 일도 없어요.</p>}
      </section>
      {between}
      {more > 0 && (
        <details className="qn-more" data-testid="next-more">
          <summary>{rest.length > 0 ? <>그 다음 <span className="qn-cnt">{rest.length}건</span></> : <>루프가 알아서 할 일 <span className="qn-cnt">{view.auto.length}개</span></>}{rest.length > 0 && view.auto.length > 0 && <span className="tn-sub"> · 루프가 알아서 할 일 {view.auto.length}개</span>}</summary>
          {rest.length > 0 && <ol className="tn-list qn-rows">{rest.map((r, i) => <RecCard key={r.id} mode={mode} rec={r} n={i + 2} locked={view.locked} onDone={refresh} variant="row" />)}</ol>}
          {view.auto.length > 0 && (
            <ul className="qn-auto">{view.auto.map((r) => <li key={r.id}>{r.title} <span className="tn-sub">· 예상 {r.eta}</span></li>)}</ul>
          )}
        </details>
      )}
    </>
  );
}

/**
 * QUANT 1440 맨 아래 루프 띠 (목업 2026-11-16 P2): 실제 루프 기록에서 최신 4줄만. 기록이 없으면 아무것도 그리지 않는다(지어낸 줄 없음).
 * 390 에서는 CSS 로 숨긴다 — 같은 기록이 바로 위 접힌 「루프 기록」에 있어서 좁은 화면에서 두 번 보이지 않게.
 */
export function QuantLoopTicker({ mode }: { mode: string }) {
  const { view } = useTab(mode);
  const rows = view ? groupTimeline(view.timeline).slice(0, 4) : [];
  if (rows.length === 0) return null;
  return (
    <section className="qn-ticker" aria-label="루프 최근 기록" data-testid="loop-ticker">
      <p className="qn-ticker-h">루프 최근 {rows.length}건 <span className="tn-sub">· 전체는 위 「루프 기록」</span></p>
      <ol>
        {rows.map((g) => (
          <li key={`${g.kind}-${g.text}`} className={`k-${g.kind}`}>
            <span className="tn-when num">{kst(g.last)}</span>
            <span className="tn-kind">{KIND_WORD[g.kind]}</span>
            <span className="tn-text" title={g.text}>{g.text}{g.n > 1 && <span className="tn-sub"> · {g.n}회</span>}</span>
            {typeof g.latest.score === 'number' && <span className={`tn-pt ${g.latest.pass ? 'ok' : 'bad'}`}>{g.latest.score}점</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** QUANT 루프 기록 (접힘): 결과가 있는 줄이 먼저, 같은 「시작」은 한 줄로 묶어 몇 번 · 언제부터 언제까지. */
export function QuantLoopLog({ mode }: { mode: string }) {
  const ctl = useCtl();
  const { view } = useTab(mode);
  const [report, setReport] = useState<RunItem | null>(null);
  if (!view) return null;
  const items = view.timeline;
  const groups = groupTimeline(items).map((g) => mode === 'quant' ? { ...g, text: quantText(g.text) } : g);
  const results = groups.filter((g) => isResult(g.latest));
  const starts = groups.filter((g) => !isResult(g.latest));
  const runOf = (id: string | null | undefined) => (id ? ctl?.feed.runs?.find((r) => r.id === id) ?? null : null);
  const row = (g: TimelineGroup) => {
    const run = runOf(g.latest.runId);
    return <TimelineRow key={`${g.kind}-${g.text}`} group={g} onReport={run?.hasReport ? () => setReport(run) : null} />;
  };
  return (
    <details className="sec qn-log" data-testid="tab-timeline">
      <summary className="sh">
        <span className="sec-title">루프 기록</span>
        <span className="n">7일 {items.length}건 · 결과 {results.length}건{view.score && view.score.last !== null ? ` · 최근 점수 ${view.score.last}${view.score.delta !== null ? ` (${signed(view.score.delta)})` : ''}` : ''}</span>
      </summary>
      <div className="b">
        {items.length === 0
          ? <p className="tn-empty">지난 7일 동안 루프가 이 탭에서 한 일이 없어요.</p>
          : (
            <>
              {results.length === 0 && <p className="tn-empty">결과가 나온 일은 아직 없어요. 시작만 기록됐어요.</p>}
              <ol className="tn-tl-list">{[...results, ...starts].map(row)}</ol>
            </>
          )}
        {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
      </div>
    </details>
  );
}
