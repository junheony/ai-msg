/**
 * 타점 — the Trading room's merged entry workspace, grown from the lab's own 타점 page (연구소 > 타점: entry cards on the
 * left, the chosen coin's chart on the right). The cards and the plan numbers are the lab finder's (`/lab/api/entries`,
 * entry_finder: 4h volume-profile levels + swings, stop from ATR, R from the stop distance); the chart is the lab's
 * chart feed (`/lab/api/fcv`). What this view adds around the chosen coin: MSG's SR core (≤ 2 zones per side, fresh
 * snapshot only), the NEXUS 코인 관측 lines (crime estimate · small-cap watch · our signal — never "proven"), the plan with
 * the cost model applied, and a closed 연구 노트 with the calculation rules and the evidence gaps.
 * Every figure is RESEARCH (미검증 · 연구용): recommendations stay with the 좋은자리 gate (TradingLab.tsx) and are 0 while
 * the evidence registry accepts no strategy. Every interaction is a hash link (`#entry=SYM&tf=&f=&l=&m=`) or a plain
 * disclosure — no control, no order, nothing stored.
 */
import { useCallback, useMemo, type ReactNode } from 'react';
import type { FrozenMeta, FrozenTrigger } from '../../../shared/entry-plan';
import type { NexusPanel } from '../../../shared/hub-types';
import type { SrSnapshot } from '../../../shared/sr-types';
import { mergeCoins, type CoinRow } from '../NexusCoins';
import { kstDay } from '../nexusFmt';
import { saidError } from '../plain';
import { readReplayPrefs } from '../replay/history';
import { precisionOf } from '../replay/ReplayChart';
import { liveSrApi, type SrApi } from '../sr/api';
import { mergeSameSide, nearestMaterial, srAgeHours, srRangesAgeHours, srStale, srStaleLabel } from '../sr/srLevels';
import { NO_REC } from '../TradingLab';
import { fmtKstFull } from '../time';
import { liveEntryApi, ENTRY_POLL_MS, type EntryApi } from './api';
import { EntryChart, type ChartLine, type PlanLine } from './EntryChart';
import {
  baseSymbolOf, bestNetR, buildEntryHash, COST_NOTE, egressHostLine, ema, entryCards, entryCounts, entryScanState, ENTRY_DEFAULTS, ENTRY_LAYERS, isEntryError, LAYER_KO, liveNetR, nearestVpZones, netR, noSetupReason, DEFAULT_MIN_R, parseEntryHash,
  mergeBands, pickEntrySymbol, refilled, shownNetR, stopPct, rowStaleNote, splitCards, srSymbolOf, withLayer, wvBandsInRange, type ChartBand, type EntryCoin, type EntryFilter, type EntryHashState, type EntryRow, type EntryScenario, type EntryTf, type PriceBand,
} from './entryModel';
import { FLOW_KO, fixFcv, type FcvFlowFeed } from './fcvFlow';
import { PaperbookCard } from './PaperbookCard';
import { buildEvidence, expiryLeft, ladder, nexusDigest, readExtras, readScore, VERIFY_KO, type EvItem, type Extras, type Ladder, type SrView } from './planView';
import { ProposalsPanel } from './ProposalsPanel';
import { FusionRankingPanel } from './FusionRankingPanel';
import { EventRankingPanel } from './EventRankingPanel';
import { usePolled } from './usePolled';
import '../trading-tokens.css';
import './entry.css';

export interface EntryViewProps { api?: EntryApi; srApi?: SrApi; /** The NEXUS first-screen panel when the hub status carries it; null = NEXUS down or old server. */ nexus?: NexusPanel | null; now: number; hash: string }

export const RESEARCH_WORD = '미검증 · 연구용';
export const NO_NEXUS = 'NEXUS 관측 없음';
const DIR_KO = { LONG: '롱', SHORT: '숏' } as const;
const FILTERS: { f: EntryFilter; label: string }[] = [{ f: 'all', label: '전체' }, { f: 'ok', label: '조건 충족' }, { f: 'long', label: '롱' }, { f: 'short', label: '숏' }];
/** The finder's gate as the envelope's cfg states it (the server grades `ok` with the same min_R). */
interface Gate { minR: number; entryMaxAtr: number }
const TREND_KO: Record<string, string> = { up: '상승 (4h EMA50 위)', down: '하락 (4h EMA50 아래)', flat: '횡보' };

const px = (v: number | null | undefined, ref?: number): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: precisionOf(ref ?? v), maximumFractionDigits: precisionOf(ref ?? v) }));
const r = (v: number | null): string => (v === null ? '—' : `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(2)}R`);
const pct = (v: number | null | undefined, d = 2): string => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
const kst = (ms: number): string => { const t = new Date(ms + 9 * 3_600_000).toISOString(); return `${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11, 16)}`; };
const TRIGGER_KO: Record<FrozenTrigger, string> = { zone_touch: '구간 터치 지정가', close_reclaim: '4H 종가 회복', close_rejection: '4H 종가 이탈' };
/** The SR writer rotates ~330 symbols; a symbol's zones older than this are flagged (still used until SR_STALE_HOURS). */
const SR_ROTATION_FRESH_H = 6;
const STATUS_KO: Record<FrozenMeta['status'], string> = { pending: '대기', triggered: '진입됨', invalidated: '무효', expired: '만료', stopped: '손절', target: '목표 도달', zone_gone: '구간 소멸' };

/* ───────── pieces ───────── */

