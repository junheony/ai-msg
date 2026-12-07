import { useEffect, useState, type ReactNode } from 'react';
import { useCtl } from './context';
import { RunViewer } from './Runs';
import { useTab } from './TabButtons';
import { PipeLine, RecCard, TimelineRow, groupTimeline, isResult, signed, splitRecs, type TimelineGroup } from './TabNext';
import { LoopLog } from './LoopLog';
import type { RunItem } from './types';
import './tabfocus.css';

/**
 * 탭 개편 1차 (2026-11-15 · designer/ALL-TABS.md 영상·게임·블로그·AI 아티스트 P0): every one of these tabs opens the
 * same way — 결론 한 줄 (20/28, the largest text) → 핵심 숫자 (18 bold) → 지금 할 일 한 장 (the screen's only filled
 * button; an owner decision gets the accent edge) → everything else folded: 나머지 할 일 N건, 자동화 단계, 루프 기록
 * (hidden at 0). The page passes its own conclusion and numbers from its own data; the tab view fills the rest.
 */
export interface FocusNum { label: string; value: string | number; accent?: boolean }
export interface TabFocusFacts {
  /** the one-line conclusion from the page's data; null falls back to the tab view's 지금 상태 */
  say: string | null;
  /** key numbers; zeros are the page's call (most tabs drop them) */
  nums?: FocusNum[];
  /** the page's own block right under the conclusion (라이브 프로덕트: the owner-decision count and its progress) */
  hero?: ReactNode;
  /** an owner decision the page itself knows of (no button): the line right under the conclusion */
  decide?: string | null;
  /** the page's own pinned card (e.g. 게임 출시 승인 요청): it takes the one-card place and every rec goes to 나머지 할 일 */
  pin?: ReactNode;
  /** one 12px muted line under the numbers (counts that matter less) */
  meta?: string | null;
  /** the page's own picture of its work (영상: the video wall). It takes the free width beside the block on a wide
   *  screen; on a narrow one it comes right after the conclusion (before the one card) so the first screen shows it.
   *  The 자동화율 line steps aside (its fold stays). */
  side?: ReactNode;
  /** a small strip under the one card (영상: the channel row); on a narrow screen it follows `side` */
  after?: ReactNode;
  /** Hide the '불러오지 못했어요' line (the tab head already shows one named chip + 다시 읽기). */
  hideError?: boolean;
}

/** 지금 상태 placeholders the server writes when a tab has no status line of its own: not a conclusion. */
const NO_STATUS_RE = /상태 한 줄이 없어요|아래 화면이 지금 상태/;
export const focusSay = (facts: TabFocusFacts, now: string | null | undefined): string | null =>
  facts.say ?? (now && !NO_STATUS_RE.test(now) ? now : null);

/** The loading band shows only once a wait passes 120ms (a fast load never flashes it). */
function useLate(ms: number, on: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) { setLate(false); return; }
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [ms, on]);
  return late;
}

