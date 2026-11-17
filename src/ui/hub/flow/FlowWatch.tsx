/**
 * 실시간 플로우 감시 — per symbol: live price, taker buy / sell / net over 1m · 5m · 1h, open interest and its change,
 * funding, ±1/2/5 % book depth, the owner's alert levels, the event feed and a one-hour sparkline. The numbers come from
 * MSG's own server (`/api/hub/flow`, public Binance streams through the egress pool); this page only draws them. The one
 * thing it can change is the watch list: symbols, levels and the 5분 순매수 threshold (saved server-side, POST + CSRF).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FLOW_MAX_SYMBOLS, type FlowConfig, type FlowSnapshot, type FlowSweepStep, type FlowSymbolCfg, type FlowSymbolView } from '../../../shared/flow-types';
import { readReplayPrefs } from '../replay/history';
import { FLOW_POLL_MS, liveFlowApi, type FlowApi } from './api';
import { age, buyShare, dedupRepeats, eventKey, clock, depthScale, DISTRIBUTION_LABEL, DISTRIBUTION_TONE, EVENT_LABEL, eventText, eventTone, evictCandidate, fundingNote, imbalance, levelRows, minutesText, partText, sweepCostText, levelsText, OI_KIND_LABEL, OI_KIND_TONE, parseAmount, parseLevels, pct, price, qty, searchUniverse, SPOT_FLAG_LABEL, SPOT_FLAG_TONE, tone, until, usd, usdt, WALL_STATE_LABEL, wallEventText, wallSideLabel } from './flowModel';
import { mmEdgeItems, pushSkew, type MmEdgeItem, type SkewPoint } from './mmEdge';
import { buildVerdict, edgeItems, freshKeys, levelText, WIN_KO, type EdgeItem, type LevelRef } from './flowVerdict';
import { FlowRail } from './FlowRail';
import { ProposalCards } from './ProposalCards';
import { readTf, saveTf, TargetChart, TFS, type Tf } from './TargetChart';
import '../trading-tokens.css';
import './flow.css';

/** A one-line horizontal scroller; `data-l` / `data-r` say which side still has more, and flow.css fades that side (24px). */
function Scroller({ className, children, ...rest }: { className: string; children: React.ReactNode; role?: string; 'aria-label'?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ l: false, r: false });
  const read = useCallback(() => {
    const e = ref.current; if (!e) return;
    const l = e.scrollLeft > 1, r = e.scrollLeft + e.clientWidth < e.scrollWidth - 1;
    setEdge((o) => (o.l === l && o.r === r ? o : { l, r }));
  }, []);
  useEffect(() => {
    read();
    const e = ref.current;
    if (!e || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read); ro.observe(e);
    return () => ro.disconnect();
  }, [read, children]);
  return <div ref={ref} className={`fw-scroll ${className}`} data-l={edge.l || undefined} data-r={edge.r || undefined} onScroll={read} {...rest}>{children}</div>;
}

const FEED_LABEL: Record<FlowSymbolView['feed'], string> = { ws: '실시간', poll: '폴링', connecting: '연결 중', down: '끊김' };

/** The snapshot, re-read every FLOW_POLL_MS; the last good one stays on screen while a read fails. */
function useFlow(api: FlowApi): { snap: FlowSnapshot | null; error: string | null; refresh: () => void } {
  const [snap, setSnap] = useState<FlowSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kick = useRef<() => void>(() => undefined);
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout>;
    const pull = async () => {
      clearTimeout(timer);
      try { const s = await api.snapshot(); if (alive) { setSnap(s); setError(null); } }
      catch (e: unknown) { if (alive) setError(e instanceof Error ? e.message : String(e)); }
      finally { if (alive) timer = setTimeout(() => { void pull(); }, FLOW_POLL_MS); }
    };
    kick.current = () => { void pull(); };
    void pull();
    return () => { alive = false; clearTimeout(timer); };
  }, [api]);
  return { snap, error, refresh: useCallback(() => kick.current(), []) };
}

function FlowCard({ label, w }: { label: string; w: { buy: number; sell: number; net: number } | null }) {
  const share = w ? buyShare(w.buy, w.sell) : 0.5;
  return (
    <div className="fw-card" data-testid={`fw-net-${label}`}>
      <span className="k">{label} 순매수</span>
      <b className={`big ${tone(w?.net)}`}>{usdt(w?.net, true)}</b>
      <span className="fw-bar" aria-hidden="true"><i style={{ width: `${(share * 100).toFixed(1)}%` }} /></span>
      <span className="sub"><em className="pos">매수 {usdt(w?.buy)}</em><em className="neg">매도 {usdt(w?.sell)}</em></span>
    </div>
  );
}

function Depth({ v }: { v: FlowSymbolView }) {
  if (!v.depth) return <div className="fw-none">호가창을 불러오는 중</div>;
  const scale = depthScale(v.depth);
  return (
    <div className="fw-depth" role="table" aria-label="호가창 깊이">
      <div className="row head" role="row"><span role="columnheader">매수 (USDT)</span><span role="columnheader">구간</span><span role="columnheader">매도 (USDT)</span></div>
      {v.depth.map((b) => (
        <div className="row" role="row" key={b.pct} data-testid={`fw-depth-${b.pct * 100}`}>
          <span className="side bid" role="cell"><i style={{ width: `${(b.bid / scale) * 100}%` }} /><b>{b.truncated ? '≥ ' : ''}{usdt(b.bid)}</b></span>
          <span className="band" role="cell">±{b.pct * 100}%</span>
          <span className="side ask" role="cell"><i style={{ width: `${(b.ask / scale) * 100}%` }} /><b>{b.truncated ? '≥ ' : ''}{usdt(b.ask)}</b></span>
        </div>
      ))}
    </div>
  );
}

