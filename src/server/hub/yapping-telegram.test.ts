import { describe, expect, it, vi } from 'vitest';
import { buildTelegram, channelNamer, collectTelegram, fixStatus, publicPostUrl, sourceUrl, TELEGRAM_REVIEW_LOG } from './yapping-telegram';
import { HUB_URLS, type HubDeps } from './shared';
import { FAKE_PRIVATE, TG_NOW, tgStatusFixture, tgSummaryFixture } from '../../../tests/fixtures/yapping-telegram';

const NO_ID = /9999999999|12345|45278|45173|45172|t\.me\/c\//;
const row = (t: ReturnType<typeof buildTelegram>, ch: string, lane: string) => t.today.rows.find((r) => (r.channel.kind === 'public' ? `@${r.channel.handle}` : r.channel.label) === ch && r.lane === lane);

describe('telegram adapter · derived from /api/tg_status', () => {
  it('counts today per channel × lane from recent (KST day) and matches today_by_lane', () => {
    const t = buildTelegram({ status: tgStatusFixture(), now: TG_NOW });
    expect(t.origin).toBe('derived');
    expect(t.day).toBe('2026-11-07');
    expect(t.today).toMatchObject({ attempts: 4, success: 4, failure: 0, complete: true });
    expect(t.today.rows).toHaveLength(4);
    expect(row(t, '@cblaboratory', 'hot')).toEqual({ channel: { kind: 'public', handle: 'cblaboratory' }, lane: 'hot', attempts: 1, success: 1, failure: 0, lastSuccessAt: '2026-11-07T05:42:52.000Z', lastFailureAt: null });
    expect(row(t, '비공개 그룹', 'hot')).toMatchObject({ success: 1, failure: 0 });
    // Yesterday's sends are in recent but not in today.
    expect(t.today.rows.some((r) => r.lane === 'breaking' || r.lane === 'weekly')).toBe(false);
    expect(t.recent).toHaveLength(10);
  });
  it('a KST day boundary: 23:59 KST is yesterday, 00:00 KST is today', () => {
    const s = tgStatusFixture();
    s.recent = [{ ...s.recent[1], at: '2026-11-06T23:59:59+09:00' }, { ...s.recent[1], at: '2026-11-06T15:00:00Z', message_id: '797' }];
    s.today_by_lane = { hot: { ok: 1, fail: 0 } }; s.today_by_channel = { '@cblaboratory': ['hot'] };
    const t = buildTelegram({ status: s, now: TG_NOW });
    expect(t.today).toMatchObject({ success: 1, complete: true });
    expect(row(t, '@cblaboratory', 'hot')!.lastSuccessAt).toBe('2026-11-06T15:00:00.000Z');
  });
  it('counts failures and their time; a failed send gets no Telegram link', () => {
    const s = tgStatusFixture();
    s.recent.unshift({ ...s.recent[1], at: '2026-11-07T14:50:00+09:00', ok: false, message_id: null });
    s.today_by_lane.hot = { ok: 2, fail: 1 };
    const t = buildTelegram({ status: s, now: TG_NOW });
    expect(t.today).toMatchObject({ attempts: 5, success: 4, failure: 1, complete: true });
    expect(row(t, '@cblaboratory', 'hot')).toMatchObject({ attempts: 2, success: 1, failure: 1, lastFailureAt: '2026-11-07T05:50:00.000Z' });
    expect(t.recent[0]).toMatchObject({ ok: false, telegramUrl: null });
  });
  it('a day longer than the 15-entry log: totals from today_by_lane, rows marked incomplete, missing channels 확인 불가', () => {
    const s = tgStatusFixture();
    s.today_by_lane.hot = { ok: 9, fail: 0 };
    s.today_by_channel['@blockschool'].push('breaking');
    const t = buildTelegram({ status: s, now: TG_NOW });
    expect(t.today).toMatchObject({ success: 11, attempts: 11, complete: false });
    expect(row(t, '@blockschool', 'breaking')).toMatchObject({ attempts: null, success: null, failure: null });
  });
  it('unknowns read 미수집 with a reason, never 0', () => {
    const t = buildTelegram({ status: tgStatusFixture(), now: TG_NOW });
    for (const v of [t.sourcing.candidates, t.sourcing.rejected, t.sourcing.passRate, t.pending]) {
      expect(v.value).toBeNull();
      expect(v.reason).toBeTruthy();
    }
    expect(t.rejections).toEqual({ items: [], reason: expect.any(String) });
    expect(t.policyStatus).toBeNull();
  });
  it('private chat ids, message ids and t.me/c links never leave the adapter', () => {
    const t = buildTelegram({ status: tgStatusFixture(), now: TG_NOW });
    const out = JSON.stringify(t);
    expect(out).not.toContain(FAKE_PRIVATE);
    expect(out).not.toMatch(NO_ID);
    const priv = t.recent.filter((p) => p.channel.kind === 'private');
    expect(priv).toHaveLength(3);
    expect(priv.every((p) => p.telegramUrl === null && p.channel.kind === 'private' && p.channel.label === '비공개 그룹')).toBe(true);
    expect(t.recent.find((p) => p.channel.kind === 'public' && p.channel.handle === 'cblaboratory')?.telegramUrl).toBe('https://t.me/cblaboratory/796');
  });
  it('two private chats get separate labels', () => {
    const name = channelNamer();
    expect([name('-1001'), name('-1002'), name('-1001'), name('@cblaboratory'), name(12345)]).toEqual([
      { kind: 'private', label: '비공개 그룹' }, { kind: 'private', label: '비공개 그룹 2' }, { kind: 'private', label: '비공개 그룹' }, { kind: 'public', handle: 'cblaboratory' }, { kind: 'private', label: '비공개 그룹 3' }]);
  });
  it('quality issues fall back to the owner review log, enriched from the send log', () => {
    const t = buildTelegram({ status: tgStatusFixture(), now: TG_NOW });
    expect(t.issues.origin).toBe('review');
    expect(t.issues.reviewedOn).toBe('2026-11-07');
    expect(t.issues.items.map((i) => [i.postUrl, i.fix, i.origin])).toEqual([['https://t.me/cblaboratory/795', 'not_applied', 'review'], ['https://t.me/cblaboratory/796', 'not_applied', 'review']]);
    expect(t.issues.items.map((i) => i.findings)).toEqual(TELEGRAM_REVIEW_LOG.items.map((i) => i.findings));
    // Time and headline come from the bot's send log when it still holds the post.
    expect(t.issues.items[0]).toMatchObject({ at: '2026-11-07T03:01:04.000Z', lane: 'storyline' });
    expect(t.issues.items[0]!.title).toMatch(/^Introducing Voice/);
    expect(t.issues.items[1]).toMatchObject({ at: '2026-11-07T05:42:52.000Z', title: null });
  });
  it('a review entry whose post is no longer in the send log keeps its own lane and has no time', () => {
    const status = tgStatusFixture(); status.recent = status.recent.filter((r: { message_id: string }) => r.message_id !== '795');
    const t = buildTelegram({ status, now: TG_NOW });
    expect(t.issues.items[0]).toMatchObject({ postUrl: 'https://t.me/cblaboratory/795', lane: 'storyline', at: null, title: null, origin: 'review' });
  });
});

