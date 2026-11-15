import { useEffect, useState, type ReactNode } from 'react';
import type { HubCardItem, HubChartSeries, HubImage, HubSection, HubStep } from '../../shared/hub-types';
import { TabRunButton } from './controls/TabButtons';
import { ExternalIcon } from './HubIcons';
import { STATE_LABEL, stateClass } from './modes';
import { ownerText } from '../../shared/devtext';
import { OwnerSays } from './OwnerSays';
import './hub-sections.css';

/* ───────── helpers ───────── */

/** A compact number for an axis tick: 1.2억 / 35만 are the collector's job; here 1.2M / 35K / 0.8 / −12. */
export function tick(v: number): string {
  const a = Math.abs(v);
  const s = v < 0 ? '−' : '';
  if (a >= 1e9) return `${s}${trim(a / 1e9)}B`;
  if (a >= 1e6) return `${s}${trim(a / 1e6)}M`;
  if (a >= 1e3) return `${s}${trim(a / 1e3)}K`;
  if (a >= 100) return `${s}${Math.round(a)}`;
  return `${s}${trim(a)}`;
}
const trim = (n: number): string => (n >= 100 ? String(Math.round(n)) : n >= 10 ? n.toFixed(1).replace(/\.0$/, '') : n.toFixed(2).replace(/\.?0+$/, ''));

/** The value at a point, for the legend and the hover readout. */
function val(v: number | null | undefined, unit?: string): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  // three significant digits or so: 233.68s → 234s, 14.62% → 14.6%, 0.0012% stays visible; the branch is picked from
  // the rounded value, so 99.96 reads 100 (not 100.0) and 999.7 reads 1K like 1000 does
  const r = Number.isInteger(v) || Math.abs(v) < 0.01 ? v : Number(v.toPrecision(3));
  const a = Math.abs(r);
  const t = a >= 1000 ? tick(r) : (Number.isInteger(r) ? String(r) : a >= 100 ? String(Math.round(r)) : a >= 10 ? r.toFixed(1) : a >= 0.01 ? r.toFixed(2) : r.toPrecision(2)).replace('-', '−');
  // a currency sign leads the number (−$60.2K, not −60.2K$); a word unit follows it
  if (unit === '$') return t.startsWith('−') ? `−$${t.slice(1)}` : `$${t}`;
  // a symbol unit hugs the number (2.5억, 40%); a spelled-out one gets a space (−585 히트 점수)
  return unit ? (/^[가-힯]{3,}|\s/.test(unit) ? `${t} ${unit}` : `${t}${unit}`) : t;
}

/** Nice axis bounds: at most four ticks, the zero line inside when asked. */
export function axis(min: number, max: number, zero: boolean, ymin?: number): { lo: number; hi: number; ticks: number[] } {
  let lo = ymin !== undefined ? ymin : min;
  let hi = max;
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (hi === lo) { hi = lo + (Math.abs(lo) || 1); }
  const span = hi - lo;
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let t = start; t <= hi + step * 0.001 && ticks.length < 8; t += step) if (t >= lo - step * 0.001) ticks.push(+t.toFixed(10));
  if (ymin === undefined) lo = Math.min(lo, ticks[0] ?? lo);
  hi = Math.max(hi, ticks[ticks.length - 1] ?? hi);
  return { lo, hi, ticks };
}

/**
 * The container's width, live (ResizeObserver when the browser has one; the fallback is the width jsdom reports: 0 → 640).
 * A callback ref, so an element that appears only on a later render (a chart whose data arrived late) is still measured.
 */
function useWidth<T extends HTMLElement>(fallback = 640): [(el: T | null) => void, number] {
  const [el, ref] = useState<T | null>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!el) return;
    const read = () => { const x = el.getBoundingClientRect().width; if (x > 0) setW(x); };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, w];
}

const COLOR: Record<NonNullable<HubChartSeries['color']>, string> = { accent: 'var(--accent)', ok: 'var(--hub-ok)', warn: 'var(--hub-warn)', bad: 'var(--hub-bad)', muted: 'var(--faint)' };
const PALETTE: NonNullable<HubChartSeries['color']>[] = ['accent', 'ok', 'warn', 'bad', 'muted'];
const colorOf = (s: HubChartSeries, i: number): string => COLOR[s.color ?? PALETTE[i % PALETTE.length]!];

