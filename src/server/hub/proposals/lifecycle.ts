/**
 * 제안 수명 + 채점 — pure. `freeze` makes the record once (levels, R, expiry and rule version never change again);
 * `advance` moves it through closed 5m bars: 대기 → 발동 → 익절/손절, or 만료·무효. Inside one bar the stop is checked before the
 * target (conservative), a limit fill gets no target credit in its own bar, and a gap through the stop exits at the open.
 * Scoring is net R: taker fee both sides, slippage on the entry (and on a stop exit), and funding for every 8h funding
 * time held (long pays a positive rate). Same code in the live scanner and the backtest.
 */
import { ENTRY_COST } from '../../../shared/entry-plan';
import type { Bar5, PropDir, PropResult, Proposal, RuleParams, PropSummary, OiAtProposal } from '../../../shared/proposal-types';
import { BAR_MS, type Draft } from './rules';

const FUNDING_MS = 8 * 3_600_000;
/** Sum of the funding rates paid at the funding times in (from, to] — real events in a backtest, an 8h-grid estimate live. */
export type FundingSum = (from: number, to: number) => number;
export const estimateFunding = (rate: number): FundingSum => (from, to) => Math.max(0, Math.floor(to / FUNDING_MS) - Math.floor(from / FUNDING_MS)) * rate;

export function freeze(d: Draft, o: { sym: string; ver: number; params: RuleParams; now: number; signalClose: number; fundingRate: number; wall?: string | null; oi?: OiAtProposal }): Proposal {
  const id = `${o.sym}:${d.dir}:${d.kind}:${o.signalClose}`;
  return {
    id, sym: o.sym, tf: '5m', dir: d.dir, trigger: d.trigger, kind: d.kind, ver: o.ver,
    createdAt: o.now, signalClose: o.signalClose, level: d.level, entry: d.entry, sl: d.sl, t1: d.t1, t2: d.t2,
    R1: d.R1, R2: d.R2, netR1: d.netR1, riskPct: d.riskPct,
    expiresAt: o.signalClose + o.params.expiryBars * BAR_MS, maxHoldAt: o.signalClose + (o.params.expiryBars + o.params.maxHoldBars) * BAR_MS,
    touchTol: d.touchTol, fundingRate: o.fundingRate, reason: d.reason, condition: d.condition, estimated: true,
    status: 'pending', statusAt: o.now, fill: null, firedAt: null, checkedTo: o.signalClose, result: null, post: null,
    ctx: { flow: d.ctx.flow, oiChg: d.ctx.oiChg, atrPct: d.ctx.atrPct, wall: o.wall ?? null }, src: d.src,
    ...(o.oi ? { oi: o.oi } : {}),
  };
}

const sgn = (dir: PropDir): 1 | -1 => (dir === 'LONG' ? 1 : -1);
export const isOpen = (p: Pick<Proposal, 'status'>): boolean => p.status === 'pending' || p.status === 'triggered';

/** Funding paid (positive) or received (negative), as a fraction of the notional, for the funding times in (from, to]. */
export const fundingCost = (dir: PropDir, from: number, to: number, sum: FundingSum): number => sum(from, to) * sgn(dir);

function settle(p: Proposal, outcome: PropResult['outcome'], exit: number, closedAt: number, mfe: number, mae: number, sum: FundingSum): PropResult {
  const s = sgn(p.dir), fill = p.fill ?? p.entry, risk = Math.abs(p.entry - p.sl);
  const gross = ((exit - fill) * s) / risk;
  const exitSlip = outcome === 'stopped' ? ENTRY_COST.slip : 0;
  const costR = (fill * (ENTRY_COST.fee + ENTRY_COST.slip) + exit * (ENTRY_COST.fee + exitSlip)) / risk;
  const fundingR = (fundingCost(p.dir, p.firedAt ?? closedAt, closedAt, sum) * fill) / risk;
  return { outcome, fill, exit, r: gross - costR - fundingR, grossR: gross, costR, fundingR, mfeR: mfe, maeR: mae, holdBars: Math.max(0, Math.round((closedAt - (p.firedAt ?? closedAt)) / BAR_MS)), firedAt: p.firedAt ?? closedAt, closedAt };
}

