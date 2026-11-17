/**
 * 목표가 후보 chart: hourly candles with the target levels laid over them as translucent bands (same recipe as the 타점
 * chart — lightweight-charts candles, DOM bands placed with `priceToCoordinate`), a label on the right price axis for the
 * levels that matter, and the explanation as hover text (the crosshair reads the price under the pointer; nothing is
 * written over the candles). Read-only.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FlowTargetsView } from '../../../shared/flow-types';
import { chartText, readChartTheme } from '../replay/chartTheme';
import type { CandleColors } from '../replay/history';
import { precisionOf, useThemeTick } from '../replay/ReplayChart';
import '../sr/sr.css';
import { levelHover, price } from './flowModel';

type LWC = typeof import('lightweight-charts');
type Time = import('lightweight-charts').UTCTimestamp;

export interface BandSpec { id: string; lo: number; hi: number; cls: string; axis: string | null; hover: string }

/** Everything the chart draws as a band, in one list: levels, the typed entry / stop, the partial-profit zone. */
export function bandsOf(t: FlowTargetsView): BandSpec[] {
  const out: BandSpec[] = t.levels.map((l) => ({ id: l.id, lo: l.lo, hi: l.hi, cls: `${l.kind} ${l.side}`, axis: l.kind === 'hvn' ? null : l.kind === 'r' ? l.label : null, hover: levelHover(l) }));
  if (t.plan) {
    const half = t.plan.entry * 0.0012;
    out.push({ id: 'entry', lo: t.plan.entry - half, hi: t.plan.entry + half, cls: 'entry', axis: '진입', hover: `진입 ${price(t.plan.entry)} (${t.plan.dir === 'long' ? '롱' : '숏'})` });
    out.push({ id: 'stop', lo: t.plan.stop - half, hi: t.plan.stop + half, cls: 'stop', axis: '손절', hover: `손절 ${price(t.plan.stop)} · 1R = ${price(t.plan.risk)}` });
  }
  if (t.zone) out.push({ id: 'zone', lo: t.zone.lo, hi: t.zone.hi, cls: 'zone', axis: null, hover: `플로우 약화 (${t.weakness.signals.filter((s) => s.on).map((s) => s.label).join(' · ')}) → 부분 익절 구간 ${price(t.zone.lo)}–${price(t.zone.hi)}` });
  return out;
}

/** The chart's 주기 switch. */
export type Tf = '1m' | '5m' | '15m' | '1h' | '4h';
export const TFS: readonly Tf[] = ['1m', '5m', '15m', '1h', '4h'];
export const DEFAULT_TF: Tf = '5m';
/** Default zoom per period: the recent stretch a person reads, in hours (never `fitContent()` over days of bars). */
export const TF_HOURS: Record<Tf, number> = { '1m': 3, '5m': 8, '15m': 12, '1h': 72, '4h': 96 };
const TF_MS: Record<Tf, number> = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000 };

/** 4 h bars built from the hourly ones (UTC-aligned buckets, like the exchange's 4 h bars). */
export function aggregate4h(hourly: FlowTargetsView['candles']): FlowTargetsView['candles'] {
  const out: FlowTargetsView['candles'] = [];
  for (const [t, o, h, l, c] of hourly) {
    const b = Math.floor(t / TF_MS['4h']) * TF_MS['4h'], last = out[out.length - 1];
    if (last && last[0] === b) { last[2] = Math.max(last[2], h); last[3] = Math.min(last[3], l); last[4] = c; } else out.push([b, o, h, l, c]);
  }
  return out;
}

/** The candles for period `tf`: its own series when the server sent enough bars, else the nearest one that exists (15 m, then hourly). */
export function chartCandles(t: FlowTargetsView, tf: Tf = '15m'): FlowTargetsView['candles'] {
  const own = tf === '1m' ? t.candles1 : tf === '5m' ? t.candles5 : tf === '15m' ? t.candles15 : tf === '1h' ? t.candles : aggregate4h(t.candles);
  if (own && own.length >= 8) return own;
  return t.candles15 && t.candles15.length >= 8 ? t.candles15 : t.candles;
}

/** Remembered period per symbol (this browser only). */
export function readTf(symbol: string, store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): Tf {
  try { const v = store?.getItem(`flow.tf.${symbol}`); return TFS.includes(v as Tf) ? (v as Tf) : DEFAULT_TF; } catch { return DEFAULT_TF; }
}
export function saveTf(symbol: string, tf: Tf, store: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): void {
  try { store?.setItem(`flow.tf.${symbol}`, tf); } catch { /* private mode: the choice just isn't remembered */ }
}

/** Default zoom: the last `hours` of bars (plus a little room on the right) — never `fitContent()`, which squeezes days of bars into the box. */
export function recentRange(candles: FlowTargetsView['candles'], hours = 12): { from: number; to: number } {
  const n = candles.length;
  if (n < 2) return { from: 0, to: Math.max(0, n - 1) };
  const step = Math.max(1, (candles[n - 1]![0] - candles[0]![0]) / (n - 1)), bars = Math.max(8, Math.round((hours * 3_600_000) / step));
  return { from: Math.max(0, n - 1 - bars), to: n - 1 + 5 };
}

