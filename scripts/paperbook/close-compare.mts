// 종가형 진입 비교 (moved into the repo 2026-11-15 from ~/jobs/msg-rescore1-fix-20261115/a-close/scripts/close-compare.mts).
// Read-only over the paper book: `tsx scripts/paperbook/close-compare.mts --out <dir> [--cache <dir>]… [--fetch]`
//   <dir>/set578.json         the pinned card set ({at, set: id[]})
//   <dir>/server-snap/        a copy of the paper book's cards.json, evals.json, variants.json (taken by hand, read only)
//   --cache <dir>             candle caches to read ({sym}.json = {m5, fund}); the first one is also where --fetch writes
//                             (default <dir>/cc-cache)
//   --fetch                   cards neither cache has are fetched through MSG's one Binance door (hub/binanceScript.ts:
//                             the server's relay / pool, so the shared IP budget with NEXUS decides); a 418 / 429 stops
//                             at once, what is done stays cached
//   --no-linux                with --fetch: the remote hosts only, never this box's IP (no relay)
//   (a) confirm — the book's rules now: a close-type card fills at the confirming 4H close (RULES_V2)
//   (b) retest  — after that close, a limit at the zone price live for the next 4H bar only (RULES_RETEST)
//   (c) off     — close-type cards are not traded; only zone_touch cards (RULES_V2 results of those)
// The choice rule (owner): the highest EV a trade after costs; a way with < 30 trades is out; within 0.03R the simpler one (① > ③ > ②).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { BinanceLimited, scriptBinance } from '../../src/server/hub/binanceScript';
import { evaluateCard, RULES_RETEST, RULES_V2, cardHorizon, M5_MS, type M5, type Funding } from '../../src/server/hub/cardEval';
import { scoreRow } from '../../src/server/hub/scorecard';
import type { CardEval, CardInput, ScoreRow } from '../../src/shared/paperbook';

const argv = process.argv.slice(2);
const opt = (k: string) => argv.flatMap((a, i) => (a === k && argv[i + 1] ? [argv[i + 1]!] : []));
const OUT = path.resolve(opt('--out')[0] ?? (() => { throw new Error('--out <dir> is required'); })());
const SNAP = path.join(OUT, 'server-snap');
const CACHES = (opt('--cache').length ? opt('--cache') : [path.join(OUT, 'cc-cache')]).map((d) => path.resolve(d));
const FETCH = argv.includes('--fetch');
const rd = async <T,>(f: string): Promise<T> => JSON.parse(await readFile(f, 'utf8')) as T;

const pin = await rd<{ at: number; set: string[] }>(path.join(OUT, 'set578.json'));
const cards = new Map((await rd<CardInput[]>(path.join(SNAP, 'cards.json'))).map((c) => [c.id, c]));
const srvEvals = await rd<Record<string, CardEval>>(path.join(SNAP, 'evals.json'));
const srvVariants = await rd<Record<string, { retest?: CardEval }>>(path.join(SNAP, 'variants.json'));
const set = pin.set.map((id) => cards.get(id)!);
const isClose = (c: CardInput) => c.triggerType !== 'zone_touch';
const now = Date.now();

// --- network, only with --fetch: the one door --------------------------------------------------------------------------
let stopped: string | null = null;
async function fetchSym(get: (u: string) => Promise<unknown>, sym: string, from: number, to: number): Promise<{ m5: M5[]; fund: Funding[] }> {
  const m5: M5[] = [];
  for (let s = from; s < to;) {
    const q = await get(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}USDT&interval=5m&startTime=${s}&limit=1000`) as unknown[][];
    if (!q.length) break;
    for (const k of q) { const b = [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])] as M5; if (b[0] + M5_MS <= now && b[0] < to && (!m5.length || b[0] > m5[m5.length - 1]![0])) m5.push(b); }
    s = Number(q[q.length - 1]![0]) + M5_MS;
    if (q.length < 1000) break;
  }
  const fq = await get(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${sym}USDT&startTime=${from}&endTime=${to}&limit=1000`) as { fundingTime: number; fundingRate: string }[];
  return { m5, fund: fq.map((x) => ({ t: Number(x.fundingTime), rate: Number(x.fundingRate) })) };
}

