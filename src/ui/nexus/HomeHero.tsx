/**
 * NEXUS 홈 첫 화면 (오너 2026-11-11 "글자만 빽빽, 차트 없음"): 한 줄 판정 + 숫자 세 칸(모의 손익 · 검증된 신호 · 돈 될 기회),
 * 그 아래 차트 세 장(7일 기회 · 7일 모의 손익 · 거래소 유입 12시간). 계산은 homeHero.ts, 자료는 서버 home.week · home.look · home.flows.
 * 차트는 축 하나씩(두 척도를 한 차트에 섞지 않음), 막대마다 마우스를 올리면 그날 숫자, 같은 숫자는 '표로 보기'에도.
 */
import type { ReactNode } from 'react';
import type { NexusHome, NexusWeek } from '../../shared/hub-types';
import { usd } from '../hub/nexusFmt';
import { Go } from '../hub/nexusParts';
import { EV_CLS, dayPnl, ddariEvidence, inflowTop, md, weekCounts, type Evidence } from './homeHero';
import type { Verdict } from './homeVerdict';
import './ev-chip.css';

export const Ev = ({ e }: { e: Evidence }) => <span className={`nxh-ev ${EV_CLS[e]}`}>{e}</span>;
const VKO: Record<string, string> = { bithumb: '빗썸', upbit: '업비트', coinone: '코인원', korbit: '코빗', binance: '바이낸스', bybit: '바이빗', okx: 'OKX' };

function Stat({ k, v, ev, sub, tone, testid, children }: { k: string; v: string; ev: Evidence; sub: ReactNode; tone?: 'pos' | 'neg' | ''; testid: string; children?: ReactNode }) {
  return (
    <div className="nxh-stat" data-testid={testid}>
      <span className="nxh-k">{k} <Ev e={ev} /></span>
      <b className={`nxh-v ${tone ?? ''}`}>{v}</b>
      <span className="nxh-s">{sub}</span>
      {children}
    </div>
  );
}
const tone = (v: number | null | undefined) => (v == null ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : '') as 'pos' | 'neg' | '';

/** 맨 위: 판정 한 줄 + 숫자 세 칸. 서버 헤드라인(숫자 줄)은 '원문'에 접어 둔다. */
export function HomeHero({ v, home, raw }: { v: Verdict; home: NexusHome; raw: ReactNode }) {
  const w = home.week ?? null;
  const dd = w?.ddari ?? null;
  const c = w ? weekCounts(w) : null;
  const opp = home.look?.opp;
  return (
    <section className={`nxh-hero ${v.level}`} data-testid="nx-ov-lead" aria-label="지금">
      <p className="nxh-verdict"><b data-testid="nx-verdict">{v.text}</b> <span className="nxh-why">{v.why}</span> {v.level !== 'ok' && <Go href={v.next.href} className="nxo-cta">{v.next.label}</Go>} {raw}</p>
      <div className="nxh-stats">
        <Stat testid="nx-hero-ddari" k={dd ? `따리 모의 손익 · ${md(dd.day)}` : '따리 모의 손익'} ev={ddariEvidence(w)} v={dd ? usd(dd.usd) : '미측정'} tone={tone(dd?.usd)}
          sub={dd ? <>정산 {dd.n}판{dd.fixed ? ` · ${dd.fixed}판은 안 판 코인을 시가로 쳐서 바로잡음` : ''} · 7일 <span className="nxh-n">{usd(w?.ddari7)}</span></> : '7일 안에 정산된 판 없음'} />
        <Stat testid="nx-hero-sig" k="검증된 신호 7일" ev={c && c.hit + c.miss > 0 ? '확인' : '미확인'} v={w?.sig7 == null ? '미측정' : usd(w.sig7)} tone={tone(w?.sig7)}
          sub={c ? <>신호마다 1천 달러 모의 · 진짜 {c.hit} · 허수 {c.miss}{c.wait ? ` · 채점 대기 ${c.wait}` : ''}</> : '7일 자료 없음'} />
        <Stat testid="nx-look-opp" k="돈 될 기회" ev={opp?.level === 'go' ? '확인' : '미확인'} v={opp?.text ?? '미측정'} sub={opp?.sub ?? '검증 파일 없음'}>
          <span className="nxh-a"><Go href="/arb">기회 자세히</Go></span>
        </Stat>
      </div>
    </section>
  );
}

const W = 320, H = 132, PADL = 34, PADB = 18, PADT = 8;
/** 달러 축 눈금 — 0 은 그냥 "0"("0.00" 아님), 나머지는 $ 뺀 금액. */
export const axUsd = (t: number) => (t === 0 ? '0' : usd(t).replace('$', ''));

/** 축 눈금 2~4개(0 포함), 보기 좋은 값으로 — 범위 안에 0 말고 눈금이 하나는 더 있게(−131~+73 이면 −100 · 0). */
export function ticks(lo: number, hi: number): number[] {
  const span = hi - lo || 1;
  const raw = span / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(Math.round(t * 1e6) / 1e6);
  if (!out.includes(0) && lo <= 0 && hi >= 0) out.push(0);
  return out;
}