/** 가격 자 — 손절·진입·목표(와 현재가)가 한 눈금 위 어디에 있는지. 장식이 아니라 위치 정보라 숫자는 옆에 따로 적힌다. */
function Ladder({ l, big = false }: { l: Ladder | null; big?: boolean }) {
  if (!l) return null;
  const pos = (v: number) => `${v.toFixed(2)}%`;
  return (
    <div className={`en-ladder${big ? ' big' : ''}`} aria-hidden="true" data-testid={big ? 'en-ladder-big' : undefined}>
      <span className="en-ladder-track" />
      {l.risk && <span className="en-ladder-seg risk" style={{ left: pos(l.risk.from), width: pos(l.risk.to - l.risk.from) }} />}
      {l.reward && <span className="en-ladder-seg reward" style={{ left: pos(l.reward.from), width: pos(l.reward.to - l.reward.from) }} />}
      {l.marks.map((m) => <span key={m.id} className={`en-ladder-tick ${m.id}`} style={{ left: pos(m.at) }}>{big && <i className={`en-ladder-lab ${m.id === 'now' ? 'top' : `row${m.row}`}`}>{m.label}</i>}</span>)}
    </div>
  );
}

function Card({ row, on, href, gate, now }: { row: EntryRow; on: boolean; href: string; gate: Gate; now: number }) {
  const { minR, entryMaxAtr } = gate;
  if (isEntryError(row)) return <li className="en-card err" data-testid={`en-card-${row.sym}`}><a href={href} className={on ? 'on' : ''} aria-current={on ? 'true' : undefined}><b className="en-sym">{row.sym}</b> <span className="en-note">오류 · {saidError(row.error)}</span></a></li>;
  const b = row.best;
  const net = bestNetR(row), stale = rowStaleNote(row, now);
  const st = b?.frozen ? STATUS_KO[b.frozen.status] : null;
  return (
    <li className={`en-card${b ? (b.ok ? ' ok' : ' weak') : ' none'}${b ? ` ${b.dir.toLowerCase()}` : ''}`} data-testid={`en-card-${row.sym}`}>
      <a href={href} className={on ? 'on' : ''} aria-current={on ? 'true' : undefined}>
        <div className="en-card-top">
          <b className="en-sym">{row.sym}</b>
          {b && <span className={`en-dir ${b.dir.toLowerCase()}`}>{DIR_KO[b.dir]}</span>}
          {b ? <span className="en-r" title={`1차 목표까지 순 R · ${COST_NOTE}`}>{r(net)}<small>1차{b.frozen ? ' · 고정' : ''}</small></span> : <span className="en-note">{noSetupReason(row, minR, entryMaxAtr)}</span>}
        </div>
        <div className="en-card-sub">
          <span className="en-px">{px(row.price)} <span className={row.ch24 !== null && row.ch24 < 0 ? 'neg' : 'pos'}>{pct(row.ch24)}</span></span>
          {st && <span className={`en-st st-${b!.frozen!.status}`}>{st}</span>}
        </div>
        {b && <Ladder l={ladder(b, row.price)} />}
        {b && (
          <dl className="en-card-nums">
            <div><dt>진입</dt><dd>{px(b.entry, row.price)}{refilled(b) && <small>실제 {px(b.frozen!.audit!.fillPx!, row.price)}</small>}</dd></div>
            <div className="sl"><dt>손절</dt><dd>{px(b.sl, row.price)}<small>{pct(-(stopPct(b) ?? 0))}</small></dd></div>
            <div className="tp"><dt>1차</dt><dd>{px(b.t1, row.price)}</dd></div>
            <div className="tp"><dt>2차</dt><dd>{b.t2 !== null ? px(b.t2, row.price) : '—'}</dd></div>
          </dl>
        )}
        <div className="en-card-meta">
          <span>ATR {pct(row.atr_pct, 1)}</span><span>RSI 4h {row.rsi4h?.toFixed(0) ?? '—'}</span>
          {stale && <span className="en-chip weak" data-testid="en-stale">{stale}</span>}
          {b?.frozen?.audit?.backfill && <span className="en-chip warn" data-testid="en-backfill" title="카드가 생기기 전 가격으로 체결된 것으로 기록된 카드 (지정가형 23건 점검)">소급 의심</span>}
          {/* 실제 진입가 기준 탈락 is said once above the list (auditFailLine), not on every card */}
          {b && !b.ok && b.frozen?.audit?.pass !== false && <span className="en-chip weak">1차 순 {r(net)} · 조건 미충족</span>}
          {b?.warn.map((w) => <span key={w} className="en-chip warn">{w}</span>)}
        </div>
      </a>
    </li>
  );
}

/** One line above the card list for the cards whose fixed plan failed at the real fill price — said once, not per card. */
export function auditFailLine(rows: readonly EntryRow[]): string | null {
  const shown = rows.filter((row) => !isEntryError(row) && row.best);
  const k = shown.filter((row) => !isEntryError(row) && row.best && !row.best.ok && row.best.frozen?.audit?.pass === false).length;
  if (k === 0) return null;
  return k === shown.length ? `${k}개 모두 실제 진입가 기준 탈락` : `${shown.length}개 중 ${k}개 실제 진입가 기준 탈락`;
}

function FreezeStrip({ f, price, now }: { f: FrozenMeta; price: number; now: number }) {
  const left = expiryLeft(f.expiresAt, now);
  return (
    <dl className="en-pc-meta" data-testid="en-freeze">
      <div><dt>기준 봉</dt><dd>{f.tf.toUpperCase()}</dd></div>
      <div><dt>생성</dt><dd>{kst(f.createdAt)}</dd></div>
      <div><dt>신호봉 마감</dt><dd>{kst(f.signalBarClose)}</dd></div>
      <div><dt>진입 방식</dt><dd>{TRIGGER_KO[f.triggerType]} {px(f.triggerPrice, price)}</dd></div>
      <div className={left === '만료됨' ? 'late' : undefined}><dt>만료</dt><dd>{kst(f.expiresAt)} <small>{f.expiryBars}봉{left ? ` · ${left}` : ''}</small></dd></div>
      <div><dt>무효 조건</dt><dd>4H 종가 {f.invalidation.side === 'close_below' ? '<' : '>'} {px(f.invalidation.level, price)}</dd></div>
    </dl>
  );
}