// --- ① and ② per card: cache candles, then the book's own results, then (only with --fetch) the network ---------------
const confirm = new Map<string, CardEval>(), retest = new Map<string, CardEval>(), src: Record<string, number> = {};
const note = (k: string) => { src[k] = (src[k] ?? 0) + 1; };
const cacheCheck = { same: 0, diff: [] as string[] };
const bySym = new Map<string, CardInput[]>();
for (const c of set) (bySym.get(c.sym) ?? bySym.set(c.sym, []).get(c.sym)!).push(c);
const take = (c: CardInput, bars: M5[], fund: Funding[], how: string) => {
  const a = evaluateCard(c, bars, now, fund, RULES_V2), b = evaluateCard(c, bars, now, fund, RULES_RETEST);
  if (a.final && !confirm.has(c.id)) {
    confirm.set(c.id, a); note(`①:${how}`);
    const s = srvEvals[c.id];
    if (s?.final) { if (s.outcome === a.outcome && Math.abs((s.realizedR ?? 0) - (a.realizedR ?? 0)) < 1e-9) cacheCheck.same++; else cacheCheck.diff.push(`${c.id} ${how}=${a.outcome}/${a.realizedR} book=${s.outcome}/${s.realizedR}`); }
  }
  if (isClose(c) && b.final && !retest.has(c.id)) { retest.set(c.id, b); note(`②:${how}`); }
};
for (const [sym, cs] of bySym) for (const dir of CACHES) {
  const cached = await rd<{ m5: M5[]; fund: Funding[] }>(path.join(dir, `${sym}.json`)).catch(() => null);
  if (cached) for (const c of cs) take(c, cached.m5.filter((b) => b[0] < cardHorizon(c)), cached.fund, 'cache');
}
for (const c of set) {
  if (!confirm.has(c.id) && srvEvals[c.id]?.final) { confirm.set(c.id, srvEvals[c.id]!); note('①:book'); }
  const r = srvVariants[c.id]?.retest;
  if (isClose(c) && !retest.has(c.id) && r?.final) { retest.set(c.id, r); note('②:book'); }
}
const missing = () => set.filter((c) => !confirm.has(c.id) || (isClose(c) && !retest.has(c.id)));
let via: string | null = null, calls = 0;
if (FETCH && missing().length) {
  const binance = await scriptBinance({ noLinux: argv.includes('--no-linux') });
  via = binance.via;
  const need = new Map<string, CardInput[]>();
  for (const c of missing()) (need.get(c.sym) ?? need.set(c.sym, []).get(c.sym)!).push(c);
  try {
    for (const [sym, cs] of need) {
      const from = Math.min(...cs.map((c) => c.signalBarClose)), to = Math.min(now, Math.max(...cs.map((c) => cardHorizon(c))));
      const got = await fetchSym((u) => binance.getJson(u), sym, from, to);
      await mkdir(CACHES[0]!, { recursive: true }); await writeFile(path.join(CACHES[0]!, `${sym}.json`), JSON.stringify(got));
      for (const c of cs) take(c, got.m5.filter((b) => b[0] < cardHorizon(c)), got.fund, 'fetch');
    }
  } catch (e) { if (!(e instanceof BinanceLimited)) throw e; stopped = e.message; console.log(`network stopped: ${stopped}`); }
  calls = binance.calls();
}

