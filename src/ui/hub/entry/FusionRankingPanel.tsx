/**
 * 융합 제안 랭킹 — tr-fusion's live paper proposals, best expected net R first: coin, setup, R:R to T1/T2, score (EV R), win rate,
 * Kelly size and its dollar risk on the 40k paper book, entry/stop/targets and age. Estimates only (추정); no order, no control.
 */
import type { FusionRanking } from '../../../shared/fusion-ranking';
import { saidError } from '../plain';
import { FamilyTag } from './EventRankingPanel';
import { precisionOf } from '../replay/ReplayChart';

const DIR_KO = { LONG: '롱', SHORT: '숏' } as const;
const SETUP_KO: Record<string, string> = { breakout: '돌파', sweep_reclaim: '스윕 회복', retest_reject: '재테스트 실패', zone_touch: '구간 터치' };
const f = (v: number | null, d = 2): string => (v === null ? '—' : v.toFixed(d));
const r = (v: number | null): string => (v === null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}R`);
const pc = (v: number | null, d = 0): string => (v === null ? '—' : `${(v * 100).toFixed(d)}%`);
const px = (v: number | null, ref: number | null): string => (v === null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: precisionOf(ref ?? v), maximumFractionDigits: precisionOf(ref ?? v) }));
const age = (m: number): string => (m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간 ${m % 60}분`);

export function FusionRankingPanel({ data, error }: { data: FusionRanking | null; error: string | null }) {
  if (!data) return error ? <div className="en-state tr-down" data-testid="fusion-error">융합 랭킹 응답 없음 · {saidError(error)}</div> : null;
  const head = data.state === 'missing' ? '아직 랭킹 파일 없음' : `${data.atKst ?? '—'}${data.state === 'stale' ? ' · 2시간 넘게 갱신 없음' : ''} · 가상 NAV $${data.nav?.toLocaleString('en-US', { maximumFractionDigits: 0 }) ?? '—'} · 열린 위험 ${f(data.openRiskPct)}% · 관망 ${data.watchCount}건`;
  return (
    <section className="en-props" aria-label="융합 제안 랭킹 (추정)" data-testid="fusion-ranking">
      <div className="en-props-h"><b>융합 제안 랭킹</b> <FamilyTag kind="sr" /> <span className="tr-dim">점수=기대 순R · 페이퍼 · 추정 · {head}</span></div>
      {data.rows.length === 0 ? <div className="tr-dim" data-testid="fusion-empty">지금 기대값이 0보다 큰 제안 없음</div> : (
        <div className="en-fusion-wrap" role="region" aria-label="융합 제안 랭킹 표" tabIndex={0}>
        <table className="en-fusion" data-testid="fusion-table">
          <thead><tr><th>#</th><th>코인</th><th>셋업</th><th>상태</th><th>점수</th><th>손익비 T1/T2</th><th>승률</th><th>켈리(위험$)</th><th>진입</th><th>손절</th><th>T1</th><th>T2</th><th>경과</th></tr></thead>
          <tbody>
            {data.rows.map((x) => (
              <tr key={`${x.coin}-${x.rank}`} title={`${x.why.join(' · ')}${x.ownerLevel ? ' · 오너 레벨 근접' : ''}${x.validated ? '' : ' · 검증 전(최소 사이즈)'}${x.validUntil ? ` · 유효 ${x.validUntil}` : ''}`}>
                <td>{x.rank}</td><td>{x.coin}</td><td>{DIR_KO[x.dir]} {SETUP_KO[x.setup] ?? x.setup}</td><td>{x.status}</td><td>{r(x.score)}</td>
                <td>{f(x.rr1, 1)}/{f(x.rr2, 1)}</td><td>{pc(x.pWin)}</td><td>{pc(x.kelly, 2)} (${f(x.riskUsd, 0)})</td>
                <td>{px(x.entry, x.entry)}</td><td>{px(x.stop, x.entry)}</td><td>{px(x.t1, x.entry)}</td><td>{px(x.t2, x.entry)}</td><td>{age(x.ageMin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </section>
  );
}
