/**
 * UPDOWN 모의거래 화면. 한눈에: 누적 손익 · 오늘 · 승률 + 누적 그래프, 그 아래 움직이는 전략 목록(손익 큰 순).
 * 거래 없는 전략과 비교용 전략은 접힌 칸. 자세한 숫자는 줄을 눌러 펼친다.
 * 색은 손익(초록/빨강)과 상태 점에만 쓰고, 상태는 글자도 같이 적는다. 실주문 없음 · 전부 가상 $100 고정.
 */
import { Gauge } from './game/Gauge';
import './game/game.css';
import { useId } from 'react';
import type { UdPoint, UdStrategy, UpdownPaperView } from '../../shared/updown-paper';
import { relTime } from './time';
import './updown-paper.css';

const MINUS = '\u2212';
export const usd = (v: number): string => `${v > 0 ? '+' : v < 0 ? MINUS : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`;
const pct = (v: number | null, d = 1): string => (v === null ? '—' : `${(v * 100).toFixed(d)}%`);
const signedPct = (v: number | null): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? MINUS : ''}${(Math.abs(v) * 100).toFixed(1)}%`);
const tone = (v: number): string => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const hhmm = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(11, 16);
const mmdd = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(5, 10);

/** Cumulative P&L as a quiet area line. x = time (start of the first trade → now), y includes zero. */
export function EquityChart({ points, now }: { points: UdPoint[]; now: number }) {
  const id = useId();
  const first = points[0], lastPt = points[points.length - 1];
  if (!first || !lastPt) return null;
  const t0 = first.t - 60_000;
  const t1 = Math.max(now, lastPt.t + 60_000);
  const vals = points.map((p) => p.v);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const pad = (hi - lo || 1) * 0.12;
  const W = 600, H = 120;
  const x = (t: number): number => ((t - t0) / (t1 - t0)) * W;
  const y = (v: number): number => H - ((v - (lo - pad)) / (hi - lo + pad * 2)) * H;
  // a step line: the value holds until the next settled trade
  let d = `M${x(t0).toFixed(1)} ${y(0).toFixed(1)}`;
  let prev = 0;
  for (const p of points) { d += ` L${x(p.t).toFixed(1)} ${y(prev).toFixed(1)} L${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`; prev = p.v; }
  d += ` L${x(t1).toFixed(1)} ${y(prev).toFixed(1)}`;
  const area = `${d} L${x(t1).toFixed(1)} ${y(0).toFixed(1)} L${x(t0).toFixed(1)} ${y(0).toFixed(1)} Z`;
  const last = lastPt.v;
  const cls = tone(last);
  return (
    <figure className={`ud-chart ${cls}`} aria-labelledby={id}>
      <figcaption id={id} className="ud-sr">누적 손익 그래프</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`누적 손익 ${usd(last)}, 정산 ${points.length}건`}>
        <line className="ud-zero" x1="0" x2={W} y1={y(0)} y2={y(0)} />
        <path className="ud-area" d={area} />
        <path className="ud-line" d={d} />
        <path className="ud-end" d={`M${x(t1).toFixed(1)} ${y(prev).toFixed(1)}h0`} />
      </svg>
      <div className="ud-chart-x" aria-hidden="true"><span>{mmdd(t0) === mmdd(t1) ? hhmm(t0) : `${mmdd(t0)} ${hhmm(t0)}`}</span><span>지금</span></div>
    </figure>
  );
}

function Dots({ recent }: { recent: number[] }) {
  if (recent.length === 0) return <span className="ud-muted">—</span>;
  return <span className="ud-dots" role="img" aria-label={`최근 ${recent.length}건: ${recent.map((p) => (p > 0 ? '승' : '패')).join(' ')}`}>{recent.map((p, i) => <i key={i} className={p > 0 ? 'w' : 'l'} />)}</span>;
}

function Row({ s }: { s: UdStrategy }) {
  const stopLeft = s.stopFrom !== null && s.n < s.stopFrom ? `거래 ${s.stopFrom}건부터 판단 (지금 ${s.n}건)` : s.stopFrom !== null ? '판단 중' : '없음';
  return (
    <details className="ud-row" data-testid="ud-row" data-strategy={s.id}>
      <summary>
        <span className="ud-name"><span className="ud-title"><b>{s.label}</b>{s.stop && <em className="ud-flag">중지 기준 도달</em>}</span>{s.blurb ? <span className="ud-blurb">{s.blurb}</span> : <span className="ud-lane">{s.lane}</span>}</span>
        <span className="ud-c ud-n">{s.n}건</span>
        <span className="ud-c ud-wl">{s.n > 0 ? `${s.w}승 ${s.l}패` : '—'}</span>
        <span className="ud-c ud-rate">{pct(s.winRate, 0)}</span>
        <span className={`ud-c ud-pnl ${s.n > 0 ? tone(s.pnl) : 'flat'}`}>{s.n > 0 ? usd(s.pnl) : '—'}</span>
        <span className="ud-c ud-sig">{s.lastSignal ?? '—'}</span>
        <svg className="ud-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" /></svg>
      </summary>
      <div className="ud-more">
        <p className="ud-rule">{s.rule}</p>
        <dl className="ud-facts">
          <div><dt>승률</dt><dd>{pct(s.winRate)}</dd></div>
          <div><dt>평균 배당률</dt><dd>{s.avgPayout === null ? '—' : `${(s.avgPayout * 100).toFixed(0)}%`}</dd></div>
          <div><dt>거래당 평균 손익률</dt><dd className={s.ev === null ? '' : tone(s.ev)}>{signedPct(s.ev)}</dd></div>
          <div><dt>오늘</dt><dd className={s.todayN > 0 ? tone(s.todayPnl) : ''}>{s.todayN > 0 ? `${usd(s.todayPnl)} · ${s.todayN}건` : '—'}</dd></div>
          <div><dt>마지막 신호</dt><dd>{s.lastSignal ?? '—'}</dd></div>
          <div><dt>중지 판단</dt><dd>{s.stop ? '기준 도달 (기록만, 멈추지 않음)' : stopLeft}</dd></div>
          <div className="wide"><dt>최근 결과</dt><dd><Dots recent={s.recent} /></dd></div>
        </dl>
      </div>
    </details>
  );
}

function ListHead() {
  return (
    <div className="ud-head" aria-hidden="true">
      <span className="ud-name">전략</span><span className="ud-c ud-n">거래</span><span className="ud-c ud-wl">결과</span><span className="ud-c ud-rate">승률</span><span className="ud-c ud-pnl">손익</span><span className="ud-c ud-sig">마지막 신호</span><span className="ud-chev-sp" />
    </div>
  );
}

export function UpdownPaper({ v, now }: { v: UpdownPaperView; now: number }) {
  const h = v.hero;
  const before = v.phase === 'before';
  const empty = h.n === 0;
  const beat = h.winRate !== null && h.breakEven !== null ? h.winRate >= h.breakEven : null;
  return (
    <section className="ud" data-testid="updown-paper" aria-label="UPDOWN 모의거래">
      <div className="ud-hero">
        <div className="ud-hero-main">
          <p className="ud-label">누적 손익 <span className="ud-muted">· 가상 $100씩</span></p>
          <p className={`ud-big ${empty ? 'flat' : tone(h.pnl)}`} data-testid="ud-pnl">{empty ? '—' : usd(h.pnl)}</p>
          {empty && <p className="ud-sub">{before ? `${v.windowText} (KST)에 시작해요` : '아직 정산된 거래가 없어요'}</p>}
          {!empty && (
            <dl className="ud-stats">
              <div><dt>오늘</dt><dd className={tone(h.todayPnl)}>{usd(h.todayPnl)}</dd></div>
              <div><dt>승률</dt><dd>{pct(h.winRate)}</dd></div>
              <div><dt>거래</dt><dd>{h.n}<span className="ud-unit">건</span></dd></div>
            </dl>
          )}
          {!empty && h.winRate !== null && <Gauge testId="ud-winrate" label="승률" valueText={pct(h.winRate)} pct={h.winRate * 100} tick={h.breakEven === null ? 50 : h.breakEven * 100} warnAt={101} badAt={101} />}
          {!empty && <p className="ud-sub">{h.w}승 {h.l}패{h.breakEven !== null && <> · 본전 승률 {pct(h.breakEven, 0)}{beat === null ? '' : beat ? ' 넘음' : ' 못 미침'}</>}</p>}
        </div>
        {!empty && <EquityChart points={v.series} now={now} />}
      </div>
      {!empty && h.uniqueN !== null && h.uniquePnl !== null && (
        <p className="ud-overlap" data-testid="ud-overlap">여러 전략이 같은 시각·같은 방향 베팅을 겹쳐 잡아요. 한 번씩만 세면 {h.uniqueN}건 · {h.uniqueW}승 {h.uniqueN - (h.uniqueW ?? 0)}패 · <b className={tone(h.uniquePnl)}>{usd(h.uniquePnl)}</b></p>
      )}

      {v.active.length > 0 && (
        <div className="ud-block">
          <h2 className="ud-h">전략별 성적 <span className="ud-muted">{v.active.length}개 · 손익 큰 순</span></h2>
          <div className="ud-list" role="group" aria-label="전략별 성적">
            <ListHead />
            {v.active.map((s) => <Row key={s.id} s={s} />)}
          </div>
        </div>
      )}

      <div className="ud-folds">
      {v.idle.length > 0 && (
        <details className="ud-fold" data-testid="ud-idle">
          <summary><span>아직 거래가 없는 전략 <b>{v.idle.length}</b>개</span><svg className="ud-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" /></svg></summary>
          <p className="ud-fold-note">신호가 아직 한 번도 안 나왔어요. 나오면 위 목록으로 올라와요.</p>
          <ul className="ud-idle">{v.idle.map((s) => <li key={s.id}><b>{s.label}</b>{s.blurb ? <span className="ud-blurb">{s.blurb}</span> : <span className="ud-lane">{s.lane}</span>}</li>)}</ul>
        </details>
      )}

      {v.compare.length > 0 && (
        <details className="ud-fold" data-testid="ud-compare">
          <summary><span>비교용 전략 <b>{v.compare.length}</b>개 <span className="ud-muted">· 합계에 넣지 않아요</span></span><svg className="ud-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" /></svg></summary>
          <p className="ud-fold-note">위 전략과 같은 신호를 조금 다르게 돌려 보는 기록이라, 같은 거래가 두 번 세어지지 않게 뺐어요.</p>
          <div className="ud-list" role="group" aria-label="비교용 전략">
            <ListHead />
            {v.compare.map((s) => <Row key={s.id} s={s} />)}
          </div>
        </details>
      )}

      </div>

      <p className="ud-foot" data-testid="ud-foot">
        <span className={`ud-dot ${v.runner.ok ? 'ok' : 'bad'}`} aria-hidden="true" />
        <span>{v.runner.text}{v.runner.pending > 0 && ` · 진행 중 ${v.runner.pending}건`} · 갱신 {relTime(v.asOf, now)} · 실주문 없음 · 기간 {v.windowText} (KST)</span>
      </p>
    </section>
  );
}
