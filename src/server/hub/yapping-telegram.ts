/**
 * Telegram ops & quality for the @cblabx tab — read-only adapter.
 *
 * Inputs (GET only, never a send/delete/retry endpoint):
 *   1. hub_summary.telegram (planned; `HubSummaryTelegram` below) — preferred field by field whenever it is present.
 *   2. GET /api/tg_status (live today) — `today_by_channel` is a LIST of lanes per channel (not counts), `today_by_lane`
 *      is {lane: {ok, fail}} for the KST day, `recent` is the last 15 sends. Per channel × lane counts are derived from
 *      `recent` (KST day) and checked against `today_by_lane`; a mismatch marks the day `complete: false`.
 *
 * Planned hub_summary.telegram (every field optional; a missing one reads 미수집 / 확인 불가, never 0):
 *
 *   {
 *     as_of: ISO time,                      timezone: "Asia/Seoul",
 *     policy: string,                       policy_enforcement_status: "not_applied" | "prepared" | "testing" | "live",
 *     today: { by_channel_lane: [{ channel, lane, attempts, success, failure, last_success_at, last_failure_at }] },
 *     pending: { count: number, source: string },
 *     sourcing: { candidates: number|null, rejected: number|null, pass_rate: number (0–1; a 1–100 percent is tolerated) | null, unavailable_reason: string },
 *     observed_rejections: [{ reason: string, count: number }],          // 부분 관측: not a total
 *     recent: [{ at, channel, lane, ok, telegram_url, source_url, headline? }],
 *     quality_issues: [{ post_url, findings: string[], certainty: "confirmed"|"suspected", fix_status: "not_applied"|"prepared"|"testing"|"live", lane? }],
 *       // also accepted, per entry: { post_id: 795 | "795" | "#795" | post url, issue: string | string[], fix_status }
 *     coverage: string
 *   }
 *
 * `channel` is "@handle" for a public channel; anything else (a numeric chat id, "-100…#thread") is private and is
 * replaced by a 비공개 그룹 label here — its id, message ids and t.me/c/ links never reach the page.
 */
import type { HubSource, YappingTelegram, YappingTgChannel, YappingTgFixStatus, YappingTgImageKind, YappingTgIssue, YappingTgLaneRow, YappingTgPost, YappingTgStyle, YappingTgValue } from '../../shared/hub-types';
import { HUB_TIMEOUTS, HUB_URLS, errorText, isObj, objs, scrub, toIso, type HubDeps } from './shared';

export interface HubSummaryTelegram {
  as_of?: string; timezone?: string; policy?: string; policy_enforcement_status?: string;
  today?: { by_channel_lane?: { channel: string; lane: string; attempts?: number | null; success?: number | null; failure?: number | null; last_success_at?: string | null; last_failure_at?: string | null }[] };
  pending?: { count?: number | null; source?: string };
  sourcing?: { candidates?: number | null; rejected?: number | null; pass_rate?: number | null; unavailable_reason?: string };
  observed_rejections?: { reason: string; count: number }[];
  recent?: { at: string; channel: string; lane: string; ok?: boolean; telegram_url?: string | null; source_url?: string | null; headline?: string }[];
  quality_issues?: ({ post_url: string; findings?: string[]; certainty?: string; fix_status?: string; lane?: string } | { post_id: number | string; issue: string | string[]; fix_status?: string })[];
  coverage?: string;
}

/**
 * Owner review of published posts (2026-11-07). A fallback only: an entry is dropped as soon as
 * hub_summary.telegram.quality_issues reports the same post, and the bot's fix status is shown instead.
 */