function Frame({ title, legend, children, table, testid, note }: { title: string; legend: ReactNode; children: ReactNode; table: ReactNode; testid: string; note?: ReactNode }) {
  return (
    <figure className="nxh-chart" data-testid={testid}>
      <figcaption><b>{title}</b>{note && <span className="nx-dim"> {note}</span>}</figcaption>
      <div className="nxh-legend">{legend}</div>
      {children}
      <details className="nxh-table"><summary>표로 보기</summary>{table}</details>
    </figure>
  );
}

/** 7일 기회: 검증된 신호의 날마다 채점 — 진짜(아래) · 허수·애매 · 채점 대기(빗금) 쌓은 막대. */
export function WeekSignals({ w }: { w: NexusWeek }) {
  const c = weekCounts(w);
  const max = Math.max(1, ...w.days.map((d) => d.hit + d.miss + d.wait));
  const ys = ticks(0, max).filter((t) => Number.isInteger(t));
  const iw = W - PADL - 4, ih = H - PADB - PADT;
  const bw = Math.min(26, iw / w.days.length - 8);
  const y = (v: number) => PADT + ih - (v / max) * ih;
  const seg = (x: number, from: number, n: number, cls: string, top: boolean) => {
    if (n <= 0) return null;
    const y0 = y(from), y1 = y(from + n);
    const h = Math.max(0, y0 - y1 - (top ? 0 : 2)); // 쌓은 칸 사이 2px 틈
    return <rect className={cls} x={x} y={y1} width={bw} height={h} rx={top ? 3 : 0} />;
  };
  return (
    <Frame testid="nx-chart-signals" title="7일 기회" note={w.families.length ? `검증된 신호 ${w.families.join(' · ')}` : '검증된 신호 없음'}
      legend={<><span><i className="nxh-sw hit" />진짜 <b>{c.hit}</b></span><span><i className="nxh-sw miss" />허수·애매 <b>{c.miss}</b></span>{c.wait > 0 && <span><i className="nxh-sw wait" />채점 대기 <b>{c.wait}</b></span>}</>}
      table={<table className="nxo-table"><thead><tr><th>날</th><th className="num">진짜</th><th className="num">허수·애매</th><th className="num">대기</th></tr></thead><tbody>{w.days.map((d) => <tr key={d.d}><td>{md(d.d)}</td><td className="num">{d.hit}</td><td className="num">{d.miss}</td><td className="num">{d.wait}</td></tr>)}</tbody></table>}>
      <svg className="nxh-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`7일 진짜 ${c.hit}, 허수·애매 ${c.miss}, 채점 대기 ${c.wait}`}>
        <defs><pattern id="nxh-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" className="nxh-hatch-l" /></pattern></defs>
        {ys.map((t) => <g key={t}><line className={t === 0 ? 'nxh-base' : 'nxh-grid'} x1={PADL} x2={W - 4} y1={y(t)} y2={y(t)} /><text className="nxh-ax" x={PADL - 6} y={y(t) + 3} textAnchor="end">{t}</text></g>)}
        {w.days.map((d, i) => {
          const x = PADL + (iw / w.days.length) * i + (iw / w.days.length - bw) / 2;
          const tot = d.hit + d.miss + d.wait;
          return (
            <g key={d.d} className="nxh-day">
              <title>{`${md(d.d)} · 진짜 ${d.hit} · 허수·애매 ${d.miss} · 채점 대기 ${d.wait}`}</title>
              <rect className="nxh-hit-area" x={x - 4} y={PADT} width={bw + 8} height={ih} />
              {seg(x, 0, d.hit, 'hit', d.miss + d.wait === 0)}
              {seg(x, d.hit, d.miss, 'miss', d.wait === 0)}
              {seg(x, d.hit + d.miss, d.wait, 'wait', true)}
              {tot === 0 && <text className="nxh-ax" x={x + bw / 2} y={y(0) - 4} textAnchor="middle">0</text>}
              <text className="nxh-ax" x={x + bw / 2} y={H - 4} textAnchor="middle">{i === w.days.length - 1 ? '오늘' : md(d.d)}</text>
            </g>
          );
        })}
      </svg>
    </Frame>
  );
}

