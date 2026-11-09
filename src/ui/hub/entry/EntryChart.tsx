/**
 * The 타점 chart: the lab feed's candles (1h or 4h) with the moving averages as thin, faint line series, the near-price
 * zones (SR + 매물대 + 주봉, already merged to ≤ 2 per side by entryModel.mergeBands) as plain translucent DOM bands with
 * no text — a band names itself only while the crosshair is on it — and the plan (entry · stop · targets) as thin
 * coloured price lines whose only text is a small tag on the right price axis, de-overlapped (entryModel.resolveLabels).
 * The owner's 2026-11-10 report was "차트가 뭐 보이질 않아": the old labels stacked over the candles. The first view is
 * the last 120 bars with the price range fitted to the candles plus the plan levels (the averages never stretch it).
 * Pan/zoom as in SrChart (view-only); every overlay is re-placed with `priceToCoordinate` on each move.
 * The chart is read-only: no series is editable, nothing is sent.
 */
import { useEffect, useRef, useState } from 'react';
import { chartText, readChartTheme, withAlpha } from '../replay/chartTheme';
import type { CandleColors } from '../replay/history';
import { precisionOf, useThemeTick } from '../replay/ReplayChart';
import { srTick } from '../sr/SrChart';
import type { CycleLevel } from '../../../shared/entry-plan';
import { resolveLabels, type ChartBand, type FcvBar } from './entryModel';

type LWC = typeof import('lightweight-charts');
type Time = import('lightweight-charts').UTCTimestamp;

export type LineId = 'ema50' | 'ema200' | 'vwma';
export interface ChartLine { id: LineId; values: readonly (number | null)[] }
export type PlanKind = 'entry' | 'sl' | 't1' | 't2';
/** `label` is the full text (axis-tag tooltip); the tag itself shows only the kind and the price. */
export interface PlanLine { id: string; kind: PlanKind; price: number; label: string }
export interface EntryChartProps { bars: readonly FcvBar[]; forming: boolean; lines: readonly ChartLine[]; bands: readonly ChartBand[]; plan: readonly PlanLine[]; /** The prior cycle's profile levels: faint bands in their own colour, named on the right axis only, shown only while in view. */ cycle?: readonly CycleLevel[]; candleColors: CandleColors; height?: number }

