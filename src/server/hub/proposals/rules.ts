/**
 * 제안 생성기 — pure. From the closed 5m bars of one symbol (flow = taker USD per bar, OI = USD) it emits conditional
 * proposals in the ARIA call style: "long only after a 5m close > X · stop · next". The same function runs in the live
 * scanner and in the backtest, so what is measured is what is shown. Ideas from the box's aria-watch rules: stop at least
 * max(0.8 %, 0.6 × ATR14 5m) and at most 2.5 % (wider → skipped), T1 ≥ 1.2 R, cooldown, chop filter, flow / OI agreement.
 * Nothing here reads the network or the clock.
 */
import { ENTRY_COST } from '../../../shared/entry-plan';
import type { Bar5, PropDir, PropKind, PropTrigger, RuleParams } from '../../../shared/proposal-types';

export const BAR_MS = 300_000;

export const DEFAULT_PARAMS: RuleParams = {
  lookback: 36, skipRecent: 3, slAtr: 0.6, slMinPct: 0.008, slMaxPct: 0.025, t1R: 1.3, t2R: 2.5, minNetR1: 1.0,
  expiryBars: 24, maxHoldBars: 72, cooldownBars: 12, chopMin: 0.12, flowMin: 0.54, flowBars: 6, oiMin: 0, oiBars: 12,
  nearAtr: 0.6, touchAtr: 0.25, minRangeAtr: 2,
};

export interface GenInput {
  sym: string; bars: readonly Bar5[]; /** Index of the signal bar (the last closed one). */ i: number;
  /** OI change over params.oiBars at the signal bar; null = not known (a breakout then reports `wantsOi`). */ oiChg: number | null;
}
export interface Draft {
  kind: PropKind; trigger: PropTrigger; dir: PropDir; level: number; entry: number; sl: number; t1: number; t2: number;
  R1: number; R2: number; netR1: number; riskPct: number; touchTol: number; reason: string; condition: string;
  ctx: { flow: number | null; oiChg: number | null; atrPct: number };
}
export interface GenOut { drafts: Draft[]; /** A breakout passed everything but needs the OI figure. */ wantsOi: boolean; skip: string | null }

export function atr14(bars: readonly Bar5[], i: number): number {
  let s = 0;
  for (let j = i - 13; j <= i; j++) { const b = bars[j]!, pc = bars[j - 1]!.c; s += Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc)); }
  return s / 14;
}
/** Net move over the window ÷ the path walked: 1 = a straight line, ~0 = chop. */
export function efficiency(bars: readonly Bar5[], i: number, n = 24): number {
  let path = 0;
  for (let j = i - n + 1; j <= i; j++) path += Math.abs(bars[j]!.c - bars[j - 1]!.c);
  return path > 0 ? Math.abs(bars[i]!.c - bars[i - n]!.c) / path : 0;
}
/** Taker-buy share of the last n bars; null when any bar has no flow. */
export function flowShare(bars: readonly Bar5[], i: number, n: number): number | null {
  let buy = 0, sell = 0;
  for (let j = i - n + 1; j <= i; j++) { const b = bars[j]!; if (b.buy === null || b.sell === null) return null; buy += b.buy; sell += b.sell; }
  return buy + sell > 0 ? buy / (buy + sell) : null;
}
export function oiChange(bars: readonly Bar5[], i: number, n: number): number | null {
  const a = bars[i - n]?.oi, b = bars[i]?.oi;
  return a && b && a > 0 ? b / a - 1 : null;
}

