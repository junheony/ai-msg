/**
 * 이벤트 제안 — tr-fusion M2 (paper only). 시간 청산형 제안(손절·목표 없이 N시간 보유 후 정리)의 카드 목록.
 * 점수(기대 순수익 · 하한 · 역행폭 · R:R)·이유·검증 상태는 tr-fusion 이 계산한 값을 그대로 보여 줄 뿐, MSG 는 계산하지 않는다.
 * 주문 · 버튼 · 제어 없음. 파일이 없거나 필드가 빠져도 그려진다 (event-proposals.ts 가 느슨하게 읽는다).
 * 기존 S/R 제안(융합 랭킹 · 실시간 제안)은 게이트 판정 전까지 아래에 그대로 있고, 가족 표시(이벤트 / S/R)로 구분한다.
 */
import type { EventForward, EventProposal, EventRanking, EventStatus } from '../../../shared/event-proposals';
import { EVENT_FAMILY_KO, EVENT_VERIFY_KO } from '../../../shared/event-proposals';
import { saidError } from '../plain';
import { precisionOf } from '../replay/ReplayChart';
import { expiryLeft } from './planView';

const DIR_KO = { LONG: '롱', SHORT: '숏' } as const;
const STATUS_KO: Record<EventStatus, string> = { pending: '대기', holding: '보유 중', closed: '정리됨', expired: '만료', invalidated: '무효', unknown: '상태 미상' };
const kst = (ms: number): string => { const t = new Date(ms + 9 * 3_600_000).toISOString(); return `${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11, 16)}`; };
const px = (v: number | null, ref?: number | null): string => (v === null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: precisionOf(ref ?? v), maximumFractionDigits: precisionOf(ref ?? v) }));
const pc = (v: number | null, d = 1): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
const n1 = (v: number | null, d = 1): string => (v === null ? '—' : v.toFixed(d));
export const familyName = (f: string): string => EVENT_FAMILY_KO[f] ?? f;

/** 가족 표시 — 이벤트 / S/R. 색만으로 구분하지 않고 글자도 다르다. */
export function FamilyTag({ kind }: { kind: 'event' | 'sr' }) {
  return <span className={`fam-tag ${kind}`} title={kind === 'event' ? '이벤트형: 청산성 급락 같은 사건이 나면 N시간 보유' : 'S/R형: 지지·저항 레벨에서 진입, 손절·목표가 있음'}>{kind === 'event' ? '이벤트' : 'S/R'}</span>;
}

function HoldBar({ p, now }: { p: EventProposal; now: number }) {
  const start = p.firedAt ?? p.createdAt;
  if (start === null || p.exitAt === null || !(p.exitAt > start)) return null;
  const done = p.status === 'closed' || p.status === 'expired' || p.status === 'invalidated';
  const frac = done ? 1 : Math.min(1, Math.max(0, (now - start) / (p.exitAt - start)));
  return <div className="ev-hold" aria-hidden="true"><span className="ev-hold-fill" style={{ width: `${(frac * 100).toFixed(1)}%` }} /></div>;
}

function Cell({ k, v, sub, tone }: { k: string; v: string; sub?: string; tone?: 'ok' | 'bad' }) {
  return <div className={tone}><dt>{k}</dt><dd>{v}{sub && <small>{sub}</small>}</dd></div>;
}

