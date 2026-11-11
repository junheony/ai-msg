/**
 * (hotfix4: rows are now edge-style 「라벨 + 한 줄 요약」 — see the `fw-er` rules in flow.css; the older notes below describe the former grid.)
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
const Row = ({ id, label, t = '', title, children }: { id: string; label: string; t?: Tn; title?: string; children: React.ReactNode }) => (
  <li className={`fw-er ${t}`.trim()} data-testid={id} title={title}><b>{label}</b><span>{children}</span></li>
);
const step = (v: FlowSymbolView, side: 'up' | 'down', key: FlowSweepStep['key']): FlowSweepStep | null => v.driver.sweep?.[side].steps.find((s) => s.key === key) ?? null;
const cost = (s: FlowSweepStep | null): string => (s ? sweepCostText(s) : '—');

export function FlowRail({ v, mm = [] }: { v: FlowSymbolView; mm?: readonly MmEdgeItem[] }) {
  const w = v.windows, f = v.fundingView, d = v.driver.distribution, wk = v.targets.weakness, L = v.large;
  const oiRow = (win: '5m' | '15m' | '1h') => v.oiPrice.find((r) => r.window === win) ?? null;
  const nearest = (side: 'ask' | 'bid') => v.walls.filter((x) => x.side === side).sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist))[0] ?? null;
  const events = [
    ...v.events.map((e) => ({ at: e.at, label: EVENT_LABEL[e.kind], t: eventTone(e.kind) as Tn, text: eventText(e) })),
    ...v.wallEvents.filter((e) => e.kind !== 'appear').map((e) => { const x = wallEventText(e); return { at: e.at, label: `벽 ${x.label}`, t: x.tone as Tn, text: x.text }; }),
  ].sort((a, b) => b.at - a.at).slice(0, 5);
  const oi5 = oiRow('5m'), oi1 = oiRow('1h');
  const oiPart = (k: string, r: ReturnType<typeof oiRow>) => (r ? `${k} ${pct(r.oi, 2)} (가격 ${pct(r.price, 2)})${r.kind ? ` ${OI_SHORT[r.kind]}` : ''}` : `${k} —`);
  const dep = (p: number) => (v.depth ?? []).find((b) => Math.round(b.pct * 100) === p);
  const depText = (p: number) => { const b = dep(p); return b ? `±${p}% 매수 ${b.truncated ? '≥' : ''}${usdt(b.bid)} · 매도 ${b.truncated ? '≥' : ''}${usdt(b.ask)}` : `±${p}% —`; };
  const largeText = (k: '5m' | '15m', x: typeof L.m5) => `${k === '5m' ? '5분' : '15분'} 매수 ${usdt(x.buy)} · 매도 ${usdt(x.sell)}`;
  const wallText = (sd: 'ask' | 'bid') => { const x = nearest(sd); return x ? `${price(x.price)} (${pct(x.dist, 1)}) ${usdt(x.notional)}` : '—'; };
  const sweepT = (k: 'p2' | 'p5') => `±${k === 'p2' ? 2 : 5}% 위 ${cost(step(v, 'up', k))} · 아래 ${cost(step(v, 'down', k))}`;
  const netTone = tone(w?.m5?.net);
  const row = (id: string, label: string, text: string, t: Tn = '', title?: string) => <Row key={id} id={id} label={label} t={t} title={title}>{text}</Row>;

  return (
    <aside className="fw-rail" aria-label="핵심 숫자" data-testid="fw-rail">
      <ul className="fw-rcore" data-testid="fw-rail-core">
        {row('fw-rb-net', '순매수', `5분 ${usdt(w?.m5?.net, true)} · 1시간 ${usdt(w?.h1?.net, true)}`, netTone, w?.m5 ? `1분 ${usdt(w.m1?.net, true)} · 매수 ${usdt(w.m5.buy)} · 매도 ${usdt(w.m5.sell)}` : undefined)}
        {row('fw-rb-oi', 'OI', `${v.oi.value === null ? '—' : `$${usdt(v.oi.value)}`} · ${oiPart('5분', oi5)} · ${oiPart('1시간', oi1)}`, oi5?.kind ? OI_KIND_TONE[oi5.kind] as Tn : '', oi5?.kind ? OI_KIND_LABEL[oi5.kind] : undefined)}
        {row('fw-rb-depth', '깊이', depText(2), '', [1, 2, 5].map(depText).join('\n'))}
        {row('fw-rb-sweep', '스윕', sweepT('p2'), '', `${sweepT('p5')} (추정)`)}
        {row('fw-rb-funding', '펀딩', `${pct(v.funding.rate, 4)} · 프리미엄 ${pct(f.premium, 3)}`, tone(v.funding.rate), fundingNote(f) || undefined)}
        {row('fw-rb-large', '큰 체결', largeText('5m', L.m5), '', largeText('15m', L.m15))}
        {row('fw-rb-wall', '가까운 벽', `위 ${wallText('ask')} · 아래 ${wallText('bid')}`)}
        {row('fw-rb-dist', '분산', d.score === null ? '—' : `${d.score} · ${DISTRIBUTION_LABEL[d.level]}`, DISTRIBUTION_TONE[d.level] as Tn, '추정')}
        {wk.active && row('fw-rb-weak', '약화', `${wk.dir === 'long' ? '롱' : '숏'} ${wk.score}/3${v.targets.zone ? ` · 익절 ${price(v.targets.zone.lo)}–${price(v.targets.zone.hi)}` : ''}`, 'warn')}
        {mm.map((e) => <Row key={e.key} id="fw-rb-mm" label={e.label} t={e.tone as Tn} title={`${e.label} · ${e.text} (추정)`}>{e.text}</Row>)}
      </ul>
      <section className="fw-rb" data-testid="fw-rb-events" aria-label="최근 이벤트">
        <h5>최근 이벤트</h5>
        <ul>
          {events.length === 0 && <li className="fw-er"><b>—</b><span>아직 없어요</span></li>}
          {events.map((e) => <li className={`fw-er ${e.t}`} key={`${e.at}${e.label}${e.text}`} data-testid="fw-rb-event" title={`${clock(e.at)} ${e.label} · ${e.text}`}><b>{clock(e.at).slice(0, 5)}</b><span>{e.label} · {e.text}</span></li>)}
        </ul>
      </section>
    </aside>
  );
}
