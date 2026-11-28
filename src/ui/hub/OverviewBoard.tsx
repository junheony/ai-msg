import type { HubModeKey } from './modes';
import { LAMP_WORD, type Board, type LoopLine, type Seats, type Tile } from './board';
import { untilTime } from './time';
import './board.css';

/** Studios the status feed has no summary for: named, linked, and honest about it (no number drawn). */
const OTHER_STUDIOS: { id: HubModeKey; name: string }[] = [{ id: 'artist', name: 'AI 아티스트' }, { id: 'blog', name: '블로그' }, { id: 'stable', name: '스테이블' }];

function TileCell({ t, onOpen }: { t: Tile; onOpen: (id: HubModeKey) => void }) {
  const lit = t.lamp === 'down' || t.lamp === 'warn';
  return (
    <li className={`ob-cell${lit ? ' lit' : ''}`} data-lamp={t.lamp}>
      <button type="button" className="ob-tile" data-testid={`ob-tile-${t.id}`} onClick={() => onOpen(t.id)} aria-label={`${t.name} ${t.word}${t.cause ? ` — ${t.cause}` : ''}. 탭 열기`}>
        <span className="ob-top">
          <span className="ob-name">{t.name}</span>
          <span className="ob-word">{t.word}</span>
          {t.badge && <span className="ob-badge">{t.badge}</span>}
        </span>
        {t.cause && <span className="ob-cause" title={t.cause}>{t.cause}</span>}
        {t.nums.length > 0 && (
          <span className="ob-nums">
            {t.nums.map((n) => <span key={n.label} className="ob-num"><span className="ob-nl">{n.label}</span><b className="num">{n.value}</b>{n.unit && <span className="ob-unit">{n.unit}</span>}</span>)}
          </span>
        )}
      </button>
    </li>
  );
}

function SeatsLine({ s }: { s: Seats }) {
  if (!s.engines && !s.use) return <dd className="ob-none">데이터 없음 · 제어 정보를 읽지 못했어요</dd>;
  return (
    <dd>
      {s.engines?.map((e) => <span key={e.id} className="ob-item" data-ok={e.ok ? '1' : '0'}><b>{e.label}</b> {e.line}</span>)}
      {s.use
        ? <span className="ob-item">이번 주 {s.use.map((u) => `${u.name} ${u.pct === null ? '—' : `${u.pct}%`}`).join(', ')}</span>
        : <span className="ob-item ob-none">좌석별 사용량 데이터 없음</span>}
    </dd>
  );
}

function LoopLineDd({ l, now }: { l: LoopLine; now: number }) {
  const lp = l.loop;
  return (
    <dd>
      {lp ? (
        <>
          <span className="ob-item"><b>루프</b> {lp.on ? '켜짐' : '꺼짐'}, 오늘 <span className="num">{lp.today}/{lp.cap}</span>회{lp.running ? ', 지금 실행 중' : ''}{lp.on && untilTime(lp.nextAt, now) ? `, 다음 ${untilTime(lp.nextAt, now)}` : ''}</span>
          {lp.stalled > 0 && <span className="ob-item" data-ok="0">멈춘 체인 <b className="num">{lp.stalled}</b></span>}
        </>
      ) : <span className="ob-item ob-none"><b>루프</b> 데이터 없음</span>}
      {l.org
        ? <span className="ob-item"><b>조직</b> 대기 <span className="num">{l.org.ready}</span>, 실행 <span className="num">{l.org.running}</span>{l.org.waitingQuota ? <>, 한도 대기 <span className="num">{l.org.waitingQuota}</span></> : null}{l.org.merged24h !== null ? <>, 24시간 머지 <span className="num">{l.org.merged24h}</span></> : null}</span>
        : <span className="ob-item ob-none"><b>조직</b> 데이터 없음</span>}
    </dd>
  );
}

/**
 * 경보판 (DIRECTION.md): a lit tile is a problem (주의 amber, 막힘 red, with the word and the cause), an unlit one is fine,
 * a dashed one is stopped on purpose or not reporting. Under it, one line each for the worker seats and the loop.
 */
export function OverviewBoard({ board, now, onOpenMode }: { board: Board; now: number; onOpenMode: (m: HubModeKey) => void }) {
  const { tiles, counts } = board;
  return (
    <section className="ob" data-testid="ov-board" aria-labelledby="ob-h">
      <div className="ob-head">
        <h2 id="ob-h" className="ob-h">현장</h2>
        <p className="ob-legend" data-testid="ob-legend">
          <span data-lamp="down">{LAMP_WORD.down} <b className="num">{counts.down}</b></span>
          <span data-lamp="warn">{LAMP_WORD.warn} <b className="num">{counts.warn}</b></span>
          <span data-lamp="ok">{LAMP_WORD.ok} <b className="num">{counts.ok}</b></span>
          {counts.rest > 0 && <span data-lamp="rest">멈춤·꺼짐 <b className="num">{counts.rest}</b></span>}
        </p>
      </div>
      {tiles.length === 0
        ? <p className="ob-empty" data-testid="ob-empty">현장 상태 데이터 없음 · 서버가 모드 상태를 보내지 않았어요</p>
        : <ul className="ob-grid">{tiles.map((t) => <TileCell key={t.id} t={t} onOpen={onOpenMode} />)}</ul>}
      <dl className="ob-lines">
        <div className="ob-line" data-testid="ob-seats"><dt>일꾼 좌석</dt><SeatsLine s={board.seats} /></div>
        <div className="ob-line" data-testid="ob-loop"><dt>자기 개선</dt><LoopLineDd l={board.loop} now={now} /></div>
        <div className="ob-line" data-testid="ob-studios">
          <dt>그 밖 스튜디오</dt>
          <dd>
            <span className="ob-item ob-none">개요 요약 데이터 없음, 탭에서 보기:</span>
            {OTHER_STUDIOS.map((s) => <button key={s.id} type="button" className="ob-link" onClick={() => onOpenMode(s.id)}>{s.name}</button>)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
