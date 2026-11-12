import { describe, expect, it } from 'vitest';
import { parseXtg, XTG_READ_SCRIPT } from './yapping-xtg';

const NOW = Date.parse('2026-11-13T03:00:00+09:00');
const good = {
  news: [
    { id: '1', at: '2026-11-13T01:41:28+09:00', headline: '구글이 안경 사전예약을 열었어요', why: '안경에서 말로 부르는 AI네요.', link: 'https://x.com/GeminiApp/status/1', from: 'GeminiApp', official: true, sources: 2, score: 6.5, importance: 4 },
    { id: '2', at: '2026-11-13T01:00:00+09:00', headline: '중요도 낮음', link: 'https://x.com/a/status/2', importance: 2, score: 1 },
    { id: '3', at: '2026-11-13T01:00:00+09:00', headline: '링크 없음', link: 'javascript:alert(1)', importance: 5 },
  ],
  rising: [{ id: '9', author: 'WatcherGuru', text: 'JUST IN: Binance covered losses', url: 'https://x.com/WatcherGuru/status/9', views: 80757, vph: 140176.1, age: 0.4, topic: 'crypto' }],
  risingAt: '2026-11-13T02:23:35+09:00',
  work: { drafts: { draft: 1, lane_ready: 3 }, repliesTodo: 6, jobs: { news: { at: '2026-11-13T02:29:57+09:00', ok: true, new: 24, summarized: 12 }, rising: { at: '2026-11-13T02:23:35+09:00', ok: true, ranked: 130 } } },
  tg: [
    { id: 'a', at: '2026-11-13T01:59:22+09:00', lane: 'breaking', source: 'Binance 공지', title: '바이낸스가 손실을 메웠어요', href: 'https://www.binance.com/x', ours: [{ channel: '@blockschool', id: '11810' }, { channel: '-100123', id: '5' }], topic: 'crypto', forwarded: false },
    { id: 'b', at: '2026-11-13T01:59:25+09:00', lane: 'breaking', source: 'Binance 공지', title: '바이낸스가 손실을 메웠어요', href: 'https://www.binance.com/x', ours: [{ channel: '@cblaboratory', id: '7' }], topic: 'crypto', forwarded: false },
    { id: 'old', at: '2026-10-01T01:00:00+09:00', lane: 'forward', source: '@old', title: '너무 오래됨', href: 'https://t.me/old/1', ours: [], topic: 'crypto', forwarded: true },
  ],
  forwardOn: false,
};

describe('parseXtg', () => {
  const x = parseXtg(good, NOW)!;
  it('keeps only important, linkable news and a plain summary of how it was confirmed', () => {
    expect(x.news.map((n) => n.id)).toEqual(['1']);
    expect(x.news[0]).toMatchObject({ source: '@GeminiApp', proof: '공식 발표 · 2곳 확인', importance: 4 });
  });
  it('dates a watched post from the ranking time minus its age and types it', () => {
    expect(x.watch[0]).toMatchObject({ author: '@WatcherGuru', kind: 'market', perHour: 140176.1 });
    expect(Date.parse(x.watch[0]!.at!)).toBe(Date.parse('2026-11-13T02:23:35+09:00') - 0.4 * 3_600_000);
  });
  it('turns the job tables into plain work rows', () => {
    expect(x.work.map((r) => r.state)).toEqual(['초안 1개 · 게시 직전 3개 (최근 3일)', '손볼 후보 6개 대기', '새 기사 24건 · 요약 12건', '감시 글 130개 순위 매김']);
  });
  it('folds the same link across channels, links only public channels, and drops old lines', () => {
    expect(x.tg).toHaveLength(1);
    expect(x.tg[0]).toMatchObject({ merged: 2, topic: 'crypto' });
    expect(x.tg[0]!.ours.map((o) => o.href)).toEqual(['https://t.me/blockschool/11810', 'https://t.me/cblaboratory/7']);
    expect(x.forwardOn).toBe(false);
    expect(x.lastForwardAt).toBeNull();
  });
  it('never doubles the @ of a source', () => {
    const t = parseXtg({ tg: [{ id: 'z', at: '2026-11-13T01:00:00+09:00', lane: 'ai_news', source: '@@bot', title: 't', href: 'https://x.com/bot/status/1', ours: [], topic: 'ai' }] }, NOW)!;
    expect(t.tg[0]!.source).toBe('@bot');
  });
  it('is null for something that is not a record, and survives empty tables', () => {
    expect(parseXtg('x', NOW)).toBeNull();
    expect(parseXtg({}, NOW)).toMatchObject({ ok: true, news: [], watch: [], tg: [], forwardOn: null });
  });
});

describe('XTG_READ_SCRIPT', () => {
  it('opens the database read-only and never touches a secret', () => {
    expect(XTG_READ_SCRIPT).toContain('mode=ro');
    expect(XTG_READ_SCRIPT).toContain('PRAGMA query_only=ON');
    expect(XTG_READ_SCRIPT).not.toMatch(/secrets|token|\.env|INSERT|UPDATE|DELETE/i);
  });
});
