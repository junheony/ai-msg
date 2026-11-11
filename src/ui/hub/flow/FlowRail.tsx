/**
 * L2 core-number rail — always drawn beside the chart (never hidden, never collapsed): taker net 1m/5m/1h, OI × price, funding / premium,
 * ±1/2/5 % depth, nearest walls, sweep cost up / down, big trades 5m/15m, the distribution score and the last five events.
 * One line per figure, no wrapping, fixed-width number columns; what is not readable yet is `—`. Full book, liquidation clusters,
 * the whole event list and the case study stay in the folded 상세 bar.
 */
import type { MmEdgeItem } from './mmEdge';
import type { FlowSymbolView, FlowSweepStep } from '../../../shared/flow-types';
import { clock, DISTRIBUTION_LABEL, DISTRIBUTION_TONE, EVENT_LABEL, eventText, eventTone, fundingNote, OI_KIND_LABEL, OI_KIND_TONE, pct, price, sweepCostText, tone, usdt, wallEventText, wallSideLabel } from './flowModel';

type Tn = 'pos' | 'neg' | 'warn' | '';
/** Short forms for the narrow OI column (the full word is the cell's tooltip). */
const OI_SHORT: Record<NonNullable<FlowSymbolView['oiPrice'][number]['kind']>, string> = { 'short-cover': '숏커버', 'new-long': '신규롱', 'new-short': '신규숏', 'long-liq': '롱청산', flat: '작음' };
const Cell = ({ children, t = '', title }: { children: React.ReactNode; t?: Tn; title?: string }) => <span className={t} title={title}>{children}</span>;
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

  return (
    <aside className="fw-rail" aria-label="핵심 숫자" data-testid="fw-rail">
      <div className="fw-rcol">
        <Block id="net" title="순매수 (테이커)" cols="30px 1fr">
          {([['1m', w?.m1], ['5m', w?.m5], ['1h', w?.h1]] as const).map(([k, x]) => (
            <div className="r" key={k} data-testid={`fw-rb-net-${k}`}><span>{k}</span><Cell t={tone(x?.net)} title={x ? `매수 ${usdt(x.buy)} · 매도 ${usdt(x.sell)}` : undefined}>{usdt(x?.net, true)}</Cell></div>
          ))}
        </Block>
        <Block id="oi" title={`OI ${v.oi.value === null ? '—' : `$${usdt(v.oi.value)}`} × 가격`} cols="28px 1fr 1fr 42px" head={['', 'OI', '가격', '해석']}>
          {(['5m', '15m', '1h'] as const).map((k) => {
            const r = oiRow(k);
            return (
              <div className="r" key={k} data-testid={`fw-rb-oi-${k}`}>
                <span>{k}</span><Cell t={tone(r?.oi)}>{pct(r?.oi, 2)}</Cell><Cell t={tone(r?.price)}>{pct(r?.price, 2)}</Cell>
                <Cell t={r?.kind ? OI_KIND_TONE[r.kind] : ''} title={r?.kind ? OI_KIND_LABEL[r.kind] : undefined}>{r?.kind ? OI_SHORT[r.kind] : '—'}</Cell>
              </div>
            );
          })}
        </Block>
        <Block id="fund" title="펀딩 · 프리미엄 · 분산" cols="52px 1fr">
          <div className="r" data-testid="fw-rb-funding"><span>펀딩</span><Cell t={tone(v.funding.rate)} title={fundingNote(f) || undefined}>{pct(v.funding.rate, 4)}</Cell></div>
          <div className="r" data-testid="fw-rb-premium"><span>프리미엄</span><Cell t={tone(f.premium)}>{pct(f.premium, 3)}</Cell></div>
          <div className="r" data-testid="fw-rb-dist"><span>분산</span><Cell t={DISTRIBUTION_TONE[d.level]} title="추정">{d.score === null ? '—' : `${d.score} · ${DISTRIBUTION_LABEL[d.level]}`}</Cell></div>
          {wk.active && <div className="r" data-testid="fw-rb-weak"><span>약화</span><Cell t="warn">{wk.dir === 'long' ? '롱' : '숏'} {wk.score}/3{v.targets.zone ? ` · 익절 ${price(v.targets.zone.lo)}–${price(v.targets.zone.hi)}` : ''}</Cell></div>}
        </Block>
      </div>
      <div className="fw-rcol">
        <Block id="depth" title="깊이 (USDT)" cols="30px 1fr 1fr" head={['', '매수', '매도']}>
          {(v.depth ?? []).map((b) => (
            <div className="r" key={b.pct} data-testid={`fw-rb-depth-${Math.round(b.pct * 100)}`}><span>±{Math.round(b.pct * 100)}%</span><Cell t="pos">{b.truncated ? '≥' : ''}{usdt(b.bid)}</Cell><Cell t="neg">{b.truncated ? '≥' : ''}{usdt(b.ask)}</Cell></div>
          ))}
          {!v.depth && [1, 2, 5].map((p) => <div className="r" key={p} data-testid={`fw-rb-depth-${p}`}><span>±{p}%</span><span>—</span><span>—</span></div>)}
        </Block>
        <Block id="sweep" title="스윕 비용 (추정)" cols="30px 1fr 1fr" head={['', '위 ↑', '아래 ↓']}>
          {(['p2', 'p5'] as const).map((k) => (
            <div className="r" key={k} data-testid={`fw-rb-sweep-${k}`}><span>±{k === 'p2' ? 2 : 5}%</span><Cell>{cost(step(v, 'up', k))}</Cell><Cell>{cost(step(v, 'down', k))}</Cell></div>
          ))}
        </Block>
        <Block id="wall" title="가까운 벽 (USDT)" cols="30px 1fr 44px 46px">
          {([['ask', nearest('ask')], ['bid', nearest('bid')]] as const).map(([sd, x]) => (
            <div className="r" key={sd} data-testid={`fw-rb-wall-${sd}`}>
              <span>{wallSideLabel(sd).slice(0, 2)}</span>{x ? <><Cell>{price(x.price)}</Cell><Cell t={tone(x.dist)}>{pct(x.dist, 1)}</Cell><Cell>{usdt(x.notional)}</Cell></> : <><span>—</span><span>—</span><span>—</span></>}
            </div>
          ))}
        </Block>
        <Block id="large" title="큰 체결 (USDT)" cols="30px 1fr 1fr" head={['', '매수', '매도']}>
          {([['5m', L.m5], ['15m', L.m15]] as const).map(([k, x]) => (
            <div className="r" key={k} data-testid={`fw-rb-large-${k}`}><span>{k}</span><Cell t="pos" title={`${x.buyCount}건`}>{usdt(x.buy)}</Cell><Cell t="neg" title={`${x.sellCount}건`}>{usdt(x.sell)}</Cell></div>
          ))}
        </Block>
      </div>
      {mm.length > 0 && (
        <Block id="mm" title="MM 신호 (추정 · 실측 표시)" cols="46px 1fr">
          {mm.map((e) => <div className="r" key={e.key} data-testid="fw-rb-mm" title={`${e.label} · ${e.text}`}><span>{e.label}</span><Cell t={e.tone}>{e.text}</Cell></div>)}
        </Block>
      )}
      <Block id="events" title="최근 이벤트" cols="58px 62px 1fr">
        {events.length === 0 && <div className="r"><span>—</span></div>}
        {events.map((e) => <div className="r" key={`${e.at}${e.label}${e.text}`} data-testid="fw-rb-event" title={`${clock(e.at)} ${e.label} · ${e.text}`}><span>{clock(e.at).slice(0, 5)}</span><Cell t={e.t}>{e.label}</Cell><span>{e.text}</span></div>)}
      </Block>
    </aside>
  );
}
