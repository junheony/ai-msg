/**
 * 운전 역분해 — the pump case study (~/job-pump-casestudy) read in place: which cases, their phases, charts and lessons, the
 * cross-case findings, the proposed rules and a folded summary of the report. Read-only; a past study, not a signal.
 */
import { useEffect, useMemo, useState } from 'react';
import type { PumpCase, PumpView } from '../../../shared/pump-types';
import { PUMP_POLL_MS, livePumpApi, type PumpApi } from './api';
import { caseCounts, caseTitle, chartKindLabel, chartUrl, filterCases, gainText, hoursText, kstShort, KIND_LABEL, oiMeaning, phaseTitle, pumpHashCase, signedPct, type CaseFilter } from './pumpModel';
import './pump.css';

function usePump(api: PumpApi): { view: PumpView | null; error: string | null } {
  const [view, setView] = useState<PumpView | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout>;
    const pull = async () => {
      try { const v = await api.view(); if (alive) { setView(v); setError(null); } }
      catch (e: unknown) { if (alive) setError(e instanceof Error ? e.message : String(e)); }
      finally { if (alive) timer = setTimeout(() => { void pull(); }, PUMP_POLL_MS); }
    };
    void pull();
    return () => { alive = false; clearTimeout(timer); };
  }, [api]);
  return { view, error };
}
const rate = (v: number | null): string => (v === null ? '—' : `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`);

function CaseDetail({ c, all }: { c: PumpCase; all: readonly PumpCase[] }) {
  return (
    <article className="pc-detail" data-testid="pump-detail" aria-label={`${c.symbol} 케이스`}>
      <header className="pc-dhead">
        <h3>{caseTitle(c, all)}<small>{c.symbol}</small></h3>
        <span className={`pc-kind ${c.kind}`}>{KIND_LABEL[c.kind]}</span>
        {c.required && <span className="pc-req">필수</span>}
        <span className="pc-peak">저점→고점 <b>{gainText(c.peak.gainFromLow)}</b> · {hoursText(c.peak.hoursLowToPeak)} · 점화 {kstShort(c.peak.ignitionKst)} · 고점 {kstShort(c.peak.timeKst)} KST</span>
      </header>
      {c.note && <p className="pc-note">{c.note}</p>}
      <div className="pc-tbl" role="table" aria-label="국면" data-testid="pump-phases">
        <div className="row head" role="row"><span role="columnheader">국면</span><span role="columnheader">기간 (KST)</span><span role="columnheader">가격</span><span role="columnheader">OI</span><span role="columnheader">해석</span><span role="columnheader">선물 테이커 순</span></div>
        {c.phases.map((p, i) => (
          <div className="row" role="row" key={`${p.name}${i}`}>
            <span role="cell" className="strong">{phaseTitle(p)}</span>
            <span role="cell">{kstShort(p.startKst)} → {kstShort(p.endKst)}</span>
            <span role="cell">{p.priceStart ?? '—'} → {p.priceEnd ?? '—'}</span>
            <span role="cell" className={p.oiChgPct === null ? '' : p.oiChgPct >= 0 ? 'pos' : 'neg'}>{signedPct(p.oiChgPct)}</span>
            <span role="cell">{oiMeaning(p.oiVsPrice)}</span>
            <span role="cell" className={p.futTakerNetUsd === null ? '' : p.futTakerNetUsd >= 0 ? 'pos' : 'neg'}>{p.futTakerNetUsd === null ? '—' : `${p.futTakerNetUsd >= 0 ? '+' : '-'}$${(Math.abs(p.futTakerNetUsd) / 1e6).toFixed(2)}M`}</span>
          </div>
        ))}
      </div>
      <h4>교훈</h4>
      <ul className="pc-lessons" data-testid="pump-lessons">{c.lessons.length ? c.lessons.map((l) => <li key={l}>{l}</li>) : <li className="none">적힌 교훈이 없어요</li>}</ul>
      <div className="pc-charts" data-testid="pump-charts">
        {c.charts.length ? c.charts.map((n) => (
          <figure key={n}><img src={chartUrl(n)} alt={`${c.symbol} ${chartKindLabel(n)}`} loading="lazy" /><figcaption>{chartKindLabel(n)}</figcaption></figure>
        )) : <div className="none">차트가 아직 없어요</div>}
      </div>
      {c.missing.length > 0 && <details className="pc-missing"><summary>빠진 데이터 {c.missing.length}건</summary><ul>{c.missing.map((m) => <li key={m}>{m}</li>)}</ul></details>}
    </article>
  );
}