export const TELEGRAM_REVIEW_LOG: { reviewedOn: string; items: YappingTgIssue[] } = {
  reviewedOn: '2026-11-07',
  items: [
    { postUrl: 'https://t.me/cblaboratory/795', lane: 'storyline', certainty: 'suspected', fix: 'not_applied', findings: ['사진이 본문과 맞는지 확인하지 않음 · 이미지 출처와 유입 경로가 아직 확정되지 않음', '‘~임’ ‘~함’ 말투를 걸러내지 않음'] },
    { postUrl: 'https://t.me/cblaboratory/796', lane: 'hot', certainty: 'confirmed', fix: 'not_applied', findings: ['게임 농담을 OpenAI 중요 업데이트로 잘못 분류함'] },
  ],
};

const CACHE_MS = 30_000;
type Result = { telegram: YappingTelegram; source: HubSource };
const cache = new WeakMap<HubDeps, { at: number; raw: unknown; error: string | null }>();
const inflight = new WeakMap<HubDeps, Promise<{ raw: unknown; error: string | null }>>();

const count = (v: unknown): number | null => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
const clean = (v: unknown, max: number): string => scrub(v, max).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const dateKst = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const HANDLE = /^@?([A-Za-z][A-Za-z0-9_]{3,31})$/;
const known = (value: number): YappingTgValue => ({ value, reason: null });
const IMAGE_KINDS = new Set<YappingTgImageKind>(['photo', 'page_capture', 'highlight', 'og', 'tweet']);
const imageKind = (v: unknown): YappingTgImageKind | null => typeof v === 'string' && IMAGE_KINDS.has(v as YappingTgImageKind) ? v as YappingTgImageKind : null;
function stylePart(raw: Record<string, unknown> | null): YappingTgStyle | null {
  const s = raw && isObj(raw.tg_style) ? raw.tg_style : null;
  if (!s) return null;
  const flag = (v: unknown): boolean | null => v === true ? true : v === false ? false : null;
  return { highlightCard: flag(s.highlight_card), replaceHero: flag(s.replace_hero) };
}
const unknown = (reason: string): YappingTgValue => ({ value: null, reason });

/** Public "@handle" keeps its name; any other chat (numeric id, topic thread) becomes a numbered 비공개 그룹 label. */
export function channelNamer(): (v: unknown) => YappingTgChannel {
  const privates: string[] = [];
  return (v) => {
    const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
    const m = HANDLE.exec(s);
    if (m) return { kind: 'public', handle: m[1]! };
    let i = privates.indexOf(s);
    if (i < 0) { privates.push(s); i = privates.length - 1; }
    return { kind: 'private', label: i === 0 ? '비공개 그룹' : `비공개 그룹 ${i + 1}` };
  };
}
const channelId = (c: YappingTgChannel) => c.kind === 'public' ? `@${c.handle}` : c.label;
const lane = (v: unknown): string => typeof v === 'string' && /^[a-z][a-z0-9_]{0,23}$/.test(v) ? v : 'other';

/** https://t.me/<public handle>/<message id> only; t.me/c/… (a private chat) and anything else is dropped. */
export function publicPostUrl(v: unknown): string | null {
  const m = typeof v === 'string' ? /^https:\/\/t\.me\/([A-Za-z][A-Za-z0-9_]{3,31})\/(\d{1,12})$/.exec(v.trim()) : null;
  return m ? `https://t.me/${m[1]}/${m[2]}` : null;
}
/** A plain https link to the original source; no credentials, bounded length. */
export function sourceUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 500) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password ? u.toString() : null;
  } catch { return null; }
}

const FIX: Record<string, YappingTgFixStatus> = { not_applied: 'not_applied', none: 'not_applied', prepared: 'prepared', ready: 'prepared', testing: 'testing', test: 'testing', live: 'live', applied: 'live', deployed: 'live' };
export const fixStatus = (v: unknown): YappingTgFixStatus => typeof v === 'string' ? FIX[v.trim().toLowerCase()] ?? 'unknown' : 'unknown';
const certainty = (v: unknown): YappingTgIssue['certainty'] => v === 'confirmed' ? 'confirmed' : v === 'suspected' || v === 'likely' || v === 'probable' ? 'suspected' : 'unknown';

