import { useId } from 'react';
import { healthScore, modeHp, LIMIT_TICK } from '../../shared/hub-game';
import type { HubAchievement, HubGame, HubGameLimit, HubMode, HubResolved, HubState, HubStatus } from '../../shared/hub-types';
import { ChevronRightIcon, GameIcon, HubIcon, ReloadIcon } from './HubIcons';
import { ResearchPanel } from './research/ResearchPanel';
import { Attention, decisionOf, headlineOf, kpisOf, Lead, StatePill } from './HubPage';
import { isTechnical, plain } from './plain';
import { modeDef, STATE_LABEL, stateClass, type HubModeKey } from './modes';
import { relTime, spanText, untilTime } from './time';
import { ApprovalInbox } from './controls/Approvals';
import { ModeActions } from './controls/CardActions';
import { useCtl } from './controls/context';

const toInbox = () => document.getElementById('hub-inbox')?.scrollIntoView({ block: 'start', behavior: 'smooth' });

const RANK: Record<HubState, number> = { down: 0, warn: 1, unknown: 2, idle: 3, ok: 4 };
const worstOf = (modes: HubMode[]): HubState => modes.reduce<HubState>((w, m) => (RANK[m.state] < RANK[w] ? m.state : w), 'ok');

const DAY_MS = 86_400_000;
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const weekdayOf = (day: string) => WEEKDAY[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? '';
const gradeOf = (score: number) => (score >= 90 ? '최상' : score >= 75 ? '양호' : score >= 50 ? '주의' : '위험');
const gradeClass = (score: number) => (score >= 75 ? 'ok' : score >= 50 ? 'warn' : 'bad');

/** A mode's HP as ten cells (정상 100 / 대기 80 / 미확인 70 / 주의 50 / 장애 0), the number beside it. */
function HpBar({ mode }: { mode: HubMode }) {
  const hp = modeHp(mode.state);
  const lit = Math.round(hp / 10);
  return (
    <div className={`gx-hp ${stateClass(mode.state)}`} role="meter" aria-label={`${mode.name} HP`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={hp}>
      <span className="gx-hp-k" aria-hidden="true"><GameIcon name="heart" size={13} /> HP</span>
      <span className="gx-hp-cells" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < lit ? 'on' : undefined} />)}</span>
      <span className="gx-hp-v" aria-hidden="true">{hp}<span className="u">/100</span></span>
    </div>
  );
}

/** One card: name · state · the mode's headline · two KPIs · its worst alert (or its next decision) · HP · a way in. */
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
      <HpBar mode={mode} />
      <div className="ft">
        <span>마지막 활동 {relTime(mode.lastActivity, now)}</span>
        <ModeActions mode={mode.id} place="card" onInbox={toInbox} />
        <button type="button" className="open" onClick={() => onOpenMode(mode.id)} aria-label={`${mode.name} 열기`}>{mode.id === 'msg' ? '터미널' : '열기'} <ChevronRightIcon /></button>
      </div>
    </article>
  );
}

