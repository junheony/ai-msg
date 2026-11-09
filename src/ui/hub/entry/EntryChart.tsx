/**
 * The 타점 chart: the lab feed's candles (1h or 4h) with the moving averages as line series, the near-price zones as
 * DOM bands and the plan (entry · stop · targets) as dashed price lines whose labels sit at the plot's right edge with
 * collisions resolved (entryModel.resolveLabels) — the original page drew each label at its own price and they
 * overlapped. Pan/zoom as in SrChart (view-only); every overlay is re-placed with `priceToCoordinate` on each move.
 * The chart is read-only: no series is editable, nothing is sent.
 */
import { useEffect, useRef, useState } from 'react';
import { chartText, readChartTheme } from '../replay/chartTheme';
import type { CandleColors } from '../replay/history';
import { precisionOf, useThemeTick } from '../replay/ReplayChart';
import { srTick } from '../sr/SrChart';
import { resolveLabels, type FcvBar, type PriceBand } from './entryModel';

type LWC = typeof import('lightweight-charts');
type Time = import('lightweight-charts').UTCTimestamp;

export type LineId = 'ema50' | 'ema200' | 'vwma';
export interface ChartLine { id: LineId; values: readonly (number | null)[] }
export type PlanKind = 'entry' | 'sl' | 't1' | 't2';
export interface PlanLine { id: string; kind: PlanKind; price: number; label: string }
export interface EntryChartProps { bars: readonly FcvBar[]; forming: boolean; lines: readonly ChartLine[]; bands: readonly PriceBand[]; plan: readonly PlanLine[]; candleColors: CandleColors; height?: number }

