import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import './hud.css';
import { UpdownPaper } from './UpdownPaper';
import { FOCUS_MODES, QuantLoopLog, QuantNext, TabTop } from './controls/TabNext';
import { FriendCards } from './QuantFriends';
import type { TabFocusFacts } from './controls/TabFocus';
import { QuantStatusCards, QuantTiles } from './QuantHero';
import { QuantCollect, QuantCollectStrip } from './QuantCollect';
import { QuantResearchCards } from './QuantResearch';
import { quantSection, quantText } from './quantText';
import type { HubAlert, HubKpi, HubMode, HubModeId, HubSection, HubState, NexusHome as NexusHomeT, NexusPanel } from '../../shared/hub-types';
import type { LabState } from '../../shared/lab-types';
import { ExternalIcon, HubIcon, ReloadIcon } from './HubIcons';
import { Board, Cards, Chart, Images, KvGrid, LiveCard, LoopLine, Log, Steps } from './HubSections';
import { YappingHome } from './YappingHome';
import { TelegramTab, XTab } from './XtgTabs';
import './quant.css';
import { QuantReportCards, QuantReportView } from './quantReports/QuantReports';
import { reportIdFromHash } from './quantReports/model';
import { LabPanel } from './lab/LabPanel';
import { TradingScoreboard, TradingHome } from './TradingHome';
import { gameFacts, GameStudioHome } from './gamestudio/GameStudioHome';
import { factoryFacts, readVideoProject, sfHeader, ShortsFactoryHome, VIDEO_PROJECTS, writeVideoProject, type VideoProject } from './ShortsFactoryHome';
import { ChannelStrip, VideoWall } from './VideoWall';
import { modeDef, STATE_LABEL, stateClass } from './modes';
import { decisionOf, headlineOf, kpisOf, metricText } from './modeFacts';
import { easyAlert, isTechnical, plain, plainLine, saidError } from './plain';
import { fmtKstFull, relTime } from './time';
import { liveSrApi, type SrApi } from './sr/api';
/** 「SR · 켈리 페이퍼」 카드는 트레이딩 탭에서만 쓰여서 따로 떼어 둔다 (HubPage 덩어리가 500kB 한도를 넘지 않게). */
const SrPaperCard = lazy(() => import('./SrPaperCard').then((m) => ({ default: m.SrPaperCard })));
import { liveSrPaperApi, useSrPaper, type SrPaperApi } from './srPaperApi';
import { liveLabApi, type LabApi } from './lab/api';
import { GateBoard, BookBoard, ZoneBoard } from './TradingLab';
import { nexusPill } from './nexusCalm';
import { LAB_STATE_KO, PaperOnly, TradingAsk, TradingSummary } from './TradingSummary';
import { useLabFeed, type LabFeed } from './lab/useLabFeed';
import { liveBinanceApi, useBinanceFeed, type BinanceApi } from './binance/api';
import { BinancePanel } from './binance/BinancePanel';
import { liveRiskApi, useRiskFeed, type RiskApi } from './risk/api';
import { RiskBar } from './risk/RiskBar';
import { OpsPrinterRing, TabGameHead } from './game/TabGameHead';
import { parseFraction } from './game/tabHead';
import { HeadChip } from './HeadChip';
import { rereadHubTabs } from './controls/TabButtons';
import { UnreadFold, splitKpis } from './unreadKpis';
import { TradingGlance } from './TradingGlance';
import { TradingLabMenu } from './TradingLabMenu';
import { liveEdgeVcApi, useEdgeVcFeed, type EdgeVcApi } from './vc/api';
import { CoreExitCard } from './vc/CoreExitCard';
import { failedEmpty, failedReads, TradingFetchErrors } from './TradingFetchErrors';
import { liveBinanceCoachApi, useBinanceCoachFeed, type BinanceCoachApi } from './binance/coachApi';
import { lazyNamed } from '../lazyNamed';
import { useHash } from './useHash';
import { ENTRY_HASH, labHash, labPathOf, labSegFromHash, labSegOfPath, SUMMARY_HASH } from './tradingViews';
import { ENTRY_POLL_MS, liveEntryApi, type EntryApi } from './entry/api';
import { usePolled } from './entry/usePolled';
import { liveFlowApi, type FlowApi } from './flow/api';
import { FlowWatch } from './flow/FlowWatch';
import { FLOW_HASH, isFlowHash } from './flow/flowModel';
import { liveCrimeApi, type CrimeApi } from './pump/crimeApi';
import { CrimeDriver } from './pump/CrimeDriver';
import { isPumpHash, PUMP_HASH } from './pump/crimeModel';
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
import { ownerText } from '../../shared/devtext';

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

/**
 * NEXUS 머리 알약 — 대시보드 윗줄(TopNav)이 보여 주던 고장·수집·KILL·무장을 허브 머리에서 한 번만. 값은 수집기의 /api/v2/home 것.
 * 이상한 것만 따로 알약으로, 정상인 것은 '정상' 한 알약에 모은다(2026-11-10 홈 다듬기). 홈 스냅샷(ts)이 30분 넘게 늙으면
 * 이 값들도 그때 값이므로 맨 앞에 작은 '지연' 배지를 둔다(빨강 아님 — 지연 배너는 홈 판정 한 곳, 2026-11-10).
 */
