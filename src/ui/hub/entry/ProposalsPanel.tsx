/**
 * 실시간 제안 + 개선 기록 — the conditional proposals the hub's 5m scanner freezes (hub/proposals/) and the card that shows how
 * the rules change. Every number is an ESTIMATE (추정); there is no order, no send and no control here, only disclosures.
 * The headline counts come from the same lists as the cards below them (`counts`, pinned by a test).
 */
import type { ImprovementCard, PropStatus, Proposal, ProposalsResponse, VersionStat } from '../../../shared/proposal-types';
import { saidError } from '../plain';
import { precisionOf } from '../replay/ReplayChart';

export const PROPOSAL_ESTIMATE = '추정';
export const PROPOSAL_NOT_PASSED = '백테스트 미통과 · 연구용';
const SHOWN = 6;
const DIR_KO = { LONG: '롱', SHORT: '숏' } as const;
const KIND_KO: Record<Proposal['kind'], string> = { breakout: '돌파', sweep_reclaim: '스윕 회복', retest_reject: '재테스트 실패', zone_touch: '구간 터치' };
export const PSTATUS_KO: Record<PropStatus, string> = { pending: '대기', triggered: '발동', target: '익절', stopped: '손절', expired: '만료', invalidated: '무효' };
const DECISION_KO = { adopt: '채택', reject: '기각', hold: '보류' } as const;

