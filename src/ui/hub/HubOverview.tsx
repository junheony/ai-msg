import { LIMIT_TICK } from '../../shared/hub-game';
import type { HubAchievement, HubGame, HubGameLimit, HubMode, HubResolved, HubState, HubStatus } from '../../shared/hub-types';
import { ChevronRightIcon, GameIcon, HubIcon, ReloadIcon } from './HubIcons';
import { ResearchPanel } from './research/ResearchPanel';
import { decisionOf, Detail, headlineOf, kpisOf, Lead, StatePill } from './HubPage';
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

/** One card: name · state · the mode's headline · two KPIs · its worst alert (or its next decision) · a way in. */
export function HubCard({ mode, now, onOpenMode }: { mode: HubMode; now: number; onOpenMode: (m: HubModeKey) => void }) {
  const def = modeDef(mode.id);
  const alert = mode.alerts.find((a) => a.level === 'bad') ?? mode.alerts.find((a) => a.level === 'warn') ?? null;
  const kpis = kpisOf(mode).slice(0, 2);
  return (
    <article className={`card ${stateClass(mode.state)}`} data-mode={mode.id} aria-label={mode.name}>
      <div className="top">
        <span className="ico"><HubIcon name={def.icon} /></span>
        <h3>{mode.name}</h3>
        {mode.tag && <span className="hub-tag" title={mode.tag}>{plain(mode.tag)}</span>}
        <StatePill state={mode.state} label={mode.stateLabel} />
      </div>
      <p className="hl" title={headlineOf(mode)}>{plain(headlineOf(mode))}</p>
      {kpis.length > 0 && (
        <div className="ck">
          {kpis.map((k, i) => <div key={i}><span className="l">{plain(k.label) || k.label}</span><span className={`v ${k.status ?? ''}`}>{plain(k.value) || k.value}{k.unit ? <span className="u">{k.unit}</span> : null}</span></div>)}
        </div>
      )}
      <div className={`al ${alert ? alert.level : 'next'}`} title={alert ? alert.text : decisionOf(mode)}>{alert ? plain(alert.text) : `다음 · ${plain(decisionOf(mode))}`}</div>
      <div className="ft">
        <span>마지막 활동 {relTime(mode.lastActivity, now)}</span>
        <ModeActions mode={mode.id} place="card" onInbox={toInbox} />
        <button type="button" className="open" onClick={() => onOpenMode(mode.id)} aria-label={`${mode.name} 열기`}>{mode.id === 'msg' ? '터미널' : '열기'} <ChevronRightIcon /></button>
      </div>
    </article>
  );
}

/** 무장애 연속: the run, the last seven KST days as dots (oldest first), the best run. */
function Streak({ game, today }: { game: HubGame; today: string }) {
  const first = game.since === today;
  return (
    <section className="gx-panel gx-streak" aria-label="무장애 연속">
      <div className="gx-streak-top">
        <span className="gx-flame" aria-hidden="true"><GameIcon name="flame" size={22} /></span>
        <span className="gx-streak-n"><b>{game.streak}</b>일</span>
        <span className="gx-streak-l">장애 없이 연속</span>
      </div>
      <ol className="gx-week" aria-label="최근 7일">
        {game.last7.map((d) => (
          <li key={d.day} className={d.state} title={`${d.day} · ${d.state === 'ok' ? '무장애' : d.state === 'down' ? '장애' : '기록 없음'}`}>
            <i />
            <span>{weekdayOf(d.day)}</span>
          </li>
        ))}
      </ol>
      <p className="gx-streak-foot">최장 {game.best}일 · 오늘 해결 {game.resolvedToday}건 · {first ? '오늘부터 기록' : `${game.since.slice(5).replace('-', '/')}부터 기록`}</p>
    </section>
  );
}

