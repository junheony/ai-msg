/**
 * Offline, read-only collector (docs/trading-loop-spec.md §1/§5 foundation). Reads local files only — the raw zone feed
 * and, optionally, a JSON export of normalised fills (`BinanceFill[]`, as the hub's read-only client shapes them) —
 * and writes decision events as jsonl plus a manifest into an output directory the caller chose. It never opens a
 * socket, never reads credentials, never writes outside `outDir`, and refuses an `outDir` that holds a ledger.
 */
import type { BinanceFill } from '../../shared/binance-types';
import { fillsToEvents } from './fills';
import { type DecisionEvent, LOOP_SCHEMA } from './types';
import { zonesToEvents } from './zonesFeed';

export interface CollectFs { readText(path: string): string | null; writeText(path: string, text: string): void; exists(path: string): boolean }
export interface CollectInput { zonesPath?: string; fillsJsonPath?: string; outDir: string; now?: () => number }
export interface CollectManifest { schema: typeof LOOP_SCHEMA; at: string; inputs: { zones: { path: string; read: number; bad: number; dupes: number } | null; fills: { path: string; read: number; events: number } | null }; events: number; byOrigin: Record<string, number>; byAction: Record<string, number> }

const LEDGER_RE = /(^|\/)(ledger|anchors)\.jsonl$/;

export function collectOffline(i: CollectInput, fs: CollectFs): { manifest: CollectManifest; events: DecisionEvent[] } {
  if (LEDGER_RE.test(i.outDir) || /(^|\/)ledger(\/|$)/.test(i.outDir)) throw new Error(`refusing to write into a ledger path: ${i.outDir}`);
  const events: DecisionEvent[] = [];
  const manifest: CollectManifest = { schema: LOOP_SCHEMA, at: new Date((i.now ?? Date.now)()).toISOString(), inputs: { zones: null, fills: null }, events: 0, byOrigin: {}, byAction: {} };
  if (i.zonesPath) {
    const text = fs.readText(i.zonesPath);
    const z = zonesToEvents(text ?? '');
    manifest.inputs.zones = { path: i.zonesPath, read: z.read, bad: z.bad, dupes: z.dupes };
    events.push(...z.events);
  }
  if (i.fillsJsonPath) {
    const text = fs.readText(i.fillsJsonPath);
    let fills: BinanceFill[] = [];
    try { const v: unknown = JSON.parse(text ?? '[]'); if (Array.isArray(v)) fills = v as BinanceFill[]; } catch { fills = []; }
    const ev = fillsToEvents(fills);
    manifest.inputs.fills = { path: i.fillsJsonPath, read: fills.length, events: ev.length };
    events.push(...ev);
  }
  events.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  for (const e of events) { manifest.byOrigin[e.origin] = (manifest.byOrigin[e.origin] ?? 0) + 1; manifest.byAction[e.action] = (manifest.byAction[e.action] ?? 0) + 1; }
  manifest.events = events.length;
  fs.writeText(`${i.outDir}/events.jsonl`, events.map((e) => JSON.stringify(e)).join('\n') + (events.length ? '\n' : ''));
  fs.writeText(`${i.outDir}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
  return { manifest, events };
}
