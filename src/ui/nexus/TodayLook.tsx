/**
 * 오늘 볼 것 3개 (오너 2026-11-10 "그래서 넥서스에서 뭘 보라는건데"): 돈 될 기회 · 위험 알림 · 라이브 준비 — 쉬운 말 세 칸.
 * 자료는 서버 src/server/hub/nexusLook.ts 가 만든 `home.look`. 위험 알림마다 원인 보기(펼침) · 수리 맡기기(개요 카드 버튼과
 * 같은 cards/act), 라이브 준비는 체크리스트(~/wiki/goals/nexus-live-ready.md)의 다음 항목 하나와 실행 버튼.
 * 버튼은 허브 제어가 있을 때만 보인다(읽기 전용 허브에서는 글만).
 */
import type { NexusLook, NexusRisk } from '../../shared/hub-types';
import { CardButtons, isHidden } from '../hub/controls/CardButtons';
import { useCtl } from '../hub/controls/context';
import { Go } from '../hub/nexusParts';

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

export function TodayLook({ look, now }: { look: NexusLook; now: number }) {
  const ctl = useCtl();
  const risks = look.risks.filter((r) => !isHidden(ctl?.feed.state ?? null, r.id, now));
  const L = look.live;
  const pct = L && L.total ? Math.round((L.done / L.total) * 100) : 0;
  return (
    <section className="nxo-sec nxl" aria-label="오늘 볼 것" data-testid="nx-look">
      <div className="nxo-sh"><span className="nxo-title">오늘 볼 것 3개</span><span className="nxo-note">돈 될 기회 · 위험 알림 · 라이브 준비 — 나머지는 아래 상세</span></div>
      <div className="nxl-grid">
        <div className={`nxl-c ${look.opp.level}`} data-testid="nx-look-opp">
          <span className="nxl-k">① 돈 될 기회</span>
          <b className="nxl-v">{look.opp.text}</b>
          <span className="nxl-s">{look.opp.sub}</span>
          <span className="nxl-a"><Go href="/arb">기회 자세히</Go></span>
        </div>
        <div className={`nxl-c ${risks.some((r) => r.level === 'bad') ? 'bad' : risks.length ? 'warn' : 'ok'}`} data-testid="nx-look-risk">
          <span className="nxl-k">② 위험 알림 {risks.length}</span>
          {risks.length === 0 ? <span className="nxl-s">지금 위험 알림 없음</span> : <ul className="nxl-risks">{risks.map((r) => <Risk key={r.id} r={r} />)}</ul>}
        </div>
        <div className="nxl-c info" data-testid="nx-look-live">
          <span className="nxl-k">③ 라이브 준비</span>
          {L ? (
            <>
              <b className="nxl-v">{pct}% <span className="nx-dim">({L.done}/{L.total} 항목)</span></b>
              <span className="nxl-bar" role="progressbar" aria-valuemin={0} aria-valuemax={L.total} aria-valuenow={L.done} aria-label={`라이브 준비 ${L.done}/${L.total}`}><i style={{ width: `${pct}%` }} /></span>
              {L.next ? (
                <>
                  <span className="nxl-s"><span className="nx-dim">다음</span> {L.next.group} · <b>{L.next.text}</b></span>
                  {L.next.note && <span className="nxl-s nx-dim">{L.next.note}</span>}
                  <CardButtons
                    card={{ key: `nexus:live-ready:${L.next.text.slice(0, 60)}`, mode: 'nexus', who: 'NEXUS 라이브 준비', text: L.next.text, why: `${L.next.note ?? ''} — 체크리스트 ${L.file} 의 다음 항목. 끝나면 그 줄을 [x] 로 바꾸고 근거를 적는다. 실거래·키·입금·무장은 하지 않는다.` }}
                    main={['repair']} more={['investigate']} labels={{ repair: '실행' }}
                  />
                </>
              ) : <span className="nxl-s">준비 항목은 다 끝남 — 남은 건 오너 몫</span>}
              {L.owner > 0 && <span className="nxl-s nx-dim">오너 몫 {L.owner}개(키 입력·입금·무장)는 봇이 하지 않음</span>}
              <span className="nxl-s nx-dim">{L.file}{L.asof ? ` · 채점 ${L.asof}` : ''}</span>
            </>
          ) : <span className="nxl-s">체크리스트 파일 없음 (~/wiki/goals/nexus-live-ready.md)</span>}
        </div>
      </div>
    </section>
  );
}