describe('telegram adapter · quality issues: bot list first, owner review as fallback', () => {
  const issue = (post_url: string, fix_status: string, findings = ['봇 기록']) => ({ post_url, fix_status, certainty: 'confirmed', findings });
  it('the bot reporting #795 and #796 replaces both hard-coded entries, its fix status wins', () => {
    const summary = tgSummaryFixture();
    summary.quality_issues = [issue('https://t.me/cblaboratory/795', 'testing'), issue('https://t.me/cblaboratory/796', 'live')];
    const t = buildTelegram({ summary, now: TG_NOW });
    expect(t.issues.origin).toBe('summary');
    expect(t.issues.reviewedOn).toBeNull();
    expect(t.issues.items.map((i) => [i.postUrl, i.fix, i.origin, i.findings])).toEqual([
      ['https://t.me/cblaboratory/795', 'testing', 'summary', ['봇 기록']], ['https://t.me/cblaboratory/796', 'live', 'summary', ['봇 기록']]]);
  });
  it('the bot reporting only #796 keeps the owner entry for #795 as a fallback', () => {
    const summary = tgSummaryFixture();
    summary.quality_issues = [issue('https://t.me/cblaboratory/796', 'prepared'), issue('https://t.me/cblaboratory/800', 'not_applied')];
    const t = buildTelegram({ summary, now: TG_NOW });
    expect(t.issues.origin).toBe('mixed');
    expect(t.issues.reviewedOn).toBe('2026-11-07');
    expect(t.issues.items.map((i) => [i.postUrl, i.fix, i.origin])).toEqual([
      ['https://t.me/cblaboratory/796', 'prepared', 'summary'], ['https://t.me/cblaboratory/800', 'not_applied', 'summary'], ['https://t.me/cblaboratory/795', 'not_applied', 'review']]);
  });
  it('an empty bot list leaves the owner review in place; entries with no post and no finding are ignored', () => {
    const summary = tgSummaryFixture();
    summary.quality_issues = [];
    expect(buildTelegram({ summary, now: TG_NOW }).issues.origin).toBe('review');
    summary.quality_issues = [{ post_url: 'https://t.me/c/123/795', findings: [] }, 'junk'];
    const t = buildTelegram({ summary, now: TG_NOW });
    expect(t.issues.origin).toBe('review');
    expect(t.issues.items).toHaveLength(2);
  });
  it('the summary send list fills time and headline for a bot-reported issue', () => {
    const t = buildTelegram({ summary: tgSummaryFixture(), now: TG_NOW });
    expect(t.issues.items[0]).toMatchObject({ postUrl: 'https://t.me/cblaboratory/795', origin: 'summary', at: '2026-11-07T03:01:04.000Z', title: 'Introducing Voice. Talk to your Muse and Muse talks back' });
  });
});

