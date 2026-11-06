import type { CSSProperties } from 'react';
import type { HubMode } from '../../shared/hub-types';
import { kpisOf } from './modeFacts';
import { plain } from './plain';
import { STATE_LABEL, stateClass, type HubModeKey } from './modes';
import { relTime } from './time';
import { LOG_SHOWN, STATIONS, type Flow, type LogEntry, type OpsMap as Map_, type StationId } from './opsmap';

/*
 * The loop is drawn on a 1000 × 660 field: an ellipse round the pass dial, five stations on it clockwise from the top.
 * Station and hand-off positions are percentages of that field, so the HTML plaques sit exactly on the SVG ring at any
 * width. Below 600px the same list stacks into a spine (station, hand-off, station …) and the ring is not drawn.
 */
const W = 1000, H = 660, CX = 500, CY = 335, RX = 340, RY = 232;
const ANGLE: Record<StationId, number> = { plan: -90, route: -18, work: 54, grade: 126, learn: 198 };
const at = (deg: number, k = 1) => { const r = (deg * Math.PI) / 180; return { x: CX + RX * k * Math.cos(r), y: CY + RY * k * Math.sin(r) }; };
const pos = (p: { x: number; y: number }): CSSProperties => ({ '--x': `${(p.x / W) * 100}%`, '--y': `${(p.y / H) * 100}%` } as CSSProperties);
const GAP = 15;
function arc(from: StationId, to: StationId): string {
  const a = ANGLE[from] + GAP, b = (ANGLE[to] < ANGLE[from] ? ANGLE[to] + 360 : ANGLE[to]) - GAP;
  const p = at(a), q = at(b);
  return `M${p.x.toFixed(1)} ${p.y.toFixed(1)} A${RX} ${RY} 0 0 1 ${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
}
const mid = (f: Flow) => { const a = ANGLE[f.from], b = ANGLE[f.to] < a ? ANGLE[f.to] + 360 : ANGLE[f.to]; return at((a + b) / 2); };

const STAGE: Record<LogEntry['stage'], string> = { plan: '계획', route: '배분', work: '실행', grade: '검증', learn: '학습', field: '현장' };
const CLOCK = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' });
function when(iso: string, now: number): string {
  const d = Date.parse(iso);
  const day = DAY.format(d);
  return day === DAY.format(now) ? CLOCK.format(d) : `${day.replace('-', '/')} ${CLOCK.format(d)}`;
}

/** The pass dial: finished reports split by their last line — DONE, partly, blocked — round one ring. */
function Dial({ map }: { map: Map_ }) {
  const g = map.grade;
  const R = 128, C = 2 * Math.PI * R;
  const segs = g && g.total ? [['done', g.done], ['partial', g.partial], ['blocked', g.blocked]] as const : [];
  let off = 0;
  return (
    <>
      <circle className="om-dial-track" cx={CX} cy={CY} r={R} />
      {segs.map(([k, n]) => {
        const len = (n / g!.total) * C;
        const el = n ? <circle key={k} className={`om-dial-seg ${k}`} cx={CX} cy={CY} r={R} strokeDasharray={`${Math.max(0, len - (segs.filter((s) => s[1]).length > 1 ? 6 : 0))} ${C}`} strokeDashoffset={-off} transform={`rotate(-90 ${CX} ${CY})`} /> : null;
        off += len;
        return el;
      })}
    </>
  );
}

function DialText({ map }: { map: Map_ }) {
  const g = map.grade;
  const pct = g && g.total ? Math.round((g.done / g.total) * 100) : null;
  return (
    <div className="om-dial" style={{ ...pos({ x: CX, y: CY }), '--p1': `${g && g.total ? (g.done / g.total) * 100 : 0}%`, '--p2': `${g && g.total ? ((g.done + g.partial) / g.total) * 100 : 0}%` } as CSSProperties} data-testid="om-dial" role="group" aria-label={map.grade?.source === 'org' ? '오늘 검증 통과율' : '검증 통과'}>
      {!g ? <p className="om-dial-none">보고서를 읽지 못했어요</p> : !g.total ? (
        <><span className="om-dial-v none">0</span><p className="om-dial-none">{g.source === 'org' ? (g.held ? `오늘 판정 ${g.held}건은 대기라 통과율에서 빠짐` : '오늘 채점한 작업이 아직 없어요') : '채점할 보고서가 아직 없어요'}</p></>
      ) : (
        <>
          <span className="om-dial-v"><b>{g.done}</b><span>/{g.total}</span></span>
          <span className="om-dial-l">통과 {pct}%</span>
          <span className="om-dial-s">{g.source === 'org'
            ? [g.blocked ? `다시 하기 ${g.blocked}` : '', g.held ? `대기 ${g.held} 제외` : ''].filter(Boolean).join(', ') || '오늘 판정 모두 통과'
            : [g.partial ? `일부 ${g.partial}` : '', g.blocked ? `막힘 ${g.blocked}` : ''].filter(Boolean).join(', ') || '모두 끝까지 끝남'}</span>
        </>
      )}
      <span className="om-dial-k">{g?.source === 'org' ? '오늘 채점자 판정, 한도 대기 제외' : '작업이 쓴 마지막 줄 기준'}</span>
    </div>
  );
}

function StationItem({ map, id }: { map: Map_; id: StationId }) {
  const s = map.stations[id];
  return (
    <li className={`om-st${s.unlinked ? ' unlinked' : ''}`} data-station={id} style={pos(at(ANGLE[id]))}>
      <span className="om-st-h"><b className="om-st-v">{s.verb}</b><span className="om-st-r">{s.role}</span></span>
      {s.figure !== null && <span className="om-st-f"><b>{s.figure}</b>{s.unit}</span>}
      <span className="om-st-l">{s.line}</span>
      {id === 'work' && map.workers.length > 0 && (
        <ul className="om-beads" aria-label="실행 중인 워커">
          {map.workers.slice(0, 6).map((w) => <li key={w.key} title={[w.engine, w.who, w.text].filter(Boolean).join(' ')}><i aria-hidden="true" /><span>{w.engine || '워커'}</span></li>)}
          {map.workers.length > 6 && <li className="more">+{map.workers.length - 6}</li>}
        </ul>
      )}
      {s.note && <span className="om-st-n">{s.note}</span>}
      {s.unlinked && <span className="om-st-u">{s.unlinked}</span>}
    </li>
  );
}

function FlowItem({ f }: { f: Flow }) {
  return (
    <li className={`om-flow${f.n ? ' lit' : ''}${f.to === 'plan' ? ' back' : ''}`} data-flow={`${f.from}-${f.to}`} style={pos(mid(f))} aria-label={`${f.label} ${f.n}건`}>
      <span>{f.n ? `${f.label} ${f.n}` : `${f.label} 없음`}</span>
    </li>
  );
}

function Bot({ m, onOpen }: { m: HubMode; onOpen: () => void }) {
  const label = m.stateLabel || STATE_LABEL[m.state];
  const k = kpisOf(m).find((x) => { const v = plain(x.value) || x.value; return v.length <= 7 && v !== label && !/[a-z]{3,}/.test(v); });
  const fig = k ? (plain(k.value) || k.value) : null;
  const signal = !m.paused && m.alerts.some((a) => a.level === 'bad' || a.level === 'warn');
  return (
    <li className={`om-bot ${stateClass(m.state)}${signal ? ' signal' : ''}`}>
      <button type="button" data-mode={m.id} onClick={onOpen} aria-label={`${m.name} ${label}, 열기`}>
        <i className="om-bot-dot" aria-hidden="true" />
        <span className="om-bot-n">{m.name}</span>
        <span className="om-bot-s">{label}{m.tag === 'PAPER' ? ', 모의' : ''}</span>
        {fig && <span className="om-bot-f">{fig}{k?.unit ? <small>{k.unit}</small> : null}</span>}
      </button>
    </li>
  );
}

function Log({ log, now }: { log: LogEntry[]; now: number }) {
  const row = (e: LogEntry) => (
    <li key={e.key} className={`om-log-row ${e.tone}`} data-stage={e.stage}>
      <time dateTime={e.at}>{when(e.at, now)}</time>
      <span className="om-log-stage">{STAGE[e.stage]}</span>
      <span className="om-log-t">{e.who && <b>{e.who}</b>}{e.text}</span>
    </li>
  );
  return (
    <div className="om-log" data-testid="om-log">
      <h3 className="om-log-h">작업 일지 <span className="n">{log.length ? `마지막 기록 ${relTime(log[0]!.at, now)}` : '기록 없음'}</span></h3>
      {log.length === 0 ? <p className="om-none">아직 남은 기록이 없어요. 작업이 시작되면 여기에 쌓여요.</p> : (
        <>
          <ol className="om-log-list">{log.slice(0, LOG_SHOWN).map(row)}</ol>
          {log.length > LOG_SHOWN && <details className="ov-more"><summary>이전 기록 {log.length - LOG_SHOWN}건</summary><ol className="om-log-list">{log.slice(LOG_SHOWN, 40).map(row)}</ol></details>}
        </>
      )}
    </div>
  );
}

/**
 * The 운영 지도 (BRIEF23): the hub's agents as one organisation running its own loop. The field of bots on the left
 * raises signals; the loop plans, routes, runs, grades and learns; the dial in the middle is the grade; the log under it
 * is every step the records show. All figures come from the feeds; roles with no agent yet say 연결 안 됨.
 */
export function OpsMap({ map, modes, now, fetched, onOpenMode }: { map: Map_; modes: HubMode[]; now: number; fetched: string; onOpenMode: (m: HubModeKey) => void }) {
  const working = map.workers.length > 0;
  return (
    <section className={`om${working ? ' working' : ''}`} aria-labelledby="om-title" data-testid="ov-map">
      <header className="om-head">
        <h2 id="om-title">운영 고리</h2>
        <p className="om-head-n">{map.orgLinked ? '조직 기록과 허브 기록으로 그린 지도' : '허브 기록으로 그린 지도, 조직 기록은 아직 연결 안 됨'}, 갱신 {fetched}</p>
      </header>
      <div className="om-body">
        <nav className="om-field" aria-label="현장 봇">
          <p className="om-field-h">현장 {modes.length}곳{map.signals ? `, 주의 신호 ${map.signals}곳` : ', 주의 신호 없음'}</p>
          <ul>{modes.map((m) => <Bot key={m.id} m={m} onOpen={() => onOpenMode(m.id)} />)}</ul>
        </nav>
        <div className="om-loop">
          <svg className="om-ring" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
            <defs>
              <linearGradient id="om-nacre" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#cfe5f5" /><stop offset=".4" stopColor="#f6efe9" /><stop offset=".58" stopColor="#f0d4cc" /><stop offset="1" stopColor="#bfdcf1" />
              </linearGradient>
              <marker id="om-head-lit" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1 1 L8 5 L1 9" fill="none" stroke="#e6eef5" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></marker>
              <marker id="om-head" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M1 1 L8 5 L1 9" fill="none" stroke="#5a4a43" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></marker>
            </defs>
            <ellipse className="om-ring-groove" cx={CX} cy={CY} rx={RX} ry={RY} />
            {map.flows.map((f, i) => <path key={f.from} className={`om-arc${f.n ? ' lit' : ''}`} d={arc(f.from, f.to)} markerEnd={f.n ? 'url(#om-head-lit)' : 'url(#om-head)'} pathLength={f.n ? 1 : undefined} style={{ '--i': i } as CSSProperties} />)}
            <Dial map={map} />
          </svg>
          <DialText map={map} />
          <ol className="om-ring-list" aria-label="계획에서 학습까지, 다시 계획으로">
            {STATIONS.map((id, i) => [<StationItem key={id} map={map} id={id} />, <FlowItem key={`f-${id}`} f={map.flows[i]!} />])}
          </ol>
        </div>
      </div>
      <Log log={map.log} now={now} />
    </section>
  );
}
