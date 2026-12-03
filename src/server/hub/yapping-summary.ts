/** Read-only /api/hub_summary: one call, parsed per section so one broken section never blanks the others. */
import type { HubSource, YappingActionKey, YappingActions, YappingBreakingPick, YappingHealth, YappingJob, YappingPart, YappingPostCaps, YappingPosts, YappingQtSlot, YappingReplies, YappingRising, YappingSourcing, YappingSummary, YappingTopPost } from '../../shared/hub-types';
import { risingPostUrl, yappingJobSummary } from '../../shared/yapping';
import { HUB_TIMEOUTS, HUB_URLS, errorText, isObj, objs, scrub, toIso, type HubDeps } from './shared';
import { parseRising } from './yapping-rising';

/** The bot caches its answer 20 s; asking more often only returns the same numbers. */
const CACHE_MS = 20_000;
/**
 * `telegram` is hub_summary.telegram as sent (undefined until the bot ships it); yapping-telegram.ts validates it.
 * `raw` is the whole payload (null when the call failed); yapping-xown.ts reads it for the English own-content block.
 */
export type SummaryResult = { summary: YappingSummary; rising: YappingRising | null; telegram?: unknown; raw?: Record<string, unknown> | null; source: HubSource };
const cache = new WeakMap<HubDeps, { at: number; value: SummaryResult }>();
const inflight = new WeakMap<HubDeps, Promise<SummaryResult>>();

const count = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const flag = (v: unknown): boolean | null => v === true || v === 1 || v === '1' ? true : v === false || v === 0 || v === '0' ? false : null;
const clean = (v: unknown, max: number): string => scrub(v, max).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const ownUrl = (id: unknown): string | null => {
  const s = typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? String(id) : typeof id === 'string' && /^\d{1,25}$/.test(id) ? id : null;
  return s ? `https://x.com/cblabx/status/${s}` : null;
};
const top = (v: unknown): YappingTopPost[] => objs(v).slice(0, 3).map((p) => ({ url: ownUrl(p.tweet_id), text: clean(p.text, 200), impressions: count(p.impressions), likes: count(p.likes), at: toIso(p.at) }));
const clock = (v: unknown): string | null => typeof v === 'string' && /^\d{1,2}:[0-5]\d$/.test(v) && Number(v.split(':')[0]) <= 48 ? v.padStart(5, '0') : null;

/** Owner-facing reason for a whole-endpoint failure; HTTP 404 means the bot has not been reloaded with the endpoint yet. */
export function summaryReason(error: string): string {
  if (error === 'HTTP 404') return 'SNS 성과 요약 API 대기 중';
  if (error === '시간 초과') return 'SNS 성과 요약 API 응답 느림';
  if (error === '연결 실패') return 'SNS 성과에 연결할 수 없음';
  if (error === '응답 형식 오류') return '요약 응답을 읽을 수 없음';
  return 'SNS 성과 요약 API 확인 필요';
}

function part<T>(raw: unknown, parse: (o: Record<string, unknown>) => T): YappingPart<T> {
  if (raw === undefined || raw === null) return { ok: false, reason: '아직 연결 안 됨 · 요약에 이 항목 없음' };
  // The bot reports a failed section as {error: "..."}; its text is a Python exception, so it never reaches the page.
  if (!isObj(raw)) return { ok: false, reason: '데이터 없음 · 형식 오류' };
  if ('error' in raw) return { ok: false, reason: '데이터 없음 · SNS 성과이 이 항목을 계산하지 못함' };
  try { return { ok: true, data: parse(raw) }; } catch { return { ok: false, reason: '데이터 없음 · 형식 오류' }; }
}

const replies = (r: Record<string, unknown>): YappingReplies => ({
  doneToday: count(r.done_today),
  dailyCap: count(r.daily_soft_cap) ?? count(r.daily_cap),
  dailySoftCap: count(r.daily_soft_cap),
  effectiveCap: count(r.effective_cap),
  nightReserve: count(r.night_reserve),
  gateOpen: flag(r.gate_open),
  withViews: count(r.today_count_withviews), avgImpressions: count(r.avg_impressions), maxImpressions: count(r.max_impressions), top: top(r.top),
});

function caps(r: unknown): YappingPostCaps | null {
  if (!isObj(r) || 'error' in r) return null;
  const w = Array.isArray(r.window_kst) && r.window_kst.length === 2 ? [clock(r.window_kst[0]), clock(r.window_kst[1])] : null;
  return {
    enabled: flag(r.enabled), breakingPerDay: count(r.max_per_day), totalPerDay: count(r.total_max_per_day), reportPerDay: count(r.report_max_per_day),
    minGapMin: count(r.min_gap_min), window: w && w[0] && w[1] ? { start: w[0], end: w[1] } : null,
  };
}

