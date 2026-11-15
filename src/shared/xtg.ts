import type { SnsPerformance, XtgNews, XtgTgItem, XtgWatchKind, XtgWatchPost } from './hub-types';
import { yappingDateKst } from './yapping';
import { snsCompact } from './sns';

/** The 「X」 and 「Telegram」 tabs: pure rules, so what a headline counts is the same thing the list below it shows. */
export const XTG_WATCH_FILTERS: { id: 'all' | XtgWatchKind; label: string }[] = [{ id: 'all', label: '전체' }, { id: 'news', label: '뉴스' }, { id: 'tip', label: '팁' }, { id: 'market', label: '시장' }];
export const XTG_TOPIC_LABEL: Record<XtgTgItem['topic'], string> = { crypto: '코인', macro: '매크로', ai: 'AI', other: '기타' };
export const XTG_LANE_LABEL: Record<string, string> = { forward: '외부 채널 포워딩', geeknews: '긱뉴스', report: '리포트', hot: '속보', viral: '화제', storyline: '이어보기', daily: '데일리', ai_news: 'AI 뉴스', breaking: '속보' };
const TIP_RE = /\b(how to|tips?|tutorial|guide|workflow|prompts?|thread|step[- ]by[- ]step|cheat ?sheet|here'?s how|you can now|learn)\b/i;

/** 시장 = a crypto post; 팁 = an AI post that reads as a how-to; 뉴스 = every other AI post. */
export function watchKind(topic: string, text: string): XtgWatchKind {
  if (topic === 'crypto') return 'market';
  return TIP_RE.test(text) ? 'tip' : 'news';
}

export function topicOf(raw: unknown): XtgTgItem['topic'] {
  const v = String(raw ?? '');
  return v === 'crypto' ? 'crypto' : v === 'macro' ? 'macro' : /^(agent|ai|ai_general)$/.test(v) ? 'ai' : 'other';
}

/** The same link in the same minute-of-story folds to one key: x.com status id, else host + path without query or slash. */
export function linkKey(href: string | null): string | null {
  if (!href) return null;
  const x = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[^/]+\/status\/(\d+)/i.exec(href);
  if (x) return `x:${x[1]}`;
  try { const u = new URL(href); return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`; } catch { return null; }
}

export interface XtgTgRaw { id: string; at: string; lane: string; source: string; title: string; href: string | null; ours: { channel: string; href: string }[]; topic: XtgTgItem['topic']; forwarded: boolean }

/** Newest first. A repeat of the same link (to another channel, or posted again) is folded into the earliest line and counted. */
export function foldTg(rows: XtgTgRaw[]): XtgTgItem[] {
  const byKey = new Map<string, XtgTgItem>();
  const out: XtgTgItem[] = [];
  for (const r of [...rows].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const key = linkKey(r.href) ?? `title:${r.title.replace(/\s+/g, ' ').slice(0, 60)}`;
    const have = byKey.get(key);
    if (have) {
      have.merged += 1;
      for (const o of r.ours) if (!have.ours.some((x) => x.channel === o.channel)) have.ours.push(o);
      have.forwarded = have.forwarded || r.forwarded;
      continue;
    }
    const item: XtgTgItem = { ...r, ours: [...r.ours], merged: 1 };
    byKey.set(key, item);
    out.push(item);
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Pictographs and their joiners, so a line reads as words (the bot's posts carry 👀🤖 and the like). */
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu;
export const noEmoji = (t: string): string => t.replace(EMOJI_RE, '').replace(/\s+/g, ' ').trim();
/** Reads as Korean: at least four Hangul syllables and a fifth of the letters. */
export function isKo(t: string | null | undefined): boolean {
  if (!t) return false;
  const ko = (t.match(/[가-힣]/g) ?? []).length, latin = (t.match(/[A-Za-z]/g) ?? []).length;
  return ko >= 4 && ko * 4 >= latin;
}
const tgLines = (tg: string | null | undefined): string[] => String(tg ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').split('\n')
  .map((l) => noEmoji(l.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')).replace(/^[\s:·•\-–—]+/, '').trim()).filter(Boolean);
/** One sentence, cut at its end (or at `max` with an ellipsis). */
function oneSentence(t: string, max = 140): string {
  const m = /^.{12,}?[.!?。](?=\s|$)/u.exec(t);
  const s = (m ? m[0] : t).trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}
/**
 * 「왜 중요한가」 in Korean: the bot's X text when it is Korean; else the first Korean line of its Telegram post under the title
 * (the bot writes both, and only the X text of an official launch is sometimes the English original); else none — the
 * original stays one tap away behind 「원문」.
 */
export function koWhy(xText: string | null | undefined, tgText: string | null | undefined): string | null {
  if (isKo(xText)) return oneSentence(noEmoji(xText!), 200);
  const body = tgLines(tgText).slice(1).find(isKo);
  return body ? oneSentence(body) : null;
}
/** The headline in Korean: as written when it has Korean; else the Telegram post's Korean title line; else as written. */
export function koHeadline(headline: string, tgText: string | null | undefined): string {
  // a title may keep product names in English (「Claude Fable 5.2 공식 출시」): four Hangul syllables are enough here
  const titled = (t: string | undefined) => !!t && (t.match(/[가-힣]/g) ?? []).length >= 4;
  if (titled(headline)) return noEmoji(headline);
  const first = tgLines(tgText)[0];
  return titled(first) ? first!.slice(0, 160) : noEmoji(headline);
}
/** A long post (often in capitals) as its first `n` characters, for a one-line preview; the whole text stays on the link. */
export const preview = (t: string, n = 80): string => { const s = noEmoji(t); return s.length > n ? `${s.slice(0, n).trimEnd()}…` : s; };

/** Top rows by the bot's own importance, then its score, then recency; each link once. */
export function pickMustKnow(rows: (XtgNews & { score: number | null })[], limit = 8): XtgNews[] {
  const seen = new Set<string>();
  return [...rows].sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0) || (b.score ?? 0) - (a.score ?? 0) || Date.parse(b.at) - Date.parse(a.at))
    .filter((r) => { const k = linkKey(r.href) ?? r.id; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, limit).map(({ score: _score, ...n }) => n);
}

export function filterWatch(items: XtgWatchPost[], filter: 'all' | XtgWatchKind): XtgWatchPost[] {
  return filter === 'all' ? items : items.filter((p) => p.kind === filter);
}

/** One line for the top of the X tab: what @cblabx did and how many must-know items there are, both from the lists below. */
export function xHeadline(sns: SnsPerformance | undefined, newsCount: number | null): string {
  const x = sns?.channels.find((c) => c.id === 'x');
  const today = x?.periods.today.total.value ?? null;
  const week = x?.periods['7d'].total.value ?? null;
  const own = today === null || week === null ? '@cblabx 활동 기록을 아직 받지 못했어요' : today === 0 ? `@cblabx는 오늘 아직 글을 올리지 않았고 이번 주엔 ${week.toLocaleString('ko-KR')}건 올렸어요` : `@cblabx는 오늘 ${today.toLocaleString('ko-KR')}건, 최근 7일 ${week.toLocaleString('ko-KR')}건 올렸어요`;
  const news = newsCount === null ? '꼭 알아야 할 소식은 수집 전이에요' : newsCount === 0 ? '꼭 알아야 할 새 소식은 없어요' : `꼭 알아야 할 소식 ${newsCount}건이 있어요`;
  return `${own}. ${news}.`;
}

export interface TgDay { today: XtgTgItem[]; topics: { topic: XtgTgItem['topic']; n: number }[]; forwardedToday: number }
export function tgToday(items: XtgTgItem[], now: number): TgDay {
  const day = yappingDateKst(now);
  const today = items.filter((i) => yappingDateKst(Date.parse(i.at)) === day);
  const counts = new Map<XtgTgItem['topic'], number>();
  for (const i of today) counts.set(i.topic, (counts.get(i.topic) ?? 0) + 1);
  const topics = [...counts].map(([topic, n]) => ({ topic, n })).sort((a, b) => b.n - a.n);
  return { today, topics, forwardedToday: today.filter((i) => i.forwarded).length };
}

export function tgHeadline(items: XtgTgItem[] | null, now: number, forwardOn: boolean | null, lastForwardAt: string | null): string {
  if (!items) return '채널에 올라온 글 기록을 아직 받지 못했어요.';
  const d = tgToday(items, now);
  const topics = d.topics.filter((t) => t.topic !== 'other').slice(0, 2).map((t) => `${XTG_TOPIC_LABEL[t.topic]} ${t.n}건`).join(' · ');
  const base = d.today.length ? `오늘 채널에 올라온 글은 ${d.today.length}건이에요${topics ? ` (${topics})` : ''}` : '오늘은 채널에 올라온 글이 아직 없어요';
  const fwd = forwardOn === false ? `외부 채널 포워딩은 ${lastForwardAt ? `${yappingDateKst(Date.parse(lastForwardAt)).slice(5).replace('-', '/')} 이후 ` : ''}꺼져 있어요` : d.forwardedToday ? `외부 채널에서 가져온 글 ${d.forwardedToday}건 포함` : '오늘 외부 채널에서 가져온 글은 없어요';
  return `${base}. ${fwd}.`;
}

/** Sources by number of posts, for the filter row (the few that matter; the rest stay under 전체). */
export function topSources(items: XtgTgItem[], limit = 5): { source: string; n: number }[] {
  const m = new Map<string, number>();
  for (const i of items) m.set(i.source, (m.get(i.source) ?? 0) + 1);
  return [...m].map(([source, n]) => ({ source, n })).sort((a, b) => b.n - a.n || a.source.localeCompare(b.source)).slice(0, limit);
}

export const viewsText = (n: number | null): string => n === null ? '' : snsCompact(n);
