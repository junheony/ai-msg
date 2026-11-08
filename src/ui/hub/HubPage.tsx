import { useCallback, useMemo, useState } from 'react';
import type { HubAlert, HubKpi, HubMode, HubModeId, HubSection, HubState, NexusHome as NexusHomeT, NexusPanel } from '../../shared/hub-types';
import type { LabState } from '../../shared/lab-types';
import { ExternalIcon, HubIcon, ReloadIcon } from './HubIcons';
import { Cards, Chart, Images, KvGrid, Steps } from './HubSections';
import { YappingHome } from './YappingHome';
import './quant.css';
import { LedgerPart, TradingScoreboard, TradingHome } from './TradingHome';
import { GameStudioHome } from './gamestudio/GameStudioHome';
import { readVideoProject, sfHeader, ShortsFactoryHome, VIDEO_PROJECTS, writeVideoProject, type VideoProject } from './ShortsFactoryHome';
import { modeDef, STATE_LABEL, stateClass } from './modes';
import { decisionOf, headlineOf, kpisOf, metricText } from './modeFacts';
import { isTechnical, plain, plainLine, saidError } from './plain';
import { fmtKstFull, relTime } from './time';
import { historyStats, readHistory } from './replay/history';
import { liveSrApi, type SrApi } from './sr/api';
import { paperBadge, SrPanel } from './sr/SrPanel';
import { useSrFeed, type SrFeed } from './sr/useSrFeed';
import { liveLabApi, type LabApi } from './lab/api';
import { LabPanel } from './lab/LabPanel';
import { GateBoard, BookBoard, ZoneBoard } from './TradingLab';
import { LAB_STATE_KO, TradingSummary } from './TradingSummary';
import { useLabFeed, type LabFeed } from './lab/useLabFeed';
import { liveBinanceApi, useBinanceFeed, type BinanceApi } from './binance/api';
import { BinancePanel } from './binance/BinancePanel';
import { liveBinanceCoachApi, useBinanceCoachFeed, type BinanceCoachApi } from './binance/coachApi';
import { lazyNamed } from '../lazyNamed';
import { useHash } from './useHash';
import { ENTRY_HASH, labHash, labPathOf, labSegFromHash, labSegOfPath, SUMMARY_HASH, TRADING_LAB_TABS } from './tradingViews';
import { liveEntryApi, type EntryApi } from './entry/api';
import { isEntryHash } from './entry/entryModel';

// The Trading room's 연구소 views: the lab gateway's page in a frame through the protected `/lab` relay. Loaded when a
// 연구소 tab is first opened, so the 요약 — the room's first screen — does not carry it.
const LabEmbed = lazyNamed(() => import('./lab/LabEmbed').then((m) => m.LabEmbed));
// NEXUS 대시보드 전체(143 화면)가 허브 몸통에 네이티브로 — 소스는 빌드 때 배포본에서 그대로 들어온다(nexus-native.vite.ts).
const NexusApp = lazyNamed(() => import('../nexus/NexusApp').then((m) => m.NexusApp));
declare const __NEXUS_DASH_COMMIT__: string | undefined;
const NEXUS_DASH_COMMIT = typeof __NEXUS_DASH_COMMIT__ === 'string' ? __NEXUS_DASH_COMMIT__ : 'dev';
// 타점: the merged entry workspace (cards + chart + SR/NEXUS context), its own chunk with the chart library behind it.
const EntryView = lazyNamed(() => import('./entry/EntryView').then((m) => m.EntryView));
import { ApprovalInbox } from './controls/Approvals';
import { ModeActions } from './controls/CardActions';
import { useCtl } from './controls/context';

/* ───────── atoms shared with the 개요 ───────── */

export function StatePill({ state, label }: { state: HubState; label?: string | undefined }) {
  return <span className={`hub-st ${stateClass(state)}`}><i />{label ?? STATE_LABEL[state]}</span>;
}

interface SourceRow { name: string; ok: boolean; off?: boolean | undefined; detail: string }

/**
 * 소스 상태: every feed behind a page, folded away. The header shows one dot; the rows only open on request, because a
 * real problem has already surfaced in plain words under 주의.
 */
/**
 * The Trading room's source rows in words. The server keeps its probe names (endpoints, file names) as stable ids;
 * the room shows what each one is. A name not listed here is put through plain() like any other line.
 */
const TRADING_SOURCE_KO: Record<string, string> = {
  'trading /api/status': '트레이딩룸 상태', 'trading /api/health': '트레이딩룸 헬스', 'trading snapshot': '트레이딩룸 스냅샷',
  'ver2 paper /api/paper/state': '페이퍼 엔진 상태', 'ver2 paper /api/health': '페이퍼 엔진 헬스', 'ver2 paper equity/trades': '페이퍼 엔진 자산·체결',
  'ver2 ledger /health': '원장 헬스', 'ver2 ledger /ledger/stats': '원장 통계', 'ver2 ledger /ledger/verify': '원장 검증',
  'go_live_status.json': '출격 준비 기록', 'maker_paper.json': '메이커 페이퍼 기록', 'live_desk.json': '라이브 데스크 기록', 'wave_paper.db': '웨이브 페이퍼 기록',
  sqlite: '웨이브 DB 읽기', 'git log': '최근 커밋', systemd: '타이머 상태',
};
export const tradingSourceName = (name: string): string => TRADING_SOURCE_KO[name] ?? plain(name);