export function PumpTeardown({ api = livePumpApi, hash = '' }: { api?: PumpApi; hash?: string }) {
  const { view, error } = usePump(api);
  const [filter, setFilter] = useState<CaseFilter>('all'), [picked, setPicked] = useState<string | null>(pumpHashCase(hash));
  const cases = view?.cases ?? [];
  const counts = useMemo(() => caseCounts(cases), [cases]);
  const list = useMemo(() => filterCases(cases, filter), [cases, filter]);
  const sel = cases.find((c) => c.id === picked) ?? list[0] ?? null;
  return (
    <section className="sec open-static tr-sec pc" data-testid="pump-teardown" aria-label="운전 역분해">
      <div className="sh">
        <span className="sec-title">운전 역분해</span>
        <span className="n tr-note">최근 펌프 사례 연구 · 읽기 전용 · 과거 사후 분석이며 매매 신호가 아니에요</span>
      </div>
      <div className="b pc-body">
        {error && <div className="pc-msg" role="alert">{view ? '새 값을 못 받고 있어요 · 마지막 값을 보여 줘요' : '불러오지 못했어요'} · {error}</div>}
        {!view && !error && <div className="none" role="status">불러오는 중…</div>}
        {view && view.state !== 'ready' && <div className="pc-msg warn" role="status" data-testid="pump-pending">{view.note ?? '분석 진행 중'}</div>}
        {view && cases.length > 0 && (
          <>
            <div className="pc-sum" data-testid="pump-summary">
              <b>{counts.total}건</b><span>성공 {counts.success}</span><span>실패 {counts.failed}</span><span>필수 {counts.required.map((s) => s.replace(/USDT$/, '')).join(' · ')}</span>
              {view.selection?.window && <span>{view.selection.window}</span>}{view.selection?.universeN != null && <span>후보 {view.selection.universeN}종목</span>}
              {view.selection?.criteria && <details className="pc-crit"><summary>선정 기준</summary><p>{view.selection.criteria}</p></details>}
            </div>
            <div className="pc-main">
              <nav className="pc-list" aria-label="케이스 목록">
                <div className="pc-filter" role="tablist" aria-label="성공 · 실패">
                  {(['all', 'success', 'failed_pump'] as const).map((f) => <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? `전체 ${counts.total}` : f === 'success' ? `성공 ${counts.success}` : `실패 ${counts.failed}`}</button>)}
                </div>
                <ul data-testid="pump-cases">
                  {list.map((c) => (
                    <li key={c.id}><button type="button" className={c.id === sel?.id ? 'on' : ''} aria-current={c.id === sel?.id ? 'true' : undefined} onClick={() => setPicked(c.id)} data-testid={`pump-case-${c.id}`}>
                      <b>{caseTitle(c, cases)}</b>{c.required && <i className="pc-req">필수</i>}<span className={`pc-kind ${c.kind}`}>{KIND_LABEL[c.kind]}</span><span className="g">{gainText(c.peak.gainFromLow)}</span>
                    </button></li>
                  ))}
                </ul>
              </nav>
              {sel ? <CaseDetail key={sel.id} c={sel} all={cases} /> : <div className="none">고를 케이스가 없어요</div>}
            </div>
            <div className="pc-cols">
              <section className="pc-blk" aria-label="교차 사례 소견" data-testid="pump-findings"><h4>교차 사례 소견 <small>{view.findings.length}개</small></h4>
                {view.findings.length === 0 ? <div className="none">아직 없어요</div> : (
                  <ol>{view.findings.map((f) => <li key={f.id}><b>{f.title}</b><p>{f.summary}</p>{(f.hitRatePumps !== null || f.hitRateControls !== null) && <small>적중 성공 {rate(f.hitRatePumps)} · 컨트롤 {rate(f.hitRateControls)}{f.leadTime ? ` · 리드 ${f.leadTime}` : ''}</small>}</li>)}</ol>
                )}
              </section>
              <section className="pc-blk" aria-label="제안 규칙" data-testid="pump-rules"><h4>제안 규칙 <small>{view.rules.length}개 · 정의만, 백테스트 아님</small></h4>
                {view.rules.length === 0 ? <div className="none">아직 없어요</div> : (
                  <ol>{view.rules.map((r) => <li key={r.id}><b>{r.name}</b><p>{r.definition}</p>{r.limits && <small>한계: {r.limits}</small>}</li>)}</ol>
                )}
              </section>
            </div>
            {view.report.length > 0 && (
              <section className="pc-blk pc-report" aria-label="리포트 요약" data-testid="pump-report"><h4>리포트 요약 <small>전문은 접어 둠</small></h4>
                {view.report.map((s, i) => (
                  <details key={s.title} open={i === 0}><summary>{s.title}</summary><pre>{s.body}</pre></details>
                ))}
              </section>
            )}
          </>
        )}
        {view && view.state === 'missing' && <div className="none" data-testid="pump-empty">분석이 끝나면 여기에 케이스가 나타나요</div>}
      </div>
    </section>
  );
}
