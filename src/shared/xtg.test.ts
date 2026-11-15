import { describe, expect, it } from 'vitest';
import type { XtgNews, XtgWatchPost } from './hub-types';
import { filterWatch, foldTg, isKo, koHeadline, koWhy, linkKey, noEmoji, pickMustKnow, preview, tgHeadline, tgToday, topSources, watchKind, xHeadline, type XtgTgRaw } from './xtg';

const NOW = Date.parse('2026-11-13T06:00:00+09:00');
const raw = (o: Partial<XtgTgRaw> & { id: string }): XtgTgRaw => ({ at: '2026-11-13T01:00:00+09:00', lane: 'hot', source: '@a', title: '제목', href: 'https://x.com/a/status/1', ours: [], topic: 'ai', forwarded: false, ...o });

describe('watchKind', () => {
  it('reads crypto as 시장, a how-to as 팁, the rest as 뉴스', () => {
    expect(watchKind('crypto', 'BTC up')).toBe('market');
    expect(watchKind('ai', "Here's how to set up Claude Code hooks")).toBe('tip');
    expect(watchKind('ai', 'OpenAI ships a new model')).toBe('news');
  });
});

describe('foldTg', () => {
  it('folds the same link posted to several channels into one line, newest first', () => {
    const items = foldTg([
      raw({ id: 'a', ours: [{ channel: '@cblaboratory', href: 'https://t.me/cblaboratory/1' }] }),
      raw({ id: 'b', at: '2026-11-13T01:01:00+09:00', href: 'https://x.com/a/status/1?s=20', ours: [{ channel: '@blockschool', href: 'https://t.me/blockschool/2' }] }),
      raw({ id: 'c', at: '2026-11-13T03:00:00+09:00', href: 'https://x.com/b/status/2' }),
    ]);
    expect(items.map((i) => i.id)).toEqual(['c', 'a']);
    expect(items[1]).toMatchObject({ merged: 2 });
    expect(items[1]!.ours.map((o) => o.channel)).toEqual(['@cblaboratory', '@blockschool']);
  });
  it('folds a digest without a link by its title only', () => {
    expect(foldTg([raw({ id: 'a', href: null, title: '데일리' }), raw({ id: 'b', href: null, title: '데일리' }), raw({ id: 'c', href: null, title: '다른 글' })])).toHaveLength(2);
  });
  it('keys an x.com link by status id', () => { expect(linkKey('https://twitter.com/z/status/9?x=1')).toBe(linkKey('https://x.com/q/status/9')); });
});

describe('Telegram headline and list come from the same items', () => {
  const items = foldTg([raw({ id: '1', topic: 'crypto', href: 'https://a.io/1' }), raw({ id: '2', topic: 'crypto', href: 'https://a.io/2' }), raw({ id: '3', topic: 'ai', href: 'https://a.io/3' }), raw({ id: '4', at: '2026-11-10T01:00:00+09:00', href: 'https://a.io/4' })]);
  it("counts today's folded lines, not the log lines", () => {
    expect(tgToday(items, NOW).today).toHaveLength(3);
    expect(tgHeadline(items, NOW, false, '2026-11-04T00:45:22+09:00')).toBe('오늘 채널에 올라온 글은 3건이에요 (코인 2건 · AI 1건). 외부 채널 포워딩은 11/04 이후 꺼져 있어요.');
  });
  it('says so when nothing came in today or the records are unreadable', () => {
    expect(tgHeadline([], NOW, true, null)).toContain('오늘은 채널에 올라온 글이 아직 없어요');
    expect(tgHeadline(null, NOW, null, null)).toContain('받지 못했어요');
  });
  it('ranks sources by number of posts', () => { expect(topSources(foldTg([raw({ id: '1', source: '@x', href: 'https://a.io/1' }), raw({ id: '2', source: '@y', href: 'https://a.io/2' }), raw({ id: '3', source: '@y', href: 'https://a.io/3' })]))[0]).toEqual({ source: '@y', n: 2 }); });
});

describe('must-know news', () => {
  const n = (id: string, importance: number, score: number, href = `https://x.com/a/status/${id}`): XtgNews & { score: number } => ({ id, headline: id, why: null, source: '@a', at: '2026-11-13T01:00:00+09:00', href, importance, proof: '공식 발표', score });
  it('orders by importance, then score, once per link, capped', () => {
    const out = pickMustKnow([n('a', 4, 9), n('7', 5, 1), n('c', 4, 12), n('dup', 5, 0, 'https://twitter.com/q/status/7')], 3);
    expect(out.map((r) => r.id)).toEqual(['7', 'c', 'a']);
    expect(out[0]).not.toHaveProperty('score');
  });
});

describe('X headline', () => {
  it('names the count the list shows, and an unread count honestly', () => {
    expect(xHeadline(undefined, 3)).toBe('@cblabx 활동 기록을 아직 받지 못했어요. 꼭 알아야 할 소식 3건이 있어요.');
    expect(xHeadline(undefined, null)).toContain('수집 전');
    expect(xHeadline(undefined, 0)).toContain('새 소식은 없어요');
  });
  it('filters the watch feed by kind', () => {
    const p = (id: string, kind: XtgWatchPost['kind']): XtgWatchPost => ({ id, author: '@a', text: 't', href: 'https://x.com', at: null, kind, views: null, perHour: null });
    expect(filterWatch([p('1', 'news'), p('2', 'market')], 'market').map((x) => x.id)).toEqual(['2']);
    expect(filterWatch([p('1', 'news'), p('2', 'market')], 'all')).toHaveLength(2);
  });
});

describe('Korean 왜 중요한가', () => {
  const tg = '🧠 <b>Anthropic, Claude Fable 5.2 공식 출시</b>\n\nPro·Max·Ultra·Team·Enterprise랑 API(<code>claude-fable-5-2</code>)에서 바로 쓸 수 있다\n입력이 5.1보다 싸졌어요. 빠른 모드도 있어요.';
  it('keeps a Korean X text as is', () => {
    expect(koWhy('안경에서 말로 부르는 AI네요.', tg)).toBe('안경에서 말로 부르는 AI네요.');
  });
  it('takes the first Korean sentence under the Telegram title when the X text is English', () => {
    expect(koWhy('Introducing Claude Fable 5.2 and Claude Mythos 5.2 - official Anthropic launch.', tg)).toBe('입력이 5.1보다 싸졌어요.');
    expect(koHeadline('Claude Max plans renamed', tg)).toBe('Anthropic, Claude Fable 5.2 공식 출시');
  });
  it('gives none rather than English when nothing Korean is there', () => {
    expect(koWhy('Gemini 4 debuts at the top of the arena', null)).toBeNull();
    expect(isKo('Gemini 4 Hydrogen (High) debuts on Agent Arena · Fastest in the top 10 에이전트 5위')).toBe(false);
  });
  it('drops emoji and cuts a long post to 80 characters', () => {
    expect(noEmoji('거의 10년 만에 현실이 됐네요 👀')).toBe('거의 10년 만에 현실이 됐네요');
    expect(preview('A'.repeat(100))).toBe(`${'A'.repeat(80)}…`);
  });
});
