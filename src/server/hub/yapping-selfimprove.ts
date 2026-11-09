/** Read-only projection of watchdog.json `self_improve`; undefined until the bot writes it, so the card never shows made-up values. */
import type { YappingSelfImprove } from '../../shared/hub-types';
import { isObj, num, scrub, toIso } from './shared';

const text = (v: unknown, max: number): string | null => { const s = scrub(v, max).replace(/\s+/g, ' ').trim(); return s || null; };
const count = (v: unknown): number | null => { const n = Array.isArray(v) ? v.length : num(v); return n !== null && n >= 0 ? n : null; };

export function buildSelfImprove(raw: unknown): YappingSelfImprove | undefined {
  if (!isObj(raw)) return undefined;
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : null,
    lastRun: toIso(raw.last_run),
    followersDelta24h: num(raw.followers_delta_24h),
    activeExperiments: count(raw.active_experiments),
    topInsight: text(raw.top_insight, 200),
    killSwitch: text(raw.kill_switch, 120),
    file: text(raw.file, 120),
  };
}
