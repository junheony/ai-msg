/**
 * 실시간 플로우 감시 — per symbol: live price, taker buy / sell / net over 1m · 5m · 1h, open interest and its change,
 * funding, ±1/2/5 % book depth, the owner's alert levels, the event feed and a one-hour sparkline. The numbers come from
 * MSG's own server (`/api/hub/flow`, public Binance streams through the egress pool); this page only draws them. The one
 * thing it can change is the watch list: symbols, levels and the 5분 순매수 threshold (saved server-side, POST + CSRF).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FlowConfig, FlowSnapshot, FlowSymbolCfg, FlowSymbolView } from '../../../shared/flow-types';
import { FLOW_POLL_MS, liveFlowApi, type FlowApi } from './api';
import { buyShare, clock, depthScale, EVENT_LABEL, eventText, eventTone, levelRows, levelsText, parseAmount, parseLevels, pct, price, sparkPath, tone, until, usdt } from './flowModel';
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
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = parseLevels(up), d = parseLevels(down), t = parseAmount(th);
    if (!u) return setErr('위 레벨은 숫자를 쉼표로 나눠 적어 주세요');
    if (!d) return setErr('아래 레벨은 숫자를 쉼표로 나눠 적어 주세요');
    if (t === null) return setErr('알림 기준은 숫자예요 (예: 1000000 또는 1m)');
    setBusy(true); setErr(null);
    try { await onSave({ ...cfg, up: u, down: d, flowThreshold: t }); onClose(); }
    catch (x: unknown) { setErr(x instanceof Error ? x.message : String(x)); }
    finally { setBusy(false); }
  };
  return (
    <form className="fw-set" onSubmit={(e) => { void submit(e); }} aria-label={`${cfg.symbol} 알림 설정`}>
      <label><span>위 레벨 (돌파)</span><input value={up} onChange={(e) => setUp(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
      <label><span>아래 레벨 (이탈)</span><input value={down} onChange={(e) => setDown(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
      <label><span>플로우 알림 · |5분 순매수| ≥ (USDT)</span><input value={th} onChange={(e) => setTh(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
      <div className="act"><button type="submit" disabled={busy}>{busy ? '저장 중…' : '저장'}</button><button type="button" className="ghost" onClick={onClose}>닫기</button>{err && <span className="err" role="alert">{err}</span>}</div>
    </form>
  );
}

function Panel({ v, now, onSave, onRemove, canRemove }: { v: FlowSymbolView; now: number; onSave: (c: FlowSymbolCfg) => Promise<void>; onRemove: () => void; canRemove: boolean }) {
  const [editing, setEditing] = useState(false);
  const prev = useRef<number | null>(null), dir = useRef<'' | 'up' | 'down'>('');
  if (v.price !== null && prev.current !== null && v.price !== prev.current) dir.current = v.price > prev.current ? 'up' : 'down';
  prev.current = v.price;
  const levels = levelRows(v.cfg, v.price);
  const coin = v.symbol.replace(/USDT$/, '');
  return (
    <article className="fw-panel" data-testid={`fw-panel-${v.symbol}`} aria-label={`${v.symbol} 실시간 플로우`}>
      <header className="fw-head">
        <div className="fw-id"><h3>{coin}<small>/USDT 무기한</small></h3><span className={`fw-feed ${v.feed}`}><i />{FEED_LABEL[v.feed]}{v.feedNote && v.feed !== 'ws' ? ` · ${v.feedNote}` : ''}</span></div>
        <div className={`fw-price ${dir.current}`} data-testid={`fw-price-${v.symbol}`}><b>{price(v.price)}</b><small>마크 {price(v.mark)}</small></div>
        <div className="fw-tools">
          <button type="button" onClick={() => setEditing((x) => !x)} aria-expanded={editing}>레벨 · 알림 설정</button>
          <button type="button" className="ghost" onClick={onRemove} disabled={!canRemove} aria-label={`${v.symbol} 빼기`} title={canRemove ? '이 심볼 빼기' : '마지막 심볼은 뺄 수 없어요'}>빼기</button>
        </div>
      </header>
      {v.heat.length > 0 && <ul className="fw-heat" aria-label="맥락">{v.heat.map((h) => <li key={h.key}>{h.label}</li>)}</ul>}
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
          <span className="sub"><em>다음 정산 {until(v.funding.nextAt, now)}</em></span>
        </div>
      </div>

      <div className="fw-cols">
        <section className="fw-blk" aria-label="호가창 깊이"><h4>호가창 깊이 <small>현재가 기준 · 한쪽 물량</small></h4><Depth v={v} /></section>
        <section className="fw-blk" aria-label="알림 레벨">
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

      <div className="fw-cols">
        <section className="fw-blk" aria-label="가격 흐름"><h4>최근 1시간 <small>1분 종가</small></h4><Spark points={v.spark} /></section>
        <section className="fw-blk" aria-label="이벤트 피드">
          <h4>이벤트 <small>레벨 돌파·이탈, 5분 순매수 기준 초과</small></h4>
          {v.events.length === 0 ? <div className="fw-none">아직 없어요 · 화면을 열어 둔 동안 기록돼요</div> : (
            <ul className="fw-events" data-testid={`fw-events-${v.symbol}`}>
              {v.events.slice(0, 12).map((e) => <li key={`${e.at}${e.kind}${e.level}`}><time>{clock(e.at)}</time><b className={eventTone(e.kind)}>{EVENT_LABEL[e.kind]}</b><span>{eventText(e)}</span></li>)}
            </ul>
          )}
        </section>
      </div>
    </article>
  );
}

export function FlowWatch({ api = liveFlowApi }: { api?: FlowApi }) {
  const { snap, error, refresh } = useFlow(api);
  const [sym, setSym] = useState(''), [addErr, setAddErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const now = snap?.at ?? Date.now();

  const save = async (config: FlowConfig): Promise<void> => {
    if (!snap) throw new Error('아직 불러오는 중이에요');
    await api.save(snap.csrf, config);
    refresh();
  };
  const cfgs = snap?.config.symbols ?? [];
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const s = sym.trim().toUpperCase();
    if (!s) return;
    const full = s.endsWith('USDT') ? s : `${s}USDT`;
    if (cfgs.some((c) => c.symbol === full)) { setAddErr('이미 보고 있는 심볼이에요'); return; }
    setBusy(true); setAddErr(null);
    try { await save({ v: 1, symbols: [...cfgs, { symbol: full, up: [], down: [], flowThreshold: 1_000_000 }] }); setSym(''); }
    catch (x: unknown) { setAddErr(x instanceof Error ? x.message : String(x)); }
    finally { setBusy(false); }
  };

  return (
    <section className="sec open-static tr-sec fw" data-testid="flow-watch" aria-label="실시간 플로우 감시">
      <div className="sh">
        <span className="sec-title">실시간 플로우 감시</span>
        <span className="n tr-note">{snap ? `${snap.egress ? `${snap.egress} 경유 · ` : ''}${FLOW_POLL_MS / 1000}초마다 갱신` : '불러오는 중…'}</span>
        <form className="fw-add" onSubmit={(e) => { void add(e); }}>
          <input value={sym} onChange={(e) => setSym(e.target.value)} placeholder="심볼 추가 (예: BTC)" aria-label="추가할 심볼" autoComplete="off" spellCheck={false} maxLength={24} />
          <button type="submit" disabled={busy || !sym.trim() || !snap}>{busy ? '확인 중…' : '추가'}</button>
        </form>
      </div>
      <div className="b fw-body">
        {addErr && <div className="fw-msg" role="alert">{addErr}</div>}
        {error && <div className="fw-msg" role="alert">{snap ? '새 값을 못 받고 있어요 · 마지막 값을 보여 줘요' : '불러오지 못했어요'} · {error}</div>}
        {!snap && !error && <div className="fw-none" role="status">불러오는 중…</div>}
        {snap?.symbols.map((v) => (
          <Panel key={v.symbol} v={v} now={now} canRemove={cfgs.length > 1}
            onSave={(c) => save({ v: 1, symbols: cfgs.map((x) => (x.symbol === c.symbol ? c : x)) })}
            onRemove={() => { void save({ v: 1, symbols: cfgs.filter((x) => x.symbol !== v.symbol) }).catch((x: unknown) => setAddErr(x instanceof Error ? x.message : String(x))); }} />
        ))}
      </div>
    </section>
  );
}
