/**
 * English X own content (@cblabx originals, not replies or quotes) for the 야핑봇 tab — pure, read-only.
 *
 * Input is the already-fetched /api/hub_summary payload; no extra call.
 *   1. hub_summary.x_own (planned; `HubSummaryXOwn` below) — preferred field by field whenever it is present.
 *   2. What the summary already carries today: actions.today.post / actions.caps.post (the English-original lane) and
 *      the last `lane_posts` job's plan (health.last_jobs[].summary_json.plan.slots). Everything else reads 미수집.
 *
 * Planned hub_summary.x_own (every field optional; a missing one reads 미수집, never 0):
 *
 *   {
 *     as_of: ISO time,                   language: "en",
 *     stage: "off" | "prepared" | "testing" | "live",   stage_note: string,
 *     today: { posted, cap, prepared, failed },          // counts for the posting service day (03:00 KST reset)
 *     plan: { day: "YYYY-MM-DD", slots: [{ at, state: "planned"|"prepared"|"posted"|"skipped"|"failed", headline?, tweet_id? }] },
 *     metrics: { impressions, likes, replies, reposts },  // today's English originals only; null = not collected
 *     recent: [{ tweet_id, at, text, impressions, likes }],
 *     tests: [{ name, stage, note? }]                     // e.g. English quote test
 *   }
 *
 * The stage is never inferred: a post that went out today does not make the lane "live" here. Without the bot's own
 * word it reads 미수집; testing/live show only when x_own.stage says exactly that. GET /api/tg_status (Telegram) is
 * never an input here — a Telegram send says nothing about X.
 */
import type { YappingTgValue, YappingXOwn, YappingXOwnPost, YappingXSlot, YappingXStage } from '../../shared/hub-types';
import { isObj, objs, scrub, toIso } from './shared';

export interface HubSummaryXOwn {
  as_of?: string; language?: string; stage?: string; stage_note?: string;
  today?: { posted?: number | null; cap?: number | null; prepared?: number | null; failed?: number | null };
  plan?: { day?: string; slots?: { at: string; state: string; headline?: string; tweet_id?: string | number }[] };
  metrics?: { impressions?: number | null; likes?: number | null; replies?: number | null; reposts?: number | null };
  recent?: { tweet_id?: string | number; at?: string; text?: string; impressions?: number | null; likes?: number | null }[];
  tests?: { name: string; stage: string; note?: string }[];
}

const count = (v: unknown): number | null => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
const clean = (v: unknown, max: number): string => scrub(v, max).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const known = (value: number): YappingTgValue => ({ value, reason: null });
const unknown = (reason: string): YappingTgValue => ({ value: null, reason });
const value = (v: unknown, why: string): YappingTgValue => { const n = count(v); return n === null ? unknown(why) : known(n); };
const ownUrl = (id: unknown): string | null => {
  const s = typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? String(id) : typeof id === 'string' && /^\d{1,25}$/.test(id) ? id : null;
  return s ? `https://x.com/cblabx/status/${s}` : null;
};

// Only an explicit word moves past 준비: "on"/"enabled" says the lane runs, not that it is in test or live.
const STAGE: Record<string, YappingXStage> = { off: 'off', disabled: 'off', prepared: 'prepared', ready: 'prepared', testing: 'testing', test: 'testing', live: 'live' };
export const xStage = (v: unknown): YappingXStage => typeof v === 'string' ? STAGE[v.trim().toLowerCase()] ?? 'unknown' : 'unknown';