function Settings({ cfg, onSave, onClose }: { cfg: FlowSymbolCfg; onSave: (c: FlowSymbolCfg) => Promise<void>; onClose: () => void }) {
  const [up, setUp] = useState(levelsText(cfg.up)), [down, setDown] = useState(levelsText(cfg.down)), [th, setTh] = useState(String(cfg.flowThreshold));
  const [entry, setEntry] = useState(cfg.entry === undefined ? '' : String(cfg.entry)), [stop, setStop] = useState(cfg.stop === undefined ? '' : String(cfg.stop));
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = parseLevels(up), d = parseLevels(down), t = parseAmount(th);
    if (!u) return setErr('위 레벨은 숫자를 쉼표로 나눠 적어 주세요');
    if (!d) return setErr('아래 레벨은 숫자를 쉼표로 나눠 적어 주세요');
    if (t === null) return setErr('알림 기준은 숫자예요 (예: 1000000 또는 1m)');
    const en = entry.trim() === '' ? null : parseAmount(entry), st = stop.trim() === '' ? null : parseAmount(stop);
    if (entry.trim() !== '' && en === null) return setErr('진입가는 숫자예요');
    if (stop.trim() !== '' && st === null) return setErr('손절가는 숫자예요');
    if ((en === null) !== (st === null)) return setErr('진입가와 손절가는 같이 적어 주세요 (비우면 R 목표를 안 그려요)');
    if (en !== null && en === st) return setErr('진입가와 손절가가 같아요');
    setBusy(true); setErr(null);
    const { entry: _e, stop: _s, ...base } = cfg; void _e; void _s;
    try { await onSave({ ...base, up: u, down: d, flowThreshold: t, ...(en !== null && st !== null ? { entry: en, stop: st } : {}) }); onClose(); }
    catch (x: unknown) { setErr(x instanceof Error ? x.message : String(x)); }
    finally { setBusy(false); }
  };
  return (
    <form className="fw-set" onSubmit={(e) => { void submit(e); }} aria-label={`${cfg.symbol} 알림 설정`}>
      <label><span>위 레벨 (돌파)</span><input value={up} onChange={(e) => setUp(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
      <label><span>아래 레벨 (이탈)</span><input value={down} onChange={(e) => setDown(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
      <label><span>플로우 알림 · |5분 순매수| ≥ (USDT)</span><input value={th} onChange={(e) => setTh(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
      <label><span>진입가 (R 목표용 · 선택)</span><input value={entry} onChange={(e) => setEntry(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
      <label><span>손절가 (R 목표용 · 선택)</span><input value={stop} onChange={(e) => setStop(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
      <div className="act"><button type="submit" disabled={busy}>{busy ? '저장 중…' : '저장'}</button><button type="button" className="ghost" onClick={onClose}>닫기</button>{err && <span className="err" role="alert">{err}</span>}</div>
    </form>
  );
}


function OiPriceBlock({ v }: { v: FlowSymbolView }) {
  return (
    <section className="fw-blk a-oi" aria-label="OI와 가격"><h4>OI × 가격 <small>구간별 네 가지 해석</small></h4>
      <div className="fw-tbl" role="table" aria-label="OI와 가격 구간별 해석" data-testid="fw-oiprice">
        <div className="row head" role="row"><span role="columnheader">구간</span><span role="columnheader">가격</span><span role="columnheader">OI</span><span role="columnheader">해석</span></div>
        {v.oiPrice.map((r) => (
          <div className="row" role="row" key={r.window} data-testid={`fw-oiprice-${r.window}`}>
            <span role="cell">{WIN_KO[r.window]}</span>
            <span role="cell" className={tone(r.price)}>{pct(r.price, 2)}</span>
            <span role="cell" className={tone(r.oi)}>{pct(r.oi, 2)}</span>
            <span role="cell" className={`kind ${r.kind ? OI_KIND_TONE[r.kind] : ''}`}>{r.kind ? OI_KIND_LABEL[r.kind] : '모으는 중'}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function SpotBlock({ v }: { v: FlowSymbolView }) {
  const sp = v.spotFlow;
  if (!sp.spot) return null;
  const rows: [string, typeof sp.fut.m5, typeof sp.fut.m5][] = [['5분', sp.fut.m5, sp.spot.m5], ['15분', sp.fut.m15, sp.spot.m15]];
  return (
    <section className="fw-blk a-spot" aria-label="현물 대 선물"><h4>현물 vs 선물 <small>테이커 순매수 (분봉 기준)</small></h4>
      <div className="fw-tbl spot" role="table" aria-label="현물 선물 테이커 흐름" data-testid="fw-spot">
        <div className="row head" role="row"><span role="columnheader">구간</span><span role="columnheader">선물 순매수</span><span role="columnheader">현물 순매수</span></div>
        {rows.map(([k, f, x]) => (
          <div className="row" role="row" key={k}>
            <span role="cell">{k}</span>
            <span role="cell" className={tone(f.net)}>{usdt(f.net, true)} <small>({pct(imbalance(f), 0)})</small></span>
            <span role="cell" className={tone(x.net)}>{usdt(x.net, true)} <small>({pct(imbalance(x), 0)})</small></span>
          </div>
        ))}
      </div>
      <div className="fw-note"><b className={`flag ${SPOT_FLAG_TONE[sp.flag]}`} data-testid="fw-spot-flag">{SPOT_FLAG_LABEL[sp.flag]}</b>{sp.spotSymbol && <span>{sp.spotSymbol}</span>}</div>
    </section>
  );
}

function WallsBlock({ v }: { v: FlowSymbolView }) {
  if (v.walls.length === 0 && v.wallEvents.length === 0) return null;
  return (
    <section className="fw-blk a-walls" aria-label="호가 벽"><h4>호가 벽 <small>30초 스냅샷 + 실시간 호가 · 사라짐은 가격이 닿았는지로 구분</small></h4>
      {v.walls.length === 0 ? null : (
        <ul className="fw-walls" data-testid="fw-walls">
          {v.walls.map((w) => (
            <li key={`${w.side}${w.price}`}><b className={w.side === 'bid' ? 'pos' : 'neg'}>{wallSideLabel(w.side)}</b><span>{price(w.price)} <small>{pct(w.dist, 2)}</small></span><span>{usdt(w.notional)}</span><em>{WALL_STATE_LABEL[w.state]} · {age(w.ageMs)}{w.refills > 0 ? ` · 재충전 ${w.refills}` : ''}</em></li>
          ))}
        </ul>
      )}
      {v.wallEvents.length > 0 && (
        <ul className="fw-events walls" data-testid="fw-wall-events">
          {v.wallEvents.slice(0, 8).map((e) => { const t = wallEventText(e); return <li key={`${e.at}${e.kind}${e.side}${e.price}`}><time>{clock(e.at)}</time><b className={t.tone}>{t.label}</b><span>{t.text}</span></li>; })}
        </ul>
      )}
    </section>
  );
}

/** Big trades worth a block: any in the last 15 minutes (a $0 table is not shown). */
const hasLarge = (v: FlowSymbolView): boolean => v.large.m5.buyCount + v.large.m5.sellCount + v.large.m15.buyCount + v.large.m15.sellCount + v.large.recent.length > 0;

function LargeBlock({ v }: { v: FlowSymbolView }) {
  const L = v.large;
  if (!hasLarge(v)) return null;
  return (
    <section className="fw-blk a-large" aria-label="큰 체결"><h4>큰 체결 <small>{L.threshold === null ? '기준 모으는 중' : `기준 ≥ ${usd(L.threshold)} (상위 1% · 최소 $20K)`}</small></h4>
      <div className="fw-tbl" role="table" aria-label="큰 체결 구간 합계" data-testid="fw-large">
        <div className="row head" role="row"><span role="columnheader">구간</span><span role="columnheader">큰 매수</span><span role="columnheader">큰 매도</span><span role="columnheader">고점 부근 매도</span></div>
        {([['5분', L.m5], ['15분', L.m15]] as const).map(([k, w]) => (
          <div className="row" role="row" key={k}>
            <span role="cell">{k}</span>
            <span role="cell" className="pos">{usd(w.buy)} <small>{w.buyCount}건</small></span>
            <span role="cell" className="neg">{usd(w.sell)} <small>{w.sellCount}건</small></span>
            <span role="cell" className={w.sellNearHigh > 0 ? 'neg strong' : ''}>{w.sellNearHigh > 0 ? usd(w.sellNearHigh) : '—'}</span>
          </div>
        ))}
      </div>
      {L.recent.length > 0 && (
        <ul className="fw-events walls" data-testid="fw-large-recent">
          {L.recent.map((t) => <li key={`${t.at}${t.price}${t.quote}`}><time>{clock(t.at)}</time><b className={t.side === 'buy' ? 'pos' : 'neg'}>{t.side === 'buy' ? '큰 매수' : '큰 매도'}</b><span>{usd(t.quote)} <small>{qty(t.quote, t.price)}개 @ {price(t.price)}</small>{t.side === 'sell' && t.nearHigh ? <em className="chip neg">고점 부근</em> : null}{t.side === 'buy' && t.nearLow ? <em className="chip pos">저점 부근</em> : null}</span></li>)}
        </ul>
      )}
    </section>
  );
}

/** A step with no pace at all (`— · —`) has no time to show; when no step has one the whole column is left out. */
const hasPace = (st: FlowSweepStep): boolean => st.minutes.m5 !== null || st.minutes.m15 !== null;
/** An estimate reads `≈ $700K`; a cost that ran past the visible book stays `≥ $1.2M`. */
const approx = (st: FlowSweepStep): string => (st.cost === null || st.truncated ? sweepCostText(st) : `≈ ${sweepCostText(st)}`);
/** The narrow (390) time cell holds one figure: the 5분 pace, else the 15분 one — never `1분 · —`. Both stay in the cell's tooltip. */
const oneTime = (st: FlowSweepStep): string => minutesText(st.minutes.m5 ?? st.minutes.m15);
/** `저항 0.003485 +3.1%` on a wide screen; on a narrow one the cell reads `저항 +3.1%` on one line with the price on a quiet line under it (flow.css). */
function SweepLabel({ st }: { st: FlowSweepStep }) {
  if (st.key !== 'level') return <>{st.label}</>;
  const [word, ...rest] = st.label.split(' ');
  return <span className="lbw"><span className="lb-k">{word}</span> <span className="lb-px">{rest.join(' ')}</span><small>{pct(st.dist, 1)}</small></span>;
}
/** Both sweep directions as one ladder (위로 then 아래로), the same shape as the liquidation table beside it. A real table:
 * the browser sizes the columns to their content, so a number never runs into the next column. Numbers sit right, in fixed-width digits. */
function SweepTable({ sweep }: { sweep: NonNullable<FlowSymbolView['driver']['sweep']> }) {
  const sides = [sweep.up, sweep.down], timed = sides.some((sd) => sd.steps.some(hasPace)), cols = timed ? 3 : 2;
  return (
    <table className={`fw-dt fw-sweep${timed ? '' : ' no-time'}`} aria-label="스윕 비용">
      <thead><tr><th scope="col">구간</th><th scope="col" className="n c-cost">필요 금액</th>{timed && <th scope="col" className="n c-time" title="최근 5분 · 15분 테이커 순흐름 속도로 걸리는 시간 · 반대로 흐르면 —">걸리는 시간</th>}</tr></thead>
      {sides.map((side) => (
        <tbody key={side.side} data-testid={`fw-sweep-${side.side}`}>
          <tr className="grp"><th scope="rowgroup" colSpan={cols}>{side.side === 'buy' ? '↑ 위로 밀 때' : '↓ 아래로 밀 때'}</th></tr>
          {side.steps.map((st) => (
            <tr key={st.key}>
              {/* `+2%` already is the distance; only a named level adds its own */}
              <td className="lb"><SweepLabel st={st} /></td>
              <td className="n strong">{approx(st)}</td>
              {timed && <td className="n sub" title={hasPace(st) ? `5분 속도 ${minutesText(st.minutes.m5)} · 15분 속도 ${minutesText(st.minutes.m15)}` : undefined}>{hasPace(st) ? <><span className="t-two">{`${minutesText(st.minutes.m5)} · ${minutesText(st.minutes.m15)}`}</span><span className="t-one">{oneTime(st)}</span></> : '—'}</td>}
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

/** Rows a liquidation side shows before 「전체 보기」: the biggest ones, still listed in price order. */
export const LIQ_TOP = 3;
type LiqCluster = NonNullable<FlowSymbolView['driver']['liq']>['shorts'][number];
const topLiq = (list: readonly LiqCluster[], all: boolean): LiqCluster[] => (all ? [...list] : [...list].sort((a, b) => b.notional - a.notional).slice(0, LIQ_TOP)).sort((a, b) => b.price - a.price);
/** Liquidation guesses as one price ladder: short liquidations above the price (highest first), then long ones below. */
function LiqTable({ liq }: { liq: NonNullable<FlowSymbolView['driver']['liq']> }) {
  const [all, setAll] = useState(false);
  const groups = ([['short', '숏 청산 · 위', liq.shorts], ['long', '롱 청산 · 아래', liq.longs]] as const).filter(([, , list]) => list.length > 0);
  const hidden = groups.reduce((n, [, , list]) => n + Math.max(0, list.length - LIQ_TOP), 0);
  return (
    <>
      <table className="fw-dt fw-liq" aria-label="청산 밀집">
        <thead><tr><th scope="col" className="n c-px">가격</th><th scope="col" className="n c-usd">규모</th><th scope="col" className="n c-pct">거리</th></tr></thead>
        {groups.map(([sd, name, list]) => (
          <tbody key={sd}>
            <tr className="grp"><th scope="rowgroup" colSpan={3} className={sd === 'short' ? 'pos' : 'neg'}>{name}</th></tr>
            {topLiq(list, all).map((c) => (
              <tr key={`${c.side}${c.lo}`} title={`${price(c.lo)}–${price(c.hi)}`}>
                <td className="n px">{price(c.price)}</td>
                <td className="n strong">≈ {usd(c.notional)}</td>
                <td className="n sub">{pct(c.dist, 1)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      {hidden > 0 && <button type="button" className="fw-more" aria-expanded={all} onClick={() => setAll((x) => !x)} data-testid="fw-liq-more">{all ? '접기' : `전체 보기 · ${hidden}개 더`}</button>}
    </>
  );
}

/** Does the driver view have anything to show? (sweep tables, a liquidation guess, or a readable distribution score.) */
const hasDriver = (v: FlowSymbolView): boolean => v.driver.sweep !== null || v.driver.liq !== null || v.driver.distribution.score !== null;
const EST_NOTE = '청산 · 스윕 값과 일부 엣지 신호는 보이는 호가 · OI · 체결로 어림한 값이에요. 확정 아님';

/** 추정 is said once, beside the tabs (「추정치 포함」) — here the estimates only carry `≈`; how they were made is folded at the bottom. */
function DriverBlock({ v }: { v: FlowSymbolView }) {
  const d = v.driver, dist = d.distribution;
  if (!hasDriver(v)) return null;
  return (
    <section className="fw-blk a-driver" aria-label="청산 · 스윕" data-testid="fw-driver">
      {dist.score !== null && (
        <p className="fw-dline" data-testid="fw-dist">
          <span className="k">분산 점수</span><b className={DISTRIBUTION_TONE[dist.level]}>{dist.score}</b><span className={`fw-tag ${DISTRIBUTION_TONE[dist.level]}`}>{DISTRIBUTION_LABEL[dist.level]}</span>
          <span className="sub">고점 부근 큰 매도 비중 {partText(dist.parts.largeSell)} · 고점 대비 OI 감소 {partText(dist.parts.oiDrop)}</span>
        </p>
      )}
      <div className="fw-driver">
        {d.sweep && <div className="fw-dcol" data-testid="fw-sweep"><h5>스윕 비용 <small>이 가격까지 밀려면</small></h5><SweepTable sweep={d.sweep} /></div>}
        {d.liq && (
          <div className="fw-dcol" data-testid="fw-liq">
            <h5>청산 밀집 <small>큰 것부터 {LIQ_TOP}개씩</small></h5>
            {d.liq.shorts.length + d.liq.longs.length > 0 ? <LiqTable liq={d.liq} /> : <div className="fw-none">자료 없음</div>}
          </div>
        )}
      </div>
      <details className="fw-dnote" data-testid="fw-dnote">
        <summary>ⓘ 어떻게 어림했나</summary>
        <p>{EST_NOTE}</p>
        {d.sweep && <p>걸리는 시간은 최근 5분 · 15분 순매수 속도 기준이에요. 반대로 흐르면 —</p>}
        {d.liq && <p>{d.liq.basis}</p>}
      </details>
    </section>
  );
}

/** What the folded 근거 adds to a key chip: `스윕 ≈ $700K · 현재 플로우로 7분` — the price itself is already on the chip. */
function levelTail(r: LevelRef): string | null {
  const pace = r.minutes === null ? null : minutesText(r.minutes);
  const tail = [r.cost === null ? null : `스윕 ${r.truncated ? '≥ ' : '≈ '}${usd(r.cost)}`, pace ? `현재 플로우로 ${pace}` : null].filter(Boolean).join(' · ');
  return tail ? `${r.side === 'up' ? '저항' : '지지'}까지 ${tail}` : null;
}

/** L1 — status chip + the conclusion (prices in the box's own short form, so 박스 0.255~0.28 and 지지 0.255 read alike) as one big line, one reason line under it, then three key numbers (박스 · 저항 · 지지).
 * What it costs to reach 저항 / 지지 is folded under 근거. */
function Hero({ v }: { v: FlowSymbolView }) {
  const k = buildVerdict(v);
  const tails = [k.resistance && levelTail(k.resistance), k.support && levelTail(k.support)].filter((x): x is string => !!x);
  const key = (id: string, label: string, r: LevelRef) => <li data-testid={id}><span>{label}</span><b>{levelText(r.price)}</b><small>{pct(r.dist, 1)}</small></li>;
  return (
    <section className="fw-hero" aria-label="한 줄 판정" data-testid="fw-hero">
      <div className="fw-hero-main">
        <b className={`fw-bias ${k.tone}`} data-testid="fw-bias">{k.badge}</b>
        <span className="fw-verdict" data-testid="fw-verdict">{k.sentence}</span>
      </div>
      <p className="fw-reason" data-testid="fw-reason"><span data-testid="fw-action">{k.action}</span></p>
      {(k.boxText || k.resistance || k.support) && (
        <ul className="fw-keys" aria-label="핵심 가격" data-testid="fw-keys">
          {k.boxText && <li data-testid="fw-box"><span>박스</span><b>{k.boxText}</b></li>}
          {k.resistance && key('fw-res', '저항', k.resistance)}
          {k.support && key('fw-sup', '지지', k.support)}
        </ul>
      )}
      {tails.length > 0 && (
        <details className="fw-why" data-testid="fw-why">
          <summary>근거</summary>
          {tails.map((x) => <div className="fw-act" key={x}>{x}</div>)}
        </details>
      )}
    </section>
  );
}

const EDGE_MAX = 6;
/** L2 strip right under the verdict / proposal chips — always visible, two columns of one-line rows: only what differs from a quiet tape. No items → nothing is drawn. */
function EdgeStrip({ items, fresh }: { items: readonly (EdgeItem | MmEdgeItem)[]; fresh: ReadonlySet<string> }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, EDGE_MAX), more = items.length - shown.length;
  return (
    <aside className="fw-edge" aria-label="엣지 — 평소와 다른 신호" data-testid="fw-edge">
      <h4>엣지 <small>평소와 다른 것만{more > 0 ? ` · 외 ${more}개` : ''}</small></h4>
      <ul>
        {shown.map((e) => (
          <li key={e.key} className={`fw-er ${e.tone} ${fresh.has(e.key) ? 'fresh' : ''}`.trim()} data-testid={e.key.startsWith('mm-') ? 'fw-rb-mm' : 'fw-edge-item'} title={`${e.label} · ${e.text}`}><b>{e.label}</b><span>{e.text}</span></li>
        ))}
      </ul>
    </aside>
  );
}

type TabKey = 'driver' | 'depth' | 'flow' | 'oi' | 'large' | 'levels' | 'events';

function Panel({ v, now, proposals, onSave, onRemove, canRemove, candleColors }: { v: FlowSymbolView; now: number; proposals: FlowSnapshot['proposals']; onSave: (c: FlowSymbolCfg) => Promise<void>; onRemove: () => void; canRemove: boolean; candleColors: ReturnType<typeof readReplayPrefs>['candleColors'] }) {
  const [editing, setEditing] = useState(false), [estOpen, setEstOpen] = useState(false), [tab, setTab] = useState<TabKey | null>(null), [tf, setTf] = useState<Tf>(() => readTf(v.symbol));
  const pickTf = (x: Tf) => { setTf(x); saveTf(v.symbol, x); };
  const prev = useRef<number | null>(null), dir = useRef<'' | 'up' | 'down'>('');
  if (v.price !== null && prev.current !== null && v.price !== prev.current) dir.current = v.price > prev.current ? 'up' : 'down';
  prev.current = v.price;
  const levels = levelRows(v.cfg, v.price);
  const coin = v.symbol.replace(/USDT$/, '');

  // MM 신호 (큰 체결 이후 가격 · 호가 쏠림 · 펀딩 압력): 호가 쏠림 변화율은 화면이 열려 있는 동안만 쌓은 기록으로 낸다.
  const skewHist = useRef<SkewPoint[]>([]);
  skewHist.current = pushSkew(skewHist.current, v, now);
  // the distribution score is drawn once, in the 청산 · 스윕 tab (the verdict line already says 「분산 주의」)
  const edge = useMemo(() => edgeItems(v, now).filter((e) => e.key !== 'dist'), [v, now]);
  const mm = useMemo(() => mmEdgeItems(v, now, skewHist.current), [v, now]);
  const seen = useRef<Map<string, string> | null>(null);
  const fresh = freshKeys(edge, seen.current);
  useEffect(() => { seen.current = new Map(edge.map((e) => [e.key, e.sig])); }, [edge]);

  const hasOi = v.oiPrice.some((r) => r.kind !== null) || v.spotFlow.spot !== null;
  // L3: only the tabs that have something to show; n/a and empty blocks never get one
  const tabs = ([
    hasDriver(v) && ['driver', '청산 · 스윕'],
    (v.depth !== null || v.walls.length > 0 || v.wallEvents.length > 0) && ['depth', '호가'],
    v.windows !== null && ['flow', '플로우 · OI · 펀딩'],
    hasOi && ['oi', 'OI 해석 · 현물'],
    hasLarge(v) && ['large', '큰 체결'],
    levels.length > 0 && ['levels', '알림 레벨'],
    v.events.length > 0 && ['events', '이벤트'],
  ].filter(Boolean) as [TabKey, string][]);
  const active = tab && tabs.some(([k]) => k === tab) ? tab : null;
  const t = v.targets, candles = t.candles.length > 0 || (t.candles15?.length ?? 0) > 0;

  return (
    <article className="fw-panel" data-testid={`fw-panel-${v.symbol}`} aria-label={`${v.symbol} 실시간 플로우`}>
      <header className="fw-head">
        <div className="fw-id"><h3>{coin}<small>/USDT 무기한</small></h3><span className={`fw-feed ${v.feed}`}><i />{FEED_LABEL[v.feed]}{v.feedNote && v.feed !== 'ws' ? ` · ${v.feedNote}` : ''}<span className="fw-perp" aria-hidden="true"> · 무기한</span></span></div>
        <div className={`fw-price ${dir.current}`} data-testid={`fw-price-${v.symbol}`}><b>{price(v.price)}</b><small>마크 {price(v.mark)}</small></div>
        <div className="fw-tools">
          <button type="button" onClick={() => setEditing((x) => !x)} aria-expanded={editing}>레벨 · 알림 설정</button>
          <button type="button" className="ghost" onClick={onRemove} disabled={!canRemove} aria-label={`${v.symbol} 빼기`} title={canRemove ? '이 심볼 빼기' : '마지막 심볼은 뺄 수 없어요'}>빼기</button>
        </div>
      </header>
      {editing && <Settings cfg={v.cfg} onSave={onSave} onClose={() => setEditing(false)} />}

      <Hero v={v} />
      <ProposalCards list={proposals ?? []} symbol={v.symbol} now={now} px={v.price} />

      <EdgeStrip items={[...edge, ...mm]} fresh={fresh} />

      <div className="fw-l2">
        <section className="fw-blk a-chart" aria-label="목표가 후보 차트">
          <h4 title={`이전 고저점·매물대를 띠로 그려요 · 띠에 마우스를 올리면 설명${t.plan ? '' : " · 진입가·손절가를 '레벨 · 알림 설정'에 적으면 1.5R · 2R · 3R 목표도 그려요"}`}>목표가 후보 <small>{tf} · 휠로 확대·축소</small>
            <span className="fw-tfs" role="group" aria-label="차트 주기" data-testid="fw-tfs">{TFS.map((x) => <button key={x} type="button" className={tf === x ? 'on' : ''} aria-pressed={tf === x} onClick={() => pickTf(x)} data-testid={`fw-tf-${x}`}>{x}</button>)}</span></h4>
          {candles ? <TargetChart targets={t} candleColors={candleColors} tf={tf} /> : <div className="fw-none">캔들을 불러오는 중</div>}
        </section>
        <FlowRail v={v} edge={edge} now={now} />
      </div>

      {tabs.length > 0 && (
        <div className="fw-l3" data-testid="fw-l3">
          <div className="fw-l3-bar">
            <span className="fw-l3-k">상세</span>
            <Scroller className="fw-l3-tabs" role="tablist" aria-label="상세 (기본 접힘)">
              {tabs.map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={active === k} aria-expanded={active === k} className={active === k ? 'on' : ''} onClick={() => setTab(active === k ? null : k)} data-testid={`fw-tab-${k}`}>{label}</button>
              ))}
            </Scroller>
            <button type="button" className="fw-est-note" title={EST_NOTE} aria-expanded={estOpen} onClick={() => setEstOpen((x) => !x)} data-testid="fw-est-note">추정치 포함 ⓘ</button>
            <a className="fw-l3-link" href="#teardown" title="운전 역분해 — 최근 펌프 사례 연구 (읽기 전용)" data-testid="fw-casestudy">케이스 스터디 →</a>
          </div>
          {estOpen && <p className="fw-est-pop" role="note" data-testid="fw-est-pop">{EST_NOTE}</p>}
          {active && (
            <div className="fw-l3-body" role="tabpanel" data-testid={`fw-tabpanel-${active}`}>
              {active === 'driver' && <DriverBlock v={v} />}
              {active === 'depth' && <>{v.depth && <section className="fw-blk a-depth" aria-label="호가창 깊이"><h4>호가창 깊이 <small>현재가 기준 · 한쪽 물량</small></h4><Depth v={v} /></section>}<WallsBlock v={v} /></>}
              {active === 'flow' && v.windows && (
                <div className="fw-cards">
                  <FlowCard label="1분" w={v.windows.m1} /><FlowCard label="5분" w={v.windows.m5} /><FlowCard label="1시간" w={v.windows.h1} />
                  <div className="fw-card" data-testid="fw-oi">
                    <span className="k">미결제약정</span>
                    <b className="big">{v.oi.value === null ? '—' : `$${usdt(v.oi.value)}`}</b>
                    <span className="sub"><em className={tone(v.oi.change1h)}>1시간 {pct(v.oi.change1h)}</em><em className={tone(v.oi.change24h)}>24시간 {pct(v.oi.change24h)}</em></span>
                  </div>
                  <div className="fw-card" data-testid="fw-funding">
                    <span className="k">펀딩비</span>
                    <b className={`big ${tone(v.funding.rate)}`}>{pct(v.funding.rate, 4)}</b>
                    <span className="sub"><em>다음 정산 {until(v.funding.nextAt, now)}</em>{fundingNote(v.fundingView) && <em className={v.fundingView.stalled ? 'warn' : ''} data-testid="fw-crowd">{fundingNote(v.fundingView)}</em>}</span>
                  </div>
                  {v.heat.length > 0 && <ul className="fw-heat" aria-label="맥락">{v.heat.map((h) => <li key={h.key}>{h.label}</li>)}</ul>}
                </div>
              )}
              {active === 'oi' && <>{v.oiPrice.some((r) => r.kind !== null) && <OiPriceBlock v={v} />}<SpotBlock v={v} /></>}
              {active === 'large' && <LargeBlock v={v} />}
              {active === 'levels' && (
                <section className="fw-blk a-levels" aria-label="알림 레벨">
                  <h4>알림 레벨 <small>플로우 ≥ {usdt(v.cfg.flowThreshold)}</small></h4>
                  <ul className="fw-levels">
                    {levels.map((l) => <li key={`${l.side}${l.price}`}><span className="p">{price(l.price)}</span><span className={`d ${tone(l.dist)}`}>{pct(l.dist, 1)}</span></li>)}
                  </ul>
                </section>
              )}
              {active === 'events' && (
                <section className="fw-blk a-events" aria-label="이벤트 피드">
                  <h4>이벤트 <small>레벨 돌파·이탈 · 5분 순매수 초과</small></h4>
                  <ul className="fw-events" data-testid={`fw-events-${v.symbol}`}>
                    {dedupRepeats(v.events.map((e) => ({ e, label: e.kind, key: eventKey(e) }))).slice(0, 12).map(({ e, count }) => <li key={`${e.at}${e.kind}${e.level}`}><time>{clock(e.at)}</time><b className={eventTone(e.kind)}>{EVENT_LABEL[e.kind]}</b><span title={eventText(e)}>{eventText(e)}{count > 1 && <em className="fw-x"> ×{count}</em>}</span></li>)}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function FlowWatch({ api = liveFlowApi }: { api?: FlowApi }) {
  const { snap, error, refresh } = useFlow(api);
  const [sym, setSym] = useState(''), [addErr, setAddErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null), [seen, setSeen] = useState<string[]>([]);
  const [findOpen, setFindOpen] = useState(false), findInput = useRef<HTMLInputElement>(null);
  const [universe, setUniverse] = useState<{ symbol: string; vol24: number | null }[]>([]);
  const candleColors = useMemo(() => readReplayPrefs().candleColors, []);
  const now = snap?.at ?? Date.now();
  useEffect(() => {
    let alive = true;
    api.universe?.().then((u) => { if (alive) setUniverse(u.symbols); }, () => undefined);
    return () => { alive = false; };
  }, [api]);

  const save = async (config: FlowConfig): Promise<void> => {
    if (!snap) throw new Error('아직 불러오는 중이에요');
    await api.save(snap.csrf, config);
    refresh();
  };
  const cfgs = snap?.config.symbols ?? [];
  const selected = snap && (snap.symbols.find((x) => x.symbol === picked) ?? snap.symbols[0]) || null;
  const choose = (s: string) => { setPicked(s); setSeen((o) => [...o.filter((x) => x !== s), s]); };
  const hints = useMemo(() => searchUniverse(universe, sym), [universe, sym]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const s = sym.trim().toUpperCase();
    if (!s) return;
    const full = s.endsWith('USDT') ? s : `${s}USDT`;
    if (cfgs.some((c) => c.symbol === full)) { choose(full); setAddErr(null); setSym(''); return; }
    // the live streams are capped: when the list is full the least recently viewed symbol makes room (never the one on screen)
    let base = cfgs, dropped: string | null = null;
    if (cfgs.length >= FLOW_MAX_SYMBOLS) {
      dropped = evictCandidate(cfgs.map((c) => c.symbol), seen, selected?.symbol ?? null);
      base = cfgs.filter((c) => c.symbol !== dropped);
    }
    setBusy(true); setAddErr(null); setNotice(null);
    try {
      await save({ v: 1, symbols: [...base, { symbol: full, up: [], down: [], flowThreshold: 1_000_000 }] });
      setSym(''); choose(full);
      if (dropped) setNotice(`실시간 연결은 최대 ${FLOW_MAX_SYMBOLS}개라서 가장 오래 안 본 ${dropped}를 뺐어요`);
    }
    catch (x: unknown) { setAddErr(x instanceof Error ? x.message : String(x)); }
    finally { setBusy(false); }
  };

  return (
    <section className={`sec open-static tr-sec fw${findOpen ? ' fw-find-on' : ''}`} data-testid="flow-watch" aria-label="실시간 플로우 감시">
      <div className="sh">
        <span className="sec-title">실시간 플로우 감시</span>
        <span className="n tr-note">{snap ? `${snap.egress ? `${snap.egress} 경유 · ` : ''}${FLOW_POLL_MS / 1000}초마다 갱신 · 실시간 최대 ${FLOW_MAX_SYMBOLS}개` : '불러오는 중…'}</span>
        <form className="fw-add" onSubmit={(e) => { void add(e); }}>
          <input ref={findInput} value={sym} onChange={(e) => setSym(e.target.value)} placeholder="종목 검색 (예: BTC)" aria-label="추가할 심볼" list="fw-universe" autoComplete="off" spellCheck={false} maxLength={24} />
          <datalist id="fw-universe">{hints.map((h) => <option key={h} value={h.replace(/USDT$/, '')} label={h} />)}</datalist>
          <button type="submit" disabled={busy || !sym.trim() || !snap}>{busy ? '확인 중…' : '추가'}</button>
        </form>
      </div>
      <div className="b fw-body">
        {addErr && <div className="fw-msg" role="alert">{addErr}</div>}
        {notice && <div className="fw-msg info" role="status">{notice}</div>}
        {error && <div className="fw-msg" role="alert">{snap ? '새 값을 못 받고 있어요 · 마지막 값을 보여 줘요' : '불러오지 못했어요'} · {error}</div>}
        {!snap && !error && <div className="fw-none" role="status">불러오는 중…</div>}
        {snap && snap.symbols.length > 0 && (
          <div className="fw-chipbar">
            {/* narrow screens: the search form folds into this 40×40 button (flow.css hides it on wide ones) */}
            <button type="button" className="fw-find" aria-label="종목 검색 열기" aria-expanded={findOpen} onClick={() => { setFindOpen((x) => !x); setTimeout(() => findInput.current?.focus(), 0); }} data-testid="fw-find">
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M13 13l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            </button>
            <Scroller className="fw-chips" role="tablist" aria-label="보고 있는 심볼">
              {snap.symbols.map((x) => (
                <button key={x.symbol} type="button" role="tab" aria-selected={x.symbol === selected?.symbol} className={x.symbol === selected?.symbol ? 'on' : ''} onClick={() => choose(x.symbol)} data-testid={`fw-chip-${x.symbol}`}>
                  <b>{x.symbol.replace(/USDT$/, '')}</b><span className={tone(x.windows?.m5.net)}>{usdt(x.windows?.m5.net, true)}</span>
                </button>
              ))}
            </Scroller>
          </div>
        )}
        {selected && (
          <Panel key={selected.symbol} v={selected} now={now} proposals={snap?.proposals} canRemove={cfgs.length > 1} candleColors={candleColors}
            onSave={(c) => save({ v: 1, symbols: cfgs.map((x) => (x.symbol === c.symbol ? c : x)) })}
            onRemove={() => { void save({ v: 1, symbols: cfgs.filter((x) => x.symbol !== selected.symbol) }).catch((x: unknown) => setAddErr(x instanceof Error ? x.message : String(x))); }} />
        )}
      </div>
    </section>
  );
}
