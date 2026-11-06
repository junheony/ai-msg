import { LIMIT_TICK } from '../../shared/hub-game';
import type { HubAchievement, HubGame, HubGameLimit, HubMode, HubResolved, HubState, HubStatus } from '../../shared/hub-types';
import { ChevronRightIcon, GameIcon, HubIcon, ReloadIcon } from './HubIcons';
import { ResearchPanel } from './research/ResearchPanel';
import { decisionOf, headlineOf, kpisOf, StatePill } from './HubPage';
import { isTechnical, plain, plainLine } from './plain';
import { modeDef, STATE_LABEL, stateClass, type HubModeKey } from './modes';
import { relTime, spanText, untilTime } from './time';
import { ApprovalInbox } from './controls/Approvals';
import { ModeActions } from './controls/CardActions';
import { useCtl } from './controls/context';
import { Recommendations } from './controls/Recommend';

const toInbox = () => document.getElementById('hub-inbox')?.scrollIntoView({ block: 'start', behavior: 'smooth' });

const RANK: Record<HubState, number> = { down: 0, warn: 1, unknown: 2, idle: 3, ok: 4 };
const worstOf = (modes: HubMode[]): HubState => modes.reduce<HubState>((w, m) => (RANK[m.state] < RANK[w] ? m.state : w), 'ok');

