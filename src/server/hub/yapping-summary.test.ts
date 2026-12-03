import { describe, expect, it, vi } from 'vitest';
import { collectSummary, parseSummary } from './yapping-summary';
import { HUB_TIMEOUTS, HUB_URLS, type HubDeps } from './shared';
import { summaryFixture, SUMMARY_NOW } from '../../../tests/fixtures/yapping-hub-summary';

function deps(answer: () => Promise<unknown>) {
  let now = SUMMARY_NOW;
  const fetchJson = vi.fn(async (_url: string, _timeout: number) => answer());
  const d = { fetchJson, now: () => now } as unknown as HubDeps;
  return { d, fetchJson, advance: (ms: number) => { now += ms; } };
}

describe('hub_summary parse', () => {
  it('reads every section of the real fixture into owner-facing shapes', () => {
    const raw = summaryFixture();
    const { summary, rising } = parseSummary(raw);
    expect(summary.reason).toBeNull();
    expect(summary.generatedAt).toBe(new Date(raw.generated_at).toISOString());
    if (!summary.replies.ok || !summary.posts.ok || !summary.actions.ok || !summary.sourcing.ok || !summary.health.ok) throw Error('section missing');
    const r = raw.replies;
    expect(summary.replies.data).toMatchObject({ doneToday: r.done_today, dailyCap: r.daily_cap, gateOpen: r.gate_open, withViews: r.today_count_withviews, avgImpressions: r.avg_impressions, maxImpressions: r.max_impressions });
    expect(summary.replies.data.top[0]).toEqual({ url: `https://x.com/cblabx/status/${r.top[0].tweet_id}`, text: r.top[0].text, impressions: r.top[0].impressions, likes: r.top[0].likes, at: new Date(r.top[0].at).toISOString() });
    const posts = summary.posts.data, b = raw.posts.breaking, q = raw.posts.qt;
    expect(posts.breaking).toMatchObject({ enabled: b.enabled, today: b.today, cap: b.cap, covered: b.covered_24h.length, lastAt: new Date(b.last_at).toISOString() });
    expect(posts.breaking!.picks[0]).toEqual({ topic: b.last_top[0].key, score: b.last_top[0].score, authors: b.last_top[0].authors, official: b.last_top[0].official, verified: b.last_top[0].verified, url: b.last_top[0].quote });
    const states = (q.slots as { state: string }[]).map((s) => s.state);
    expect(posts.qt).toMatchObject({ done: states.filter((s) => s === 'done').length, dropped: states.filter((s) => s === 'dropped').length, pending: states.filter((s) => s === 'pending' || s === 'leased').length, postedToday: q.posted_today, due: q.due });
    expect(posts.qt!.slots.map((s) => s.at)).toEqual([...posts.qt!.slots.map((s) => s.at)].sort());
    expect(JSON.stringify(posts)).not.toMatch(/item_id|draft_id|itemId|draftId/);
    expect(posts.originalsToday).toBe(raw.posts.today_original_count);
    expect(posts.top).toHaveLength(3);
    expect(summary.actions.data.counts.find((c) => c.kind === 'like')).toEqual({ kind: 'like', today: raw.actions.today.like, cap: raw.actions.caps.like });
    expect(summary.actions.data).toMatchObject({ inWindow: raw.actions.in_window, enabled: raw.actions.enabled });
    const lb = raw.sourcing.last_batch;
    expect(summary.sourcing.data).toEqual({ lastBatch: { candidates: lb.candidates, eligible: lb.eligible, newCards: lb.new_cards, posts: lb.posts, breakingPicked: lb.breaking_picked, at: new Date(lb.at).toISOString(), ageMin: lb.age_min, stale: lb.stale, ok: lb.ok }, reportsPending: raw.sourcing.data_reports_pending, reportsTotal: raw.sourcing.data_reports_total });
    const h = summary.health.data;
    expect(h).toMatchObject({ llm: raw.health.llm, lastPostAt: new Date(raw.health.last_post_at).toISOString(), beacon: { auto: raw.health.ext_beacon.auto === '1', at: new Date(raw.health.ext_beacon.at).toISOString() } });
    expect(JSON.stringify(h)).not.toContain(raw.health.ext_beacon.ver);
    expect(h.jobs).toHaveLength(Math.min(30, raw.health.last_jobs.length));
    expect(h.jobs.find((j) => j.name === 'startup:following_refresh')).toMatchObject({ ok: true, summary: '건너뜀 유료 X API 읽기 꺼짐' });
    // No Python dict dump, path or link ever reaches the page.
    expect(h.jobs.every((j) => !/[{}'/]|https?:/.test(j.summary))).toBe(true);
    expect(JSON.stringify(summary)).not.toMatch(/\/home\/|note/);
    expect(rising?.items).toHaveLength(Math.min(10, raw.rising.items.length));
    expect(rising?.items[0]).toMatchObject({ rank: 1, author: raw.rising.items[0].author, topic: raw.rising.items[0].topic, velocityVph: raw.rising.items[0].velocity_vph, ageH: raw.rising.items[0].age_h });
  });
  it('v2 fields: posting caps, reply text/time, next 인용 slot, parsed job summaries, batch freshness', () => {
    const raw = summaryFixture();
    const { summary } = parseSummary(raw);
    if (!summary.replies.ok || !summary.posts.ok || !summary.sourcing.ok || !summary.health.ok) throw Error('section missing');
    const c = raw.posts.caps;
    expect(summary.posts.data.caps).toEqual({ enabled: c.enabled, breakingPerDay: c.max_per_day, totalPerDay: c.total_max_per_day, reportPerDay: c.report_max_per_day, minGapMin: c.min_gap_min, window: { start: c.window_kst[0], end: c.window_kst[1] } });
    expect(summary.replies.data.top.map((t) => t.text === '')).toContain(true);
    expect(summary.replies.data.top.every((t) => t.at !== null)).toBe(true);
    expect(raw.posts.qt.next_at).toBeNull();
    expect(summary.posts.data.qt!.nextAt).toBeNull();
    const jobs = summary.health.data.jobs;
    expect(jobs.find((j) => j.name === 'startup:inbox_targets')?.summary).toBe('계정 80 · 검색 17');
    // A cut-off repr with summary_json null still reads its leading facts.
    expect(raw.health.last_jobs.find((j: { job: string }) => j.job === 'tg_storyline').summary_json).toBeNull();
    expect(jobs.find((j) => j.name === 'tg_storyline')?.summary).toMatch(/^글 4,431 · 주제 313/);
    expect(summary.sourcing.data.lastBatch).toMatchObject({ ageMin: raw.sourcing.last_batch.age_min, stale: false, ok: true });
  });
  it('v2: summary_json wins over the text; bad caps and odd shapes degrade to null, not zero', () => {
    const raw = summaryFixture();
    raw.health.last_jobs[0].summary = 'garbage {';
    raw.health.last_jobs[0].summary_json = { usernames: 3, file: '/home/max/secret.json' };
    raw.posts.caps = { max_per_day: 'five', window_kst: ['8 am', 'late'], min_gap_min: -1 };
    raw.posts.qt.next_at = '2026-11-07T01:00:00+09:00';
    raw.replies.top[0].at = 'yesterday';
    raw.sourcing.last_batch = { candidates: 1, at: raw.sourcing.last_batch.at };
    const { summary } = parseSummary(raw);
    if (!summary.replies.ok || !summary.posts.ok || !summary.sourcing.ok || !summary.health.ok) throw Error('section missing');
    expect(summary.health.data.jobs.find((j) => j.name === 'startup:inbox_targets')?.summary).toBe('계정 3');
    expect(summary.posts.data.caps).toEqual({ enabled: null, breakingPerDay: null, totalPerDay: null, reportPerDay: null, minGapMin: null, window: null });
    expect(summary.posts.data.qt!.nextAt).toBe('2026-11-06T16:00:00.000Z');
    expect(summary.replies.data.top[0]!.at).toBeNull();
    expect(summary.sourcing.data.lastBatch).toMatchObject({ ageMin: null, stale: null, ok: null });
    expect(JSON.stringify(summary)).not.toContain('secret');
  });
  it('v2: an older bot without the new fields still parses (caps null, no times)', () => {
    const raw = summaryFixture();
    delete raw.posts.caps;
    for (const t of raw.replies.top) delete t.at;
    for (const j of raw.health.last_jobs) delete j.summary_json;
    for (const k of ['age_min', 'stale', 'ok']) delete raw.sourcing.last_batch[k];
    const { summary } = parseSummary(raw);
    if (!summary.posts.ok || !summary.health.ok || !summary.replies.ok) throw Error('section missing');
    expect(summary.posts.data.caps).toBeNull();
    expect(summary.replies.data.top[0]!.at).toBeNull();
    expect(summary.health.data.jobs.find((j) => j.name === 'startup:inbox_targets')?.summary).toBe('계정 80 · 검색 17');
  });
  it('a section-level {error} becomes a Korean missing note; the other sections stay', () => {
    const raw = summaryFixture(); raw.sourcing = { error: "KeyError('last_batch') at /home/max/yapping-bot/app/main.py" }; delete raw.actions;
    const { summary } = parseSummary(raw);
    expect(summary.sourcing).toEqual({ ok: false, reason: '데이터 없음 · SNS 성과이 이 항목을 계산하지 못함' });
    expect(summary.actions).toMatchObject({ ok: false, reason: expect.stringContaining('아직 연결 안 됨') });
    expect(summary.replies.ok).toBe(true);
    expect(JSON.stringify(summary)).not.toMatch(/KeyError|\/home\//);
  });
  it('missing numbers stay null, never zero; a missing last_batch is no batch at all', () => {
    const raw = summaryFixture(); delete raw.replies.done_today; raw.actions.today = {}; delete raw.sourcing.last_batch; raw.replies.top[0].tweet_id = 'javascript:alert(1)';
    const { summary } = parseSummary(raw);
    if (!summary.replies.ok || !summary.actions.ok || !summary.sourcing.ok) throw Error('section missing');
    expect(summary.replies.data.doneToday).toBeNull();
    expect(summary.replies.data.top[0]!.url).toBeNull();
    expect(summary.actions.data.counts.every((c) => c.today === null)).toBe(true);
    expect(summary.sourcing.data.lastBatch).toBeNull();
    expect(JSON.stringify(summary)).not.toContain('javascript:');
  });
  it('a malformed Rising list is dropped (the /api/rising feed takes over) without failing the summary', () => {
    const raw = summaryFixture(); raw.rising.items[0].url = 'https://evil.example/x';
    const { summary, rising } = parseSummary(raw);
    expect(rising).toBeNull();
    expect(summary.replies.ok).toBe(true);
  });
  it('rejects a body that is not a summary at all', () => {
    expect(() => parseSummary({ detail: 'Not Found' })).toThrow('응답 형식 오류');
    expect(() => parseSummary([])).toThrow('응답 형식 오류');
  });
});

describe('hub_summary collector', () => {
  it('404 → every section says the API is pending; cached 20 s so it is not re-asked each refresh', async () => {
    const { d, fetchJson, advance } = deps(async () => { throw new Error('HTTP 404'); });
    const r = await collectSummary(d);
    expect(fetchJson).toHaveBeenCalledWith(HUB_URLS.yappingHubSummary, HUB_TIMEOUTS.yappingSummary);
    expect(r.source).toMatchObject({ name: '/api/hub_summary', ok: false, error: 'SNS 성과 요약 API 대기 중 · HTTP 404' });
    expect(r.summary.reason).toBe('SNS 성과 요약 API 대기 중');
    expect(r.summary.replies).toEqual({ ok: false, reason: 'SNS 성과 요약 API 대기 중' });
    expect(r.rising).toBeNull();
    await collectSummary(d); expect(fetchJson).toHaveBeenCalledTimes(1);
    advance(21_000); await collectSummary(d); expect(fetchJson).toHaveBeenCalledTimes(2);
  });
  it('timeout and garbage read as slow / unreadable, not as zeros', async () => {
    const slow = await collectSummary(deps(async () => { throw new DOMException('x', 'TimeoutError'); }).d);
    expect(slow.summary.reason).toBe('SNS 성과 요약 API 응답 느림');
    const junk = await collectSummary(deps(async () => 'oops').d);
    expect(junk.summary.reason).toBe('요약 응답을 읽을 수 없음');
  });
  it('happy path from the fixture', async () => {
    const r = await collectSummary(deps(async () => summaryFixture()).d);
    expect(r.source).toMatchObject({ name: '/api/hub_summary', ok: true });
    expect(r.summary.posts.ok && r.summary.health.ok).toBe(true);
  });
});


it('uses daily_soft_cap as dailyCap and keeps the daytime effective cap', () => {
  const raw = summaryFixture();
  raw.replies.daily_cap = 22;
  raw.replies.daily_soft_cap = 35;
  raw.replies.effective_cap = 22;
  raw.replies.night_reserve = 13;
  const { summary } = parseSummary(raw);
  if (!summary.replies.ok) throw new Error('replies');
  expect(summary.replies.data).toMatchObject({ dailyCap: 35, dailySoftCap: 35, effectiveCap: 22, nightReserve: 13 });
});


it('keeps action kind through secret scrubbing (the field name kind is not a secret)', async () => {
  const { stripSecrets } = await import('./shared');
  const { parseSummary } = await import('./yapping-summary');
  const raw = summaryFixture();
  const parsed = parseSummary(raw);
  if (!parsed.summary.actions.ok) throw new Error('actions');
  const cleaned = stripSecrets(parsed.summary.actions.data) as typeof parsed.summary.actions.data;
  expect(cleaned.counts.every((c) => c.kind && ['follow', 'unfollow', 'like', 'repost', 'post'].includes(c.kind))).toBe(true);
  expect(cleaned.counts.find((c) => c.kind === 'like')).toMatchObject({ kind: 'like', cap: raw.actions.caps.like });
});