// --- rows ------------------------------------------------------------------------------------------------------------
const closeSet = set.filter(isClose);
const noRetest = closeSet.filter((c) => !retest.has(c.id));
// (A) the whole set: ② leaves out the close cards it has no final result for (they are counted, not guessed)
const all578 = {
  confirm: scoreRow('v2', set.map((c) => ({ c, e: confirm.get(c.id)! }))),
  retest: scoreRow('retest', set.filter((c) => !isClose(c) || retest.has(c.id)).map((c) => ({ c, e: isClose(c) ? retest.get(c.id)! : confirm.get(c.id)! }))),
  off: scoreRow('zoneOnly', set.filter((c) => !isClose(c)).map((c) => ({ c, e: confirm.get(c.id)! }))),
};
// (B) the same cards for all three: the set minus the close cards with no ② result yet
const same = set.filter((c) => !isClose(c) || retest.has(c.id));
const sameRows = {
  confirm: scoreRow('v2', same.map((c) => ({ c, e: confirm.get(c.id)! }))),
  retest: scoreRow('retest', same.map((c) => ({ c, e: isClose(c) ? retest.get(c.id)! : confirm.get(c.id)! }))),
  off: scoreRow('zoneOnly', same.filter((c) => !isClose(c)).map((c) => ({ c, e: confirm.get(c.id)! }))),
};
const closeOnly = {
  confirm: scoreRow('v2', closeSet.filter((c) => retest.has(c.id)).map((c) => ({ c, e: confirm.get(c.id)! }))),
  retest: scoreRow('retest', closeSet.filter((c) => retest.has(c.id)).map((c) => ({ c, e: retest.get(c.id)! }))),
};
const tally = (m: Map<string, CardEval>) => closeSet.filter((c) => m.has(c.id)).reduce<Record<string, number>>((o, c) => { const k = m.get(c.id)!.outcome; o[k] = (o[k] ?? 0) + 1; return o; }, {});
const SIMPLE = ['confirm', 'off', 'retest'] as const;
function pick(rows: Record<(typeof SIMPLE)[number], ScoreRow>) {
  const ok = SIMPLE.filter((k) => rows[k].n >= 30 && rows[k].evR !== null);
  const best = Math.max(...ok.map((k) => rows[k].evR!));
  return { eligible: ok, best, pick: ok.find((k) => rows[k].evR! >= best - 0.03)! };
}
const out = {
  ranAt: now, pinnedAt: pin.at, cards: set.length, closeCards: closeSet.length, src, via, calls, stopped,
  cacheCheck: { same: cacheCheck.same, diff: cacheCheck.diff.slice(0, 10) },
  noRetest: { n: noRetest.length, open: noRetest.filter((c) => srvVariants[c.id]?.retest).length, notYet: noRetest.filter((c) => !srvVariants[c.id]?.retest).length, ids: noRetest.map((c) => c.id) },
  all578, same: { cards: same.length, rows: sameRows }, closeOnly, outcomes: { confirm: tally(confirm), retest: tally(retest) },
  choice: { all578: pick(all578), same: pick(sameRows) },
};
await writeFile(path.join(OUT, 'close-compare.json'), JSON.stringify(out, null, 1));
await writeFile(path.join(OUT, 'close-compare-evals.json'), JSON.stringify({ confirm: Object.fromEntries(confirm), retest: Object.fromEntries(retest) }));
const f = (r: ScoreRow) => `n ${r.n} · win ${r.winRate === null ? '—' : (r.winRate * 100).toFixed(1)}% · EV ${r.evR?.toFixed(4)}R · cost ${r.costR?.toFixed(4)} · dropped ${r.dropped} · dup ${r.dup} · open ${r.open}`;
for (const [name, rows] of [[`${set.length}`, all578], [`same ${same.length}`, sameRows]] as const) for (const k of SIMPLE) console.log(`${name} ${k}: ${f(rows[k])}`);
console.log(JSON.stringify({ src, via, calls, stopped, cacheCheck: out.cacheCheck, noRetest: { n: out.noRetest.n, open: out.noRetest.open, notYet: out.noRetest.notYet }, choice: out.choice, closeOnly: { confirm: f(closeOnly.confirm), retest: f(closeOnly.retest) }, outcomes: out.outcomes }, null, 1));
