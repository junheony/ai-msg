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
import { useCallback, useMemo } from 'react';
import type { NexusPanel } from '../../../shared/hub-types';
import type { SrSnapshot } from '../../../shared/sr-types';
import { mergeCoins, type CoinRow } from '../NexusCoins';
import { kstDay } from '../nexusFmt';
import { saidError } from '../plain';
import { readReplayPrefs } from '../replay/history';
import { precisionOf } from '../replay/ReplayChart';
import { liveSrApi, type SrApi } from '../sr/api';
import { mergeSameSide, nearestMaterial, srAgeHours, srStale, srStaleLabel } from '../sr/srLevels';
import { NO_REC } from '../TradingLab';
import { fmtKstFull } from '../time';
import { liveEntryApi, ENTRY_POLL_MS, type EntryApi } from './api';
import { EntryChart, type ChartLine, type PlanLine } from './EntryChart';
import {
  atrDist, baseSymbolOf, bestNetR, buildEntryHash, COST_NOTE, ema, entryCards, entryCounts, ENTRY_DEFAULTS, ENTRY_LAYERS, grossR, isEntryError, LAYER_KO, nearestVpZones, netR, parseEntryHash,
  pickEntrySymbol, riskPct, srSymbolOf, withLayer, wvBandsInRange, type EntryCoin, type EntryFilter, type EntryHashState, type EntryRow, type EntryScenario, type EntryTf, type PriceBand,
} from './entryModel';
import { usePolled } from './usePolled';
import './entry.css';

export interface EntryViewProps { api?: EntryApi; srApi?: SrApi; /** The NEXUS first-screen panel when the hub status carries it; null = NEXUS down or old server. */ nexus?: NexusPanel | null; now: number; hash: string }

export const RESEARCH_WORD = '미검증 · 연구용';
export const NO_NEXUS = 'NEXUS 관측 없음';
const DIR_KO = { LONG: '롱', SHORT: '숏' } as const;
const FILTERS: { f: EntryFilter; label: string }[] = [{ f: 'all', label: '전체' }, { f: 'ok', label: '조건 충족' }, { f: 'long', label: '롱' }, { f: 'short', label: '숏' }];
const TREND_KO: Record<string, string> = { up: '상승 (4h EMA50 위)', down: '하락 (4h EMA50 아래)', flat: '횡보' };

