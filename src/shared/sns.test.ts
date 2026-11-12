import { describe, expect, it } from 'vitest';
import { buildSns, snsCompact, snsHeadline, snsSigned, type SnsRaw } from './sns';
import { parseSnsRaw } from '../server/hub/yapping-sns';
import { SNS_PERIODS } from './sns';

const NOW = Date.parse('2026-11-13T04:00:00Z'); // 13:00 KST
const h = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();
const xp = (id: string, hoursAgo: number, over: Partial<SnsRaw['xPosts'][number]> = {}): SnsRaw['xPosts'][number] =>
  ({ id, at: h(hoursAgo), kind: 'post', text: `글 ${id}\n둘째 줄`, imp: 100, likes: 2, rt: 1, rep: 0, ...over });
const raw = (over: Partial<SnsRaw> = {}): SnsRaw => ({ xPosts: [], replies: [], tgPosts: [], followers: [], ...over });
const build = (r: SnsRaw | null, subs: Parameters<typeof buildSns>[0]['subs'] = []) => buildSns({ raw: r, subs, daily: [], now: NOW });

describe('SNS 성과 · counts and the headline come from one set', () => {
  const r = raw({
    xPosts: [xp('1', 2), xp('2', 5, { kind: 'breaking' }), xp('3', 30, { kind: 'report' }), xp('4', 24 * 8)],
    replies: [h(1), h(3), h(40)],
    tgPosts: [
      { id: '10', at: h(2), channel: '@cblaboratory', kind: 'post', text: '<b>안녕</b>' },
      { id: '11', at: h(3), channel: '@blockschool', kind: 'breaking', text: '속보' },
      { id: '12', at: h(30), channel: '@cblaboratory', kind: 'post', text: '어제' },
    ],
  });
  const sns = build(r);

  it('splits 게시·속보·리포트·답글 and the total is their sum, for every period and channel', () => {
    for (const c of sns.channels) for (const p of SNS_PERIODS) {
      const { counts, total } = c.periods[p.id];
      expect(total.value).toBe(Object.values(counts).reduce<number>((a, b) => a + (b ?? 0), 0));
    }
    const today = sns.channels[0]!.periods.today;
    expect(today.counts).toEqual({ post: 1, breaking: 1, report: 0, reply: 2 });
  });

  it('the headline counts equal the card counts (originals + replies separate, Telegram summed)', () => {
    const [x, ...tg] = sns.channels;
    for (const p of SNS_PERIODS) {
      const xt = x!.periods[p.id], tgTotal = tg.reduce((a, c) => a + (c.periods[p.id].total.value ?? 0), 0);
      const line = snsHeadline(sns, p.id);
      if (xt.total.value! + tgTotal === 0) continue;
      expect(line).toContain(`X ${xt.total.value! - (xt.counts.reply ?? 0)}개`);
      expect(line).toContain(`텔레그램 ${tgTotal}개 올림`);
    }
    expect(snsHeadline(sns, '7d')).toBe('이번 주 X 3개(답글 3개 별도)·텔레그램 3개 올림, 조회수 +300');
  });

  it('timeline is newest-first and carries every channel; links point at the original post', () => {
    const times = sns.timeline.map((p) => Date.parse(p.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(new Set(sns.timeline.map((p) => p.channel))).toEqual(new Set(['x', 'tg-lab', 'tg-school']));
    expect(sns.timeline.find((p) => p.id === '@cblaboratory/10')?.href).toBe('https://t.me/cblaboratory/10');
    expect(sns.timeline.find((p) => p.id === '1')?.title).toBe('글 1');
    expect(sns.timeline.find((p) => p.id === '@cblaboratory/10')?.title).toBe('안녕');
  });
});

describe('SNS 성과 · the old −46 views bug', () => {
  // Yesterday had 1,000 views across the whole day; today's bucket only holds what was posted by 13:00.
  // A per-day difference reads 100 − 1000 = −900. Same-time-of-day windows compare 100 with what yesterday had by 13:00.
  it('compares today up to now with yesterday up to the same time, not with the full day', () => {
    const r = raw({ xPosts: [
      xp('1', 2, { imp: 100 }), xp('3', 10, { imp: 900 }), xp('4', 12, { imp: 0 }), // today so far (till 13:00 KST)
      xp('2', 26, { imp: 100 }), xp('5', 30, { imp: 900 }),                         // yesterday, before 13:00 KST
      xp('6', 15, { imp: 5000 }),                                                    // yesterday evening: only in the full-day total
    ] });
    const views = build(r).channels[0]!.periods.today.views;
    expect(views.value).toBe(1000);
    expect(views.prev).toBe(1000);
    expect(views.value! - views.prev!).toBe(0); // a full-day difference would read 1000 − 6000
  });
  it('a quiet day is "게시 없음", not a negative number', () => {
    const v = build(raw({ xPosts: [xp('9', 30)] })).channels[0]!.periods.today.views;
    expect(v.value).toBeNull();
    expect(v.empty).toBe('none');
  });
});

describe('SNS 성과 · no data is shown as such, never as a fake zero', () => {
  it('unreadable records mark every X cell 확인 필요 (error), Telegram views stay 수집 전', () => {
    const sns = build(null);
    expect(sns.ok).toBe(false);
    const [x, tg] = sns.channels;
    expect(x!.periods['7d'].total).toMatchObject({ value: null, empty: 'error' });
    expect(x!.periods['7d'].views).toMatchObject({ value: null, empty: 'error' });
    expect(tg!.periods['7d'].views).toMatchObject({ value: null, empty: 'pending' });
    expect(snsHeadline(sns, '7d')).toBe('활동 기록을 읽지 못했어요');
    expect(snsHeadline(undefined, '7d')).toBe('활동 기록을 아직 받지 못했어요');
  });
  it('Telegram likes, reposts and views are 수집 전 because the Bot API has none', () => {
    const tg = build(raw({ tgPosts: [{ id: '1', at: h(1), channel: '@blockschool', kind: 'post', text: 'a' }] })).channels[2]!.periods.today;
    expect(tg.total.value).toBe(1);
    for (const s of [tg.views, tg.likes, tg.reposts]) expect(s).toMatchObject({ value: null, empty: 'pending' });
  });
  it('subscribers without a prior-day snapshot have a count but no change; the change appears once there is one', () => {
    const first = build(raw(), [{ at: h(1), channel: '@cblaboratory', count: 768 }]).channels[1]!;
    expect(first.audienceNow).toBe(768);
    expect(first.periods['7d'].audience.value).toBeNull();
    const later = build(raw(), [{ at: h(20), channel: '@cblaboratory', count: 760 }, { at: h(1), channel: '@cblaboratory', count: 768 }]).channels[1]!;
    expect(later.periods.today.audience.value).toBe(8);
  });
  it('an empty period says nothing was posted instead of inventing a headline', () => {
    expect(snsHeadline(build(raw()), 'today')).toBe('오늘 올린 글이 아직 없어요');
  });
  it('a decline is a real negative; the delta is kept signed for the arrow', () => {
    expect(snsSigned(-46)).toBe('−46');
    expect(snsSigned(0)).toBe('0');
    expect(snsSigned(12_400)).toBe('+12.4천');
    expect(snsCompact(123_000)).toBe('12.3만');
  });
});

describe('parseSnsRaw', () => {
  it('rejects non-objects and drops malformed rows (non-numeric ids, unknown kinds)', () => {
    expect(parseSnsRaw(null)).toBeNull();
    expect(parseSnsRaw({ xPosts: 'x' })).toBeNull();
    const ok = parseSnsRaw({ xPosts: [{ id: '12', at: h(1), kind: 'post', text: 't', imp: 1, likes: null, rt: null, rep: null }, { id: 'abc', at: h(1), kind: 'post', text: 't' }, { id: '13', at: h(1), kind: 'weird', text: 't' }], replies: [h(2), 5], tgPosts: [], followers: [{ day: '2026-11-12', n: 400 }, { day: 'x', n: -1 }] });
    expect(ok?.xPosts.map((p) => p.id)).toEqual(['12']);
    expect(ok?.replies).toEqual([h(2)]);
    expect(ok?.followers).toEqual([{ day: '2026-11-12', n: 400 }]);
  });
});
