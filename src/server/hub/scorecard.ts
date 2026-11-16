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
 * Every row is computed over the same cards: those every rule set has finished. Pure.
 */
import { CLOSED_OUTCOMES, WITH_TREND_REG, type CardEval, type CardInput, type ScoreRow, type ScoreRowKey, type Scorecard, type WithTrendCheck } from '../../shared/paperbook';
import type { PushPayload } from '../push/PushNotifier';

/** The extra rule sets per card (v2 is the book's own eval). `retest` only for close-type cards (a limit card's is its v2). */
export interface VariantEvals { old: CardEval; closeFix: CardEval; retest?: CardEval }
export const isCloseType = (c: Pick<CardInput, 'triggerType'>): boolean => c.triggerType !== 'zone_touch';
/** Every rule set of this card has finished. */
export const variantsFinal = (c: Pick<CardInput, 'triggerType'>, v: VariantEvals | undefined): boolean => !!v && v.old.final && v.closeFix.final && (!isCloseType(c) || !!v.retest?.final);

const mean = (xs: readonly number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** One row over `evals`; a second card with the very same fill (one zone frozen twice) is counted as `dup`, not again. */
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

/**
 * The rows. `flagged` = card ids marked 소급 의심. A card counts only once its v2 eval and both variants are final
 * (`scored`); the rest are `todo`.
 */
export function buildScorecard(cards: readonly CardInput[], v2: ReadonlyMap<string, CardEval>, variants: ReadonlyMap<string, VariantEvals>, flagged: ReadonlySet<string>): Scorecard {
  // the set is the one the book's own rows need; ② waits apart (its re-fetch can lag, e.g. a Binance ban) so it never
  // shrinks ① and the old rows: until every close card of the set has its ② result, the ② row is empty with `pending`
  const done = cards.filter((c) => { const v = variants.get(c.id); return v2.get(c.id)?.final && !!v && v.old.final && v.closeFix.final; });
  const pendingRetest = done.filter((c) => isCloseType(c) && !variants.get(c.id)!.retest?.final).length;
  const pick = (keep: (c: CardInput) => boolean, get: (c: CardInput) => CardEval) => done.filter(keep).map((c) => ({ c, e: get(c) }));
  const all = () => true, unflagged = (c: CardInput) => !flagged.has(c.id);
  return {
    total: cards.length, scored: done.length, flagged: done.filter((c) => flagged.has(c.id)).length,
    rows: [
      scoreRow('before', pick(all, (c) => variants.get(c.id)!.old)),
      scoreRow('noFlag', pick(unflagged, (c) => variants.get(c.id)!.old)),
      scoreRow('closeFix', pick(unflagged, (c) => variants.get(c.id)!.closeFix)),
      scoreRow('v2', pick(all, (c) => v2.get(c.id)!)),
      pendingRetest ? { ...scoreRow('retest', []), pending: pendingRetest } : scoreRow('retest', pick(all, (c) => (isCloseType(c) ? variants.get(c.id)!.retest! : v2.get(c.id)!))),
      scoreRow('zoneOnly', pick((c) => !isCloseType(c), (c) => v2.get(c.id)!)),
      { ...scoreRow('withTrend', pick((c) => c.against === false, (c) => v2.get(c.id)!)), unknown: done.filter((c) => c.against === undefined).length },
    ],
    withTrendCheck: withTrendCheck(done, v2),
  };
}

/** The forward check: the same two rows over the cards made after the registration only, and how many with-trend LONG trades it holds. */
export function withTrendCheck(done: readonly CardInput[], v2: ReadonlyMap<string, CardEval>, reg: { since: number; minTrades: number; minLongs: number; minBlocks: number; minDays: number } = WITH_TREND_REG): WithTrendCheck {
  const fwd = done.filter((c) => c.createdAt >= reg.since);
  const sel = fwd.filter((c) => c.against === false);
  const pairs = sel.map((c) => ({ c, e: v2.get(c.id)! }));
  const withTrend = scoreRow('withTrend', pairs);
  // the very trades the row counts, to tell how many independent stretches they come from
  const traded = countedOf(pairs).kept.map((x) => x.c);
  const longs = traded.filter((c) => c.dir === 'LONG').length;
  const blocks = new Set(traded.map((c) => Math.floor(c.createdAt / H4_MS))).size;
  const days = new Set(traded.map((c) => new Date(c.createdAt + KST_MS).toISOString().slice(0, 10))).size;
  return { since: reg.since, v2: scoreRow('v2', fwd.map((c) => ({ c, e: v2.get(c.id)! }))), withTrend, longs, blocks, days, ready: withTrend.n >= reg.minTrades && longs >= reg.minLongs && blocks >= reg.minBlocks && days >= reg.minDays };
}
const H4_MS = 4 * 3_600_000, KST_MS = 9 * 3_600_000;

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
