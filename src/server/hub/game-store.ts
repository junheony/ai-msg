/**
 * The two small files beside hub-history.json (0600, atomic tmp + rename, like it):
 * `hub-game.json` — 업적 already shown as a toast (`badgeSeen`), the day each was first earned, the 운영 건강 단계 and its last change;
 * `hub-records.json` — 개인 기록 (QUANT 하루 최고 / 최대 손실). A missing or malformed file starts over empty.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { HubRecord } from '../../shared/hub-types';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY_RE.test(v);

export interface HubGameFile {
  v: 1;
  badgeSeen: string[];
  badgeEarnedAt: Record<string, string>;
  /** Last 운영 건강 stage and the day it was reached; `change` when it moved (from → to, the day). */
  stage: { value: number; at: string } | null;
  stageChange: { from: number; to: number; at: string } | null;
}
export interface HubRecordsFile {
  v: 1;
  quantBest: HubRecord | null;
  quantWorst: HubRecord | null;
}

export const emptyGame = (): HubGameFile => ({ v: 1, badgeSeen: [], badgeEarnedAt: {}, stage: null, stageChange: null });
export const emptyRecords = (): HubRecordsFile => ({ v: 1, quantBest: null, quantWorst: null });

const parseRecord = (r: unknown): HubRecord | null => {
  if (!isObj(r) || typeof r.value !== 'number' || !Number.isFinite(r.value) || !isDay(r.at)) return null;
  const p = r.prev;
  const prev = isObj(p) && typeof p.value === 'number' && Number.isFinite(p.value) && isDay(p.at) ? { value: p.value, at: p.at } : null;
  return { value: r.value, at: r.at, ...(prev ? { prev } : {}) };
};

export function parseGameFile(raw: string | null): HubGameFile {
  let o: unknown;
  try { o = raw ? JSON.parse(raw) : null; } catch { return emptyGame(); }
  if (!isObj(o) || o.v !== 1) return emptyGame();
  const badgeSeen = (Array.isArray(o.badgeSeen) ? o.badgeSeen : []).filter((x): x is string => typeof x === 'string').slice(0, 64);
  const badgeEarnedAt: Record<string, string> = {};
  if (isObj(o.badgeEarnedAt)) for (const [k, v] of Object.entries(o.badgeEarnedAt)) if (isDay(v)) badgeEarnedAt[k] = v;
  const st = isObj(o.stage) && typeof o.stage.value === 'number' && isDay(o.stage.at) ? { value: o.stage.value, at: o.stage.at } : null;
  const c = o.stageChange;
  const stageChange = isObj(c) && typeof c.from === 'number' && typeof c.to === 'number' && isDay(c.at) ? { from: c.from, to: c.to, at: c.at } : null;
  return { v: 1, badgeSeen, badgeEarnedAt, stage: st, stageChange };
}

export function parseRecordsFile(raw: string | null): HubRecordsFile {
  let o: unknown;
  try { o = raw ? JSON.parse(raw) : null; } catch { return emptyRecords(); }
  if (!isObj(o) || o.v !== 1) return emptyRecords();
  return { v: 1, quantBest: parseRecord(o.quantBest), quantWorst: parseRecord(o.quantWorst) };
}

/** One JSON file kept in memory and rewritten only when it changed. A failed write is logged once per message. */
export function createJsonFile<T extends { v: 1 }>(file: string, parse: (raw: string | null) => T, tag: string): { get(): Promise<T>; set(next: T): Promise<void> } {
  let state: T | null = null;
  let saved = '';
  let lastErr = '';
  return {
    async get() {
      if (state) return state;
      const raw = await fs.readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => { if (err.code === 'ENOENT') return null; throw err; });
      state = parse(raw);
      saved = raw ?? '';
      return state;
    },
    async set(next) {
      state = next;
      const text = `${JSON.stringify(next)}\n`;
      if (text === saved) return;
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        await fs.writeFile(tmp, text, { mode: 0o600 });
        await fs.chmod(tmp, 0o600);
        await fs.rename(tmp, file);
        saved = text;
      } catch (err) {
        await fs.rm(tmp, { force: true }).catch(() => undefined);
        const msg = err instanceof Error ? err.message : String(err);
        if (msg !== lastErr) { lastErr = msg; console.warn(`[hub] ${tag} write failed`, msg); }
      }
    },
  };
}
