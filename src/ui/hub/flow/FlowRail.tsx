/**
 * (hotfix4: rows are now edge-style 「라벨 + 한 줄 요약」 — see the `fw-er` rules in flow.css; the older notes below describe the former grid.)
 * L2 rail — always drawn beside the chart (never hidden). Large core figures: taker net 5m/1h, OI change + reading, sweep cost up / down
 * to the nearest level, nearest walls, funding (the distribution score lives only in the 청산 · 스윕 tab); then the last events in their own scroll. Everything else (1m net, OI 15m, premium,
 * distribution score, ±1/2/5 % depth, sweep ±5 %, big trades) sits in a folded 「더 보기」 whose key numbers stay in the core.
 * Two tiers per figure (figure over one quiet line, reading as a chip), no wrapping, fixed-width numbers; what is not readable yet is `—`. Type sizes come from the shared --fs-* tokens (flow.css).
 */
import { EDGE_WALL_MS, type EdgeItem } from './flowVerdict';
import type { FlowSymbolView, FlowSweepStep } from '../../../shared/flow-types';
import { clock, dedupRepeats, eventKey, EVENT_LABEL, eventText, eventTone, fundingNote, OI_KIND_LABEL, OI_KIND_TONE, pct, price, sweepCostText, tone, usdt, wallEventText } from './flowModel';

type Tn = 'pos' | 'neg' | 'warn' | '';
/** Short forms for the narrow OI column (the full word is the cell's tooltip). */
const OI_SHORT: Record<NonNullable<FlowSymbolView['oiPrice'][number]['kind']>, string> = { 'short-cover': '숏커버', 'new-long': '신규롱', 'new-short': '신규숏', 'long-liq': '롱청산', flat: '작음' };
/** A core rail row in two tiers (design re-review 2026-11-17): the figure (16px/700, toned) over one quiet line (13px), and a reading
 * like 롱청산 as a small chip on the right — so no row wraps into a second line of mixed text. */
const Core = ({ id, label, value, sub, t = '', chip, title }: { id: string; label: string; value: string; sub?: string; t?: Tn; chip?: { text: string; t: Tn } | null; title?: string }) => (
  <li className={`fw-er fw-rc ${t}`.trim()} data-testid={id} title={title}>
    <b>{label}</b>
    <span className="fw-rv"><strong>{value}</strong>{sub && <small>{sub}</small>}</span>
    {chip && <em className={`fw-rchip ${chip.t}`.trim()}>{chip.text}</em>}
  </li>
);
const step = (v: FlowSymbolView, side: 'up' | 'down', key: FlowSweepStep['key']): FlowSweepStep | null => v.driver.sweep?.[side].steps.find((s) => s.key === key) ?? null;
const cost = (s: FlowSweepStep | null): string => (s ? sweepCostText(s) : '—');

