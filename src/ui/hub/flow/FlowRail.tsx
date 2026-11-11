/**
 * L2 rail — always drawn beside the chart (never hidden). Large core figures: taker net 5m/1h, OI change + reading, sweep cost up / down
 * to the nearest level, nearest walls, funding; then the last events in their own scroll. Everything else (1m net, OI 15m, premium,
 * distribution score, ±1/2/5 % depth, sweep ±5 %, big trades) sits in a folded 「더 보기」 whose key numbers stay in the core.
 * One line per figure, no wrapping, fixed-width number columns; what is not readable yet is `—`. Type sizes come from the shared --fs-* tokens (flow.css).
 */
import type { MmEdgeItem } from './mmEdge';
import type { FlowSymbolView, FlowSweepStep } from '../../../shared/flow-types';
import { clock, DISTRIBUTION_LABEL, DISTRIBUTION_TONE, EVENT_LABEL, eventText, eventTone, fundingNote, OI_KIND_LABEL, OI_KIND_TONE, pct, price, sweepCostText, tone, usdt, wallEventText, wallSideLabel } from './flowModel';

type Tn = 'pos' | 'neg' | 'warn' | '';
/** Short forms for the narrow OI column (the full word is the cell's tooltip). */
const OI_SHORT: Record<NonNullable<FlowSymbolView['oiPrice'][number]['kind']>, string> = { 'short-cover': '숏커버', 'new-long': '신규롱', 'new-short': '신규숏', 'long-liq': '롱청산', flat: '작음' };
/** `s` marks a secondary cell (reading, distance, notional): regular weight, not the big bold figure. */
const Cell = ({ children, t = '', title, s = false }: { children: React.ReactNode; t?: Tn; title?: string; s?: boolean }) => <span className={`${t} ${s ? 's' : ''}`.trim()} title={title}>{children}</span>;
const Block = ({ id, title, cols, head, children }: { id: string; title: string; cols: string; head?: readonly string[]; children: React.ReactNode }) => (
  <section className="fw-rb" data-testid={`fw-rb-${id}`} aria-label={title} style={{ '--c': cols } as React.CSSProperties}>
    <h5>{title}</h5>
    {head && <div className="r head" aria-hidden="true">{head.map((h, i) => <span key={i}>{h}</span>)}</div>}
    {children}
  </section>
);

const step = (v: FlowSymbolView, side: 'up' | 'down', key: FlowSweepStep['key']): FlowSweepStep | null => v.driver.sweep?.[side].steps.find((s) => s.key === key) ?? null;
const cost = (s: FlowSweepStep | null): string => (s ? sweepCostText(s) : '—');