export function advance(p: Proposal, bars: readonly Bar5[], sum: FundingSum = estimateFunding(p.fundingRate)): Proposal {
  const s = sgn(p.dir), risk = Math.abs(p.entry - p.sl);
  let mfe = p.result?.mfeR ?? 0, mae = p.result?.maeR ?? 0;
  const track = (b: Bar5) => { const f = s === 1 ? b.h : b.l, a = s === 1 ? b.l : b.h; mfe = Math.max(mfe, ((f - (p.fill ?? p.entry)) * s) / risk); mae = Math.min(mae, ((a - (p.fill ?? p.entry)) * s) / risk); };
  for (const b of bars) {
    const closeAt = b.t + BAR_MS;
    if (closeAt <= p.checkedTo) continue;
    if (!isOpen(p)) break;
    if (p.status === 'pending') {
      if (closeAt > p.expiresAt) { p.status = 'expired'; p.statusAt = p.expiresAt; p.checkedTo = closeAt; break; }
      const dead = s === 1 ? b.c < p.sl : b.c > p.sl;
      let fired: number | null = null;
      if (p.trigger === 'zone_touch') { if (s === 1 ? b.l <= p.level : b.h >= p.level) fired = p.level; }
      else if (p.trigger === 'close_reclaim') { if (s === 1 ? b.c > p.level : b.c < p.level) fired = b.c; }
      else if ((s === 1 ? b.l <= p.level + p.touchTol && b.c > p.level : b.h >= p.level - p.touchTol && b.c < p.level)) fired = b.c;
      if (fired === null && dead) { p.status = 'invalidated'; p.statusAt = closeAt; p.checkedTo = closeAt; break; }
      if (fired !== null) {
        // chasing: the fill is already past T1, or farther than half a stop from the frozen entry → the setup is over
        if ((fired - p.t1) * s >= 0 || Math.abs(fired - p.entry) > 0.5 * risk) { p.status = 'invalidated'; p.statusAt = closeAt; p.checkedTo = closeAt; break; }
        p.fill = fired; p.firedAt = p.trigger === 'zone_touch' ? b.t : closeAt; p.status = 'triggered'; p.statusAt = p.firedAt;
        if (p.trigger === 'zone_touch') {
          // a limit fill: the same bar may already hit the stop; no target credit in the fill bar
          track(b);
          if (s === 1 ? b.l <= p.sl : b.h >= p.sl) { p.result = settle(p, 'stopped', p.sl, closeAt, mfe, mae, sum); p.status = 'stopped'; p.statusAt = closeAt; }
        }
      }
      p.checkedTo = closeAt;
      continue;
    }
    // triggered
    track(b);
    const gapStop = s === 1 ? b.o <= p.sl : b.o >= p.sl;
    if (gapStop || (s === 1 ? b.l <= p.sl : b.h >= p.sl)) { p.result = settle(p, 'stopped', gapStop ? b.o : p.sl, closeAt, mfe, mae, sum); p.status = 'stopped'; p.statusAt = closeAt; }
    else if (s === 1 ? b.h >= p.t1 : b.l <= p.t1) { p.result = settle(p, 'target', p.t1, closeAt, mfe, mae, sum); p.status = 'target'; p.statusAt = closeAt; }
    else if (closeAt >= p.maxHoldAt) { p.result = settle(p, 'timeout', b.c, closeAt, mfe, mae, sum); p.status = 'expired'; p.statusAt = closeAt; }
    p.checkedTo = closeAt;
  }
  return p;
}

/** A pending record whose window has passed without any further bar (the scanner's own clock). */
export function expireByClock(p: Proposal, now: number): Proposal {
  if (p.status === 'pending' && now >= p.expiresAt + BAR_MS) { p.status = 'expired'; p.statusAt = p.expiresAt; }
  return p;
}

export function summarize(list: readonly Pick<Proposal, 'result'>[]): PropSummary {
  const done = list.filter((p): p is { result: PropResult } => p.result !== null);
  const wins = done.filter((p) => p.result.outcome === 'target').length, losses = done.filter((p) => p.result.outcome === 'stopped').length;
  const sumR = done.reduce((a, p) => a + p.result.r, 0);
  return { n: done.length, wins, losses, timeouts: done.length - wins - losses, hitRate: done.length ? wins / done.length : null, avgR: done.length ? sumR / done.length : null, sumR };
}