function derivedToday(status: Record<string, unknown>, day: string, name: (v: unknown) => YappingTgChannel): YappingTelegram['today'] {
  const rows = new Map<string, YappingTgLaneRow>();
  const row = (channel: YappingTgChannel, l: string) => {
    const id = `${channelId(channel)}|${l}`;
    let r = rows.get(id);
    if (!r) { r = { channel, lane: l, attempts: 0, success: 0, failure: 0, lastSuccessAt: null, lastFailureAt: null }; rows.set(id, r); }
    return r;
  };
  for (const x of objs(status.recent)) {
    const at = toIso(x.at);
    if (!at || dateKst(Date.parse(at)) !== day) continue;
    const r = row(name(x.channel), lane(x.lane));
    r.attempts! += 1;
    if (x.ok === true) { r.success! += 1; if (!r.lastSuccessAt || at > r.lastSuccessAt) r.lastSuccessAt = at; }
    else if (x.ok === false) { r.failure! += 1; if (!r.lastFailureAt || at > r.lastFailureAt) r.lastFailureAt = at; }
  }
  // A channel/lane the bot says ran today but whose sends fell out of the 15-entry log: shown, its numbers 확인 불가.
  const listed = isObj(status.today_by_channel) ? status.today_by_channel : {};
  for (const [ch, lanes] of Object.entries(listed)) for (const l of Array.isArray(lanes) ? lanes : []) {
    const channel = name(ch), id = `${channelId(channel)}|${lane(l)}`;
    if (!rows.has(id)) rows.set(id, { channel, lane: lane(l), attempts: null, success: null, failure: null, lastSuccessAt: null, lastFailureAt: null });
  }
  const list = [...rows.values()];
  const sum = (k: 'success' | 'failure') => list.reduce((a, r) => a + (r[k] ?? 0), 0);
  const byLane = isObj(status.today_by_lane) ? status.today_by_lane : null;
  if (!byLane) return { rows: list, success: list.length ? sum('success') : null, failure: list.length ? sum('failure') : null, attempts: list.length ? sum('success') + sum('failure') : null, complete: null };
  // today_by_lane counts the whole day; it is the total, and the per-row split is complete only when it adds up to it.
  let ok = 0, fail = 0, valid = true;
  for (const v of Object.values(byLane)) { const o = isObj(v) ? count(v.ok) : null, f = isObj(v) ? count(v.fail) : null; if (o === null || f === null) { valid = false; break; } ok += o; fail += f; }
  if (!valid) return { rows: list, success: null, failure: null, attempts: null, complete: null };
  const lanes = new Set([...Object.keys(byLane).map(lane), ...list.map((r) => r.lane)]);
  const complete = list.every((r) => r.attempts !== null) && [...lanes].every((l) => {
    const t = byLane[l] as Record<string, unknown> | undefined, mine = list.filter((r) => r.lane === l);
    return (count(t?.ok) ?? 0) === mine.reduce((a, r) => a + r.success!, 0) && (count(t?.fail) ?? 0) === mine.reduce((a, r) => a + r.failure!, 0);
  });
  return { rows: list, success: ok, failure: fail, attempts: ok + fail, complete };
}

function derivedRecent(status: Record<string, unknown>, name: (v: unknown) => YappingTgChannel): YappingTgPost[] {
  return objs(status.recent).slice(0, 15).flatMap((x) => {
    const at = toIso(x.at);
    if (!at) return [];
    const channel = name(x.channel);
    const id = typeof x.message_id === 'string' && /^\d{1,12}$/.test(x.message_id) ? x.message_id : typeof x.message_id === 'number' && Number.isSafeInteger(x.message_id) && x.message_id > 0 ? String(x.message_id) : null;
    return [{ at, channel, lane: lane(x.lane), ok: x.ok === true ? true : x.ok === false ? false : null, telegramUrl: channel.kind === 'public' && id && x.ok === true ? `https://t.me/${channel.handle}/${id}` : null, sourceUrl: sourceUrl(x.url), title: clean(x.headline, 140), imageKind: imageKind(x.image_kind) }];
  });
}

