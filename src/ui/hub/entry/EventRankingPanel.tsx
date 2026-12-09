/**
 * 이벤트 제안 — tr-fusion M2 (paper only). 계약: analysis/plan/event-proposal.schema.md @ 02c8938.
 * 시간 청산형 제안(손절·목표 없이 72시간 보유 뒤 정리)의 카드 목록 + 북 요약. 점수·이유·검증 상태·통계는 tr-fusion 이 계산한 값을 **그대로** 보여 줄 뿐
 * MSG 는 계산하지 않는다(순서만 §3). 주문·버튼·제어 없음. 기존 S/R 제안(융합 랭킹 · 실시간 제안)은 아래에 변경 없이 그대로 있다.
 * 경고 배지: 규칙 해시 불일치(카드) · 수집 중단(ok:false·파일 없음) · 지연(15분 넘게 갱신 없음).
 */
import type { BookSummary, EventProposal, EventsView, EventStatus } from '../../../shared/event-proposals';
import { BOOK_STALE_MS, EVENT_FAMILY_KO, EVENT_VERIFY_KO, GATE_KO, bookCiText, bookClusterWarning, bookLargestClusterText, eventWarnings } from '../../../shared/event-proposals';
import { saidError } from '../plain';
import { precisionOf } from '../replay/ReplayChart';
import { expiryLeft } from './planView';

const STATUS_KO: Record<EventStatus, string> = { triggered: '보유 중', closed: '정리됨', void: '무효', unknown: '상태 미상' };
const TREND_KO: Record<string, string> = { up: '상승', down: '하락', range: '횡보', na: '판단 불가' };
const kst = (ms: number): string => { const t = new Date(ms + 9 * 3_600_000).toISOString(); return `${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11, 16)}`; };
const px = (v: number | null): string => (v === null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: precisionOf(v), maximumFractionDigits: precisionOf(v) }));
const pc = (v: number | null, d = 2): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
export const familyName = (f: string): string => EVENT_FAMILY_KO[f] ?? f;

/** 가족 표시 — 글자로 구분한다(색만 쓰지 않음). */
export function FamilyTag() {
  return <span className="fam-tag event" title="이벤트형: 청산성 급락 같은 사건이 나면 72시간 보유 뒤 정리 (손절·목표 없음)">이벤트</span>;
}

function Cell({ k, v, sub, tone }: { k: string; v: string; sub?: string; tone?: 'ok' | 'bad' }) {
  return <div className={tone}><dt>{k}</dt><dd>{v}{sub && <small>{sub}</small>}</dd></div>;
}