export function NexusHeadPills({ head, ts, now }: { head: NexusHomeT['head']; ts?: string | null; now?: number }) {
  const gap = head.gap_age_s;
  const gapTxt = gap == null ? '수집 ?' : gap < 60 ? `수집 ${Math.round(gap)}초 전` : gap < 3600 ? `수집 ${Math.round(gap / 60)}분 전` : `수집 ${(gap / 3600).toFixed(1)}시간 전`;
  const gapCls = gap == null ? '' : gap > 600 ? 'bad' : gap > 120 ? 'warn' : 'ok';
  const fail = head.failed_nexus;
  const t = ts ? Date.parse(ts) : NaN;
  const ageMs = now !== undefined && Number.isFinite(t) ? now - t : null;
  const stale = ageMs !== null && ageMs > 30 * 60_000;
  const pills: { cls: string; text: string; title: string }[] = [
    // 고장 0 은 '정상' 알약에 섞고, 고장이 있으면 빨간 알약 대신 끝에 회색 작은 '시스템' 링크만(2026-11-10 오너 — 실패한 서버 잡은 크게 안 보임).
    ...(fail === 0 ? [{ cls: 'ok', text: '고장 0', title: 'NEXUS 유닛 고장 수' }] : []),
    { cls: stale ? '' : gapCls, text: stale ? '수집 미측정' : gapTxt, title: stale ? '홈 스냅샷이 멈춰 수집 나이를 모름' : '갭 수집기의 마지막 측정' },
    { cls: head.kill == null ? '' : head.kill ? 'bad' : 'ok', text: head.kill == null ? 'KILL ?' : head.kill ? 'KILL 켜짐' : 'KILL 꺼짐', title: '엔진 kill 스위치' },
    { cls: head.armed_n == null ? '' : head.armed_n > 0 ? 'warn' : 'ok', text: head.armed_n == null ? '무장 ?' : `무장 ${head.armed_n}`, title: '무장(ARMED) 전략 수' },
  ];
  const odd = pills.filter((p) => p.cls !== 'ok');
  const fine = pills.filter((p) => p.cls === 'ok');
  return (
    <span className="nx-head" data-testid="nexus-head">
      {stale && <span className="nx-lag" title={`대시보드 홈 계산이 멈춤 — 머리 값은 ${ts} 기준`}>지연 {Math.round(ageMs! / 3_600_000)}시간</span>}
      {odd.map((p) => <span key={p.title} className={`nx-hd ${p.cls}`} title={p.title}><i />{p.text}</span>)}
      {fine.length > 0 && <span className="nx-hd ok" title={fine.map((p) => p.title).join(' · ')}><i />정상 · {fine.map((p) => p.text).join(' · ')}</span>}
      {fail !== 0 && (
        <a className="nx-hd nx-sys" href="/?hub=nexus&nx=/sys" data-testid="nexus-head-sys" title={fail == null ? 'NEXUS 유닛 고장 수 모름 — 시스템 탭' : `NEXUS 유닛 고장 ${fail}${head.failed_all != null ? ` · 서버 전체 ${head.failed_all}` : ''} — 시스템 탭 접힌 줄`}
          onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); history.pushState(null, '', e.currentTarget.href); }}>시스템</a>
      )}
    </span>
  );
}