/** 건강 점수: the mean of the mode scores in a ring, filled once when the page opens. */
function ScoreRing({ score }: { score: number | null }) {
  const id = useId().replace(/:/g, '');
  const r = 52;
  const len = 2 * Math.PI * r;
  const fill = score === null ? 0 : (score / 100) * len;
  const grade = score === null ? '기록 없음' : gradeOf(score);
  return (
    <div className={`gx-score ${score === null ? 'none' : gradeClass(score)}`} role="img" aria-label={score === null ? '건강 점수 없음' : `건강 점수 ${score}점 · ${grade}`} data-testid="hub-score">
      <svg viewBox="0 0 128 128" aria-hidden="true">
        <defs>
          <linearGradient id={`gx-ring-${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" className="gx-stop-a" />
            <stop offset="1" className="gx-stop-b" />
          </linearGradient>
        </defs>
        <circle className="gx-ring-track" cx="64" cy="64" r={r} />
        <circle className="gx-ring-fill" cx="64" cy="64" r={r} stroke={`url(#gx-ring-${id})`} strokeDasharray={`${fill} ${len}`} style={{ ['--gx-len' as string]: `${len}` }} transform="rotate(-90 64 64)" />
      </svg>
      <span className="gx-score-in" aria-hidden="true">
        <span className="gx-score-k">건강 점수</span>
        <b>{score ?? '—'}</b>
        <span className="gx-grade">{grade}</span>
      </span>
    </div>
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
      <p className="gx-streak-foot">최장 {game.best}일 · {first ? '오늘부터 기록' : `${game.since.slice(5).replace('-', '/')}부터 기록`}</p>
    </section>
  );
}

/** 해결: a 주의 that left since the last pass, struck through, with how long it stood. Outside the 주의 list on purpose. */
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

/** 계정 한도: each seat's weekly use as an XP gauge with the 80% tick. */
function Limits({ limits, now }: { limits: HubGameLimit[]; now: number }) {
  return (
    <section className="gx-panel gx-limits" aria-label="계정 한도">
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
 * The 개요, for the owner and nothing else: score and streak, the decision, what waits on them (승인함), what needs
 * attention, the limits, one card per mode, 업적. Job folders, engines and logs live in 실행 관리 (a sheet off 다음 작업);
 * the server's facts stay folded.
 */
export function HubOverview({ status, error, loading, fetchedAt, now, pushOn, onOpenMode, onRefresh }: { status: HubStatus | null; error: string | null; loading: boolean; fetchedAt: number | null; now: number; pushOn: boolean; onOpenMode: (m: HubModeKey) => void; onRefresh: () => void }) {
  const modes = status?.modes ?? [];
  const game = status?.game ?? null;
  const ctl = useCtl()?.feed.state ?? null;
  const n = { down: 0, warn: 0, ok: 0, idle: 0, unknown: 0 };
  for (const m of modes) n[m.state]++;
  const attention = modes.flatMap((m) => m.alerts.filter((a) => a.level !== 'info').map((a) => ({ ...a, who: m.name, onWho: () => onOpenMode(m.id) })));
  attention.sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
  const first = attention[0];
  const sources = modes.reduce((s, m) => s + m.sources.filter((x) => !x.off).length, 0);
  const sourcesOk = modes.reduce((s, m) => s + m.sources.filter((x) => x.ok && !x.off).length, 0);
  const off = modes.filter((m) => m.state === 'idle' && m.stateLabel).length;
  const headline = `장애 ${n.down} · 주의 ${n.warn} · 정상 ${n.ok}${n.idle - off ? ` · 대기 ${n.idle - off}` : ''}${off ? ` · 꺼짐 ${off}` : ''}${n.unknown ? ` · 미확인 ${n.unknown}` : ''}`;
  const decision = first ? `${first.who} — ${first.text}${first.hint && !isTechnical(first.hint) ? ` → ${first.hint}` : ''}` : '지금 결정할 것 없음';
  const score = healthScore(modes.map((m) => m.state));
  const today = game ? (game.last7.at(-1)?.day ?? game.since) : '';
  const resolved = game ? game.resolved.filter((r) => now - Date.parse(r.resolvedAt) < DAY_MS).slice(0, 2) : [];
  return (
    <div className="hub-page gx" data-testid="hub-overview">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="grid" size={18} /></span>
        <h1>개요</h1>
        <span className="meta" title={status ? `${status.host} · 소스 ${sourcesOk}/${sources}` : undefined}>모드 {modes.length}개 · 자료 {sourcesOk}/{sources} 정상</span>
        <span className="ph-end">
          <span className="pill">{ctl ? '조치는 확인 후 실행' : '읽기 전용'}</span>
          <button type="button" className="pill btn" onClick={onRefresh} disabled={loading} aria-label="지금 새로고침"><ReloadIcon /> <span className="pill-label">{loading ? '불러오는 중…' : '새로고침'}</span></button>
        </span>
      </header>
      {error && <div className="hub-notice" role="alert">상태를 불러오지 못했어요 · {error}{status ? ` · 마지막 성공 ${relTime(fetchedAt ? new Date(fetchedAt).toISOString() : null, now)}` : ''}</div>}
      {!status && !error && <div className="hub-notice muted">상태를 불러오는 중…</div>}
      {status && (
        <div className={`gx-top${game ? '' : ' solo'}`}>
          <section className="gx-panel gx-hero" aria-label="건강">
            <ScoreRing score={score} />
            <div className="gx-hero-main">
              <Lead state={worstOf(modes)} headline={headline} decision={decision} />
              {game && (
                <div className="gx-chips">
                  <span className="gx-chip"><GameIcon name="flame" size={14} /> 무장애 {game.streak}일</span>
                  <span className="gx-chip">최장 기록 {game.best}일</span>
                  <span className="gx-chip">오늘 해결 {game.resolvedToday}건</span>
                </div>
              )}
            </div>
          </section>
          {game && <Streak game={game} today={today} />}
        </div>
      )}
      <div id="hub-inbox"><ApprovalInbox now={now} /></div>
      {status && (
        <div className={`gx-split${game && game.limits.length ? '' : ' solo'}`}>
          <section className="sec open-static gx-panel gx-att" aria-label="주의 목록">
            <div className="sh"><span className="sec-title">주의 목록</span><span className="n">장애 → 주의 순 · 모드 이름을 누르면 이동</span><span className="cnt">{attention.length}</span></div>
            <Attention alerts={attention} now={now} who />
            <Resolved items={resolved} now={now} />
          </section>
          {game && game.limits.length > 0 && <Limits limits={game.limits} now={now} />}
        </div>
      )}
      <section className="gx-modes" aria-label="모드">
        <div className="gx-ph"><span className="sec-title">모드</span><span className="n">HP = 상태 점수</span><span className="cnt">{modes.length}</span></div>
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
              <div><span>호스트</span><b>{status.host}</b></div>
              <div><span>상태 생성</span><b>{relTime(status.generated_at, now)}</b></div>
              <div><span>마지막 수신</span><b>{fetchedAt ? relTime(new Date(fetchedAt).toISOString(), now) : '—'}</b></div>
              <div><span>갱신</span><b>{pushOn ? '푸시 · 변화 때마다 (15초 점검)' : '폴링 15초'} · 서버 캐시 15초</b></div>
              <div><span>상태 뜻</span><b>{(Object.keys(STATE_LABEL) as HubState[]).map((s) => STATE_LABEL[s]).join(' / ')}</b></div>
            </div>
          </div>
        </details>
      )}
      {status && <p className="gx-foot">건강 점수 = 모드 상태 평균 (정상 100 · 대기 80 · 미확인 70 · 주의 50 · 장애 0) · 무장애·해결 기록은 KST 날짜 기준, 최근 90일</p>}
    </div>
  );
}
