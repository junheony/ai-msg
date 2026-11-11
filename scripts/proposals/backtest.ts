/**
 * 제안 생성기 백테스트 (라이브 전 게이트). Replays the live generator over the collector's history (perp.db, read only):
 * cost + funding included, one in-sample / out-of-sample split, a 3-fold walk-forward over the neighbour grid, per-family
 * numbers and the sample it could and could not use. `--log` appends the result to the trial log once (type "seed").
 *   npx tsx scripts/proposals/backtest.ts [--log] [--out file.json]
 */
import { writeFileSync } from 'node:fs';
import { runBacktest } from '../../src/server/hub/proposals/backtest';
import { loadPerp } from '../../src/server/hub/proposals/perpData';
import { evalSet, walkForward } from '../../src/server/hub/proposals/review';
import { currentVersion, createProposalStore } from '../../src/server/hub/proposals/store';
import { mean, meanCi } from '../../src/server/hub/proposals/stats';
import { DATA_START, f3, kst, stateDir } from './lib';

const args = process.argv.slice(2), log = args.includes('--log'), outIdx = args.indexOf('--out');
const to = Math.floor(Date.now() / 300_000) * 300_000, from = DATA_START;
const store = createProposalStore(stateDir());
const ver = currentVersion(await store.loadVersions(Date.now()));
const { data, stats } = loadPerp(from, to);
const full = runBacktest(data, ver.params, { from, to }, ver.ver);
const ev = evalSet(data, ver.params, from, to);
const ci = (a: number[]) => meanCi(a);
const wf = walkForward(data, ver.params, from, to);
const kinds = ['breakout', 'sweep_reclaim', 'retest_reject', 'zone_touch'].map((k) => { const t = full.trades.filter((p) => p.kind === k); const r = t.map((p) => p.result!.r); return { kind: k, n: r.length, r: mean(r), hit: t.filter((p) => p.result!.outcome === 'target').length / Math.max(1, r.length) }; });
const T = full.trades.map((p) => p.result!);
const out = {
  version: ver.ver, period: `${kst(from)} ~ ${kst(to)} KST`, splitAt: kst(ev.splitAt),
  sample: { coinsUsed: stats.used, coinsSkipped: stats.skipped.length, bars5m: stats.bars, barsWithFlow: stats.barsWithFlow, kline: 'bybit 5m (no Binance 5m kline in the store)', flow: 'binance perp_trade taker USD', oi: 'binance oi_hist 5m', funding: 'bybit funding_hist (no Binance funding in the store; real events, 4h/8h)' },
  all: { n: T.length, netR: mean(T.map((r) => r.r)), grossR: mean(T.map((r) => r.grossR)), costR: mean(T.map((r) => r.costR)), fundingR: mean(T.map((r) => r.fundingR)), hit: T.filter((r) => r.outcome === 'target').length / Math.max(1, T.length), unfired: full.unfired },
  is: { ...ci(ev.is) }, oos: { ...ci(ev.oos) }, kinds,
  walkForward: { n: wf.oos.length, ...wf.ci, picks: wf.picks, gridSize: wf.sets },
  gate: { minOosN: 150, oosCiLoAboveZero: ci(ev.oos).lo > 0, pass: ci(ev.oos).lo > 0 && ev.oos.length >= 150 && wf.ci.lo > 0 },
};
console.log(JSON.stringify(out, null, 2));
if (outIdx >= 0 && args[outIdx + 1]) writeFileSync(args[outIdx + 1]!, JSON.stringify(out, null, 2), { mode: 0o600 });
if (log) {
  const seen = (await store.trials()).some((t) => t.type === 'seed');
  if (!seen) await store.appendTrial({ t: Date.now(), type: 'seed', decision: out.gate.pass ? 'adopt' : 'hold', label: `v${ver.ver} 백테스트`, reason: `n=${out.all.n} · IS ${f3(out.is.mean)}R(n=${out.is.n}) · OOS ${f3(out.oos.mean)}R(n=${out.oos.n}, CI하한 ${f3(out.oos.lo)}) · 워크포워드 ${f3(out.walkForward.mean)}R(n=${out.walkForward.n}) · ${out.gate.pass ? '합격' : '합격 기준 미달 — 추정 라벨로만 공개'}`, data: out as unknown as Record<string, unknown> });
}