export const fmtPx = (v: number): string => {
  const a = Math.abs(v);
  const d = a >= 1000 ? 1 : a >= 100 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : a >= 0.1 ? 5 : a >= 0.01 ? 6 : 7;
  return v.toFixed(d);
};
const pct1 = (v: number): string => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`;

/** The one-line call: trigger sentence · stop · next. */
export function conditionText(d: Pick<Draft, 'dir' | 'trigger' | 'level' | 'sl' | 't1' | 't2'>): string {
  const long = d.dir === 'LONG', lv = fmtPx(d.level);
  const head = d.trigger === 'close_reclaim' ? `5m 종가 ${long ? '>' : '<'} ${lv} 확인 후 ${long ? '롱' : '숏'}`
    : d.trigger === 'reject' ? `${lv} 재테스트 실패(5m 종가 ${long ? '위' : '아래'}) 시 ${long ? '롱' : '숏'}`
    : `${lv} 터치 시 ${long ? '롱' : '숏'} 지정가`;
  return `${head} · 손절 ${fmtPx(d.sl)} · T1 ${fmtPx(d.t1)} → T2 ${fmtPx(d.t2)}`;
}

/** Net R of reaching `target` from `entry` with `sl` as the stop: costs from the shared model (taker fee both sides + entry slippage). */
export function netRTo(dir: PropDir, entry: number, sl: number, target: number): number {
  const risk = Math.abs(entry - sl), s = dir === 'LONG' ? 1 : -1;
  return ((target - entry) * s - (entry * (ENTRY_COST.fee + ENTRY_COST.slip) + target * ENTRY_COST.fee)) / risk;
}

export function generate(inp: GenInput, p: RuleParams): GenOut {
  const { bars, i } = inp;
  const none = (skip: string): GenOut => ({ drafts: [], wantsOi: false, skip });
  if (i < p.lookback + 14 + 1 || i >= bars.length) return none('warmup');
  const cur = bars[i]!, c = cur.c, atr = atr14(bars, i);
  if (!(atr > 0) || !(c > 0)) return none('atr');
  let hi = -Infinity, lo = Infinity;
  for (let j = i - p.lookback + 1; j <= i - p.skipRecent; j++) { hi = Math.max(hi, bars[j]!.h); lo = Math.min(lo, bars[j]!.l); }
  if (hi - lo < p.minRangeAtr * atr) return none('range');
  if (efficiency(bars, i) < p.chopMin) return none('chop');
  const flow = flowShare(bars, i, p.flowBars);
  if (flow === null) return none('flow');
  const atrPct = atr / c;
  let wantsOi = false;
  const drafts: Draft[] = [];
  const dirs: PropDir[] = ['LONG', 'SHORT'];
  for (const dir of dirs) {
    const long = dir === 'LONG', s = long ? 1 : -1;
    const aligned = long ? flow >= p.flowMin : flow <= 1 - p.flowMin;
    const supports = long ? flow >= 0.5 : flow <= 0.5;
    const edge = long ? lo : hi;       // the zone a long buys / a short sells
    const away = long ? hi : lo;       // the level a breakout has to take
    let kind: PropKind | null = null, trigger: PropTrigger = 'close_reclaim', level = 0, stopRef: number | null = null, why = '';
    // 1) breakout: price just under (long) / over (short) the far edge, buyers / sellers and fresh OI behind it
    if (aligned && (long ? away - c : c - away) >= 0 && (long ? away - c : c - away) <= p.nearAtr * atr) {
      if (inp.oiChg === null) wantsOi = true;
      else if (inp.oiChg >= p.oiMin) { kind = 'breakout'; level = away; why = `${long ? '매수' : '매도'} 테이커 ${Math.round((long ? flow : 1 - flow) * 100)}% · OI ${p.oiBars * 5}분 ${pct1(inp.oiChg)}로 ${long ? '저항' : '지지'} 돌파 대기`; }
    }
    // 2) sweep → reclaim: the near edge was run through in the last 8 bars and price is still within reach of it
    if (!kind && aligned) {
      let ext = long ? Infinity : -Infinity;
      for (let j = i - 7; j <= i; j++) ext = long ? Math.min(ext, bars[j]!.l) : Math.max(ext, bars[j]!.h);
      const swept = long ? ext < edge : ext > edge, near = long ? c < edge + 0.5 * atr : c > edge - 0.5 * atr;
      if (swept && near) { kind = 'sweep_reclaim'; level = edge; stopRef = ext - s * 0.1 * atr; why = `${long ? '저점' : '고점'} ${fmtPx(ext)} 스윕 뒤 ${long ? '매수' : '매도'} 테이커 ${Math.round((long ? flow : 1 - flow) * 100)}% — 구간 회복 확인 대기`; }
    }
    // 3) retest reject: price sits off the edge within 1.5 ATR; a retest that fails closes back away from it
    const dEdge = long ? c - edge : edge - c;
    if (!kind && aligned && dEdge >= 0.3 * atr && dEdge <= 1.5 * atr) { kind = 'retest_reject'; trigger = 'reject'; level = edge; why = `${long ? '지지' : '저항'} ${fmtPx(edge)} 재테스트 대기 · ${long ? '매수' : '매도'} 테이커 ${Math.round((long ? flow : 1 - flow) * 100)}%`; }
    // 4) zone touch: a limit at the edge while flow does not lean against it
    if (!kind && supports && dEdge >= 0.3 * atr && dEdge <= 1.5 * atr) { kind = 'zone_touch'; trigger = 'zone_touch'; level = edge; why = `${long ? '지지' : '저항'} ${fmtPx(edge)} 지정가 · 테이커 ${Math.round((long ? flow : 1 - flow) * 100)}% ${long ? '매수' : '매도'}`; }
    if (!kind) continue;

    const entry = level;
    let dist = Math.max(p.slMinPct * entry, p.slAtr * atr);
    if (stopRef !== null) dist = Math.max(dist, Math.abs(entry - stopRef));
    if (dist > p.slMaxPct * entry) continue;
    const sl = entry - s * dist, t1 = entry + s * p.t1R * dist, t2 = entry + s * p.t2R * dist;
    const netR1 = netRTo(dir, entry, sl, t1);
    if (netR1 < p.minNetR1) continue;
    const d = { dir, trigger, level, sl, t1, t2 };
    drafts.push({
      kind, trigger, dir, level, entry, sl, t1, t2, R1: p.t1R, R2: p.t2R, netR1, riskPct: dist / entry, touchTol: p.touchAtr * atr,
      reason: why, condition: conditionText(d), ctx: { flow, oiChg: inp.oiChg, atrPct },
    });
  }
  return { drafts, wantsOi, skip: null };
}