describe('telegram adapter · quality_issues in both shapes', () => {
  const view = (t: ReturnType<typeof buildTelegram>) => t.issues.items.map((i) => [i.postUrl, i.postNumber, i.findings, i.certainty, i.fix, i.origin]);
  it('shape A { post_url, findings[], certainty, fix_status, lane }: read as sent, numbered from the link', () => {
    const summary = tgSummaryFixture();
    summary.quality_issues = [{ post_url: 'https://t.me/cblaboratory/795', findings: ['이미지 불일치'], certainty: 'suspected', fix_status: 'prepared', lane: 'storyline' }, { post_url: 'https://t.me/cblaboratory/796', findings: ['오분류'], certainty: 'confirmed', fix_status: 'live' }];
    const t = buildTelegram({ summary, now: TG_NOW });
    expect(t.issues.origin).toBe('summary');
    expect(view(t)).toEqual([
      ['https://t.me/cblaboratory/795', '795', ['이미지 불일치'], 'suspected', 'prepared', 'summary'],
      ['https://t.me/cblaboratory/796', '796', ['오분류'], 'confirmed', 'live', 'summary']]);
    expect(t.issues.items[0]).toMatchObject({ lane: 'storyline', at: '2026-11-07T03:01:04.000Z' });
  });
  it('shape B { post_id, issue, fix_status }: the number maps onto #795/#796, replaces the owner entry and borrows its link', () => {
    const summary = tgSummaryFixture();
    summary.quality_issues = [{ post_id: 795, issue: '사진 검증 추가', fix_status: 'testing' }, { post_id: '#796', issue: ['분류 기준 수정', '게임 농담 제외'], fix_status: 'not_applied' }];
    const t = buildTelegram({ summary, now: TG_NOW });
    expect(t.issues.origin).toBe('summary');
    expect(t.issues.reviewedOn).toBeNull();
    expect(view(t)).toEqual([
      ['https://t.me/cblaboratory/795', '795', ['사진 검증 추가'], 'unknown', 'testing', 'summary'],
      ['https://t.me/cblaboratory/796', '796', ['분류 기준 수정', '게임 농담 제외'], 'unknown', 'not_applied', 'summary']]);
    // Time and headline still come from the send log.
    expect(t.issues.items[0]).toMatchObject({ at: '2026-11-07T03:01:04.000Z', title: 'Introducing Voice. Talk to your Muse and Muse talks back' });
  });
  it('shape B for a post the review never had: linked only when the send log has exactly one post with that number', () => {
    const status = tgStatusFixture();
    const t = buildTelegram({ summary: { quality_issues: [{ post_id: '11776', issue: '데이터 출처 누락', fix_status: 'prepared' }, { post_id: 999, issue: '기록 없음', fix_status: 'bogus' }] }, status, now: TG_NOW });
    expect(t.issues.origin).toBe('mixed');
    expect(view(t).slice(0, 2)).toEqual([
      ['https://t.me/blockschool/11776', '11776', ['데이터 출처 누락'], 'unknown', 'prepared', 'summary'],
      [null, '999', ['기록 없음'], 'unknown', 'unknown', 'summary']]);
  });
  it('mixed shapes in one list: A for #796, B for #795, both owner entries retired', () => {
    const summary = tgSummaryFixture();
    summary.quality_issues = [{ post_url: 'https://t.me/cblaboratory/796', findings: ['오분류'], certainty: 'confirmed', fix_status: 'prepared' }, { post_id: '795', issue: '말투 필터', fix_status: 'live' }, 'junk', { post_id: 'abc' }];
    const t = buildTelegram({ summary, now: TG_NOW });
    expect(t.issues.origin).toBe('summary');
    expect(view(t)).toEqual([
      ['https://t.me/cblaboratory/796', '796', ['오분류'], 'confirmed', 'prepared', 'summary'],
      ['https://t.me/cblaboratory/795', '795', ['말투 필터'], 'unknown', 'live', 'summary']]);
  });
  it('mixed with the fallback: B reports only #796, the owner entry for #795 stays', () => {
    const summary = tgSummaryFixture();
    summary.quality_issues = [{ post_id: 796, issue: '분류 수정', fix_status: 'testing' }];
    const t = buildTelegram({ summary, now: TG_NOW });
    expect(t.issues.origin).toBe('mixed');
    expect(t.issues.items.map((i) => [i.postNumber, i.origin, i.fix])).toEqual([['796', 'summary', 'testing'], ['795', 'review', 'not_applied']]);
  });
  it('a private chat never shows its number, in either shape', () => {
    const t = buildTelegram({ summary: { quality_issues: [{ post_id: 'https://t.me/c/9999999999/45278', issue: 'x', fix_status: 'live' }, { post_id: 45172, channel: FAKE_PRIVATE, issue: 'y' }] }, now: TG_NOW });
    expect(t.issues.items.filter((i) => i.origin === 'summary').map((i) => [i.postUrl, i.postNumber])).toEqual([[null, null], [null, null]]);
    expect(JSON.stringify(t.issues)).not.toMatch(NO_ID);
  });
});