const sgn = (v: number | null, d = 1): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
/** 예약 슬롯 — 새 생성기(이벤트 제안)의 가족 · 검증 상태 · 점수 · 이유 3줄. 필드가 없으면 그려지지 않는다. */
function ExtrasBlock({ x }: { x: Extras }) {
  const sc = x.score;
  return (
    <div className="en-pc-x" data-testid="en-pc-x">
      {(x.family || x.verify) && <div className="en-pc-x-head">{x.family && <span className="en-chip weak">{x.family}</span>}{x.verify && <span className={`en-vf ${x.verify}`} data-testid="en-verify">{VERIFY_KO[x.verify]}</span>}{x.holdH !== null && <span className="en-note">{x.holdH}시간 보유 후 정리</span>}</div>}
      {sc && <dl className="en-pc-x-score">
        <div><dt>기대 순수익 하한</dt><dd>{sgn(sc.lo95Pct)}{sc.expNetPct !== null && <small>평균 {sgn(sc.expNetPct)}</small>}</dd></div>
        <div><dt>R:R 점수</dt><dd>{sc.rr === null ? '—' : sc.rr.toFixed(2)}</dd></div>
        <div><dt>역행폭 (80%)</dt><dd>{sc.maePctP80 === null ? '—' : `${sc.maePctP80.toFixed(1)}%`}{sc.nHist !== null && <small>과거 {sc.nHist.toLocaleString('en-US')}건</small>}</dd></div>
      </dl>}
      {x.reasons.length > 0 && <ol className="en-pc-x-why">{x.reasons.map((w, i) => <li key={i}>{w}</li>)}</ol>}
    </div>
  );
}

function PlanCard({ s, coin, minR, now }: { s: EntryScenario; coin: EntryCoin; minR: number; now: number }) {
  const p = coin.price;
  // 네 칸은 같은 행 틀(라벨 · 값 · 보조)을 쓴다 — 보조 글이 길어져도 값의 줄이 어긋나지 않는다. 진입(실제 진입)은 윗줄을 굵게(main) — 전역 `.lead`(styles.css)와 겹치던 이름을 피했다.
  const num = (label: string, v: number, sub: string, cls = '') => <div className={`en-pc-num ${cls}`}><dt>{label}</dt><dd>{px(v, p)}</dd><small>{sub}</small></div>;
  const n1 = shownNetR(s), n2 = s.t2 !== null ? netR(s.dir, s.entry, s.sl, s.t2) : null;
  const l1 = liveNetR(s, p, s.t1), l2 = s.t2 !== null ? liveNetR(s, p, s.t2) : null;
  const x = readExtras(s);
  const score = readScore(s) ?? x?.score?.rr ?? null;
  const noStop = !Number.isFinite(s.sl);
  const left = s.frozen ? expiryLeft(s.frozen.expiresAt, now) : null;
  return (
    <article className={`en-pc ${s.dir.toLowerCase()}`} data-testid={`en-plan-${s.dir.toLowerCase()}`}>
      <header className="en-pc-head">
        <span className={`en-pc-dir ${s.dir.toLowerCase()}`}>{DIR_KO[s.dir]}</span>
        <span className={`en-pc-state${s.frozen ? ` st-${s.frozen.status}` : ''}`}>{s.frozen ? STATUS_KO[s.frozen.status] : '고정 전'}</span>
        {left && <span className={`en-pc-left${left === '만료됨' ? ' late' : ''}`}>{left}</span>}
        <span className="en-pc-gate">{s.ok ? <span className="en-chip ok">1차 순 R ≥ {minR} 충족</span> : <span className="en-chip weak">1차 순 {r(n1)} {s.frozen?.audit?.pass === false ? '· 실제 진입가 기준 탈락' : '미충족'}</span>}{s.frozen?.audit?.backfill && <span className="en-chip warn" data-testid="en-pc-backfill">소급 의심</span>}{s.warn.map((w) => <span key={w} className="en-chip warn">{w}</span>)}</span>
      </header>
      <div className="en-pc-hero">
        <div className="en-pc-r" data-testid="en-pc-r"><b>{r(n1)}</b><span>1차 목표까지 순 R{n2 !== null && <> · 2차 {r(n2)}</>}{score !== null && <> · 점수 {score.toFixed(1)}</>}</span></div>
      </div>
      {x && <ExtrasBlock x={x} />}
      <Ladder l={ladder(s, p)} big />
      <dl className="en-pc-nums">
        {refilled(s) ? num('실제 진입', s.frozen!.audit!.fillPx!, `계획 ${px(s.entry, p)} · ${s.frozen!.triggerType === 'zone_touch' ? '봉 시가로 체결' : '확인한 4H 종가로 체결'}`, 'main') : num('진입', s.entry, `현재가 대비 ${pct((s.entry / p - 1) * 100, 1)}`, 'main')}
        {noStop ? <div className="en-pc-num sl"><dt>손절</dt><dd>없음</dd><small>{x?.holdH ? `${x.holdH}시간 뒤 정리` : '손절가 미지정'}</small></div> : num('손절', s.sl, pct(-(stopPct(s) ?? 0)), 'sl')}
        {num('1차 목표', s.t1, `계획 ${r(n1)}`, 'tp')}
        {s.t2 !== null ? num('2차 목표', s.t2, `계획 ${r(n2)}`, 'tp') : <div className="en-pc-num tp"><dt>2차 목표</dt><dd>—</dd><small>없음</small></div>}
      </dl>
      {Number.isFinite(p) && <div className="en-pc-live" data-testid="en-live-r">지금 현재가 {px(p)} 기준 (참고): 1차 {r(l1)}{s.t2 !== null && <> · 2차 {r(l2)}</>}</div>}
      {s.frozen && <FreezeStrip f={s.frozen} price={p} now={now} />}
    </article>
  );
}