/** Axis labels closer than this (px) would print over each other. */
export const AXIS_GAP = 18;
export interface AxisLabel { id: string; y: number | null; title: string; /** 0 = most important (entry / stop), then R targets, then swings. */ rank: number }

/**
 * Which right-axis labels to print at the current zoom, and with what title. The live price label always wins; a label
 * that would touch it is hidden (its dotted line stays). Of two labels that would touch each other the more important one
 * stays and takes the other's name (`이전 고점 · 1.5R`). Off-screen labels are hidden. id → title, or null = hidden.
 */
export function resolveAxisLabels(labels: readonly AxisLabel[], lastY: number | null, plotH: number, gap = AXIS_GAP): Map<string, string | null> {
  const out = new Map<string, string | null>(), taken: { y: number; id: string | null }[] = lastY === null ? [] : [{ y: lastY, id: null }];
  const order = [...labels].sort((a, b) => a.rank - b.rank || (lastY === null || a.y === null || b.y === null ? 0 : Math.abs(a.y - lastY) - Math.abs(b.y - lastY)));
  for (const l of order) {
    if (l.y === null || l.y < 0 || l.y > plotH) { out.set(l.id, null); continue; }
    const hit = taken.find((t) => Math.abs(t.y - l.y!) < gap);
    if (!hit) { taken.push({ y: l.y, id: l.id }); out.set(l.id, l.title); continue; }
    out.set(l.id, null);
    if (hit.id !== null) { const cur = out.get(hit.id); if (cur && !cur.split(' · ').includes(l.title)) out.set(hit.id, `${cur} · ${l.title}`); }
  }
  return out;
}