const px = (v: number | null | undefined, ref?: number): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: precisionOf(ref ?? v), maximumFractionDigits: precisionOf(ref ?? v) }));
const r = (v: number | null): string => (v === null ? '—' : `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(2)}R`);
const pct = (v: number | null | undefined, d = 2): string => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
const atrs = (v: number | null): string => (v === null ? '' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} ATR`);

/* ───────── pieces ───────── */

function Card({ row, on, href }: { row: EntryRow; on: boolean; href: string }) {
  if (isEntryError(row)) return <li className="en-card err" data-testid={`en-card-${row.sym}`}><a href={href} className={on ? 'on' : ''} aria-current={on ? 'true' : undefined}><b className="en-sym">{row.sym}</b> <span className="en-note">오류 · {saidError(row.error)}</span></a></li>;
  const b = row.best;
  const net = bestNetR(row);
  return (
    <li className={`en-card${b ? (b.ok ? ' ok' : ' weak') : ' none'}`} data-testid={`en-card-${row.sym}`}>
      <a href={href} className={on ? 'on' : ''} aria-current={on ? 'true' : undefined}>
        <div className="en-card-top">
          <b className="en-sym">{row.sym}</b>
          {b && <span className={`en-dir ${b.dir.toLowerCase()}`}>{DIR_KO[b.dir]}</span>}
          <span className="en-px">{px(row.price)} <span className={row.ch24 !== null && row.ch24 < 0 ? 'neg' : 'pos'}>{pct(row.ch24)}</span></span>
          {b ? <span className="en-r" title={`비용 후 R (1차 목표) · 비용 전 ${r(b.R1)} · ${COST_NOTE}`}>{r(net)}<small>비용 후</small></span> : <span className="en-note">{row.no_setup ? '자리 없음 (1 ATR 안에 레벨 없음)' : '계획 없음'}</span>}
        </div>
        {b && (
          <div className="en-card-nums">
            <span>진입 <b>{px(b.entry, row.price)}</b></span><span>손절 <b>{px(b.sl, row.price)}</b> <small>{pct(-(riskPct(b.entry, b.sl) ?? 0))}</small></span><span>1차 <b>{px(b.t1, row.price)}</b></span>{b.t2 !== null && <span>2차 <b>{px(b.t2, row.price)}</b></span>}
          </div>
        )}
        <div className="en-card-meta">
          <span>ATR {pct(row.atr_pct, 1)}</span><span>RSI 4h {row.rsi4h?.toFixed(0) ?? '—'}</span>
          {b && !b.ok && <span className="en-chip weak">R {b.Rbest.toFixed(1)} · 조건 미충족</span>}
          {b?.warn.map((w) => <span key={w} className="en-chip warn">{w}</span>)}
        </div>
      </a>
    </li>
  );
}

function Plan({ coin }: { coin: EntryCoin }) {
  const b = coin.best;
  if (!b) return <p className="en-empty" data-testid="en-plan-none">{coin.no_setup ? '이 코인에는 지금 자리가 없음 · 현재가 1 ATR 안에 매물대·스윙 레벨이 없음' : '계획 없음'}</p>;
  const row = (s: EntryScenario) => {
    const n1 = netR(s.dir, s.entry, s.sl, s.t1), n2 = s.t2 !== null ? netR(s.dir, s.entry, s.sl, s.t2) : null;
    return (
      <tr key={s.dir} className={s === b ? 'best' : ''} data-testid={`en-plan-${s.dir.toLowerCase()}`}>
        <th scope="row">{DIR_KO[s.dir]}{s === b && <small> 선택</small>}</th>
        <td>{px(s.entry, coin.price)} <small>{atrs(atrDist(s.entry, coin.price, coin.atr))}</small></td>
        <td>{px(s.sl, coin.price)} <small>{pct(-(riskPct(s.entry, s.sl) ?? 0))}</small></td>
        <td>{px(s.t1, coin.price)} <small>{r(grossR(s.dir, s.entry, s.sl, s.t1))} → <b>{r(n1)}</b></small></td>
        <td>{s.t2 !== null ? <>{px(s.t2, coin.price)} <small>{r(grossR(s.dir, s.entry, s.sl, s.t2))} → <b>{r(n2)}</b></small></> : '—'}</td>
        <td>{s.ok ? <span className="en-chip ok">R ≥ 2</span> : <span className="en-chip weak">R {s.Rbest.toFixed(1)} 미충족</span>}{s.warn.map((w) => <span key={w} className="en-chip warn">{w}</span>)}</td>
      </tr>
    );
  };
  return (
    <table className="en-plan" data-testid="en-plan">
      <thead><tr><th>방향</th><th>진입</th><th>손절</th><th>1차 목표 <small>R 비용 전 → 후</small></th><th>2차 목표</th><th>판정</th></tr></thead>
      <tbody>{coin.scenarios.map(row)}</tbody>
    </table>
  );
}

function Nexus({ row, nexus, now }: { row: CoinRow | null; nexus: NexusPanel | null | undefined; now: number }) {
  if (!row) return <p className="en-empty" data-testid="en-nexus-none">{nexus ? NO_NEXUS : 'NEXUS 상태 없음 · 서버가 패널을 보내지 않음'}</p>;
  return (
    <ul className="en-nexus" data-testid="en-nexus">
      {row.signals.map((s, i) => (
        <li key={i} className={`k-${s.kind}`}>
          <b>{s.label}</b>{s.detail && <span> · {s.detail}</span>}<span className="tr-dim"> · {kstDay(s.at, now)}</span>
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
  const counts = entryCounts(allRows);

  const loadFcv = useMemo(() => (sym ? () => api.fcv(sym, st.tf) : null), [api, sym, st.tf]);
  const fcv = usePolled(loadFcv, ENTRY_POLL_MS);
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
  const srAgeH = sr.data ? srAgeHours(sr.data.ageHours, sr.data.snapshotAt, now) : null;
  const srFresh = !!sr.data && !srStale(srAgeH);
  const srNear = useMemo(() => (sr.data && srFresh ? nearestMaterial(mergeSameSide(sr.data.ranges), lastClose) : null), [sr.data, srFresh, lastClose]);
  const vpNear = useMemo(() => (fcv.data && lastClose !== null ? nearestVpZones(fcv.data.zones, lastClose) : null), [fcv.data, lastClose]);
  const bands = useMemo<PriceBand[]>(() => {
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
    return out;
  }, [st.layers, srNear, vpNear, wantWv, wv.data, bars, fcv.data, sr.data?.snapshotAt]);
  const plan = useMemo<PlanLine[]>(() => {
    if (!st.layers.includes('plan') || !coin || isEntryError(coin) || !coin.best) return [];
    const b = coin.best, p = coin.price;
    const out: PlanLine[] = [
      { id: 'entry', kind: 'entry', price: b.entry, label: `진입 ${px(b.entry, p)}` },
      { id: 'sl', kind: 'sl', price: b.sl, label: `손절 ${px(b.sl, p)} · ${pct(-(riskPct(b.entry, b.sl) ?? 0))}` },
      { id: 't1', kind: 't1', price: b.t1, label: `1차 ${px(b.t1, p)} · ${r(netR(b.dir, b.entry, b.sl, b.t1))}` },
    ];
    if (b.t2 !== null) out.push({ id: 't2', kind: 't2', price: b.t2, label: `2차 ${px(b.t2, p)} · ${r(netR(b.dir, b.entry, b.sl, b.t2))}` });
    return out;
  }, [st.layers, coin]);

  const nexusRows = useMemo(() => (nexus ? mergeCoins(nexus) : []), [nexus]);
  const nexusRow = sym ? nexusRows.find((x) => baseSymbolOf(x.sym) === baseSymbolOf(sym)) ?? null : null;
  const link = (over: Partial<EntryHashState>) => buildEntryHash({ ...st, sym, ...over });
  const cfg = list.data?.cfg ?? {};
  const srLine = !sym ? null : sr.error ? `SR 핵심: ${/구간 없음/.test(sr.error) ? `${srSymbolOf(sym)} 구간 없음 (스냅샷에 이 심볼 없음)` : saidError(sr.error)}`
    : !sr.data ? 'SR 핵심: 읽는 중…'
    : !srFresh ? `SR 핵심: 스냅샷 ${srAgeH !== null ? srStaleLabel(srAgeH) : '시각 미상'} · 오래됨 → 차트·레벨에서 제외`
    : `SR 핵심: 지지 ${srNear?.support.length ?? 0} · 저항 ${srNear?.resistance.length ?? 0} (변 당 최대 2) · 스냅샷 ${fmtKstFull(sr.data.snapshotAt)}`;

  return (
    <section id="hub-entry" className="sec open-static tr-sec en-sec" aria-label="타점" data-testid="hub-entry" data-m={st.mobile}>
      <div className="sh">
        <span className="sec-title">타점</span>
        <span className="n tr-note">연구소 entry_finder 계산 · 4h 매물대·스윙 레벨 · R = 목표 거리 ÷ 손절 거리 · {RESEARCH_WORD} · 주문 없음</span>
        <span className="tr-right"><span className="hs-badge en-rec0" data-testid="en-rec0" title={NO_REC}>추천 0 · 증거 등록부에 수락된 전략 없음</span><span className="hs-badge" data-testid="en-research">{RESEARCH_WORD}</span></span>
      </div>
      <div className="b en-b">
        <div className="en-state" data-testid="en-state">
          {list.data ? <><span>계산 {list.data.ts_kst}</span><span>· 60초마다 갱신</span><span>· 비용 모델: {COST_NOTE}</span></> : list.error ? <span className="tr-down">타점 자료 응답 없음 · {saidError(list.error)}</span> : <span>타점 자료 읽는 중…</span>}
        </div>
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
          <ol className="en-list" data-testid="en-list">
            {cards.map((row) => <Card key={row.sym} row={row} on={row.sym === sym} href={link({ sym: row.sym })} />)}
            {list.data && cards.length === 0 && <li className="en-empty">이 필터에 해당하는 코인 없음</li>}
            {!list.data && !list.error && <li className="en-empty">읽는 중…</li>}
          </ol>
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
            <nav className="en-layers" aria-label="차트 레이어" data-testid="en-layers">
              {ENTRY_LAYERS.map((l) => <a key={l} href={buildEntryHash({ ...withLayer(st, l), sym })} className={`en-chip-link${st.layers.includes(l) ? ' on' : ''}`} aria-pressed={st.layers.includes(l) ? 'true' : 'false'} data-layer={l}>{LAYER_KO[l]}</a>)}
            </nav>
            <div className="en-chart-wrap">
              {bars.length > 0 && fcv.data ? <EntryChart bars={bars} forming={fcv.data.forming} lines={lines} bands={bands} plan={plan} candleColors={candleColors} /> : <div className="sr-chart-wait" role="status">{fcv.error ? `차트 자료 응답 없음 · ${saidError(fcv.error)}` : sym ? '차트 준비 중…' : '코인을 고르면 차트가 뜹니다'}</div>}
              {fcv.data && <div className="en-chart-foot tr-dim">{fcv.data.tf.toUpperCase()} {fcv.data.bars.length}봉 · 마지막 봉 {fcv.data.forming ? '진행 중' : '완성'} · EMA200 = 차트 TF 이평 (연구소 계산) · 휠/핀치 확대 · 드래그 이동 · 축 더블클릭 초기화</div>}
            </div>
            {coin && !isEntryError(coin) && (
              <div className="en-sel" data-testid="en-sel">
                <h4>계획 <small>{RESEARCH_WORD} · 비용 후 R 은 1차·2차 목표 각각</small></h4>
                <Plan coin={coin} />
                <h4>근거</h4>
                <dl className="en-evi" data-testid="en-evi">
                  <div><dt>SR 핵심</dt><dd data-testid="en-sr">{srLine?.replace(/^SR 핵심: /, '')}</dd></div>
                  <div><dt>매물대 (연구소 4h)</dt><dd>POC {px(coin.poc, coin.price)} · VAH {px(coin.vah, coin.price)} · VAL {px(coin.val, coin.price)} · 지지 레벨 {coin.sup.map((v) => px(v, coin.price)).join(' / ') || '—'} · 저항 레벨 {coin.res.map((v) => px(v, coin.price)).join(' / ') || '—'}</dd></div>
                  <div><dt>추세·과열</dt><dd>{TREND_KO[coin.trend] ?? coin.trend ?? '—'} · RSI 4h {coin.rsi4h?.toFixed(0) ?? '—'} · 1h {coin.rsi1h?.toFixed(0) ?? '—'}{coin.hot ? ' · 과열' : ''}</dd></div>
                  <div><dt>파생</dt><dd>펀딩 {coin.funding === null ? '미보고' : `${coin.funding.toFixed(4)}%`} · OI 24h {pct(coin.oi_chg_24h, 1)}</dd></div>
                </dl>
                <h4>NEXUS 맥락 <small>크라임 추정·소형주·우리 신호 · 입증 아님</small></h4>
                <Nexus row={nexusRow} nexus={nexus} now={now} />
                <details className="sr-fold en-notes" data-testid="en-notes">
                  <summary><span className="sr-fold-title">연구 노트 · 계산 규칙 · 증거 공백</span><span className="sr-fold-note">entry_finder 규칙 그대로 · 바꾼 것 없음</span></summary>
                  <div>
                    <ul className="en-rules">
                      <li>레벨: 4h 완성봉 {String(cfg.bars ?? 300)}개 매물대({String(cfg.rows ?? 40)}행) 의 HVN(≥{String(cfg.hvn_min ?? 0.2)}×POC)·POC·VAH·VAL + 스윙 고저(±{String(cfg.swing_k ?? 6)}봉) → 현재가 ±{String(cfg.near_excl_atr ?? 0.3)} ATR 안 제외, 변 당 2개(간격 ≥{String(cfg.min_gap_atr ?? 0.7)} ATR).</li>
                      <li>계획: 가장 가까운 레벨이 {String(cfg.entry_max_atr ?? 1)} ATR 안이면 진입 = 그 레벨, 손절 = 진입 − 1.0~1.5 ATR(여유 {String(cfg.sl_buf_atr ?? 0.3)} ATR), 목표 = 반대편 레벨 1·2. R = 목표 거리 ÷ 손절 거리. 조건 충족 = R ≥ {String(cfg.min_R ?? 2)}.</li>
                      <li>경고: RSI(4h) ≥ {String(cfg.rsi_hot ?? 80)} 과열 · ≥ {String(cfg.rsi_warn ?? 70)} 주의 · 4h EMA{String(cfg.ema_trend ?? 50)} 역행 · 과매도. 경고 1개당 R에서 1.0 을 빼고 방향을 고른다.</li>
                      <li>선행 정보: 4h 는 진행 중 봉을 뺀다(선행 없음). 단, 현재가·RSI 1h 는 진행 중 1h 봉을 포함하고, 스윙 확인은 {String(cfg.swing_k ?? 6)}봉 늦다. 캐시 {String(cfg.cache_sec ?? 60)}초.</li>
                      <li>비용: 화면의 비용 후 R = {COST_NOTE}. 원본 R 은 비용 전.</li>
                      <li>증거: 연구소 자체 백테스트 우위 미입증(17코인 −0.08R · 신규 20종목 −0.17R, 원본 페이지 설명) · 전진 기록(entry_fwd) 요약 파일은 2026-11-05 13:01 KST에서 멈춤(종결 1건 −1.01R), 원시 기록은 2026-11-09 05:01 KST까지 종결 25건 평균 −0.45R(사전등록 최소 100건 미달 · 펀딩 미반영). 표본·독립 OOS·비용 모델이 증거 등록부에 없어 추천 0.</li>
                      <li>다음 단계: 실거래 체결·연구 신호·페이퍼를 한 모양의 결정 이벤트로 기록하고 시점 고정 피처·비용 후 전방 결과로 평가하는 루프(docs/trading-loop-spec.md). 이 화면에는 아직 그 데이터가 없다.</li>
                      <li>SR 핵심 = MSG SR 스냅샷(트레이딩룸 봇 VPVR MTF) · 24h 넘으면 제외. 매물대 = 연구소 fcv(차트 TF 300봉). 주봉 매물대 = 일봉 730개 프로필(선택 레이어).</li>
                    </ul>
                    <p className="tr-dim">원본: <a href={`/lab/entry?sym=${encodeURIComponent(coin.sym)}`} target="_blank" rel="noopener noreferrer">연구소 타점 페이지 ↗</a> · <a href="#lab=entry">연구소 화면으로 보기</a> · 연구소 보고서 본문(entry_score REPORT 등)은 이 화면에 싣지 않음.</p>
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