const KST = 'Asia/Seoul';
const fmtFull = new Intl.DateTimeFormat('en-GB', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const NARROW_PX = 480;
/** Bars shown at first (the rest are a drag away); the finder's 4h levels come from 300 bars, the chart feed holds 500. */
export const VISIBLE_BARS = 120;
const LINE_SERIES_INDEX: Record<LineId, number> = { ema50: 0, ema200: 1, vwma: 2 };
const LINE_ALPHA = 0.45;
export const PLAN_TAG: Record<PlanKind, string> = { entry: '진입', sl: '손절', t1: '1차', t2: '2차' };

const NO_CYCLE: readonly CycleLevel[] = [];
const CYCLE_TAG: Record<CycleLevel['kind'], string> = { poc: '전POC', vah: '전VAH', val: '전VAL', hvn: '전매물', top: '전고점' };
const CYCLE_INK = '#9d8cff';

export function EntryChart({ bars, forming, lines, bands, plan, cycle = NO_CYCLE, candleColors, height = 420 }: EntryChartProps) {
  const el = useRef<HTMLDivElement | null>(null);
  const layer = useRef<HTMLDivElement | null>(null);
  const axis = useRef<HTMLDivElement | null>(null);
  const [lwc, setLwc] = useState<LWC | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const themeTick = useThemeTick();

  useEffect(() => {
    let alive = true;
    import('lightweight-charts').then((m) => { if (alive) setLwc(m); }, () => { if (alive) setLoadError('차트 모듈을 불러오지 못했어요 · 새로고침'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const host = el.current; const over = layer.current; const tags = axis.current;
    if (!lwc || !host || !over || !tags || bars.length === 0) return;
    const theme = readChartTheme(host, candleColors);
    const { createChart, CandlestickSeries, LineSeries, ColorType, CrosshairMode, LineStyle, TickMarkType } = lwc;
    const sorted = [...bars].sort((a, b) => a[0] - b[0]).filter((b, i, arr) => i === 0 || b[0] !== arr[i - 1]![0]);
    const last = sorted[sorted.length - 1]![4];
    const precision = precisionOf(last);
    let narrow = host.clientWidth < NARROW_PX;
    const tickMarkFormatter = (t: Time, type: import('lightweight-charts').TickMarkType) => srTick((t as number) * 1000, type === TickMarkType.Time || type === TickMarkType.TimeWithSeconds, narrow);
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: theme.bg }, textColor: theme.muted, ...chartText(theme), attributionLogo: false },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderColor: theme.border, scaleMargins: { top: 0.06, bottom: 0.06 }, minimumWidth: narrow ? 74 : 86 },
      timeScale: { borderColor: theme.border, timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 6, minBarSpacing: 1.5, tickMarkMaxCharacterLength: 12, tickMarkFormatter },
      localization: { timeFormatter: (t: Time) => fmtFull.format(new Date((t as number) * 1000)), locale: 'ko-KR' },
      crosshair: { mode: CrosshairMode.Normal },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    });
    const priceFormat = { type: 'price' as const, precision, minMove: Math.pow(10, -precision) };
    // fit = the candles in view + every plan level (a target off-screen would hide the plan's shape); bands and averages never stretch it
    const planPrices = plan.map((p) => p.price).filter((v) => Number.isFinite(v));
    const candle = chart.addSeries(CandlestickSeries, {
      upColor: theme.up, downColor: theme.down, borderVisible: false, wickUpColor: theme.up, wickDownColor: theme.down, priceLineVisible: true, priceLineWidth: 1, lastValueVisible: false, priceFormat,
      autoscaleInfoProvider: (base: () => import('lightweight-charts').AutoscaleInfo | null) => {
        const r = base();
        if (!r || !r.priceRange || planPrices.length === 0) return r;
        return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...planPrices), maxValue: Math.max(r.priceRange.maxValue, ...planPrices) } };
      },
    });
    const times = sorted.map((b) => Math.floor(b[0] / 1000) as Time);
    candle.setData(sorted.map((b, i) => ({ time: times[i]!, open: b[1], high: b[2], low: b[3], close: b[4] })));
    // the line arrays are indexed like the feed's bars (same order); a dropped duplicate shifts nothing that matters here
    for (const ln of lines) {
      const s = chart.addSeries(LineSeries, { color: withAlpha(theme.series[LINE_SERIES_INDEX[ln.id] % theme.series.length]!, LINE_ALPHA), lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat, autoscaleInfoProvider: () => null });
      const data: { time: Time; value: number }[] = [];
      for (let i = 0; i < sorted.length && i < ln.values.length; i++) { const v = ln.values[i]; if (v !== null && v !== undefined && Number.isFinite(v)) data.push({ time: times[i]!, value: v }); }
      s.setData(data);
    }
    // fixed meaning, not the candle convention: entry = the surface's strongest ink (white on dark), stop = red, targets = green
    const planColor: Record<PlanKind, string> = { entry: theme.dark ? '#ffffff' : theme.text, sl: theme.series[7]!, t1: theme.series[2]!, t2: theme.series[2]! };
    for (const p of plan) candle.createPriceLine({ price: p.price, color: withAlpha(planColor[p.kind], p.kind === 'entry' ? 0.85 : 0.9), lineWidth: 1, lineStyle: p.kind === 't1' || p.kind === 't2' ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: false, title: '' });
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, sorted.length - VISIBLE_BARS), to: sorted.length + 6 });

    const bandNodes = bands.map((b) => {
      const d = document.createElement('div');
      d.className = `en-band ${b.side}`;
      over.append(d);
      return { b, d };
    });
    const cycleNodes = cycle.map((c) => {
      const d = document.createElement('div');
      d.className = 'en-cycle';
      over.append(d);
      return { c, d };
    });
    const tip = document.createElement('div');
    tip.className = 'en-band-tip';
    tip.style.display = 'none';
    over.append(tip);
    const fmt = (v: number) => v.toFixed(precision);
    const tagItems = [
      ...plan.map((p) => ({ id: p.id, kind: p.kind as PlanKind | 'last' | 'cycle', price: p.price, text: `${PLAN_TAG[p.kind]} ${fmt(p.price)}`, title: p.label, bg: planColor[p.kind], fg: p.kind === 'entry' ? theme.bg : '#ffffff' })),
      ...cycle.map((c, i) => ({ id: `c${i}`, kind: 'cycle' as PlanKind | 'last' | 'cycle', price: c.price, text: `${CYCLE_TAG[c.kind]} ${fmt(c.price)}`, title: `이전 사이클 ${c.kind.toUpperCase()} ${fmt(c.lo)}–${fmt(c.hi)}`, bg: withAlpha(CYCLE_INK, 0.55), fg: '#ffffff' })),
      { id: 'last', kind: 'last' as const, price: last, text: fmt(last), title: `마지막 ${fmt(last)}`, bg: sorted[sorted.length - 1]![4] >= sorted[sorted.length - 1]![1] ? theme.up : theme.down, fg: '#ffffff' },
    ];
    const tagNodes = tagItems.map((t) => {
      const d = document.createElement('div');
      d.className = `en-tag ${t.kind}`;
      d.textContent = t.text;
      d.title = t.title;
      d.style.background = t.bg;
      d.style.color = t.fg;
      tags.append(d);
      return { t, d };
    });
    let alive = true;
    let hot: ChartBand | null = null;
    const place = () => {
      if (!alive) return;
      const axisW = chart.priceScale('right').width();
      const w = Math.max(0, host.clientWidth - axisW);
      const axisH = chart.timeScale().height();
      const plotH = Math.max(0, host.clientHeight - axisH);
      over.style.width = `${w}px`;
      over.style.bottom = `${axisH}px`;
      tags.style.width = `${axisW}px`;
      tags.style.bottom = `${axisH}px`;
      for (const { b, d } of bandNodes) {
        const top = candle.priceToCoordinate(b.hi); const bottom = candle.priceToCoordinate(b.lo);
        if (top === null || bottom === null || Math.min(top, bottom) >= plotH || Math.max(top, bottom) <= 0) { d.style.display = 'none'; continue; }
        d.style.display = '';
        d.style.top = `${Math.min(top, bottom)}px`;
        d.style.height = `${Math.max(3, Math.abs(bottom - top))}px`;
        d.classList.toggle('hot', b === hot);
      }
      for (const { c, d } of cycleNodes) {
        const top = candle.priceToCoordinate(c.hi); const bottom = candle.priceToCoordinate(c.lo);
        if (top === null || bottom === null || Math.min(top, bottom) >= plotH || Math.max(top, bottom) <= 0) { d.style.display = 'none'; continue; }
        d.style.display = '';
        d.style.top = `${Math.min(top, bottom)}px`;
        d.style.height = `${Math.max(2, Math.abs(bottom - top))}px`;
      }
      const want = tagNodes.flatMap(({ t, d }) => {
        const y = candle.priceToCoordinate(t.price); const h = d.offsetHeight || 15;
        // a prior-cycle level is context: off the plot it is simply not named, unlike a plan level that pins to the edge
        if (t.kind === 'cycle' && (y === null || y - h / 2 < 0 || y + h / 2 > plotH)) { d.style.display = 'none'; return []; }
        d.style.display = '';
        return [{ id: t.id, y: (y ?? -1e9) - h / 2, h, d }];
      });
      const placed = resolveLabels(want.map(({ id, y, h }) => ({ id, y, h })), plotH, 1);
      for (const r of placed) {
        const n = want.find((x) => x.id === r.id)!;
        n.d.style.top = `${r.y}px`;
        n.d.dataset.pinned = r.pinned ?? '';
      }
    };
    // hover: the band under the crosshair lights up and names its sources; nothing is written on the chart otherwise
    const onCross = (param: import('lightweight-charts').MouseEventParams) => {
      const y = param.point?.y;
      const price = y === undefined ? null : candle.coordinateToPrice(y);
      const next = price === null ? null : bands.find((b) => price >= b.lo && price <= b.hi) ?? null;
      if (next === hot) return;
      hot = next;
      if (next) {
        const top = candle.priceToCoordinate(next.hi);
        tip.textContent = `${next.side === 'above' ? '위' : '아래'} · ${next.label}`;
        tip.title = next.title;
        tip.style.top = `${Math.max(0, (top ?? 0) - 18)}px`;
        tip.style.display = '';
      } else tip.style.display = 'none';
      place();
    };
    chart.subscribeCrosshairMove(onCross);
    place();
    const raf = requestAnimationFrame(place);
    let moveRaf = 0;
    const onMove = () => { place(); cancelAnimationFrame(moveRaf); moveRaf = requestAnimationFrame(place); };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onMove);
    let roRaf = 0;
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      const n = host.clientWidth < NARROW_PX;
      if (n !== narrow) { narrow = n; chart.applyOptions({ timeScale: { tickMarkFormatter }, rightPriceScale: { minimumWidth: narrow ? 74 : 86 } }); }
      cancelAnimationFrame(roRaf); roRaf = requestAnimationFrame(place);
    }) : null;
    ro?.observe(host);
    return () => {
      alive = false;
      cancelAnimationFrame(raf); cancelAnimationFrame(roRaf); cancelAnimationFrame(moveRaf);
      ro?.disconnect();
      chart.unsubscribeCrosshairMove(onCross);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onMove);
      for (const { d } of bandNodes) d.remove();
      for (const { d } of tagNodes) d.remove();
      for (const { d } of cycleNodes) d.remove();
      tip.remove();
      chart.remove();
    };
  }, [lwc, bars, lines, bands, plan, cycle, candleColors, themeTick]);

  return (
    <div className="en-chart" style={{ height }} data-testid="en-chart" data-forming={forming ? 'true' : 'false'}>
      <div ref={el} className="sr-canvas" />
      <div ref={layer} className="en-layer" aria-hidden="true" />
      <div ref={axis} className="en-axis" aria-hidden="true" />
      {!lwc && <div className="sr-chart-wait" role="status">{loadError ?? '차트 준비 중…'}</div>}
    </div>
  );
}