function Plan({ coin, gate, now }: { coin: EntryCoin; gate: Gate; now: number }) {
  const { minR, entryMaxAtr } = gate;
  const b = coin.best;
  if (!b) return <p className="en-empty" data-testid="en-plan-none">{`지금 계획 없음 · ${noSetupReason(coin, minR, entryMaxAtr)}`}</p>;
  const other = coin.scenarios.filter((s) => s.dir !== b.dir);
  return (
    <div data-testid="en-plan">
      <PlanCard s={b} coin={coin} minR={minR} now={now} />
      {other.map((s) => (
        <details key={s.dir} className="sr-fold en-other" data-testid="en-plan-other">
          <summary><span className="sr-fold-title">반대 방향 {DIR_KO[s.dir]}</span><span className="sr-fold-note">1차 {r(netR(s.dir, s.entry, s.sl, s.t1))}</span></summary>
          <PlanCard s={s} coin={coin} minR={minR} now={now} />
        </details>
      ))}
    </div>
  );
}

/** 근거: 받쳐주는 것 · 걸리는 것을 먼저, 참고 수치는 아래 표로. 기술 설명(스냅샷 시각·변 당 개수 같은)은 「근거 자세히」 안으로. */
function Evidence({ groups, hasPlan, children }: { groups: { pro: EvItem[]; con: EvItem[]; ref: EvItem[] }; hasPlan: boolean; children?: ReactNode }) {
  const list = (title: string, tone: 'pro' | 'con', items: EvItem[], none: string) => (
    <section className={`en-ev-g ${tone}`} aria-label={title}>
      <h5>{title}<small>{items.length}</small></h5>
      {items.length ? <ul>{items.map((it) => <li key={it.id}><b>{it.label}</b>{it.value && <span data-testid={it.id === 'sr' ? 'en-sr' : undefined}>{it.value}</span>}{it.note && <small>{it.note}</small>}</li>)}</ul> : <p>{none}</p>}
    </section>
  );
  return (
    <div className="en-ev" data-testid="en-why">
      {hasPlan && (
        <div className="en-ev-groups">
          {list('받쳐주는 것', 'pro', groups.pro, '뚜렷하게 받쳐주는 근거는 아직 없어요')}
          {list('걸리는 것', 'con', groups.con, '눈에 띄는 약점은 없어요')}
        </div>
      )}
      <dl className="en-ev-ref" data-testid="en-ev-ref">
        {groups.ref.filter((x) => x.id !== 'sr').map((it) => <div key={it.id}><dt>{it.label}</dt><dd>{it.value}{it.note && <small>{it.note}</small>}</dd></div>)}
      </dl>
      {groups.ref.some((x) => x.id === 'sr') && <p className="en-ev-sr tr-dim" data-testid="en-sr">{groups.ref.find((x) => x.id === 'sr')!.value}</p>}
      {children}
    </div>
  );
}

function Nexus({ row, nexus, now }: { row: CoinRow | null; nexus: NexusPanel | null | undefined; now: number }) {
  if (!row) return (
    <div className="en-nx-empty">
      <p className="en-empty" data-testid="en-nexus-none">{nexus ? NO_NEXUS : 'NEXUS 상태 없음 · 서버가 패널을 보내지 않음'}</p>
      <p className="en-nx-help">{nexus ? '지금 이 코인은 NEXUS 감시에 걸린 게 없어요. 운전 추정 · 소형주 감시 · 우리 신호 중 하나라도 걸리면 시각과 함께 여기에 떠요. 참고용이라 계획 숫자에는 영향이 없어요.' : 'NEXUS 패널이 오면 이 코인의 감시 기록이 여기에 떠요. 계획 숫자는 그와 상관없이 위 그대로예요.'}</p>
    </div>
  );
  return (
    <ul className="en-nexus" data-testid="en-nexus">
      {row.signals.map((s, i) => (
        <li key={i} className={`k-${s.kind}`}>
          <div className="en-nx-line"><b>{s.label}</b><span className="tr-dim">{kstDay(s.at, now)}</span></div>
          {s.detail && <p>{s.detail}</p>}
          <div className="en-quality">{s.quality}</div>
        </li>
      ))}
      {row.smallStage && <li className="en-stage">소형주 감시 단계 <b>{row.smallStage}</b></li>}
    </ul>
  );
}

/* ───────── the view ───────── */