/** The bot's slot states (pending with/without a draft, leased, done, missed) and the planned names, mapped to five. */
function slotState(s: Record<string, unknown>): YappingXSlot['state'] | null {
  const st = typeof s.state === 'string' ? s.state.toLowerCase() : '';
  if (st === 'done' || st === 'posted') return 'posted';
  if (st === 'missed' || st === 'dropped' || st === 'skipped') return 'skipped';
  if (st === 'failed' || st === 'error') return 'failed';
  if (st === 'prepared' || st === 'leased') return 'prepared';
  if (st === 'planned') return 'planned';
  if (st === 'pending') return s.draft_id !== null && s.draft_id !== undefined ? 'prepared' : 'planned';
  return null;
}
function slots(list: unknown): YappingXSlot[] {
  return objs(list).slice(0, 12).flatMap((s) => {
    const at = toIso(s.at), state = slotState(s);
    if (!at || !state) return [];
    // A skipped slot's note is the bot's internal reason (engine errors, "covered today: …"); only a headline is shown.
    const headline = state === 'skipped' || state === 'failed' ? null : clean(s.headline ?? s.note, 80) || null;
    return [{ at, state, headline, url: state === 'posted' ? ownUrl(s.tweet_id) : null }];
  }).sort((a, b) => a.at.localeCompare(b.at));
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The newest lane_posts job's plan, the only place today's summary carries the English-original schedule. */
function jobPlan(health: unknown): YappingXOwn['plan'] {
  if (!isObj(health) || 'error' in health) return null;
  const job = objs(health.last_jobs).filter((j) => j.job === 'lane_posts' && j.ok !== 0 && j.ok !== false)
    .sort((a, b) => String(toIso(b.finished) ?? '').localeCompare(String(toIso(a.finished) ?? '')))[0];
  const plan = job && isObj(job.summary_json) && isObj(job.summary_json.plan) ? job.summary_json.plan : null;
  if (!plan || !Array.isArray(plan.slots)) return null;
  return { day: typeof plan.day === 'string' && DAY.test(plan.day) ? plan.day : null, slots: slots(plan.slots) };
}

const NO_METRICS = '영어 원글만 따로 집계한 값을 아직 받지 못함';
const NO_FAILED = '실패 수를 아직 받지 못함';

/** Posting service day: the bot resets the post lane at 03:00 KST. */
export const xServiceDay = (ms: number): string => new Date(ms + 6 * 3_600_000).toISOString().slice(0, 10);

/** Pure: hub_summary (raw) → the X own-content block. `raw` null/undefined = the summary itself is unavailable. */
export function buildXOwn(input: { raw: unknown; reason?: string | null; now: number }): YappingXOwn {
  const { raw, reason: summaryReason = null } = input;
  const sum = isObj(raw) ? raw : null;
  const x = sum && isObj(sum.x_own) && !('error' in sum.x_own) ? sum.x_own : null;
  const actions = sum && isObj(sum.actions) && !('error' in sum.actions) ? sum.actions : null;
  const aToday = actions && isObj(actions.today) ? actions.today : null, aCaps = actions && isObj(actions.caps) ? actions.caps : null;
  const xToday = x && isObj(x.today) ? x.today : null;
  const m = x && isObj(x.metrics) ? x.metrics : null;
  const plan: YappingXOwn['plan'] = x && isObj(x.plan) && Array.isArray(x.plan.slots)
    ? { day: typeof x.plan.day === 'string' && DAY.test(x.plan.day) ? x.plan.day : null, slots: slots(x.plan.slots) }
    : jobPlan(sum?.health);
  const none = !sum;
  const why = (s: string) => none ? summaryReason ?? '야핑봇 요약을 받지 못함' : s;
  // A count x_own sends as null means "not collected": it reads 미수집 and does not fall back to another figure.
  const sentNull = (k: string) => !!xToday && k in xToday && xToday[k] === null;
  const pick = (k: string) => xToday && count(xToday[k]) !== null ? xToday[k] : undefined;
  // A plan for an earlier service day says nothing about today's drafts.
  const planToday = !!plan && plan.day === xServiceDay(input.now);
  const prepared = pick('prepared') ?? (plan && planToday ? plan.slots.filter((s) => s.state === 'prepared').length : undefined);
  const recent: YappingXOwnPost[] | null = x && Array.isArray(x.recent) ? objs(x.recent).slice(0, 5).map((p) => ({
    url: ownUrl(p.tweet_id), at: toIso(p.at), text: clean(p.text, 200), impressions: count(p.impressions), likes: count(p.likes),
  })) : null;
  const tests = x && Array.isArray(x.tests) ? objs(x.tests).slice(0, 6).flatMap((t) => {
    const name = clean(t.name, 60);
    return name ? [{ name, stage: xStage(t.stage), note: clean(t.note, 120) || null }] : [];
  }) : null;
  return {
    origin: x ? 'summary' : sum ? 'derived' : 'none',
    reason: none ? summaryReason ?? '야핑봇 요약을 받지 못함' : null,
    asOf: (x && toIso(x.as_of)) ?? (sum ? toIso(sum.generated_at) : null),
    stage: x && 'stage' in x ? xStage(x.stage) : null,
    stageNote: x ? clean(x.stage_note, 120) || null : null,
    today: {
      posted: value(sentNull('posted') ? null : pick('posted') ?? aToday?.post, why('오늘 게시 수를 받지 못함')),
      cap: value(sentNull('cap') ? null : pick('cap') ?? aCaps?.post, why('하루 한도를 받지 못함')),
      prepared: value(sentNull('prepared') ? null : prepared, why(plan && !planToday ? '오늘 게시 계획이 아직 없음' : '게시 계획을 아직 받지 못함')),
      failed: value(pick('failed'), why(NO_FAILED)),
    },
    plan,
    metrics: {
      impressions: value(m?.impressions, why(NO_METRICS)), likes: value(m?.likes, why(NO_METRICS)),
      replies: value(m?.replies, why(NO_METRICS)), reposts: value(m?.reposts, why(NO_METRICS)),
    },
    recent, tests,
  };
}
