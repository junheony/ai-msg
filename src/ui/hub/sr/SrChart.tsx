/**
 * Candles with the bot's support/resistance zones laid over them as translucent bands. lightweight-charts draws the
 * candles (loaded on first use, like the replay chart); the bands are plain DOM placed with `priceToCoordinate`, so they
 * follow every resize, pan and zoom, and carry a label the canvas could not. Read-only: nothing here sends anything.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReplayCandle } from '../../../shared/replay-types';
import type { SrRange } from '../../../shared/sr-types';
import { chartText, readChartTheme } from '../replay/chartTheme';
import type { CandleColors } from '../replay/history';
import { precisionOf, useThemeTick } from '../replay/ReplayChart';

type LWC = typeof import('lightweight-charts');
type Time = import('lightweight-charts').UTCTimestamp;

/** 차트 위에 가로선으로 얹는 가격 (감시 카드: 진입 · 손절 · 목표 · 체결). 읽기 전용 표시. */
export interface SrChartLevel { price: number; label: string; tone: 'entry' | 'sl' | 'tp' | 'fill' }
export interface SrChartProps { candles: readonly ReplayCandle[]; ranges: readonly SrRange[]; candleColors: CandleColors; height?: number; levels?: readonly SrChartLevel[] }
// guard-ok(raw-color): 차트 캔버스가 CSS 변수를 못 읽을 때 쓰는 대체 색
const LEVEL_VAR = { entry: ['--accent', '#5B8CFF'], sl: ['--danger', '#FF6B6B'], tp: ['--ok', '#34D399'], fill: ['--warn', '#F5C451'] } as const;

const KST = 'Asia/Seoul';
const parts = new Intl.DateTimeFormat('en-GB', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** 한국시간 (연 · 월 · 일 · 시 · 분) 두 자리 문자열. 날짜는 늘 월/일 순서 (예: 12/08). */
function kst(ms: number): { y: string; mo: string; d: string; h: string; mi: string } {
  const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: p.year!, mo: p.month!, d: p.day!, h: p.hour!, mi: p.minute! };
}
const fmtFull = { format: (d: Date): string => { const k = kst(d.getTime()); return `${k.y}-${k.mo}-${k.d} ${k.h}:${k.mi}`; } };
const SIDE_KO = { support: '지지', resistance: '저항' } as const;
/** Below this chart width a tick is only its date or only its time: the full `29/10, 09:00` does not fit. */
const NARROW_PX = 480;

/** 시간축 눈금 이름 (한국시간). 넓으면 `12/08 21:00` — 날짜+시각이라 눈금마다 서로 다르다. 좁으면 하루 안 눈금은 시각만 `21:00`, 날짜 눈금은 `12/08`. */
export function srTick(ms: number, intraday: boolean, narrow: boolean): string {
  const k = kst(ms);
  if (narrow) return intraday ? `${k.h}:${k.mi}` : `${k.mo}/${k.d}`;
  return `${k.mo}/${k.d} ${k.h}:${k.mi}`;
}

