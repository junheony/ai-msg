/**
 * 플로우 탭 L1 판정 + L2 「엣지」 — pure, tested in flowVerdict.test.ts. Every figure is an estimate (추정): it is read off the
 * visible book, OI, the taker tape and the liquidation guess, never off anything the exchange confirmed.
 */
import type { FlowSymbolView, OiPriceKind } from '../../../shared/flow-types';
import { DISTRIBUTION_LABEL, OI_KIND_LABEL, pct, price, usd, wallEventText } from './flowModel';

export type Tone = 'pos' | 'neg' | 'warn' | '';

/** The nearest level in one direction: where it is, what it costs to take, how long the current taker pace needs. */
export interface LevelRef {
  side: 'up' | 'down'; kind: 'level' | 'wall' | 'pct'; price: number; dist: number;
  /** USDT of market orders to reach it (a floor when `truncated`); null without a sweep step for it. */
  cost: number | null; truncated: boolean;
  /** Minutes at the last 5분 (else 15분) taker pace in that direction; null = the flow is not pushing that way. */
  minutes: number | null;
  /** Notional of the nearest resting wall on that side, when there is one. */
  wall: { price: number; notional: number } | null;
}
export interface Verdict { badge: string; tone: Tone; sentence: string; /** `0.255~0.28` */ boxText: string | null; action: string; resistance: LevelRef | null; support: LevelRef | null; box: NearBox | null }

/** Nearest resistance (`up`) or support (`down`): the engine's level step, else the nearest wall, else the ±2 % step. */
export function nearestLevel(v: FlowSymbolView, side: 'up' | 'down'): LevelRef | null {
  const sweep = v.driver.sweep?.[side === 'up' ? 'up' : 'down'];
  const level = sweep?.steps.find((s) => s.key === 'level'), p2 = sweep?.steps.find((s) => s.key === 'p2');
  const walls = v.walls.filter((w) => w.side === (side === 'up' ? 'ask' : 'bid')).sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist));
  const w = walls[0] ?? null, wall = w ? { price: w.price, notional: w.notional } : null;
  if (level) return { side, kind: 'level', price: level.price, dist: level.dist, cost: level.cost, truncated: level.truncated, minutes: level.minutes.m5 ?? level.minutes.m15, wall };
  if (w) return { side, kind: 'wall', price: w.price, dist: w.dist, cost: null, truncated: false, minutes: null, wall };
  if (p2) return { side, kind: 'pct', price: p2.price, dist: p2.dist, cost: p2.cost, truncated: p2.truncated, minutes: p2.minutes.m5 ?? p2.minutes.m15, wall: null };
  return null;
}

/** The OI × price reading to lean on: the 15-minute one, else 5-minute, else 1-hour. */
export function oiKind(v: Pick<FlowSymbolView, 'oiPrice'>): { kind: OiPriceKind; window: '5m' | '15m' | '1h' } | null {
  for (const w of ['15m', '5m', '1h'] as const) {
    const r = v.oiPrice.find((x) => x.window === w);
    if (r?.kind) return { kind: r.kind, window: w };
  }
  return null;
}

/** `0.2550` → `0.255`, `0.2800` → `0.28`: the decimals a person would write, at least two. */
export function levelText(v: number): string {
  const t = price(v);
  return t.includes('.') ? t.replace(/(\.\d\d\d*?)0+$/, '$1') : t;
}

type Bar = FlowSymbolView['targets']['candles'][number];
const HOUR_MS = 3_600_000;

export interface NearBox { lo: number; hi: number; pivot: number; stance: '중립' | '상단 부근' | '하단 부근' | '상단 돌파' | '하단 이탈'; px: number }

/** Fractal swing points: a bar whose high (low) is the highest (lowest) of `k` bars on each side (a tie still counts). */
function swings(bars: readonly Bar[], k: number): { highs: number[]; lows: number[] } {
  const highs: number[] = [], lows: number[] = [];
  for (let i = k; i < bars.length - k; i++) {
    const h = bars[i]![2], l = bars[i]![3];
    let isH = true, isL = true;
    for (let j = i - k; j <= i + k; j++) { if (j === i) continue; if (bars[j]![2] > h) isH = false; if (bars[j]![3] < l) isL = false; }
    if (isH) highs.push(h);
    if (isL) lows.push(l);
  }
  return { highs, lows };
}