/** 해결: a 주의 that left since the last pass, struck through, with how long it stood. Under 할 일, never one of them. */
function Resolved({ items, now }: { items: HubResolved[]; now: number }) {
  if (items.length === 0) return null;
  return (
    <ul className="gx-resolved" aria-label="최근 해결">
      {items.map((r) => (
        <li key={`${r.mode}-${r.resolvedAt}-${r.text}`} className={r.level}>
          <span className="gx-burst" aria-hidden="true"><GameIcon name="burst" size={18} /></span>
          <span className="t"><b className="hub-who">{r.modeName}</b><s>{r.text}</s><span className="hint">해결 · {spanText(r.tookMs)} 걸림</span></span>
          <span className="gx-stamp">해결!</span>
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

/** 지금 할 일: one row per thing the owner can do, a way to it on the right; "없음" when everything runs by itself. */
function Todos({ items }: { items: Todo[] }) {
  if (items.length === 0) return <div className="att empty gx-todo-none">지금 할 일 없음 · 모두 스스로 돌아가는 중</div>;
  return (
    <ul className="att gx-todo" aria-label="할 일">
      {items.map((t) => (
        <li key={t.key} className={t.tone} data-todo={t.key}>
          <i className={`hub-dot ${t.tone}`} />
          <span className="t">
            <b className="hub-who">{t.who}</b>
            {t.text}
            {t.act && <span className="hint">→ {t.act}</span>}
          </span>
          <button type="button" className="gx-go" onClick={t.onGo} aria-label={`${t.who} ${t.go}`}>{t.go} <ChevronRightIcon /></button>
        </li>
      ))}
    </ul>
  );
}

/** 계정 한도: each seat's weekly use as an XP gauge with the 80% tick. */
function Limits({ limits, now }: { limits: HubGameLimit[]; now: number }) {
  return (
    <section className="gx-panel gx-limits" id="hub-limits" aria-label="계정 한도">
      <div className="gx-ph"><span className="sec-title">계정 한도</span><span className="n">주간 사용 · {LIMIT_TICK}% 눈금</span></div>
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
    <section className="gx-panel gx-ach" aria-label="업적">
      <div className="gx-ph"><span className="sec-title">업적</span><span className="n">기록과 지금 한도로만 계산</span><span className="cnt">{earned} / {items.length}</span></div>
      <ul className="gx-badges">
        {items.map((a) => (
          <li key={a.id} className={a.earned ? 'earned' : 'locked'} data-ach={a.id}>
            <span className="gx-medal" aria-hidden="true"><GameIcon name={a.earned ? 'medal' : 'lock'} size={22} /></span>
            <span className="gx-badge-l">{a.label}</span>
            <span className="gx-badge-d">{a.earned ? `획득 · ${a.detail}` : a.detail}</span>
            {!a.earned && <span className="gx-prog" role="meter" aria-label={`${a.label} 진행`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(a.progress * 100)}><i style={{ width: `${Math.round(a.progress * 100)}%` }} /></span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The 개요, for the owner and nothing else: where things stand and what to do now (승인함, each troubled mode's next
 * step, a limit near its cap), the streak and the limits beside it, 추천 다음 작업 (진행 or 보류, each with its evidence),
 * the 승인함, one card per mode, 업적. Job folders, engines and logs live in 실행 관리 (a sheet off a card); the
 * server's facts stay folded.
 */
export function HubOverview({ status, error, loading, fetchedAt, now, pushOn, onOpenMode, onRefresh }: { status: HubStatus | null; error: string | null; loading: boolean; fetchedAt: number | null; now: number; pushOn: boolean; onOpenMode: (m: HubModeKey) => void; onRefresh: () => void }) {
  const modes = status?.modes ?? [];
  const game = status?.game ?? null;
  const ctl = useCtl()?.feed.state ?? null;
  const n = { down: 0, warn: 0, ok: 0, idle: 0, unknown: 0 };
  for (const m of modes) n[m.state]++;
  const pending = ctl ? ctl.approvals.pending.filter((a) => !a.locked).length : 0;
  const limits = game?.limits ?? [];
  const todos = todosOf(modes, pending, limits, now, onOpenMode);
  const first = todos[0];
  const sources = modes.reduce((s, m) => s + m.sources.filter((x) => !x.off).length, 0);
  const sourcesOk = modes.reduce((s, m) => s + m.sources.filter((x) => x.ok && !x.off).length, 0);
  const off = modes.filter((m) => m.state === 'idle' && m.stateLabel).length;
  const headline = `장애 ${n.down} · 주의 ${n.warn} · 정상 ${n.ok}${n.idle - off ? ` · 대기 ${n.idle - off}` : ''}${off ? ` · 꺼짐 ${off}` : ''}${n.unknown ? ` · 미확인 ${n.unknown}` : ''}`;
  const decision = first ? `${first.who} — ${first.text}${first.act ? ` → ${first.act}` : ''}` : '지금 결정할 것 없음';
  const today = game ? (game.last7.at(-1)?.day ?? game.since) : '';
  const resolved = game ? game.resolved.filter((r) => now - Date.parse(r.resolvedAt) < DAY_MS).slice(0, 2) : [];
  const side = game !== null;
  return (
    <div className="hub-page gx" data-testid="hub-overview">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="grid" size={18} /></span>
        <h1>개요</h1>
        <span className="meta">모드 {modes.length}개 · 자료 {sourcesOk}/{sources} 정상</span>
        <span className="ph-end">
          <span className="pill">{ctl ? '조치는 확인 후 실행' : '읽기 전용'}</span>
          <button type="button" className="pill btn" onClick={onRefresh} disabled={loading} aria-label="지금 새로고침"><ReloadIcon /> <span className="pill-label">{loading ? '불러오는 중…' : '새로고침'}</span></button>
        </span>
      </header>
      {error && <div className="hub-notice" role="alert">상태를 불러오지 못했어요{isTechnical(error) ? '' : ` · ${plain(error)}`}{status ? ` · 마지막 성공 ${relTime(fetchedAt ? new Date(fetchedAt).toISOString() : null, now)}` : ''}</div>}
      {!status && !error && <div className="hub-notice muted hub-loading" role="status">상태를 불러오는 중…</div>}
      {status && (
        <div className={`gx-top${side ? '' : ' solo'}`}>
          <section className="gx-panel gx-now" aria-label="지금 상태">
            <Lead state={worstOf(modes)} headline={headline} decision={decision} />
            <div className="gx-ph"><span className="sec-title">지금 할 일</span><span className="n">급한 것부터 · 오른쪽 버튼으로 바로 이동</span><span className="cnt">{todos.length}</span></div>
            <Todos items={todos} />
            <Resolved items={resolved} now={now} />
          </section>
          {game && (
            <div className="gx-side">
              <Streak game={game} today={today} />
              {limits.length > 0 && <Limits limits={limits} now={now} />}
            </div>
          )}
        </div>
      )}
      {status && <Recommendations modes={modes} now={now} />}
      <div id="hub-inbox"><ApprovalInbox now={now} /></div>
      <section className="gx-modes" aria-label="모드">
        <div className="gx-ph"><span className="sec-title">모드</span><span className="n">카드를 열면 자세히</span><span className="cnt">{modes.length}</span></div>
        <div className="cards">
          {modes.map((m) => <HubCard key={m.id} mode={m} now={now} onOpenMode={onOpenMode} />)}
        </div>
      </section>
      {game && <Badges items={game.achievements} />}
      <ResearchPanel />
      {status && (
        <details className="sec" data-testid="hub-server">
          <summary><span className="sec-title">서버 상태</span><span className="n">갱신 {relTime(fetchedAt ? new Date(fetchedAt).toISOString() : null, now)}</span></summary>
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
      {status && game && <p className="gx-foot">무장애·해결 기록은 한국 날짜 기준, 최근 90일</p>}
    </div>
  );
}