const DAY_MS = 86_400_000;
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const weekdayOf = (day: string) => WEEKDAY[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? '';

/**
 * One row of 모드별 상태: name · state · what the owner would want to know (the troubled mode's next step in plain
 * words, or the healthy mode's headline) · two figures · when it last moved · a way in. A row, not a card: nine of them
 * read as one list, and only the troubled ones carry colour.
 */
export function ModeRow({ mode, todo, now, onOpenMode }: { mode: HubMode; todo: Todo | undefined; now: number; onOpenMode: (m: HubModeKey) => void }) {
  const def = modeDef(mode.id);
  const kpis = kpisOf(mode).slice(0, 2);
  const line = todo ? todo.text : plain(headlineOf(mode));
  const next = todo?.act ?? null;
  return (
    <article className={`ov-row ${stateClass(mode.state)}`} data-mode={mode.id} aria-label={mode.name}>
      <span className="ov-row-name">
        <span className="ico"><HubIcon name={def.icon} /></span>
        <b>{mode.name}</b>
        {mode.tag && <span className="hub-tag" title={mode.tag}>{plain(mode.tag)}</span>}
      </span>
      <StatePill state={mode.state} label={mode.stateLabel} />
      <span className="ov-row-line" title={headlineOf(mode)}>
        <span className="t">{line}</span>
        {next && <span className="hint">{next}</span>}
      </span>
      {kpis.length > 0 && (
        <span className="ov-row-k">
          {kpis.map((k, i) => <span key={i}><span className="l">{plain(k.label) || k.label}</span><b className={k.status ?? ''}>{plain(k.value) || k.value}{k.unit ? <small>{k.unit}</small> : null}</b></span>)}
        </span>
      )}
      <span className="ov-row-end">
        <span className="ov-row-at">{relTime(mode.lastActivity, now)}</span>
        <ModeActions mode={mode.id} place="card" onInbox={toInbox} />
        <button type="button" className="ov-open" onClick={() => onOpenMode(mode.id)} aria-label={`${mode.name} 열기`}>{mode.id === 'msg' ? '터미널' : '열기'} <ChevronRightIcon /></button>
      </span>
    </article>
  );
}

/** 무장애 연속, as one cell of the summary band: the run, the last seven KST days as ticks (oldest first), the best run. */
function Streak({ game, today }: { game: HubGame; today: string }) {
  const first = game.since === today;
  return (
    <section className="ov-cell ov-streak" aria-label="무장애 연속">
      <span className="ov-cell-l">무장애 연속</span>
      <span className="ov-cell-v"><b>{game.streak}</b>일</span>
      <ol className="ov-week" aria-label="최근 7일">
        {game.last7.map((d) => (
          <li key={d.day} className={d.state} title={`${d.day} ${d.state === 'ok' ? '무장애' : d.state === 'down' ? '장애' : '기록 없음'}`}>
            <i />
            <span>{weekdayOf(d.day)}</span>
          </li>
        ))}
      </ol>
      <span className="ov-cell-s">최장 {game.best}일, 오늘 해결 {game.resolvedToday}건, {first ? '오늘부터 기록' : `${game.since.slice(5).replace('-', '/')}부터 기록`}</span>
    </section>
  );
}

/** 해결: a 주의 that left since the last pass, struck through, with how long it stood. Under 할 일, never one of them. */
function Resolved({ items, now }: { items: HubResolved[]; now: number }) {
  if (items.length === 0) return null;
  return (
    <ul className="ov-resolved" aria-label="최근 해결">
      {items.map((r) => (
        <li key={`${r.mode}-${r.resolvedAt}-${r.text}`} className={r.level}>
          <span className="t"><b className="hub-who">{r.modeName}</b><s>{r.text}</s><span className="hint">{spanText(r.tookMs)} 만에 해결</span></span>
          <span className="at">{relTime(r.resolvedAt, now)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Words the owner can act on, or null: a line carrying a file, path, unit, command, job id or lowercase service name
 * (`nexus 서비스 확인`, `renders/draft.mp4`, `v9pp-ex 실패`) is the operator's, and stays on the mode's own page.
 */
function ownerWords(text: string | null | undefined): string | null {
  if (!text || isTechnical(text)) return null;
  const t = plain(text);
  if (!t || /\/|\\|\b\w+\.(?:[a-z]{2,5})\b|\b[a-z]+_[a-z]+\b|\b[a-z]{3,}\b|\b(?=[a-z0-9-]*[a-z])[a-z0-9]+(?:-[a-z0-9]+)+\b|`|\$\s|--\w/.test(t)) return null;
  return t;
}

interface Todo { key: string; tone: 'bad' | 'warn'; who: string; text: string; act: string | null; onGo: () => void; go: string }

/** 할 일, most urgent first: approvals waiting on the owner, each 장애/주의 mode's one next step, an account near its weekly cap. */
function todosOf(modes: HubMode[], pending: number, limits: HubGameLimit[], now: number, onOpenMode: (m: HubModeKey) => void): Todo[] {
  const out: Todo[] = [];
  if (pending > 0) out.push({ key: 'inbox', tone: 'warn', who: '승인함', text: `승인 요청 ${pending}건이 결정을 기다려요`, act: '내용을 읽고 승인 또는 거절', onGo: toInbox, go: '열기' });
  const troubled = modes.filter((m) => m.state === 'down' || m.state === 'warn').sort((a, b) => RANK[a.state] - RANK[b.state]);
  for (const m of troubled) {
    const alert = m.alerts.find((a) => a.level === 'bad') ?? m.alerts.find((a) => a.level === 'warn') ?? null;
    const decision = decisionOf(m);
    const text = ownerWords(alert ? plainLine(alert.text).text : null) ?? ownerWords(headlineOf(m)) ?? `${STATE_LABEL[m.state]} 상태`;
    const act = ownerWords(alert?.hint) ?? (decision === '조치 없음' ? null : ownerWords(decision));
    out.push({ key: `mode-${m.id}`, tone: m.state === 'down' ? 'bad' : 'warn', who: m.name, text, act, onGo: () => onOpenMode(m.id), go: '보기' });
  }
  for (const l of limits) {
    const pct = l.weekly === null ? null : Math.round(l.weekly);
    if (pct === null || pct < LIMIT_TICK) continue;
    const reset = untilTime(l.resetsAt, now);
    out.push({ key: `limit-${l.id}`, tone: pct >= 95 ? 'bad' : 'warn', who: l.label, text: `이번 주 한도 ${Math.min(100, pct)}% 사용`, act: `${reset ? `초기화 ${reset} · ` : ''}그 전엔 다른 계정에 맡기기`, onGo: () => document.getElementById('hub-limits')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), go: '한도 보기' });
  }
  return out.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'bad' ? -1 : 1));
}

const TODO_MAX = 4;

/** 먼저 볼 것: the four most urgent, one line per thing the owner can do, a way to it on the right; "없음" when everything runs by itself. */
function Todos({ items }: { items: Todo[] }) {
  if (items.length === 0) return <p className="ov-todo-none">지금 할 일 없음. 모두 스스로 돌아가는 중이에요.</p>;
  const rest = items.length - TODO_MAX;
  return (
    <>
    <ul className="ov-todo" aria-label="할 일">
      {items.slice(0, TODO_MAX).map((t) => (
        <li key={t.key} className={t.tone} data-todo={t.key}>
          <i className={`hub-dot ${t.tone}`} />
          <span className="t">
            <b className="hub-who">{t.who}</b>
            <span className="what">{t.text}</span>
            {t.act && <span className="hint">{t.act}</span>}
          </span>
          <button type="button" className="ov-go" onClick={t.onGo} aria-label={`${t.who} ${t.go}`}>{t.go} <ChevronRightIcon /></button>
        </li>
      ))}
    </ul>
    {rest > 0 && <p className="ov-todo-more">나머지 {rest}건은 <button type="button" onClick={() => document.getElementById('hub-modes')?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>모드별 상태</button>에 있어요</p>}
    </>
  );
}

/** 계정 한도: each seat's weekly use as an XP gauge with the 80% tick. */
function Limits({ limits, now }: { limits: HubGameLimit[]; now: number }) {
  return (
    <section className="ov-side-block gx-limits" id="hub-limits" aria-label="계정 한도">
      <header className="ov-h"><h2>계정 한도</h2><span className="n">이번 주 사용량, 눈금은 {LIMIT_TICK}%</span></header>
      <ul className="gx-xps">
        {limits.map((l) => {
          const pct = l.weekly === null ? null : Math.max(0, Math.min(100, Math.round(l.weekly)));
          const tone = pct === null ? 'none' : pct >= 95 ? 'bad' : pct >= LIMIT_TICK ? 'warn' : 'ok';
          const reset = untilTime(l.resetsAt, now);
          return (
            <li key={l.id} className={tone}>
              <span className="gx-xp-l">{l.label}</span>
              <span className="gx-xp" role="meter" aria-label={`${l.label} 주간 한도`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined} aria-valuetext={pct === null ? '정보 없음' : `${pct}%`}>
                <i style={{ width: `${pct ?? 0}%` }} />
                <b className="gx-tick" style={{ left: `${LIMIT_TICK}%` }} />
              </span>
              <span className="gx-xp-v">{pct === null ? '—' : `${pct}%`}</span>
              <span className="gx-xp-r">{reset ? `초기화 ${reset}` : pct === null ? '정보 없음' : ''}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Badges({ items }: { items: HubAchievement[] }) {
  const earned = items.filter((a) => a.earned).length;
  return (
    <section className="ov-block gx-ach" aria-label="업적">
      <header className="ov-h"><h2>업적</h2><span className="n">기록과 지금 한도로만 계산</span><span className="cnt">{earned} / {items.length}</span></header>
      <ul className="gx-badges">
        {items.map((a) => (
          <li key={a.id} className={a.earned ? 'earned' : 'locked'} data-ach={a.id}>
            <span className="gx-medal" aria-hidden="true"><GameIcon name={a.earned ? 'medal' : 'lock'} size={22} /></span>
            <span className="gx-badge-l">{a.label}</span>
            <span className="gx-badge-d">{a.earned ? `획득, ${a.detail}` : a.detail}</span>
            {!a.earned && <span className="gx-prog" role="meter" aria-label={`${a.label} 진행`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(a.progress * 100)}><i style={{ width: `${Math.round(a.progress * 100)}%` }} /></span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The 자개 inlay (BRIEF20, DESIGN_DIRECTION.md §5): every mode as one tile set into a lacquer tray, in rail order. A healthy
 * tile is nacre, 주의 an amber glaze, 장애 cinnabar, an idle one bare lacquer. Each tile opens its mode.
 */
function Inlay({ modes, onOpenMode }: { modes: HubMode[]; onOpenMode: (m: HubModeKey) => void }) {
  return (
    <nav className="ov-inlay" aria-label="모드 한눈에">
      {modes.map((m) => {
        // one short figure, never a second copy of the state word
        const label = m.stateLabel || STATE_LABEL[m.state];
        const k = kpisOf(m).find((x) => { const v = plain(x.value) || x.value; return v.length <= 7 && v !== label && v !== STATE_LABEL[m.state]; });
        const fig = k ? (plain(k.value) || k.value) : null;
        return (
          <button key={m.id} type="button" className={`ov-tile ${stateClass(m.state)}`} data-mode={m.id} onClick={() => onOpenMode(m.id)} aria-label={`${m.name} ${label}, 열기`}>
            <span className="ov-tile-n">{m.name}</span>
            <span className="ov-tile-s">{label}</span>
            {fig && <span className="ov-tile-f" title={k ? `${plain(k.label) || k.label} ${fig}` : undefined}>{fig}{k?.unit ? <small>{k.unit}</small> : null}</span>}
          </button>
        );
      })}
    </nav>
  );
}

const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

/** The 개요's one sentence: what matters most right now, said the way the owner would say it. */
function sayOf(n: Record<HubState, number>, pending: number): string {
  if (n.down > 0) return `장애 ${n.down}곳을 먼저 봐야 해요`;
  if (pending > 0) return `결정할 일 ${pending}건이 기다려요`;
  if (n.warn > 0) return `급한 장애는 없고, ${n.warn}곳에 주의가 있어요`;
  return '모두 제자리에서 돌고 있어요';
}

/**
 * The 개요, for the owner and nothing else, in the order they need it: one sentence on where things stand, the band of
 * figures under it, and what to look at first (지금 상태); then 추천 다음 작업 as one queue with the 승인함 and the limits
 * beside it; then every mode as one row; then 업적. Job folders, engines and logs live in 실행 관리; the server's facts stay folded.
 */
export function HubOverview({ status, error, loading, fetchedAt, now, pushOn, onOpenMode, onRefresh }: { status: HubStatus | null; error: string | null; loading: boolean; fetchedAt: number | null; now: number; pushOn: boolean; onOpenMode: (m: HubModeKey) => void; onRefresh: () => void }) {
  const modes = status?.modes ?? [];
  const game = status?.game ?? null;
  const ctl = useCtl()?.feed.state ?? null;
  const n: Record<HubState, number> = { down: 0, warn: 0, ok: 0, idle: 0, unknown: 0 };
  for (const m of modes) n[m.state]++;
  const pending = ctl ? ctl.approvals.pending.filter((a) => !a.locked).length : 0;
  const limits = game?.limits ?? [];
  const todos = todosOf(modes, pending, limits, now, onOpenMode);
  const byMode = new Map(todos.filter((t) => t.key.startsWith('mode-')).map((t) => [t.key.slice(5), t]));
  const sources = modes.reduce((s, m) => s + m.sources.filter((x) => !x.off).length, 0);
  const sourcesOk = modes.reduce((s, m) => s + m.sources.filter((x) => x.ok && !x.off).length, 0);
  const off = modes.filter((m) => m.state === 'idle' && m.stateLabel).length;
  const counts = [
    n.down && `장애 ${n.down}`, n.warn && `주의 ${n.warn}`, `정상 ${n.ok}`, n.idle - off && `대기 ${n.idle - off}`, off && `꺼짐 ${off}`, n.unknown && `미확인 ${n.unknown}`,
  ].filter(Boolean).join(', ');
  const worst = worstOf(modes);
  const peak = limits.reduce<number | null>((p, l) => (l.weekly === null ? p : Math.max(p ?? 0, Math.round(l.weekly))), null);
  const today = game ? (game.last7.at(-1)?.day ?? game.since) : '';
  const resolved = game ? game.resolved.filter((r) => now - Date.parse(r.resolvedAt) < DAY_MS).slice(0, 2) : [];
  const fetched = relTime(fetchedAt ? new Date(fetchedAt).toISOString() : null, now);
  return (
    <div className="hub-page ov" data-testid="hub-overview">
      <div className="ov-bar">
        <span className="ov-when">{KST.format(now)} 기준</span>
        <span className="ov-ro">{ctl ? '보기는 자유, 조치는 확인한 뒤에만 실행' : '읽기 전용'}</span>
        <button type="button" className="ov-reload" onClick={onRefresh} disabled={loading} aria-label="지금 새로고침"><ReloadIcon /> <span className="pill-label">{loading ? '불러오는 중…' : '새로고침'}</span></button>
      </div>
      {error && <div className="hub-notice" role="alert">상태를 불러오지 못했어요{isTechnical(error) ? '' : `. ${plain(error)}`}{status ? `. 마지막 성공 ${fetched}` : ''}</div>}
      {!status && !error && <div className="hub-notice muted hub-loading" role="status">상태를 불러오는 중…</div>}
      {status && (
        <section className="ov-brief" aria-label="지금 상태">
          <div className={`ov-lead ${stateClass(worst)}`} data-testid="hub-lead">
            <h1 className="ov-say">{sayOf(n, pending)}</h1>
            <p className="ov-counts">모드 {modes.length}개 중 {counts}</p>
            {todos.length === 0 && <p className="ov-calm">지금 결정할 것 없음</p>}
          </div>
          <Inlay modes={modes} onOpenMode={onOpenMode} />
          <div className="ov-band">
            {ctl && (
              <button type="button" className={`ov-cell ov-cell-btn${pending ? ' warn' : ''}`} onClick={toInbox}>
                <span className="ov-cell-l">결정 대기</span>
                <span className="ov-cell-v"><b>{pending}</b>건</span>
                <span className="ov-cell-s">{pending ? '승인함에서 결정' : '기다리는 승인 없음'}</span>
              </button>
            )}
            <div className="ov-cell">
              <span className="ov-cell-l">자료</span>
              <span className="ov-cell-v"><b>{sourcesOk}</b>/{sources}</span>
              <span className="ov-cell-s">갱신 {fetched}</span>
            </div>
            {peak !== null && (
              <div className={`ov-cell${peak >= 95 ? ' bad' : peak >= LIMIT_TICK ? ' warn' : ''}`}>
                <span className="ov-cell-l">계정 한도</span>
                <span className="ov-cell-v"><b>{Math.min(100, peak)}</b>%</span>
                <span className="ov-cell-s">가장 많이 쓴 계정</span>
              </div>
            )}
            {game && <Streak game={game} today={today} />}
          </div>
          <div className="ov-first">
            <header className="ov-h"><h2>먼저 볼 것</h2><span className="n">급한 것부터</span><span className="cnt">{todos.length}</span></header>
            <Todos items={todos} />
          </div>
        </section>
      )}
      <div className="ov-main">
        <div className="ov-main-l">{status && <Recommendations modes={modes} now={now} />}</div>
        <aside className="ov-main-r">
          <div id="hub-inbox"><ApprovalInbox now={now} /></div>
          {limits.length > 0 && <Limits limits={limits} now={now} />}
          {resolved.length > 0 && (
            <section className="ov-side-block" aria-label="최근 해결 기록">
              <header className="ov-h"><h2>최근 해결</h2><span className="n">지난 24시간</span></header>
              <Resolved items={resolved} now={now} />
            </section>
          )}
        </aside>
      </div>
      <section className="ov-block ov-modes" id="hub-modes" aria-label="모드">
        <header className="ov-h"><h2>모드별 상태</h2><span className="n">문제 있는 곳만 색으로 표시</span><span className="cnt">{modes.length}</span></header>
        <div className="ov-rows">
          {modes.map((m) => <ModeRow key={m.id} mode={m} todo={byMode.get(m.id)} now={now} onOpenMode={onOpenMode} />)}
        </div>
      </section>
      {game && <Badges items={game.achievements} />}
      <ResearchPanel />
      {status && (
        <details className="sec" data-testid="hub-server">
          <summary><span className="sec-title">서버 상태</span><span className="n">갱신 {fetched}</span></summary>
          <div className="b">
            <div className="kv one">
              <div><span>컴퓨터</span><b>{status.host}</b></div>
              <div><span>상태 생성</span><b>{relTime(status.generated_at, now)}</b></div>
              <div><span>마지막 수신</span><b>{fetchedAt ? relTime(new Date(fetchedAt).toISOString(), now) : '—'}</b></div>
              <div><span>갱신</span><b>{pushOn ? '푸시 · 변화 때마다 (15초 점검)' : '폴링 15초'} · 서버 캐시 15초</b></div>
              <div><span>상태 뜻</span><b>{(Object.keys(STATE_LABEL) as HubState[]).map((s) => STATE_LABEL[s]).join(' / ')}</b></div>
            </div>
          </div>
        </details>
      )}
      {status && game && <p className="gx-foot">무장애와 해결 기록은 한국 날짜 기준, 최근 90일</p>}
    </div>
  );
}