export function EntryView({ api = liveEntryApi, srApi = liveSrApi, nexus, now, hash }: EntryViewProps) {
  const st: EntryHashState = useMemo(() => parseEntryHash(hash) ?? { ...ENTRY_DEFAULTS, layers: [...ENTRY_DEFAULTS.layers] }, [hash]);
  const loadList = useCallback(() => api.entries(), [api]);
  const list = usePolled(loadList, ENTRY_POLL_MS);
  const rows = list.data?.data ?? [];
  // a coin from SR / NEXUS that the finder's watchlist does not carry: fetched alone, shown as one more card
  const extraSym = st.sym && list.data && !rows.some((x) => x.sym === st.sym) ? st.sym : null;
  const loadExtra = useMemo(() => (extraSym ? () => api.entries([extraSym]) : null), [api, extraSym]);
  const extra = usePolled(loadExtra, ENTRY_POLL_MS);
  const allRows = useMemo(() => (extra.data?.data.length ? [...rows, ...extra.data.data.filter((x) => !rows.some((y) => y.sym === x.sym))] : rows), [rows, extra.data]);
  const sym = pickEntrySymbol(allRows, st.sym);
  const coin = allRows.find((x) => x.sym === sym) ?? null;
  const cards = useMemo(() => entryCards(allRows, st.filter), [allRows, st.filter]);
  const { setups, rest } = useMemo(() => splitCards(cards), [cards]);
  const counts = entryCounts(allRows);
  const scan = list.data ? entryScanState(list.data, now) : null;
  const loadProps = useMemo(() => (api.proposals ? () => api.proposals!() : null), [api]);
  const props = usePolled(loadProps, ENTRY_POLL_MS);
  const loadFusion = useMemo(() => (api.fusion ? () => api.fusion!() : null), [api]);
  const fusion = usePolled(loadFusion, ENTRY_POLL_MS);
  const loadEvents = useMemo(() => (api.events ? () => api.events!() : null), [api]);
  const events = usePolled(loadEvents, ENTRY_POLL_MS);
  const loadPaper = useMemo(() => (api.paper ? () => api.paper!() : null), [api]);
  const paper = usePolled(loadPaper, ENTRY_POLL_MS);

  const loadFcv = useMemo(() => (sym ? () => api.fcv(sym, st.tf) : null), [api, sym, st.tf]);
  const fcv = usePolled(loadFcv, ENTRY_POLL_MS);
  const flowNow = useMemo(() => { const t = fcv.data ? fixFcv(fcv.data as unknown as FcvFlowFeed).table : null; return t?.flow ?? null; }, [fcv.data]);
  const wantPc = st.layers.includes('pc');
  const loadPc = useMemo(() => (sym && wantPc ? () => api.cycle(sym) : null), [api, sym, wantPc]);
  const pc = usePolled(loadPc, 0);
  const wantWv = st.layers.includes('wv');
  const loadWv = useMemo(() => (sym && wantWv ? () => api.wvp(sym) : null), [api, sym, wantWv]);
  const wv = usePolled(loadWv, 0);
  const loadSr = useMemo(() => (sym ? () => srApi.sr(srSymbolOf(sym)) : null), [srApi, sym]);
  const sr = usePolled<SrSnapshot>(loadSr, ENTRY_POLL_MS);
  const candleColors = useMemo(() => readReplayPrefs().candleColors, []);

  const bars = fcv.data?.bars ?? [];
  const lastClose = bars.length ? bars[bars.length - 1]![4] : (coin && !isEntryError(coin) ? coin.price : null);
  const lines = useMemo<ChartLine[]>(() => {
    if (!fcv.data) return [];
    const out: ChartLine[] = [];
    if (st.layers.includes('ema')) { out.push({ id: 'ema50', values: ema(fcv.data.bars.map((b) => b[4]), 50) }); out.push({ id: 'ema200', values: fcv.data.htf }); }
    if (st.layers.includes('vwma')) out.push({ id: 'vwma', values: fcv.data.vwma });
    return out;
  }, [fcv.data, st.layers]);
  const srAgeH = sr.data ? srRangesAgeHours(sr.data.ranges, srAgeHours(sr.data.ageHours, sr.data.snapshotAt, now), now) : null;
  const srFresh = !!sr.data && !srStale(srAgeH);
  const srNear = useMemo(() => (sr.data && srFresh ? nearestMaterial(mergeSameSide(sr.data.ranges), lastClose) : null), [sr.data, srFresh, lastClose]);
  const vpNear = useMemo(() => (fcv.data && lastClose !== null ? nearestVpZones(fcv.data.zones, lastClose) : null), [fcv.data, lastClose]);
  // SR + 매물대 (+ 주봉) → one merged set, ≤ 2 above and ≤ 2 below the price (the owner could not read the stacked zones)
  const bands = useMemo<ChartBand[]>(() => {
    const out: PriceBand[] = [];
    if (st.layers.includes('sr') && srNear) {
      for (const z of srNear.support) out.push({ lo: z.low, hi: z.high, kind: 'sr-support', label: `SR 지지 ${z.tier}`, title: `SR 지지 · 등급 ${z.tier} · ${z.low}–${z.high} · 스냅샷 ${fmtKstFull(sr.data?.snapshotAt)}` });
      for (const z of srNear.resistance) out.push({ lo: z.low, hi: z.high, kind: 'sr-resistance', label: `SR 저항 ${z.tier}`, title: `SR 저항 · 등급 ${z.tier} · ${z.low}–${z.high} · 스냅샷 ${fmtKstFull(sr.data?.snapshotAt)}` });
    }
    if (st.layers.includes('vp') && vpNear && fcv.data) {
      for (const z of vpNear.support) out.push({ lo: z.bot, hi: z.top, kind: z.poc ? 'poc' : 'vp-support', label: z.poc ? 'POC' : '매물대', title: `연구소 매물대 (${fcv.data.tf} ${fcv.data.params.vp_len ?? 300}봉) · ${z.bot}–${z.top}${z.poc ? ' · POC' : ''}` });
      for (const z of vpNear.resistance) out.push({ lo: z.bot, hi: z.top, kind: z.poc ? 'poc' : 'vp-resistance', label: z.poc ? 'POC' : '매물대', title: `연구소 매물대 (${fcv.data.tf} ${fcv.data.params.vp_len ?? 300}봉) · ${z.bot}–${z.top}${z.poc ? ' · POC' : ''}` });
    }
    if (wantWv && wv.data && bars.length) {
      const lo = Math.min(...bars.map((b) => b[3])), hi = Math.max(...bars.map((b) => b[2]));
      for (const b of wvBandsInRange(wv.data, lo, hi)) out.push({ lo: b.bot, hi: b.top, kind: 'wv', label: `주봉 ${b.pct.toFixed(0)}%`, title: `주봉 매물대 (일봉 730개 프로필) · ${b.bot}–${b.top} · 상위 ${b.pct.toFixed(0)}%` });
    }
    return mergeBands(out, lastClose);
  }, [st.layers, srNear, vpNear, wantWv, wv.data, bars, fcv.data, sr.data?.snapshotAt, lastClose]);
  const plan = useMemo<PlanLine[]>(() => {
    if (!st.layers.includes('plan') || !coin || isEntryError(coin) || !coin.best) return [];
    const b = coin.best, p = coin.price;
    const out: PlanLine[] = [
      { id: 'entry', kind: 'entry', price: b.entry, label: `진입 ${px(b.entry, p)}` },
      { id: 'sl', kind: 'sl', price: b.sl, label: `손절 ${px(b.sl, p)} · ${pct(-(stopPct(b) ?? 0))}` },
      { id: 't1', kind: 't1', price: b.t1, label: `1차 ${px(b.t1, p)} · ${r(netR(b.dir, b.entry, b.sl, b.t1))}` },
    ];
    if (b.t2 !== null) out.push({ id: 't2', kind: 't2', price: b.t2, label: `2차 ${px(b.t2, p)} · ${r(netR(b.dir, b.entry, b.sl, b.t2))}` });
    return out;
  }, [st.layers, coin]);

  const nexusRows = useMemo(() => (nexus ? mergeCoins(nexus) : []), [nexus]);
  const nexusRow = sym ? nexusRows.find((x) => baseSymbolOf(x.sym) === baseSymbolOf(sym)) ?? null : null;
  const link = (over: Partial<EntryHashState>) => buildEntryHash({ ...st, sym, ...over });
  const cfg = list.data?.cfg ?? {};
  const gate: Gate = { minR: typeof cfg.min_R === 'number' ? cfg.min_R : DEFAULT_MIN_R, entryMaxAtr: typeof cfg.entry_max_atr === 'number' ? cfg.entry_max_atr : 1 };
  const srView: SrView = !sym ? { state: 'loading', support: 0, resistance: 0, text: '—' }
    : sr.error ? (/구간 없음/.test(sr.error) ? { state: 'missing', support: 0, resistance: 0, text: `${srSymbolOf(sym)} 구간 없음 (스냅샷에 이 심볼 없음)` } : { state: 'error', support: 0, resistance: 0, text: saidError(sr.error) })
    : !sr.data ? { state: 'loading', support: 0, resistance: 0, text: '읽는 중…' }
    : !srFresh ? { state: 'stale', support: 0, resistance: 0, text: `스냅샷이 오래됨 (${srAgeH !== null ? srStaleLabel(srAgeH) : '시각 미상'}) · 차트·레벨에서 뺐어요` }
    : { state: 'ok', support: srNear?.support.length ?? 0, resistance: srNear?.resistance.length ?? 0, text: (srNear?.support.length ?? 0) + (srNear?.resistance.length ?? 0) === 0 ? '근처에 지지·저항 구간이 없어요' : `지지 ${srNear?.support.length ?? 0} · 저항 ${srNear?.resistance.length ?? 0}` };
  /** 기술 설명: 변 당 개수 · 구간 시각 · 스냅샷 시각 — 근거 자세히 안에서만 보인다. */
  const srDetail = srView.state === 'ok' && sr.data ? `변 당 최대 2곳 · 이 심볼 구간 ${srAgeH === null ? '시각 미상' : srAgeH < 1 ? '1시간 안' : `${Math.round(srAgeH)}시간 전`}${srAgeH !== null && srAgeH > SR_ROTATION_FRESH_H ? ' (순환 대기)' : ''} · 스냅샷 ${fmtKstFull(sr.data.snapshotAt)}` : srView.text;
  const evidence = useMemo(() => (coin && !isEntryError(coin) ? buildEvidence({ coin, s: coin.best, sr: srView, flow: flowNow === null ? null : `${FLOW_KO[flowNow] ?? '전환'}${coin.hot ? ' · 과열' : ''}`, fmt: (v) => px(v, coin.price) }) : null), [coin, srView, flowNow]);

  const opsBad = !list.data || !!scan?.down || !!list.data.egress?.some((h) => egressHostLine(h).bad);

  return (
    <section id="hub-entry" className="sec open-static tr-sec en-sec" aria-label="타점" data-testid="hub-entry" data-m={st.mobile}>
      <div className="sh">
        <span className="sec-title">타점</span>
        <span className="n tr-note">자리가 나면 값을 고정합니다 · 주문 없음{list.data?.universe ? ` · ${list.data.universe.total}종목 감시` : ''}</span>
        <span className="tr-right"><span className="hs-badge en-rec0" data-testid="en-rec0" title={NO_REC}>추천 0 · 검증을 통과한 전략 없음</span><span className="hs-badge" data-testid="en-research">{RESEARCH_WORD}</span></span>
      </div>
      <div className="b en-b">
        {loadEvents && <EventRankingPanel data={events.data} error={events.error} now={now} />}
        {loadFusion && <FusionRankingPanel data={fusion.data} error={fusion.error} />}
        {loadProps && <ProposalsPanel data={props.data} error={props.error} />}
        {loadPaper && <PaperbookCard data={paper.data} error={paper.error} />}
        <details className="sr-fold en-ops" open={opsBad || undefined} data-testid="en-ops">
          <summary><span className="sr-fold-title">계산·갱신 상태</span>{opsBad ? <span className="sr-fold-note tr-down">확인 필요</span> : <span className="sr-fold-note">정상{list.data ? ` · ${list.data.ts_kst}` : ''}</span>}</summary>
        <div className="en-state" data-testid="en-state">
          {list.data ? <><span>계산 {list.data.ts_kst}</span><span>· 60초마다 갱신</span>{scan && <span className={scan.down ? 'tr-down' : 'tr-dim'} data-testid="en-scan">· {scan.line}</span>}</> : list.error ? <span className="tr-down">타점 자료 응답 없음 · {saidError(list.error)}</span> : <span>타점 자료 읽는 중…</span>}
        </div>
        {!!list.data?.egress?.length && <div className="en-state en-egress" data-testid="en-egress" aria-label="바이낸스 공개 요청 경로">
          <span>바이낸스 경로</span>{list.data.egress.map((h) => { const l = egressHostLine(h); return <span key={h.id} className={l.bad ? 'tr-down' : 'tr-dim'} title={h.lastError ?? undefined}>· {l.text}</span>; })}
        </div>}
        </details>
        <div className="en-bar">
          <nav className="en-filters" aria-label="타점 필터">
            {FILTERS.map((f) => <a key={f.f} href={link({ filter: f.f })} className={`en-chip-link${st.filter === f.f ? ' on' : ''}`} aria-current={st.filter === f.f ? 'true' : undefined}>{f.label} <small>{counts[f.f]}</small></a>)}
          </nav>
          <nav className="en-mtabs" aria-label="목록·차트">
            <a href={link({ mobile: 'list' })} className={`en-chip-link${st.mobile === 'list' ? ' on' : ''}`}>목록</a>
            <a href={link({ mobile: 'chart' })} className={`en-chip-link${st.mobile === 'chart' ? ' on' : ''}`}>차트</a>
          </nav>
        </div>
        <div className="en-grid">
          <div className="en-list" data-testid="en-list">
            <div className="en-list-in">
            {(() => { const l = auditFailLine(setups); return l && <p className="en-audit-line" data-testid="en-audit-line">{l}</p>; })()}
            <ol className="en-cards">
              {setups.map((row) => <Card key={row.sym} row={row} on={row.sym === sym} href={link({ sym: row.sym })} gate={gate} now={now} />)}
              {list.data && setups.length === 0 && <li className="en-empty">{scan?.empty}</li>}
              {!list.data && !list.error && <li className="en-empty">읽는 중…</li>}
            </ol>
            {rest.length > 0 && (
              <details className="sr-fold en-fold" data-testid="en-fold" open={rest.some((row) => row.sym === sym)}>
                <summary><span className="sr-fold-title">계획 없음·오류 {rest.length}</span></summary>
                <ol className="en-cards">{rest.map((row) => <Card key={row.sym} row={row} on={row.sym === sym} href={link({ sym: row.sym })} gate={gate} now={now} />)}</ol>
              </details>
            )}
            </div>
          </div>
          <div className="en-right">
            {coin && !isEntryError(coin) && (
              <div className="en-cap">
                <b className="en-sym">{coin.sym}</b>
                <span className="en-num">{px(coin.price)}</span>
                <span className={coin.ch24 !== null && coin.ch24 < 0 ? 'neg' : 'pos'}>{pct(coin.ch24)} 24h</span>
                <span className="tr-dim">ATR {pct(coin.atr_pct, 1)} · RSI 4h {coin.rsi4h?.toFixed(0) ?? '—'} / 1h {coin.rsi1h?.toFixed(0) ?? '—'} · 펀딩 {coin.funding === null ? '—' : `${coin.funding.toFixed(4)}%`} · OI 24h {pct(coin.oi_chg_24h, 1)}</span>
                <span className="en-cap-end">
                  <nav className="en-tf" aria-label="봉 간격">{(['1h', '4h'] as EntryTf[]).map((tf) => <a key={tf} href={link({ tf })} className={`en-chip-link${st.tf === tf ? ' on' : ''}`} aria-current={st.tf === tf ? 'true' : undefined}>{tf.toUpperCase()}</a>)}</nav>
                  <a className="en-ext" href={`/lab/entry?sym=${encodeURIComponent(coin.sym)}`} target="_blank" rel="noopener noreferrer" title="연구소의 원래 타점 페이지 (새 창)">원본 ↗</a>
                </span>
              </div>
            )}
            {coin && !isEntryError(coin) && (
              <div className="en-sel en-plan-sec" data-testid="en-sel">
                <h4>계획</h4>
                <Plan coin={coin} gate={gate} now={now} />
              </div>
            )}
            <nav className="en-layers" aria-label="차트 레이어" data-testid="en-layers">
              {ENTRY_LAYERS.map((l) => <a key={l} href={buildEntryHash({ ...withLayer(st, l), sym })} className={`en-chip-link${st.layers.includes(l) ? ' on' : ''}`} aria-pressed={st.layers.includes(l) ? 'true' : 'false'} data-layer={l}>{LAYER_KO[l]}</a>)}
            </nav>
            <div className="en-chart-wrap">
              {bars.length > 0 && fcv.data ? <EntryChart bars={bars} forming={fcv.data.forming} lines={lines} bands={bands} plan={plan} cycle={wantPc ? pc.data?.cycle?.levels : undefined} candleColors={candleColors} /> : <div className="sr-chart-wait" role="status">{fcv.error ? `차트 자료 응답 없음 · ${saidError(fcv.error)}` : sym ? '차트 준비 중…' : '코인을 고르면 차트가 뜹니다'}</div>}
            </div>
            {coin && !isEntryError(coin) && (
              <div className="en-sel en-ctx">
                {evidence && (
                  <>
                    <h4>근거</h4>
                    <Evidence groups={evidence} hasPlan={!!coin.best}>
                      <details className="sr-fold en-why-more" data-testid="en-why-more">
                        <summary><span className="sr-fold-title">근거 자세히</span></summary>
                        <dl className="en-evi" data-testid="en-evi">
                          <div><dt>지지·저항 레벨</dt><dd>지지 {coin.sup.map((v) => px(v, coin.price)).join(' / ') || '—'} · 저항 {coin.res.map((v) => px(v, coin.price)).join(' / ') || '—'}</dd></div>
                          <div><dt>추세·과열</dt><dd>{TREND_KO[coin.trend] ?? coin.trend ?? '—'} · RSI 4h {coin.rsi4h?.toFixed(0) ?? '—'} · 1h {coin.rsi1h?.toFixed(0) ?? '—'}</dd></div>
                          <div><dt>SR 스냅샷</dt><dd>{srDetail}</dd></div>
                          {wantPc && <div><dt>이전 사이클</dt><dd data-testid="en-cycle">{pc.data?.cycle ? `${kst(pc.data.cycle.from).slice(0, 5)}~${kst(pc.data.cycle.to).slice(0, 5)} · 고점 ${px(pc.data.cycle.topPrice)} · POC ${px(pc.data.cycle.poc)} · VAH ${px(pc.data.cycle.vah)} · VAL ${px(pc.data.cycle.val)}` : pc.data?.reason ?? pc.error ?? '읽는 중…'}</dd></div>}
                        </dl>
                      </details>
                    </Evidence>
                  </>
                )}
                <details className="sr-fold en-nx" data-testid="en-nx">
                  <summary><span className="sr-fold-title">NEXUS 맥락</span><span className="sr-fold-note" data-testid="en-nx-digest">{nexusRow ? nexusDigest(nexusRow.signals) : nexus ? NO_NEXUS : '상태 없음'}</span></summary>
                  <Nexus row={nexusRow} nexus={nexus} now={now} />
                </details>
                <details className="sr-fold en-notes" data-testid="en-notes">
                  <summary><span className="sr-fold-title">연구 노트 · 계산 규칙 · 증거 공백</span><span className="sr-fold-note">계산 규칙과 값 고정 방식</span></summary>
                  <div>
                    <ul className="en-rules">
                      <li>레벨: 4h 완성봉 {String(cfg.bars ?? 300)}개 매물대({String(cfg.rows ?? 40)}행) 의 HVN(≥{String(cfg.hvn_min ?? 0.2)}×POC)·POC·VAH·VAL + 스윙 고저(±{String(cfg.swing_k ?? 6)}봉) → 현재가 ±{String(cfg.near_excl_atr ?? 0.3)} ATR 안 제외, 변 당 2개(간격 ≥{String(cfg.min_gap_atr ?? 0.7)} ATR).</li>
                      <li>계획: 가장 가까운 레벨이 {String(cfg.entry_max_atr ?? 1)} ATR 안이면 진입 = 그 레벨, 손절 = 진입 − 1.0 ATR (숏은 +), 목표 = 반대편 레벨 1·2. R = 목표 거리 ÷ 손절 거리. 조건 충족 = 1차 목표 순 R(비용 후) ≥ {String(cfg.min_R ?? 2)} — 카드에 보이는 그 숫자.</li>
                      <li>경고: RSI(4h) ≥ {String(cfg.rsi_hot ?? 80)} 과열 · ≥ {String(cfg.rsi_warn ?? 70)} 주의 · 4h EMA{String(cfg.ema_trend ?? 50)} 역행 · 과매도. 경고 1개당 R에서 1.0 을 빼고 방향을 고른다.</li>
                      <li>선행 정보: 4h 는 진행 중 봉을 뺀다(선행 없음). 단, 현재가·RSI 1h 는 진행 중 1h 봉을 포함하고, 스윙 확인은 {String(cfg.swing_k ?? 6)}봉 늦다. 캐시 {String(cfg.cache_sec ?? 60)}초.</li>
                      <li>비용: 화면의 R = {COST_NOTE}.</li>
                      <li>재확인(11-15): 지정가형은 카드가 생긴 뒤 열린 5분봉에서만 체결로 봅니다 · 종가형(회복·이탈)은 조건을 확인한 4H 봉의 종가로 들어가고, 그 값으로 순 R을 다시 계산해 2 미만이면 탈락 · 이전 기록에서 생기기 전 가격으로 체결된 지정가 카드는 「소급 의심」 표시. 저장된 기록은 고치지 않습니다.</li>
                      <li>고정: 자리가 처음 조건을 넘긴 순간 심볼·방향·구간별로 값을 고정한다(4H 기준, 신호봉 뒤 6봉 유효). 값은 진입·무효·만료 때만 바뀐다. 현재가 기준 R은 참고용이고 계획 R과 다르다.</li>
                      <li>증거: 연구소 자체 백테스트 우위 미입증(17코인 −0.08R · 신규 20종목 −0.17R, 원본 페이지 설명) · 전진 기록 요약 파일은 2026-11-05 13:01 KST에서 멈춤(종결 1건 −1.01R), 원시 기록은 2026-11-09 05:01 KST까지 종결 25건 평균 −0.45R(사전등록 최소 100건 미달 · 펀딩 미반영). 표본·독립 OOS·비용 모델이 증거 등록부에 없어 추천 0.</li>
                      <li>다음 단계: 실거래 체결·연구 신호·페이퍼를 한 모양의 결정 이벤트로 기록하고 시점 고정 피처·비용 후 전방 결과로 평가하는 루프. 이 화면에는 아직 그 데이터가 없다.</li>
                      <li>이전 사이클 매물대 = 4h 공개 klines 로 찾은 직전 펌프-고점 구간의 프로필(POC·VAH·VAL·HVN) · 표시 전용 · 하루 캐시.</li>
                      <li>SR 핵심 = MSG SR 스냅샷(트레이딩룸 봇 VPVR MTF) · 24h 넘으면 제외. 매물대 = 연구소 매물대(차트 주기 300봉). 주봉 매물대 = 일봉 730개 프로필(선택 레이어).</li>
                    </ul>
                    <p className="tr-dim">원본: <a href={`/lab/entry?sym=${encodeURIComponent(coin.sym)}`} target="_blank" rel="noopener noreferrer">연구소 타점 페이지 ↗</a> · <a href="#lab=entry">연구소 화면으로 보기</a> · 연구소 보고서 본문은 이 화면에 싣지 않음.</p>
                  </div>
                </details>
              </div>
            )}
            {coin && isEntryError(coin) && <div className="tr-down" role="status"><b>{coin.sym} 계산 실패</b><span className="tr-dim"> · {saidError(coin.error)}</span></div>}
          </div>
        </div>
      </div>
    </section>
  );
}
