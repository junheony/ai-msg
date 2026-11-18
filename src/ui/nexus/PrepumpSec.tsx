/**
 * 홈 > 빗썸 펌핑 전조 — 별도 워처(60초마다 ~/.local/state/bithumb_prepump/feed.json)가 매긴 '펌핑 전 선행 패턴' 점수 한 장. 모의 기록만.
 *  - 원천: 허브 GET /api/hub/bithumb-prepump(서버 hub/bithumbPrepump.ts, 읽기만). 1분마다 다시 읽는다.
 *  - 헤드라인 = top[0] 의 종목 · 점수(크게)와 매수 5호가 금액(크게). 바로 아래 정하실 일(텔레그램 발송, feed.telegram === 'off' 일 때).
 *  - 순위 목록 = 같은 top 배열 앞 10개(1행이 헤드라인과 같은 종목 — 다른 목록에 다시 싣지 않는다).
 *  - 모의 원장 한 줄 · 보유 표 · 닫힌 거래(접힘) · 홀드아웃 백테스트 한 줄 · 바닥줄(생성 시각 · 스캔 수 · 멈춤).
 */
import { useEffect, useState } from 'react';
import { Empty, Sec } from '../hub/nexusParts';
import { emptyPrepumpView, isStale, kstClock, krw, krwSigned, pctSigned, price, STATE_LABEL, times, won, type PrepumpFeed, type PrepumpRow, type PrepumpView } from '../../shared/bithumb-prepump';
import './bithumb-prepump.css';

export const PREPUMP_URL = '/api/hub/bithumb-prepump';
const POLL_MS = 60_000;
/** 순위 목록에 보이는 최대 행 수. */
export const PREPUMP_LIST_MAX = 10;

const tone = (v: number | null): string => (v === null || v === 0 ? '' : v > 0 ? 'pos' : 'neg');

/** 헤드라인 — top[0] 하나. */
function Head({ r }: { r: PrepumpRow }) {
  return (
    <div className="pp-head" data-testid="nx-prepump-head">
      <div className="pp-hero">
        <span className="pp-hsym" data-testid="nx-prepump-head-sym">{r.sym}</span>
        <b className={`pp-hscore pp-st-${r.state}`} data-testid="nx-prepump-head-score">{r.score}<small>점</small></b>
        <span className="pp-hamt">60분 거래대금 <b data-testid="nx-prepump-head-krw60">{krw(r.krw60)}</b>{r.vr60 !== null && <> · 평소 <b>{times(r.vr60)}</b></>}</span>
      </div>
      <p className="pp-mean"><span className="pp-hname" title={r.name}>{r.name}</span><span>펌핑 전 선행 패턴 점수 1위 (모의 기록만)</span></p>
    </div>
  );
}

function List({ top }: { top: PrepumpRow[] }) {
  const rows = top.slice(0, PREPUMP_LIST_MAX);
  return (
    <div className="pp-list" role="table" aria-label={`점수 순위 ${rows.length}개`}>
      <div className="pp-row pp-th" role="row">
        <span role="columnheader" className="pp-c-rank">#</span>
        <span role="columnheader" className="pp-c-name">종목</span>
        <span role="columnheader" className="pp-c-score">점수</span>
        <span role="columnheader" className="pp-c-bid">60분 대금</span>
        <span role="columnheader" className="pp-c-ret">15분</span>
        <span role="columnheader" className="pp-c-why">이유</span>
      </div>
      {rows.map((r, i) => (
        <div className="pp-row" role="row" key={r.sym} data-testid="nx-prepump-row">
          <span role="cell" className="pp-c-rank">{i + 1}</span>
          <span role="cell" className="pp-c-name" title={r.name ? `${r.sym} ${r.name}` : r.sym}>
            <b className="pp-sym" data-testid="nx-prepump-row-sym">{r.sym}</b>
            {r.name && <span className="pp-name">{r.name}</span>}
          </span>
          <span role="cell" className="pp-c-score">
            <b className={`pp-score pp-st-${r.state}`} data-testid="nx-prepump-row-score">{r.score}</b>
            <span className={`pp-chip pp-st-${r.state}`}>{STATE_LABEL[r.state]}</span>
          </span>
          <span role="cell" className="pp-c-bid" title={r.bid_krw !== null ? `매수 5호가 ${krw(r.bid_krw)}${r.bid_x !== null ? ` (평소 ${times(r.bid_x)})` : ''}` : undefined}>{krw(r.krw60)}{r.vr60 !== null && <small> {times(r.vr60)}</small>}</span>
          <span role="cell" className={`pp-c-ret ${tone(r.ret15_pct)}`}>{pctSigned(r.ret15_pct)}</span>
          <span role="cell" className="pp-c-why" title={r.reasons.join('\n')}>{r.reasons[0] ?? '—'}</span>
        </div>
      ))}
    </div>
  );
}

