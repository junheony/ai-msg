// MM 미시구조 엣지 — FlowSymbolView 에서 markout·호가 쏠림·펀딩 압력을 뽑아 L2 엣지 칸 항목으로 바꾼다.
// 계산식은 shared/mm-micro 하나만 쓴다. 벽 지속성/가짜 벽은 플로우 탭의 기존 「벽」 항목(wallEvents)이 맡으므로 여기서 또 만들지 않는다.
import type { FlowSymbolView } from '../../../shared/flow-types';
import { classifyFlow, fundingPressure, imbalanceVelocity, markout, tiltLabel, type FlowClass, type PricePoint } from '../../../shared/mm-micro';

/** flowVerdict.EdgeItem 과 같은 모양 (그 파일에 의존하지 않으려고 구조만 맞춘다). */
export interface MmEdgeItem { key: string; sig: string; tone: 'pos' | 'neg' | 'warn' | ''; label: string; text: string }
export interface SkewPoint { t: number; skew: number }
/** 호가 쏠림 기록 — 화면이 열려 있는 동안만 쌓는다. */
export const SKEW_KEEP_MS = 10 * 60_000;
export const SKEW_VELOCITY_WINDOW_MS = 5 * 60_000;
/** 변화율이 이보다 작으면 문구에 넣지 않는다 (분당 skew 변화). */
export const SKEW_VELOCITY_MIN = 0.02;

/** 1% 안 호가의 (아래−위)/(합). 호가가 없으면 null. */
export function skewOf(v: Pick<FlowSymbolView, 'depth'>): number | null {
  const bands = v.depth;
  if (!bands || bands.length === 0) return null;
  const b = [...bands].sort((x, y) => x.pct - y.pct)[0]!;
  const tot = b.bid + b.ask;
  return tot > 0 ? (b.bid - b.ask) / tot : null;
}

export function pushSkew(history: readonly SkewPoint[], v: Pick<FlowSymbolView, 'depth' | 'depthAt'>, now: number): SkewPoint[] {
  const s = skewOf(v);
  const t = v.depthAt ?? now;
  const kept = history.filter((p) => now - p.t <= SKEW_KEEP_MS && p.t !== t);
  return s === null ? kept : [...kept, { t, skew: s }];
}

/** 1분 종가(spark)를 시각이 붙은 가격 점으로. 마지막 점 = 현재가 시각. */
export function sparkPoints(v: Pick<FlowSymbolView, 'spark' | 'priceAt'>, now: number): PricePoint[] {
  const end = v.priceAt ?? now;
  const n = v.spark.length;
  return v.spark.map((px, i) => ({ t: end - (n - 1 - i) * 60_000, px }));
}

export interface MarkoutSummary { total: number; informed: number; liquidation: number; noise: number; pending: number }

/** 최근 큰 체결 각각의 1분·5분 뒤 가격으로 분류. 5분 가격이 아직 없으면 pending. */
export function markoutSummary(v: FlowSymbolView, now: number): MarkoutSummary | null {
  const trades = v.large.recent.filter((t) => t.price > 0);
  if (trades.length === 0) return null;
  const pts = sparkPoints(v, now);
  const c: Record<FlowClass, number> = { informed: 0, liquidation: 0, noise: 0, pending: 0 };
  for (const t of trades) c[classifyFlow(markout({ t: t.at, side: t.side, usd: t.quote, px: t.price }, pts, now))]++;
  return { total: trades.length, ...c };
}

export function mmEdgeItems(v: FlowSymbolView, now: number, skewHistory: readonly SkewPoint[] = []): MmEdgeItem[] {
  const out: MmEdgeItem[] = [];
  const m = markoutSummary(v, now);
  if (m) {
    const done = m.total - m.pending;
    out.push({
      key: 'mm-markout', sig: done === 0 ? 'wait' : `${m.informed}/${m.liquidation}`,
      tone: done === 0 ? '' : m.informed > m.liquidation ? 'pos' : m.liquidation > 0 ? 'warn' : '',
      label: '큰 체결 그 뒤',
      text: done === 0 ? '집계 중 (1분·5분 뒤 가격을 기다리는 중)' : `큰 체결 ${m.total}건 중 방향 이어짐 ${m.informed} · 되돌림(청산성) ${m.liquidation}${m.pending > 0 ? ` · 집계 중 ${m.pending}` : ''} (추정)`,
    });
  }
  const skew = skewOf(v);
  const tilt = skew === null ? null : tiltLabel(skew);
  if (skew !== null && tilt) {
    const vel = imbalanceVelocity([...skewHistory], SKEW_VELOCITY_WINDOW_MS);
    const velText = vel !== null && Math.abs(vel) >= SKEW_VELOCITY_MIN ? ` · ${vel > 0 ? '아래가 더 두꺼워지는 중' : '위가 더 두꺼워지는 중'}` : '';
    out.push({ key: 'mm-skew', sig: skew > 0 ? 'bid' : 'ask', tone: skew > 0 ? 'pos' : 'neg', label: '호가 쏠림', text: `${tilt} (1% 안 ${skew > 0 ? '+' : '−'}${Math.round(Math.abs(skew) * 100)}%)${velText} (실측)` });
  }
  const f = v.fundingView;
  if (f.rate !== null) {
    const p = fundingPressure({ fundingRate: f.rate, premiumPct: f.premium === null ? null : f.premium * 100, oiChangePct: v.oi.change1h });
    if (p.label) out.push({ key: 'mm-funding', sig: p.dir, tone: 'warn', label: '펀딩 쏠림', text: `${p.label} · 세기 ${Math.round(p.strength * 100)}% (추정)` });
  }
  return out;
}
