/**
 * 플로우 탭 L1 판정 + L2 「엣지」 — pure, tested in flowVerdict.test.ts. Every figure is an estimate (추정): it is read off the
 * visible book, OI, the taker tape and the liquidation guess, never off anything the exchange confirmed.
 */
import type { FlowSymbolView, OiPriceKind } from '../../../shared/flow-types';
import { DISTRIBUTION_LABEL, imbalance, OI_KIND_LABEL, pct, price, usd, usdt, wallEventText } from './flowModel';

export type Bias = 'bull' | 'bear' | 'neutral' | 'unknown';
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
export interface Verdict { bias: Bias; badge: string; tone: Tone; sentence: string; action: string; resistance: LevelRef | null; support: LevelRef | null }

const FLOW_TILT = 0.15;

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

const OI_SCORE: Record<OiPriceKind, number> = { 'new-long': 1, 'short-cover': 0.5, 'new-short': -1, 'long-liq': -0.5, flat: 0 };
const OI_REASON: Record<OiPriceKind, string> = { 'new-long': '신규 롱이 밀어올림', 'short-cover': '숏 커버로 오름 (힘 약함)', 'new-short': '숏 밀어내림', 'long-liq': '롱 청산이 밀어내림', flat: '' };

function score(v: FlowSymbolView): number | null {
  const tk = v.windows ? imbalance(v.windows.m5) : null, oi = oiKind(v), d = v.driver.distribution;
  if (tk === null && !oi) return null;
  let s = 0;
  if (tk !== null) s += tk >= FLOW_TILT ? 1 : tk <= -FLOW_TILT ? -1 : 0;
  if (oi) s += OI_SCORE[oi.kind];
  if (d.level === 'high') s -= 1; else if (d.level === 'watch') s -= 0.5;
  return s;
}

/** Input → one sentence, the bias badge and the one-line action. */
export function buildVerdict(v: FlowSymbolView): Verdict {
  const res = nearestLevel(v, 'up'), sup = nearestLevel(v, 'down'), s = score(v);
  const bias: Bias = s === null ? 'unknown' : s >= 1 ? 'bull' : s <= -1 ? 'bear' : 'neutral';
  const badge = { bull: '롱 우세', bear: '숏 우세', neutral: '중립', unknown: '모으는 중' }[bias];
  const tone: Tone = bias === 'bull' ? 'pos' : bias === 'bear' ? 'neg' : '';
  const oi = oiKind(v), tk = v.windows ? imbalance(v.windows.m5) : 0;
  const reason = (oi && OI_REASON[oi.kind]) || (tk >= FLOW_TILT ? '매수 체결 우세' : tk <= -FLOW_TILT ? '매도 체결 우세' : '');
  const resWall = res?.wall, supWall = sup?.wall;
  const ceiling = resWall ? `${price(resWall.price)} 매도벽 ${usdt(resWall.notional)}` : res ? `${price(res.price)} 저항` : null;
  const floor = supWall ? `${price(supWall.price)} 매수벽 ${usdt(supWall.notional)}` : sup ? `${price(sup.price)} 지지` : null;
  let head: string;
  if (bias === 'unknown') head = '데이터를 모으는 중';
  else if (bias === 'bear' && ceiling) head = `${ceiling} 못 뚫으면 ${sup ? `${price(sup.price)} 재터치` : '하락 이어짐'}`;
  else if (bias === 'bull' && floor) head = `${floor} 지키면 ${res ? `${price(res.price)} 재터치` : '상승 이어짐'}`;
  else if (bias === 'bear') head = sup ? `${price(sup.price)} 지지 이탈 쪽` : '하락 쏠림';
  else if (bias === 'bull') head = res ? `${price(res.price)} 저항 시험 쪽` : '상승 쏠림';
  else head = sup && res ? `${price(sup.price)}–${price(res.price)} 사이 횡보` : '방향 불분명';
  const sentence = reason ? `${head} · ${reason}` : head;
  const dist = v.driver.distribution.level === 'high' || v.driver.distribution.level === 'watch' ? ' · 분산 주의' : '';
  const action = bias === 'bear' ? `${res ? `${price(res.price)} 위 안착 전엔 롱 보류` : '롱 보류'} · 숏은 거부 확인 후${dist}`
    : bias === 'bull' ? `${sup ? `${price(sup.price)} 위 눌림 확인` : '눌림 확인'} 후 · 추격은 ${res?.cost != null ? `스윕 ${res.truncated ? '≥ ' : ''}${usd(res.cost)} 감안` : '물량 확인'}${dist}`
    : bias === 'neutral' ? `신호 엇갈림 · 관망${dist}` : '판단 보류';
  return { bias, badge, tone, sentence, action, resistance: res, support: sup };
}

/* ───────── L2 엣지 칼럼: 평소와 다른 신호만 ───────── */

export interface EdgeItem {
  /** Stable id for the thing; `sig` changes when its state changes — the page highlights an item whose key/sig is new. */
  key: string; sig: string; tone: Tone; label: string; text: string;
}
/** Wall events older than this are history, not an edge. */
export const EDGE_WALL_MS = 15 * 60_000;

/** Only what differs from a quiet tape: wall pulls / refills / eaten walls, a non-flat OI reading, big sells near the high, a raised distribution score, weakening flow. Nothing for plain values. */
export function edgeItems(v: FlowSymbolView, now: number): EdgeItem[] {
  const out: EdgeItem[] = [];
  for (const e of v.wallEvents) {
    if (e.kind === 'appear' || now - e.at > EDGE_WALL_MS) continue;
    const t = wallEventText(e);
    out.push({ key: `wall${e.at}${e.kind}${e.side}${e.price}`, sig: '1', tone: t.tone, label: `벽 ${t.label}`, text: t.text });
  }
  const oi = oiKind(v);
  if (oi && oi.kind !== 'flat') {
    const r = v.oiPrice.find((x) => x.window === oi.window)!;
    out.push({ key: 'oi', sig: oi.kind, tone: oi.kind === 'new-long' ? 'pos' : oi.kind === 'new-short' ? 'neg' : 'warn', label: `OI ${oi.window}`, text: `${OI_KIND_LABEL[oi.kind]} · 가격 ${pct(r.price, 2)} · OI ${pct(r.oi, 2)}` });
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
