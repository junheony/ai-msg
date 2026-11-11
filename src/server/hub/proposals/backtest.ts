/**
 * 백테스트 엔진 — pure over arrays (the data loader is separate). It replays the live generator and lifecycle bar by bar,
 * so a backtested number is the live code's number: generation at each closed bar sees only bars up to it, the cooldown and
 * the one-open-per-direction rule are the live ones, and scoring is net of fee + slippage + the real funding series.
 */
import type { Bar5, Proposal, RuleParams } from '../../../shared/proposal-types';
import { advance, freeze, isOpen, type FundingSum } from './lifecycle';
import { BAR_MS, generate, oiChange } from './rules';

export interface SymData { sym: string; bars: Bar5[]; /** Funding events, ascending: ms + rate per 8h. */ funding: { t: number; rate: number }[] }
export interface BtOut { trades: Proposal[]; /** Proposals that never fired (expired / invalidated before entry). */ unfired: number; generated: number; barsScanned: number }

/** Sum of the funding events (ms, rate) that fall in (from, to]; the events are ascending. */
export function fundingSumOf(ev: readonly { t: number; rate: number }[]): FundingSum {
  return (from, to) => {
    let lo = 0, hi = ev.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ev[m]!.t <= from) lo = m + 1; else hi = m; }
    let s = 0;
    for (let k = lo; k < ev.length && ev[k]!.t <= to; k++) s += ev[k]!.rate;
    return s;
  };
}
/** The rate of the latest event at or before `t` (the creation snapshot). */
export function rateBefore(ev: readonly { t: number; rate: number }[], t: number): number {
  let lo = 0, hi = ev.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (ev[m]!.t <= t) lo = m + 1; else hi = m; }
  return lo > 0 ? ev[lo - 1]!.rate : 0;
}

export function runBacktest(data: readonly SymData[], params: RuleParams, range: { from: number; to: number }, ver = 1): BtOut {
  const out: BtOut = { trades: [], unfired: 0, generated: 0, barsScanned: 0 };
  for (const d of data) {
    const sum = fundingSumOf(d.funding);
    const active: Proposal[] = [];
    const lastClose = new Map<string, number>();
    const bars = d.bars;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i]!, closeAt = b.t + BAR_MS;
      for (let k = active.length - 1; k >= 0; k--) {
        const p = active[k]!;
        advance(p, [b], sum);
        if (!isOpen(p)) { active.splice(k, 1); lastClose.set(p.dir, closeAt); if (p.result) out.trades.push(p); else out.unfired++; }
      }
      if (closeAt < range.from || closeAt >= range.to) continue;
      out.barsScanned++;
      const g = generate({ sym: d.sym, bars, i, oiChg: oiChange(bars, i, params.oiBars) }, params);
      for (const dr of g.drafts) {
        if (active.some((p) => p.dir === dr.dir)) continue;
        const last = lastClose.get(dr.dir);
        if (last !== undefined && closeAt - last < params.cooldownBars * BAR_MS) continue;
        const p = freeze(dr, { sym: d.sym, ver, params, now: closeAt, signalClose: closeAt, fundingRate: rateBefore(d.funding, closeAt) });
        out.generated++;
        active.push(p);
      }
    }
    for (const p of active) { if (p.result) out.trades.push(p); else out.unfired++; }
  }
  return out;
}
