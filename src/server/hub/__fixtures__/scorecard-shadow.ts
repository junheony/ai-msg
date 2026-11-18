/**
 * A fixed scorecard input (cards of both directions and every trigger type, before and after both registrations, every
 * outcome, a 소급 의심 flag, an open trade with a last price) for the byte-for-byte check that adding the record-only
 * btcDownShort row (2026-11-18) leaves every existing scorecard field as it was. `scorecard-shadow.golden.json` is
 * buildScorecard's output on this input from main d72f6785, before the change. Deterministic: no clock, no randomness.
 */
import type { CardEval, CardInput, CardOutcome } from '../../../shared/paperbook';
import type { VariantEvals } from '../scorecard';

const H = 3_600_000;
export const SHADOW_T0 = Date.UTC(2026, 10, 13, 0);
const TRIGGERS = ['zone_touch', 'close_reclaim', 'close_rejection'] as const;
const OUTCOMES: CardOutcome[] = ['target', 'stop', 'timeout', 'stop', 'dropped', 'no_fill', 'target', 'open', 'invalidated', 'stop'];

function evalOf(id: string, i: number, at: number, shift = 0): CardEval {
  const outcome = OUTCOMES[(i + shift) % OUTCOMES.length]!;
  const filled = outcome !== 'no_fill' && outcome !== 'invalidated';
  const closed = outcome === 'target' || outcome === 'stop' || outcome === 'timeout';
  const r = outcome === 'target' ? 2 + (i % 5) * 0.13 : outcome === 'stop' ? -1 - (i % 3) * 0.03 : outcome === 'timeout' ? 0.37 - (i % 4) * 0.21 : null;
  return {
    id, outcome, final: outcome !== 'open',
    fillAt: filled ? at + H + (i % 7) * 5 * 60_000 : null, fillPx: filled ? 100 + (i % 9) * 0.1 : null, netR: filled ? (outcome === 'dropped' ? 1.6 : 2.4 + (i % 4) * 0.1) : null,
    exitAt: closed ? at + (5 + (i % 6)) * H : outcome === 'invalidated' ? at + 4 * H : null, exitPx: closed ? 100 + (r ?? 0) : null,
    realizedR: r, costR: closed ? 0.03 + (i % 5) * 0.004 : null, fundingR: closed ? -0.002 * (i % 3) : null, through: at + 6 * H,
    ...(outcome === 'open' ? { markPx: 100.4 + (i % 3) * 0.2, markAt: at + 7 * H } : {}),
  };
}

/** 48 cards, one every 3 hours from 2026-11-13 00:00 UTC (to 11-19 ~): LONG/SHORT alternating in pairs. */
export function shadowFixture(): { cards: CardInput[]; v2: Map<string, CardEval>; variants: Map<string, VariantEvals>; flagged: Set<string> } {
  const cards: CardInput[] = [], v2 = new Map<string, CardEval>(), variants = new Map<string, VariantEvals>();
  for (let i = 0; i < 48; i++) {
    const at = SHADOW_T0 + i * 3 * H + (i % 4) * 7 * 60_000;
    const id = `c${i}`, sym = `S${i % 11}`;
    const triggerType = TRIGGERS[i % 3]!;
    const c: CardInput = {
      id, key: `${sym}:${i}`, sym, dir: Math.floor(i / 2) % 2 === 0 ? 'SHORT' : 'LONG', triggerType, createdAt: at, signalBarClose: Math.floor(at / (4 * H)) * 4 * H,
      expiresAt: at + 24 * H, entry: 100, sl: 105, t1: 88,
      ...(i % 5 === 4 ? {} : { against: i % 3 === 1 }),
    };
    cards.push(c);
    const e = evalOf(id, i, at);
    v2.set(id, e);
    // the last 3 cards' variants are not finished yet (they are in no row); card 40's are missing altogether
    if (i === 40) continue;
    const fin = i < 45;
    const vv: VariantEvals = { old: { ...evalOf(id, i, at, 1), final: fin }, closeFix: evalOf(id, i, at, 2) };
    if (triggerType !== 'zone_touch') { vv.retest = { ...evalOf(id, i, at, 3), final: true }; vv.nextOpen = { ...evalOf(id, i, at, 4), final: true }; }
    variants.set(id, vv);
  }
  return { cards, v2, variants, flagged: new Set(['c3', 'c11', 'c26']) };
}