function posts(r: Record<string, unknown>): YappingPosts {
  const b = isObj(r.breaking) && !('error' in r.breaking) ? r.breaking : null;
  const q = isObj(r.qt) && !('error' in r.qt) ? r.qt : null;
  const picks: YappingBreakingPick[] = b ? objs(b.last_top).slice(0, 3).flatMap((p) => {
    const topic = typeof p.key === 'string' ? clean(p.key, 60) : '';
    return topic ? [{ topic, score: count(p.score), authors: count(p.authors), official: p.official === true, verified: p.verified === true, url: risingPostUrl(p.quote) }] : [];
  }) : [];
  const slots: YappingQtSlot[] = q ? objs(q.slots).slice(0, 48).flatMap((s) => {
    const at = toIso(s.at);
    if (!at) return [];
    const state: YappingQtSlot['state'] = s.state === 'done' ? 'done' : s.state === 'dropped' ? 'dropped' : s.state === 'pending' || s.state === 'leased' ? 'pending' : 'other';
    const lane: YappingQtSlot['lane'] = s.lane === 'breaking' || s.lane === 'report' ? s.lane : null;
    return [{ at, state, lane }];
  }).sort((a, b2) => a.at.localeCompare(b2.at)) : [];
  const n = (state: YappingQtSlot['state']) => slots.filter((s) => s.state === state).length;
  return {
    breaking: b && { enabled: flag(b.enabled), today: count(b.today), cap: count(b.cap), lastAt: toIso(b.last_at), picks, covered: Array.isArray(b.covered_24h) ? b.covered_24h.length : null },
    qt: q && { enabled: flag(q.enabled), slots, done: n('done'), dropped: n('dropped'), pending: n('pending'), postedToday: count(q.posted_today), due: flag(q.due), nextAt: toIso(q.next_at) },
    caps: caps(r.caps), originalsToday: count(r.today_original_count), top: top(r.top),
  };
}

const ACTIONS: YappingActionKey[] = ['follow', 'unfollow', 'like', 'repost', 'post'];
function actions(r: Record<string, unknown>): YappingActions {
  const today = isObj(r.today) ? r.today : {}, caps = isObj(r.caps) ? r.caps : {};
  return { counts: ACTIONS.map((kind) => ({ kind, today: count(today[kind]), cap: count(caps[kind]) })), inWindow: flag(r.in_window), enabled: flag(r.enabled) };
}

function sourcing(r: Record<string, unknown>): YappingSourcing {
  const b = isObj(r.last_batch) && !('error' in r.last_batch) ? r.last_batch : null;
  return {
    lastBatch: b && { candidates: count(b.candidates), eligible: count(b.eligible), newCards: count(b.new_cards), posts: count(b.posts), breakingPicked: count(b.breaking_picked), at: toIso(b.at), ageMin: count(b.age_min), stale: flag(b.stale), ok: flag(b.ok) },
    reportsPending: count(r.data_reports_pending), reportsTotal: count(r.data_reports_total),
  };
}

function health(r: Record<string, unknown>): YappingHealth {
  const beacon = isObj(r.ext_beacon) ? r.ext_beacon : null;
  const jobs: YappingJob[] = objs(r.last_jobs).slice(0, 30).flatMap((j) => {
    const name = typeof j.job === 'string' && /^[A-Za-z0-9_:.-]{1,60}$/.test(j.job) ? j.job : null;
    return name ? [{ name, at: toIso(j.finished), ok: flag(j.ok), summary: yappingJobSummary(typeof j.summary === 'string' ? j.summary.slice(0, 4000) : typeof j.summary === 'number' ? String(j.summary) : '', j.summary_json) }] : [];
  });
  jobs.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  return { lastPostAt: toIso(r.last_post_at), lastReplyAt: toIso(r.last_reply_at), llm: flag(r.llm), beacon: beacon && { at: toIso(beacon.at), auto: flag(beacon.auto) }, jobs };
}

export function parseSummary(raw: unknown): { summary: YappingSummary; rising: YappingRising | null; telegram?: unknown; raw: Record<string, unknown> } {
  if (!isObj(raw) || !['replies', 'posts', 'actions', 'rising', 'sourcing', 'health', 'telegram', 'x_own'].some((k) => k in raw)) throw new Error('응답 형식 오류');
  let rising: YappingRising | null = null;
  // Same validator as /api/rising: a malformed list falls back to that feed rather than half a list.
  if (isObj(raw.rising) && !('error' in raw.rising)) { try { rising = parseRising(raw.rising); } catch { rising = null; } }
  return {
    rising, telegram: raw.telegram, raw,
    summary: { generatedAt: toIso(raw.generated_at), reason: null, replies: part(raw.replies, replies), posts: part(raw.posts, posts), actions: part(raw.actions, actions), sourcing: part(raw.sourcing, sourcing), health: part(raw.health, health) },
  };
}

export function missingSummary(reason: string): YappingSummary {
  const gone = { ok: false as const, reason };
  return { generatedAt: null, reason, replies: gone, posts: gone, actions: gone, sourcing: gone, health: gone };
}

export async function collectSummary(deps: HubDeps): Promise<SummaryResult> {
  const saved = cache.get(deps);
  if (saved && deps.now() - saved.at < CACHE_MS) return saved.value;
  const pending = inflight.get(deps);
  if (pending) return pending;
  const task = (async (): Promise<SummaryResult> => {
    const start = deps.now();
    let value: SummaryResult;
    try {
      const parsed = parseSummary(await deps.fetchJson(HUB_URLS.yappingHubSummary, HUB_TIMEOUTS.yappingSummary));
      value = { ...parsed, source: { name: '/api/hub_summary', ok: true, ms: deps.now() - start } };
    } catch (error) {
      const code = errorText(error), reason = summaryReason(code);
      value = { summary: missingSummary(reason), rising: null, raw: null, source: { name: '/api/hub_summary', ok: false, ms: deps.now() - start, error: code === 'HTTP 404' ? `${reason} · HTTP 404` : `${reason} · ${code}` } };
    }
    // Failures are cached too: a missing endpoint is not re-asked on every hub refresh.
    cache.set(deps, { at: deps.now(), value });
    return value;
  })();
  inflight.set(deps, task);
  try { return await task; } finally { inflight.delete(deps); }
}