export function SourceStatus({ sources, note, lead }: { sources: SourceRow[]; note?: string | undefined; /** 트레이딩 390 머리: 「● 정상 · 방금 · 자세히 ›」 한 줄 — 상태 말과 마지막 활동 시각(「정상 · 방금」)이 여기 들어온다 */ lead?: string | undefined }) {
  const live = sources.filter((s) => !s.off);
  const failed = live.filter((s) => !s.ok).length;
  const tone = live.length === 0 ? '' : failed === 0 ? 'ok' : failed === live.length ? 'bad' : 'warn';
  const word = live.length === 0 ? '사용 안 함' : failed === 0 ? '모두 정상' : `${failed}개 문제`;
  return (
    <details className="hub-sources" data-testid="hub-sources">
      <summary aria-label={`자료 상태 · ${word}`} title={word}><span className={`hub-dot ${tone}`} data-testid="hub-sources-dot" />{lead !== undefined && <span className="hub-src-lead">{lead} ·</span>}<span>자세히</span>{lead !== undefined && <span className="hub-src-chev" aria-hidden="true"> ›</span>}</summary>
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
export function Lead({ state, headline, decision, compact, strategy, loop }: { state: HubState; headline: string; decision: string; compact?: boolean; /** QUANT: 「현재 전략」 takes the decision line's place (owner 2026-11-14 23:41). */ strategy?: { text: string; basis: string | null } | undefined; /** QUANT: 「자동 조정」 line right under 현재 전략. */ loop?: Parameters<typeof LoopLine>[0]['loop'] }) {
  // compact (QUANT): a one-sentence conclusion at reading size; the decision turns orange only while one is open
  const deciding = !!compact && !strategy && !/^정하실 일 없음/.test(decision);
  return (
    <div className={`lead ${stateClass(state)}${compact ? ' compact' : ''}${deciding ? ' deciding' : ''}`} data-testid="hub-lead">
      <p className={`h${ownerText(plain(headline)).length > 56 ? ' long' : ''}`}>{ownerText(plain(headline))}</p>
      {strategy
        ? <p className="d strat" data-testid="live-strategy"><span className="d-k">현재 전략</span> {ownerText(strategy.text)}{strategy.basis && <span className="lv-basis">{strategy.basis}</span>}</p>
        : <p className="d"><span className="d-k">다음 결정</span> {isTechnical(decision) ? <>아래 주의 항목 확인 <Detail text={decision} /></> : ownerText(plain(decision))}</p>}
      {strategy && <LoopLine loop={loop} />}
    </div>
  );
}

/** r13: 「거래량 프린터」 는 줄바꿈이 한 덩어리로(390 에서 '프린터' 만 다음 줄로 떨어지던 것). 다른 말은 그대로. */
export const KEEP_TOGETHER = ['거래량 프린터'];
export function keepTogether(text: string): ReactNode {
  const parts = text.split(new RegExp(`(${KEEP_TOGETHER.join('|')})`));
  return parts.length === 1 ? text : <>{parts.map((p, i) => KEEP_TOGETHER.includes(p) ? <span key={i} className="nw">{p}</span> : p)}</>;
}

/** OPS: 읽은 지표만 상자 없이 한 줄(1px 구분선) — 못 읽은 것은 아래 44px 접힘 한 줄로. */
function OpsKpis({ kpis }: { kpis: HubKpi[] }) {
  // r12: 가동 프린터는 결론 줄 오른쪽 고리가 말한다 — 같은 숫자를 상자로 또 그리지 않는다 (고리가 못 읽을 때만 상자에 남는다)
  const { read: all, unread } = splitKpis(kpis);
  const ringed = all.some((k) => k.label === '가동 프린터' && parseFraction(k.value));
  const read = ringed ? all.filter((k) => k.label !== '가동 프린터') : all;
  return <>
    {read.length > 0 && <div className="kpis kpis-strip" data-testid="hub-kpis">{read.map((k, i) => <Kpi key={i} k={k} />)}</div>}
    <UnreadFold unread={unread} />
  </>;
}

/** OPS 맨 위 결론 한 줄 (20px): 프린터 2/4 가동 — 멈춘 곳 이름. 머리 칸이 비어 보이던 자리를 이 줄이 대신한다. */
function OpsVerdict({ mode }: { mode: HubMode }) {
  const text = ownerText(plain(headlineOf(mode)));
  if (!text) return null;
  const decision = decisionOf(mode);
  const next = decision && !isTechnical(decision) && !/^정하실 일 없음/.test(decision) ? ownerText(plain(decision)) : null;
  return <div className={`ops-verdict ${stateClass(mode.state)}`} role="status" data-testid="ops-verdict">
    <div className="ops-verdict-t">
      <p className="ops-verdict-h">{text}</p>
      {next && <p className="ops-verdict-d"><span>다음 결정</span> {next}</p>}
    </div>
    <OpsPrinterRing mode={mode} />
  </div>;
}

export function Kpi({ k }: { k: HubKpi }) {
  // no data is said in words, not as a dash a person could read as zero
  const shown = plain(k.value) || k.value;
  const value = /^[—–-]$/.test(shown.trim()) ? '못 읽음' : shown;
  const { hint } = plainLine('', k.hint);
  // display size fits ~9 digit-width glyphs in the narrowest tile; Hangul/CJK glyphs are ~1.8 digits wide
  const width = Array.from(value).reduce((n, ch) => n + (/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1.8 : 1), 0) + (k.unit?.length ?? 0) * 0.7;
  const size = width > 13 ? ' xxs' : width > 11 ? ' xs' : width > 8 ? ' sm' : '';
  return (
    <div className={`kpi ${k.status ?? ''}`}>
      <span className="l" title={k.label}>{plain(k.label)}</span>
      <span className={`v${size}`} title={`${k.value}${k.unit ?? ''}`}>{value}{k.unit && <span className="u">{k.unit}</span>}</span>
      {hint && <span className={`h ${k.status ?? ''}`} title={k.hint}>{keepTogether(hint)}</span>}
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
        const e = easyAlert(a.text);
        const p = e ? { text: e.text, hint: a.hint && !isTechnical(a.hint) ? plain(a.hint) : null, detail: null } : plainLine(a.text, a.hint);
        return (
          <li key={i} className={a.level} title={e?.raw} aria-label={e ? `${e.text} (${e.raw})` : undefined}>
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
const CELL_STATE: [RegExp, string][] = [[/^(?:가동|성공|정상|PASS|active|예)(?=$|[\s·(,])/, 'ok'], [/^(?:정지|대기|inactive|시작 중|입금 필요|bp 높음)(?=$|[\s·(,])/, 'warn'], [/^(?:실패|장애|failed|NO-GO|FAIL)(?=$|[\s·(,])/, 'bad']];
function cellClass(text: string, num: boolean): string {
  const st = CELL_STATE.find(([re]) => re.test(text))?.[1];
  // 숫자 칸의 부호: QUANT 는 손익 색을 숫자에만 쓴다 (quant.css 가 q-up · q-down 을 칠한다, 다른 탭은 색 없음)
  const sign = !num ? '' : /^\+\d/.test(text) ? 'q-up' : /^[\u2212-]\d/.test(text) ? 'q-down' : '';
  return [num ? 'n' : '', st ? `st-${st}` : '', sign].filter(Boolean).join(' ');
}

function Table({ s }: { s: Extract<HubSection, { kind: 'table' }> }) {
  const num = new Set(s.num ?? []);
  const wrap = new Set(s.wrap ?? []);
  const clip = new Set(s.clip ?? []);
  const body = (c: string, j: number) => wrap.has(j) ? <span className="wtxt">{c}</span> : clip.has(j) ? <span className="ctxt" title={c}>{c}</span> : c;
  const keep = s.fold ? new Set(s.fold) : null;
  const sums = new Set(s.sum ?? []);
  const strong = new Set(s.strong ?? []);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const toggle = (i: number) => setOpen((o) => { const n = new Set(o); if (!n.delete(i)) n.add(i); return n; });
  const cls = (text: string, j: number) => [cellClass(text, num.has(j)), wrap.has(j) ? 'w' : '', clip.has(j) ? 'c' : '', strong.has(j) ? 'k' : '', keep && !keep.has(j) ? 'fold-h' : ''].filter(Boolean).join(' ');
  const hidden = keep ? s.columns.map((c, j) => ({ c, j })).filter(({ j }) => !keep.has(j)) : [];
  return (
    <div className="twrap">
      {s.lead && <p className="t-lead">{s.lead}</p>}
      <table className={`t${keep ? ' foldable' : ''}`}>
        <thead><tr>{s.columns.map((c, i) => <th key={i} title={s.tips?.[i]} className={[num.has(i) ? 'n' : '', wrap.has(i) ? 'w' : '', keep && !keep.has(i) ? 'fold-h' : ''].filter(Boolean).join(' ')}>{c}{s.subs?.[i] && <span className="th-sub">{s.subs[i]}</span>}</th>)}</tr></thead>
        {keep
          ? s.rows.map((r, i) => sums.has(i) ? (
            <tbody key={i} className="fold-sum">
              <tr className="sum-row">{r.map((c, j) => <td key={j} className={cls(c, j)}>{c}</td>)}</tr>
            </tbody>
          ) : (
            <tbody key={i} className={open.has(i) ? 'fold-open' : ''}>
              <tr className="fold-row" onClick={() => toggle(i)}>
                {r.map((c, j) => (
                  <td key={j} className={cls(c, j)}>
                    {j === 0 ? <button type="button" className="fold-btn" aria-expanded={open.has(i)} onClick={(e) => { e.stopPropagation(); toggle(i); }}>{c}</button> : null}
                    {j === 0 ? null : body(c, j)}
                  </td>
                ))}
              </tr>
              <tr className="fold-more"><td colSpan={Math.max(1, keep.size)}><dl>{hidden.map(({ c, j }) => <div key={j}><dt>{c}</dt><dd>{r[j] ?? '—'}</dd></div>)}</dl></td></tr>
            </tbody>
          ))
          : <tbody>{s.rows.map((r, i) => <tr key={i} className={sums.has(i) ? 'sum-row' : undefined}>{r.map((c, j) => <td key={j} className={cls(c, j)}>{body(c, j)}</td>)}</tr>)}</tbody>}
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
    // 합계 줄은 세지 않는다: 「친구 봇 5개」 표의 숫자가 6 으로 보이던 원인.
    case 'table': return String(s.rows.length - (s.sum ?? []).filter((i) => i < s.rows.length).length);
    case 'kv': case 'kvgrid': return String(s.rows.length);
    case 'board': case 'log': return String(s.rows.length);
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
/** 영상 (공학 영상 보관함) top block from the mode's own page: its headline, a real decision only, and its KPIs as numbers. */
const NO_DECISION_RE = /^(조치 없음|없음|결정할 일 없음|지금 정할 일 없음)$/;
export function ownFacts(mode: HubMode): TabFocusFacts {
  const d = decisionOf(mode);
  return {
    say: ownerText(headlineOf(mode)),
    decide: NO_DECISION_RE.test(d.trim()) ? null : ownerText(d),
    nums: kpisOf(mode).slice(0, 4).map((k) => ({ label: k.label, value: `${k.value}${k.unit ?? ''}`, accent: k.status === 'warn' || k.status === 'bad' })),
  };
}

export function SectionView({ s: source, name, static: isStatic = false, lead = false, extra }: { s: HubSection; name: string; static?: boolean; /** live card under the QUANT lead: no second conclusion / 현재 전략. */ lead?: boolean; /** 펼친 본문 맨 위에 더 넣을 것 (QUANT 「지난 자료」 안의 리포트 카드). */ extra?: ReactNode }) {
  const s = name === 'QUANT' ? quantSection(source) : source;
  const [toggled, setToggled] = useState(!!s.open);
  const open = isStatic || toggled;
  const count = sectionCount(s);
  // A short note reads beside the title; a long or technical one (how the collector counts, which files it reads) folds
  // under 집계 기준 at the end of the section, so the header stays one quiet line.
  const quantCaption = name === 'QUANT' && s.open === true ? s.note : undefined;
  const aboutNote = !!s.note && !quantCaption && isAboutNote(s.note);
  const head = (
    <>
      <span className="sec-title">{s.title}</span>
      {s.kind === 'group' && s.badge && <span className={`grp-badge${s.sim ? ' sim' : ''}`} data-testid="group-badge">{s.badge}</span>}
      {s.note && !aboutNote && !quantCaption && <span className="n" title={s.note}>{plain(s.note)}</span>}
      {count !== null && <span className={`cnt${s.kind === 'steps' ? ' frac' : ''}`}>{count}</span>}
    </>
  );
  const body = (
      <div className="b">
        {extra}
        {quantCaption && <p className="qo-caption">{quantCaption}</p>}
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
        {s.kind === 'live' && <LiveCard s={s} lead={lead} />}
        {s.kind === 'group' && (
          <div className="grp-b">
            {s.lead && <p className="grp-lead">{s.lead}</p>}
            {s.sections.map((x, i) => <SectionView key={`${x.title}#${i}`} s={x} name={name} static={isStatic} />)}
          </div>
        )}
        {s.kind === 'board' && <Board s={s} />}
        {s.kind === 'log' && <Log s={s} />}
        {s.kind === 'text' && <pre className="text">{s.body}</pre>}
        {s.kind === 'raw' && <Raw s={s} name={name} open={open} linkOnly={isStatic} />}
        {aboutNote && <details className="hub-raw sec-about"><summary>집계 기준</summary><pre>{s.note}</pre></details>}
      </div>
  );
  if (isStatic) {
    return <section className={`sec sec-${s.kind}${s.kind === 'group' && s.sim ? ' sim' : ''} open-static`} data-testid={`hub-sec-${s.kind}`} data-static="true"><div className="sh">{head}</div>{body}</section>;
  }
  return (
    <details className={`sec sec-${s.kind}${s.kind === 'group' && s.sim ? ' sim' : ''}`} open={open} data-testid={`hub-sec-${s.kind}`}>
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
 * Where the paper numbers come from: the 연구소 card with its PAPER ONLY verdict, the reading's time in KST and a link
 * down to its section. SR zones are no longer a card here — they live on the 타점 chart (`#entry`), fresh only.
 */
export function SourceStrip({ lab }: { lab: LabFeed }) {
  const snap = lab.response?.snapshot ?? null;
  const labTone = toneOfLab(lab.response?.state, lab.clientError);
  const labState = lab.clientError ?? (lab.response ? LAB_STATE_KO[lab.response.state] + said(lab.response.error) : '불러오는 중…');
  return (
    <div className="tr-src" data-testid="tr-src" aria-label="페이퍼 출처">
      <article className={`hs-card ${labTone}`} data-testid="tr-src-lab">
        <div className="hs-card-top"><h4><span className="tr-src-name">Lab</span> 연구 증빙</h4><span className="hs-badge tr-src-paper ok" title="실거래 꺼짐 · 읽기 전용">모의 거래만</span></div>
        <p className="hs-card-sub">원장 인증 · 검증 · 60초 갱신</p>
        <dl className="hs-rows">
          <div><dt>기준 시각</dt><dd>{fmtKstFull(snap?.generated_at ?? null)}</dd></div>
          <div><dt>상태</dt><dd className={labTone === 'bad' ? 'bad' : labTone === 'warn' ? 'warn' : 'ok'}>{labState}</dd></div>
          <div><dt>전략 북 · 열린 포지션</dt><dd>{snap?.books ? `${snap.books.length}개` : '미보고'} · {snap?.open_positions_total ?? '미보고'}</dd></div>
        </dl>
        <div className="hs-card-links"><a className="hub-open" href="#hub-lab">연구 증빙으로 ↓</a></div>
      </article>
    </div>
  );
}

/* ───────── the page ───────── */

/**
 * One mode, on the common template: header (name, state, tag, activity, sources) → lead (headline, decision) → KPIs →
 * 주의 → drill-down sections (the first ones open, 원본 보기 last) → footer. Everything is read-only.
 */
export interface HubPageProps { modeKey: HubModeId; /** The 「X」 / 「Telegram」 tab shown from the `yapping` record set. */ view?: 'x' | 'telegram'; mode: HubMode | undefined; now: number; error: string | null; loading: boolean; onRefresh: () => void; generatedAt: string | null; /** Trading room reads, injectable for tests. */ labApi?: LabApi; srApi?: SrApi; srPaperApi?: SrPaperApi; binanceApi?: BinanceApi; riskApi?: RiskApi; edgeVcApi?: EdgeVcApi; coachApi?: BinanceCoachApi; entryApi?: EntryApi; flowApi?: FlowApi; crimeApi?: CrimeApi; /** The NEXUS first-screen panel (from the same hub status), for the 타점 view's per-coin context. */ nexusPanel?: NexusPanel | null; /** 손님(보기 전용) 화면: 오너 계좌 카드를 그리지 않는다. */ readOnlyGuest?: boolean }

/** 서버 생성 시각 → KST 시:분. */
const kstHm = (iso: string): string => { const d = new Date(Date.parse(iso) + 9 * 3_600_000); return Number.isFinite(d.getTime()) ? `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : ''; };
export function HubPage({ modeKey, view, mode: modeIn, now, error, loading, onRefresh, generatedAt, labApi = liveLabApi, srApi = liveSrApi, srPaperApi = liveSrPaperApi, binanceApi = liveBinanceApi, riskApi = liveRiskApi, edgeVcApi = liveEdgeVcApi, coachApi = liveBinanceCoachApi, entryApi = liveEntryApi, flowApi = liveFlowApi, crimeApi = liveCrimeApi, nexusPanel = null, readOnlyGuest = false }: HubPageProps) {
  const def = modeDef(modeKey);
  const trading = modeKey === 'trading';
  // Hub controls: none at all in the Trading room; QUANT shows its requests read-only and nothing else.
  const ctl = useCtl()?.feed.state ?? null;
  const acts = !trading && modeKey !== 'quant' && ctl;
  // The Trading room's inner view: 요약 (its own boards) or one 연구소 page, named in the hash (`#lab=chart`).
  const hash = useHash();
  // 390: the room's tab row scrolls sideways — keep the open tab in view (sideways only; the page itself does not move).
  const trTabs = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = trTabs.current, cur = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !cur || nav.scrollWidth <= nav.clientWidth) return;
    const left = cur.offsetLeft - nav.offsetLeft, right = left + cur.offsetWidth, fade = 32;
    if (left < nav.scrollLeft) nav.scrollLeft = Math.max(0, left - 8);
    else if (right > nav.scrollLeft + nav.clientWidth - fade) nav.scrollLeft = right - nav.clientWidth + fade;
  }, [hash, modeKey]);
  const labSeg = trading ? labSegFromHash(hash) : null;
  // 타점 (`#entry[=SYM&…]`): the room's own merged entry workspace — a third view beside the 요약 and the 연구소 frames.
  const entryView = trading && labSeg === null && isEntryHash(hash);
  // 실시간 플로우 감시 (`#flow`): live price / taker flow / OI / funding / depth per watched symbol.
  const flowView = trading && labSeg === null && !entryView && isFlowHash(hash);
  // 운전 역분해 (`#teardown`): the pump case study, read in place.
  const pumpView = trading && labSeg === null && !entryView && !flowView && isPumpHash(hash);
  // QUANT 리포트 (`#report=<id>`): 탭 위쪽 대신 리포트 한 편을 같은 틀 안에서 읽는다.
  const reportId = modeKey === 'quant' ? reportIdFromHash(hash) : null;
  const sub = entryView || flowView || pumpView || reportId !== null;
  const summary = trading && labSeg === null && !sub;
  // The frame went to another lab page by itself: the hash and the tab row follow it (replaced, so 뒤로 is one step).
  const onLabPath = useCallback((p: string) => {
    const seg = labSegOfPath(p);
    if (!seg || seg === labSegFromHash(window.location.hash)) return;
    try { history.replaceState(history.state, '', labHash(seg)); window.dispatchEvent(new HashChangeEvent('hashchange')); } catch { /* address stays */ }
  }, []);
  // The 연구소 feed is read once here and shared with the strip and the ledger part — on the 요약 only: while a 연구소
  // page shows, the frame is the one thing talking to the lab. SR is read by the 타점 view only (its chart bands).
  const lab = useLabFeed(labApi, summary);
  // SR · 켈리 페이퍼 카드: 요약이 열려 있을 때만 읽는다 (읽기 전용 파일 요약 · 손님에게는 그리지 않음).
  const srPaper = useSrPaper(srPaperApi, summary && !readOnlyGuest);
  // 내 바이낸스: read only while the Trading room's 요약 is open (and the tab visible) — never on the overview pass.
  const binance = useBinanceFeed(binanceApi, summary && !readOnlyGuest);
  // 리스크 바: same gate (요약 only, tab visible). Display only — no order path.
  const risk = useRiskFeed(riskApi, summary);
  // 타점 모의장부 v2 카드(요약 첫 화면 C): same gate, the 타점 view's own read (paper only, GET).
  const loadEntryPaper = useMemo(() => (summary && entryApi.paper ? () => entryApi.paper!() : null), [summary, entryApi]);
  const entryPaper = usePolled(loadEntryPaper, ENTRY_POLL_MS);
  const edgeVc = useEdgeVcFeed(edgeVcApi, summary);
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
  // 탭 개편 1차: 영상·게임 open with TabFocus (결론 → 숫자 → 할 일 1개 → 접힘); the body below has no second headline or KPI row.
  const focusTab = FOCUS_MODES.has(modeKey);
  const focus: TabFocusFacts | undefined = !focusTab || !mode ? undefined
    : studio ? gameFacts(studio, now)
    : factory ? (mode.shorts ? { ...factoryFacts(mode.shorts), side: <VideoWall sf={mode.shorts} now={now} />, after: <ChannelStrip channels={mode.shorts.channels} /> } : { say: 'Shorts 공장 기록이 아직 이 서버에 없어요' })
    : ownFacts(mode);
  // The Trading 요약 reads top to bottom: 내 바이낸스 → 좋은자리 후보 → one research status row + a short strategy list →
  // 주의 (only when non-empty). The full boards (lead line, gate ladders, every book, bot table, source cards, KPI tiles, room/engine
  // detail, drill-down sections) are kept once, inside the 전체 보기 fold — never repeated above it.
  const tradingDetail = trading && (
    <details className="sec tr-detail" data-testid="tr-detail">
      <summary className="sh"><span className="sec-title">전체 보기</span><span className="n tr-note">요약 위에서 뺀 상세 · 가설 게이트 · 페이퍼 북 전체 · 봇별 성적 · 출처 카드 · 지표 · 트레이딩룸/페이퍼 엔진 · 접힌 상태가 기본</span><span className="cnt">{String((mode?.trading?.ver2.paper.books.length ?? 0) + (mode?.trading?.scoreboard?.length ?? 0) + sections.length)}</span></summary>
      <div className="b tr-detail-b">
        {mode && <Lead state={mode.state} headline={headlineOf(mode)} decision={decisionOf(mode)} />}
        {mode?.id === 'trading' && mode.trading?.lab && <GateBoard gate={mode.trading.lab.gate} now={now} />}
        {mode?.id === 'trading' && mode.trading && <BookBoard t={mode.trading} />}
        {mode?.trading?.scoreboard && <TradingScoreboard rows={mode.trading.scoreboard} tag={mode.tag} />}
        <SourceStrip lab={lab} />
        {kpis.length > 0 && <div className="kpis" data-testid="hub-kpis">{kpis.map((k, i) => <Kpi key={i} k={k} />)}</div>}
        {mode?.id === 'trading' && mode.trading && <TradingHome t={mode.trading} now={now} />}
        {mode && sections.map((s, i) => <SectionView key={sectionKeys[i]} s={s} name={mode.name} static />)}
        {mode && !mode.page && Object.keys(mode.metrics).length > 0 && <SectionView s={{ kind: 'kv', title: '지표', open: true, rows: Object.entries(mode.metrics).map(([k, v]) => [k, metricText(v)]) }} name={mode.name} static />}
        {mode && !mode.page && mode.links.filter((l) => !l.embed).map((l) => <SectionView key={l.href} s={{ kind: 'raw', title: l.label, href: l.href }} name={mode.name} static />)}
      </div>
    </details>
  );
  const quantAlertsLate = mode?.id === 'quant';
  // The owner feed owns the reading order. Only closed history groups move to the final archive.
  const accountSection = sections.find((s): s is Extract<HubSection, { kind: 'cards' }> => s.kind === 'cards' && /^우리 계정/.test(s.title));
  const friendSection = sections.find((s) => (s.kind === 'table' && !!s.bots) || (s.kind === 'text' && s.title === '디떱봇'));
  const awsSection = sections.find((s): s is Extract<HubSection, { kind: 'cards' }> => s.kind === 'cards' && s.title === 'AWS 수집 상태');
  const quantHistory = sections.filter((s) => s.kind === 'group' && s.open === false);
  const quantCurrent = sections.filter((s) => !quantHistory.includes(s));
  const attention = (m: NonNullable<typeof mode>) => (
    <section className="sec open-static" aria-label="주의">
      <div className="sh"><span className="sec-title">주의</span><span className="cnt">{m.alerts.length}</span></div>
      <Attention alerts={m.alerts} now={now} />
    </section>
  );
  const ops = trading ? (
    <>
      {/* 내 바이낸스 leads the Trading room: the owner's own account first, right under the header, before the bots' answers */}
      {/* 손님(보기 전용)에게는 오너의 계좌 카드 자체를 보이지 않는다 — 서버가 403 으로 막아 '응답 없음' 오류 카드만 남기 때문 */}
      {/* 탭 개편 2차: 계좌·리스크·홀드 읽기가 함께 실패하면 같은 오류를 세 번 쓰지 않고 한 줄로 묶고, 빈 섹션은 그리지 않는다 */}
      {/* 결론 한 줄이 맨 위, 읽기 실패는 그 바로 아래 13px 한 줄 (2026-11-15 P0 2차) */}
      {/* 2026-12-03 오너: 상단 헤드라인(결론 줄)은 뺀다. 머리에는 모의 표시 배지 하나 — 정하실 일 · 엔진 멈춤이 있을 때만 그 바로 아래 한 줄 */}
      {mode?.id === 'trading' && mode.trading && <div className="tr-head-row" data-testid="tr-head"><PaperOnly p={mode.trading.ver2.paper} /><TradingAsk t={mode.trading} decision={decisionOf(mode)} /></div>}
      <TradingFetchErrors names={failedReads({ binance: readOnlyGuest ? null : binance, risk, vc: edgeVc })} />
      {/* 목업 2차 첫 화면 (2026-11-16): 총 자산·칩 · 리스크 게이지 · 모의 거래 라이브. 예전 계좌·리스크 카드는 같은 숫자를 두 번 보이지 않게 아래 접힘으로. */}
      {mode?.id === 'trading' && mode.trading && <TradingGlance t={mode.trading} binance={readOnlyGuest ? null : binance} risk={risk} entry={entryPaper} guest={readOnlyGuest} />}
      {((!readOnlyGuest && !failedEmpty(binance)) || !failedEmpty(risk)) && (
        <details className="tr-more" data-testid="tr-more">
          <summary>계좌·리스크 자세히</summary>
          {!readOnlyGuest && !failedEmpty(binance) && <BinancePanel feed={binance} now={now} coach={coach} />}
          {!failedEmpty(risk) && <RiskBar feed={risk} />}
        </details>
      )}
      {mode?.id === 'trading' && mode.trading && !readOnlyGuest && <Suspense fallback={<section id="hub-sr-paper" className="sec open-static tr-sec tc sp" aria-label="SR · 켈리 페이퍼" aria-busy="true" data-testid="sr-paper" />}><SrPaperCard view={srPaper} now={now} /></Suspense>}
      {!failedEmpty(edgeVc) && <CoreExitCard feed={edgeVc} />}
      {mode?.id === 'trading' && mode.trading?.lab && <ZoneBoard zones={mode.trading.lab.zones} now={now} card />}
      {mode?.id === 'trading' && mode.trading && <TradingSummary t={mode.trading} lab={lab} labApi={labApi} now={now} />}
      {/* 트레이딩 데이터가 없어도 연구 증빙 패널은 그대로 (엔진 · 원장 섹션이 없을 때만 따로) */}
      {trading && !mode?.trading && <section id="hub-lab" className="sec open-static tr-sec" aria-label="연구 증빙"><div className="b tr-parts"><LabPanel api={labApi} now={now} feed={lab} part /></div></section>}
      {/* 주의 only when there is something to say: an empty zero-panel is not shown on the 요약 */}
      {mode && mode.alerts.length > 0 && (
        <section className="sec open-static" aria-label="주의">
          <div className="sh"><span className="sec-title">주의</span><span className="cnt">{mode.alerts.length}</span></div>
          <Attention alerts={mode.alerts} now={now} />
        </section>
      )}
      {tradingDetail}
    </>
  ) : quantAlertsLate ? (
    <>
      {/* 오너 12/06 19:19: 오더북 수집 품질이 탭 첫 줄에서 보이게 — 한 줄 결론, 누르면 아래 「오더북 수집 품질」로 */}
      {/* 오너 12/08: 라이브 계정 · 디떱 → AWS 수집 → 긴 기록 순. 게임판(연구 카드)을 맨 위로, 수집 한 줄은 그 아래. */}
      {mode?.quantResearch && <QuantResearchCards v={mode.quantResearch} />}
      {mode?.quantCollect && <QuantCollectStrip v={mode.quantCollect} />}
      {!accountSection && <QuantStatusCards s={{ kind: 'cards', title: '우리 계정 3개', items: ['한', '천억', 'OKX'].map((title) => ({ title, badge: '확인 불가', sub: 'PAPER ONLY · 읽기 전용', rows: [{ label: '오늘 손익', value: '확인 불가' }] })) }} />}
      {quantCurrent.map((source, i) => {
        const s = quantSection(source);
        const key = sectionKeys[sections.indexOf(source)] ?? String(i);
        if (s.kind === 'cards' && /^우리 계정/.test(s.title)) return <QuantStatusCards key={key} s={s} />;
        if (s.kind === 'table' && s.bots) return <FriendCards key={key} b={s.bots} note={s.note} />;
        if (s.kind === 'text' && s.title === '디떱봇') return <section key={key} className="qo-status" data-testid="quant-friends"><div className="qo-heading"><h2>디떱봇</h2><span>실계좌 관측 · 읽기 전용</span></div><p className="qo-caption">{s.body || '확인 불가'}</p></section>;
        if (s.kind === 'cards' && s.title === 'AWS 수집 상태') return <div className="qc-wrap" key={key}><QuantStatusCards s={s} collection />{mode?.quantCollect && <QuantCollect v={mode.quantCollect} now={now} />}</div>;
        if (s.kind === 'kvgrid' && s.open !== false) return <QuantTiles key={key} s={s} />;
        return <SectionView key={key} s={s} name="QUANT" />;
      })}
      {!friendSection && <section className="qo-status" data-testid="quant-friends"><div className="qo-heading"><h2>디떱봇</h2><span>실계좌 관측 · 읽기 전용</span></div><p className="qo-caption">확인 불가</p></section>}
      {!awsSection && <QuantStatusCards s={{ kind: 'cards', title: 'AWS 수집 상태', items: ['빗썸', '업비트', '바이낸스', 'OKX'].map((title) => ({ title, badge: '확인 불가', rows: [{ label: '마지막 수신', value: '확인 불가' }] })) }} collection />}
      {!awsSection && mode?.quantCollect && <QuantCollect v={mode.quantCollect} now={now} />}
      <details className="qo-details" data-testid="quant-next-fold"><summary>다음 할 일</summary><QuantNext mode={modeKey} readOnly /></details>
      <details className="qo-details" data-testid="quant-detail-fold">
        <summary>지난 자료{mode && mode.alerts.length > 0 && <span>확인할 일 {mode.alerts.length}건</span>}</summary>
        {mode && mode.alerts.length > 0 && attention({ ...mode, alerts: mode.alerts.map((a) => ({ ...a, text: quantText(a.text), ...(a.hint ? { hint: quantText(a.hint) } : {}) })) })}
        {quantHistory.flatMap((s) => s.kind === 'group' ? s.sections : []).map((s, i) => <SectionView key={`${s.title}#${i}`} s={s} name="QUANT" />)}
        <QuantReportCards />
        <QuantLoopLog mode={modeKey} />
      </details>
    </>
  ) : (
    <>
      {/* UPDOWN: 손익 요약 · 그래프 · 전략 목록이 본문. 결론 줄 · KPI 카드 · 큰 표는 쓰지 않고, 주의는 있을 때만, 게임 레인 묶음만 아래 접힌 칸으로 */}
      {mode && !focusTab && !mode.updown && mode.id !== 'ops' && <Lead state={mode.state} headline={headlineOf(mode)} decision={decisionOf(mode)} />}
      {mode?.updown && <UpdownPaper v={mode.updown} now={now} />}
      {kpis.length > 0 && !focusTab && !mode?.updown && (mode?.id === 'ops'
        ? <OpsKpis kpis={kpis} />
        : <div className="kpis" data-testid="hub-kpis">{kpis.map((k, i) => <Kpi key={i} k={k} />)}</div>)}
      {mode && (!mode.updown || mode.alerts.length > 0) && attention(mode)}
      {mode && sections.map((s, i) => (mode.updown && s.kind !== 'group' ? null : <SectionView key={sectionKeys[i]} s={focusTab ? { ...s, open: false } : s} name={mode.name} static={false} />))}
      {mode && !mode.page && Object.keys(mode.metrics).length > 0 && <SectionView s={{ kind: 'kv', title: '지표', open: true, rows: Object.entries(mode.metrics).map(([k, v]) => [k, metricText(v)]) }} name={mode.name} static={false} />}
      {mode && !mode.page && mode.links.filter((l) => !l.embed).map((l) => <SectionView key={l.href} s={{ kind: 'raw', title: l.label, href: l.href }} name={mode.name} static={false} />)}
    </>
  );
  return (
    <div className={flowView ? 'hub-page fw-fit' : 'hub-page'} data-testid={`hub-mode-${modeKey}`} data-mode={modeKey}>
      <header className="ph">
        <span className="mode-ico"><HubIcon name={def.icon} size={18} /></span>
        <h1>{view === 'x' ? 'X' : view === 'telegram' ? 'Telegram' : mode?.name ?? def.label}</h1>
        {mode && <StatePill state={head ? head.state : nexusPill(mode).state} label={head ? undefined : nexusPill(mode).label} />}
        {head ? <span className="hub-tag">Shorts 공장</span> : mode?.tag && !quantAlertsLate && !studio && !(trading && !/LIVE/.test(mode.tag)) && <span className={`hub-tag${mode.id === 'quant' && /LIVE/.test(mode.tag) ? ' live' : ''}`} title={ownerText(plain(mode.tag))}>{ownerText(plain(mode.tag))}</span>}
        {<span className={`meta${trading ? ' tr-when' : ''}`}>{head ? '갱신' : '마지막 활동'} {relTime(head ? head.lastActivity : mode?.lastActivity, now)}</span>}
        {head && <SourceStatus sources={head.sources.map((x) => ({ name: x.name, ok: x.ok, detail: x.label }))} />}
        {!head && !studio && !yapping && mode && mode.sources.length > 0 && <SourceStatus sources={mode.sources.map((x) => ({ name: trading ? tradingSourceName(x.name) : quantAlertsLate ? (/friends|8810|snapshot/.test(x.name) ? '디떱봇 관측 자료' : /status/.test(x.name) ? '계정 상태 자료' : quantText(x.name) || '관측 자료') : x.name, ok: x.ok, off: x.off, detail: quantAlertsLate ? (x.off ? '사용 안 함' : x.ok ? '읽음' : '확인 불가') : x.off ? (x.error ?? '꺼짐') : x.ok ? (x.ms ? `${x.ms}ms` : '') : trading ? saidError(x.error) : (x.error ?? '오류') }))} note={quantAlertsLate && mode.sourceNote ? quantText(mode.sourceNote) : mode.sourceNote} lead={trading ? `${mode.stateLabel ?? STATE_LABEL[mode.state]} · ${relTime(mode.lastActivity, now)}` : undefined} />}
        {nexus && mode?.nexus && <NexusHeadPills head={mode.nexus.head} ts={mode.nexus.ts} now={now} />}
        <span className="ph-end">
          <HeadChip mode={mode} view={view} dataKey={modeKey} onRetry={() => { onRefresh(); rereadHubTabs(); }} busy={loading} />
          {acts ? <ModeActions mode={modeKey} place="head" /> : <span className="pill">읽기 전용</span>}
          {/* The Trading room has no order/key/live control: its feeds poll on their own (60 s). Its header keeps only the
              read-again icon (목업 2차, 2026-11-16) and a passive "loading" word while the status is being read. */}
          {trading
            ? <>
              {loading && <span className="pill tr-loading" role="status">불러오는 중…</span>}
              {/* 목업 2차: 390 첫 줄 오른쪽 끝에 시각 + 44px 새로고침 아이콘. 읽기만 다시 한다 — 주문·실전과 무관. */}
              {generatedAt && <time className="tr-stamp num" dateTime={generatedAt} data-testid="tr-stamp">{kstHm(generatedAt)}</time>}
              <button type="button" className="tr-refresh" onClick={onRefresh} disabled={loading} aria-label="지금 새로고침" title="지금 새로고침" data-testid="tr-refresh"><ReloadIcon /></button>
            </>
            : <button type="button" className="pill btn" onClick={onRefresh} disabled={loading} aria-label="지금 새로고침"><ReloadIcon /> <span className="pill-label">{loading ? '불러오는 중…' : '새로고침'}</span></button>}
        </span>
      </header>
      {mode?.id === 'ops' && <OpsVerdict mode={mode} />}
      {mode && <TabGameHead mode={mode} view={view} chipInHead onRetry={() => { onRefresh(); rereadHubTabs(); }} />}
      {trading && (
        <nav ref={trTabs} className="sf-tabs tr-tabs" aria-label="트레이딩 보기" data-testid="hub-trading-tabs">
          <a className="sf-tab" href={SUMMARY_HASH} aria-current={summary ? 'page' : undefined} data-view="summary" title="내 바이낸스 · 게이트 · 페이퍼 북 · 좋은자리 · 원장">요약</a>
          <a className="sf-tab" href={ENTRY_HASH} aria-current={entryView ? 'page' : undefined} data-view="entry" title="타점 — 진입 후보 카드 + 선택 코인 차트 · SR 핵심 · NEXUS 맥락 · 미검증 연구용">타점</a>
          <a className="sf-tab" href={FLOW_HASH} aria-current={flowView ? 'page' : undefined} data-view="flow" title="실시간 플로우 감시 — 가격 · 테이커 매수/매도 · OI · 펀딩 · 호가 깊이 · 알림 레벨 · 운전 뷰(추정)">실시간 플로우 감시</a>
          <a className="sf-tab" href={PUMP_HASH} aria-current={pumpView ? 'page' : undefined} data-view="teardown" title="운전 역분해 — 크라임 전종목 펌프·급락 원장: 국면 · 전략 유형 · 검증 배지 · 예측 기록 (읽기 전용)">운전 역분해</a>
          <TradingLabMenu seg={labSeg} />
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
      {reportId !== null && <QuantReportView id={reportId} />}
      {/* 리포트 카드는 「지난 자료」 접힘 안으로 (2026-11-16 라이브 판정: 390 첫 화면 주인공이 설명 카드가 되지 않게) — 결론 → 고리·손익 → 칩 → 퀘스트 */}
      {!quantAlertsLate && (yapping && view ? null /* X·Telegram 은 결론 줄 아래에 그린다 (XtgTabs) */ : <TabTop focus={focus} />)}
      {labSeg !== null && <div className="tr-lab-view" data-testid="trading-lab-view" data-seg={labSeg}><LabEmbed chrome="inset" path={labPathOf(labSeg)} onPath={onLabPath} /></div>}
      {flowView && <FlowWatch api={flowApi} />}
      {pumpView && <CrimeDriver api={crimeApi} hash={hash} />}
      {entryView && <EntryView api={entryApi} srApi={srApi} nexus={nexusPanel} now={now} hash={hash} />}
      {labSeg === null && !sub && error && <div className="hub-notice" role="alert">상태를 불러오지 못했어요 · {error}</div>}
      {labSeg === null && !sub && !mode && !error && <div className="hub-notice muted hub-loading" role="status">상태를 불러오는 중…</div>}
      {/* NEXUS 는 승인함을 홈 판정 바로 아래 '승인 N건' 한 줄(정하실 일 · 할 일과 합친 것)로 그린다 — 여기서 또 그리지 않음 */}
      {acts && !nexus && !quantAlertsLate && view !== 'telegram' && view !== 'x' && <ApprovalInbox mode={modeKey} now={now} />}
      {factory && mode && (mode.shorts ? <ShortsFactoryHome sf={mode.shorts} now={now} onRefresh={onRefresh} /> : <div className="hub-notice muted" data-testid="sf-absent">Shorts 공장 기록이 아직 이 서버에 없어요. 서버가 업데이트되면 여기에 보여요.</div>)}
      {studio && <GameStudioHome studio={studio} now={now} />}
      {yapping && mode ? (view === 'x' ? <XTab mode={mode} now={now} inbox={acts && !quantAlertsLate ? <ApprovalInbox mode={modeKey} now={now} /> : undefined} /> : view === 'telegram' ? <TelegramTab mode={mode} now={now} inbox={acts && !quantAlertsLate ? <ApprovalInbox mode={modeKey} now={now} /> : undefined} /> : <YappingHome mode={mode} now={now} />) : studio ? (
        <details className="gs-detail" data-testid="gs-detail">
          <summary>상세 기록</summary>
          <div className="gs-detail-in">{ops}</div>
        </details>
      ) : nexus ? <NexusApp mode={mode} now={now} /> : own && labSeg === null && !sub && reportId === null && ops}
      {mode && (
        <footer className="foot">
          {yapping && <span>소스 {mode.sources.filter((s) => s.ok).length}/{mode.sources.length}</span>}
          <span>서버 생성 {relTime(generatedAt, now)}</span>
          {/* 커밋 해시는 툴팁(개발자 글자) 대신 data 속성에만 — 개발자 도구로 확인 */}
          {nexus && <span data-dash-commit={NEXUS_DASH_COMMIT}>대시보드 포함</span>}
          <span>{acts ? (ctl.modes[modeKey]?.locked ? ctl.lockedLabel : '조치는 확인 후 실행 · 모두 기록') : '읽기 전용 · 제어 없음'}</span>
        </footer>
      )}
    </div>
  );
}
