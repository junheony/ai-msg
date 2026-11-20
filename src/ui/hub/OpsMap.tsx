import { AssignLine } from './controls/AssignLine';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HubMode } from '../../shared/hub-types';
import { humanize } from './briefing';
import { kpisOf } from './modeFacts';
import { plain } from './plain';
import { STATE_LABEL, stateClass, type HubModeKey } from './modes';
import { relTime, spanText } from './time';
import { groupLog, stripOf, type LogEntry, type LogGroup, type Moving, type OpsAct, type OpsMap as Map_, type StripCell, type Worker } from './opsmap';
import { CtlConfirm } from './controls/Confirm';
import { CardButtons, isHidden } from './controls/CardButtons';
import { useCtl } from './controls/context';
import type { CardBody } from './controls/types';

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

/** A row's or a cell's buttons and, under them, the answer to the last tap on it. */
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

/**
 * Stalled work the owner can settle with one tap, at the top of the 운영 고리 next to the fields with a problem: what it
 * is, why it reads 멈춤, and its buttons. These cards leave 지금 고리 위의 일, so nothing shows twice.
 */
function Todo({ items, acts }: { items: Moving[]; acts: Acts }) {
  return (
    <section className="om-todo" aria-labelledby="om-todo-h" data-testid="om-todo">
      <h3 id="om-todo-h" className="om-sub-h hot">손볼 작업 <b>{items.length}건</b><span className="n">멈춘 채 남은 일, 버튼 한 번으로 처리</span></h3>
      <ul className="om-problems om-todo-list">
        {items.map((m) => (
          <li key={m.key} className={`om-todo-row ${m.tone}`} data-key={m.key}>
            <span className="om-todo-t">{m.title}</span>
            <span className="om-todo-w">{[m.who, m.stalled].filter(Boolean).join(', ')}</span>
            <ActRow k={m.key} title={m.title} list={m.acts} acts={acts} />
            <CardButtons card={movingCard(m)} main={['repair']} more={['investigate', 'tidy']} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A card on the loop as the 개요 buttons send it: org jobs have no hub run, so 다시 시도 sends a repair. */
const movingCard = (m: Moving): CardBody => ({ key: m.key, who: m.who, text: m.title, why: m.stalled ?? m.verdict ?? null });
/** 다시 하기·멈춤·떨어짐 cards (and the stalled ones) are the ones to act on; a card still moving keeps its own taps. */
const needsHand = (m: Moving): boolean => !!m.stalled || m.tone === 'bad' || m.tone === 'warn';

const RANK: Record<string, number> = { bad: 1, warn: 2, unknown: 3, idle: 4, ok: 5 };
const loud = (m: HubMode) => (m.paused ? [] : m.alerts.filter((a) => a.level === 'bad' || a.level === 'warn'));
const said = (text: string, m: HubMode) => humanize(text, m.name) ?? plain(text);
const ago = (iso: string | null | undefined, now: number) => { const r = relTime(iso, now); return r === '기록 없음' ? '활동 기록 없음' : `활동 ${r}`; };

/** One figure a quiet bot's own page leads with, with its label, so "63%" reads "ver2 승률 63%". null = nothing short to show. */
export function quietFact(m: HubMode): { label: string; value: string; unit: string } | null {
  if (m.paused) return null;
  for (const k of kpisOf(m)) {
    const v = (plain(k.value) || k.value).trim();
    if (!v || /^[—–-]$/.test(v) || v.length > 12 || !k.label) continue;
    return { label: plain(k.label) || k.label, value: v, unit: k.unit ?? '' };
  }
  return null;
}

/** A field with something wrong: what and why, one line each (its two loudest 주의), and when it last moved. */
function Problem({ m, workers, now, onOpen }: { m: HubMode; workers: Worker[]; now: number; onOpen: () => void }) {
  const label = m.stateLabel || STATE_LABEL[m.state];
  const alerts = loud(m).sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
  const lines = alerts.length ? alerts.slice(0, 2).map((a) => said(a.text, m)) : [`상태 ${label}, 주의 기록은 없음`];
  const w = workers[0];
  return (
    <li className={`om-bot problem ${stateClass(m.state)}`}>
      <button type="button" data-mode={m.id} onClick={onOpen} aria-label={`${m.name} ${label}: ${lines.join(', ')}. 열기`}>
        <span className="om-bot-n">{m.name}{m.tag === 'PAPER' && <span className="om-bot-tag">모의</span>}</span>
        <span className="om-bot-why">
          <span className="om-bot-w1">{lines[0]}</span>
          {(lines[1] || alerts.length > 2) && <span className="om-bot-w2">{lines[1]}{alerts.length > 2 && <span className="more">{lines[1] ? ' ' : ''}+{alerts.length - 2}</span>}</span>}
          {w && <span className="om-bot-w2 busy">워커가 {w.text} 하는 중</span>}
        </span>
        <span className="om-bot-age">{alerts.length > 0 && <span className="om-bot-k">주의 {alerts.length}건{alerts.some((x) => x.level === 'bad') ? `, 장애 ${alerts.filter((x) => x.level === 'bad').length}` : ''}</span>}{ago(m.lastActivity, now)}</span>
        <span className="om-bot-open">열기</span>
      </button>
      <AssignLine mode={m.id} name={m.name} />
    </li>
  );
}

/** A quiet field: its name, the one figure its page leads with (labelled), and when it last moved. */
function Quiet({ m, workers, now, onOpen }: { m: HubMode; workers: Worker[]; now: number; onOpen: () => void }) {
  const f = quietFact(m);
  const w = workers[0];
  const fact = w ? <span className="om-q-f busy">워커가 {w.text} 하는 중</span>
    : m.paused ? <span className="om-q-f none">일부러 멈춰 둠{m.paused.since ? `, ${relTime(m.paused.since, now)}부터` : ''}</span>
      : f ? <span className="om-q-f"><span className="l">{f.label}</span><b>{f.value}</b>{f.unit && <small>{f.unit}</small>}</span>
        : <span className="om-q-f none">요약 수치 없음</span>;
  return (
    <li className={`om-bot quiet ${stateClass(m.state)}${w ? ' busy' : ''}${m.paused ? ' paused' : ''}`}>
      <button type="button" data-mode={m.id} onClick={onOpen} aria-label={`${m.name} ${m.paused ? '멈춤' : '정상'}, 열기`}>
        <span className="om-bot-n">{m.name}{m.tag === 'PAPER' && <span className="om-bot-tag">모의</span>}</span>
        {fact}
        <span className="om-bot-age">{m.paused ? '' : ago(m.lastActivity, now)}</span>
      </button>
    </li>
  );
}

/** The loop in one row: a number per step, what it counts, and the line behind it. */
function Strip({ cells, orgLoading, acts }: { cells: StripCell[]; orgLoading: boolean; acts: Acts }) {
  return (
    <ol className="om-strip" aria-label="계획에서 학습까지, 학습은 다음 계획으로" data-testid="om-strip">
      {cells.map((c) => {
        const sp = c.split, tot = sp ? sp.pass + sp.fail + sp.held : 0;
        return (
          <li key={c.id} className={`om-cell${c.unlinked ? ' unlinked' : ''}${c.active ? ' active' : ''}${c.figure === null ? ' unread' : ''}`} data-station={c.id}>
            <span className="om-cell-v">{c.verb}{c.active && <span className="om-cell-now">지금</span>}</span>
            <span className="om-cell-f">{c.figure === null ? (orgLoading ? '…' : '–') : <><b>{c.figure}</b>{c.unit && <small>{c.unit}</small>}</>}</span>
            <span className="om-cell-m">{c.means}</span>
            {sp && tot > 0 && (
              <span className="om-cell-bar" aria-hidden="true">
                {sp.pass > 0 && <i className="pass" style={{ flexGrow: sp.pass }} />}{sp.fail > 0 && <i className="fail" style={{ flexGrow: sp.fail }} />}{sp.held > 0 && <i className="held" style={{ flexGrow: sp.held }} />}
              </span>
            )}
            {c.detail && <span className={`om-cell-d${c.tone ? ` ${c.tone}` : ''}`}>{c.detail}</span>}
            {c.unlinked && <span className="om-cell-u">{orgLoading ? '조직 기록 읽는 중' : c.unlinked}</span>}
            <ActRow k={`st:${c.id}`} title={`${c.verb} 칸`} list={c.act ? [c.act] : null} acts={acts} />
          </li>
        );
      })}
    </ol>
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
                {needsHand(m) && <CardButtons card={movingCard(m)} main={['retry', 'investigate']} more={['repair', 'tidy']} />}
              </li>
            );
          })}
          {items.length > MOVE_SHOWN && <li className="om-cards-more">+{items.length - MOVE_SHOWN}</li>}
        </ul>
      )}
    </section>
  );
}