describe('telegram adapter · planned hub_summary.telegram', () => {
  it('prefers summary fields over derivation', () => {
    const t = buildTelegram({ summary: tgSummaryFixture(), status: tgStatusFixture(), now: TG_NOW });
    expect(t.origin).toBe('summary');
    expect(t.asOf).toBe('2026-11-07T06:04:30.000Z');
    expect(t.policy).toBe('진짜 중요하고 흥미로운 소식만');
    expect(t.policyStatus).toBe('not_applied');
    expect(t.today).toMatchObject({ attempts: 4, success: 4, failure: 0 });
    expect(t.pending).toEqual({ value: 0, reason: null, source: 'tg_queue' });
    expect(t.recent).toHaveLength(4);
    expect(t.issues.origin).toBe('summary');
    expect(t.coverage).toBe('오늘 발송 전체 · 탈락 사유는 일부만 기록');
  });
  it('null sourcing keeps the bot reason; empty observed_rejections is not 탈락 0', () => {
    const t = buildTelegram({ summary: tgSummaryFixture(), now: TG_NOW });
    expect(t.sourcing.candidates).toEqual({ value: null, reason: '봇이 아직 후보·탈락 수를 남기지 않음' });
    expect(t.sourcing.passRate.value).toBeNull();
    expect(t.rejections.items).toEqual([]);
    expect(JSON.stringify(t.sourcing)).not.toMatch(/"value":0/);
  });
  it('pass rate: kept when sent (0–1), computed from candidates/rejected otherwise, rejected out of range', () => {
    const s = tgSummaryFixture();
    s.sourcing = { candidates: 40, rejected: 34, pass_rate: null };
    expect(buildTelegram({ summary: s, now: TG_NOW }).sourcing.passRate.value).toBeCloseTo(0.15);
    s.sourcing.pass_rate = 0.2;
    expect(buildTelegram({ summary: s, now: TG_NOW }).sourcing.passRate.value).toBe(0.2);
    s.sourcing.pass_rate = 15;
    expect(buildTelegram({ summary: s, now: TG_NOW }).sourcing.passRate.value).toBeCloseTo(0.15);
    s.sourcing = { candidates: 0, rejected: 0 };
    expect(buildTelegram({ summary: s, now: TG_NOW }).sourcing.passRate).toEqual({ value: null, reason: '후보가 없어 계산할 수 없음' });
  });
  it('drops private links and ids from summary rows; a public link must point at its own channel', () => {
    const s = tgSummaryFixture();
    s.recent[1].telegram_url = 'https://t.me/blockschool/796';
    const t = buildTelegram({ summary: s, now: TG_NOW });
    expect(JSON.stringify(t)).not.toMatch(NO_ID);
    expect(t.recent[0]).toMatchObject({ channel: { kind: 'private', label: '비공개 그룹' }, telegramUrl: null });
    expect(t.recent[1]!.telegramUrl).toBeNull();
    expect(t.recent[2]!.telegramUrl).toBe('https://t.me/cblaboratory/795');
  });
  it('maps fix statuses: 미적용 · 준비 · 테스트 · 운영반영, anything else unknown', () => {
    expect(['not_applied', 'prepared', 'testing', 'live', 'LIVE', 'ready', 'deployed', 'soon', 7, null].map(fixStatus)).toEqual(['not_applied', 'prepared', 'testing', 'live', 'live', 'prepared', 'live', 'unknown', 'unknown', 'unknown']);
    const s = tgSummaryFixture();
    s.quality_issues[0].fix_status = 'testing'; s.quality_issues[1].fix_status = 'live'; s.quality_issues[1].certainty = 'maybe';
    const items = buildTelegram({ summary: s, now: TG_NOW }).issues.items;
    expect(items.map((i) => [i.fix, i.certainty])).toEqual([['testing', 'suspected'], ['live', 'unknown']]);
  });
  it('observed rejections keep only named, positive counts', () => {
    const s = tgSummaryFixture();
    s.observed_rejections = [{ reason: '중복', count: 3 }, { reason: '', count: 2 }, { reason: '광고성', count: 0 }, { reason: '저품질', count: -1 }];
    expect(buildTelegram({ summary: s, now: TG_NOW }).rejections).toEqual({ items: [{ reason: '중복', count: 3 }], reason: null });
  });
  it('an {error} section falls back to tg_status', () => {
    const t = buildTelegram({ summary: { error: 'KeyError' }, status: tgStatusFixture(), now: TG_NOW });
    expect(t.origin).toBe('derived');
    expect(JSON.stringify(t)).not.toContain('KeyError');
  });
});

