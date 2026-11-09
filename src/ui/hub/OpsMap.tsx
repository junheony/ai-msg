import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { HubMode } from '../../shared/hub-types';
import { humanize } from './briefing';
import { kpisOf } from './modeFacts';
import { plain } from './plain';
import { STATE_LABEL, stateClass, type HubModeKey } from './modes';
import { relTime, spanText } from './time';
import { groupLog, STATIONS, type Flow, type LogEntry, type LogGroup, type Moving, type OpsAct, type OpsMap as Map_, type StationId, type Worker } from './opsmap';
import { CtlConfirm } from './controls/Confirm';

/*
 * The loop is drawn on a 1200 × 750 field (room above for 계획's words): an ellipse round the pass dial, five stations on it clockwise from the top,
 * each a round inlaid medallion with its words outside the ring (계획 above, 배분 and 실행 to the right, 검증 and 학습 to
 * the left) so the middle stays clear for the dial and the hand-offs. Positions are percentages of the field, so the
 * HTML sits exactly on the SVG ring at any width. Below 600px the same list stacks into a spine and the ring is not drawn.
 */
const W = 1200, H = 750, CX = 600, CY = 440, RX = 340, RY = 252;
const ANGLE: Record<StationId, number> = { plan: -90, route: -15, work: 55, grade: 125, learn: 195 };
const SIDE: Record<StationId, 'above' | 'right' | 'left'> = { plan: 'above', route: 'right', work: 'right', grade: 'left', learn: 'left' };
const at = (deg: number) => { const r = (deg * Math.PI) / 180; return { x: CX + RX * Math.cos(r), y: CY + RY * Math.sin(r) }; };
const pos = (p: { x: number; y: number }): CSSProperties => ({ '--x': `${(p.x / W) * 100}%`, '--y': `${(p.y / H) * 100}%` } as CSSProperties);
const GAP = 11;
const span = (f: Flow) => { const a = ANGLE[f.from] + GAP, b = (ANGLE[f.to] < ANGLE[f.from] ? ANGLE[f.to] + 360 : ANGLE[f.to]) - GAP; return [a, b] as const; };
function arc(f: Flow): string {
  const [a, b] = span(f);
  const p = at(a), q = at(b);
  return `M${p.x.toFixed(1)} ${p.y.toFixed(1)} A${RX} ${RY} 0 0 1 ${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
}
const mid = (f: Flow) => { const [a, b] = span(f); return at((a + b) / 2); };
/** One bead per thing that crossed the hand-off, spread along it; past six the label carries the count. */
const BEADS = 6;
const beads = (f: Flow) => { const [a, b] = span(f); const m = Math.min(f.n, BEADS); return Array.from({ length: m }, (_, k) => at(a + ((b - a) * (k + 1)) / (m + 1))); };

const STAGE: Record<LogEntry['stage'], string> = { plan: '계획', route: '배분', work: '실행', grade: '검증', learn: '학습', field: '현장' };
const CLOCK = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' });
function when(iso: string, now: number): string {
  const d = Date.parse(iso);
  const day = DAY.format(d);
  return day === DAY.format(now) ? CLOCK.format(d) : `${day.replace('-', '/')} ${CLOCK.format(d)}`;
}

/** What the 운영 고리's buttons call: one tap, one action; resolves to the short sentence to show, throws to show why not. */
export interface OpsActions {
  run: (a: OpsAct) => Promise<string>;
  /** The org loop's act.sh is reachable through this server (else only MSG's own runs can be cleaned up). */
  org: boolean;
}

const actLabel = (a: OpsAct): string => (a.kind === 'start' ? '지금 시작' : a.kind === 'drop' ? '버리기' : a.kind === 'cap-add' ? `오늘 한도 +${a.n}` : '정리');
/** Taking a job out of the queue or stopping processes asks once more; starting one or raising the cap is the tap itself. */
const weighty = (a: OpsAct): boolean => a.kind === 'drop' || a.kind === 'stop' || a.kind === 'clean';
const askCopy = (a: OpsAct, title: string): { title: string; body: string; label: string } =>
  a.kind === 'drop' ? { title: `${title} — 대기열에서 뺄까요?`, body: '시작하지 않고 대기열에서만 빼요. 지시서와 파일은 지우지 않아요.', label: '버리기' }
    : a.kind === 'clean' ? { title: `${title} — 정리할까요?`, body: `남아 있는 프로세스 ${a.pids.length}개에 정지 신호를 보내요. 작업 폴더와 보고서는 그대로 남아요.`, label: '정리' }
    : { title: `${title} — 정리할까요?`, body: '남아 있는 프로세스를 멈추고 채점자에게 넘겨요. 작업 폴더와 보고서는 그대로 남아요.', label: '정리' };
const errText = (err: unknown): string => (err instanceof Error && /[가-힣]/.test(err.message) ? err.message : '조치를 보내지 못했어요');

type ActNote = { key: string; text: string; tone: 'ok' | 'bad' };

/** The buttons' shared state: one action in flight at a time (every button waits), its answer shown for a few seconds. */
function useOpsActs(actions: OpsActions | undefined) {
  const [busy, setBusy] = useState<{ key: string; kind: OpsAct['kind'] } | null>(null);
  const [note, setNote] = useState<ActNote | null>(null);
  const [ask, setAsk] = useState<{ key: string; a: OpsAct; title: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const say = useCallback((n: ActNote) => { setNote(n); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setNote(null), 6_000); }, []);
  const exec = useCallback(async (key: string, a: OpsAct) => {
    if (!actions) return;
    setBusy({ key, kind: a.kind });
    try { say({ key, text: await actions.run(a), tone: 'ok' }); } catch (err) { say({ key, text: errText(err), tone: 'bad' }); throw err; } finally { setBusy(null); }
  }, [actions, say]);
  const tap = (key: string, a: OpsAct, title: string) => { if (busy) return; if (weighty(a)) setAsk({ key, a, title }); else void exec(key, a).catch(() => undefined); };
  const usable = (a: OpsAct) => !!actions && (a.kind === 'clean' || actions.org);
  return { busy, note, ask, setAsk, exec, tap, usable };
}
type Acts = ReturnType<typeof useOpsActs>;

/** A card's or a station's buttons and, under them, the answer to the last tap on it. */
function ActRow({ k, title, list, acts }: { k: string; title: string; list: OpsAct[] | null | undefined; acts: Acts }) {
  const shown = (list ?? []).filter(acts.usable);
  const note = acts.note?.key === k ? acts.note : null;
  if (!shown.length && !note) return null;
  return (
    <>
      {shown.length > 0 && (
        <span className="om-acts" role="group" aria-label={`${title} 조치`}>
          {shown.map((a) => (
            <button key={a.kind} type="button" className={`om-act ${a.kind === 'start' || a.kind === 'cap-add' ? 'go' : weighty(a) ? 'stop' : ''}`} disabled={acts.busy !== null} aria-busy={acts.busy?.key === k && acts.busy.kind === a.kind} onClick={() => acts.tap(k, a, title)}>
              {acts.busy?.key === k && acts.busy.kind === a.kind ? '보내는 중…' : actLabel(a)}
            </button>
          ))}
        </span>
      )}
      {note && <span className={`om-act-msg ${note.tone}`} role="status">{note.text}</span>}
    </>
  );
}

/** The pass dial: today's verdicts (or the reports' last lines) split pass / part / sent back round one ring. */
function Dial({ map }: { map: Map_ }) {
  const g = map.grade;
  const R = 138, C = 2 * Math.PI * R;
  const segs = g && g.total ? [['done', g.done], ['partial', g.partial], ['blocked', g.blocked]] as const : [];
  const many = segs.filter((s) => s[1]).length > 1;
  let off = 0;
  return (
    <>
      <circle className="om-dial-bed" cx={CX} cy={CY} r={R + 26} />
      <circle className="om-dial-track" cx={CX} cy={CY} r={R} />
      {segs.map(([k, n]) => {
        const len = (n / g!.total) * C;
        const el = n ? <circle key={k} className={`om-dial-seg ${k}`} cx={CX} cy={CY} r={R} strokeDasharray={`${Math.max(0, len - (many ? 8 : 0))} ${C}`} strokeDashoffset={-off} transform={`rotate(-90 ${CX} ${CY})`} /> : null;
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
          <span className="om-dial-l">통과 {pct}%</span>
          <span className="om-dial-v"><b>{g.done}</b><span>/{g.total}</span></span>
          <span className="om-dial-s">{g.source === 'org'
            ? [g.blocked ? `다시 하기 ${g.blocked}` : '', g.held ? `대기 ${g.held} 제외` : ''].filter(Boolean).join(', ') || '오늘 판정 모두 통과'
            : [g.partial ? `일부 ${g.partial}` : '', g.blocked ? `막힘 ${g.blocked}` : ''].filter(Boolean).join(', ') || '모두 끝까지 끝남'}</span>
        </>
      )}
      <span className="om-dial-k">{g?.source === 'org' ? '오늘 채점자 판정, 한도 대기 제외' : '작업이 쓴 마지막 줄 기준'}</span>
    </div>
  );
}

function StationItem({ map, id, acts }: { map: Map_; id: StationId; acts: Acts }) {
  const s = map.stations[id];
  return (
    <li className={`om-st ${SIDE[id]}${s.unlinked ? ' unlinked' : ''}${s.active ? ' active' : ''}`} data-station={id} style={pos(at(ANGLE[id]))}>
      <span className="om-node">
        {s.figure !== null ? <span className="om-node-f"><b>{s.figure}</b><small>{s.unit}</small></span> : <span className="om-node-f none">–</span>}
      </span>
      <span className="om-st-b">
        <span className="om-st-h"><b className="om-st-v">{s.verb}</b><span className="om-st-r">{s.role}</span>{s.active && <span className="om-st-now">지금</span>}</span>
        <span className="om-st-l">{s.line}</span>
        {s.note && <span className="om-st-n">{s.note}</span>}
        {s.unlinked && <span className="om-st-u">{s.unlinked}</span>}
        <ActRow k={`st:${id}`} title={`${s.verb} ${s.role}`} list={s.act ? [s.act] : null} acts={acts} />
      </span>
    </li>
  );
}

function FlowItem({ f }: { f: Flow }) {
  return (
    <li className={`om-flow${f.n ? ' lit' : ''}${f.live ? ' live' : ''}${f.to === 'plan' ? ' back' : ''}`} data-flow={`${f.from}-${f.to}`} style={pos(mid(f))} aria-label={`${f.label} ${f.n}건${f.live ? ', 지금 진행 중' : ''}`}>
      <span>{f.n ? <>{f.label} <b>{f.n}</b></> : `${f.label} 없음`}</span>
    </li>
  );
}

const RANK: Record<string, number> = { bad: 1, warn: 2, unknown: 3, idle: 4, ok: 5 };

/** A bot in the field: what it is doing now, in one line — its running worker, its loudest 주의, or that it is quiet. */
function Bot({ m, workers, quiet = false, onOpen }: { m: HubMode; workers: Worker[]; quiet?: boolean; onOpen: () => void }) {
  const label = m.stateLabel || STATE_LABEL[m.state];
  const k = kpisOf(m).find((x) => { const v = plain(x.value) || x.value; return v.length <= 7 && v !== label && !/[a-z]{3,}/.test(v); });
  const fig = k ? (plain(k.value) || k.value) : null;
  const alerts = m.paused ? [] : m.alerts.filter((a) => a.level === 'bad' || a.level === 'warn');
  const top = alerts.find((a) => a.level === 'bad') ?? alerts[0];
  const w = workers[0];
  const now = w ? `워커가 ${w.text} 하는 중` : m.paused ? '일부러 멈춰 둠' : top ? (humanize(top.text, m.name) ?? plain(top.text)) : label === '정상' ? '조용함, 할 일 없음' : label;
  return (
    <li className={`om-bot ${stateClass(m.state)}${alerts.length ? ' signal' : ''}${w ? ' busy' : ''}${m.paused ? ' paused' : ''}${quiet ? ' quiet' : ''}`}>
      <button type="button" data-mode={m.id} onClick={onOpen} aria-label={`${m.name} ${label}, 열기`}>
        <i className="om-bot-dot" aria-hidden="true" />
        <span className="om-bot-n">{m.name}{m.tag === 'PAPER' && <span className="om-bot-tag">모의</span>}</span>
        {fig && <span className="om-bot-f">{fig}{k?.unit ? <small>{k.unit}</small> : null}</span>}
        {!quiet && <span className="om-bot-now">{now}{alerts.length > 1 && <span className="more"> 외 {alerts.length - 1}건</span>}</span>}
      </button>
    </li>
  );
}

const MOVE_STEPS = [['route', '배분'], ['work', '실행'], ['grade', '검증']] as const;
const MOVE_SHOWN = 4;

/** The work on its way round the loop now, each with where it stands — the cards that travel between the roles. */
function MovingWork({ items, now, acts }: { items: Moving[]; now: number; acts: Acts }) {
  return (
    <section className="om-moving" aria-labelledby="om-moving-h" data-testid="om-moving">
      <h3 id="om-moving-h" className="om-sub-h">지금 고리 위의 일</h3>
      {items.length === 0 ? <p className="om-none">지금 고리를 도는 일은 없어요. 다음 계획이 맡기면 여기에 올라와요.</p> : (
        <ul className="om-cards">
          {items.slice(0, MOVE_SHOWN).map((m) => {
            const step = MOVE_STEPS.findIndex(([id]) => id === m.at);
            const age = m.since ? Date.parse(m.since) : NaN;
            return (
              <li key={m.key} className={`om-card at-${m.at} ${m.tone}${m.stalled ? ' stalled' : ''}`}>
                <span className="om-card-t">{m.title}</span>
                <span className="om-card-w">{[m.who, m.stalled ?? (m.at === 'work' && Number.isFinite(age) ? `${spanText(now - age)}째 실행 중` : m.since ? relTime(m.since, now) : '')].filter(Boolean).join(', ')}</span>
                <ol className="om-track" aria-label={`${MOVE_STEPS[step]![1]} 단계${m.verdict ? `, ${m.verdict}` : ''}`}>
                  {MOVE_STEPS.map(([id, w], i) => <li key={id} className={i < step ? 'past' : i === step ? 'here' : ''}><i aria-hidden="true" />{w}</li>)}
                </ol>
                {m.verdict && <span className={`om-card-v ${m.tone}`}>{m.verdict}</span>}
                <ActRow k={m.key} title={m.title} list={m.acts} acts={acts} />
              </li>
            );
          })}
          {items.length > MOVE_SHOWN && <li className="om-cards-more">외 {items.length - MOVE_SHOWN}건</li>}
        </ul>
      )}
    </section>
  );
}

export const LOG_GROUPS = 6;

function Log({ log, now }: { log: LogEntry[]; now: number }) {
  const groups = groupLog(log);
  const row = (g: LogGroup) => (
    <li key={g.key} className={`om-log-row ${g.tone}${g.loud ? ' loud' : ''}`} data-stage={g.stage}>
      <time dateTime={g.at}>{when(g.at, now)}</time>
      <span className="om-log-t">
        <span className="om-log-s">{g.who && <b>{g.who}</b>}{g.subject}</span>
        <span className="om-log-trail" aria-label={`${STAGE[g.stage]}: ${g.steps.map((s) => `${s.verb}${s.n > 1 ? ` ${s.n}번` : ''}`).join(', ')}`}>
          {g.steps.length > 3 && <span className="om-step-more" aria-hidden="true">앞서 {g.steps.slice(0, -3).reduce((n, s) => n + s.n, 0)}건</span>}
          {g.steps.slice(-3).map((s, i, xs) => <span key={i} className={`om-step ${s.tone}${i === xs.length - 1 ? ' last' : ''}`}>{s.verb}{s.n > 1 && <small>×{s.n}</small>}</span>)}
        </span>
      </span>
    </li>
  );
  return (
    <section className="om-log" data-testid="om-log" aria-labelledby="om-log-h">
      <h3 id="om-log-h" className="om-sub-h">작업 일지 <span className="n">{log.length ? `마지막 기록 ${relTime(log[0]!.at, now)}` : '기록 없음'}</span></h3>
      {groups.length === 0 ? <p className="om-none">아직 남은 기록이 없어요. 작업이 시작되면 여기에 쌓여요.</p> : (
        <>
          <ol className="om-log-list">{groups.slice(0, LOG_GROUPS).map(row)}</ol>
          {groups.length > LOG_GROUPS && <details className="ov-more"><summary>이전 기록 {groups.length - LOG_GROUPS}건</summary><ol className="om-log-list">{groups.slice(LOG_GROUPS, 40).map(row)}</ol></details>}
        </>
      )}
    </section>
  );
}

/**
 * The 운영 지도 (BRIEF23, BRIEF24): the hub's agents as one organisation running its own loop. The field of bots on the
 * left says what each is doing now; the loop plans, routes, runs, grades and learns, and each hand-off carries one bead
 * per thing that crossed it; the dial in the middle is the grade. Under it, the work on the loop now and the log, one row
 * per thing. All figures come from the feeds; roles with no agent yet say 연결 안 됨. The only motion is a running worker.
 */
export function OpsMap({ map, modes, now, fetched, onOpenMode, actions }: { map: Map_; modes: HubMode[]; now: number; fetched: string; onOpenMode: (m: HubModeKey) => void; /** Absent = read-only: no buttons. */ actions?: OpsActions }) {
  const acts = useOpsActs(actions);
  const ask = acts.ask;
  const copy = ask ? askCopy(ask.a, ask.title) : null;
  const working = map.workers.length > 0;
  const field = [...modes].sort((a, b) => {
    const wa = map.workers.some((w) => w.mode === a.id) ? 0 : 1, wb = map.workers.some((w) => w.mode === b.id) ? 0 : 1;
    const pa = a.paused ? 1 : 0, pb = b.paused ? 1 : 0;
    return wa - wb || pa - pb || (RANK[stateClass(a.state)] ?? 9) - (RANK[stateClass(b.state)] ?? 9);
  });
  const busy = (m: HubMode) => map.workers.some((w) => w.mode === m.id);
  const calm = (m: HubMode) => !busy(m) && (!!m.paused || (m.state === 'ok' && !m.alerts.some((a) => a.level === 'bad' || a.level === 'warn')));
  const quiet = modes.filter((m) => !m.paused && m.state === 'ok').length;
  const still = field.filter(calm);
  return (
    <section className={`om${working ? ' working' : ''}`} aria-labelledby="om-title" data-testid="ov-map">
      <header className="om-head">
        <h2 id="om-title">운영 고리</h2>
        <p className="om-head-n">{map.orgLinked ? '조직 기록과 허브 기록으로 그린 지도' : '허브 기록으로 그린 지도, 조직 기록은 아직 연결 안 됨'}, 갱신 {fetched}</p>
      </header>
      <div className="om-body">
        <nav className="om-field" aria-label="현장 봇">
          <p className="om-field-h"><b>현장 {modes.length}곳</b>{map.signals > 0 && <span className="warn">주의 {map.signals}</span>}{quiet > 0 && <span className="ok">정상 {quiet}</span>}{working && <span className="busy">작업 중 {map.workers.length}</span>}</p>
          <ul>{field.filter((m) => !calm(m)).map((m) => <Bot key={m.id} m={m} workers={map.workers.filter((w) => w.mode === m.id)} onOpen={() => onOpenMode(m.id)} />)}</ul>
          {still.length > 0 && (
            <div className="om-still"><span className="om-still-h">조용한 곳</span>
              <ul>{still.map((m) => <Bot key={m.id} m={m} workers={[]} quiet onOpen={() => onOpenMode(m.id)} />)}</ul>
            </div>
          )}
        </nav>
        <div className="om-loop">
          <svg className="om-ring" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
            <defs>
              <linearGradient id="om-nacre" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#cfe5f5" /><stop offset=".4" stopColor="#f6efe9" /><stop offset=".58" stopColor="#f0d4cc" /><stop offset="1" stopColor="#bfdcf1" />
              </linearGradient>
              <radialGradient id="om-bed" cx=".5" cy=".5" r=".5"><stop offset=".7" stopColor="#000" stopOpacity=".5" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
            </defs>
            <ellipse className="om-ring-groove" cx={CX} cy={CY} rx={RX} ry={RY} />
            {map.flows.map((f, i) => (
              <g key={f.from} className={`om-hand${f.n ? ' lit' : ''}${f.live ? ' live' : ''}`} style={{ '--i': i } as CSSProperties}>
                <path className="om-arc" d={arc(f)} pathLength={1} />
                {f.live && <path className="om-arc-run" d={arc(f)} pathLength={1} />}
                {beads(f).map((p, k) => <circle key={k} className="om-bead" cx={p.x} cy={p.y} r={6} style={{ '--k': k } as CSSProperties} />)}
              </g>
            ))}
            <Dial map={map} />
          </svg>
          <DialText map={map} />
          <ol className="om-ring-list" aria-label="계획에서 학습까지, 다시 계획으로">
            {STATIONS.map((id, i) => [<StationItem key={id} map={map} id={id} acts={acts} />, <FlowItem key={`f-${id}`} f={map.flows[i]!} />])}
          </ol>
        </div>
      </div>
      <div className="om-foot">
        <MovingWork items={map.moving} now={now} acts={acts} />
        <Log log={map.log} now={now} />
      </div>
      {ask && copy && (
        <CtlConfirm title={copy.title} confirmLabel={copy.label} tone="danger" onClose={() => acts.setAsk(null)} onConfirm={() => acts.exec(ask.key, ask.a)}>
          <p>{copy.body}</p>
        </CtlConfirm>
      )}
    </section>
  );
}
