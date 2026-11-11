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

export function TargetChart({ targets, candleColors, height = 340 }: { targets: FlowTargetsView; candleColors: CandleColors; height?: number }) {
  const el = useRef<HTMLDivElement | null>(null), layer = useRef<HTMLDivElement | null>(null), tip = useRef<HTMLDivElement | null>(null);
  const [lwc, setLwc] = useState<LWC | null>(null), [loadError, setLoadError] = useState<string | null>(null);
  const themeTick = useThemeTick();
  // the snapshot is re-read every few seconds: only redraw when what is drawn changed
  const last = targets.candles[targets.candles.length - 1];
  const sig = useMemo(() => JSON.stringify([targets.candles.length, last, bandsOf(targets).map((b) => [b.id, b.lo, b.hi])]), [targets, last]);
  const latest = useRef(targets); latest.current = targets;

  useEffect(() => {
    let alive = true;
    import('lightweight-charts').then((m) => { if (alive) setLwc(m); }, () => { if (alive) setLoadError('차트 모듈을 불러오지 못했어요 · 새로고침'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const host = el.current, lay = layer.current, tipEl = tip.current, t = latest.current;
    if (!lwc || !host || !lay || !tipEl || t.candles.length === 0) return;
    const theme = readChartTheme(host, candleColors);
    const { createChart, CandlestickSeries, ColorType, CrosshairMode, LineStyle } = lwc;
    const precision = precisionOf(t.candles[t.candles.length - 1]![4]);
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: theme.bg }, textColor: theme.muted, ...chartText(theme), attributionLogo: false },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderColor: theme.border, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: theme.border, timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 7, minBarSpacing: 2 },
      localization: { locale: 'ko-KR' },
      crosshair: { mode: CrosshairMode.Normal },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    });
    const candle = chart.addSeries(CandlestickSeries, {
      upColor: theme.up, downColor: theme.down, borderVisible: false, wickUpColor: theme.up, wickDownColor: theme.down,
      priceLineVisible: true, lastValueVisible: true, priceFormat: { type: 'price', precision, minMove: Math.pow(10, -precision) },
    });
    candle.setData(t.candles.map(([ms, o, h, l, c]) => ({ time: Math.floor(ms / 1000) as Time, open: o, high: h, low: l, close: c })));
    chart.timeScale().fitContent();

    const specs = bandsOf(t);
    // right-axis labels: only the levels worth reading off the axis (R targets, entry, stop, the nearest swing each way)
    const nearest = (side: 'up' | 'down') => t.levels.filter((l) => l.kind === 'swing' && l.side === side).sort((a, b) => Math.abs(a.price - t.candles[t.candles.length - 1]![4]) - Math.abs(b.price - t.candles[t.candles.length - 1]![4]))[0];
    const axisFor = new Map<string, string>();
    for (const b of specs) if (b.axis) axisFor.set(b.id, b.axis);
    for (const l of [nearest('up'), nearest('down')]) if (l) axisFor.set(l.id, l.side === 'up' ? '이전 고점' : '이전 저점');
    const lines = specs.filter((b) => axisFor.has(b.id)).map((b) => candle.createPriceLine({
      price: (b.lo + b.hi) / 2, color: b.cls.startsWith('stop') ? theme.down : b.cls.startsWith('r') || b.cls.startsWith('entry') ? theme.up : theme.muted,
      lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: axisFor.get(b.id)!,
    }));
    void lines;

    const nodes = specs.map((b) => { const d = document.createElement('div'); d.className = `fw-band ${b.cls}`; d.dataset.id = b.id; lay.append(d); return { b, d }; });
    let alive = true;
    const place = () => {
      if (!alive) return;
      const axisH = chart.timeScale().height(), plotH = Math.max(0, host.clientHeight - axisH);
      lay.style.width = `${Math.max(0, host.clientWidth - chart.priceScale('right').width())}px`;
      lay.style.bottom = `${axisH}px`;
      for (const { b, d } of nodes) {
        const top = candle.priceToCoordinate(b.hi), bottom = candle.priceToCoordinate(b.lo);
        if (top === null || bottom === null || Math.max(top, bottom) < 0 || Math.min(top, bottom) >= plotH) { d.style.display = 'none'; continue; }
        d.style.display = '';
        d.style.top = `${Math.min(top, bottom)}px`;
        d.style.height = `${Math.max(3, Math.abs(bottom - top))}px`;
      }
    };
    place();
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
      alive = false; cancelAnimationFrame(raf); cancelAnimationFrame(moveRaf); ro?.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onMove);
      for (const { d } of nodes) d.remove();
      chart.remove();
    };
  }, [lwc, sig, candleColors, themeTick]);

  return (
    <div className="sr-chart fw-chart" style={{ height }} data-testid="fw-target-chart">
      <div ref={el} className="sr-canvas" />
      <div ref={layer} className="sr-bands" aria-hidden="true" />
      <div ref={tip} className="fw-tip" role="tooltip" />
      {!lwc && <div className="sr-chart-wait" role="status">{loadError ?? '차트 준비 중…'}</div>}
    </div>
  );
}
