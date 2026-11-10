/**
 * UI-side reading of the bot's SR snapshot for the panel's default view (SrPanel.tsx). Nothing here recomputes levels:
 * it only merges overlapping same-side zones the file already holds, picks the nearest few on the proper side of the
 * last close, names the one 방어/이탈 and 회복/돌파 pair, and says when the snapshot is too old to lean on. The research
 * code that writes the snapshot is untouched; the full raw list stays one link away (`#sr-raw=SYMBOL`).
 */
import type { SrRange, SrSide } from '../../../shared/sr-types';

/** Past this age the snapshot is called 오래된 SR, its zones leave the chart by default and no level is read from it. */
export const SR_STALE_HOURS = 24;
/** Zones per side in the default view. */
export const SR_PER_SIDE = 2;

export const srStale = (ageHours: number | null | undefined): boolean => ageHours !== null && ageHours !== undefined && Number.isFinite(ageHours) && ageHours > SR_STALE_HOURS;

/** `오래된 SR (8일 전 · 계산 제외)`; under two days it says hours. */
export function srStaleLabel(ageHours: number): string {
  const days = ageHours / 24;
  const when = days >= 2 ? `${Math.round(days)}일 전` : `${Math.round(ageHours)}시간 전`;
  return `오래된 SR (${when} · 계산 제외)`;
}

/** Snapshot age in hours from the server's figure, else from its time against `now`; null when neither is known. */
export function srAgeHours(ageHours: number | null | undefined, snapshotAt: string | null | undefined, now: number): number | null {
  if (ageHours !== null && ageHours !== undefined && Number.isFinite(ageHours)) return ageHours;
  const t = snapshotAt ? Date.parse(snapshotAt) : NaN;
  return Number.isFinite(t) ? Math.max(0, (now - t) / 3_600_000) : null;
}

/**
 * Age in hours of one symbol's zones: the newest `createdAt` among them. The hourly writer rotates the universe and
 * keeps a symbol's older zones when its turn has not come, so a fresh file can carry zones that are hours old; the
 * file's own age is only the fallback.
 */
export function srRangesAgeHours(ranges: readonly { createdAt: string | null }[], fallback: number | null, now: number): number | null {
  const ts = ranges.map((r) => (r.createdAt ? Date.parse(r.createdAt) : NaN)).filter(Number.isFinite);
  return ts.length ? Math.max(0, (now - Math.max(...ts)) / 3_600_000) : fallback;
}

/**
 * Overlapping (or touching) zones of the same side become one: the union of their price spans, the stronger tier and
 * score, the strongest hit per timeframe, every note. Ids are joined with `+` so the chart band and the table row agree.
 * Zones of different sides never merge, whatever their prices.
 */
export function mergeSameSide(ranges: readonly SrRange[]): SrRange[] {
  const out: SrRange[] = [];
  for (const side of ['support', 'resistance'] as SrSide[]) {
    const sorted = ranges.filter((r) => r.side === side).sort((a, b) => a.low - b.low || a.high - b.high);
    let cur: SrRange | null = null;
    for (const r of sorted) {
      if (cur && r.low <= cur.high) {
        const prev: SrRange = cur;
        const tfHits: Record<string, number> = { ...prev.tfHits };
        for (const [k, v] of Object.entries(r.tfHits)) tfHits[k] = Math.max(tfHits[k] ?? 0, v);
        const low = Math.min(prev.low, r.low), high = Math.max(prev.high, r.high);
        cur = {
          ...prev, id: `${prev.id}+${r.id}`, low, high, mid: (low + high) / 2,
          tier: Math.max(prev.tier, r.tier), score: prev.score === null ? r.score : r.score === null ? prev.score : Math.max(prev.score, r.score), tfHits,
          invalidateBelow: pickMin(prev.invalidateBelow, r.invalidateBelow), invalidateAbove: pickMax(prev.invalidateAbove, r.invalidateAbove),
          notes: [...prev.notes, ...r.notes.filter((n) => !prev.notes.includes(n))],
        };
      } else {
        if (cur) out.push(cur);
        cur = { ...r, tfHits: { ...r.tfHits }, notes: [...r.notes] };
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}
const pickMin = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b));
const pickMax = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b));

export interface SrNearest { support: SrRange[]; resistance: SrRange[]; /** Zones on the wrong side of price (a support above the close, a resistance below): already broken, left out of the default view. */ broken: number }

/**
 * The material zones: supports below the last close and resistances above it, the nearest `perSide` of each, nearest
 * first. Without a price there is no side to judge, so the strongest `perSide` of each side stand in.
 */
export function nearestMaterial(ranges: readonly SrRange[], last: number | null, perSide = SR_PER_SIDE): SrNearest {
  const byTier = (a: SrRange, b: SrRange) => b.tier - a.tier || (b.score ?? 0) - (a.score ?? 0) || a.mid - b.mid;
  if (last === null || !(last > 0)) {
    return { support: ranges.filter((r) => r.side === 'support').sort(byTier).slice(0, perSide), resistance: ranges.filter((r) => r.side === 'resistance').sort(byTier).slice(0, perSide), broken: 0 };
  }
  const sup = ranges.filter((r) => r.side === 'support' && r.mid <= last).sort((a, b) => (last - a.mid) - (last - b.mid));
  const res = ranges.filter((r) => r.side === 'resistance' && r.mid >= last).sort((a, b) => (a.mid - last) - (b.mid - last));
  const broken = ranges.length - sup.length - res.length;
  return { support: sup.slice(0, perSide), resistance: res.slice(0, perSide), broken };
}

export interface SrBand { /** 방어 (support) or 회복 (resistance): the zone edge nearest the price. */ hold: number; /** 이탈 (support) or 돌파 (resistance): the bot's invalidation level, else the far edge. */ beyond: number; tier: number }

/** One '방어/이탈' line from the nearest support and one '회복/돌파' line from the nearest resistance; null without one. */
export function srBands(near: SrNearest): { defend: SrBand | null; recover: SrBand | null } {
  const s = near.support[0], r = near.resistance[0];
  return {
    defend: s ? { hold: s.high, beyond: s.invalidateBelow ?? s.low, tier: s.tier } : null,
    recover: r ? { hold: r.low, beyond: r.invalidateAbove ?? r.high, tier: r.tier } : null,
  };
}

/** `#sr-raw` or `#sr-raw=SYMBOL`: the full raw zone list is wanted. */
export const hashSrRaw = (hash: string): boolean => /^#sr-raw(=|$)/.test(hash);
