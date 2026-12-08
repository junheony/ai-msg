import type { SnsChannel, SnsChannelId, SnsChannelPeriod, SnsKind, SnsPeriod, SnsPerformance, SnsPost, SnsStat, YappingDailyRow } from './hub-types';
import { yappingDailyWindow, yappingDateKst } from './yapping';

/**
 * The 「SNS 성과」 summary: pure, so the same numbers can be pinned by tests. Every window is compared with the span of
 * equal length right before it, cut at the same time of day (today so far vs yesterday up to now), so a day that has
 * only just begun is never set against a full one. An unknown figure stays null with a reason; it is never a 0.
 */
const DAY = 86_400_000;
export const SNS_PERIODS: { id: SnsPeriod; label: string; days: number }[] = [{ id: 'today', label: '오늘', days: 1 }, { id: '7d', label: '7일', days: 7 }, { id: '30d', label: '30일', days: 30 }];
export const SNS_KIND_LABEL: Record<SnsKind, string> = { post: '게시', breaking: '속보', report: '리포트', reply: '답글' };
const KINDS: SnsKind[] = ['post', 'breaking', 'report', 'reply'];

/** What the read-only record script hands over (times ISO with offset). */
export interface SnsRaw {
  xPosts: { id: string; at: string; kind: Exclude<SnsKind, 'reply'>; text: string; imp: number | null; likes: number | null; rt: number | null; rep: number | null }[];
  /** Times of replies sent. */
  replies: string[];
  tgPosts: { id: string; at: string; channel: string; kind: Exclude<SnsKind, 'reply'>; text: string }[];
  followers: { day: string; n: number }[];
}
export interface SnsSubSnap { at: string; channel: string; count: number }

const CHANNELS: { id: SnsChannelId; name: string; handle: string; href: string; audienceLabel: string }[] = [
  { id: 'x', name: 'X', handle: '@cblabx', href: 'https://x.com/cblabx', audienceLabel: '팔로워' },
  { id: 'tg-lab', name: '텔레그램', handle: '@cblaboratory', href: 'https://t.me/cblaboratory', audienceLabel: '구독자' },
  { id: 'tg-school', name: '텔레그램', handle: '@blockschool', href: 'https://t.me/blockschool', audienceLabel: '구독자' },
];

const midnightKst = (ms: number) => Math.floor((ms + 9 * 3_600_000) / DAY) * DAY - 9 * 3_600_000;
const t = (iso: string) => Date.parse(iso);
const stat = (value: number | null, prev: number | null, empty: SnsStat['empty'], partial?: boolean): SnsStat => ({ value, prev, empty: value === null ? empty : null, ...(partial ? { partial } : {}) });

/** Last observation per KST day. */
function lastPerDay(items: { at: string; n: number }[]): Map<string, number> {
  const out = new Map<string, { at: number; n: number }>();
  for (const { at, n } of items) {
    const ms = t(at);
    if (!Number.isFinite(ms)) continue;
    const day = yappingDateKst(ms);
    const have = out.get(day);
    if (!have || ms >= have.at) out.set(day, { at: ms, n });
  }
  return new Map([...out].map(([d, v]) => [d, v.n]));
}
/** Change over the last `days` calendar days (today's latest − the figure `days` ago) and over the span before it. */
function audienceDelta(byDay: Map<string, number>, now: number, days: number): SnsStat {
  const today = yappingDateKst(now);
  const at = (back: number) => byDay.get(yappingDateKst(now - back * DAY));
  const end = byDay.get(today) ?? [...byDay].filter(([d]) => d < today).sort(([a], [b]) => b.localeCompare(a))[0]?.[1];
  if (end === undefined) return stat(null, null, 'pending');
  const base = at(days);
  const early = [...byDay.keys()].sort()[0]!;
  if (base === undefined) {
    // Records start inside the window: count from the first one, and say so.
    return early < today && early > yappingDateKst(now - days * DAY) ? stat(end - byDay.get(early)!, null, 'pending', true) : stat(null, null, 'pending');
  }
  const before = at(days * 2);
  return stat(end - base, before === undefined ? null : base - before, 'pending');
}

interface Win { from: number; to: number }
function windows(now: number, period: SnsPeriod): { cur: Win; prev: Win; days: number } {
  const days = SNS_PERIODS.find((p) => p.id === period)!.days;
  const from = period === 'today' ? midnightKst(now) : now - days * DAY;
  const span = period === 'today' ? DAY : days * DAY;
  return { cur: { from, to: now }, prev: { from: from - span, to: now - span }, days };
}
const within = (ms: number, w: Win) => ms >= w.from && ms <= w.to;