export function EventCard({ p, now }: { p: EventProposal; now: number }) {
  const sc = p.score, left = p.status === 'pending' || p.status === 'holding' ? expiryLeft(p.exitAt, now) : null;
  const sign = (v: number | null): 'ok' | 'bad' | undefined => (v === null ? undefined : v > 0 ? 'ok' : 'bad');
  const o = p.context?.owner, cx = p.context, tc = p.triggerCtx;
  return (
    <li className={`ev-card ${p.dir.toLowerCase()} s-${p.status}${p.verify === 'failed' ? ' failed' : ''}`} data-testid={`ev-card-${p.id}`}>
      <div className="ev-top">
        <b className="en-sym">{p.sym}</b>
        <span className={`en-dir ${p.dir.toLowerCase()}`}>{DIR_KO[p.dir]}</span>
        <FamilyTag kind="event" />
        <span className="ev-fam" data-testid="ev-family">{familyName(p.family)}</span>
        <span className="en-r ev-rr" data-testid="ev-rr" title="tr-fusion 이 계산한 값 — 기대 순수익 ÷ 역행폭(80%)">{sc?.rr != null ? sc.rr.toFixed(2) : '—'}<small>R:R 점수</small></span>
      </div>
      <div className="ev-sub">
        {p.verify && <span className={`en-vf ${p.verify}`} data-testid="ev-verify">{EVENT_VERIFY_KO[p.verify]}</span>}
        <span className={`en-st ev-st st-${p.status === 'holding' ? 'triggered' : p.status === 'pending' ? 'pending' : p.status}`}>{STATUS_KO[p.status]}</span>
        {p.entry !== null && <span className="en-px">진입 {px(p.entry)}</span>}
        {p.exitAt !== null && p.status !== 'closed' && <span className="ev-exit">정리 {kst(p.exitAt)}{left && <> · {left}</>}</span>}
        {p.stop?.price == null && <span className="ev-nostop">손절 없음{p.holdH ? ` · ${p.holdH}시간 보유` : ''}</span>}
      </div>
      <HoldBar p={p} now={now} />
      {sc && (
        <dl className="ev-nums">
          <Cell k="기대 순수익 하한" v={pc(sc.lo95Pct)} sub={sc.expNetPct !== null ? `평균 ${pc(sc.expNetPct)}` : undefined} tone={sign(sc.lo95Pct)} />
          <Cell k="역행폭 (80%)" v={sc.maePctP80 === null ? '—' : `${sc.maePctP80.toFixed(1)}%`} sub="보유 중 최대 하락" />
          <Cell k="과거 같은 조건" v={sc.nHist === null ? '—' : `${sc.nHist.toLocaleString('en-US')}건`} sub={sc.bucket ?? undefined} />
        </dl>
      )}
      {p.reasons.length > 0 && <ol className="ev-why" data-testid="ev-why">{p.reasons.map((w, i) => <li key={i}>{w}</li>)}</ol>}
      {(o?.distAtr != null || (cx?.flags.length ?? 0) > 0) && (
        <p className="ev-ctx" data-testid="ev-ctx">
          {o?.distAtr != null && <span>오너 레벨 맥락: 가장 가까운 선까지 <b>{o.distAtr.toFixed(1)} ATR</b>{o.src ? ` · ${o.src}` : ''}</span>}
          {cx?.flags.map((f) => <span key={f} className="en-chip weak">{f}</span>)}
        </p>
      )}
      {p.result && (
        <p className="ev-res" data-testid="ev-result">정리 결과 <b className={(p.result.netPct ?? 0) >= 0 ? 'pos' : 'neg'}>{pc(p.result.netPct)}</b> 순 · 총 {pc(p.result.grossPct)} · 펀딩 {pc(p.result.fundingPct, 2)} · BTC {pc(p.result.btcPct)}</p>
      )}
      {p.forward && <p className="ev-fwd">전진 페이퍼 {fwdLine(p.forward)}</p>}
      <details className="sr-fold ev-more" data-testid="ev-more">
        <summary><span className="sr-fold-title">사전등록 · 트리거 값 · 장세</span><span className="sr-fold-note">{p.prereg?.sha256 ? `해시 ${p.prereg.sha256.slice(0, 8)}…` : '해시 없음'}</span></summary>
        <dl className="ev-kv">
          {p.prereg?.id && <div><dt>사전등록</dt><dd>{p.prereg.id}{p.familyVer ? ` · v${p.familyVer}` : ''}</dd></div>}
          {p.exitRule && <div><dt>정리 규칙</dt><dd>{p.exitRule}</dd></div>}
          {tc && <div><dt>트리거 값</dt><dd>1h z {n1(tc.z1)} · 1h 수익률 {pc(tc.r1 === null ? null : tc.r1 * 100)} · ATR {pc(tc.atrPct)} · OI 1h {pc(tc.oiChg1h === null ? null : tc.oiChg1h * 100)}</dd></div>}
          {cx?.regime && <div><dt>장세</dt><dd>BTC {cx.regime.trend ?? '—'} · 변동성 {cx.regime.volTercile ?? '—'}분위 · BTC 4h {pc(cx.regime.btc4h)}{cx.regime.marketFlush ? ' · 시장 동반 급락' : ''}</dd></div>}
          {cx && (cx.fundingZ !== null || cx.basisZ !== null || cx.lsTopZ !== null) && <div><dt>쏠림(참고)</dt><dd>펀딩 z {n1(cx.fundingZ)} · 베이시스 z {n1(cx.basisZ)} · 롱숏비 z {n1(cx.lsTopZ)}</dd></div>}
          {p.createdAt !== null && <div><dt>생성</dt><dd>{kst(p.createdAt)}</dd></div>}
        </dl>
      </details>
    </li>
  );
}