/** Finest candles the server sent (5 m, else 15 m); null = too few to read a box. */
function nearCandles(t: FlowSymbolView['targets']): { bars: readonly Bar[]; k: number } | null {
  if (t.candles5 && t.candles5.length >= 12) return { bars: t.candles5, k: 2 };
  if (t.candles15 && t.candles15.length >= 6) return { bars: t.candles15, k: 1 };
  return null;
}

/** The box that price is trading in right now, from the last 1–3 hours only: the 1 h high–low range when it is at least 1 % wide, else the 3 h one. Older swings and volume nodes are ignored on purpose. */
export function nearBox(v: FlowSymbolView): NearBox | null {
  const src = nearCandles(v.targets);
  if (!src) return null;
  const last = src.bars[src.bars.length - 1]!, px = v.price ?? last[4], end = last[0];
  const in3 = src.bars.filter((b) => b[0] >= end - 3 * HOUR_MS), in1 = in3.filter((b) => b[0] >= end - HOUR_MS);
  const range = (bars: readonly Bar[]) => ({ hi: Math.max(...bars.map((b) => b[2])), lo: Math.min(...bars.map((b) => b[3])) }); // raw extremes: a swing needs bars after it, the newest high / low would be missed
  const r1 = in1.length >= 6 ? range(in1) : null, r3 = range(in3);
  const box = r1 && (r1.hi - r1.lo) / px >= 0.01 ? r1 : r3;
  if (!(box.hi > box.lo)) return null;
  // pivot: the interior level price reacted to most often (swing points within 0.3 % of each other), else the middle of the box
  const sw = swings(in3, src.k), inner = [...sw.highs, ...sw.lows].filter((x) => x > box.lo && x < box.hi).sort((a, b) => a - b);
  const mid = (box.hi + box.lo) / 2;
  let pivot = mid, best = 0;
  for (let i = 0; i < inner.length; i++) {
    const grp = inner.filter((x) => Math.abs(x - inner[i]!) / inner[i]! <= 0.003), c = grp.reduce((a, x) => a + x, 0) / grp.length;
    if (grp.length > best || (grp.length === best && Math.abs(c - mid) < Math.abs(pivot - mid))) { best = grp.length; pivot = c; }
  }
  const pos = (px - box.lo) / (box.hi - box.lo);
  const stance = px > box.hi ? '상단 돌파' : px < box.lo ? '하단 이탈' : pos >= 0.8 ? '상단 부근' : pos <= 0.2 ? '하단 부근' : '중립';
  return { lo: box.lo, hi: box.hi, pivot: Number(levelText(pivot)), stance, px };
}

const levelAt = (v: FlowSymbolView, side: 'up' | 'down', p: number, px: number): LevelRef => {
  const w = v.walls.filter((x) => x.side === (side === 'up' ? 'ask' : 'bid')).sort((a, b) => Math.abs(a.dist) - Math.abs(b.dist))[0];
  return { side, kind: 'level', price: p, dist: (p - px) / px, cost: null, truncated: false, minutes: null, wall: w ? { price: w.price, notional: w.notional } : null };
};

/** L1: the nearby box, where price stands in it, and the one level to watch — never a far swing or volume node. The sentence is just the watch line (`0.27 지키는지 확인`); the box goes to `boxText`, the stance to `badge`. */
export function buildVerdict(v: FlowSymbolView): Verdict {
  const b = nearBox(v);
  if (!b) return { badge: '모으는 중', tone: '', sentence: '데이터를 모으는 중', boxText: null, action: '판단 보류', resistance: null, support: null, box: null };
  const hi = levelText(b.hi), lo = levelText(b.lo), pv = levelText(b.pivot);
  const watch = b.px >= b.pivot ? `${pv} 지키는지 확인` : `${pv} 회복하는지 확인`;
  const sentence = watch;
  const dist = v.driver.distribution.level === 'high' || v.driver.distribution.level === 'watch' ? ' · 분산 주의' : '';
  const action = ({
    '중립': `박스 안 · ${hi} 거부 시 숏, ${lo} 지지 시 롱 — 가운데는 관망`,
    '상단 부근': `${hi} 거부 확인 후 숏 · 위 안착 전엔 롱 보류`,
    '하단 부근': `${lo} 지지 확인 후 롱 · 아래 이탈 전엔 숏 보류`,
    '상단 돌파': `${hi} 위 안착 확인 · 박스로 되돌아오면 숏`,
    '하단 이탈': `${lo} 아래 안착 확인 · 박스로 되돌아오면 롱`,
  } as const)[b.stance] + dist;
  const tone: Tone = b.stance === '상단 돌파' ? 'pos' : b.stance === '하단 이탈' ? 'neg' : '';
  return { badge: b.stance, tone, sentence, boxText: `${lo}~${hi}`, action, resistance: levelAt(v, 'up', b.hi, b.px), support: levelAt(v, 'down', b.lo, b.px), box: b };
}