const KST = 'Asia/Seoul';
const fmtFull = new Intl.DateTimeFormat('en-GB', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const NARROW_PX = 480;
/** Bars shown at first (the rest are a drag away); the finder's 4h levels come from 300 bars, the chart feed holds 500. */
const VISIBLE_BARS = 150;
const LINE_SERIES_INDEX: Record<LineId, number> = { ema50: 0, ema200: 1, vwma: 2 };

export function EntryChart({ bars, forming, lines, bands, plan, candleColors, height = 420 }: EntryChartProps) {
  const el = useRef<HTMLDivElement | null>(null);
  const layer = useRef<HTMLDivElement | null>(null);
  const [lwc, setLwc] = useState<LWC | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const themeTick = useThemeTick();

  useEffect(() => {
    let alive = true;
    import('lightweight-charts').then((m) => { if (alive) setLwc(m); }, () => { if (alive) setLoadError('차트 모듈을 불러오지 못했어요 · 새로고침'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const host = el.current; const over = layer.current;
    if (!lwc || !host || !over || bars.length === 0) return;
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
      rightPriceScale: { borderColor: theme.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: theme.border, timeVisible: true, secondsVisible: false, rightOffset: 8, barSpacing: 6, minBarSpacing: 2, tickMarkMaxCharacterLength: 12, tickMarkFormatter },
      localization: { timeFormatter: (t: Time) => fmtFull.format(new Date((t as number) * 1000)), locale: 'ko-KR' },
      crosshair: { mode: CrosshairMode.Normal },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    });
    const priceFormat = { type: 'price' as const, precision, minMove: Math.pow(10, -precision) };
    const candle = chart.addSeries(CandlestickSeries, { upColor: theme.up, downColor: theme.down, borderVisible: false, wickUpColor: theme.up, wickDownColor: theme.down, priceLineVisible: true, lastValueVisible: true, priceFormat });
    const times = sorted.map((b) => Math.floor(b[0] / 1000) as Time);
    candle.setData(sorted.map((b, i) => ({ time: times[i]!, open: b[1], high: b[2], low: b[3], close: b[4] })));
    // the line arrays are indexed like the feed's bars (same order); a dropped duplicate shifts nothing that matters here
    for (const ln of lines) {
      const s = chart.addSeries(LineSeries, { color: theme.series[LINE_SERIES_INDEX[ln.id] % theme.series.length]!, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat });
      const data: { time: Time; value: number }[] = [];
      for (let i = 0; i < sorted.length && i < ln.values.length; i++) { const v = ln.values[i]; if (v !== null && v !== undefined && Number.isFinite(v)) data.push({ time: times[i]!, value: v }); }
      s.setData(data);
    }
    const planColor: Record<PlanKind, string> = { entry: theme.accent, sl: theme.down, t1: theme.up, t2: theme.up };
    for (const p of plan) candle.createPriceLine({ price: p.price, color: planColor[p.kind], lineWidth: 1, lineStyle: p.kind === 'entry' ? LineStyle.Solid : LineStyle.Dashed, axisLabelVisible: false, title: '' });
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, sorted.length - VISIBLE_BARS), to: sorted.length + 8 });

    const bandNodes = bands.map((b) => {
      const d = document.createElement('div');
      d.className = `en-band ${b.kind}`;
      d.title = b.title;
      const s = document.createElement('span'); s.textContent = b.label; d.append(s);
      over.append(d);
      return { b, d };
    });
    const labelNodes = plan.map((p) => {
      const d = document.createElement('div');
      d.className = `en-lab ${p.kind}`;
      d.textContent = p.label;
      over.append(d);
      return { p, d };
    });
    let alive = true;
    const place = () => {
      if (!alive) return;
      const w = Math.max(0, host.clientWidth - chart.priceScale('right').width());
      const axisH = chart.timeScale().height();
      const plotH = Math.max(0, host.clientHeight - axisH);
      over.style.width = `${w}px`;
      over.style.bottom = `${axisH}px`;
      for (const { b, d } of bandNodes) {
        const top = candle.priceToCoordinate(b.hi); const bottom = candle.priceToCoordinate(b.lo);
        if (top === null || bottom === null || Math.min(top, bottom) >= plotH || Math.max(top, bottom) <= 0) { d.style.display = 'none'; continue; }
        d.style.display = '';
        d.style.top = `${Math.min(top, bottom)}px`;
        d.style.height = `${Math.max(3, Math.abs(bottom - top))}px`;
      }
      const want = labelNodes.map(({ p, d }) => { const y = candle.priceToCoordinate(p.price); const h = d.offsetHeight || 16; return { id: p.id, y: (y ?? -1e9) - h / 2, h, d }; });
      const placed = resolveLabels(want.map(({ id, y, h }) => ({ id, y, h })), plotH);
      for (const r of placed) {
        const n = want.find((x) => x.id === r.id)!;
        n.d.style.top = `${r.y}px`;
        n.d.dataset.pinned = r.pinned ?? '';
      }
    };
    place();
    const raf = requestAnimationFrame(place);
    let moveRaf = 0;
    const onMove = () => { place(); cancelAnimationFrame(moveRaf); moveRaf = requestAnimationFrame(place); };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onMove);
    let roRaf = 0;
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      const n = host.clientWidth < NARROW_PX;
      if (n !== narrow) { narrow = n; chart.applyOptions({ timeScale: { tickMarkFormatter } }); }
      cancelAnimationFrame(roRaf); roRaf = requestAnimationFrame(place);
    }) : null;
    ro?.observe(host);
    return () => {
      alive = false;
      cancelAnimationFrame(raf); cancelAnimationFrame(roRaf); cancelAnimationFrame(moveRaf);
      ro?.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onMove);
      for (const { d } of bandNodes) d.remove();
      for (const { d } of labelNodes) d.remove();
      chart.remove();
    };
  }, [lwc, bars, lines, bands, plan, candleColors, themeTick]);

  return (
    <div className="en-chart" style={{ height }} data-testid="en-chart" data-forming={forming ? 'true' : 'false'}>
      <div ref={el} className="sr-canvas" />
      <div ref={layer} className="en-layer" aria-hidden="true" />
      {!lwc && <div className="sr-chart-wait" role="status">{loadError ?? '차트 준비 중…'}</div>}
    </div>
  );
}