export function TabFocus({ mode, facts }: { mode: string; facts: TabFocusFacts }) {
  const ctl = useCtl();
  const hasTab = !!ctl?.feed.api.tab;
  const { view, error, refresh } = useTab(mode);
  const late = useLate(120, hasTab && !view && !error);
  const say = focusSay(facts, view?.now);
  const nums = facts.nums ?? [];
  const autoN = view?.pipe ? view.pipe.stages.filter((s) => s.status === '자동').length : 0;
  const split = splitRecs(view?.recs ?? []);
  const { pinned, decide } = facts.pin ? { pinned: null, decide: false } : split;
  const rest = facts.pin ? view?.recs ?? [] : split.rest;
  const more = rest.length + (view?.auto.length ?? 0);
  const wide = !!facts.side;
  // 영상: 루프 기록은 접힘이 아니라 페이지 폭 띠로 (디자이너 검수 2026-11-20). 다른 탭은 아직 접힘 그대로.
  const band = LOOP_BAND_MODES.has(mode);
  return (
    <>
    <section className={`tf${wide ? ' tf-split' : ''}`} data-testid="tab-focus" data-mode={mode} aria-label="결론과 지금 할 일">
      <div className="tf-main">
      {say && <p className="tf-say" data-testid="tab-say">{say}</p>}
      {facts.hero}
      {facts.decide && <p className="tf-decide" data-testid="tab-decide"><b>정하실 일</b>{facts.decide}</p>}
      {(nums.length > 0 || (view?.pipe && !wide)) && (
        <div className="tf-figs">
          {nums.length > 0 && (
            <dl className="tf-nums" data-testid="tab-nums">
              {nums.map((n) => <div key={n.label} className={n.accent ? 'accent' : undefined}><dt>{n.label}</dt><dd>{typeof n.value === 'number' ? n.value.toLocaleString('ko-KR') : n.value}</dd></div>)}
            </dl>
          )}
          {view?.pipe && !wide && <p className="tf-rate" data-testid="tab-rate">자동화율 {view.pipe.rate}% · {view.pipe.stages.length}단계 중 자동 {autoN}</p>}
        </div>
      )}
      {facts.meta && <p className="tf-meta">{facts.meta}</p>}
      {hasTab && !view && (error
        ? (facts.hideError ? null : <p className="tf-err" role="status">다음 할 일을 불러오지 못했어요 · <button type="button" className="tf-retry" onClick={refresh}>다시 시도</button></p>)
        : late && <div className="tf-wait" aria-busy="true" aria-label="다음 할 일을 고르는 중" />)}
      {facts.pin}
      {view && pinned && (
        <div className={`tf-pin${decide ? ' decide' : ''}`} data-testid={decide ? 'owner-decision' : 'next-pinned'}>
          <p className="tf-k">{decide ? '정하실 일' : '지금 할 일'}</p>
          <ol className="tn-list"><RecCard mode={mode} rec={pinned} n={1} locked={view.locked} onDone={refresh} variant="pinned" /></ol>
        </div>
      )}
      </div>
      {wide && <div className="tf-side">{facts.side}</div>}
      {facts.after && <div className="tf-after">{facts.after}</div>}
      <div className="tf-rest">
      {view && more > 0 && (
        <details className="tf-fold" data-testid="next-more">
          <summary>나머지 할 일 <span className="tf-cnt">{more}건</span></summary>
          {rest.length > 0 && <ol className="tn-list tf-rows">{rest.map((r, i) => <RecCard key={r.id} mode={mode} rec={r} n={i + 2} locked={view.locked} onDone={refresh} variant="row" />)}</ol>}
          {view.auto.length > 0 && <ul className="tf-auto">{view.auto.map((r) => <li key={r.id}>{r.title} <span className="tn-sub">· 루프가 알아서 · 예상 {r.eta}</span></li>)}</ul>}
        </details>
      )}
      {view?.pipe && (
        <details className="tf-fold tf-pipe" data-testid="tab-pipe-fold">
          <summary>자동화 단계 <span className="tf-cnt">{view.pipe.stages.length}단계 중 자동 {autoN}</span></summary>
          <PipeLine mode={mode} pipe={view.pipe} quiet />
        </details>
      )}
      {view && view.timeline.length > 0 && !band && <LoopFold mode={mode} />}
      </div>
    </section>
    {band && view && <LoopLog items={view.timeline} />}
    </>
  );
}

/** 루프 기록을 띠(LoopLog)로 그리는 탭. 게임·블로그·AI 아티스트는 다음 잡에서. */
export const LOOP_BAND_MODES: ReadonlySet<string> = new Set(['video']);

/** 루프 기록 (접힘, 0건이면 없음): 결과가 있는 줄이 먼저, 같은 일은 한 줄로 묶어 몇 번 · 언제부터 언제까지. */
function LoopFold({ mode }: { mode: string }) {
  const ctl = useCtl();
  const { view } = useTab(mode);
  const [report, setReport] = useState<RunItem | null>(null);
  if (!view || view.timeline.length === 0) return null;
  const groups = groupTimeline(view.timeline);
  const results = groups.filter((g) => isResult(g.latest));
  const starts = groups.filter((g) => !isResult(g.latest));
  const runOf = (id: string | null | undefined) => (id ? ctl?.feed.runs?.find((r) => r.id === id) ?? null : null);
  const row = (g: TimelineGroup) => {
    const run = runOf(g.latest.runId);
    return <TimelineRow key={`${g.kind}-${g.text}`} group={g} onReport={run?.hasReport ? () => setReport(run) : null} />;
  };
  const score = view.score && view.score.last !== null ? ` · 최근 점수 ${view.score.last}${view.score.delta !== null ? ` (${signed(view.score.delta)})` : ''}` : '';
  return (
    <details className="tf-fold" data-testid="tab-timeline">
      <summary>루프 기록 <span className="tf-cnt">7일 {view.timeline.length}건 · 결과 {results.length}건{score}</span></summary>
      <ol className="tn-tl-list">{[...results, ...starts].map(row)}</ol>
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </details>
  );
}

/** A page section folded under the focus block: one 14/600 row (36 tall, 44 on a phone) with its count; nothing when empty. */
export function Fold({ title, count, open, testid, children }: { title: string; count?: string | number | null; open?: boolean; testid?: string; children: ReactNode }) {
  return (
    <details className="tf-fold tf-page" data-testid={testid} open={open}>
      <summary>{title}{count != null && count !== '' && <span className="tf-cnt">{typeof count === 'number' ? `${count}건` : count}</span>}</summary>
      <div className="tf-body">{children}</div>
    </details>
  );
}
