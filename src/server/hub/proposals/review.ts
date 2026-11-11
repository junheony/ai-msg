/**
 * 일일 리뷰의 판단부 — pure over the loaded history. Candidates are one-parameter moves of the current version; they are RANKED on the
 * in-sample part only, the best K go to the out-of-sample part, and one is promoted only if, after costs, it beats the
 * current version there with (a) enough trades, (b) a better in-sample mean too (no in-sample-only wins), (c) a difference whose
 * lower confidence bound stays above zero after a multiple-comparison split of alpha over the K tested, and (d) not
 * right after another promotion. A worse or merely noisy candidate is rejected with its reason; every verdict is written
 * to the append-only trial log by the caller. Whether the new version is also profitable on its own (OOS CI lower bound
 * above zero) is recorded as `pass` — "better than now" and "good enough" are different statements and both are shown.
 */
import type { RuleParams, RuleVersion } from '../../../shared/proposal-types';
import { runBacktest, type SymData } from './backtest';
import { diffLower, mean, meanCi } from './stats';
import type { TrialDecision } from './store';

export const REVIEW = { minOosN: 150, minIsN: 150, topK: 3, alpha: 0.05, isShare: 0.6, minDaysBetween: 3 } as const;

export interface Candidate { label: string; params: RuleParams }
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** One-parameter neighbours inside fixed guard rails (the stop never below 0.8 % nor above 3 %, T1 ≥ 1.2 R, …). */
export function neighbors(p: RuleParams): Candidate[] {
  const out: Candidate[] = [];
  const add = (label: string, patch: Partial<RuleParams>) => { const q = { ...p, ...patch }; if (JSON.stringify(q) !== JSON.stringify(p)) out.push({ label, params: q }); };
  for (const d of [-0.004, 0.006, 0.012]) { const v = r4(clamp(p.slMinPct + d, 0.008, 0.03)); add(`slMinPct ${p.slMinPct}→${v}`, { slMinPct: v, slMaxPct: Math.max(p.slMaxPct, v + 0.005) }); }
  for (const m of [0.8, 1.3]) { const v = r4(clamp(p.slAtr * m, 0.4, 2)); add(`slAtr ${p.slAtr}→${v}`, { slAtr: v }); }
  for (const d of [-0.2, 0.3, 0.7]) { const v = r4(clamp(p.t1R + d, 1.2, 3)); add(`t1R ${p.t1R}→${v}`, { t1R: v, t2R: Math.max(p.t2R, r4(v * 1.8)) }); }
  for (const d of [-0.03, 0.04]) { const v = r4(clamp(p.flowMin + d, 0.5, 0.7)); add(`flowMin ${p.flowMin}→${v}`, { flowMin: v }); }
  for (const v of [0.003, 0.01]) add(`oiMin ${p.oiMin}→${v}`, { oiMin: v });
  for (const d of [0.1, 0.25]) { const v = r4(clamp(p.chopMin + d, 0, 0.6)); add(`chopMin ${p.chopMin}→${v}`, { chopMin: v }); }
  for (const v of [12, 48]) add(`expiryBars ${p.expiryBars}→${v}`, { expiryBars: v });
  return out;
}

export interface SetEval { is: number[]; oos: number[]; splitAt: number }
export function evalSet(data: readonly SymData[], params: RuleParams, from: number, to: number, isShare: number = REVIEW.isShare): SetEval {
  const splitAt = from + (to - from) * isShare;
  const o = runBacktest(data, params, { from, to });
  return { is: o.trades.filter((p) => p.createdAt < splitAt).map((p) => p.result!.r), oos: o.trades.filter((p) => p.createdAt >= splitAt).map((p) => p.result!.r), splitAt };
}

export interface Verdict { adopt: boolean; decision: TrialDecision; reason: string; pass: boolean; diffLo: number | null }
export function decidePromotion(cur: { is: number[]; oos: number[] }, cand: { is: number[]; oos: number[] }, o: { k: number; alpha: number; minOosN: number; recentPromotion: boolean }): Verdict {
  const no = (reason: string, decision: TrialDecision = 'reject'): Verdict => ({ adopt: false, decision, reason, pass: false, diffLo: null });
  if (cand.oos.length < o.minOosN) return no(`표본 부족 — OOS ${cand.oos.length}건 < ${o.minOosN}`);
  if (cur.oos.length < o.minOosN) return no(`현행 버전 OOS 표본 부족(${cur.oos.length}건) — 비교 보류`, 'hold');
  const mc = mean(cand.oos), mu = mean(cur.oos);
  if (!(mc > mu)) return no(`현행보다 낮거나 같음 — OOS ${mc.toFixed(3)}R ≤ ${mu.toFixed(3)}R`);
  if (!(mean(cand.is) > mean(cur.is))) return no(`IS 에서 현행보다 낫지 않음(IS ${mean(cand.is).toFixed(3)}R ≤ ${mean(cur.is).toFixed(3)}R) — OOS 만의 우연 의심`);
  const a = o.alpha / Math.max(1, o.k), lo = diffLower(cand.oos, cur.oos, a);
  if (!(lo > 0)) return { ...no(`개선폭이 통계적으로 불충분 — 차이 하한 ${lo.toFixed(3)}R ≤ 0 (다중비교 보정 α=${a.toFixed(4)}, K=${o.k})`), diffLo: lo };
  if (o.recentPromotion) return { ...no('직전 승격 후 대기 기간 — 승격 보류', 'hold'), diffLo: lo };
  return { adopt: true, decision: 'adopt', reason: `OOS ${mc.toFixed(3)}R > 현행 ${mu.toFixed(3)}R, 차이 하한 ${lo.toFixed(3)}R > 0 (α=${a.toFixed(4)}, K=${o.k}, OOS n=${cand.oos.length})`, pass: meanCi(cand.oos).lo > 0, diffLo: lo };
}

