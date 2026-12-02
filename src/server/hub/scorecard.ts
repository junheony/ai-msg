/**
 * 보정 전후 성적표 — the same 타점 cards scored under the old rules and each correction in turn (owner 2026-11-15 04:06,
 * follow-up). One card = one trade (no book: no 1% sizing, halts or one-position rule), so the rows compare card quality only.
 *   before   — the old rules: limit fills on candles from before the card, close-type fills at the zone price, no gate at the fill
 *   noFlag   — the same, without the 23 cards the audit flagged 소급 의심 (flags.jsonl)
 *   closeFix — that, plus close-type fills at the trigger bar's close with net R ≥ 2 re-applied
 *   v2       — the book's rules (a limit fills only on candles opened after the card), read from the card event log
 * 종가형 진입 비교 (2026-11-15 v3), over the same cards — v2 is (a), a close-type card bought at the confirming 4H close:
 *   retest   — (b) after that close, a limit at the zone price for the next 4H bar (limit cards as in v2)
 *   zoneOnly — (c) close-type cards off: v2 over the limit (zone_touch) cards only
 * 선별 후보 (2026-11-15 v4, WITH_TREND_REG): withTrend — v2 over the cards that were not '추세 역행' at the freeze (cards whose
 *   flag is unknown are left out and counted); the book itself still trades every card.
 * 측정 보강 (2026-11-16, 트레이딩룸 결정 4 — ① 유지, 측정 줄만): nextOpen — ① but bought at the open of the first 5m candle
 *   after the confirming close (cardEval RULES_NEXT_OPEN); `compare` puts v2 and nextOpen side by side counted two more ways:
 *   with the trades still open at their last price (검열 편향: the rows count finished cards only) and without the trades
 *   filled on 2026-11-14 KST (the day that carried the sample).
 * 기록 전용 (2026-11-18, BTC_DOWN_SHORT_REG): btcDownShort — v2, but a SHORT only when BTC was in a 4h downtrend at its fill
 *   (btcTrend.ts btcDown4h: 3 closed bars in a row, only bars closed after the reader's since_ms); LONG as v2; a short whose trend is unknown is left out and counted. Always the last row and
 *   `btcDownShortCheck` the last key, so everything before them is byte-for-byte what it was; the book never reads either.
 * 목표가 도달 시간 (2026-11-16, 측정 줄): `hitTime` = the same two rule sets over the very trades `compare` counts, with each
 *   trade's 1m minutes to 1R / 2R / t1 / stop (hitTime.ts, records from the 1m reader) — read by no rule or verdict.
 * Every row is computed over the same cards: those every rule set has finished. Pure.
 */
import { BOOK_CAP, BTC_DOWN_SHORT_REG, CLOSED_OUTCOMES, EXCLUDED_DAY, WITH_TREND_REG, type BtcDownShortCheck, type CardEval, type CardInput, type CompareRow, type OpenCount, type ScoreRow, type ScoreRowKey, type Scorecard, type WithTrendCheck } from '../../shared/paperbook';
import type { PushPayload } from '../push/PushNotifier';
import { btcDown4h, btcRegimeChanges, type BtcJudgeOpts } from './btcTrend';
import { realized } from './cardEval';
import { FOUR_H_MS, type Bar } from './entryPlan';
import { hitTimeRow, type HitRec } from './hitTime';
import { H4_MS, purgedSplit } from './purgedSplit';

/** The extra rule sets per card (v2 is the book's own eval). `retest` only for close-type cards (a limit card's is its v2). */
export interface VariantEvals { old: CardEval; closeFix: CardEval; retest?: CardEval; /** ① at the next 5m open (close-type only, 2026-11-16). */ nextOpen?: CardEval }
export const isCloseType = (c: Pick<CardInput, 'triggerType'>): boolean => c.triggerType !== 'zone_touch';
/** Every rule set of this card has finished. */
export const variantsFinal = (c: Pick<CardInput, 'triggerType'>, v: VariantEvals | undefined): boolean => !!v && v.old.final && v.closeFix.final && (!isCloseType(c) || (!!v.retest?.final && !!v.nextOpen?.final));