describe('telegram adapter · transport', () => {
  it('nothing at all: 확인 불가, empty lists, no zeros', () => {
    const t = buildTelegram({ status: null, statusError: '연결 실패', now: TG_NOW });
    expect(t).toMatchObject({ origin: 'none', reason: '텔레그램 상태를 불러오지 못함', asOf: null, enabled: null, today: { rows: [], attempts: null, success: null, failure: null } });
    expect(t.pending).toMatchObject({ value: null, reason: '확인 불가' });
  });
  it('reads GET /api/tg_status once per 30 s, caching failures too', async () => {
    let now = TG_NOW, fail = true;
    const fetchJson = vi.fn(async (url: string) => { expect(url).toBe(HUB_URLS.yappingTgStatus); if (fail) throw new Error('fetch failed'); return tgStatusFixture(); });
    const d = { fetchJson, now: () => now } as unknown as HubDeps;
    const first = await collectTelegram(d, Promise.resolve(undefined));
    expect(first.source).toMatchObject({ name: '/api/tg_status', ok: false });
    expect(first.telegram.origin).toBe('none');
    fail = false;
    await collectTelegram(d, undefined);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    now += 30_001;
    const third = await collectTelegram(d, undefined);
    expect(third.source.ok).toBe(true);
    expect(third.telegram.today.success).toBe(4);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });
  it('url guards', () => {
    expect(publicPostUrl('https://t.me/c/123456/7')).toBeNull();
    expect(publicPostUrl('http://t.me/cblaboratory/7')).toBeNull();
    expect(sourceUrl('javascript:alert(1)')).toBeNull();
    expect(sourceUrl('https://user:pw@x.com/a')).toBeNull();
    expect(sourceUrl('')).toBeNull();
    expect(sourceUrl('https://x.com/Muse/status/1')).toBe('https://x.com/Muse/status/1');
  });
});


it('passes tg_style flags and recent image_kind', () => {
  const status = {
    enabled: true,
    today_by_lane: { ai_news: { ok: 1, fail: 0 } },
    today_by_channel: { '@cblaboratory': ['ai_news'] },
    tg_style: { highlight_card: true, replace_hero: true },
    recent: [{ at: '2026-12-03T08:49:51+09:00', lane: 'ai_news', channel: '@cblaboratory', message_id: '1', ok: true, headline: '테스트', image_kind: 'highlight' }],
  };
  const t = buildTelegram({ status, now: Date.parse('2026-12-03T09:00:00+09:00') });
  expect(t.style).toEqual({ highlightCard: true, replaceHero: true });
  expect(t.recent[0]?.imageKind).toBe('highlight');
});

