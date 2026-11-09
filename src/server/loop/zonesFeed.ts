/**
 * The lab's raw zone feed (`~/.local/state/lab_entry_zones.jsonl`, 원시 탐지 · 미검증) → signal decision events. Pure parse.
 * Rows stay what they are — research signals — and never become recommendations (that gate is strategyEvidence.ts).
 */
import { type DecisionEvent, LOOP_SCHEMA, bookOf } from './types';

export interface ZoneRow { id: string; symbol: string; venue?: string; side: 'long' | 'short'; entry_zone: [number, number]; stop: number | null; tp1: number | null; tp2: number | null; invalid_below_or_above?: string; valid_until_kst?: string; rationale?: string; source: string; mode?: string; ts_kst: string }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseZoneRow(line: string): ZoneRow | null {
  let r: unknown;
  try { r = JSON.parse(line); } catch { return null; }
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  const ez = o.entry_zone;
  if (typeof o.id !== 'string' || typeof o.symbol !== 'string' || (o.side !== 'long' && o.side !== 'short') || !Array.isArray(ez) || ez.length !== 2 || typeof o.source !== 'string' || typeof o.ts_kst !== 'string') return null;
  const lo = num(ez[0]), hi = num(ez[1]);
  if (lo === null || hi === null) return null;
  return { id: o.id, symbol: o.symbol, venue: typeof o.venue === 'string' ? o.venue : undefined, side: o.side, entry_zone: [Math.min(lo, hi), Math.max(lo, hi)], stop: num(o.stop), tp1: num(o.tp1), tp2: num(o.tp2), invalid_below_or_above: typeof o.invalid_below_or_above === 'string' ? o.invalid_below_or_above : undefined, valid_until_kst: typeof o.valid_until_kst === 'string' ? o.valid_until_kst : undefined, rationale: typeof o.rationale === 'string' ? o.rationale : undefined, source: o.source, mode: typeof o.mode === 'string' ? o.mode : undefined, ts_kst: o.ts_kst };
}

export function zoneToEvent(z: ZoneRow): DecisionEvent | null {
  const at = new Date(z.ts_kst);
  if (Number.isNaN(at.getTime())) return null;
  const price = (z.entry_zone[0] + z.entry_zone[1]) / 2;
  return {
    schema: LOOP_SCHEMA, id: `signal:${z.source}:${z.id}`, origin: 'signal', source: `lab_entry_zones:${z.source}`, symbol: z.symbol, book: bookOf(z.symbol), side: z.side, action: 'entry',
    at: at.toISOString(), price, qtyAfter: 1, stop: z.stop, target1: z.tp1, target2: z.tp2, riskPct: z.stop === null ? null : Math.abs(price - z.stop) / price,
    feePaid: null, features: null, outcomes: [], note: z.rationale ?? null,
    extra: { venue: z.venue ?? null, mode: z.mode ?? null, validUntil: z.valid_until_kst ?? null, invalid: z.invalid_below_or_above ?? null, entryZone: z.entry_zone },
  };
}

/** Parse a whole jsonl text; newest row per id wins; malformed lines counted, never thrown. */
export function zonesToEvents(text: string): { events: DecisionEvent[]; read: number; bad: number; dupes: number } {
  const byId = new Map<string, DecisionEvent>();
  let read = 0, bad = 0, dupes = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    read++;
    const z = parseZoneRow(line); const e = z && zoneToEvent(z);
    if (!e) { bad++; continue; }
    if (byId.has(e.id)) dupes++;
    byId.set(e.id, e);
  }
  return { events: [...byId.values()].sort((a, b) => a.at.localeCompare(b.at)), read, bad, dupes };
}
