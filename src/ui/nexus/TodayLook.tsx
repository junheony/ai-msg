/**
 * 홈의 위험 알림 · 라이브 준비 (오너 2026-11-10 "그래서 넥서스에서 뭘 보라는건데" → 2026-11-11 "글자만 빽빽"):
 * 옛 '오늘 볼 것 3개' 세 칸을 나눴다 — 돈 될 기회는 맨 위 숫자 칸(HomeHero), 위험 알림은 접힌 한 줄(RiskFold), 라이브 준비는 작은 카드(LiveReady).
 * 자료는 서버 src/server/hub/nexusLook.ts 가 만든 `home.look`. 위험 알림마다 원인 보기(펼침) · 수리 맡기기(개요 카드 버튼과
 * 같은 cards/act), 라이브 준비는 체크리스트(~/wiki/goals/nexus-live-ready.md)의 다음 항목 하나와 실행 버튼.
 * 버튼은 허브 제어가 있을 때만 보인다(읽기 전용 허브에서는 글만).
 */
import type { HubAlert, NexusLook, NexusRisk } from '../../shared/hub-types';
import { CardButtons, isHidden } from '../hub/controls/CardButtons';
import { useCtl } from '../hub/controls/context';
import { plainLine } from '../hub/plain';
import { relTime } from '../hub/time';

function Risk({ r }: { r: NexusRisk }) {
  return (
    <li className={r.level} data-risk={r.id}>
      <i className={`nxo-dot ${r.level}`} />
      <span className="nxl-rt">
        <b>{r.text}</b>
        <details className="nxl-why">
          <summary>원인 보기</summary>
          <p>{r.cause}</p>
          <p className="nx-dim">근거: {r.source}</p>
        </details>
        <CardButtons card={{ key: r.id, mode: 'nexus', who: 'NEXUS', text: r.text, why: `${r.cause} (근거: ${r.source})` }} main={['repair']} more={['investigate', 'mute']} labels={{ repair: '수리 맡기기' }} />
      </span>
    </li>
  );
}

/** 위험 알림 + 주의(고장 줄 빼고) — 접힌 한 줄. 첫 줄의 쉬운 말 하나만 보이고, 원인·버튼·나머지는 펼쳐서. */
export function RiskFold({ look, alerts, now }: { look: NexusLook | undefined; alerts: HubAlert[]; now: number }) {
  const ctl = useCtl();
  const risks = (look?.risks ?? []).filter((r) => !isHidden(ctl?.feed.state ?? null, r.id, now));
  const n = risks.length + alerts.length;
  const worst = risks.some((r) => r.level === 'bad') ? 'bad' : n ? 'warn' : 'ok';
  const first = risks[0]?.text ?? (alerts[0] ? plainLine(alerts[0].text, alerts[0].hint).text : '');
  return (
    <details className={`nxh-card nxh-risk ${worst}`} data-testid="nx-look-risk">
      <summary>
        <span className="nxh-k">위험 알림 {n}</span>
        <span className="nxh-risk-1">{n === 0 ? '지금 위험 알림 없음' : first}{n > 1 ? <span className="nx-dim"> 외 {n - 1}</span> : null}</span>
        <span className="nxh-more">펼치기</span>
      </summary>
      {risks.length > 0 && <ul className="nxl-risks">{risks.map((r) => <Risk key={r.id} r={r} />)}</ul>}
      {alerts.length > 0 && (
        <ul className="nxl-risks" aria-label="주의">
          {alerts.map((a, i) => {
            const p = plainLine(a.text, a.hint);
            return (
              <li key={i} className={a.level}>
                <i className={`nxo-dot ${a.level}`} />
                <span className="nxl-rt"><b>{p.text}</b>{p.hint && <span className="nx-dim">{p.hint}</span>}{a.at && <span className="nx-dim">{relTime(a.at, now)}</span>}</span>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}

/** 라이브 준비 — 진척 막대 + 다음 항목 한 줄 + 실행. 메모·파일 경로는 '자세히'에. */
export function LiveReady({ live }: { live: NexusLook['live'] | undefined }) {
  const L = live;
  const pct = L && L.total ? Math.round((L.done / L.total) * 100) : 0;
  return (
    <div className="nxh-card nxh-live" data-testid="nx-look-live">
      <span className="nxh-k">라이브 준비</span>
      {L ? (
        <>
          <span className="nxh-live-v"><b>{pct}%</b> <span className="nx-dim">{L.done}/{L.total} 항목</span></span>
          <span className="nxl-bar" role="progressbar" aria-valuemin={0} aria-valuemax={L.total} aria-valuenow={L.done} aria-label={`라이브 준비 ${L.done}/${L.total}`}><i style={{ width: `${pct}%` }} /></span>
          {L.next ? (
            <>
              <span className="nxl-s"><span className="nx-dim">다음</span> <b>{L.next.text}</b></span>
              <CardButtons
                card={{ key: `nexus:live-ready:${L.next.text.slice(0, 60)}`, mode: 'nexus', who: 'NEXUS 라이브 준비', text: L.next.text, why: `${L.next.note ?? ''} — 체크리스트 ${L.file} 의 다음 항목. 끝나면 그 줄을 [x] 로 바꾸고 근거를 적는다. 실거래·키·입금·무장은 하지 않는다.` }}
                main={['repair']} more={['investigate']} labels={{ repair: '실행' }}
              />
            </>
          ) : <span className="nxl-s">준비 항목은 다 끝남 — 남은 건 오너 몫</span>}
          <details className="nxl-why">
            <summary>자세히</summary>
            {L.next && <p>{L.next.group}{L.next.note ? ` · ${L.next.note}` : ''}</p>}
            {L.owner > 0 && <p>오너 몫 {L.owner}개(키 입력·입금·무장)는 봇이 하지 않음</p>}
            <p className="nx-dim">{L.file}{L.asof ? ` · 채점 ${L.asof}` : ''}</p>
          </details>
        </>
      ) : <span className="nxl-s">체크리스트 파일 없음 (~/wiki/goals/nexus-live-ready.md)</span>}
    </div>
  );
}
