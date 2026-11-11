/**
 * 실시간 플로우 감시 — per symbol: live price, taker buy / sell / net over 1m · 5m · 1h, open interest and its change,
 * funding, ±1/2/5 % book depth, the owner's alert levels, the event feed and a one-hour sparkline. The numbers come from
 * MSG's own server (`/api/hub/flow`, public Binance streams through the egress pool); this page only draws them. The one
 * thing it can change is the watch list: symbols, levels and the 5분 순매수 threshold (saved server-side, POST + CSRF).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FLOW_MAX_SYMBOLS, type FlowConfig, type FlowSnapshot, type FlowSweepSide, type FlowSymbolCfg, type FlowSymbolView } from '../../../shared/flow-types';
import { readReplayPrefs } from '../replay/history';
import { FLOW_POLL_MS, liveFlowApi, type FlowApi } from './api';
import { age, buyShare, clock, depthScale, DISTRIBUTION_LABEL, DISTRIBUTION_TONE, EVENT_LABEL, eventText, eventTone, evictCandidate, fundingNote, imbalance, levelRows, minutesText, partText, sweepCostText, levelsText, OI_KIND_LABEL, OI_KIND_TONE, parseAmount, parseLevels, pct, price, qty, searchUniverse, sparkPath, SPOT_FLAG_LABEL, SPOT_FLAG_TONE, tone, until, usd, usdt, WALL_STATE_LABEL, wallEventText, wallSideLabel } from './flowModel';
import { TargetChart } from './TargetChart';
import './flow.css';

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

function Spark({ points }: { points: number[] }) {
  const { d, last } = sparkPath(points, 240, 48);
  if (!d) return <div className="fw-spark none" aria-label="1시간 가격 흐름">모으는 중</div>;
  const up = points[points.length - 1]! >= points[0]!;
  return (
    <svg className={`fw-spark ${up ? 'pos' : 'neg'}`} viewBox="0 0 240 48" preserveAspectRatio="none" role="img" aria-label={`1시간 가격 흐름 ${up ? '상승' : '하락'}`}>
      <path d={d} fill="none" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      {last && <circle cx={last[0]} cy={last[1]} r="2.4" />}
    </svg>
  );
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
            <span role="cell">{r.window}</span>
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
  const stateNote = sp.state === 'none' ? '현물 마켓 없음 (n/a)' : sp.state === 'loading' ? '현물 데이터를 불러오는 중' : sp.state === 'error' ? '현물 데이터를 못 받고 있어요' : null;
  const rows: [string, typeof sp.fut.m5, typeof sp.fut.m5 | null][] = [['5분', sp.fut.m5, sp.spot?.m5 ?? null], ['15분', sp.fut.m15, sp.spot?.m15 ?? null]];
  if (!sp.spot) {
    return (
      <section className="fw-blk a-spot fw-fold" aria-label="현물 대 선물" data-testid="fw-spot-fold"><h4>현물 vs 선물 <small>{stateNote ?? '현물 데이터 없음'} · 선물 5분 {usdt(sp.fut.m5.net, true)}</small><b className={`flag ${SPOT_FLAG_TONE[sp.flag]}`} data-testid="fw-spot-flag">{SPOT_FLAG_LABEL[sp.flag]}</b></h4></section>
    );
  }
  return (
    <section className="fw-blk a-spot" aria-label="현물 대 선물"><h4>현물 vs 선물 <small>테이커 순매수 (분봉 기준)</small></h4>
      <div className="fw-tbl spot" role="table" aria-label="현물 선물 테이커 흐름" data-testid="fw-spot">
        <div className="row head" role="row"><span role="columnheader">구간</span><span role="columnheader">선물 순매수</span><span role="columnheader">현물 순매수</span></div>
        {rows.map(([k, f, s]) => (
          <div className="row" role="row" key={k}>
            <span role="cell">{k}</span>
            <span role="cell" className={tone(f.net)}>{usdt(f.net, true)} <small>({pct(imbalance(f), 0)})</small></span>
            <span role="cell" className={s ? tone(s.net) : ''}>{s ? <>{usdt(s.net, true)} <small>({pct(imbalance(s), 0)})</small></> : 'n/a'}</span>
          </div>
        ))}
      </div>
      <div className="fw-note"><b className={`flag ${SPOT_FLAG_TONE[sp.flag]}`} data-testid="fw-spot-flag">{SPOT_FLAG_LABEL[sp.flag]}</b>{stateNote && <span>{stateNote}</span>}{sp.spotSymbol && sp.state === 'ok' && <span>{sp.spotSymbol}</span>}<span>Alpha n/a · 공개·키 없는 경로가 없어요</span></div>
    </section>
  );
}

function WallsBlock({ v }: { v: FlowSymbolView }) {
  if (v.walls.length === 0 && v.wallEvents.length === 0) {
    return <section className="fw-blk a-walls fw-fold" aria-label="호가 벽" data-testid="fw-walls-fold"><h4>호가 벽 <small>눈에 띄는 벽 없음</small></h4></section>;
  }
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

function LargeBlock({ v }: { v: FlowSymbolView }) {
  const L = v.large;
  if (L.m5.buyCount + L.m5.sellCount + L.m15.buyCount + L.m15.sellCount === 0 && L.recent.length === 0) {
    return <section className="fw-blk a-large fw-fold" aria-label="큰 체결" data-testid="fw-large-fold"><h4>큰 체결 <small>{L.threshold === null ? '기준 모으는 중' : `15분 안에 ≥ ${usd(L.threshold)} 없음`}</small></h4></section>;
  }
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

function SweepTable({ side, title }: { side: FlowSweepSide; title: string }) {
  return (
    <div className="fw-tbl fw-sweep" role="table" aria-label={title} data-testid={`fw-sweep-${side.side}`}>
      <div className="row head" role="row"><span role="columnheader" title={title}>구간</span><span role="columnheader">필요 금액</span><span role="columnheader" title="최근 5분 · 15분 테이커 순흐름 속도로 걸리는 시간">시간 5·15분</span></div>
      {side.steps.map((st) => (
        <div className="row" role="row" key={st.key}>
          <span role="cell" title={`${st.label} ${pct(st.dist, 1)}`}>{st.label} <small>{pct(st.dist, 1)}</small></span>
          <span role="cell" className="strong">{sweepCostText(st)}</span>
          <span role="cell">{minutesText(st.minutes.m5)} · {minutesText(st.minutes.m15)}</span>
        </div>
      ))}
    </div>
  );
}

function DriverBlock({ v }: { v: FlowSymbolView }) {
  const d = v.driver, dist = d.distribution;
  return (
    <section className="fw-blk a-driver" aria-label="운전 뷰 (추정)" data-testid="fw-driver"><h4>운전 뷰 <em className="fw-est" data-testid="fw-driver-label">{d.label}</em> <small>보이는 호가 · OI · 체결로 어림한 값 — 확정 아님</small></h4>
      <div className="fw-driver">
        {d.sweep ? (
          <>
            <div className="fw-dcol"><h5>스윕 비용 ↑ <em className="fw-est">{d.label}</em></h5><SweepTable side={d.sweep.up} title="매수 스윕 ↑" /></div>
            <div className="fw-dcol"><h5>스윕 비용 ↓ <em className="fw-est">{d.label}</em></h5><SweepTable side={d.sweep.down} title="매도 스윕 ↓" /></div>
          </>
        ) : <div className="fw-dcol sweep-wait"><h5>스윕 비용 <em className="fw-est">{d.label}</em></h5><div className="fw-none">호가창을 불러오는 중</div></div>}
        <div className="fw-dcol" data-testid="fw-liq">
          <h5>청산 밀집 <em className="fw-est">{d.label}</em></h5>
          {d.liq ? (
            <div className="fw-tbl fw-liqtbl" role="table" aria-label="청산 밀집 추정">
              {([['short', d.liq.shorts], ['long', d.liq.longs]] as const).map(([sd, list]) => (
                <div className="fw-liqcol" key={sd}>
                  <div className="row head" role="row"><span role="columnheader">{sd === 'short' ? '숏 청산 · 가격 · 규모' : '롱 청산 · 가격 · 규모'}</span></div>
                  {list.map((c) => (
                    <div className="row" role="row" key={`${c.side}${c.lo}`}>
                      <span role="cell" className={`kind ${sd === 'short' ? 'pos' : 'neg'}`} title={sd === 'short' ? '숏 청산 구간' : '롱 청산 구간'}>{sd === 'short' ? '숏' : '롱'}</span>
                      <span role="cell" title={`${price(c.lo)}–${price(c.hi)}`}>{price(c.price)} <small>{pct(c.dist, 1)}</small></span>
                      <span role="cell">{usd(c.notional)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : <div className="fw-none">OI·시간봉을 모으는 중</div>}
        </div>
        <div className="fw-dcol" data-testid="fw-dist">
          <h5>분산 점수 <em className="fw-est">{d.label}</em></h5>
          <div className="fw-dscore"><b className={`big ${DISTRIBUTION_TONE[dist.level]}`}>{dist.score === null ? '—' : dist.score}</b><span className={`kind ${DISTRIBUTION_TONE[dist.level]}`}>{DISTRIBUTION_LABEL[dist.level]}</span></div>
          <div className="fw-note"><span>고점 부근 큰 매도 비중 {partText(dist.parts.largeSell)}</span><span>고점 대비 OI 감소 {partText(dist.parts.oiDrop)}</span></div>
        </div>
        <div className="fw-note fw-dnote">{d.sweep && <span>걸리는 시간 = 최근 테이커 순흐름이 그 방향일 때의 분당 금액 기준 · 반대로 흐르면 —</span>}{d.liq && <span>{d.liq.basis}</span>}</div>
      </div>
    </section>
  );
}

function TargetsBlock({ v, candleColors }: { v: FlowSymbolView; candleColors: ReturnType<typeof readReplayPrefs>['candleColors'] }) {
  const t = v.targets, w = t.weakness;
  if (t.candles.length === 0 && !(t.candles15 && t.candles15.length)) {
    return <section className="fw-blk wide a-chart fw-fold" aria-label="목표가 후보"><h4>목표가 후보 <small>캔들을 불러오는 중</small></h4></section>;
  }
  return (
    <section className="fw-blk wide a-chart" aria-label="목표가 후보"><h4 title={`이전 고저점·매물대를 띠로 그려요 · 띠에 마우스를 올리면 설명${t.plan ? '' : " · 진입가·손절가를 '레벨 · 알림 설정'에 적으면 1.5R · 2R · 3R 목표도 그려요"}`}>목표가 후보 <small>15분봉 · 최근 12시간</small></h4>
      <div className={`fw-weak ${w.active ? 'on' : ''}`} data-testid="fw-weak">
        <b>{w.active ? '플로우 약화' : '플로우 유지'}</b>
        <span>{w.dir === 'long' ? '롱' : '숏'} 기준 {w.score}/3</span>
        {w.signals.map((s) => <em key={s.key} className={s.on ? 'on' : ''}>{s.label}</em>)}
        {t.zone && <span className="zone" data-testid="fw-zone">부분 익절 구간 {price(t.zone.lo)}–{price(t.zone.hi)}</span>}
      </div>
      <TargetChart targets={t} candleColors={candleColors} />
    </section>
  );
}

function Panel({ v, now, onSave, onRemove, canRemove, candleColors }: { v: FlowSymbolView; now: number; onSave: (c: FlowSymbolCfg) => Promise<void>; onRemove: () => void; canRemove: boolean; candleColors: ReturnType<typeof readReplayPrefs>['candleColors'] }) {
  const [editing, setEditing] = useState(false);
  const prev = useRef<number | null>(null), dir = useRef<'' | 'up' | 'down'>('');
  if (v.price !== null && prev.current !== null && v.price !== prev.current) dir.current = v.price > prev.current ? 'up' : 'down';
  prev.current = v.price;
  const levels = levelRows(v.cfg, v.price);
  const coin = v.symbol.replace(/USDT$/, '');
  return (
    <article className="fw-panel" data-testid={`fw-panel-${v.symbol}`} aria-label={`${v.symbol} 실시간 플로우`}>
      <header className="fw-head">
        <div className="fw-id"><h3>{coin}<small>/USDT 무기한</small></h3><span className={`fw-feed ${v.feed}`}><i />{FEED_LABEL[v.feed]}{v.feedNote && v.feed !== 'ws' ? ` · ${v.feedNote}` : ''}</span>{v.heat.length > 0 && <ul className="fw-heat" aria-label="맥락">{v.heat.map((h) => <li key={h.key}>{h.label}</li>)}</ul>}</div>
        <div className={`fw-price ${dir.current}`} data-testid={`fw-price-${v.symbol}`}><b>{price(v.price)}</b><small>마크 {price(v.mark)}</small></div>
        <div className="fw-tools">
          <button type="button" onClick={() => setEditing((x) => !x)} aria-expanded={editing}>레벨 · 알림 설정</button>
          <button type="button" className="ghost" onClick={onRemove} disabled={!canRemove} aria-label={`${v.symbol} 빼기`} title={canRemove ? '이 심볼 빼기' : '마지막 심볼은 뺄 수 없어요'}>빼기</button>
        </div>
      </header>
      {editing && <Settings cfg={v.cfg} onSave={onSave} onClose={() => setEditing(false)} />}

      <div className="fw-cards">
        <FlowCard label="1분" w={v.windows?.m1 ?? null} />
        <FlowCard label="5분" w={v.windows?.m5 ?? null} />
        <FlowCard label="1시간" w={v.windows?.h1 ?? null} />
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
      </div>

      <div className="fw-grid">
        <div className="fw-main">
          <TargetsBlock v={v} candleColors={candleColors} />
          <section className="fw-blk a-levels" aria-label="알림 레벨">
          <h4>알림 레벨 <small>플로우 ≥ {usdt(v.cfg.flowThreshold)}</small></h4>
          {levels.length === 0 ? <div className="fw-none">레벨이 없어요</div> : (
            <ul className="fw-levels">
              {levels.map((l, i) => {
                const crossedHere = v.price !== null && i > 0 && levels[i - 1]!.price > v.price && l.price <= v.price;
                return (
                  <li key={`${l.side}${l.price}`}>
                    {crossedHere && <div className="now" aria-label="현재가"><span>현재 {price(v.price)}</span></div>}
                    <span className="p">{price(l.price)}</span><span className={`d ${tone(l.dist)}`}>{pct(l.dist, 1)}</span>
                  </li>
                );
              })}
              {v.price !== null && levels.every((l) => l.price > v.price!) && <li className="now-end"><div className="now"><span>현재 {price(v.price)}</span></div></li>}
            </ul>
          )}
        </section>
        </div>
        <DriverBlock v={v} />
        <div className="fw-side">
          <section className="fw-blk a-depth" aria-label="호가창 깊이"><h4>호가창 깊이 <small>현재가 기준 · 한쪽 물량</small></h4><Depth v={v} /></section>
          <OiPriceBlock v={v} />
          <SpotBlock v={v} />
          <div className="fw-feeds">
          <WallsBlock v={v} />
          <LargeBlock v={v} />
          <section className="fw-blk a-spark" aria-label="가격 흐름"><h4>최근 1시간 <small>1분 종가</small></h4><Spark points={v.spark} /></section>
        <section className="fw-blk a-events" aria-label="이벤트 피드">
          <h4>이벤트 <small>레벨 돌파·이탈 · 5분 순매수 초과</small></h4>
          {v.events.length === 0 ? <div className="fw-none">아직 없어요 · 화면을 열어 둔 동안 기록돼요</div> : (
            <ul className="fw-events" data-testid={`fw-events-${v.symbol}`}>
              {v.events.slice(0, 12).map((e) => <li key={`${e.at}${e.kind}${e.level}`}><time>{clock(e.at)}</time><b className={eventTone(e.kind)}>{EVENT_LABEL[e.kind]}</b><span title={eventText(e)}>{eventText(e)}</span></li>)}
            </ul>
          )}
        </section>
          </div>
        </div>
      </div>
    </article>
  );
}

export function FlowWatch({ api = liveFlowApi }: { api?: FlowApi }) {
  const { snap, error, refresh } = useFlow(api);
  const [sym, setSym] = useState(''), [addErr, setAddErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null), [seen, setSeen] = useState<string[]>([]);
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
    <section className="sec open-static tr-sec fw" data-testid="flow-watch" aria-label="실시간 플로우 감시">
      <div className="sh">
        <span className="sec-title">실시간 플로우 감시</span>
        <span className="n tr-note">{snap ? `${snap.egress ? `${snap.egress} 경유 · ` : ''}${FLOW_POLL_MS / 1000}초마다 갱신 · 실시간 최대 ${FLOW_MAX_SYMBOLS}개` : '불러오는 중…'}</span>
        <form className="fw-add" onSubmit={(e) => { void add(e); }}>
          <input value={sym} onChange={(e) => setSym(e.target.value)} placeholder="종목 검색 (예: BTC)" aria-label="추가할 심볼" list="fw-universe" autoComplete="off" spellCheck={false} maxLength={24} />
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
          <div className="fw-chips" role="tablist" aria-label="보고 있는 심볼">
            {snap.symbols.map((x) => (
              <button key={x.symbol} type="button" role="tab" aria-selected={x.symbol === selected?.symbol} className={x.symbol === selected?.symbol ? 'on' : ''} onClick={() => choose(x.symbol)} data-testid={`fw-chip-${x.symbol}`}>
                <b>{x.symbol.replace(/USDT$/, '')}</b><span className={tone(x.windows?.m5.net)}>{usdt(x.windows?.m5.net, true)}</span>
              </button>
            ))}
          </div>
        )}
        {selected && (
          <Panel key={selected.symbol} v={selected} now={now} canRemove={cfgs.length > 1} candleColors={candleColors}
            onSave={(c) => save({ v: 1, symbols: cfgs.map((x) => (x.symbol === c.symbol ? c : x)) })}
            onRemove={() => { void save({ v: 1, symbols: cfgs.filter((x) => x.symbol !== selected.symbol) }).catch((x: unknown) => setAddErr(x instanceof Error ? x.message : String(x))); }} />
        )}
      </div>
    </section>
  );
}