export function FlowRail({ v, mm = [] }: { v: FlowSymbolView; mm?: readonly MmEdgeItem[] }) {
  const w = v.windows, f = v.fundingView, d = v.driver.distribution, wk = v.targets.weakness;
  const oiRow = (win: '5m' | '15m' | '1h') => v.oiPrice.find((r) => r.window === win) ?? null;
  const nearest = (side: 'ask' | 'bid') => v.walls.filter((x) => x.side === side).sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist))[0] ?? null;
  const events = [
    ...v.events.map((e) => ({ at: e.at, label: EVENT_LABEL[e.kind], t: eventTone(e.kind) as Tn, text: eventText(e) })),
    ...v.wallEvents.filter((e) => e.kind !== 'appear').map((e) => { const x = wallEventText(e); return { at: e.at, label: `벽 ${x.label}`, t: x.tone as Tn, text: x.text }; }),
  ].sort((a, b) => b.at - a.at).slice(0, 5);
  const L = v.large;

  const netRow = (k: '1m' | '5m' | '1h', x: NonNullable<FlowSymbolView['windows']>['m1'] | undefined) => (
    <div className="r" key={k} data-testid={`fw-rb-net-${k}`}><span>{k}</span><Cell t={tone(x?.net)} title={x ? `매수 ${usdt(x.buy)} · 매도 ${usdt(x.sell)}` : undefined}>{usdt(x?.net, true)}</Cell></div>
  );
  const oiLine = (k: '5m' | '15m' | '1h') => {
    const r = oiRow(k);
    return (
      <div className="r" key={k} data-testid={`fw-rb-oi-${k}`}>
        <span>{k}</span><Cell t={tone(r?.oi)}>{pct(r?.oi, 2)}</Cell><Cell t={tone(r?.price)}>{pct(r?.price, 2)}</Cell>
        <Cell s t={r?.kind ? OI_KIND_TONE[r.kind] : ''} title={r?.kind ? OI_KIND_LABEL[r.kind] : undefined}>{r?.kind ? OI_SHORT[r.kind] : '—'}</Cell>
      </div>
    );
  };
  const sweepLine = (k: 'p2' | 'p5') => <div className="r" key={k} data-testid={`fw-rb-sweep-${k}`}><span>±{k === 'p2' ? 2 : 5}%</span><Cell>{cost(step(v, 'up', k))}</Cell><Cell>{cost(step(v, 'down', k))}</Cell></div>;

  return (
    <aside className="fw-rail" aria-label="핵심 숫자" data-testid="fw-rail">
      <div className="fw-rcore" data-testid="fw-rail-core">
        <div className="fw-pair">
          <Block id="net" title="순매수 (테이커)" cols="30px 1fr">{netRow('5m', w?.m5)}{netRow('1h', w?.h1)}</Block>
          <Block id="fund" title="펀딩" cols="1fr">
            <div className="r" data-testid="fw-rb-funding"><Cell t={tone(v.funding.rate)} title={fundingNote(f) || undefined}>{pct(v.funding.rate, 4)}</Cell></div>
          </Block>
        </div>
        <Block id="oi" title={`OI ${v.oi.value === null ? '—' : `$${usdt(v.oi.value)}`} 변화 · 해석`} cols="34px 1fr 1fr 52px" head={['', 'OI', '가격', '해석']}>{oiLine('5m')}{oiLine('1h')}</Block>
        <Block id="sweep" title="스윕 비용 ±2% (추정)" cols="34px 1fr 1fr" head={['', '위 ↑', '아래 ↓']}>{sweepLine('p2')}</Block>
        <Block id="wall" title="가까운 벽 (USDT)" cols="34px 1fr 50px 54px">
          {([['ask', nearest('ask')], ['bid', nearest('bid')]] as const).map(([sd, x]) => (
            <div className="r" key={sd} data-testid={`fw-rb-wall-${sd}`}>
              <span>{wallSideLabel(sd).slice(0, 2)}</span>{x ? <><Cell>{price(x.price)}</Cell><Cell s t={tone(x.dist)}>{pct(x.dist, 1)}</Cell><Cell s>{usdt(x.notional)}</Cell></> : <><span>—</span><span>—</span><span>—</span></>}
            </div>
          ))}
        </Block>
        {wk.active && <div className="fw-weak-r r" data-testid="fw-rb-weak"><span>약화</span><Cell s t="warn">{wk.dir === 'long' ? '롱' : '숏'} {wk.score}/3{v.targets.zone ? ` · 익절 ${price(v.targets.zone.lo)}–${price(v.targets.zone.hi)}` : ''}</Cell></div>}
      </div>
      {mm.length > 0 && (
        <Block id="mm" title="MM 신호 (추정 · 실측 표시)" cols="46px 1fr">
          {mm.map((e) => <div className="r" key={e.key} data-testid="fw-rb-mm" title={`${e.label} · ${e.text}`}><span>{e.label}</span><Cell s t={e.tone}>{e.text}</Cell></div>)}
        </Block>
      )}
      <Block id="events" title="최근 이벤트" cols="48px 62px 1fr">
        {events.length === 0 && <div className="r"><span>—</span></div>}
        {events.map((e) => <div className="r" key={`${e.at}${e.label}${e.text}`} data-testid="fw-rb-event" title={`${clock(e.at)} ${e.label} · ${e.text}`}><span>{clock(e.at).slice(0, 5)}</span><Cell s t={e.t}>{e.label}</Cell><span>{e.text}</span></div>)}
      </Block>
      <details className="fw-more" data-testid="fw-rail-more">
        <summary>더 보기 <small>1분 · 깊이 · 큰 체결 · 분산</small></summary>
        <div className="fw-more-body">
          <Block id="net-more" title="순매수 1분" cols="34px 1fr">{netRow('1m', w?.m1)}</Block>
          <Block id="oi-more" title="OI × 가격 15분" cols="34px 1fr 1fr 52px">{oiLine('15m')}</Block>
          <Block id="depth" title="깊이 (USDT)" cols="34px 1fr 1fr" head={['', '매수', '매도']}>
            {(v.depth ?? []).map((b) => (
              <div className="r" key={b.pct} data-testid={`fw-rb-depth-${Math.round(b.pct * 100)}`}><span>±{Math.round(b.pct * 100)}%</span><Cell t="pos">{b.truncated ? '≥' : ''}{usdt(b.bid)}</Cell><Cell t="neg">{b.truncated ? '≥' : ''}{usdt(b.ask)}</Cell></div>
            ))}
            {!v.depth && [1, 2, 5].map((p) => <div className="r" key={p} data-testid={`fw-rb-depth-${p}`}><span>±{p}%</span><span>—</span><span>—</span></div>)}
          </Block>
          <Block id="sweep-more" title="스윕 비용 ±5% (추정)" cols="34px 1fr 1fr" head={['', '위 ↑', '아래 ↓']}>{sweepLine('p5')}</Block>
          <Block id="large" title="큰 체결 (USDT)" cols="34px 1fr 1fr" head={['', '매수', '매도']}>
            {([['5m', L.m5], ['15m', L.m15]] as const).map(([k, x]) => (
              <div className="r" key={k} data-testid={`fw-rb-large-${k}`}><span>{k}</span><Cell t="pos" title={`${x.buyCount}건`}>{usdt(x.buy)}</Cell><Cell t="neg" title={`${x.sellCount}건`}>{usdt(x.sell)}</Cell></div>
            ))}
          </Block>
          <Block id="more" title="프리미엄 · 분산" cols="52px 1fr">
            <div className="r" data-testid="fw-rb-premium"><span>프리미엄</span><Cell t={tone(f.premium)}>{pct(f.premium, 3)}</Cell></div>
            <div className="r" data-testid="fw-rb-dist"><span>분산</span><Cell t={DISTRIBUTION_TONE[d.level]} title="추정">{d.score === null ? '—' : `${d.score} · ${DISTRIBUTION_LABEL[d.level]}`}</Cell></div>
          </Block>
        </div>
      </details>
    </aside>
  );
}