export function FlowRail({ v, edge = [], now = Date.now() }: { v: FlowSymbolView; edge?: readonly EdgeItem[]; now?: number }) {
  const w = v.windows, f = v.fundingView, wk = v.targets.weakness;
  const oiRow = (win: '5m' | '15m' | '1h') => v.oiPrice.find((r) => r.window === win) ?? null;
  const nearest = (side: 'ask' | 'bid') => v.walls.filter((x) => x.side === side).sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist))[0] ?? null;
  const events = dedupRepeats([
    ...v.events.map((e) => ({ at: e.at, label: EVENT_LABEL[e.kind], key: eventKey(e), t: eventTone(e.kind) as Tn, text: eventText(e) })),
    ...v.wallEvents.filter((e) => e.kind !== 'appear' && now - e.at > EDGE_WALL_MS).map((e) => { const x = wallEventText(e); return { at: e.at, label: `벽 ${x.label}`, key: x.text, t: x.tone as Tn, text: x.text }; }),
  ].sort((a, b) => b.at - a.at)).slice(0, 5);
  const oi5 = oiRow('5m'), oi1 = oiRow('1h');
  const oiTitle = [oi5, oi1].map((r) => (r ? `${r.window} OI ${pct(r.oi, 2)} · 가격 ${pct(r.price, 2)}${r.kind ? ` · ${OI_KIND_LABEL[r.kind]}` : ''}` : '')).filter(Boolean).concat(v.oi.value === null ? [] : [`OI $${usdt(v.oi.value)}`]).join('\n');
  const ask = nearest('ask'), bid = nearest('bid');
  const wallPart = (sd: 'ask' | 'bid') => { const x = sd === 'ask' ? ask : bid; return x ? `${price(x.price)} (${pct(x.dist, 1)}) ${usdt(x.notional)}` : '없음'; };
  // the closer wall is the figure; its distance and size, then the other side, go on the quiet line
  const near = [ask, bid].filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist))[0] ?? null;
  const far = near === ask ? bid : ask;
  const inEdge = (k: string) => edge.some((e) => e.key === k);
  const sweepT = (k: 'p2' | 'p5') => `±${k === 'p2' ? 2 : 5}% 위 ${cost(step(v, 'up', k))} · 아래 ${cost(step(v, 'down', k))}`;
  const fs = f.side ? { text: f.side === 'long' ? '롱 쏠림' : '숏 쏠림', t: 'warn' as Tn } : null;
  return (
    <aside className="fw-rail" aria-label="핵심 숫자" data-testid="fw-rail">
      <ul className="fw-rcore" data-testid="fw-rail-core">
        <Core id="fw-rb-net" label="순매수" value={usdt(w?.m5?.net, true)} sub={`5분 · 1시간 ${usdt(w?.h1?.net, true)}`} t={tone(w?.m5?.net)} title={w?.m5 ? `1분 ${usdt(w.m1?.net, true)} · 매수 ${usdt(w.m5.buy)} · 매도 ${usdt(w.m5.sell)}` : undefined} />
        <Core id="fw-rb-oi" label="OI" value={oi5 ? pct(oi5.oi, 2) : '—'} sub={`5분 · 1시간 ${oi1 ? pct(oi1.oi, 2) : '—'}`} t={tone(oi5?.oi)} chip={oi5?.kind ? { text: OI_SHORT[oi5.kind], t: OI_KIND_TONE[oi5.kind] as Tn } : null} title={oiTitle || undefined} />
        <Core id="fw-rb-sweep" label="스윕" value={`위 ${cost(step(v, 'up', 'p2'))}`} sub={`±2% · 아래 ${cost(step(v, 'down', 'p2'))}`} title={`${sweepT('p2')}\n${sweepT('p5')} (추정)`} />
        <Core id="fw-rb-funding" label="펀딩" value={pct(v.funding.rate, 4)} sub={`프리미엄 ${pct(f.premium, 3)}`} t={tone(v.funding.rate)} chip={fs} title={fundingNote(f) || undefined} />
        {near
          ? <Core id="fw-rb-wall" label="가까운 벽" value={`${near === ask ? '위' : '아래'} ${price(near.price)}`} sub={`${pct(near.dist, 1)} · ${usdt(near.notional)} · ${far ? `${far === ask ? '위' : '아래'} ${price(far.price)}` : `${near === ask ? '아래' : '위'} 없음`}`} title={`위 ${wallPart('ask')} · 아래 ${wallPart('bid')}`} />
          : <Core id="fw-rb-wall" label="가까운 벽" value="근처 벽 없음" />}
        {wk.active && !inEdge('weak') && <Core id="fw-rb-weak" label="약화" value={`${wk.dir === 'long' ? '롱' : '숏'} ${wk.score}/3`} sub={v.targets.zone ? `익절 ${price(v.targets.zone.lo)}–${price(v.targets.zone.hi)}` : undefined} t="warn" />}
      </ul>
      {events.length > 0 && <section className="fw-rb" data-testid="fw-rb-events" aria-label="최근 이벤트">
        <h5>최근 이벤트</h5>
        <ul>
          {events.map((e) => <li className={`fw-er ${e.t}`} key={`${e.at}${e.label}${e.text}`} data-testid="fw-rb-event" title={`${clock(e.at)} ${e.label} · ${e.text}${e.count > 1 ? ` · ${e.count}회` : ''}`}><b>{clock(e.at).slice(0, 5)}</b><span>{e.label} · {e.text}{e.count > 1 && <em className="fw-x"> ×{e.count}</em>}</span></li>)}
        </ul>
      </section>}
    </aside>
  );
}