export const LOG_GROUPS = 6;
export const LOG_GROUPS_MAX = 40;

export function Log({ log, now, onDecide }: { log: LogEntry[]; now: number; onDecide?: (approvalId: string) => void }) {
  const groups = groupLog(log);
  const row = (g: LogGroup) => (
    <li key={g.key} className={`om-log-row ${g.tone}${g.loud ? ' loud' : ''}`} data-stage={g.stage}>
      <time dateTime={g.at}>{when(g.at, now)}</time>
      <span className="om-log-t">
        <span className="om-log-s">{g.who && <b>{g.who}</b>}{g.subject}</span>
        <span className="om-log-trail" aria-label={`${STAGE[g.stage]}: ${g.steps.map((s) => `${s.verb}${s.n > 1 ? ` ${s.n}번` : ''}`).join(', ')}`}>
          {g.steps.length > 3 && <span className="om-step-more" aria-hidden="true">+{g.steps.slice(0, -3).reduce((n, s) => n + s.n, 0)}</span>}
          {g.steps.slice(-3).map((s, i, xs) => <span key={i} className={`om-step ${s.tone}${i === xs.length - 1 ? ' last' : ''}`}>{s.verb}{s.n > 1 && <small>×{s.n}</small>}</span>)}
        </span>
      </span>
      {g.approvalId && onDecide && <button type="button" className="om-act go om-log-go" onClick={() => onDecide(g.approvalId!)} aria-label={`${g.subject} 정하실 일에서 정하기`}>정하기</button>}
    </li>
  );
  return (
    <section className="om-log" data-testid="om-log" aria-labelledby="om-log-h">
      <h3 id="om-log-h" className="om-sub-h">작업 일지 <span className="n">{log.length ? `마지막 기록 ${relTime(log[0]!.at, now)}` : '기록 없음'}</span></h3>
      {groups.length === 0 ? <p className="om-none">아직 남은 기록이 없어요. 작업이 시작되면 여기에 쌓여요.</p> : (
        <>
          <ol className="om-log-list">{groups.slice(0, LOG_GROUPS).map(row)}</ol>
          {groups.length > LOG_GROUPS && (
            <details className="ov-more quiet">
              <summary>+{Math.min(groups.length, LOG_GROUPS_MAX) - LOG_GROUPS}</summary>
              <ol className="om-log-list">{groups.slice(LOG_GROUPS, LOG_GROUPS_MAX).map(row)}</ol>
              {groups.length > LOG_GROUPS_MAX && <p className="om-none">더 오래된 기록 {groups.length - LOG_GROUPS_MAX}건은 여기 담지 않았어요.</p>}
            </details>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The 운영 고리 (BRIEF23, BRIEF24; redesigned 2026-11-09 when the ring read as decoration): top to bottom, what the
 * owner has to look at first. The fields with a problem, one line of what and why each and a way in; the loop as one
 * strip of numbers, each saying what it counts; the quiet fields, each with when it last moved and its one labelled
 * figure. Under it, the work on the loop now and the log. Every figure comes from the feeds; nothing moves on its own.
 */
export function OpsMap({ map, modes, now, fetched, onOpenMode, orgLoading = false, actions, onDecide }: {
  map: Map_; modes: HubMode[]; now: number; fetched: string; onOpenMode: (m: HubModeKey) => void; orgLoading?: boolean;
  /** 작업 일지's 승인 요청 → its card in 정하실 일. */ onDecide?: (approvalId: string) => void;
  /** Absent = read-only: no buttons. */ actions?: OpsActions;
}) {
  const acts = useOpsActs(actions);
  const st = useCtl()?.feed.state ?? null;
  const ask = acts.ask;
  const copy = ask ? askCopy(ask.a, ask.title) : null;
  // stalled work with a tap the owner can make goes up top; the rest stays on the loop below, each card in one place
  const kept = map.moving.filter((m) => !isHidden(st, m.key, now));
  const todo = kept.filter((m) => m.stalled && (m.acts ?? []).some(acts.usable));
  const todoKeys = new Set(todo.map((m) => m.key));
  const moving = kept.filter((m) => !todoKeys.has(m.key));
  const cells = stripOf(map);
  // the answer to a tap whose card has since left the screen (dropped, stopped) still gets said once, up top
  // (a strip cell keeps its own answer: the cell stays when its button goes)
  const shownKeys = new Set([...todoKeys, ...moving.slice(0, MOVE_SHOWN).map((m) => m.key)]);
  const orphan = acts.note && !acts.note.key.startsWith('st:') && !shownKeys.has(acts.note.key) ? acts.note : null;
  const busy = (m: HubMode) => map.workers.some((w) => w.mode === m.id);
  const calm = (m: HubMode) => !!m.paused || (m.state === 'ok' && loud(m).length === 0);
  const problems = modes.filter((m) => !calm(m)).sort((a, b) => (RANK[stateClass(a.state)] ?? 9) - (RANK[stateClass(b.state)] ?? 9) || loud(b).length - loud(a).length);
  const quiet = modes.filter(calm).sort((a, b) => Number(busy(b)) - Number(busy(a)) || Number(!!a.paused) - Number(!!b.paused));
  const of = (m: HubMode) => map.workers.filter((w) => w.mode === m.id);
  const source = orgLoading ? '조직 기록 읽는 중' : map.orgLinked ? '조직 기록과 허브 기록' : '허브 기록만, 조직 기록은 연결 안 됨';
  return (
    <section className={`om${map.workers.length ? ' working' : ''}`} aria-labelledby="om-title" data-testid="ov-map">
      <header className="om-head">
        <h2 id="om-title">운영 고리</h2>
        <p className="om-head-n">{source}, 갱신 {fetched}</p>
        {orphan && <p className={`om-act-msg ${orphan.tone}`} role="status">{orphan.text}</p>}
      </header>
      {todo.length > 0 && <Todo items={todo} acts={acts} />}
      <nav className="om-field" aria-label="현장">
        <h3 className={`om-sub-h${problems.length ? ' hot' : ''}`}>{problems.length ? <>문제 있는 현장 <b>{problems.length}곳</b></> : '문제 있는 현장 없음'}<span className="n">{problems.length ? `현장 ${modes.length}곳 중` : modes.length ? `현장 ${modes.length}곳 모두 정상이거나 일부러 멈춰 둠` : '현장 목록이 비어 있어요'}</span></h3>
        {problems.length > 0 && <ul className="om-problems" data-testid="om-problems">{problems.map((m) => <Problem key={m.id} m={m} workers={of(m)} now={now} onOpen={() => onOpenMode(m.id)} />)}</ul>}
      </nav>
      <div className="om-loop">
        <h3 className="om-sub-h">고리 <span className="n">계획에서 학습까지, 학습은 다음 계획으로</span></h3>
        <Strip cells={cells} orgLoading={orgLoading} acts={acts} />
      </div>
      {quiet.length > 0 && (
        <nav className="om-still" aria-label="조용한 현장">
          <h3 className="om-sub-h">조용한 곳 <span className="n">{quiet.length}곳, 주의 없음</span></h3>
          <ul className="om-quiet" data-testid="om-quiet">{quiet.map((m) => <Quiet key={m.id} m={m} workers={of(m)} now={now} onOpen={() => onOpenMode(m.id)} />)}</ul>
        </nav>
      )}
      <div className="om-foot">
        <MovingWork items={moving} now={now} acts={acts} />
        <Log log={map.log} now={now} onDecide={onDecide} />
      </div>
      {ask && copy && (
        <CtlConfirm title={copy.title} confirmLabel={copy.label} tone="danger" onClose={() => acts.setAsk(null)} onConfirm={() => acts.exec(ask.key, ask.a)}>
          <p>{copy.body}</p>
        </CtlConfirm>
      )}
    </section>
  );
}