/* ───────── sparkline (cards) ───────── */

export function Spark({ values, unit, label }: { values: (number | null)[]; unit?: string; label?: string }) {
  const W = 160; const H = 36;
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null && Number.isFinite(p[1]));
  if (pts.length < 2) return <div className="hs-spark empty">{label ?? ''} 자료 없음</div>;
  const lo = Math.min(...pts.map((p) => p[1])); const hi = Math.max(...pts.map((p) => p[1]));
  const sx = (i: number) => (i / Math.max(1, values.length - 1)) * (W - 2) + 1;
  const sy = (v: number) => (hi === lo ? H / 2 : H - 3 - ((v - lo) / (hi - lo)) * (H - 6));
  const d = pts.map((p, k) => `${k ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(' ');
  const first = pts[0]![1]; const last = pts[pts.length - 1]![1];
  const up = last >= first;
  return (
    <div className="hs-spark" title={`${label ?? ''} ${val(first, unit)} → ${val(last, unit)}`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"><path d={d} fill="none" stroke={up ? 'var(--hub-ok)' : 'var(--hub-bad)'} strokeWidth="1.6" vectorEffect="non-scaling-stroke" /></svg>
      <span className="hs-spark-l">{label && <span className="k">{label}</span>}<b className={up ? 'ok' : 'bad'}>{val(last, unit)}</b></span>
    </div>
  );
}

/* ───────── cards ───────── */

export function Cards({ s }: { s: Extract<HubSection, { kind: 'cards' }> }) {
  if (s.items.length === 0) return <div className="sec-empty">항목 없음</div>;
  return (
    <div className={`hs-cards cols${s.cols ?? (s.items.length >= 3 ? 3 : 2)}`}>
      {s.items.map((c, i) => <Card key={i} c={c} />)}
    </div>
  );
}

function Card({ c }: { c: HubCardItem }) {
  return (
    <article className={`hs-card ${c.state ? stateClass(c.state) : ''}`} aria-label={c.title}>
      <div className="hs-card-top">
        <h4>{ownerText(c.title)}</h4>
        {c.badge && <span className={`hs-badge${c.badgeTone ? ` ${c.badgeTone}` : ''}`}>{ownerText(c.badge)}</span>}
        {c.state && <span className={`hub-st ${stateClass(c.state)}`}><i />{STATE_LABEL[c.state]}</span>}
      </div>
      {c.sub && <p className="hs-card-sub"><OwnerSays text={c.sub} /></p>}
      {c.rows.length > 0 && (
        <dl className={`hs-rows${c.stack ? ' stack' : ''}`}>
          {c.rows.map((r, i) => <div key={i}><dt>{ownerText(r.label)}</dt><dd className={r.status ?? ''}>{typeof r.value === 'string' ? ownerText(r.value) : r.value}</dd></div>)}
        </dl>
      )}
      {c.spark && <Spark values={c.spark.values} {...(c.spark.unit ? { unit: c.spark.unit } : {})} {...(c.spark.label ? { label: c.spark.label } : {})} />}
      {c.note && <p className="hs-card-note"><OwnerSays text={c.note} /></p>}
      {c.run && <div className="hs-card-run"><TabRunButton mode={c.run.mode} itemKey={c.run.key} title={c.run.title} brief={c.run.brief} {...(c.run.why ? { why: c.run.why } : {})} {...(c.run.label ? { label: c.run.label } : {})} what="읽기 전용 분석·백테스트를 새 작업으로 시작해요. 끝나면 이 탭에 결과 카드가 생겨요." /></div>}
      {c.detail && <details className="hs-card-detail"><summary>근거</summary><pre>{c.detail}</pre></details>}
      {c.links && c.links.length > 0 && (
        <div className="hs-card-links">
          {c.links.map((l) => <a key={l.href} className="hub-open" href={l.href} target="_blank" rel="noopener noreferrer">{l.label} <ExternalIcon /></a>)}
        </div>
      )}
    </article>
  );
}

/* ───────── chart (pure SVG) ───────── */

const PAD = { l: 44, r: 12, t: 10, b: 24 };

function tickGlyph(): number {
  const scale = typeof document === 'undefined' ? 1 : Number(getComputedStyle(document.documentElement).getPropertyValue('--font-scale')) || 1;
  return 13 * scale * 0.62;
}

export function Chart({ s }: { s: Extract<HubSection, { kind: 'chart' }> }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = s.x.length;
  const series = s.series.filter((x) => x.values.length > 0);
  const all = series.flatMap((x) => x.values.filter((v): v is number => v !== null && Number.isFinite(v)));
  if (n === 0 || all.length === 0) return <div className="sec-empty">자료 없음</div>;
  const H = 220;
  const W = Math.max(240, width);
  const pw = W - PAD.l - PAD.r; const ph = H - PAD.t - PAD.b;
  const bars = series.filter((x) => x.style === 'bar');
  // a bar's length means something only from zero
  const ax = axis(Math.min(...all), Math.max(...all), !!s.zero || bars.length > 0, s.ymin);
  const slot = pw / Math.max(1, n);
  // with bars every point sits mid-slot, so the first and last bars stay inside the plot
  const X = (i: number) => PAD.l + (bars.length > 0 ? (i + 0.5) * slot : n === 1 ? pw / 2 : (i / (n - 1)) * pw);
  const Y = (v: number) => PAD.t + ph - ((v - ax.lo) / (ax.hi - ax.lo)) * ph;
  const bw = Math.max(2, Math.min(28, (slot * 0.7) / Math.max(1, bars.length)));
  // x labels: at most ~6, always the last, never touching (width estimated from the tick font: 13px × the app's font
  // scale, a glyph ~0.62em wide — trading sets the ticks in the wider body face).
  const lw = Math.max(...s.x.map((l) => l.length)) * tickGlyph();
  const step = bars.length > 0 || n === 1 ? slot : pw / (n - 1);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 90))), Math.ceil((lw + 12) / step));
  const lab = (i: number): { x: number; anchor: 'start' | 'middle' | 'end'; l: number; r: number } => {
    if (bars.length > 0) { const x = Math.max(PAD.l + lw / 2, Math.min(W - PAD.r - lw / 2, X(i))); return { x, anchor: 'middle', l: x - lw / 2, r: x + lw / 2 }; }
    const anchor = i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle';
    const x = X(i);
    return { x, anchor, l: anchor === 'end' ? x - lw : anchor === 'start' ? x : x - lw / 2, r: anchor === 'end' ? x : anchor === 'start' ? x + lw : x + lw / 2 };
  };
  const lastL = lab(n - 1).l;
  // each kept label clears the one before it too: the first is anchored at its start, so a centred second one a step
  // later could still overlap it
  const labelIdx: number[] = [];
  for (let i = 0; i < n - 1; i += every) if (lab(i).r + 12 <= lastL && (!labelIdx.length || lab(labelIdx.at(-1)!).r + 12 <= lab(i).l)) labelIdx.push(i);
  labelIdx.push(n - 1);
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = bars.length > 0 ? Math.floor((px - PAD.l) / slot) : Math.round(((px - PAD.l) / pw) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const hv = hover === null ? n - 1 : hover;
  return (
    <div className="hs-chart" ref={ref} data-testid="hub-chart">
      <div className="hs-legend">
        {series.map((x, i) => <span key={x.name} className="hs-leg"><i style={{ background: colorOf(x, i) }} className={x.style === 'bar' ? 'sq' : ''} />{x.name} <b>{val(x.values[hv], s.unit)}</b></span>)}
        <span className="hs-leg at">{s.x[hv]}</span>
      </div>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={s.title} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ax.ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={Y(t)} y2={Y(t)} className={t === 0 ? 'hs-zero' : 'hs-grid'} />
            <text x={PAD.l - 6} y={Y(t) + 3.5} className="hs-tick" textAnchor="end">{tick(t)}</text>
          </g>
        ))}
        {labelIdx.map((i) => { const p = lab(i); return <text key={i} x={p.x} y={H - 6} className="hs-tick x" textAnchor={p.anchor}>{s.x[i]}</text>; })}
        {bars.map((x, k) => {
          const c = colorOf(x, series.indexOf(x));
          const base = Y(Math.max(ax.lo, Math.min(ax.hi, 0)));
          return x.values.map((v, i) => {
            if (v === null || !Number.isFinite(v)) return null;
            const y = Y(v);
            const x0 = X(i) - (bars.length * bw) / 2 + k * bw;
            return <rect key={`${k}-${i}`} x={x0} y={Math.min(y, base)} width={bw} height={Math.max(1, Math.abs(base - y))} fill={c} opacity={hover === null || hover === i ? 0.85 : 0.45} rx={1} />;
          });
        })}
        {series.filter((x) => x.style !== 'bar').map((x, k) => {
          const c = colorOf(x, series.indexOf(x));
          const segs: string[] = [];
          let pen = false;
          x.values.forEach((v, i) => {
            if (v === null || !Number.isFinite(v)) { pen = false; return; }
            segs.push(`${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`);
            pen = true;
          });
          const hvv = x.values[hv];
          return (
            <g key={k}>
              <path d={segs.join(' ')} fill="none" stroke={c} strokeWidth={1.8} strokeLinejoin="round" />
              {hvv !== null && hvv !== undefined && Number.isFinite(hvv) && <circle cx={X(hv)} cy={Y(hvv)} r={3.2} fill={c} stroke="var(--bg-raised)" strokeWidth={1.5} />}
            </g>
          );
        })}
        {hover !== null && <line x1={X(hv)} x2={X(hv)} y1={PAD.t} y2={PAD.t + ph} className="hs-cursor" />}
      </svg>
    </div>
  );
}

/* ───────── steps (pipeline) ───────── */

const STEP_KO: Record<HubStep['state'], string> = { done: '완료', active: '진행 중', todo: '대기', blocked: '차단' };

export function Steps({ s }: { s: Extract<HubSection, { kind: 'steps' }> }) {
  if (s.items.length === 0) return <div className="sec-empty">단계 없음</div>;
  return (
    <ol className="hs-steps" aria-label={s.title}>
      {s.items.map((st, i) => (
        <li key={i} className={st.state} aria-label={`${st.label} · ${STEP_KO[st.state]}`}>
          <span className="hs-step-dot"><i>{st.state === 'done' ? '✓' : st.state === 'blocked' ? '!' : i + 1}</i></span>
          <span className="hs-step-l">{st.label}</span>
          <span className="hs-step-s">{STEP_KO[st.state]}</span>
          {st.hint && <span className="hs-step-h">{st.hint}</span>}
        </li>
      ))}
    </ol>
  );
}

/* ───────── images (thumbnails, videos, playable builds) ───────── */

const VIDEO_RE = /\.(mp4|webm|mov)(\?|$)/i;

export function Images({ s }: { s: Extract<HubSection, { kind: 'images' }> }) {
  if (s.items.length === 0) return <div className="sec-empty">이미지 없음</div>;
  return (
    <div className="hs-images">
      {s.items.map((im, i) => <Thumb key={i} im={im} />)}
    </div>
  );
}

function Thumb({ im }: { im: HubImage }) {
  const kind = im.kind ?? (VIDEO_RE.test(im.src) ? 'video' : 'image');
  const href = im.href ?? im.src;
  let body: ReactNode;
  if (kind === 'video') body = <video className="hs-media" src={im.src} preload="metadata" controls muted playsInline />;
  else if (kind === 'html') body = <a className="hs-media hs-play" href={href} target="_blank" rel="noopener noreferrer"><span>▶ 새 탭에서 열기</span></a>;
  else body = <a href={href} target="_blank" rel="noopener noreferrer"><img className="hs-media" src={im.src} alt={im.label} loading="lazy" decoding="async" /></a>;
  return (
    <figure className={`hs-thumb ${kind}`}>
      {body}
      <figcaption><span>{im.label}</span><a className="hub-open ext" href={href} target="_blank" rel="noopener noreferrer">열기 <ExternalIcon /></a></figcaption>
    </figure>
  );
}

/* ───────── kvgrid (label · meaning · aligned number) ───────── */

export function KvGrid({ s }: { s: Extract<HubSection, { kind: 'kvgrid' }> }) {
  if (s.rows.length === 0) return <div className="sec-empty">자료 없음</div>;
  return (
    <div className="hs-kvgrid" role="table" aria-label={s.title}>
      {s.rows.map((r, i) => (
        <div key={i} className={`hs-kvrow ${r.status ?? ''}`} role="row">
          <span className="hs-kv-l" role="cell">{r.label}</span>
          <span className="hs-kv-d" role="cell">{r.desc ?? ''}</span>
          <span className="hs-kv-v" role="cell">{r.value}</span>
          <span className="hs-kv-s" role="cell">{r.sub ?? ''}</span>
        </div>
      ))}
    </div>
  );
}

export type LiveSec = Extract<HubSection, { kind: 'live' }>;

/** 「자동 조정」 한 줄: 최근 변경 · 유지/되돌림 · 다음 점검. 엔진이 안 쓰면 줄 없음. */
export function LoopLine({ loop }: { loop: LiveSec['loop'] }) {
  if (!loop) return null;
  return (
    <p className="d strat lv-loop" data-testid="live-loop"><span className="d-k">자동 조정</span> {loop.change}{loop.verdict && <span className={`lv-verdict${loop.verdict === '되돌림' ? ' rev' : ''}`}>{loop.verdict}</span>}{loop.next && <span className="lv-basis">다음 점검 {loop.next}</span>}</p>
  );
}

/**
 * 실계좌 LIVE card: badge + engine state + stale warning, ≤5 key numbers in one row, then the coin table (보유액 · 기준액 · 차이 · 미체결).
 * Real and test look different at a glance (data-real). `lead`: the conclusion and 현재 전략 are already the page's first two lines (QUANT), so the card does not repeat them.
 */
export function LiveCard({ s, lead = false }: { s: LiveSec; lead?: boolean }) {
  const inv = s.inventory;
  return (
    <div className={`lv-card ${s.real ? 'real' : 'test'}${s.warn ? ' stale' : ''}`} data-testid="live-card" data-real={s.real ? 'true' : 'false'}>
      <div className="lv-top">
        <span className={`lv-badge ${s.real ? 'real' : 'test'}`} data-testid="live-badge">{s.badge}</span>
        <span className={`lv-eng ${s.engine.tone}`} data-testid="live-engine">엔진 {s.engine.state}{s.engine.reason ? ` — ${s.engine.reason}` : ''}<span className="lv-up"> · {s.engine.uptime === '수집 전' ? '가동 시간 수집 전' : `${s.engine.uptime} 가동`}</span></span>
        {s.warn && <span className="lv-warn" role="alert">{s.warn}</span>}
      </div>
      {!lead && <p className="lv-concl">{s.conclusion}</p>}
      {s.nums.length > 0 && (
        <div className="lv-nums">
          {s.nums.map((n) => (
            <div key={n.label} className={`lv-num${n.missing ? ' missing' : ''}`}>
              <span className="lv-l">{n.label}</span><b className="lv-v">{n.value}</b>{n.sub && <span className="lv-s">{n.sub}</span>}
            </div>
          ))}
        </div>
      )}
      {s.residual && <p className={`lv-resid ${s.residual.tone}`} data-testid="live-residual">{s.residual.text}</p>}
      {!lead && <p className="lv-strat" data-testid="live-strategy"><b>현재 전략</b>{s.strategy.text}{s.strategy.basis && <span className="lv-basis">{s.strategy.basis}</span>}</p>}
      {!lead && <LoopLine loop={s.loop} />}
      {inv && <LiveInventory s={s} />}
    </div>
  );
}

/** 코인별 보유 재고 표 + 기준 재고 변경 접힘. LiveCard 와 QUANT 머리(QuantHero)가 같이 쓴다. */
export function LiveInventory({ s }: { s: LiveSec }) {
  const inv = s.inventory;
  if (!inv) return null;
  return (
    <div className="lv-inv">
      <table className="lv-inv-t">
        <caption className="lv-inv-h">보유 재고 <span>코인별 · 원</span></caption>
        <thead><tr><th scope="col">코인</th><th scope="col">보유액</th><th scope="col">기준액</th><th scope="col">차이</th>{inv.showOrders && <th scope="col" className="oo">미체결</th>}</tr></thead>
        <tbody>
          {inv.rows.map((r) => (
            <tr key={r.coin}><th scope="row">{r.coin}</th><td>{r.hold}</td><td>{r.base}</td><td className="df">{r.diff}</td>{inv.showOrders && <td className="oo">{r.orders}</td>}</tr>
          ))}
        </tbody>
        <tfoot><tr className="sum"><th scope="row">합계</th><td>{inv.total.hold}</td><td>{inv.total.base}</td><td className="df">{inv.total.diff}</td>{inv.showOrders && <td className="oo" />}</tr></tfoot>
      </table>
      <p className="lv-tip">{inv.tip}</p>
      {s.baseChanges && (
        <details className="lv-bc" data-testid="live-base-changes">
          <summary>기준 재고 변경 {s.baseChanges.count}건</summary>
          <table className="lv-inv-t lv-bc-t">
            <thead><tr><th scope="col">시각</th><th scope="col">코인</th><th scope="col">전</th><th scope="col">후</th></tr></thead>
            <tbody>{s.baseChanges.rows.map((r, i) => <tr key={i}><th scope="row">{r.at}</th><td>{r.coin}</td><td>{r.before}</td><td>{r.after}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </div>
  );
}

type BoardSec = Extract<HubSection, { kind: 'board' }>;
type LogSec = Extract<HubSection, { kind: 'log' }>;

/** 전략 현황판: one block per strategy; every line wraps, none is cut. */
export function Board({ s }: { s: BoardSec }) {
  return (
    <div className="bd-list">
      {s.rows.map((r) => (
        <div key={r.name} className={`bd-row ${r.tone}`} data-testid="board-row">
          <div className="bd-head"><b className="bd-name">{r.name}</b><span className={`bd-stage ${r.tone}`}>{r.stage}</span></div>
          <div className="bd-line bd-concl">{r.conclusion}</div>
          {s.decideFirst && r.decide && <dl className="bd-kv"><dt>정하실 일</dt><dd className="need">{r.decide}</dd></dl>}
          {r.numbers.length > 0 && <div className="bd-nums">{r.numbers.map((n) => <span key={n.text} className="bd-num">{n.text}{n.stale && <em className="bd-stale">{n.stale}</em>}</span>)}</div>}
          <dl className="bd-kv">
            <dt>다음 할 일</dt><dd>{r.next}</dd>
            {!s.decideFirst && <><dt>정하실 일</dt><dd className={r.decide === '없음' ? 'none' : 'need'}>{r.decide}</dd></>}
          </dl>
        </div>
      ))}
    </div>
  );
}

/** 진행 기록: one line per task — click to unfold what was checked and the evidence. Running ones first. */
export function Log({ s }: { s: LogSec }) {
  const running = s.rows.filter((r) => r.running);
  const done = s.rows.filter((r) => !r.running);
  const rowsOf = (rows: LogSec['rows']) => rows.map((r, i) => (
    <details key={`${r.at}-${r.title}-${i}`} className={`lg-row ${r.tone}`} data-testid="log-row">
      <summary>
        <span className="lg-at">{r.at}</span>
        <span className="lg-title">{r.title}</span>
        <span className={`lg-result ${r.tone}`}>{r.result}</span>
        <span className="lg-nums">{r.numbers.join(' · ')}</span>
      </summary>
      <dl className="lg-detail">{r.detail.map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}</dl>
    </details>
  ));
  return (
    <div className="lg-list">
      <div className="lg-colhead"><span>날짜·시각</span><span>무엇을 확인했나</span><span>결과</span><span>핵심 숫자</span></div>
      {running.length > 0 && <div className="lg-group">진행 중 ({running.length})</div>}
      {rowsOf(running)}
      {running.length > 0 && done.length > 0 && <div className="lg-group">끝난 작업 ({done.length}) · 최신순</div>}
      {rowsOf(done)}
    </div>
  );
}