function xPeriod(raw: SnsRaw | null, followers: Map<string, number>, now: number, period: SnsPeriod): SnsChannelPeriod {
  const { cur, prev, days } = windows(now, period);
  const audience = audienceDelta(followers, now, days);
  if (!raw) {
    const err = stat(null, null, 'error');
    return { counts: { post: null, breaking: null, report: null, reply: null }, total: err, audience, views: err, likes: err, reposts: err };
  }
  const inWin = (w: Win) => raw.xPosts.filter((p) => within(t(p.at), w));
  const nowPosts = inWin(cur), prevPosts = inWin(prev);
  const replies = (w: Win) => raw.replies.filter((a) => within(t(a), w)).length;
  const counts = { post: 0, breaking: 0, report: 0, reply: replies(cur) } as Record<SnsKind, number>;
  for (const p of nowPosts) counts[p.kind]++;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const prevTotal = prevPosts.length + replies(prev);
  const sum = (list: SnsRaw['xPosts'], pick: (p: SnsRaw['xPosts'][number]) => number | null): number | null => {
    const vals = list.map(pick).filter((v): v is number => v !== null);
    return list.length === 0 || vals.length === 0 ? null : vals.reduce((a, b) => a + b, 0);
  };
  const metric = (pick: (p: SnsRaw['xPosts'][number]) => number | null) => stat(sum(nowPosts, pick), sum(prevPosts, pick), nowPosts.length === 0 ? 'none' : 'pending');
  return { counts, total: stat(total, prevTotal, null), audience, views: metric((p) => p.imp), likes: metric((p) => p.likes), reposts: metric((p) => p.rt) };
}
function tgPeriod(raw: SnsRaw | null, handle: string, subs: Map<string, number>, now: number, period: SnsPeriod): SnsChannelPeriod {
  const { cur, prev, days } = windows(now, period);
  const audience = audienceDelta(subs, now, days);
  const pending = stat(null, null, 'pending');
  if (!raw) {
    const err = stat(null, null, 'error');
    return { counts: { post: null, breaking: null, report: null, reply: null }, total: err, audience, views: pending, likes: pending, reposts: pending };
  }
  const mine = raw.tgPosts.filter((p) => p.channel === handle);
  const counts = { post: 0, breaking: 0, report: 0, reply: 0 } as Record<SnsKind, number>;
  for (const p of mine) if (within(t(p.at), cur)) counts[p.kind]++;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // The Bot API gives a channel's member count but no views or reactions, so those stay 수집 전.
  return { counts, total: stat(total, mine.filter((p) => within(t(p.at), prev)).length, null), audience, views: pending, likes: pending, reposts: pending };
}