function summaryToday(t: Record<string, unknown>, name: (v: unknown) => YappingTgChannel): YappingTelegram['today'] | null {
  const list = isObj(t.today) && Array.isArray(t.today.by_channel_lane) ? objs(t.today.by_channel_lane) : null;
  if (!list) return null;
  const rows: YappingTgLaneRow[] = list.slice(0, 40).map((r) => {
    const success = count(r.success), failure = count(r.failure);
    return { channel: name(r.channel), lane: lane(r.lane), success, failure, attempts: count(r.attempts) ?? (success !== null && failure !== null ? success + failure : null), lastSuccessAt: toIso(r.last_success_at), lastFailureAt: toIso(r.last_failure_at) };
  });
  const total = (k: 'attempts' | 'success' | 'failure') => rows.every((r) => r[k] !== null) ? rows.reduce((a, r) => a + r[k]!, 0) : null;
  return { rows, attempts: total('attempts'), success: total('success'), failure: total('failure'), complete: true };
}

function summaryRecent(t: Record<string, unknown>, name: (v: unknown) => YappingTgChannel): YappingTgPost[] | null {
  if (!Array.isArray(t.recent)) return null;
  return objs(t.recent).slice(0, 15).flatMap((x) => {
    const at = toIso(x.at);
    if (!at) return [];
    const channel = name(x.channel);
    // A link is kept only for a public channel, and only when it points at that same channel.
    const url = channel.kind === 'public' ? publicPostUrl(x.telegram_url) : null;
    return [{ at, channel, lane: lane(x.lane), ok: x.ok === true ? true : x.ok === false ? false : null, telegramUrl: url && url.toLowerCase().startsWith(`https://t.me/${channel.kind === 'public' ? channel.handle.toLowerCase() : ''}/`) ? url : null, sourceUrl: sourceUrl(x.source_url), title: clean(x.headline, 140), imageKind: imageKind(x.image_kind) }];
  });
}

const NO_SOURCING = '봇이 후보·탈락 수를 아직 기록하지 않음';
function sourcingPart(t: Record<string, unknown> | null): YappingTelegram['sourcing'] {
  const s = t && isObj(t.sourcing) && !('error' in t.sourcing) ? t.sourcing : null;
  const why = s && typeof s.unavailable_reason === 'string' && clean(s.unavailable_reason, 80) ? clean(s.unavailable_reason, 80) : NO_SOURCING;
  const candidates = s ? count(s.candidates) : null, rejected = s ? count(s.rejected) : null;
  const sent = s && typeof s.pass_rate === 'number' && Number.isFinite(s.pass_rate) && s.pass_rate >= 0 && s.pass_rate <= 100 ? s.pass_rate : null;
  // 0–1 is the contract; a percent (1–100] is read as one rather than shown as 1500 %.
  const rate = sent !== null ? (sent > 1 ? sent / 100 : sent)
    : candidates !== null && rejected !== null && candidates > 0 && rejected <= candidates ? (candidates - rejected) / candidates : null;
  return {
    candidates: candidates === null ? unknown(why) : known(candidates),
    rejected: rejected === null ? unknown(why) : known(rejected),
    passRate: rate === null ? unknown(candidates === 0 ? '후보가 없어 계산할 수 없음' : why) : known(rate),
  };
}

/** Message number of a public post link (t.me/<handle>/<n>); null for anything else. */
const urlNumber = (url: string | null): string | null => url ? /\/(\d{1,12})$/.exec(url)?.[1] ?? null : null;
/** A bare post number: 795, "795" or "#795". */
const bareNumber = (v: unknown): string | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? String(v) : typeof v === 'string' && /^#?\d{1,12}$/.test(v.trim()) ? v.trim().replace('#', '') : null;
const texts = (v: unknown): unknown[] => Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];