export function TargetChart({ targets, candleColors, tf = DEFAULT_TF, height = 340 }: { targets: FlowTargetsView; candleColors: CandleColors; tf?: Tf; height?: number }) {
  const el = useRef<HTMLDivElement | null>(null), layer = useRef<HTMLDivElement | null>(null), tip = useRef<HTMLDivElement | null>(null);
  const [lwc, setLwc] = useState<LWC | null>(null), [loadError, setLoadError] = useState<string | null>(null);
  const themeTick = useThemeTick();
  // the snapshot is re-read every few seconds: only redraw when what is drawn changed
  // The chart is rebuilt only when its frame changes (period, bands, theme); new bars go in through `setData` so a zoom the user made survives the 3 s polls.
  const shown = chartCandles(targets, tf), last = shown[shown.length - 1];
  const sig = useMemo(() => JSON.stringify([tf, shown.length > 0, bandsOf(targets).map((b) => [b.id, b.lo, b.hi])]), [targets, tf, shown.length]);
  const dataSig = useMemo(() => JSON.stringify([tf, shown.length, last]), [tf, shown.length, last]);
  const latest = useRef(targets); latest.current = targets;
  const live = useRef<{ setData: () => void; place: () => void } | null>(null);

  useEffect(() => {
    let alive = true;
    import('lightweight-charts').then((m) => { if (alive) setLwc(m); }, () => { if (alive) setLoadError('차트 모듈을 불러오지 못했어요 · 새로고침'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const host = el.current, lay = layer.current, tipEl = tip.current, t = latest.current;
    if (!lwc || !host || !lay || !tipEl || chartCandles(t, tf).length === 0) return;
    const theme = readChartTheme(host, candleColors);
    const { createChart, CandlestickSeries, ColorType, CrosshairMode, LineStyle } = lwc;
    const cs0 = chartCandles(t, tf), precision = precisionOf(cs0[cs0.length - 1]![4]);
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: theme.bg }, textColor: theme.muted, ...chartText(theme), attributionLogo: false },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderColor: theme.border, scaleMargins: { top: 0.08, bottom: 0.08 }, minimumWidth: 72 },
      timeScale: { borderColor: theme.border, timeVisible: true, secondsVisible: false, rightOffset: 5, minBarSpacing: 1 },
      localization: { locale: 'ko-KR' },
      crosshair: { mode: CrosshairMode.Normal },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    });
    const candle = chart.addSeries(CandlestickSeries, {
      upColor: theme.up, downColor: theme.down, borderVisible: false, wickUpColor: theme.up, wickDownColor: theme.down,
      priceLineVisible: true, lastValueVisible: true, priceFormat: { type: 'price', precision, minMove: Math.pow(10, -precision) },
    });
    const setData = () => { const cs = chartCandles(latest.current, tf); candle.setData(cs.map(([ms, o, h, l, c]) => ({ time: Math.floor(ms / 1000) as Time, open: o, high: h, low: l, close: c }))); };
    setData();
    chart.timeScale().setVisibleLogicalRange(recentRange(cs0, TF_HOURS[tf]));

    const specs = bandsOf(t);
    // right-axis labels: only the levels worth reading off the axis (R targets, entry, stop, the nearest swing each way)
    const nearest = (side: 'up' | 'down') => t.levels.filter((l) => l.kind === 'swing' && l.side === side).sort((a, b) => Math.abs(a.price - t.candles[t.candles.length - 1]![4]) - Math.abs(b.price - t.candles[t.candles.length - 1]![4]))[0];
    const axisFor = new Map<string, string>();
    for (const b of specs) if (b.axis) axisFor.set(b.id, b.axis);
    for (const l of [nearest('up'), nearest('down')]) if (l) axisFor.set(l.id, l.side === 'up' ? '이전 고점' : '이전 저점');
    const rankOf = (b: BandSpec) => (b.id === 'entry' || b.id === 'stop' ? 0 : b.cls.startsWith('r') ? 1 : 2);
    const lines = specs.filter((b) => axisFor.has(b.id)).map((b) => ({ b, rank: rankOf(b), title: axisFor.get(b.id)!, shown: '' as string | null, line: candle.createPriceLine({
      price: (b.lo + b.hi) / 2, color: b.cls.startsWith('stop') ? theme.down : b.cls.startsWith('r') || b.cls.startsWith('entry') ? theme.up : theme.muted,
      lineWidth: 1, lineStyle: rankOf(b) === 2 ? LineStyle.Dashed : LineStyle.Dotted, axisLabelVisible: true, title: axisFor.get(b.id)!,
    }) }));
    // labels that would print over each other (or over the live price) are merged / hidden at every zoom
    const placeLabels = (plotH: number) => {
      const cs = chartCandles(latest.current, tf), lastY = cs.length ? candle.priceToCoordinate(cs[cs.length - 1]![4]) : null;
      const pick = resolveAxisLabels(lines.map((x) => ({ id: x.b.id, y: candle.priceToCoordinate((x.b.lo + x.b.hi) / 2), title: x.title, rank: x.rank })), lastY, plotH);
      for (const x of lines) {
        const t = pick.get(x.b.id) ?? null;
        if (t === x.shown) continue;
        x.shown = t;
        x.line.applyOptions({ axisLabelVisible: t !== null, title: t ?? '' });
      }
    };

    const nodes = specs.map((b) => { const d = document.createElement('div'); d.className = `fw-band ${b.cls}`; d.dataset.id = b.id; lay.append(d); return { b, d }; });
    let alive = true;
    const place = () => {
      if (!alive) return;
      const axisH = chart.timeScale().height(), plotH = Math.max(0, host.clientHeight - axisH);
      lay.style.width = `${Math.max(0, host.clientWidth - chart.priceScale('right').width())}px`;
      lay.style.bottom = `${axisH}px`;
      placeLabels(plotH);
      for (const { b, d } of nodes) {
        const top = candle.priceToCoordinate(b.hi), bottom = candle.priceToCoordinate(b.lo);
        if (top === null || bottom === null || Math.max(top, bottom) < 0 || Math.min(top, bottom) >= plotH) { d.style.display = 'none'; continue; }
        d.style.display = '';
        d.style.top = `${Math.min(top, bottom)}px`;
        d.style.height = `${Math.max(3, Math.abs(bottom - top))}px`;
      }
    };
    place();
    live.current = { setData, place };
    const raf = requestAnimationFrame(place);
    let moveRaf = 0;
    const onMove = () => { place(); cancelAnimationFrame(moveRaf); moveRaf = requestAnimationFrame(place); };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onMove);
    // hover: which bands sit under the pointer (±5 px) → their text in a small tooltip, never over the candles' own area by default
    chart.subscribeCrosshairMove((p) => {
      if (!p.point) { tipEl.style.display = 'none'; return; }
      const hit = nodes.filter(({ b }) => { const a = candle.priceToCoordinate(b.hi), z = candle.priceToCoordinate(b.lo); return a !== null && z !== null && p.point!.y >= Math.min(a, z) - 5 && p.point!.y <= Math.max(a, z) + 5; });
      if (hit.length === 0) { tipEl.style.display = 'none'; return; }
      tipEl.textContent = hit.map(({ b }) => b.hover).join('\n');
      tipEl.style.display = 'block';
      tipEl.style.top = `${Math.max(0, p.point.y - 8)}px`;
    });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { cancelAnimationFrame(moveRaf); moveRaf = requestAnimationFrame(place); }) : null;
    ro?.observe(host);
    return () => {
      alive = false; live.current = null; cancelAnimationFrame(raf); cancelAnimationFrame(moveRaf); ro?.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onMove);
      for (const { d } of nodes) d.remove();
      chart.remove();
    };
  }, [lwc, sig, tf, candleColors, themeTick]);

  useEffect(() => { live.current?.setData(); live.current?.place(); }, [dataSig]);

  return (
    <div className="sr-chart fw-chart" style={{ height }} data-testid="fw-target-chart">
      <div ref={el} className="sr-canvas" />
      <div ref={layer} className="sr-bands" aria-hidden="true" />
      <div ref={tip} className="fw-tip" role="tooltip" />
      {!lwc && <div className="sr-chart-wait" role="status">{loadError ?? '차트 준비 중…'}</div>}
    </div>
  );
}