function Paper({ p }: { p: NonNullable<PrepumpFeed['paper']> }) {
  const s = p.stats;
  const nOpen = s.open ?? p.open.length;
  return (
    <div className="pp-paper" data-testid="nx-prepump-paper">
      <p className="pp-sub">모의 원장 <span className="pp-lane">{p.lane || 'bithumb_prepump'}{s.since ? ` · ${s.since}부터` : ''}</span></p>
      <p className="pp-stats" data-testid="nx-prepump-stats">
        보유 <b>{nOpen}</b> · 거래 <b>{s.trades ?? '—'}</b> · 승 <b>{s.wins ?? '—'}</b> · 손익 <b className={tone(s.pnl_krw)}>{won(krwSigned(s.pnl_krw))}</b>
      </p>
      {p.open.length > 0 && (
        <div className="pp-tbl-wrap">
          <table className="pp-tbl" data-testid="nx-prepump-open">
            <thead><tr><th>종목</th><th>진입가</th><th>목표 / 손절</th><th>평가</th></tr></thead>
            <tbody>
              {p.open.map((o, i) => (
                <tr key={`${o.sym}#${i}`}>
                  <td className="pp-tsym">{o.sym}</td>
                  <td>{price(o.entry_px)}</td>
                  <td>{price(o.tp_px)} / {price(o.sl_px)}</td>
                  <td className={tone(o.upnl_pct)}>{pctSigned(o.upnl_pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {p.closed.length > 0 && (
        <details className="pp-closed" data-testid="nx-prepump-closed">
          <summary data-testid="nx-prepump-closed-sum">{s.trades !== null && s.trades !== undefined && s.trades > p.closed.length ? `닫힌 거래 최근 ${p.closed.length}건 (전체 ${s.trades}건)` : `닫힌 거래 ${p.closed.length}건`}</summary>
          <div className="pp-tbl-wrap">
            <table className="pp-tbl">
              <thead><tr><th>종목</th><th>진입 → 청산</th><th>손익</th><th>이유</th></tr></thead>
              <tbody>
                {[...p.closed].reverse().map((c, i) => (
                  <tr key={`${c.sym}#${i}`}>
                    <td className="pp-tsym">{c.sym}</td>
                    <td>{price(c.entry_px)} → {price(c.exit_px)}</td>
                    <td className={tone(c.pnl_krw)}>{krwSigned(c.pnl_krw)} <small>{pctSigned(c.pnl_pct)}</small></td>
                    <td>{c.why || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

function Backtest({ f }: { f: PrepumpFeed }) {
  const b = f.backtest;
  if (!b && f.alerts_expected_per_day === null) return null;
  return (
    <p className="pp-bt" data-testid="nx-prepump-bt">
      {b && <>
        <span>{b.period || '홀드아웃'}</span>
        <span>{b.trades ?? '—'}건 · 승률 {b.win_rate_pct === null ? '—' : `${b.win_rate_pct}%`}</span>
        <span>손익 <b className={tone(b.pnl_krw)}>{won(krwSigned(b.pnl_krw))}</b> · 평균 {pctSigned(b.avg_pct)}</span>
        {b.fp_per_day !== null && <span>헛신호 하루 {b.fp_per_day}건</span>}
      </>}
      {f.alerts_expected_per_day !== null && <span>예상 알림 하루 {f.alerts_expected_per_day}건</span>}
      {b?.note && <small className="pp-bt-note">{b.note}</small>}
    </p>
  );
}

function Foot({ f, stale, now }: { f: PrepumpFeed | null; stale: boolean; now: number }) {
  return (
    <p className="pp-foot" data-testid="nx-prepump-foot">
      {stale && <span className="pp-stale" data-testid="nx-prepump-stale">멈춤</span>}
      <span>생성 {kstClock(f?.generated_at, now)}</span>
      {f?.scan.symbols !== null && f?.scan.symbols !== undefined && <span>스캔 {f.scan.symbols}종목{f.scan.with_book !== null ? ` (호가 ${f.scan.with_book})` : ''}</span>}
      {f?.scan.data_lag_s !== null && f?.scan.data_lag_s !== undefined && <span>데이터 지연 {f.scan.data_lag_s}초</span>}
      {f?.rule.name && <span>{f.rule.name}{f.rule.signal_at !== null ? ` · 신호 ${f.rule.signal_at}점↑` : ''}</span>}
    </p>
  );
}

export function PrepumpCard({ v, now }: { v: PrepumpView; now: number }) {
  const f = v.feed;
  const stale = isStale(f?.generated_at, now);
  const top = f?.top ?? [];
  const head = top[0];
  const note = v.error ? '피드 못 읽음' : !f ? '피드 없음' : `모의 기록만 · ${top.length}종목 점수`;
  return (
    <Sec title="빗썸 펌핑 전조" testid="nx-prepump" note={note}>
      {head && <Head r={head} />}
      {f?.telegram === 'off' && (
        <p className="pp-decide" data-testid="nx-prepump-decide"><b>정하실 일</b> 텔레그램 발송 연결 — 오너 승인 전, 지금은 기록만</p>
      )}
      {v.error ? <Empty text={`펌핑 전조 피드를 읽지 못했어요 (${v.error}). 다음 갱신에 다시 읽어요.`} />
        : !f ? <Empty text="워처 피드가 아직 없어요. 워처가 feed.json 을 쓰면 1분 안에 여기 보여요." />
        : top.length === 0 ? <Empty text="점수를 매긴 종목이 없어요." />
        : <List top={top} />}
      {f?.paper && <Paper p={f.paper} />}
      {f && <Backtest f={f} />}
      <Foot f={f} stale={stale} now={now} />
    </Sec>
  );
}

/** 자료를 부르는 겉 — 어댑터가 없는 서버(404)·게스트(403)에서는 카드를 숨긴다. */
export function PrepumpSec({ now }: { now: number }) {
  const [v, setV] = useState<PrepumpView | null | 'none'>(null);
  useEffect(() => {
    let on = true;
    const load = () => fetch(PREPUMP_URL, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : r.status === 404 || r.status === 403 || r.status === 401 ? 'none' : { error: `HTTP ${r.status}` }))
      .then((j) => {
        if (!on) return;
        if (j === 'none') setV('none');
        else if (j && typeof j.ready === 'boolean' && (j.feed === null || (typeof j.feed === 'object' && Array.isArray(j.feed.top)))) setV(j as PrepumpView);
        else setV(emptyPrepumpView(typeof j?.error === 'string' ? j.error : '응답 형식 오류'));
      })
      .catch(() => { if (on) setV((cur) => (cur && cur !== 'none' ? cur : 'none')); });
    load();
    const t = setInterval(load, POLL_MS);
    return () => { on = false; clearInterval(t); };
  }, []);
  if (v === null || v === 'none') return null;
  return <PrepumpCard v={v} now={now} />;
}
export default PrepumpSec;