const kst = (ms: number): string => { const t = new Date(ms + 9 * 3_600_000).toISOString(); return `${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11, 16)}`; };
const px = (v: number, ref: number): string => v.toLocaleString('en-US', { minimumFractionDigits: precisionOf(ref), maximumFractionDigits: precisionOf(ref) });
/** Engine text (condition, post-mortem tags) with its English target keys in plain Korean. */
export const plainCondition = (s: string): string => s.replace(/\bT1\b/g, '1차 목표').replace(/\bT2\b/g, '2차 목표').replace(/\s*→\s*/g, ' · ');
const rr = (v: number | null): string => (v === null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}R`);
const pc = (v: number | null): string => (v === null ? '—' : `${Math.round(v * 100)}%`);

/** What the headline shows, from the very lists the cards render. */
export function counts(d: Pick<ProposalsResponse, 'active' | 'recent'>) {
  const live = d.active.filter((p) => p.status === 'pending' || p.status === 'triggered');
  return { live: live.length, pending: live.filter((p) => p.status === 'pending').length, triggered: live.filter((p) => p.status === 'triggered').length, closed: d.recent.length, shown: Math.min(SHOWN, live.length), folded: Math.max(0, live.length - SHOWN) };
}

function Nums({ p }: { p: Proposal }) {
  const ref = p.entry;
  const cell = (k: string, v: number, sub: string, cls = '') => <div className={`ep-n ${cls}`}><span className="ep-k">{k}</span><b className="ep-v">{px(v, ref)}</b><small>{sub}</small></div>;
  // 진입만 크게(17px), 손절·1차·2차는 한 줄 14px — 같은 크기 숫자 넷이 벽처럼 서지 않게
  const pctOf = (v: number) => `${v > p.entry ? '+' : '−'}${(Math.abs(v / p.entry - 1) * 100).toFixed(1)}%`;
  return (
    <div className="ep-nums">
      {cell('진입', p.entry, p.trigger === 'zone_touch' ? '지정가' : '조건 충족 후', 'main')}
      <div className="ep-sub">
        {cell('손절', p.sl, pctOf(p.sl), 'sl')}
        {cell('1차', p.t1, `${rr(p.netR1)} 순`, 't')}
        {cell('2차', p.t2, `${p.R2.toFixed(1)}R`, 't')}
      </div>
    </div>
  );
}

function Prop({ p }: { p: Proposal }) {
  const r = p.result;
  return (
    <li className={`ep-card s-${p.status} ${p.dir.toLowerCase()}`} data-testid={`ep-card-${p.id}`}>
      <div className="ep-top">
        <b className="en-sym">{p.sym}</b>
        <span className={`en-dir ${p.dir.toLowerCase()}`}>{DIR_KO[p.dir]}</span>
        <span className="ep-kind">{KIND_KO[p.kind]} · {p.tf}</span>
        <span className={`ep-st st-${p.status}`}>{PSTATUS_KO[p.status]}</span>
        <span className="hs-badge ep-est" title="모든 값은 규칙 기반 추정입니다. 주문·전송 없음.">{PROPOSAL_ESTIMATE}</span>
      </div>
      <Nums p={p} />
      <div className="ep-meta">
        <span title={`${p.ver}판 규칙으로 만든 제안 (끝까지 유지)`}>생성 {kst(p.createdAt)}</span>
        <span>유효 ~{kst(p.expiresAt)}</span>
        <span>손절폭 {(p.riskPct * 100).toFixed(1)}%</span>
        {r && <span className={r.r >= 0 ? 'pos' : 'neg'}>결과 {rr(r.r)} <small>(비용·펀딩 후)</small></span>}
      </div>
      <details className="sr-fold ep-why">
        <summary><span className="sr-fold-title">근거</span></summary>
        <p className="ep-cond">{plainCondition(p.condition)}</p>
        <p>{p.reason}</p>
        <p className="tr-dim">규칙 <span className="ep-ver">{p.ver}판</span> · 만든 판을 끝까지 유지</p>
        <p className="tr-dim">플로우 {p.ctx.flow === null ? '—' : `매수 ${pc(p.ctx.flow)}`} · OI {p.ctx.oiChg === null ? '—' : `${p.ctx.oiChg >= 0 ? '+' : '−'}${Math.abs(p.ctx.oiChg * 100).toFixed(1)}%`} · ATR {(p.ctx.atrPct * 100).toFixed(2)}%{p.ctx.wall ? ` · ${p.ctx.wall}` : ''}</p>
        {p.post && <p className="ep-post">{p.post.note}{p.post.tags.length ? ` · ${p.post.tags.map(plainCondition).join(' · ')}` : ''}</p>}
      </details>
    </li>
  );
}

function VersionRow({ v, cur }: { v: VersionStat; cur: number }) {
  return <tr className={v.ver === cur ? 'on' : ''}><th scope="row">{v.ver}판{v.ver === cur ? ' (현재)' : ''}</th><td>{v.n}</td><td>{pc(v.hitRate)}</td><td>{rr(v.avgR)}</td><td>{v.open}</td></tr>;
}

export function ImprovementPanel({ d }: { d: ProposalsResponse }) {
  const im: ImprovementCard = d.improvement;
  return (
    <details className="sr-fold ep-imp" data-testid="ep-improve">
      <summary><span className="sr-fold-title">규칙 개선 기록</span><span className="sr-fold-note">현재 {im.current}판 · {im.gatePass === null ? '백테스트 기록 없음' : im.gatePass ? '검증 통과' : '검증 미통과'}</span></summary>
      <div className="ep-imp-head">
        <span>현재 <b>{im.current}판</b></span>
        <span className={im.gatePass ? 'pos' : 'tr-dim'} data-testid="ep-gate">{im.gatePass === null ? '백테스트 기록 없음' : im.gatePass ? '절대 기준 통과' : '절대 기준 미통과 (처음 보는 구간에서 하한이 0 이하)'}</span>
        <span className="tr-dim" title={im.lastChange?.note}>{im.lastChange ? `최근 변경 ${im.lastChange.ver}판 · ${kst(im.lastChange.at)}` : '아직 변경 없음 (1판 그대로)'}</span>
        <span className="tr-dim">{im.lastReviewAt ? `마지막 리뷰 ${kst(im.lastReviewAt)}` : '일일 리뷰 대기'}</span>
      </div>
      <table className="ep-tbl" data-testid="ep-versions">
        <thead><tr><th scope="col">규칙</th><th scope="col">종결</th><th scope="col">적중</th><th scope="col">평균 R</th><th scope="col">진행</th></tr></thead>
        <tbody>{d.byVersion.map((v) => <VersionRow key={v.ver} v={v} cur={im.current} />)}</tbody>
      </table>
      <p className="ep-fails" data-testid="ep-fails"><b>실패 이유 상위</b> {d.topFails.length ? d.topFails.map((f) => `${plainCondition(f.tag)} ${f.count}`).join(' · ') : '아직 손절·미도달 기록 없음'}</p>
      <details className="sr-fold ep-trials" data-testid="ep-trials">
        <summary><span className="sr-fold-title">시도·채택·기각 기록 {im.recentTrials.length}</span></summary>
        <ul>{im.recentTrials.map((t, i) => <li key={i}><b className={`ep-dec d-${t.decision}`}>{DECISION_KO[t.decision]}</b> <span>{t.label}</span> <small className="tr-dim">{kst(t.at)} · {t.reason}</small></li>)}</ul>
      </details>
    </details>
  );
}

/** The headline: one plain sentence from the same `counts` the cards are cut by. */
export function verdictOf(c: ReturnType<typeof counts>): string {
  if (c.live === 0) return '지금 조건이 맞은 제안은 없습니다';
  return c.triggered > 0 ? `발동한 제안 ${c.triggered}건 · 조건을 기다리는 제안 ${c.pending}건` : `조건을 기다리는 제안 ${c.pending}건 · 아직 발동 없음`;
}

export function ProposalsPanel({ data, error, notice }: { data: ProposalsResponse | null; error: string | null; /** The `at` of the read; null = still loading. */ notice?: string }) {
  if (!data) return <section className="ep" data-testid="ep" aria-label="실시간 제안"><div className="en-state">{error ? <span className="tr-down">실시간 제안 응답 없음 · {saidError(error)}</span> : <span>실시간 제안 읽는 중…</span>}</div></section>;
  const c = counts(data);
  const live = data.active.filter((p) => p.status === 'pending' || p.status === 'triggered').sort((a, b) => (a.status === b.status ? b.createdAt - a.createdAt : a.status === 'triggered' ? -1 : 1));
  const s = data.summary;
  return (
    <section className="ep" data-testid="ep" aria-label="실시간 제안">
      <h2 className="ep-verdict" data-testid="ep-verdict">{verdictOf(c)}</h2>
      <div className="ep-head">
        <span className="ep-count" data-testid="ep-count"><span>진행 <b>{c.live}</b> <small>(대기 {c.pending} · 발동 {c.triggered})</small></span><span>종결 <b>{s.n}</b></span><span>적중 <b>{pc(s.hitRate)}</b></span><span>평균 <b className={s.avgR !== null && s.avgR < 0 ? 'neg' : ''}>{rr(s.avgR)}</b></span></span>
        <span className="hs-badge" data-testid="ep-badge">{PROPOSAL_ESTIMATE} · {PROPOSAL_NOT_PASSED}</span>
      </div>
      <p className="ep-note tr-dim">5분봉이 마감될 때 조건이 맞으면 값을 고정합니다. 비용 반영 추정이며 주문은 없습니다.{data.scan.lastError ? ` 스캔 오류 · ${saidError(data.scan.lastError)}` : ''}{notice ? ` · ${notice}` : ''}</p>
      <ol className="ep-cards" data-testid="ep-cards">
        {live.slice(0, SHOWN).map((p) => <Prop key={p.id} p={p} />)}
        {live.length === 0 && <li className="en-empty" data-testid="ep-empty">지금 조건이 맞는 제안 없음 — 감시 종목을 돌아가며 훑습니다.</li>}
      </ol>
      {c.folded > 0 && (
        <details className="sr-fold en-fold" data-testid="ep-more">
          <summary><span className="sr-fold-title">나머지 진행 제안 {c.folded}</span></summary>
          <ol className="ep-cards">{live.slice(SHOWN).map((p) => <Prop key={p.id} p={p} />)}</ol>
        </details>
      )}
      <details className="sr-fold en-fold" data-testid="ep-closed">
        <summary><span className="sr-fold-title">최근 종결 {c.closed}{s.n > c.closed ? ` (전체 ${s.n} 중)` : ''}</span></summary>
        <ol className="ep-cards">{data.recent.map((p) => <Prop key={p.id} p={p} />)}</ol>
      </details>
      <ImprovementPanel d={data} />
    </section>
  );
}