/** NEXUS 머리 알약 — 대시보드 윗줄(TopNav)이 보여 주던 고장·수집·KILL·무장을 허브 머리에서 한 번만. 값은 수집기의 /api/v2/home 것. */
export function NexusHeadPills({ head }: { head: NexusHomeT['head'] }) {
  const gap = head.gap_age_s;
  const gapTxt = gap == null ? '수집 ?' : gap < 60 ? `수집 ${Math.round(gap)}초 전` : gap < 3600 ? `수집 ${Math.round(gap / 60)}분 전` : `수집 ${(gap / 3600).toFixed(1)}시간 전`;
  const gapCls = gap == null ? '' : gap > 600 ? 'bad' : gap > 120 ? 'warn' : 'ok';
  const fail = head.failed_nexus;
  return (
    <span className="nx-head" data-testid="nexus-head">
      <span className={`nx-hd ${fail == null ? '' : fail > 0 ? 'bad' : 'ok'}`} title="NEXUS 서비스 고장 수 / 전체 고장 수"><i />{fail == null ? '고장 ?' : `고장 ${fail}${head.failed_all != null ? `/${head.failed_all}` : ''}`}</span>
      <span className={`nx-hd ${gapCls}`} title="갭 수집기의 마지막 측정"><i />{gapTxt}</span>
      <span className={`nx-hd ${head.kill == null ? '' : head.kill ? 'bad' : 'ok'}`} title="엔진 kill 스위치"><i />{head.kill == null ? 'KILL ?' : head.kill ? 'KILL 켜짐' : 'KILL 꺼짐'}</span>
      <span className={`nx-hd ${head.armed_n == null ? '' : head.armed_n > 0 ? 'warn' : 'ok'}`} title="무장(ARMED) 전략 수"><i />{head.armed_n == null ? '무장 ?' : `무장 ${head.armed_n}`}</span>
    </span>
  );
}

export function SourceStatus({ sources, note }: { sources: SourceRow[]; note?: string | undefined }) {
  const live = sources.filter((s) => !s.off);
  const failed = live.filter((s) => !s.ok).length;
  const tone = live.length === 0 ? '' : failed === 0 ? 'ok' : failed === live.length ? 'bad' : 'warn';
  const word = live.length === 0 ? '사용 안 함' : failed === 0 ? '모두 정상' : `${failed}개 문제`;
  return (
    <details className="hub-sources" data-testid="hub-sources">
      <summary aria-label={`자료 상태 · ${word}`} title={word}><span className={`hub-dot ${tone}`} data-testid="hub-sources-dot" /><span>자세히</span></summary>
      <div className="hub-sources-panel">
        <ul>
          {sources.map((s) => <li key={s.name} className={s.off ? 'off' : s.ok ? 'ok' : 'bad'}><span className={`hub-dot ${s.off ? '' : s.ok ? 'ok' : 'warn'}`} /><span className="nm">{s.name}</span><span className="dt">{s.detail}</span></li>)}
        </ul>
        {note && <p className="hub-sources-note">{note}</p>}
      </div>
    </details>
  );
}

export { decisionOf, headlineOf, kpisOf };

/** The two lines every mode leads with: what is going on, and what to decide next. */
export function Lead({ state, headline, decision }: { state: HubState; headline: string; decision: string }) {
  return (
    <div className={`lead ${stateClass(state)}`} data-testid="hub-lead">
      <p className={`h${plain(headline).length > 56 ? ' long' : ''}`}>{plain(headline)}</p>
      <p className="d"><span className="d-k">다음 결정</span> {isTechnical(decision) ? <>아래 주의 항목 확인 <Detail text={decision} /></> : plain(decision)}</p>
    </div>
  );
}

export function Kpi({ k }: { k: HubKpi }) {
  const value = plain(k.value) || k.value;
  const { hint } = plainLine('', k.hint);
  // display size fits ~9 digit-width glyphs in the narrowest tile; Hangul/CJK glyphs are ~1.8 digits wide
  const width = Array.from(value).reduce((n, ch) => n + (/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1.8 : 1), 0) + (k.unit?.length ?? 0) * 0.7;
  const size = width > 13 ? ' xxs' : width > 11 ? ' xs' : width > 8 ? ' sm' : '';
  return (
    <div className={`kpi ${k.status ?? ''}`}>
      <span className="l" title={k.label}>{plain(k.label)}</span>
      <span className={`v${size}`} title={`${k.value}${k.unit ?? ''}`}>{value}{k.unit && <span className="u">{k.unit}</span>}</span>
      {hint && <span className={`h ${k.status ?? ''}`} title={k.hint}>{hint}</span>}
    </div>
  );
}

/** The raw collector line behind a rewritten one, folded: the owner reads the sentence, the operator can still copy the unit. */
export function Detail({ text }: { text: string }) {
  return <details className="hub-raw"><summary>자세히</summary><pre>{text}</pre></details>;
}