export interface ReviewOut {
  evaluated: number; current: { is: number[]; oos: number[] };
  trials: { label: string; params: RuleParams; isN: number; isR: number; oosN: number | null; oosR: number | null; verdict: Verdict | null; reason: string }[];
  adopted: { label: string; params: RuleParams; verdict: Verdict; isN: number; oosN: number; isR: number; oosR: number } | null;
}
/** Evaluate the current version and every neighbour; rank on IS; validate the top K on OOS; promote at most one. */
export function runReview(data: readonly SymData[], cur: RuleVersion, from: number, to: number, now: number, lastPromotionAt: number | null): ReviewOut {
  const base = evalSet(data, cur.params, from, to);
  const cands = neighbors(cur.params).map((c) => ({ ...c, ev: evalSet(data, c.params, from, to) }));
  const ranked = cands.filter((c) => c.ev.is.length >= REVIEW.minIsN).sort((a, b) => mean(b.ev.is) - mean(a.ev.is));
  const top = new Set(ranked.slice(0, REVIEW.topK).map((c) => c.label));
  const recent = lastPromotionAt !== null && now - lastPromotionAt < REVIEW.minDaysBetween * 86_400_000;
  const out: ReviewOut = { evaluated: cands.length, current: { is: base.is, oos: base.oos }, trials: [], adopted: null };
  for (const c of cands) {
    const isR = mean(c.ev.is);
    if (c.ev.is.length < REVIEW.minIsN) { out.trials.push({ label: c.label, params: c.params, isN: c.ev.is.length, isR, oosN: null, oosR: null, verdict: null, reason: `IS 표본 부족(${c.ev.is.length}건 < ${REVIEW.minIsN}) — OOS 미열람` }); continue; }
    if (!top.has(c.label)) { out.trials.push({ label: c.label, params: c.params, isN: c.ev.is.length, isR, oosN: null, oosR: null, verdict: null, reason: `IS 상위 ${REVIEW.topK} 밖(IS ${isR.toFixed(3)}R) — OOS 미열람` }); continue; }
    const v = decidePromotion({ is: base.is, oos: base.oos }, c.ev, { k: REVIEW.topK, alpha: REVIEW.alpha, minOosN: REVIEW.minOosN, recentPromotion: recent });
    out.trials.push({ label: c.label, params: c.params, isN: c.ev.is.length, isR, oosN: c.ev.oos.length, oosR: mean(c.ev.oos), verdict: v, reason: v.reason });
  }
  const winners = out.trials.filter((t) => t.verdict?.adopt).sort((a, b) => (b.oosR ?? 0) - (a.oosR ?? 0));
  const w = winners[0];
  if (w?.verdict) {
    out.adopted = { label: w.label, params: w.params, verdict: w.verdict, isN: w.isN, oosN: w.oosN!, isR: w.isR, oosR: w.oosR! };
    for (const o of winners.slice(1)) { o.verdict = { ...o.verdict!, adopt: false, decision: 'hold', reason: `승격 후보 중 2순위 — 한 번에 하나만 승격(${w.label})` }; o.reason = o.verdict.reason; }
  }
  return out;
}

/**
 * Walk-forward on the grid of the base version and its neighbours: the period is cut into `folds` + 1 slices; for each test
 * slice the best set on ALL earlier slices (n ≥ minN) is picked and scored on the test slice only. The concatenated test
 * slices are the walk-forward OOS.
 */
export function walkForward(data: readonly SymData[], base: RuleParams, from: number, to: number, folds = 3, minN = 100) {
  const sets = [{ label: 'base', params: base }, ...neighbors(base)].map((c) => ({ ...c, trades: runBacktest(data, c.params, { from, to }).trades.map((p) => ({ at: p.createdAt, r: p.result!.r })) }));
  const edge = (k: number) => from + ((to - from) * k) / (folds + 1);
  const oos: number[] = [], picks: { fold: number; label: string; isR: number; oosR: number; n: number }[] = [];
  for (let f = 1; f <= folds; f++) {
    const trainTo = edge(f), testFrom = edge(f), testTo = f === folds ? to + 1 : edge(f + 1);
    let best: { label: string; r: number; trades: { at: number; r: number }[] } | null = null;
    for (const s of sets) {
      const tr = s.trades.filter((t) => t.at < trainTo).map((t) => t.r);
      if (tr.length < minN) continue;
      const m = mean(tr);
      if (!best || m > best.r) best = { label: s.label, r: m, trades: s.trades };
    }
    if (!best) continue;
    const t = best.trades.filter((x) => x.at >= testFrom && x.at < testTo).map((x) => x.r);
    oos.push(...t);
    picks.push({ fold: f, label: best.label, isR: best.r, oosR: mean(t), n: t.length });
  }
  return { oos, picks, ci: meanCi(oos), sets: sets.length };
}
