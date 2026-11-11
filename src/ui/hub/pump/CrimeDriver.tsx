/**
 * 운전 역분해 — 크라임 원장. L1 (first screen): the two class definitions, three plain lines, rule cards and the 예측 기록 card.
 * L2: one row per event (click = 준비 → 점화 → 끌어올리기 → 분산 → 마무리, each fact tagged 실측/추정). L3: the full report, folded.
 * Read-only; a past analysis and frozen forecasts, never an order.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CrimeCaseDetail, CrimeCaseRow, CrimePredictionCard, CrimeRuleCard, CrimeView } from '../../../shared/crime-types';
import { CRIME_POLL_MS, liveCrimeApi, type CrimeApi } from './crimeApi';
import { KIND_CLASS, bigPct, chartKindLabel, chartUrl, countsOf, filterCases, gainText, hoursText, kstDay, kstShort, pumpHashCase, retraceText, signedPct, sparkPoints, type CaseFilter } from './crimeModel';
import './crime.css';

function useCrime(api: CrimeApi): { view: CrimeView | null; error: string | null } {
  const [view, setView] = useState<CrimeView | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout>;
    const pull = async () => {
      try { const v = await api.view(); if (alive) { setView(v); setError(null); } }
      catch (e: unknown) { if (alive) setError(e instanceof Error ? e.message : String(e)); }
      finally { if (alive) timer = setTimeout(() => { void pull(); }, CRIME_POLL_MS); }
    };
    void pull();
    return () => { alive = false; clearTimeout(timer); };
  }, [api]);
  return { view, error };
}

function RuleCard({ r }: { r: CrimeRuleCard }) {
  return (
    <article className="cr-card" data-testid={`crime-rule-${r.id}`} aria-label={r.name}>
      <header><h3>{r.name}</h3><span className={`cr-badge b-${r.badge === '통과' ? 'ok' : r.badge === '실패' ? 'bad' : 'wait'}`} title={r.badgeWhy}>{r.badge}</span></header>
      <p className="cr-cond">{r.condition}</p>
      <div className="cr-big"><b>{bigPct(r.hitPct)}</b><span>vs 평소 {bigPct(r.basePct)}</span></div>
      <p className="cr-cap">{r.caption}{r.netEvPct !== null && <> · 비용 뺀 평균 <b className={r.netEvPct >= 0 ? 'pos' : 'neg'}>{signedPct(r.netEvPct)}</b></>}</p>
    </article>
  );
}
function PredCard({ p }: { p: CrimePredictionCard }) {
  const rate = (h: { n: number; hits: number; pct: number | null }) => (h.pct === null ? '채점 전' : `${bigPct(h.pct, 0)} (${h.hits}/${h.n})`);
  return (
    <article className="cr-card cr-pred" data-testid="crime-pred" aria-label="Crime 예측 기록">
      <header><h3>Crime 예측 기록</h3><span className={`cr-badge ${p.state === 'running' ? 'b-ok' : 'b-wait'}`}>{p.state === 'running' ? '기록 중' : '아직 비어 있음'}</span></header>
      <div className="cr-pgrid">
        <div><small>열린 예측</small><b>{p.open}</b></div>
        <div><small>24시간 적중</small><b>{rate(p.hit24)}</b></div>
        <div><small>72시간 적중</small><b>{rate(p.hit72)}</b></div>
      </div>
      <p className="cr-cap">최근 동결 {p.latestKst ? `${kstShort(p.latestKst)} KST` : '없음'} · 누적 {p.total}건</p>
      <p className="cr-cap faint">{p.note}</p>
    </article>
  );
}
function Spark({ vals }: { vals: number[] }) {
  const pts = sparkPoints(vals);
  return pts ? <svg className="cr-spark" viewBox="0 0 84 24" width="84" height="24" role="img" aria-label="가격 흐름"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.4" /></svg> : <span className="faint">—</span>;
}
function Detail({ api, row }: { api: CrimeApi; row: CrimeCaseRow }) {
  const [d, setD] = useState<CrimeCaseDetail | null>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => { let alive = true; api.detail(row.id).then((x) => { if (alive) setD(x); }).catch((e: unknown) => { if (alive) setErr(e instanceof Error ? e.message : String(e)); }); return () => { alive = false; }; }, [api, row.id]);
  if (err) return <div className="cr-msg" role="alert">상세를 못 불러왔어요 · {err}</div>;
  if (!d) return <div className="faint" role="status">불러오는 중…</div>;
  return (
    <div className="cr-detail" data-testid="crime-detail">
      <p className="cr-why"><b>{d.strategyLabel}</b> — {d.strategyWhy}{d.note ? ` · ${d.note}` : ''}</p>
      <ol className="cr-steps" data-testid="crime-phases">
        {d.phases.map((p) => (
          <li key={p.key} data-phase={p.key}>
            <h4>{p.label}<small>{kstShort(p.startKst)} → {kstShort(p.endKst)}</small></h4>
            <ul>{p.facts.map((f) => <li key={f.label}><span className="fl">{f.label}</span><span className="fv">{f.text}</span><i className={`tag ${f.tag === '실측' ? 'm' : 'e'}`}>{f.tag}</i></li>)}</ul>
          </li>
        ))}
      </ol>
      {d.side.map((s) => (
        <aside key={s.label} className="cr-side" data-testid="crime-side"><h4>{s.label}<small>국면이 아니라 요약이에요</small></h4>
          <ul>{s.facts.map((f) => <li key={f.label}><span className="fl">{f.label}</span><span className="fv">{f.text}</span><i className={`tag ${f.tag === '실측' ? 'm' : 'e'}`}>{f.tag}</i></li>)}</ul></aside>
      ))}
      {d.chartNames.length > 0 && <div className="cr-charts">{d.chartNames.map((n) => <figure key={n}><img src={chartUrl(n)} alt={`${d.coin} ${chartKindLabel(n)}`} loading="lazy" /><figcaption>{chartKindLabel(n)}</figcaption></figure>)}</div>}
    </div>
  );
}

export function CrimeDriver({ api = liveCrimeApi, hash = '' }: { api?: CrimeApi; hash?: string }) {
  const { view, error } = useCrime(api);
  const [filter, setFilter] = useState<CaseFilter>('all'), [picked, setPicked] = useState<string | null>(pumpHashCase(hash));
  const cases = view?.cases ?? [];
  const [showOld, setShowOld] = useState(false);
  const shown = useMemo(() => filterCases(cases, 'all', !showOld), [cases, showOld]);
  const counts = useMemo(() => countsOf(shown), [shown]);
  const list = useMemo(() => filterCases(shown, filter, false), [shown, filter]);
  const nOld = cases.filter((c) => !c.inPeriod).length;
  const openRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (picked && cases.find((c) => c.id === picked)?.inPeriod === false) setShowOld(true); }, [picked, cases]);   // 링크로 들어온 참고 사례도 보이게
  useEffect(() => { openRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [picked, showOld, cases.length]);
  return (
    <section className="sec open-static tr-sec cr" data-testid="pump-teardown" aria-label="운전 역분해">
      {error && <div className="cr-msg" role="alert">{view ? '새 값을 못 받고 있어요 · 마지막 값을 보여 줘요' : '불러오지 못했어요'} · {error}</div>}
      {!view && !error && <div className="faint" role="status">불러오는 중…</div>}
      {view && view.state !== 'ready' && <div className="cr-msg" role="status" data-testid="pump-pending">{view.note ?? '분석 진행 중'}</div>}
      {view && view.state === 'ready' && (
        <>
          <div className="cr-defs" data-testid="crime-defs"><p>{view.definitions.sustained}</p><p>{view.definitions.spike}</p></div>
          <ol className="cr-concl" data-testid="crime-conclusion">{view.conclusion.map((l) => <li key={l}>{l}</li>)}</ol>
          <div className="cr-cards" data-testid="crime-cards">{view.rules.map((r) => <RuleCard key={r.id} r={r} />)}<PredCard p={view.predictions} /></div>
          <div className="cr-bar">
            <div className="cr-filter" role="tablist" aria-label="분류">
              {(['all', '지속 펌핑', '단발 스파이크', '급락'] as const).map((f) => <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? '전체' : f} {counts[f]}</button>)}
            </div>
            {nOld > 0 && <label className="cr-old"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> 수집 이전 참고 사례 {nOld}건 포함</label>}
            <span className="cr-note faint">{view.periodText} · {view.universeText}</span>
          </div>
          <div className="cr-grid" role="table" aria-label="사건 목록" data-testid="crime-grid">
            <div className="cr-row head" role="row"><span role="columnheader">종목</span><span role="columnheader">날짜(KST)</span><span role="columnheader">분류</span><span role="columnheader">전략 유형</span><span role="columnheader" className="r">고점</span><span role="columnheader" className="r">고점까지</span><span role="columnheader" className="r">되돌림</span><span role="columnheader">흐름</span></div>
            <div className="cr-rows">
              {list.map((c) => (
                <div key={c.id} ref={picked === c.id ? openRef : undefined} className={`cr-item${picked === c.id ? ' open' : ''}${c.inPeriod ? '' : ' old'}`} data-testid={`crime-case-${c.id}`}>
                  <button type="button" className="cr-row" role="row" aria-expanded={picked === c.id} onClick={() => setPicked(picked === c.id ? null : c.id)}>
                    <span role="cell" className="coin"><b>{c.coin}</b>{!c.inPeriod && <i title="수집 시작 이전 사례(참고)">참고</i>}</span>
                    <span role="cell">{kstDay(c.peakKst)}</span>
                    <span role="cell"><em className={`kind ${KIND_CLASS[c.displayKind]}`}>{c.displayKind}</em></span>
                    <span role="cell" className="strat">{c.strategyLabel}</span>
                    <span role="cell" className="r num">{gainText(c.peakGainPct)}</span>
                    <span role="cell" className="r num">{c.displayKind === '급락' ? `${hoursText(c.hoursToPeak)} 하락` : hoursText(c.hoursToPeak)}</span>
                    <span role="cell" className="r num">{retraceText(c.retracePct)}</span>
                    <span role="cell" className="sp"><Spark vals={c.spark} /></span>
                  </button>
                  {picked === c.id && <Detail api={api} row={c} />}
                </div>
              ))}
              {list.length === 0 && <div className="faint cr-none">이 분류의 사건이 없어요</div>}
            </div>
          </div>
          <details className="cr-l3" data-testid="crime-report"><summary>전체 리포트 · 원표 (펼치기)</summary>
            {view.report.map((s) => <details key={s.title}><summary>{s.title}</summary><pre>{s.body}</pre></details>)}
          </details>
        </>
      )}
    </section>
  );
}