export function SrChart({ candles, ranges, candleColors, height = 360, levels }: SrChartProps) {
  const el = useRef<HTMLDivElement | null>(null);
  const bands = useRef<HTMLDivElement | null>(null);
  const [lwc, setLwc] = useState<LWC | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const themeTick = useThemeTick();

  useEffect(() => {
    let alive = true;
    import('lightweight-charts').then((m) => { if (alive) setLwc(m); }, () => { if (alive) setLoadError('차트 모듈을 불러오지 못했어요 · 새로고침'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const host = el.current; const layer = bands.current;
    if (!lwc || !host || !layer || candles.length === 0) return;
    const theme = readChartTheme(host, candleColors);
    const { createChart, CandlestickSeries, ColorType, CrosshairMode, TickMarkType } = lwc;
    const last = candles[candles.length - 1]!.c;
    const precision = precisionOf(last);
    let narrow = host.clientWidth < NARROW_PX;
    const tickMarkFormatter = (t: Time, type: import('lightweight-charts').TickMarkType) => srTick((t as number) * 1000, type === TickMarkType.Time || type === TickMarkType.TimeWithSeconds, narrow);
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: theme.bg }, textColor: theme.muted, ...chartText(theme), attributionLogo: false },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderColor: theme.border, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: theme.border, timeVisible: true, secondsVisible: false, rightOffset: 10, barSpacing: 6, minBarSpacing: 2, tickMarkMaxCharacterLength: 12, tickMarkFormatter },
      localization: { timeFormatter: (t: Time) => fmtFull.format(new Date((t as number) * 1000)), locale: 'ko-KR' },
      crosshair: { mode: CrosshairMode.Normal },
      // Pan and zoom are view-only (nothing is sent): wheel/pinch zoom, horizontal drag, double-click on an axis resets.
      // Vertical touch drag stays with the page so a phone swipe over the chart still scrolls. The bands follow every
      // move through the visible-range subscription below; the price axis keeps autoscaling to the visible candles.
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    });
    const lv = levels ?? [];
    // 가로선 가격이 화면 밖이어도 보이게 가격 축 범위에 포함한다.
    const autoscaleInfoProvider = lv.length === 0 ? undefined : (base: () => import('lightweight-charts').AutoscaleInfo | null) => {
      const r = base(); if (!r || !r.priceRange) return r;
      const lo = Math.min(r.priceRange.minValue, ...lv.map((l) => l.price)); const hi = Math.max(r.priceRange.maxValue, ...lv.map((l) => l.price));
      return { priceRange: { minValue: lo, maxValue: hi }, margins: r.margins };
    };
    const candle = chart.addSeries(CandlestickSeries, {
      ...(autoscaleInfoProvider ? { autoscaleInfoProvider } : {}),
      upColor: theme.up, downColor: theme.down, borderVisible: false, wickUpColor: theme.up, wickDownColor: theme.down,
      priceLineVisible: true, lastValueVisible: true, priceFormat: { type: 'price', precision, minMove: Math.pow(10, -precision) },
    });
    candle.setData(candles.map((c) => ({ time: Math.floor(c.t / 1000) as Time, open: c.o, high: c.h, low: c.l, close: c.c })));
    chart.timeScale().fitContent();
    if (lv.length > 0) {
      const cs = getComputedStyle(host);
      for (const l of lv) {
        const [name, fallback] = LEVEL_VAR[l.tone];
        candle.createPriceLine({ price: l.price, color: cs.getPropertyValue(name).trim() || fallback, lineWidth: 1, lineStyle: lwc.LineStyle.Dashed, axisLabelVisible: true, title: l.label });
      }
    }

    // One band per zone; positions are refreshed whenever the scale can have moved.
    const nodes = ranges.map((r) => {
      const d = document.createElement('div');
      d.className = `sr-band ${r.side} t${r.tier}`;
      d.dataset.id = r.id;
      d.title = `${SIDE_KO[r.side]} · 등급 ${r.tier} · ${r.low}–${r.high}`;
      const s = document.createElement('span');
      s.textContent = `${SIDE_KO[r.side]} ${r.tier}`;
      d.append(s);
      layer.append(d);
      return { r, d };
    });
    let alive = true;
    const place = () => {
      if (!alive) return;
      const w = Math.max(0, host.clientWidth - chart.priceScale('right').width());
      const axisH = chart.timeScale().height();
      const plotH = Math.max(0, host.clientHeight - axisH);
      layer.style.width = `${w}px`;
      layer.style.bottom = `${axisH}px`;
      for (const { r, d } of nodes) {
        const top = candle.priceToCoordinate(r.high); const bottom = candle.priceToCoordinate(r.low);
        if (top === null || bottom === null || Math.min(top, bottom) >= plotH) { d.style.display = 'none'; continue; } // wholly below the plot: its label would sit on the time axis
        d.style.display = '';
        d.style.top = `${Math.min(top, bottom)}px`;
        d.style.height = `${Math.max(3, Math.abs(bottom - top))}px`;
      }
    };
    place();
    const raf = requestAnimationFrame(place);
    // Pan/zoom: the logical range moves on every drag or wheel; the autoscaled price axis settles in the same frame, so
    // the bands are placed once more on the next frame to meet the final coordinates.
    let moveRaf = 0;
    const onMove = () => { place(); cancelAnimationFrame(moveRaf); moveRaf = requestAnimationFrame(place); };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onMove);
    let roRaf = 0;
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      // the chart caches each tick's label: crossing NARROW_PX re-applies the formatter so the whole axis switches together
      const n = host.clientWidth < NARROW_PX;
      if (n !== narrow) { narrow = n; chart.applyOptions({ timeScale: { tickMarkFormatter } }); }
      cancelAnimationFrame(roRaf); roRaf = requestAnimationFrame(place);
    }) : null;
    ro?.observe(host);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(roRaf);
      cancelAnimationFrame(moveRaf);
      ro?.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onMove);
      for (const { d } of nodes) d.remove();
      chart.remove();
    };
  }, [lwc, candles, ranges, candleColors, themeTick, levels]);

  return (
    <div className="sr-chart" style={{ height }} data-testid="sr-chart">
      <div ref={el} className="sr-canvas" />
      <div ref={bands} className="sr-bands" aria-hidden="true" />
      {!lwc && <div className="sr-chart-wait" role="status">{loadError ?? '차트 준비 중…'}</div>}
    </div>
  );
}