/** 7일 모의 손익: 날마다 검증된 신호(1천 달러/신호) 와 따리 — 같은 달러 축, 0 위는 이익, 아래는 손해. 따리는 빗금. */
export function WeekPnl({ w }: { w: NexusWeek }) {
  const vals = w.days.flatMap((d) => [d.sigUsd ?? 0, d.ddariUsd ?? 0]);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const ts = ticks(lo, hi);
  const min = Math.min(lo, ...ts), max = Math.max(hi, ...ts, min + 1);
  const iw = W - PADL - 4, ih = H - PADB - PADT;
  const y = (v: number) => PADT + ((max - v) / (max - min)) * ih;
  const slot = iw / w.days.length;
  const bw = Math.min(12, slot / 2 - 4);
  const bar = (x: number, v: number | null, cls: string) => {
    if (v === null) return null;
    const y0 = y(0), y1 = y(v);
    return <rect className={`${cls} ${v < 0 ? 'neg' : 'pos'}`} x={x} y={Math.min(y0, y1)} width={bw} height={Math.max(1, Math.abs(y1 - y0))} rx={2} />;
  };
  const ev = ddariEvidence(w);
  return (
    <Frame testid="nx-chart-pnl" title="7일 모의 손익" note="실거래 없음"
      legend={<><span><i className="nxh-sw sig" />검증된 신호 <b>{usd(w.sig7)}</b> <Ev e="확인" /></span><span><i className="nxh-sw dd" />따리 <b>{usd(w.ddari7)}</b> <Ev e={ev} /></span></>}
      table={<table className="nxo-table"><thead><tr><th>날</th><th className="num">검증된 신호</th><th className="num">따리</th><th className="num">합</th></tr></thead><tbody>{w.days.map((d) => <tr key={d.d}><td>{md(d.d)}</td><td className="num">{usd(d.sigUsd)}</td><td className="num">{d.ddariUsd === null ? '—' : `${usd(d.ddariUsd)} (${d.ddariN}판${d.ddariFixed ? `, ${d.ddariFixed}판 시가 평가` : ''})`}</td><td className="num">{usd(dayPnl(d))}</td></tr>)}</tbody></table>}>
      <svg className="nxh-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`7일 모의 손익: 검증된 신호 ${usd(w.sig7)}, 따리 ${usd(w.ddari7)}`}>
        <defs><pattern id="nxh-hatch2" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" className="nxh-hatch-d" /></pattern></defs>
        {ts.map((t) => <g key={t}><line className={t === 0 ? 'nxh-base' : 'nxh-grid'} x1={PADL} x2={W - 4} y1={y(t)} y2={y(t)} /><text className="nxh-ax" x={PADL - 6} y={y(t) + 3} textAnchor="end">{axUsd(t)}</text></g>)}
        {w.days.map((d, i) => {
          const x = PADL + slot * i + slot / 2;
          return (
            <g key={d.d} className="nxh-day">
              <title>{`${md(d.d)} · 검증된 신호 ${usd(d.sigUsd)} · 따리 ${d.ddariUsd === null ? '없음' : `${usd(d.ddariUsd)} (${d.ddariN}판)`}`}</title>
              <rect className="nxh-hit-area" x={PADL + slot * i} y={PADT} width={slot} height={ih} />
              {bar(x - bw - 1, d.sigUsd, 'sig')}
              {bar(x + 1, d.ddariUsd, 'dd')}
              <text className="nxh-ax" x={x} y={H - 4} textAnchor="middle">{i === w.days.length - 1 ? '오늘' : md(d.d)}</text>
            </g>
          );
        })}
      </svg>
    </Frame>
  );
}

/** 거래소로 들어간 돈 12시간 — 종목별 가로 막대(큰 순 6개). 감시 지갑 주인은 추정, 체인 입금은 확인. */
export function Inflows({ home }: { home: NexusHome }) {
  const F = home.flows;
  const { rows, total, rest } = inflowTop(F.feed);
  const cap = Math.max(1, ...rows.map((r) => r.usd));
  return (
    <figure className="nxh-chart nxh-inflow" data-testid="nx-chart-inflow">
      <figcaption><b>거래소로 들어간 돈</b><span className="nx-dim"> 12시간 · {F.ok === false ? '원천 못 읽음' : `${F.feed.length}건 ${usd(total)}`}</span></figcaption>
      {rows.length === 0 ? <p className="nx-dim nxh-empty">12시간 안에 감시 지갑·팀 지갑의 거래소 입금 없음</p> : (
        <ul className="nxh-bars" aria-label="종목별 거래소 유입">
          {rows.map((r) => (
            <li key={r.sym} title={`${r.sym} ${usd(r.usd)} · ${r.n}건 · ${r.venues.map((v) => VKO[v] ?? v).join('·')}`}>
              <b className="nxh-bar-k">{r.sym}</b>
              <span className="nxh-bar-t"><i style={{ width: `${Math.max(2, (r.usd / cap) * 100).toFixed(1)}%` }} /></span>
              <span className="nxh-bar-v">{usd(r.usd)} <span className="nx-dim">{r.n}건 · {r.venues.map((v) => VKO[v] ?? v).join('·')}</span> <Ev e={r.ev} /></span>
            </li>
          ))}
        </ul>
      )}
      <p className="nxh-foot nx-dim">{rest > 0 ? `다른 ${rest}종목 더 · ` : ''}감시 지갑 주인은 추정 · <Go href="/coins">지갑 전체</Go></p>
    </figure>
  );
}