/** 주의: the alerts, worst first; a one-line "none" when the mode has nothing to flag. */
export function Attention({ alerts, now, who }: { alerts: (HubAlert & { who?: string; onWho?: () => void })[]; now: number; who?: boolean }) {
  if (alerts.length === 0) return <div className="att empty">주의 없음</div>;
  return (
    <ul className="att" aria-label="주의">
      {alerts.map((a, i) => {
        const p = plainLine(a.text, a.hint);
        return (
          <li key={i} className={a.level}>
            <i className={`hub-dot ${a.level}`} />
            <span className="t">
              {who && a.who && (a.onWho ? <button type="button" className="hub-who" onClick={a.onWho}>{a.who}</button> : <b className="hub-who">{a.who}</b>)}
              {p.text}
              {p.hint && <span className="hint">→ {p.hint}</span>}
              {p.detail && <Detail text={p.detail} />}
            </span>
            <span className="at">{a.at ? relTime(a.at, now) : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

/* ───────── drill-down sections ───────── */

function ListText({ text, hint }: { text: string; hint?: string | undefined }) {
  const p = plainLine(text, hint);
  return <span className="t">{p.text}{p.hint && <span className="hint">{p.hint}</span>}{p.detail && <Detail text={p.detail} />}</span>;
}

/** A status word at the start of a cell colours it (\b does not end a Hangul word, so the end is spelled out). */
const CELL_STATE: [RegExp, string][] = [[/^(?:가동|성공|정상|PASS|active|예)(?=$|[\s·(,])/, 'ok'], [/^(?:정지|대기|inactive|시작 중)(?=$|[\s·(,])/, 'warn'], [/^(?:실패|장애|failed|NO-GO|FAIL)(?=$|[\s·(,])/, 'bad']];
function cellClass(text: string, num: boolean): string {
  const st = CELL_STATE.find(([re]) => re.test(text))?.[1];
  return [num ? 'n' : '', st ? `st-${st}` : ''].filter(Boolean).join(' ');
}

function Table({ s }: { s: Extract<HubSection, { kind: 'table' }> }) {
  const num = new Set(s.num ?? []);
  const wrap = new Set(s.wrap ?? []);
  const cls = (text: string, j: number) => [cellClass(text, num.has(j)), wrap.has(j) ? 'w' : ''].filter(Boolean).join(' ');
  return (
    <div className="twrap">
      <table className="t">
        <thead><tr>{s.columns.map((c, i) => <th key={i} className={[num.has(i) ? 'n' : '', wrap.has(i) ? 'w' : ''].filter(Boolean).join(' ')}>{c}</th>)}</tr></thead>
        <tbody>{s.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={cls(c, j)}>{wrap.has(j) ? <span className="wtxt">{c}</span> : c}</td>)}</tr>)}</tbody>
      </table>
      {s.rows.length === 0 && <div className="sec-empty">자료 없음</div>}
    </div>
  );
}

function Bars({ s }: { s: Extract<HubSection, { kind: 'bars' }> }) {
  const max = Math.max(1e-9, ...s.items.map((b) => Math.abs(b.value)));
  return (
    <div className="bars">
      {s.items.map((b, i) => (
        <div className="bar" key={i}>
          <span className="l" title={b.label}>{b.label}</span>
          <span className="tr"><i className={b.value < 0 ? 'neg' : ''} style={{ width: `${Math.max(1, Math.round((Math.abs(b.value) / max) * 100))}%` }} /></span>
          <span className="v">{b.text ?? String(b.value)}</span>
        </div>
      ))}
      {s.items.length === 0 && <div className="sec-empty">자료 없음</div>}
    </div>
  );
}

/**
 * 원본 보기: the GET-only, cookie-less proxy inside a sandboxed frame — mounted only once the section is opened — or an
 * outside link in a new tab. The upstream's control buttons are not reachable (no allow-forms; the proxy refuses non-GET).
 */
function Raw({ s, name, open, linkOnly = false }: { s: Extract<HubSection, { kind: 'raw' }>; name: string; open: boolean; linkOnly?: boolean }) {
  const [frameKey, setFrameKey] = useState(0);
  if (!s.embed || linkOnly) {
    return <div className="raw-ext"><a className="hub-open ext big" href={s.href} target="_blank" rel="noopener noreferrer">{s.title} · 새 탭 <ExternalIcon /></a><span className="meta">{s.embed ? '읽기 전용 · 새 탭에서 열립니다' : '서버 밖 주소 · 여기서는 읽기만'}</span></div>;
  }
  return (
    <div className="hub-frame">
      <div className="hub-fh">
        <span className="hub-fh-title">원본 · {name}</span>
        <span className="hub-fh-meta">읽기 전용 · 조작 버튼은 숨김</span>
        <button type="button" className="pill btn" onClick={() => setFrameKey((k) => k + 1)} aria-label="프레임 새로고침"><ReloadIcon /> 새로고침</button>
        <a className="pill btn" href={s.href} target="_blank" rel="noopener noreferrer">새 탭 <ExternalIcon /></a>
      </div>
      {open && <iframe key={frameKey} className="hub-iframe" title={`${name} 원본`} src={s.href} sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" />}
    </div>
  );
}

/** What the header counts: rows/items, or done/total for a pipeline (null when a count says nothing: text, raw, chart). */
export function sectionCount(s: HubSection): string | null {
  switch (s.kind) {
    case 'table': case 'kv': case 'kvgrid': return String(s.rows.length);
    case 'list': case 'bars': case 'cards': case 'images': return String(s.items.length);
    case 'steps': return `${s.items.filter((x) => x.state === 'done').length}/${s.items.length}`;
    default: return null;
  }
}

/** A section note that is a definition rather than a caption: long, or naming files, hosts and APIs. */
export function isAboutNote(note: string): boolean {
  return note.length > 44 || isTechnical(note) || /\b[\w-]+\.(?:md|json|ya?ml|txt)\b|\b(?:git|ssh|API)\b|=/.test(note);
}

/**
 * One drill-down section. Collapsible by default; `static` renders it always open with no `<summary>` — the Trading room
 * is links only, so even a fold is out, and 원본 보기 there is a new-tab link rather than a frame with a reload button.
 */
export function SectionView({ s, name, static: isStatic = false }: { s: HubSection; name: string; static?: boolean }) {
  const [toggled, setToggled] = useState(!!s.open);
  const open = isStatic || toggled;
  const count = sectionCount(s);
  // A short note reads beside the title; a long or technical one (how the collector counts, which files it reads) folds
  // under 집계 기준 at the end of the section, so the header stays one quiet line.
  const aboutNote = !!s.note && isAboutNote(s.note);
  const head = (
    <>
      <span className="sec-title">{s.title}</span>
      {s.note && !aboutNote && <span className="n" title={s.note}>{plain(s.note)}</span>}
      {count !== null && <span className={`cnt${s.kind === 'steps' ? ' frac' : ''}`}>{count}</span>}
    </>
  );
  const body = (
      <div className="b">
        {s.kind === 'kv' && (s.rows.length === 0 ? <div className="sec-empty">자료 없음</div> : <div className="kv">{s.rows.map(([k, v], i) => <div key={i}><span>{k}</span><b>{v}</b></div>)}</div>)}
        {s.kind === 'table' && <Table s={s} />}
        {s.kind === 'list' && (s.items.length === 0 ? <div className="sec-empty">항목 없음</div> : (
          <ul className="att inner">
            {s.items.map((it, i) => (
              <li key={i} className={it.level ?? ''}><i className={`hub-dot ${it.level ?? 'none'}`} /><ListText text={it.text} hint={it.hint} />{it.at && <span className="at">{it.at.slice(0, 16).replace('T', ' ')}</span>}</li>
            ))}
          </ul>
        ))}
        {s.kind === 'bars' && <Bars s={s} />}
        {s.kind === 'cards' && <Cards s={s} />}
        {s.kind === 'chart' && (open ? <Chart s={s} /> : null)}
        {s.kind === 'steps' && <Steps s={s} />}
        {s.kind === 'images' && (open ? <Images s={s} /> : null)}
        {s.kind === 'kvgrid' && <KvGrid s={s} />}
        {s.kind === 'text' && <pre className="text">{s.body}</pre>}
        {s.kind === 'raw' && <Raw s={s} name={name} open={open} linkOnly={isStatic} />}
        {aboutNote && <details className="hub-raw sec-about"><summary>집계 기준</summary><pre>{s.note}</pre></details>}
      </div>
  );
  if (isStatic) {
    return <section className={`sec sec-${s.kind} open-static`} data-testid={`hub-sec-${s.kind}`} data-static="true"><div className="sh">{head}</div>{body}</section>;
  }
  return (
    <details className={`sec sec-${s.kind}`} open={open} data-testid={`hub-sec-${s.kind}`}>
      <summary onClick={(e) => { e.preventDefault(); setToggled((o) => !o); }}>{head}</summary>
      {body}
    </details>
  );
}

/* ───────── Trading room: the two paper sources, up front ───────── */

const toneOfLab = (st: LabState | undefined, clientError: string | null): '' | 'warn' | 'bad' => (!st || clientError ? 'bad' : st === 'ok' ? '' : st === 'error' || st === 'offline' || st === 'verify-failed' ? 'bad' : 'warn');

/** A feed's own error after "응답 없음 · " only when it is a Korean phrase (시간 초과); an English one stays in the tooltip. */
const said = (err: string | null | undefined): string => (err && /[가-힯]/.test(err) ? ` · ${plain(err)}` : '');

/**
 * Where the paper numbers come from, before any of them: one card per source with its PAPER ONLY verdict, the service
 * behind it, the reading's time in KST and a link down to its section. Both sources stay discoverable from the fold.
 */
export function SourceStrip({ lab, sr }: { lab: LabFeed; sr: SrFeed }) {
  const snap = lab.response?.snapshot ?? null;
  const labTone = toneOfLab(lab.response?.state, lab.clientError);
  const labState = lab.clientError ?? (lab.response ? LAB_STATE_KO[lab.response.state] + said(lab.response.error) : '불러오는 중…');
  const all = sr.all;
  const badge = paperBadge(all);
  const srOk = all?.feeds.sr.ok ?? false, stOk = all?.feeds.status.ok ?? false;
  const srTone = !all ? (sr.error ? 'bad' : '') : badge.tone === 'bad' ? 'bad' : !srOk && !stOk ? 'bad' : !srOk || !stOk || all.feeds.sr.stale || all.feeds.status.stale ? 'warn' : '';
  return (
    <div className="tr-src" data-testid="tr-src" aria-label="페이퍼 출처">
      <article className={`hs-card ${labTone}`} data-testid="tr-src-lab">
        <div className="hs-card-top"><h4><span className="tr-src-name">Lab</span> 연구 증빙</h4><span className="hs-badge tr-src-paper ok" title="live=false · read_only=true">PAPER ONLY</span></div>
        <p className="hs-card-sub">원장 인증 · 검증 · 60초 갱신</p>
        <dl className="hs-rows">
          <div><dt>기준 시각</dt><dd>{fmtKstFull(snap?.generated_at ?? null)}</dd></div>
          <div><dt>상태</dt><dd className={labTone === 'bad' ? 'bad' : labTone === 'warn' ? 'warn' : 'ok'}>{labState}</dd></div>
          <div><dt>전략 북 · 열린 포지션</dt><dd>{snap?.books ? `${snap.books.length}개` : '미보고'} · {snap?.open_positions_total ?? '미보고'}</dd></div>
        </dl>
        <div className="hs-card-links"><a className="hub-open" href="#hub-lab">연구 증빙으로 ↓</a></div>
      </article>
      <article className={`hs-card ${srTone}`} data-testid="tr-src-sr">
        <div className="hs-card-top"><h4><span className="tr-src-name">SR / DCA</span> 지지·저항 · 분할매수(DCA)</h4><span className={`hs-badge tr-src-paper ${badge.tone}`} title={badge.title}>{badge.text}</span></div>
        <p className="hs-card-sub">트레이딩룸 · 60초 갱신</p>
        <dl className="hs-rows">
          <div><dt>SR 스냅샷</dt><dd className={!all ? '' : srOk ? (all.feeds.sr.stale ? 'warn' : 'ok') : 'bad'} title={(all ? all.feeds.sr.error : sr.error) ?? undefined}>{all ? (srOk ? fmtKstFull(all.snapshotAt ?? all.room?.srSnapshot?.mtime ?? null) + (all.feeds.sr.stale ? ' · 이전 값' : '') : `응답 없음${said(all.feeds.sr.error)}`) : sr.error ? `응답 없음${said(sr.error)}` : '불러오는 중…'}</dd></div>
          <div><dt>룸 상태</dt><dd className={!all ? '' : stOk ? (all.feeds.status.stale ? 'warn' : 'ok') : 'bad'} title={all?.feeds.status.error ?? undefined}>{all ? (stOk ? fmtKstFull(all.room?.generatedAt ?? null) + (all.feeds.status.stale ? ' · 이전 값' : '') : `응답 없음${said(all.feeds.status.error)}`) : '—'}</dd></div>
          <div><dt>심볼 · 구간</dt><dd>{all ? `${all.symbols.length} · ${all.rangeCount}` : '—'}</dd></div>
        </dl>
        <div className="hs-card-links"><a className="hub-open" href="#hub-sr">SR / DCA 지지·저항으로 ↓</a></div>
      </article>
    </div>
  );
}

/**
 * The replay log this browser holds, read-only: counts and the running result. The interactive trainer is not reachable
 * from the Trading room — no link, no sub-screen — so the room stays links-only end to end.
 */
export function PracticeCard() {
  const st = useMemo(() => historyStats(readHistory()), []);
  const pct = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);
  return (
    <section id="hub-practice" className="sec open-static tr-sec tr-practice" aria-label="복기 연습 기록" data-testid="hub-practice">
      <div className="sh"><span className="sec-title">복기 연습 기록</span><span className="n">이 브라우저에 저장된 모의 복기 · 주문 없음</span><span className="cnt">{st.sessions}</span></div>
      <div className="b">
        <div className="tr-mini">
          <div className="tr-mi"><span className="k">세션</span><b>{st.sessions}</b></div>
          <div className="tr-mi"><span className="k">판단 횟수</span><b>{st.trades}</b></div>
          <div className={`tr-mi${st.hitRate === null ? '' : st.hitRate >= 0.5 ? ' ok' : ' warn'}`}><span className="k">적중률</span><b>{st.hitRate === null ? '—' : `${Math.round(st.hitRate * 100)}%`}</b></div>
          <div className={`tr-mi${st.totalPct > 0 ? ' ok' : st.totalPct < 0 ? ' bad' : ''}`}><span className="k">누적 결과</span><b>{pct(st.sessions ? st.totalPct : null)}</b></div>
        </div>
        <p className="tr-rule">이 브라우저에 저장된 복기 기록만 읽어 보여줍니다 · 재생·판단 조작 화면은 트레이딩 룸에서 열리지 않습니다</p>
      </div>
    </section>
  );
}

/* ───────── the page ───────── */

/**
 * One mode, on the common template: header (name, state, tag, activity, sources) → lead (headline, decision) → KPIs →
 * 주의 → drill-down sections (the first ones open, 원본 보기 last) → footer. Everything is read-only.
 */
export interface HubPageProps { modeKey: HubModeId; mode: HubMode | undefined; now: number; error: string | null; loading: boolean; onRefresh: () => void; generatedAt: string | null; /** Trading room reads, injectable for tests. */ labApi?: LabApi; srApi?: SrApi; binanceApi?: BinanceApi; coachApi?: BinanceCoachApi; entryApi?: EntryApi; /** The NEXUS first-screen panel (from the same hub status), for the 타점 view's per-coin context. */ nexusPanel?: NexusPanel | null }

export function HubPage({ modeKey, mode: modeIn, now, error, loading, onRefresh, generatedAt, labApi = liveLabApi, srApi = liveSrApi, binanceApi = liveBinanceApi, coachApi = liveBinanceCoachApi, entryApi = liveEntryApi, nexusPanel = null }: HubPageProps) {
  const def = modeDef(modeKey);
  const trading = modeKey === 'trading';
  // Hub controls: none at all in the Trading room; QUANT shows its requests read-only and nothing else.
  const ctl = useCtl()?.feed.state ?? null;
  const acts = !trading && ctl;
  // The Trading room's inner view: 요약 (its own boards) or one 연구소 page, named in the hash (`#lab=chart`).
  const hash = useHash();
  const labSeg = trading ? labSegFromHash(hash) : null;
  // 타점 (`#entry[=SYM&…]`): the room's own merged entry workspace — a third view beside the 요약 and the 연구소 frames.
  const entryView = trading && labSeg === null && isEntryHash(hash);
  const summary = trading && labSeg === null && !entryView;
  // The frame went to another lab page by itself: the hash and the tab row follow it (replaced, so 뒤로 is one step).
  const onLabPath = useCallback((p: string) => {
    const seg = labSegOfPath(p);
    if (!seg || seg === labSegFromHash(window.location.hash)) return;
    try { history.replaceState(history.state, '', labHash(seg)); window.dispatchEvent(new HashChangeEvent('hashchange')); } catch { /* address stays */ }
  }, []);
  // The Trading room's two paper sources are read once here and shared with the strip and the panels — on the 요약
  // only: while a 연구소 page shows, the frame is the one thing talking to the lab.
  const lab = useLabFeed(labApi, summary);
  const sr = useSrFeed(srApi, summary);
  // 내 바이낸스: read only while the Trading room's 요약 is open (and the tab visible) — never on the overview pass.
  const binance = useBinanceFeed(binanceApi, summary);
  // 코칭 cards: same gate as the account read (요약 only, paused in 연구소 views) and only once that read shows at least
  // one open position — no public FDV / candle reads otherwise.
  const coach = useBinanceCoachFeed(coachApi, summary && (binance.view?.data?.positions.length ?? 0) > 0);
  // 영상 carries two projects: engineering-shorts (the mode's own page) and Shorts 공장 (mode.shorts). The choice is kept.
  const [project, setProject] = useState<VideoProject>(readVideoProject);
  const pick = (p: VideoProject) => { setProject(p); writeVideoProject(p); };
  const factory = modeKey === 'video' && project === 'factory';
  // On the engineering-shorts tab the page is its own: its state, activity and 주의, not the factory's that lead the card.
  const mode = modeKey === 'video' && !factory && modeIn?.videoOwn ? { ...modeIn, ...modeIn.videoOwn } : modeIn;
  const ownView = mode?.videoOwn ?? mode;
  const own = !factory;
  // NEXUS: the header stays (state · 마지막 활동 · sources · 고장/수집/KILL/무장 pills); the body is the dashboard itself, not the
  // hub's summary cards — one page, one nav, one scroller.
  const nexus = modeKey === 'nexus';
  const yapping = modeKey === 'yapping' && !!mode?.page;
  // While Shorts 공장 is selected the header speaks for it, not for engineering-shorts.
  const head = factory && mode?.shorts ? sfHeader(mode.shorts) : null;
  const kpis = mode ? kpisOf(mode) : [];
  const sections = mode?.page?.sections ?? [];
  // Keyed by title (a suffix only for a repeated title), so a section added above does not remount — and collapse — the rest.
  const seen = new Map<string, number>();
  const sectionKeys = sections.map((s) => { const n = seen.get(s.title) ?? 0; seen.set(s.title, n + 1); return n ? `${s.title}#${n}` : s.title; });
  // 게임 mode with the studio collector on: the lobby leads and the old ops view folds under 상세 기록.
  const studio = mode?.id === 'game' ? mode.studio : undefined;
  // The Trading 요약 reads top to bottom: 내 바이낸스 → 좋은자리 후보 → one research status row + a short strategy list →
  // 주의 → SR. The full boards (lead line, gate ladders, every book, bot table, source cards, KPI tiles, room/engine
  // detail, drill-down sections) are kept once, inside the 전체 보기 fold — never repeated above it.
  const tradingDetail = trading && (
    <details className="sec tr-detail" data-testid="tr-detail">
      <summary className="sh"><span className="sec-title">전체 보기</span><span className="n tr-note">요약 위에서 뺀 상세 · 가설 게이트 · 페이퍼 북 전체 · 봇별 성적 · 출처 카드 · 지표 · 트레이딩룸/페이퍼 엔진 · 접힌 상태가 기본</span><span className="cnt">{String((mode?.trading?.ver2.paper.books.length ?? 0) + (mode?.trading?.scoreboard?.length ?? 0) + sections.length)}</span></summary>
      <div className="b tr-detail-b">
        {mode && <Lead state={mode.state} headline={headlineOf(mode)} decision={decisionOf(mode)} />}
        {mode?.id === 'trading' && mode.trading?.lab && <GateBoard gate={mode.trading.lab.gate} now={now} />}
        {mode?.id === 'trading' && mode.trading && <BookBoard t={mode.trading} />}
        {mode?.trading?.scoreboard && <TradingScoreboard rows={mode.trading.scoreboard} tag={mode.tag} />}
        <SourceStrip lab={lab} sr={sr} />
        {kpis.length > 0 && <div className="kpis" data-testid="hub-kpis">{kpis.map((k, i) => <Kpi key={i} k={k} />)}</div>}
        {mode?.id === 'trading' && mode.trading && <TradingHome t={mode.trading} now={now} />}
        {mode && sections.map((s, i) => <SectionView key={sectionKeys[i]} s={s} name={mode.name} static />)}
        {mode && !mode.page && Object.keys(mode.metrics).length > 0 && <SectionView s={{ kind: 'kv', title: '지표', open: true, rows: Object.entries(mode.metrics).map(([k, v]) => [k, metricText(v)]) }} name={mode.name} static />}
        {mode && !mode.page && mode.links.filter((l) => !l.embed).map((l) => <SectionView key={l.href} s={{ kind: 'raw', title: l.label, href: l.href }} name={mode.name} static />)}
      </div>
    </details>
  );
  const ops = trading ? (
    <>
      {/* 내 바이낸스 leads the Trading room: the owner's own account first, right under the header, before the bots' answers */}
      <BinancePanel feed={binance} now={now} coach={coach} />
      {mode?.id === 'trading' && mode.trading?.lab && <ZoneBoard zones={mode.trading.lab.zones} now={now} />}
      {mode?.id === 'trading' && mode.trading && <TradingSummary t={mode.trading} lab={lab} />}
      {mode && (
        <section className="sec open-static" aria-label="주의">
          <div className="sh"><span className="sec-title">주의</span><span className="cnt">{mode.alerts.length}</span></div>
          <Attention alerts={mode.alerts} now={now} />
        </section>
      )}
      <SrPanel api={srApi} now={now} feed={sr} />
      {tradingDetail}
      {/* 원장 · 연구 증빙: the paper engine's ledger and the 연구소 summary's evidence read as one section — one heading, each part named by its source */}
      <section id="hub-lab" className="sec open-static tr-sec tr-ledger-sec" aria-label="원장 · 연구 증빙" data-testid="hub-ledger">
        <div className="sh"><span className="sec-title">원장 · 연구 증빙</span><span className="n tr-note">페이퍼 엔진 원장 · 인증 진행 · 원장 무결성 · 읽기 전용</span><span className="tr-right"><span className="lab-paper hs-badge" data-testid="lab-paper" title="실거래 꺼짐 · 읽기 전용 · 모의 거래 기록만">PAPER ONLY · LIVE OFF</span></span></div>
        <div className="b tr-parts">
          {mode?.trading && <LedgerPart l={mode.trading.ver2.ledger} />}
          <LabPanel api={labApi} now={now} feed={lab} part />
        </div>
      </section>
      <PracticeCard />
    </>
  ) : (
    <>
      {mode && <Lead state={mode.state} headline={headlineOf(mode)} decision={decisionOf(mode)} />}
      {kpis.length > 0 && <div className="kpis" data-testid="hub-kpis">{kpis.map((k, i) => <Kpi key={i} k={k} />)}</div>}
      {mode && (
        <section className="sec open-static" aria-label="주의">
          <div className="sh"><span className="sec-title">주의</span><span className="cnt">{mode.alerts.length}</span></div>
          <Attention alerts={mode.alerts} now={now} />
        </section>
      )}
      {mode && sections.map((s, i) => <SectionView key={sectionKeys[i]} s={s} name={mode.name} static={false} />)}
      {mode && !mode.page && Object.keys(mode.metrics).length > 0 && <SectionView s={{ kind: 'kv', title: '지표', open: true, rows: Object.entries(mode.metrics).map(([k, v]) => [k, metricText(v)]) }} name={mode.name} static={false} />}
      {mode && !mode.page && mode.links.filter((l) => !l.embed).map((l) => <SectionView key={l.href} s={{ kind: 'raw', title: l.label, href: l.href }} name={mode.name} static={false} />)}
    </>
  );
  return (
    <div className="hub-page" data-testid={`hub-mode-${modeKey}`} data-mode={modeKey}>
      <header className="ph">
        <span className="mode-ico"><HubIcon name={def.icon} size={18} /></span>
        <h1>{mode?.name ?? def.label}</h1>
        {mode && <StatePill state={head ? head.state : mode.state} label={head ? undefined : mode.stateLabel} />}
        {head ? <span className="hub-tag">Shorts 공장</span> : mode?.tag && !studio && <span className="hub-tag" title={mode.tag}>{plain(mode.tag)}</span>}
        <span className="meta">{head ? '갱신' : '마지막 활동'} {relTime(head ? head.lastActivity : mode?.lastActivity, now)}</span>
        {head && <SourceStatus sources={head.sources.map((x) => ({ name: x.name, ok: x.ok, detail: x.label }))} />}
        {!head && !studio && !yapping && mode && mode.sources.length > 0 && <SourceStatus sources={mode.sources.map((x) => ({ name: trading ? tradingSourceName(x.name) : x.name, ok: x.ok, off: x.off, detail: x.off ? (x.error ?? '꺼짐') : x.ok ? (x.ms ? `${x.ms}ms` : '') : trading ? saidError(x.error) : (x.error ?? '오류') }))} note={mode.sourceNote} />}
        {nexus && mode?.nexus && <NexusHeadPills head={mode.nexus.head} />}
        <span className="ph-end">
          {acts ? <ModeActions mode={modeKey} place="head" /> : <span className="pill">읽기 전용</span>}
          {/* The Trading room has no control anywhere, the header included: its feeds poll on their own (60 s), so the
              only thing left of the button there is a passive "loading" word while the status is being read. */}
          {trading
            ? (loading && <span className="pill tr-loading" role="status">불러오는 중…</span>)
            : <button type="button" className="pill btn" onClick={onRefresh} disabled={loading} aria-label="지금 새로고침"><ReloadIcon /> <span className="pill-label">{loading ? '불러오는 중…' : '새로고침'}</span></button>}
        </span>
      </header>
      {trading && (
        <nav className="sf-tabs tr-tabs" aria-label="트레이딩 보기" data-testid="hub-trading-tabs">
          <a className="sf-tab" href={SUMMARY_HASH} aria-current={summary ? 'page' : undefined} data-view="summary" title="내 바이낸스 · 게이트 · 페이퍼 북 · 좋은자리 · 원장">요약</a>
          <a className="sf-tab" href={ENTRY_HASH} aria-current={entryView ? 'page' : undefined} data-view="entry" title="타점 — 진입 후보 카드 + 선택 코인 차트 · SR 핵심 · NEXUS 맥락 · 미검증 연구용">타점</a>
          <span className="tr-tabs-group" aria-hidden="true"><HubIcon name="flask" size={13} /> 연구소</span>
          {TRADING_LAB_TABS.map((t) => <a key={t.seg} className="sf-tab" href={labHash(t.seg)} aria-current={labSeg === t.seg ? 'page' : undefined} data-view={t.seg} title={t.hint}>{t.label}</a>)}
        </nav>
      )}
      {modeKey === 'video' && (
        <nav className="sf-tabs" role="tablist" aria-label="영상 프로젝트" data-testid="hub-video-tabs">
          {VIDEO_PROJECTS.map((p) => {
            const n = p.id === 'factory' ? mode?.shorts?.alerts.filter((a) => a.level !== 'info').length ?? 0 : ownView?.alerts.filter((a) => a.level !== 'info').length ?? 0;
            const worst = p.id === 'factory' ? mode?.shorts?.alerts[0]?.level : ownView?.alerts[0]?.level;
            return <button key={p.id} type="button" role="tab" className="sf-tab" aria-selected={(p.id === 'factory') === factory} onClick={() => pick(p.id)}>{p.label}{n > 0 && <span className={`sf-tab-n ${worst === 'bad' ? 'bad' : 'warn'}`}>{n}</span>}</button>;
          })}
        </nav>
      )}
      {labSeg !== null && <div className="tr-lab-view" data-testid="trading-lab-view" data-seg={labSeg}><LabEmbed chrome="inset" path={labPathOf(labSeg)} onPath={onLabPath} /></div>}
      {entryView && <EntryView api={entryApi} srApi={srApi} nexus={nexusPanel} now={now} hash={hash} />}
      {labSeg === null && !entryView && error && <div className="hub-notice" role="alert">상태를 불러오지 못했어요 · {error}</div>}
      {labSeg === null && !entryView && !mode && !error && <div className="hub-notice muted hub-loading" role="status">상태를 불러오는 중…</div>}
      {acts && <ApprovalInbox mode={modeKey} now={now} />}
      {factory && mode && (mode.shorts ? <ShortsFactoryHome sf={mode.shorts} now={now} onRefresh={onRefresh} /> : <div className="hub-notice muted" data-testid="sf-absent">Shorts 공장 기록이 아직 이 서버에 없어요. 서버가 업데이트되면 여기에 보여요.</div>)}
      {studio && <GameStudioHome studio={studio} now={now} />}
      {yapping && mode ? <YappingHome mode={mode} now={now} /> : studio ? (
        <details className="gs-detail" data-testid="gs-detail">
          <summary>상세 기록</summary>
          <div className="gs-detail-in">{ops}</div>
        </details>
      ) : nexus ? <NexusApp mode={mode} now={now} /> : own && labSeg === null && !entryView && ops}
      {mode && (
        <footer className="foot">
          {yapping && <span>소스 {mode.sources.filter((s) => s.ok).length}/{mode.sources.length}</span>}
          <span>서버 생성 {relTime(generatedAt, now)}</span>
          {nexus && <span title="허브에 들어 있는 대시보드 소스의 커밋">대시보드 {NEXUS_DASH_COMMIT}</span>}
          <span>{acts ? (ctl.modes[modeKey]?.locked ? ctl.lockedLabel : '조치는 확인 후 실행 · 모두 기록') : '읽기 전용 · 제어 없음'}</span>
        </footer>
      )}
    </div>
  );
}