const firstLine = (text: string, max = 90): string => {
  const line = text.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').split('\n').map((s) => s.trim()).find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

export interface SnsInput { raw: SnsRaw | null; reason?: string | null; subs: SnsSubSnap[]; daily: YappingDailyRow[]; now: number }
export function buildSns({ raw, reason = null, subs, daily, now }: SnsInput): SnsPerformance {
  // Followers: the bot's own snapshots; the daily rows fill days the snapshot read missed.
  const followerDays = new Map<string, number>(daily.flatMap((r) => r.followers === null ? [] : [[r.date, r.followers] as [string, number]]));
  for (const f of raw?.followers ?? []) followerDays.set(f.day, f.n);
  const subDays = (handle: string) => lastPerDay(subs.filter((s) => s.channel === handle).map((s) => ({ at: s.at, n: s.count })));
  const channels: SnsChannel[] = CHANNELS.map((c) => {
    const days = c.id === 'x' ? followerDays : subDays(c.handle);
    const latest = [...days].sort(([a], [b]) => b.localeCompare(a))[0]?.[1] ?? null;
    const periods = Object.fromEntries(SNS_PERIODS.map((p) => [p.id, c.id === 'x' ? xPeriod(raw, days, now, p.id) : tgPeriod(raw, c.handle, days, now, p.id)])) as Record<SnsPeriod, SnsChannelPeriod>;
    // 7일 구독자 기록(텔레그램만): 실제 스냅샷이 있는 날만 값, 나머지는 null. 값이 2개 미만이면 필드를 두지 않는다.
    const last7 = Array.from({ length: 7 }, (_, i) => days.get(yappingDateKst(now - (6 - i) * DAY)) ?? null);
    const audienceDays = c.id !== 'x' && last7.filter((v) => v !== null).length >= 2 ? { audienceDays: last7 } : {};
    return { ...c, audienceNow: latest, ...audienceDays, periods };
  });
  const window30 = now - 30 * DAY;
  const xPosts: SnsPost[] = (raw?.xPosts ?? []).filter((p) => t(p.at) >= window30 && !/^RT @/.test(p.text)).map((p) => ({
    id: p.id, at: p.at, channel: 'x', kind: p.kind, title: firstLine(p.text) || '(본문 없음)', href: `https://x.com/cblabx/status/${p.id}`,
    reactions: p.likes === null && p.rt === null && p.rep === null ? null : (p.likes ?? 0) + (p.rt ?? 0) + (p.rep ?? 0), views: p.imp, likes: p.likes, reposts: p.rt,
  }));
  const tgPosts: SnsPost[] = (raw?.tgPosts ?? []).filter((p) => t(p.at) >= window30).flatMap((p) => {
    const c = CHANNELS.find((x) => x.handle === p.channel);
    return c ? [{ id: `${p.channel}/${p.id}`, at: p.at, channel: c.id, kind: p.kind, title: firstLine(p.text) || '(본문 없음)', href: `https://t.me/${p.channel.slice(1)}/${p.id}`, reactions: null, views: null, likes: null, reposts: null }] : [];
  });
  const timeline = [...xPosts, ...tgPosts].sort((a, b) => t(b.at) - t(a.at)).slice(0, 12);
  const top = xPosts.filter((p) => (p.reactions ?? 0) > 0 || (p.views ?? 0) > 0).sort((a, b) => (b.reactions ?? 0) - (a.reactions ?? 0) || (b.views ?? 0) - (a.views ?? 0)).slice(0, 3);
  const trend = yappingDailyWindow(daily, now).map((p) => ({ date: p.date, followers: followerDays.get(p.date) ?? p.followers, views: p.views, posts: p.posts }));
  return { ok: raw !== null, reason: raw ? null : reason ?? '게시 기록을 읽지 못했어요', asOf: new Date(now).toISOString(), channels, timeline, top, trend };
}

/* ───────── wording ───────── */
export const snsSigned = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}${snsCompact(Math.abs(n))}`;
/** 1,234 → 1.2천 · 12,400 → 12.4천 · 123,000 → 12.3만; small numbers stay whole. */
export function snsCompact(n: number): string {
  const trim = (v: number) => v.toFixed(1).replace(/\.0$/, '');
  if (n >= 100_000) return `${trim(n / 10_000)}만`;
  if (n >= 1_000) return `${trim(n / 1_000)}천`;
  return n.toLocaleString('ko-KR');
}
const PERIOD_WORD: Record<SnsPeriod, string> = { today: '오늘', '7d': '이번 주', '30d': '최근 30일' };
/** The one-line conclusion for a period, from real figures only: "이번 주 X 42개·텔레그램 18개 올림, 팔로워 +37, 조회수 +12.4천". */
export function snsHeadline(sns: SnsPerformance | undefined, period: SnsPeriod): string {
  if (!sns) return '활동 기록을 아직 받지 못했어요';
  if (!sns.ok) return '활동 기록을 읽지 못했어요';
  const [x, ...tg] = sns.channels;
  const xp = x!.periods[period], tgTotal = tg.reduce((a, c) => a + (c.periods[period].total.value ?? 0), 0);
  const word = PERIOD_WORD[period];
  const posted = (xp.total.value ?? 0) + tgTotal;
  if (posted === 0) return `${word} 올린 글이 아직 없어요`;
  const replies = xp.counts.reply ?? 0;
  const parts = [`${word} X ${(xp.total.value ?? 0) - replies}개${replies ? `(답글 ${replies}개 별도)` : ''}·텔레그램 ${tgTotal}개 올림`];
  if (xp.audience.value !== null) parts.push(`팔로워 ${snsSigned(xp.audience.value)}`);
  const subs = tg.map((c) => c.periods[period].audience.value).filter((v): v is number => v !== null);
  if (subs.length) parts.push(`구독자 ${snsSigned(subs.reduce((a, b) => a + b, 0))}`);
  if (xp.views.value !== null) parts.push(`조회수 ${snsSigned(xp.views.value)}`);
  return parts.join(', ');
}
