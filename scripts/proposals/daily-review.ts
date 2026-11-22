/**
 * 일일 리뷰 잡 (systemd user timer). Aggregates the live log by version / family / tag, proposes parameter changes as VERSIONED
 * candidates, validates them against the current version out of sample, and promotes one only when it is better after costs
 * (see hub/proposals/review.ts for the guards). Every adopt / reject lands in the append-only trial log with its reason;
 * promoted versions are appended to rule-versions.json (a live proposal keeps the version it was generated under).
 * Writes only the proposal feature's own files; reads perp.db read-only; no order, no ledger, no paper book.
 *   npx tsx scripts/proposals/daily-review.ts [--dry] [--days 90]
 */
import { runReview } from '../../src/server/hub/proposals/review';
import { loadPerp } from '../../src/server/hub/proposals/perpData';
import { buildStats } from '../../src/server/hub/proposals/service';
import { createProposalStore, currentVersion } from '../../src/server/hub/proposals/store';
import { mean, meanCi } from '../../src/server/hub/proposals/stats';
import type { Proposal, RuleVersion } from '../../src/shared/proposal-types';
import { DATA_START, f3, kst, stateDir } from './lib';

const args = process.argv.slice(2), dry = args.includes('--dry');
const days = Number(args[args.indexOf('--days') + 1]) || 90;
const now = Date.now(), to = Math.floor(now / 300_000) * 300_000, from = Math.max(DATA_START, to - days * 86_400_000);
const t0 = Date.now(), lap = (what: string) => console.error(`[daily-review] ${what} +${Math.round((Date.now() - t0) / 1000)}s rss ${(process.memoryUsage().rss / 1e9).toFixed(1)}G`); // 어디서 오래 걸리는지 review.log 에 남긴다
const store = createProposalStore(stateDir());
const reg = await store.loadVersions(now), cur = currentVersion(reg);

// 1) live record: closed proposals by version / family / tag
const closed = (await store.events<{ type: string; p: Proposal }>()).filter((e) => e.type === 'closed').map((e) => e.p);
const st = buildStats(closed);
const byKind = ['breakout', 'sweep_reclaim', 'retest_reject', 'zone_touch'].map((k) => { const m = closed.filter((p) => p.kind === k && p.result); return `${k}:${m.length}건/${m.length ? f3(mean(m.map((p) => p.result!.r))) : '—'}R`; }).join(' ');

// 2) candidates on the stored history
const { data, stats } = loadPerp(from, to);
lap(`loadPerp 코인 ${stats.used} 봉 ${stats.bars}`);
const rv = runReview(data, cur, from, to, now, [...reg.versions].reverse().find((v) => v.parent !== null)?.createdAt ?? null);
lap(`runReview 후보 ${rv.evaluated}`);
const lines = rv.trials.map((t) => ({ t: now, type: 'trial' as const, decision: (t.verdict?.decision ?? 'reject') as 'adopt' | 'reject' | 'hold', label: `v${cur.ver} → ${t.label}`, reason: t.reason, data: { isN: t.isN, isR: t.isR, oosN: t.oosN, oosR: t.oosR } }));
const curOos = meanCi(rv.current.oos);
const summary = `기간 ${kst(from)}~${kst(to)} KST · 코인 ${stats.used}개 · 현행 v${cur.ver}: IS ${f3(mean(rv.current.is))}R(n=${rv.current.is.length}) OOS ${f3(curOos.mean)}R(n=${curOos.n}, CI하한 ${f3(curOos.lo)}) · 후보 ${rv.evaluated}개 중 ${rv.adopted ? `승격 ${rv.adopted.label}` : '승격 없음'} · 라이브 종료 ${st.summary.n}건 ${st.summary.avgR === null ? '' : `평균 ${f3(st.summary.avgR)}R`} · ${byKind}`;
const out: Record<string, unknown> = { summary, tags: st.topFails, byVersion: st.byVersion };

if (!dry) {
  for (const l of lines) await store.appendTrial(l);
  await store.appendTrial({ t: now, type: 'review', decision: rv.adopted ? 'adopt' : 'hold', label: `일일 리뷰 v${cur.ver}`, reason: summary, data: { topFails: st.topFails } });
}
if (rv.adopted) {
  const a = rv.adopted, ver = Math.max(...reg.versions.map((v) => v.ver)) + 1;
  const nv: RuleVersion = { ver, createdAt: now, parent: cur.ver, params: a.params, note: `v${ver} — ${a.label}`, evidence: { nIs: a.isN, nOos: a.oosN, rIs: a.isR, rOos: a.oosR, diffLo: a.verdict.diffLo, period: `${kst(from)}~${kst(to)} KST` } };
  out.promoted = nv;
  if (!dry) {
    await store.saveVersions({ current: ver, versions: [...reg.versions, nv] });
    await store.appendTrial({ t: now, type: 'adopt', decision: 'adopt', label: `v${cur.ver} → v${ver} (${a.label})`, reason: `${a.verdict.reason}${a.verdict.pass ? ' · 절대 기준(OOS CI하한>0) 통과' : ' · 절대 기준 미통과(현행보다 낫지만 아직 수익 구간 아님)'}`, data: { pass: a.verdict.pass, from: cur.ver, to: ver } });
  }
}
console.log(JSON.stringify(out, null, 2));