export function EventCard({ p, view, now, bad }: { p: EventProposal; view: EventsView; now: number; bad: boolean }) {
  const sc = p.score, left = p.status === 'triggered' ? expiryLeft(p.exitAt, now) : null;
  const book = view.books.find((b) => b.id === p.family);
  const worst = book?.hist?.worstPct ?? null;
  const tc = p.triggerCtx;
  const sign = (v: number | null): 'ok' | 'bad' | undefined => (v === null ? undefined : v > 0 ? 'ok' : 'bad');
  const head = (
    <div className="ev-top">
      <b className="en-sym">{p.sym}</b>
      <span className={`en-dir ${p.dir.toLowerCase()}`}>{p.dir === 'LONG' ? '롱' : '숏'}</span>
      <FamilyTag />
      <span className="ev-fam" data-testid="ev-family">{familyName(p.family)}</span>
      {!bad && <span className="en-r ev-rr" data-testid="ev-rr" title="tr-fusion 이 계산한 값 — 과거 건당 기대 순수익 ÷ 역행폭(80%)">{sc?.rr != null ? sc.rr.toFixed(2) : '—'}<small>R:R 점수</small></span>}
    </div>
  );
  if (bad) {
    return (
      <li className="ev-card s-void" data-testid={`ev-card-${p.id}`}>
        {head}
        <p className="ev-warn" data-testid="ev-hash" role="alert"><b>규칙 해시 불일치</b> · 동결된 규칙과 다른 제안이라 숫자를 표시하지 않습니다. tr-fusion 쪽 확인이 필요합니다.</p>
      </li>
    );
  }
  return (
    <li className={`ev-card ${p.dir.toLowerCase()} s-${p.status}${p.verify === 'failed' ? ' failed' : ''}`} data-testid={`ev-card-${p.id}`}>
      {head}
      <div className="ev-sub">
        {p.verify && <span className={`en-vf ${p.verify}`} data-testid="ev-verify">{EVENT_VERIFY_KO[p.verify]}</span>}
        {book?.state && <span className="en-vf gate" data-testid="ev-gate">게이트 · {book.stateText ?? GATE_KO[book.state]}</span>}
        <span className={`en-st ev-st st-${p.status === 'triggered' ? 'triggered' : p.status}`}>{STATUS_KO[p.status]}</span>
        {p.entry !== null && <span className="en-px">진입 {px(p.entry)}</span>}
        {p.exitAt !== null && p.status === 'triggered' && <span className="ev-exit">청산 예정 {kst(p.exitAt)} KST{left && <> · {left}</>}</span>}
        {p.stopNone && <span className="ev-nostop">손절 없음(고정 보유){p.holdH ? ` · ${p.holdH}시간` : ''}</span>}
      </div>
      {sc && (
        <dl className="ev-nums">
          <Cell k="기대 순수익" v={pc(sc.expNetPct)} sub={sc.lo95Pct !== null ? `95% 하한 ${pc(sc.lo95Pct)}` : undefined} tone={sign(sc.lo95Pct)} />
          <Cell k="역행폭 (80%)" v={sc.maePctP80 === null ? '—' : `${sc.maePctP80.toFixed(2)}%`} sub="위험 폭 · 손절 없음" />
          <Cell k="과거 같은 조건" v={sc.nHist === null ? '—' : `${sc.nHist.toLocaleString('en-US')}건`} sub={sc.bucket ? familyName(sc.bucket) : undefined} />
        </dl>
      )}
      {p.reasons.length > 0 && <ol className="ev-why" data-testid="ev-why">{p.reasons.map((w, i) => <li key={i}>{w}</li>)}</ol>}
      <p className="ev-risk" data-testid="ev-risk">{worst !== null ? <>과거 최악 <b>{pc(worst, 1)}</b> 거래가 있었어요 · 손절이 없어 크게 물릴 수 있습니다.</> : <>과거에 큰 손실(손절이 없어 −80%대)이 난 거래가 있었어요 · 손절이 없습니다.</>}</p>
      {tc && (tc.trend !== null || tc.btcR4 !== null) && (
        <p className="ev-ctx" data-testid="ev-ctx">
          {tc.trend !== null && <span>BTC 장세 <b>{TREND_KO[tc.trend] ?? tc.trend}</b></span>}
          {tc.btcR4 !== null && <span>BTC 4h <b>{pc(tc.btcR4 * 100, 1)}</b></span>}
          <span className="tr-dim">참고용 · 진입 조건 아님</span>
        </p>
      )}
      {p.result && (
        <p className="ev-res" data-testid="ev-result">정리 결과 <b className={(p.result.netPct ?? 0) >= 0 ? 'pos' : 'neg'}>{pc(p.result.netPct)}</b> 순 · 펀딩 {pc(p.result.fundingPct, 2)} · BTC {pc(p.result.btcPct)}{p.result.closedAt !== null ? ` · ${kst(p.result.closedAt)} KST` : ''}</p>
      )}
      <details className="sr-fold ev-more" data-testid="ev-more">
        <summary><span className="sr-fold-title">사전등록 · 트리거 값</span><span className="sr-fold-note">{p.prereg?.sha256 ? `해시 ${p.prereg.sha256.slice(0, 8)}…` : '해시 없음'}</span></summary>
        <dl className="ev-kv">
          {p.prereg?.id && <div><dt>사전등록</dt><dd>{p.prereg.id}{p.familyVer ? ` · v${p.familyVer}` : ''}</dd></div>}
          {p.exitRule && <div><dt>정리 규칙</dt><dd>{p.exitRule}</dd></div>}
          {tc && <div><dt>트리거 값</dt><dd>1h z {tc.z1 === null ? '—' : tc.z1.toFixed(1)} · 4h z {tc.z4 === null ? '—' : tc.z4.toFixed(1)} · OI 1h {pc(tc.oi1 === null ? null : tc.oi1 * 100, 1)} · OI 4h {pc(tc.oi4 === null ? null : tc.oi4 * 100, 1)} · ATR {pc(tc.atrPct, 1)}</dd></div>}
          {p.createdAt !== null && <div><dt>생성(봉 마감)</dt><dd>{kst(p.createdAt)} KST</dd></div>}
        </dl>
      </details>
    </li>
  );
}

