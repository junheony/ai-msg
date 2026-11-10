import fs from 'node:fs/promises';
import path from 'node:path';
import type { HubStatus } from '../../shared/hub-types';

/**
 * `~/.msg/hub-hold.json` — what the owner put on hold, and the 새는 곳 rows that are only waiting on someone else
 * (owner, 2026-11-11: "updown 은 보류 → 경고 대상에서 빼고 사이드바도 보류로"; "진짜 오너 몫이면 정하실 일로 옮김").
 *
 *   { "modes": { "updown": { "since": "2026-11-10T…Z", "why": "오너 보류" } },
 *     "waits": [ { "key": "alert:video", "approval": "<id>", "why": "유튜브 채널 로그인 대기" },
 *                { "key": "alert:nexus", "until": "2026-11-11T05:30:00+09:00", "why": "바이낸스 차단 풀린 뒤 자동 재시작" } ] }
 *
 * A held mode reads as paused (보류): out of 장애, 새는 곳, the headline and the score, its 주의 kept as `info`. A wait
 * hides one 새는 곳 row only while what it waits on is still open — its approval still pending, or before `until` —
 * so the row comes back by itself if the decision does not fix it. A missing or broken file is no hold.
 */
export interface HoldWait { key: string; why: string; approval?: string; until?: string }
export interface HubHold { modes: Record<string, { since?: string | null; why?: string }>; waits: HoldWait[] }

export const HOLD_FILE = 'hub-hold.json';
const EMPTY: HubHold = { modes: {}, waits: [] };

export function parseHold(raw: unknown): HubHold {
  if (!raw || typeof raw !== 'object') return EMPTY;
  const o = raw as Record<string, unknown>;
  const modes: HubHold['modes'] = {};
  if (o.modes && typeof o.modes === 'object' && !Array.isArray(o.modes)) {
    for (const [k, v] of Object.entries(o.modes as Record<string, unknown>)) {
      const x = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
      modes[k] = { since: typeof x.since === 'string' ? x.since : null, ...(typeof x.why === 'string' ? { why: x.why } : {}) };
    }
  }
  const waits = Array.isArray(o.waits) ? o.waits.flatMap((w): HoldWait[] => {
    const x = w && typeof w === 'object' ? (w as Record<string, unknown>) : null;
    if (!x || typeof x.key !== 'string' || !x.key || typeof x.why !== 'string') return [];
    if (typeof x.approval !== 'string' && typeof x.until !== 'string') return [];
    return [{ key: x.key, why: x.why, ...(typeof x.approval === 'string' ? { approval: x.approval } : {}), ...(typeof x.until === 'string' ? { until: x.until } : {}) }];
  }) : [];
  return { modes, waits };
}

export async function readHold(root: string): Promise<HubHold> {
  try { return parseHold(JSON.parse(await fs.readFile(path.join(root, HOLD_FILE), 'utf8'))); } catch { return EMPTY; }
}

/** Held modes as paused 보류; a mode already paused by its own reading keeps that reading. */
export function applyHold(status: HubStatus, hold: HubHold): HubStatus {
  if (!Object.keys(hold.modes).length) return status;
  return {
    ...status,
    modes: status.modes.map((m) => {
      const h = hold.modes[m.id];
      if (!h || m.paused) return m;
      return { ...m, state: 'idle', stateLabel: '보류', paused: { since: h.since ?? null, signal: h.why ?? '오너 보류' }, alerts: m.alerts.map((a) => (a.level === 'bad' || a.level === 'warn' ? { ...a, level: 'info' } : a)) };
    }),
  };
}

/** The waits still open: approval still pending, or `until` not yet passed. A wait naming both is open while either is. */
export function openWaits(hold: HubHold, pending: ReadonlySet<string>, now: number): HoldWait[] {
  return hold.waits.filter((w) => (w.approval ? pending.has(w.approval) : false) || (w.until ? Date.parse(w.until) > now : false));
}