/* ───────── L2 엣지 칼럼: 평소와 다른 신호만 ───────── */

export interface EdgeItem {
  /** Stable id for the thing; `sig` changes when its state changes — the page highlights an item whose key/sig is new. */
  key: string; sig: string; tone: Tone; label: string; text: string;
}
/** Wall events older than this are history, not an edge. */
export const EDGE_WALL_MS = 15 * 60_000;

/** `15m` is a code word on screen: the window in plain Korean. */
export const WIN_KO = { '5m': '5분', '15m': '15분', '1h': '1시간' } as const;

/** Only what differs from a quiet tape: wall pulls / refills / eaten walls, a non-flat OI reading, big sells near the high, a raised distribution score, weakening flow. Nothing for plain values. */
export function edgeItems(v: FlowSymbolView, now: number): EdgeItem[] {
  const out: EdgeItem[] = [];
  // wall events of one kind collapse into one row (the latest + 「외 N건」): four pulled walls are one signal, not four rows
  const walls = v.wallEvents.filter((e) => e.kind !== 'appear' && now - e.at <= EDGE_WALL_MS).sort((a, b) => b.at - a.at);
  for (const kind of ['pull', 'refill', 'eaten'] as const) {
    const g = walls.filter((e) => e.kind === kind);
    if (g.length === 0) continue;
    const e0 = g[0]!, t = wallEventText(e0);
    out.push({ key: `wall${e0.at}${kind}${e0.side}${e0.price}`, sig: String(g.length), tone: t.tone, label: `벽 ${t.label}`, text: g.length > 1 ? `${t.text} 외 ${g.length - 1}건` : t.text });
  }
  const oi = oiKind(v);
  if (oi && oi.kind !== 'flat') {
    const r = v.oiPrice.find((x) => x.window === oi.window)!;
    out.push({ key: 'oi', sig: oi.kind, tone: oi.kind === 'new-long' ? 'pos' : oi.kind === 'new-short' ? 'neg' : 'warn', label: `OI ${WIN_KO[oi.window]}`, text: `${OI_KIND_LABEL[oi.kind]} · 가격 ${pct(r.price, 2)} · OI ${pct(r.oi, 2)}` });
  }
  const L = v.large.m15;
  if (L.sellNearHigh > 0) out.push({ key: 'large-high', sig: '1', tone: 'neg', label: '큰 체결', text: `고점 부근 큰 매도 ${usd(L.sellNearHigh)} (15분)` });
  if (L.buyNearLow > 0) out.push({ key: 'large-low', sig: '1', tone: 'pos', label: '큰 체결', text: `저점 부근 큰 매수 ${usd(L.buyNearLow)} (15분)` });
  const d = v.driver.distribution;
  if (d.score !== null && (d.level === 'watch' || d.level === 'high')) out.push({ key: 'dist', sig: d.level, tone: d.level === 'high' ? 'neg' : 'warn', label: '분산 점수', text: `${d.score} · ${DISTRIBUTION_LABEL[d.level]}` });
  const w = v.targets.weakness;
  if (w.active) out.push({ key: 'weak', sig: String(w.score), tone: 'warn', label: '플로우 약화', text: `${w.dir === 'long' ? '롱' : '숏'} 기준 ${w.score}/3${v.targets.zone ? ` · 부분 익절 ${price(v.targets.zone.lo)}–${price(v.targets.zone.hi)}` : ''}` });
  return out;
}

/** Which items to highlight: those whose key is new or whose state changed since `prev` (null on the first look = nothing is "new"). */
export function freshKeys(items: readonly EdgeItem[], prev: ReadonlyMap<string, string> | null): Set<string> {
  return new Set(prev ? items.filter((i) => prev.get(i.key) !== i.sig).map((i) => i.key) : []);
}