function BookRow({ b, now, w }: { b: BookSummary; now: number; w: { stopped: boolean; late: boolean } | undefined }) {
  const ci = bookCiText(b, pc);
  const cluster = bookClusterWarning(b);
  const largest = bookLargestClusterText(b);
  return (
    <li className="ev-bk" data-testid={`ev-book-${b.id}`}>
      <b className="ev-bk-name">{b.label}</b>
      <span className="ev-bk-state">{b.stateText ?? (b.state ? GATE_KO[b.state] : '상태 미상')}</span>
      <span>마감 <b>{b.closed ?? '—'}</b> · 진행 <b>{b.open ?? '—'}</b></span>
      <span>평균 <b>{b.meanNetPct === null ? '—' : pc(b.meanNetPct)}</b>{ci && <span className={ci.insufficient ? 'ev-ci-short' : undefined} data-testid="ev-ci"> ({ci.text})</span>}</span>
      {b.clusters && (b.clusters.meanPerClusterPct !== null || b.clusters.meanExLargestClusterPct !== null || largest) && (
        <span className="ev-cl" data-testid="ev-cluster-stats">
          {b.clusters.meanPerClusterPct !== null && <span>시간대 기준 평균 <b data-testid="ev-cl-per">{pc(b.clusters.meanPerClusterPct)}</b></span>}
          {b.clusters.meanExLargestClusterPct !== null && <span>최대 덩어리 빼면 <b data-testid="ev-cl-ex">{pc(b.clusters.meanExLargestClusterPct)}</b></span>}
          {largest && <span>가장 큰 덩어리 <b data-testid="ev-cl-big">{largest}</b></span>}
        </span>
      )}
      {b.checks.length > 0
        ? <span className="ev-chk" data-testid="ev-checks">{b.checks.map((c) => <span key={c.key} className={`en-chip ${c.ok ? 'ok' : 'weak'}`}>{c.ok ? '✓' : '✗'} {c.key}</span>)}</span>
        : <span className="tr-dim">게이트 판정 전</span>}
      <span className="tr-dim">마지막 실행 {b.lastRun ?? '—'}{b.lastRunMs !== null ? ` (${Math.max(0, Math.round((now - b.lastRunMs) / 60_000))}분 전)` : ''}</span>
      {w?.stopped && <span className="ev-badge bad" data-testid="ev-stopped">수집 중단{b.error ? ` · ${b.error}` : ''}</span>}
      {!w?.stopped && w?.late && <span className="ev-badge late" data-testid="ev-late">지연</span>}
      {cluster && <p className="ev-bk-warn" role="note" data-testid="ev-cluster">{cluster}</p>}
    </li>
  );
}

export function EventRankingPanel({ data, error, now }: { data: EventsView | null; error: string | null; now: number }) {
  if (!data) return error ? <div className="en-state tr-down" data-testid="ev-error">이벤트 제안 응답 없음 · {saidError(error)}</div> : null;
  const w = eventWarnings(data, now);
  const live = data.events.filter((r) => r.status === 'triggered' || r.status === 'unknown');
  const closed = data.events.filter((r) => !live.includes(r));
  const card = (p: EventProposal) => <EventCard key={`${p.id}|${p.family}`} p={p} view={data} now={now} bad={w.hash[`${p.id}|${p.family}`] === true} />;
  return (
    <section className="ev" data-testid="ev-panel" aria-label="이벤트 제안">
      <div className="en-props-h">
        <b>이벤트 제안</b> <FamilyTag />
        <span className="tr-dim">점수는 tr-fusion 이 계산한 값 그대로 · 페이퍼 · 추정{data.updated ? ` · 갱신 ${data.updated}` : ''}</span>
        {w.fileStale && <span className="ev-badge late" data-testid="ev-late-file">지연 · {BOOK_STALE_MS / 60_000}분 넘게 갱신 없음</span>}
        {w.anyStopped && <span className="ev-badge bad" data-testid="ev-stopped-any">수집 중단</span>}
      </div>
      {data.state === 'missing' && <p className="en-empty ev-missing" data-testid="ev-missing"><b>파일 없음</b> · 이벤트 제안 파일(fusion-ev/events.json)이 없거나 읽을 수 없어 수집 중단으로 봅니다. 추정하지 않아요. 기존 S/R 제안은 아래에 그대로 있어요.</p>}
      {data.books.length > 0 && <ul className="ev-books" data-testid="ev-books">{data.books.map((b) => <BookRow key={b.id} b={b} now={now} w={w.books[b.id]} />)}</ul>}
      {data.state === 'ready' && data.events.length === 0 && <p className="en-empty" data-testid="ev-none">지금 진행 중인 이벤트 제안 없음 · 조건(1h z ≤ −3 + OI 1h ≤ −2% 등)이 잡히면 여기에 떠요.</p>}
      {live.length > 0 && <ol className="ev-cards" data-testid="ev-live">{live.map(card)}</ol>}
      {closed.length > 0 && (
        <details className="sr-fold ev-closed" data-testid="ev-closed">
          <summary><span className="sr-fold-title">정리됨 · 무효 {closed.length}</span></summary>
          <ol className="ev-cards">{closed.map(card)}</ol>
        </details>
      )}
      <p className="ev-note tr-dim">기존 S/R 제안(융합 랭킹 · 실시간 제안)은 게이트 판정 전까지 아래에 그대로 있어요 · 이벤트형은 사건 뒤 72시간 보유(손절·목표 없음), S/R형은 지지·저항에서 진입(손절·목표 있음).</p>
    </section>
  );
}