const fwdLine = (f: EventForward): string => `${f.n ?? '—'}건 · 평균 ${pc(f.meanPct)} · 하한 ${pc(f.lo95Pct)}`;

export function EventRankingPanel({ data, error, now }: { data: EventRanking | null; error: string | null; now: number }) {
  if (!data) return error ? <div className="en-state tr-down" data-testid="ev-error">이벤트 제안 응답 없음 · {saidError(error)}</div> : null;
  const live = data.rows.filter((r) => r.status === 'pending' || r.status === 'holding' || r.status === 'unknown');
  const closed = data.rows.filter((r) => !live.includes(r));
  const head = data.state === 'missing' ? '아직 이벤트 제안 파일 없음' : `${data.atKst ?? (data.at ? kst(data.at) : '—')}${data.state === 'stale' ? ' · 2시간 넘게 갱신 없음' : ''}`;
  return (
    <section className="ev" data-testid="ev-panel" aria-label="이벤트 제안">
      <div className="en-props-h"><b>이벤트 제안</b> <FamilyTag kind="event" /> <span className="tr-dim">점수는 tr-fusion 이 계산한 값 그대로 · 페이퍼 · 추정 · {head}</span></div>
      {Object.keys(data.forward).length > 0 && <ul className="ev-fam-fwd" data-testid="ev-forward">{Object.entries(data.forward).map(([k, f]) => <li key={k}><b>{familyName(k)}</b> 전진 페이퍼 {fwdLine(f)}</li>)}</ul>}
      {data.state === 'missing' && <p className="en-empty" data-testid="ev-missing">tr-fusion 이 이벤트 제안을 내보내면 여기에 떠요. 기존 S/R 제안은 아래에 그대로 있어요.</p>}
      {data.state !== 'missing' && data.rows.length === 0 && <p className="en-empty" data-testid="ev-none">지금 이벤트 제안 없음 · 청산성 급락(1h z ≤ −3 + OI 1h ≤ −2%)이 잡히면 여기에 떠요.</p>}
      {live.length > 0 && <ol className="ev-cards" data-testid="ev-live">{live.map((p) => <EventCard key={p.id} p={p} now={now} />)}</ol>}
      {closed.length > 0 && (
        <details className="sr-fold ev-closed" data-testid="ev-closed">
          <summary><span className="sr-fold-title">정리됨 · 만료 {closed.length}</span></summary>
          <ol className="ev-cards">{closed.map((p) => <EventCard key={p.id} p={p} now={now} />)}</ol>
        </details>
      )}
      <p className="ev-note tr-dim">기존 S/R 제안은 게이트 판정 전까지 아래에 그대로 있어요 · 가족 표시로 구분해요 · <FamilyTag kind="event" /> 사건 뒤 N시간 보유 · <FamilyTag kind="sr" /> 지지·저항에서 진입, 손절·목표 있음.</p>
    </section>
  );
}
