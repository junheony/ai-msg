/**
 * 보정 전후 성적표 — the same 타점 cards scored under the old rules and each correction in turn (owner 2026-11-15 04:06,
 * follow-up). One card = one trade (no book: no 1% sizing, halts or one-position rule), so the rows compare card quality only.
 *   before   — the old rules: limit fills on candles from before the card, close-type fills at the zone price, no gate at the fill
 *   noFlag   — the same, without the 23 cards the audit flagged 소급 의심 (flags.jsonl)
 *   closeFix — that, plus close-type fills at the trigger bar's close with net R ≥ 2 re-applied
 *   v2       — the book's rules (a limit fills only on candles opened after the card), read from the card event log
 * Every row is computed over the same cards: those all four rule sets have finished. Pure.
 */
import { CLOSED_OUTCOMES, type CardEval, type CardInput, type ScoreRow, type ScoreRowKey, type Scorecard } from '../../shared/paperbook';

/** The two extra rule sets per card (v2 is the book's own eval). */
export interface VariantEvals { old: CardEval; closeFix: CardEval }

const mean = (xs: readonly number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** One row over `evals`; a second card with the very same fill (one zone frozen twice) is counted as `dup`, not again. */
export function scoreRow(key: ScoreRowKey, evals: readonly { c: CardInput; e: CardEval }[]): ScoreRow {
  const seen = new Set<string>();
  const closed: CardEval[] = [];
  let dup = 0, dropped = 0, beforeCard = 0, open = 0;
  for (const { c, e } of evals) {
    if (e.outcome === 'dropped') { dropped++; continue; }
    if (e.outcome === 'open') { open++; continue; }
    if (!CLOSED_OUTCOMES.includes(e.outcome) || e.realizedR === null) continue;
    const k = `${c.sym}|${c.dir}|${e.fillAt}|${e.fillPx}`;
    if (seen.has(k)) { dup++; continue; }
    seen.add(k);
    if (e.beforeCard) beforeCard++;
    closed.push(e);
  }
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
 * The four rows. `flagged` = card ids marked 소급 의심. A card counts only once its v2 eval and both variants are final
 * (`scored`); the rest are `todo`.
 */
export function buildScorecard(cards: readonly CardInput[], v2: ReadonlyMap<string, CardEval>, variants: ReadonlyMap<string, VariantEvals>, flagged: ReadonlySet<string>): Scorecard {
  const done = cards.filter((c) => v2.get(c.id)?.final && variants.get(c.id)?.old.final && variants.get(c.id)?.closeFix.final);
  const pick = (keep: (c: CardInput) => boolean, get: (c: CardInput) => CardEval) => done.filter(keep).map((c) => ({ c, e: get(c) }));
  const all = () => true, unflagged = (c: CardInput) => !flagged.has(c.id);
  return {
    total: cards.length, scored: done.length, flagged: done.filter((c) => flagged.has(c.id)).length,
    rows: [
      scoreRow('before', pick(all, (c) => variants.get(c.id)!.old)),
      scoreRow('noFlag', pick(unflagged, (c) => variants.get(c.id)!.old)),
      scoreRow('closeFix', pick(unflagged, (c) => variants.get(c.id)!.closeFix)),
      scoreRow('v2', pick(all, (c) => v2.get(c.id)!)),
    ],
  };
}
