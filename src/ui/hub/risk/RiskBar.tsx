/**
 * Trading room · 리스크 바 (표시·알림 전용 — 주문은 나가지 않음). L1: 한 줄 판정. L2: 일/주/고점 소진율 · 슬리브 · 같이 움직이는
 * 묶음. L3(접힘): 타점별 권장 크기. 실잔고는 실측, 40% 슬리브 등 비율은 정책(추정). 버튼·입력 없음.
 */
import type { RiskView } from '../../../shared/risk-types';
import { Why } from '../HudParts';
import type { LimitRow, LimitState } from '../../../shared/risk-sizing';
import type { RiskFeed } from './api';
import './risk.css';
import { Gauge } from '../game/Gauge';
import '../game/game.css';

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
const usd = (v: number | null | undefined, d = 0): string => (ok(v) ? `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}` : '—');
const px = (v: number): string => (v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(3) : v.toPrecision(4));
const NAME: Record<LimitRow['key'], string> = { day: '오늘', week: '이번 주', drawdown: '고점 대비' };
const LIMIT_TXT: Record<LimitRow['key'], string> = { day: '한도 −3%', week: '한도 −8%', drawdown: '한도 −20% (슬리브 절반)' };
const TONE: Record<LimitState, string> = { ok: 'ok', near: 'warn', hit: 'bad', off: 'off' };
const sgnPct = (v: number | null): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`);

function verdict(v: RiskView): { tone: string; text: string } {
  if (v.state === 'no_account') return { tone: 'off', text: '자산을 아직 못 읽어 리스크를 못 잼' };
  const l = v.limits;
  if (l.banner) return { tone: l.halted || l.rows.some((r) => r.state === 'hit') ? 'bad' : 'warn', text: l.banner };
  if (l.worst === 'off') return { tone: 'off', text: '손실 한도 기록 쌓는 중 — 기록이 쌓이기 전까지 한도는 꺼져 있음' };
  return { tone: 'ok', text: '손실 한도 안쪽 — 새 타점 크기를 그대로 써도 됨 (주문은 나가지 않음)' };
}

function Meter({ r }: { r: LimitRow }) {
  const w = r.used === null ? 0 : Math.min(100, r.used * 100);
  return (
    <div className={`rk-m rk-${TONE[r.state]}`} data-testid={`rk-${r.key}`} data-state={r.state}>
      <span className="k">{NAME[r.key]}</span>
      <b>{r.state === 'off' ? '기록 없음' : sgnPct(r.value)}</b>
      <span className="rk-bar" aria-hidden="true"><i style={{ width: `${w}%` }} /></span>
      <small>{r.state === 'off' ? '기록이 쌓이면 켜짐' : `${LIMIT_TXT[r.key]} · ${Math.round((r.used ?? 0) * 100)}% 소진`}</small>
    </div>
  );
}

export function RiskBar({ feed }: { feed: RiskFeed }) {
  const v = feed.view;
  if (!v) return feed.error ? <section className="sec rk" data-testid="rk-bar" data-state="error"><div className="sh"><span className="sec-title">리스크</span><span className="n tr-note">{feed.error}</span></div></section> : null;
  const vd = verdict(v);
  const gross = v.grossUsdt, sleeve = v.sleeveUsdt;
  const used = ok(gross) && ok(sleeve) && sleeve > 0 ? gross / sleeve : null;
  const g = v.groups.filter((x) => x.members.length > 1 || (x.used ?? 0) >= 0.5);
  const sized = v.setups.length;
  return (
    <section className={`sec rk rk-${vd.tone}`} data-testid="rk-bar" data-state={vd.tone} aria-label="리스크">
      <div className="sh"><span className="sec-title">리스크</span>{v.accountStale && <span className="n tr-note">마지막으로 읽은 값</span>}<Why testid="rk-why">표시와 알림만 해요. 주문은 나가지 않아요.</Why></div>
      <p className="rk-l1" data-testid="rk-verdict">{vd.text}</p>
      <div className="rk-l2">
        <Meter r={v.limits.rows[0]!} /><Meter r={v.limits.rows[1]!} /><Meter r={v.limits.rows[2]!} />
        {(() => {
          const worst = v.limits.rows.reduce<(typeof v.limits.rows)[number] | null>((a, r) => (r.used !== null && (a === null || (a.used ?? -1) < r.used) ? r : a), null);
          return worst && worst.used !== null
            ? <Gauge pct={Math.min(100, worst.used * 100)} label={`${NAME[worst.key]} 한도 소진`} valueText={`${Math.round(worst.used * 100)}%`} tick={80} testId="gm-trading-limit" />
            : null;
        })()}
        <div className="rk-m" data-testid="rk-sleeve">
          <span className="k">거래 슬리브 <em>정책(추정) 총 자산의 40%</em></span>
          <b>{usd(sleeve)}</b>
          <small>총 자산 {usd(v.totalUsdt)} (실측){used !== null ? ` · 포지션 금액 ${usd(gross)} = 슬리브의 ${Math.round(used * 100)}%` : ''}</small>
        </div>
        {g.map((x) => (
          <div key={x.members.join()} className={`rk-m ${(x.used ?? 0) >= 1 ? 'rk-bad' : (x.used ?? 0) >= 0.8 ? 'rk-warn' : ''}`} data-testid="rk-group">
            <span className="k">같이 움직이는 묶음</span>
            <b>{x.members.join('·')}</b>
            <small>한 포지션처럼 {usd(x.notional)}{x.used !== null ? ` · 묶음 상한의 ${Math.round(x.used * 100)}%` : ''} · {x.measured ? '실측 상관' : '추정(코어 홀드 기본 묶음)'}</small>
          </div>
        ))}
      </div>
      <details className="rk-l3" data-testid="rk-sizes" open={sized > 0 && sized <= 3}>
        <summary>타점별 권장 크기 <span className="tr-dim">{sized ? `${sized}건 · 위험 0.5–1% of 슬리브 · 손절 거리로 계산` : v.setupsNote ?? '타점 제안 없음'}</span></summary>
        {sized > 0 && (
          <div className="rk-tw"><table className="t tr-t" aria-label="타점별 권장 크기">
            <thead><tr><th>코인</th><th>방향</th><th className="n">진입</th><th className="n">손절</th><th className="n">권장 금액 (0.5% → 1%)</th><th className="n">계약 수</th><th className="n">마진</th></tr></thead>
            <tbody>
              {v.setups.map((s) => (
                <tr key={`${s.symbol}${s.side}${s.entry}`}>
                  <td><b>{s.symbol}</b></td><td>{s.side === 'long' ? '롱' : '숏'}</td><td className="n">{px(s.entry)}</td><td className="n">{s.stop === null ? '없음' : px(s.stop)}</td>
                  {s.size.ok && s.sizeHigh.ok
                    ? <><td className="n">{usd(s.size.notional)} → {usd(s.sizeHigh.notional)}{s.size.capped ? ' · 묶음 상한' : ''}</td><td className="n">{s.size.contracts.toPrecision(3)}</td><td className="n">{usd(s.size.margin)}</td></>
                    : <td className="rk-why" colSpan={3}>{s.size.ok ? '' : s.size.reason}</td>}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <p className="rk-note">{v.policyNote}{v.since ? ` · 손익·고점은 ${new Date(v.since).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} 기록 시작 이후 값 (입출금이 있으면 손익처럼 보일 수 있음)` : ''}</p>
      </details>
    </section>
  );
}