const mean = (xs: readonly number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** The trades a row counts: closed, with an R, the same fill once. `dup` / `dropped` / `open` are what it left out. */
function countedOf(evals: readonly { c: CardInput; e: CardEval }[]) {
  const seen = new Set<string>();
  const kept: { c: CardInput; e: CardEval }[] = [];
  let dup = 0, dropped = 0, open = 0;
  for (const x of evals) {
    const { c, e } = x;
    if (e.outcome === 'dropped') { dropped++; continue; }
    if (e.outcome === 'open') { open++; continue; }
    if (!CLOSED_OUTCOMES.includes(e.outcome) || e.realizedR === null) continue;
    const k = `${c.sym}|${c.dir}|${e.fillAt}|${e.fillPx}`;
    if (seen.has(k)) { dup++; continue; }
    seen.add(k);
    kept.push(x);
  }
  return { kept, dup, dropped, open };
}

export function scoreRow(key: ScoreRowKey, evals: readonly { c: CardInput; e: CardEval }[]): ScoreRow {
  const { kept, dup, dropped, open } = countedOf(evals);
  const closed = kept.map((x) => x.e);
  const beforeCard = closed.filter((e) => e.beforeCard).length;
  const r = closed.map((e) => e.realizedR!);
  const wins = r.filter((x) => x > 0).length;
  return {
    key, n: closed.length, wins, winRate: closed.length ? wins / closed.length : null,
    // price move only: realized = move − cost + funding
    avgR: mean(closed.map((e) => e.realizedR! + (e.costR ?? 0) - (e.fundingR ?? 0))),
    evR: mean(r), costR: mean(closed.map((e) => e.costR ?? 0)), fundingR: mean(closed.map((e) => e.fundingR ?? 0)),
    dropped, dup, open, beforeCard,
  };
}

const KST_MS = 9 * 3_600_000;
const kstDay = (ms: number): string => new Date(ms + KST_MS).toISOString().slice(0, 10);

/** The trades `openCount` counts: filled, closed with an R or still open, the same fill once. */
function openSetOf(evals: readonly { c: CardInput; e: CardEval }[]): { c: CardInput; e: CardEval }[] {
  const seen = new Set<string>();
  return evals.filter(({ c, e }) => {
    if (e.fillAt === null || e.fillPx === null) return false;
    if (e.outcome !== 'open' && (!CLOSED_OUTCOMES.includes(e.outcome) || e.realizedR === null)) return false;
    const k = `${c.sym}|${c.dir}|${e.fillAt}|${e.fillPx}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * 미확정 포함: the closed trades as in a row plus the ones still open, each at its last price (`markPx`, fee + slippage on
 * both legs as if closed there; no funding yet). Same fill once, as in a row. An open trade without a price yet is `unmarked`.
 */
export function openCount(evals: readonly { c: CardInput; e: CardEval }[]): OpenCount {
  const r: number[] = [];
  let closed = 0, open = 0, unmarked = 0;
  for (const { c, e } of openSetOf(evals)) {
    if (e.outcome !== 'open') { closed++; r.push(e.realizedR!); continue; }
    if (e.markPx === undefined || e.markAt === undefined) { unmarked++; continue; }
    open++; r.push(realized(c.dir, e.fillPx!, c.sl, e.markPx, e.fillAt!, e.markAt, []).realizedR);
  }
  return { n: r.length, closed, open, unmarked, evR: mean(r) };
}

/**
 * The rows. `flagged` = card ids marked 소급 의심. A card counts only once its v2 eval and both variants are final
 * (`scored`); the rest are `todo`. `hits` = the 1m reader's records (hitTime.ts): with them the scorecard carries `hitTime`.
 * `btc` = BTCUSDT 4h bars for the record-only btcDownShort row (btcTrend.ts); without them every filled short is unknown.
 */
export function buildScorecard(cards: readonly CardInput[], v2: ReadonlyMap<string, CardEval>, variants: ReadonlyMap<string, VariantEvals>, flagged: ReadonlySet<string>, hits?: ReadonlyMap<string, HitRec>, btc: readonly Bar[] = [], btcOpts: BtcJudgeOpts = {}, startedAt?: number, cap: { readonly from: number | null } = BOOK_CAP): Scorecard {
  // the set is the one the book's own rows need; ② waits apart (its re-fetch can lag, e.g. a Binance ban) so it never
  // shrinks ① and the old rows: until every close card of the set has its ② result, the ② row is empty with `pending`
  const done = cards.filter((c) => { const v = variants.get(c.id); return v2.get(c.id)?.final && !!v && v.old.final && v.closeFix.final; });
  const splitAt = startedAt === undefined ? undefined : (cap.from ?? startedAt);
  const pendingRetest = done.filter((c) => isCloseType(c) && !variants.get(c.id)!.retest?.final).length;
  const pendingNext = done.filter((c) => isCloseType(c) && !variants.get(c.id)!.nextOpen?.final).length;
  const pick = (keep: (c: CardInput) => boolean, get: (c: CardInput) => CardEval) => done.filter(keep).map((c) => ({ c, e: get(c) }));
  const all = () => true, unflagged = (c: CardInput) => !flagged.has(c.id);
  const getV2 = (c: CardInput) => v2.get(c.id), getNext = (c: CardInput) => (isCloseType(c) ? variants.get(c.id)?.nextOpen : v2.get(c.id));
  const owedNext = cards.filter((c) => isCloseType(c) && v2.has(c.id) && !variants.get(c.id)?.nextOpen).length;
  return {
    total: cards.length, scored: done.length, flagged: done.filter((c) => flagged.has(c.id)).length,
    rows: [
      scoreRow('before', pick(all, (c) => variants.get(c.id)!.old)),
      scoreRow('noFlag', pick(unflagged, (c) => variants.get(c.id)!.old)),
      scoreRow('closeFix', pick(unflagged, (c) => variants.get(c.id)!.closeFix)),
      scoreRow('v2', pick(all, (c) => v2.get(c.id)!)),
      pendingNext ? { ...scoreRow('nextOpen', []), pending: pendingNext } : scoreRow('nextOpen', pick(all, (c) => (isCloseType(c) ? variants.get(c.id)!.nextOpen! : v2.get(c.id)!))),
      pendingRetest ? { ...scoreRow('retest', []), pending: pendingRetest } : scoreRow('retest', pick(all, (c) => (isCloseType(c) ? variants.get(c.id)!.retest! : v2.get(c.id)!))),
      scoreRow('zoneOnly', pick((c) => !isCloseType(c), (c) => v2.get(c.id)!)),
      { ...scoreRow('withTrend', pick((c) => c.against === false, (c) => v2.get(c.id)!)), unknown: done.filter((c) => c.against === undefined).length },
      btcDownShortRow(done, v2, btc, btcOpts),
    ],
    compare: [
      compareRow('v2', done, cards, getV2, 0, 0),
      // a close card the book has checked but ①′ has not run yet: the 미확정 포함 count waits for it
      compareRow('nextOpen', done, cards, getNext, pendingNext, owedNext),
    ],
    ...(hits ? { hitTime: [hitRow('v2', done, cards, getV2, hits, 0), hitRow('nextOpen', done, cards, getNext, hits, pendingNext || owedNext)] } : {}),
    withTrendCheck: withTrendCheck(done, v2, WITH_TREND_REG, cards),
    btcDownShortCheck: btcDownShortCheck(done, v2, btc, BTC_DOWN_SHORT_REG, undefined, btcOpts),
    // 2026-12-02: cut at BOOK_CAP.from when the cap is on, else the live book start. Cards made before the cut are retro.
    ...(splitAt !== undefined ? { liveSplit: { startedAt: splitAt, live: scoreRow('v2', pick((c) => c.createdAt >= splitAt, (c) => v2.get(c.id)!)), replay: scoreRow('v2', pick((c) => c.createdAt < splitAt, (c) => v2.get(c.id)!)) } } : {}),
  };
}

/**
 * The record-only btcDownShort sort of cards: a LONG and a card v2 never filled are as v2; a filled SHORT is `taken` when
 * BTC was down at its fill, `skipped` when not, `unknown` when that cannot be told. Pure.
 */
export function btcDownSort(cs: readonly CardInput[], v2: ReadonlyMap<string, CardEval>, btc: readonly Bar[], o: BtcJudgeOpts = {}): { keep: CardInput[]; taken: number; skipped: number; unknown: number } {
  const keep: CardInput[] = [];
  let taken = 0, skipped = 0, unknown = 0;
  for (const c of cs) {
    const e = v2.get(c.id);
    if (c.dir !== 'SHORT' || !e || e.fillAt === null) { keep.push(c); continue; }
    const down = btcDown4h(btc, e.fillAt, o);
    if (down === null) unknown++;
    else if (down) { taken++; keep.push(c); }
    else skipped++;
  }
  return { keep, taken, skipped, unknown };
}

/** The btcDownShort row over the scorecard's finished cards (in-sample included, as the withTrend row). */
export function btcDownShortRow(done: readonly CardInput[], v2: ReadonlyMap<string, CardEval>, btc: readonly Bar[], o: BtcJudgeOpts = {}): ScoreRow {
  const s = btcDownSort(done, v2, btc, o);
  return { ...scoreRow('btcDownShort', s.keep.map((c) => ({ c, e: v2.get(c.id)! }))), unknown: s.unknown };
}

/**
 * The btcDownShort forward check: v2 and btcDownShort over the finished cards made at/after the registration only, the
 * short sort, and BTC's regime flips since then (judge once, after ≥ minRegimeChanges). `now` defaults to the last bar's close.
 * With the reader's since_ms (`o.since`) that is the start instead of `reg.since`: the constant (11-18 05:00 UTC) was set
 * before the reader ran, and bars closed before the reader was on are never judged (백필 금지), so counting cards from the
 * constant would only add shorts that are unknown by construction; since_ms is always later in practice.
 */
export function btcDownShortCheck(done: readonly CardInput[], v2: ReadonlyMap<string, CardEval>, btc: readonly Bar[], reg: { since: number; minRegimeChanges: number } = BTC_DOWN_SHORT_REG, now?: number, o: BtcJudgeOpts = {}): BtcDownShortCheck {
  const since = o.since ?? reg.since;
  const fwd = done.filter((c) => c.createdAt >= since);
  const s = btcDownSort(fwd, v2, btc, o);
  const ev = (cs: readonly CardInput[]) => cs.map((c) => ({ c, e: v2.get(c.id)! }));
  const last = btc.length ? btc[btc.length - 1]![0] + FOUR_H_MS : null;
  const changes = last === null ? null : btcRegimeChanges(btc, since, now ?? last, o);
  return {
    since, v2: scoreRow('v2', ev(fwd)), btcDownShort: { ...scoreRow('btcDownShort', ev(s.keep)), unknown: s.unknown },
    shorts: { taken: s.taken, skipped: s.skipped, unknown: s.unknown }, regimeChanges: changes,
    lastBarClose: last, downNow: last === null ? null : btcDown4h(btc, last, o), ready: changes !== null && changes >= reg.minRegimeChanges,
    sinceMs: o.since ?? null,
  };
}

/**
 * One rule set counted three ways: `final` = the row itself (finished cards), `withOpen` = every card with a result so far,
 * open trades at their last price, `noDay` = the row without the trades filled on EXCLUDED_DAY (KST). While a rule set
 * still owes results (`pending`), its row is empty and so are these (`pending` again).
 */
function compareRow(key: 'v2' | 'nextOpen', done: readonly CardInput[], cards: readonly CardInput[], get: (c: CardInput) => CardEval | undefined, pending: number, owed: number): CompareRow {
  const over = (cs: readonly CardInput[]) => cs.flatMap((c) => { const e = get(c); return e ? [{ c, e }] : []; });
  const fin = pending ? [] : over(done);
  return {
    key, day: EXCLUDED_DAY,
    final: pending ? { ...scoreRow(key, []), pending } : scoreRow(key, fin),
    withOpen: owed ? { n: 0, closed: 0, open: 0, unmarked: 0, evR: null, pending: owed } : openCount(over(cards)),
    noDay: pending ? { ...scoreRow(key, []), pending } : scoreRow(key, fin.filter((x) => x.e.fillAt === null || kstDay(x.e.fillAt) !== EXCLUDED_DAY)),
  };
}

/** 목표가 도달 시간 over exactly the trades compareRow counts (its `final` and `withOpen` sets). */
function hitRow(key: 'v2' | 'nextOpen', done: readonly CardInput[], cards: readonly CardInput[], get: (c: CardInput) => CardEval | undefined, hits: ReadonlyMap<string, HitRec>, pending: number) {
  const over = (cs: readonly CardInput[]) => cs.flatMap((c) => { const e = get(c); return e ? [{ c, e }] : []; });
  return hitTimeRow(key, countedOf(over(done)).kept, openSetOf(over(cards)), hits, pending);
}

/** The forward check's split rule (bumped on any change to how the test or what is learned from is cut). */
export const FORWARD_RULE = 'purged-4h-v1 (2026-11-16)';

/**
 * The forward check: the same two rows over the test cards only (purgedSplit: whole 4H blocks from the first one starting
 * at/after the registration), how many with-trend LONG trades it holds, and what the rule was named on — the trades before
 * the registration whose result was known when the test started (blocks with a trade still open then are purged, the
 * embargo before the test is left out). `all` = every card (finished or not) for the 미확정 포함 count and the learning side.
 */
export function withTrendCheck(done: readonly CardInput[], v2: ReadonlyMap<string, CardEval>, reg: { since: number; minTrades: number; minLongs: number; minBlocks: number; minDays: number; embargoMs: number } = WITH_TREND_REG, all: readonly CardInput[] = done): WithTrendCheck {
  const traded = (c: CardInput) => { const e = v2.get(c.id); return !!e && e.fillAt !== null && (e.outcome === 'open' || CLOSED_OUTCOMES.includes(e.outcome)); };
  const split = purgedSplit(all.filter(traded), (c) => c.createdAt, (c) => { const e = v2.get(c.id)!; return e.final && e.exitAt !== null ? e.exitAt : null; }, { since: reg.since, embargoMs: reg.embargoMs, blockMs: H4_MS });
  const testFrom = split.testFrom;
  const fwd = done.filter((c) => c.createdAt >= testFrom);
  const sel = fwd.filter((c) => c.against === false);
  const pairs = sel.map((c) => ({ c, e: v2.get(c.id)! }));
  const ev = (cs: readonly CardInput[]) => cs.map((c) => ({ c, e: v2.get(c.id)! }));
  const learn = { ...scoreRow('withTrend', ev(split.train.filter((c) => c.against === false))), purged: split.purged.length, embargoed: split.embargoed.length };
  const withTrend = scoreRow('withTrend', pairs);
  // the very trades the row counts, to tell how many independent stretches they come from
  const counted = countedOf(pairs).kept.map((x) => x.c);
  const longs = counted.filter((c) => c.dir === 'LONG').length;
  const blocks = new Set(counted.map((c) => Math.floor(c.createdAt / H4_MS))).size;
  const days = new Set(counted.map((c) => kstDay(c.createdAt))).size;
  const test = split.test;
  return {
    since: reg.since, testFrom, gap: split.gap.length, v2: scoreRow('v2', ev(fwd)), withTrend, longs, blocks, days,
    ready: withTrend.n >= reg.minTrades && longs >= reg.minLongs && blocks >= reg.minBlocks && days >= reg.minDays,
    withOpen: { v2: openCount(ev(test)), withTrend: openCount(ev(test.filter((c) => c.against === false))) },
    learn, rule: FORWARD_RULE,
    // the count before 2026-11-16 (every finished card from `since` itself), shown once next to it: does the 1h move change it?
    asBefore: { v2: scoreRow('v2', ev(done.filter((c) => c.createdAt >= reg.since))), withTrend: scoreRow('withTrend', ev(done.filter((c) => c.createdAt >= reg.since && c.against === false))) },
  };
}

const rText = (x: number | null): string => (x === null ? '—' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}R`);
/**
 * The one MSG 알림 when the scorecard's catch-up has finished: the same numbers as the screen's rows (one Scorecard), the
 * book's rule first, then the two other close-type methods. Pure.
 */
export function catchUpNotice(sc: Scorecard): PushPayload {
  const row = (k: ScoreRow['key']) => sc.rows.find((r) => r.key === k);
  const part = (label: string, r: ScoreRow | undefined) => (r ? `${label} ${rText(r.evR)}(${r.n}건)` : null);
  const body = ['성적표 다 채움', `카드 ${sc.scored}장`, part('지금 규칙', row('v2')), part('종가형 ② 다음 봉 지정가', row('retest')), part('③ 종가형 끄기', row('zoneOnly'))]
    .filter(Boolean).join(' · ');
  return { kind: 'notice', title: '모의장부', body, sessionId: null, tag: 'paperbook-catchup' };
}
