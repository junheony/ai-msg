/**
 * `predictions.jsonl` — the frozen proposals (append-only, one JSON object per line, written by the proposal engine or seeded by
 * hand). Pure parsing + the "still active" rule, shared by the server (reads the file) and the page (hides expired cards).
 * Fields (owner-defined): id, side, type, entry, stop, t1, t2, valid_until, status; plus symbol, created, and for a range call
 * box_lo / box_hi / pivot. Times carry a zone (`2026-11-12 02:40 KST`, `+09:00`, `Z`); one without a zone is read as KST.
 */
import type { FlowProposal } from './flow-types';

const num = (v: unknown): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };

/** `2026-11-12 02:40 KST` · `2026-11-12T02:40:00+09:00` · `…Z` → ms epoch; null when it is not a time. */
export function parseProposalTime(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*(KST|UTC|GMT|Z|[+-]\d{2}:?\d{2})?$/i.exec(v.trim());
  if (!m) return null;
  const z = (m[7] ?? 'KST').toUpperCase();
  const off = z === 'KST' ? 540 : z === 'UTC' || z === 'GMT' || z === 'Z' ? 0 : (z.startsWith('-') ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(-2)));
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)) - off * 60_000;
  return Number.isFinite(t) ? t : null;
}

/** Every well-formed line; a broken line, a line without id/side, or a repeated id (the later line wins) never breaks the rest. */
export function parseProposals(text: string): FlowProposal[] {
  const byId = new Map<string, FlowProposal>();
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    let j: Record<string, unknown>;
    try { const x = JSON.parse(s) as unknown; if (!x || typeof x !== 'object' || Array.isArray(x)) continue; j = x as Record<string, unknown>; } catch { continue; }
    const id = typeof j.id === 'string' ? j.id.trim() : '', side = typeof j.side === 'string' ? j.side.trim().toLowerCase() : '';
    if (!id || (side !== 'long' && side !== 'short' && side !== 'range')) continue;
    const lo = num(j.box_lo), hi = num(j.box_hi);
    byId.set(id, {
      id, side, symbol: typeof j.symbol === 'string' ? j.symbol.toUpperCase() : '', type: typeof j.type === 'string' ? j.type : '',
      entry: num(j.entry), stop: num(j.stop), t1: num(j.t1 ?? j.T1), t2: num(j.t2 ?? j.T2),
      box: lo !== null && hi !== null ? { lo: Math.min(lo, hi), hi: Math.max(lo, hi), pivot: num(j.pivot) } : null,
      validUntil: parseProposalTime(j.valid_until), status: typeof j.status === 'string' ? j.status.trim() : '', created: parseProposalTime(j.created),
    });
  }
  return [...byId.values()];
}

/** Statuses that are still live; anything else (손절·목표·취소 …) is history. */
export const ACTIVE_STATUS = ['대기', '발동'];

/** The cards to show for `symbol`: live status and not past `valid_until`. Expired and closed ones are dropped. */
export function activeProposals(list: readonly FlowProposal[], symbol: string, now: number): FlowProposal[] {
  return list.filter((p) => (p.symbol === '' || p.symbol === symbol) && ACTIVE_STATUS.includes(p.status) && (p.validUntil === null || p.validUntil > now));
}