/**
 * Parsed hub_summary.telegram.quality_issues; null = not sent (or not a list), [] = the bot says none.
 * Two entry shapes are read: { post_url, findings[], certainty, fix_status, lane? } and { post_id, issue, fix_status }.
 */
function summaryIssues(t: Record<string, unknown> | null): YappingTgIssue[] | null {
  if (!t || !Array.isArray(t.quality_issues)) return null;
  return objs(t.quality_issues).slice(0, 20).flatMap((q): YappingTgIssue[] => {
    const findings = [...texts(q.findings), ...texts(q.issue)].map((f) => clean(f, 160)).filter(Boolean).slice(0, 6);
    // A private chat (t.me/c/…, or a non-public channel next to the id) never shows its message number.
    const privateChat = [q.post_url, q.post_id].some((v) => typeof v === 'string' && /t\.me\/c\//.test(v)) || ('channel' in q && channelNamer()(q.channel).kind === 'private');
    const postUrl = privateChat ? null : publicPostUrl(q.post_url) ?? publicPostUrl(q.post_id);
    const postNumber = privateChat ? null : urlNumber(postUrl) ?? bareNumber(q.post_id);
    // An entry with neither a public post nor a finding says nothing the page can show.
    if (!postNumber && !findings.length) return [];
    return [{ postUrl, postNumber, lane: typeof q.lane === 'string' ? lane(q.lane) : null, findings, certainty: certainty(q.certainty), fix: fixStatus(q.fix_status), origin: 'summary' }];
  });
}

/** Same post: both links equal, or (when one side only has a number) the same message number. */
const samePost = (a: YappingTgIssue, b: YappingTgIssue): boolean =>
  a.postUrl && b.postUrl ? a.postUrl === b.postUrl : !!a.postNumber && a.postNumber === b.postNumber;

/**
 * The bot's own list wins post by post. An owner-review entry stays only for a post the bot has not reported (the
 * hard-coded log is a fallback, never an override). A bot entry given only by number borrows the review's link.
 * Either kind picks up time, headline and lane from the send log.
 */
function issuesPart(t: Record<string, unknown> | null, recent: YappingTgPost[]): YappingTelegram['issues'] {
  const reviewed = TELEGRAM_REVIEW_LOG.items.map((q): YappingTgIssue => ({ ...q, postNumber: urlNumber(q.postUrl), origin: 'review' }));
  const fromBot = summaryIssues(t)?.map((q) => q.postUrl ? q : { ...q, postUrl: reviewed.find((r) => samePost(q, r))?.postUrl ?? null }) ?? null;
  const review = reviewed.filter((q) => !(fromBot ?? []).some((b) => samePost(b, q)));
  const sent = recent.filter((p) => p.telegramUrl);
  const items = [...(fromBot ?? []), ...review].map((q): YappingTgIssue => {
    // A number alone matches the send log only when exactly one public post has it.
    const byNumber = q.postUrl ? [] : sent.filter((p) => urlNumber(p.telegramUrl) === q.postNumber);
    const p = q.postUrl ? sent.find((s) => s.telegramUrl === q.postUrl) : byNumber.length === 1 ? byNumber[0] : undefined;
    return { ...q, postUrl: q.postUrl ?? p?.telegramUrl ?? null, lane: q.origin === 'review' && p ? p.lane : q.lane ?? p?.lane ?? null, at: p?.at ?? null, title: p?.title || null };
  });
  const origin = !items.length ? (fromBot ? 'summary' : 'none') : !review.length ? 'summary' : fromBot?.length ? 'mixed' : 'review';
  return { items, origin, reviewedOn: review.length ? TELEGRAM_REVIEW_LOG.reviewedOn : null };
}

/** Pure: merge the planned summary section (preferred) with what /api/tg_status shows. */
export function buildTelegram(input: { summary?: unknown; status?: unknown; statusError?: string | null; now: number }): YappingTelegram {
  const t = isObj(input.summary) && !('error' in input.summary) ? input.summary : null;
  const status = isObj(input.status) && ('recent' in input.status || 'today_by_lane' in input.status) ? input.status : null;
  const day = dateKst(input.now);
  const name = channelNamer();
  const missing = !t && !status;
  const why = missing ? (input.statusError ? '텔레그램 상태를 불러오지 못함' : '텔레그램 상태 기록 없음') : null;
  const blank = { rows: [], attempts: null, success: null, failure: null, complete: null };
  const today = (t && summaryToday(t, name)) ?? (status ? derivedToday(status, day, name) : blank);
  const recent = (t && summaryRecent(t, name)) ?? (status ? derivedRecent(status, name) : []);
  const pend = t && isObj(t.pending) ? t.pending : null;
  const pendingCount = pend ? count(pend.count) : null;
  const rejections = t && Array.isArray(t.observed_rejections)
    ? { items: objs(t.observed_rejections).flatMap((r) => { const reason = clean(r.reason, 60), n = count(r.count); return reason && n !== null && n > 0 ? [{ reason, count: n }] : []; }).slice(0, 12), reason: null }
    : { items: [], reason: '탈락 사유 기록을 아직 받지 못함' };
  const enabled = t && typeof t.enabled === 'boolean' ? t.enabled : status && typeof status.enabled === 'boolean' ? status.enabled : null;
  return {
    origin: t ? 'summary' : status ? 'derived' : 'none', reason: why,
    asOf: (t && toIso(t.as_of)) ?? (status ? new Date(input.now).toISOString() : null), day, enabled,
    policy: t && typeof t.policy === 'string' ? clean(t.policy, 120) || null : null,
    policyStatus: t && 'policy_enforcement_status' in t ? fixStatus(t.policy_enforcement_status) : null,
    today, recent,
    pending: pendingCount !== null ? { value: pendingCount, reason: null, source: clean(pend!.source, 40) || null } : { value: null, reason: missing ? '확인 불가' : '대기열 수를 아직 받지 못함', source: null },
    sourcing: sourcingPart(t),
    rejections,
    issues: issuesPart(t, recent),
    coverage: t && typeof t.coverage === 'string' ? clean(t.coverage, 160) || null : status ? '최근 발송 15건 기준 · 채널×레인은 이 기록에서 계산' : null,
    style: stylePart(t) ?? stylePart(status),
  };
}

async function readStatus(deps: HubDeps): Promise<{ raw: unknown; error: string | null }> {
  const saved = cache.get(deps);
  if (saved && deps.now() - saved.at < CACHE_MS) return saved;
  const pending = inflight.get(deps);
  if (pending) return pending;
  const task = (async () => {
    let value: { raw: unknown; error: string | null };
    try { value = { raw: await deps.fetchJson(HUB_URLS.yappingTgStatus, HUB_TIMEOUTS.default), error: null }; }
    catch (error) { value = { raw: null, error: errorText(error) }; }
    // Failures are cached as well; a down bot is not re-asked on every hub refresh.
    cache.set(deps, { at: deps.now(), ...value });
    return value;
  })();
  inflight.set(deps, task);
  try { return await task; } finally { inflight.delete(deps); }
}

export async function collectTelegram(deps: HubDeps, summaryTelegram: unknown): Promise<Result> {
  const start = deps.now();
  const [{ raw, error }, summary] = await Promise.all([readStatus(deps), summaryTelegram]);
  const telegram = buildTelegram({ summary, status: raw, statusError: error, now: deps.now() });
  const shapeOk = !error && isObj(raw) && ('recent' in raw || 'today_by_lane' in raw);
  return { telegram, source: { name: '/api/tg_status', ok: shapeOk, ms: deps.now() - start, ...(shapeOk ? {} : { error: error ?? '응답 형식 오류' }) } };
}
