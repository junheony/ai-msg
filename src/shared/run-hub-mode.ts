/**
 * Which of the nine hub bots one run belongs to (개요 HUD 봇 레일·XP): its own mode, else a mode id its job name or title
 * says as a word. X and Telegram are the one 수다 bot. Null = no bot (그록봇·plain 작업) — that run moves no ring.
 */
import { HUB_MODE_IDS, type HubModeId } from './hub-types';

const ALIAS: Readonly<Record<string, HubModeId>> = { x: 'yapping', telegram: 'yapping' };
const isId = (m: string): m is HubModeId => (HUB_MODE_IDS as readonly string[]).includes(m);

export function hubModeOf(m: string | null | undefined): HubModeId | null {
  if (!m) return null;
  return isId(m) ? m : ALIAS[m] ?? null;
}

export function hubModeOfRun(r: { mode?: string | null; name?: string | null; title?: string | null }): HubModeId | null {
  // a job named …-<bot> belongs to that bot even when it was launched in the generic `ops` mode (game goal checks, 2026-11-16)
  const named = hubModeOf(/-([a-z]+)(?:-\d+)?$/.exec(r.name ?? '')?.[1]);
  if (named && named !== 'msg') return named;
  const own = hubModeOf(r.mode);
  if (own) return own;
  const words = new Set(`${r.name ?? ''} ${r.title ?? ''}`.toLowerCase().split(/[^a-z0-9]+/));
  // "msg-" starts most job names, so a named bot ("msg-quant-copy" → quant) wins over msg
  return HUB_MODE_IDS.find((id) => id !== 'msg' && words.has(id)) ?? (words.has('msg') ? 'msg' : null);
}

/** 누적 XP 의 바탕: finished (`done`) runs per bot over every run the server can see — by the run's own `mode` id only, never
 * a word in its name (a level must not borrow another bot's runs). */
export function doneTotals(runs: readonly { mode?: string | null; name?: string | null; title?: string | null; statusKind: string }[]): Partial<Record<HubModeId, number>> {
  const out: Partial<Record<HubModeId, number>> = {};
  for (const r of runs) {
    if (r.statusKind !== 'done') continue;
    const m = hubModeOf(r.mode);
    if (m) out[m] = (out[m] ?? 0) + 1;
  }
  return out;
}
