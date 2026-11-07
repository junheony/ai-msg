import { describe, expect, it } from 'vitest';
import { buildXOwn, xServiceDay, xStage } from './yapping-xown';
import { summaryFixture } from '../../../tests/fixtures/yapping-hub-summary';
import { XOWN_NOW, xOwnFixture } from '../../../tests/fixtures/yapping-xown';

// The real summary was taken at 2026-11-07 00:11 KST: still the 11-06 posting day (03:00 reset).
const AT_SUMMARY = Date.parse('2026-11-06T15:14:00Z');
const values = (x: ReturnType<typeof buildXOwn>) => [x.today.posted, x.today.cap, x.today.prepared, x.today.failed, ...Object.values(x.metrics)];

describe('X own content · from what hub_summary carries today', () => {
  it('lane count and cap from actions, the plan from the last scheduler run; everything else 미수집', () => {
    const x = buildXOwn({ raw: summaryFixture(), now: AT_SUMMARY });
    expect(x.origin).toBe('derived');
    expect(x.today.posted).toEqual({ value: 0, reason: null });
    expect(x.today.cap).toEqual({ value: 2, reason: null });
    expect(x.plan?.day).toBe('2026-11-06');
    expect(x.plan?.slots.map((s) => [s.at, s.state, s.headline])).toEqual([
      ['2026-11-06T13:50:00.000Z', 'prepared', 'Inkling 2 Small, 에이전트 성능과 출력량 동반 상승'],
      ['2026-11-06T16:00:00.000Z', 'planned', null],
    ]);
    expect(x.today.prepared).toEqual({ value: 1, reason: null });
    expect(x.today.failed.value).toBeNull();
    for (const m of Object.values(x.metrics)) expect(m).toEqual({ value: null, reason: '영어 원글만 따로 집계한 값을 아직 받지 못함' });
    // Stage is never inferred from counts.
    expect(x.stage).toBeNull();
    expect(x.recent).toBeNull();
    expect(x.tests).toBeNull();
  });
  it('a plan for an earlier service day does not count as today’s prepared drafts', () => {
    const x = buildXOwn({ raw: summaryFixture(), now: Date.parse('2026-11-07T05:00:00Z') });
    expect(xServiceDay(Date.parse('2026-11-07T05:00:00Z'))).toBe('2026-11-07');
    expect(x.plan?.day).toBe('2026-11-06');
    expect(x.today.prepared).toEqual({ value: null, reason: '오늘 게시 계획이 아직 없음' });
  });
  it('skipped slots never show the bot’s internal reason', () => {
    const raw = summaryFixture();
    const job = raw.health.last_jobs.find((j: { job: string }) => j.job === 'lane_posts');
    job.summary_json.plan.slots = [
      { at: '2026-11-06T22:50:00+09:00', state: 'missed', draft_id: 108, note: 'llm: TimeoutError: upstream' },
      { at: '2026-11-07T01:00:00+09:00', state: 'done', draft_id: 109, note: 'Story headline', tweet_id: '2118900000000000001' },
      { at: '2026-11-07T02:00:00+09:00', state: 'weird' },
    ];
    const x = buildXOwn({ raw, now: AT_SUMMARY });
    expect(x.plan?.slots).toEqual([
      { at: '2026-11-06T13:50:00.000Z', state: 'skipped', headline: null, url: null },
      { at: '2026-11-06T16:00:00.000Z', state: 'posted', headline: 'Story headline', url: 'https://x.com/cblabx/status/2118900000000000001' },
    ]);
    expect(JSON.stringify(x)).not.toMatch(/llm|TimeoutError/);
  });
  it('missing actions and plan read 미수집, never 0', () => {
    const raw = summaryFixture(); raw.actions = { error: 'KeyError' }; raw.health = { error: 'x' };
    const x = buildXOwn({ raw, now: AT_SUMMARY });
    expect(values(x).every((v) => v.value === null && v.reason)).toBe(true);
    expect(x.plan).toBeNull();
  });
  it('no summary at all: every figure carries the summary’s reason', () => {
    const x = buildXOwn({ raw: null, reason: '야핑봇 요약 API 대기 중', now: AT_SUMMARY });
    expect(x.origin).toBe('none');
    expect(x.reason).toBe('야핑봇 요약 API 대기 중');
    expect(values(x).every((v) => v.value === null && v.reason === '야핑봇 요약 API 대기 중')).toBe(true);
    expect(JSON.stringify(x)).not.toMatch(/"value":0/);
  });
});

describe('X own content · planned hub_summary.x_own', () => {
  it('prefers x_own field by field: stage, counts, plan, metrics, recent, tests', () => {
    const raw = summaryFixture(); raw.x_own = xOwnFixture();
    const x = buildXOwn({ raw, now: XOWN_NOW });
    expect(x.origin).toBe('summary');
    expect(x.stage).toBe('testing');
    expect(x.stageNote).toBe('하루 2건 · 반응 확인 중');
    expect(x.today).toEqual({ posted: { value: 1, reason: null }, cap: { value: 2, reason: null }, prepared: { value: 1, reason: null }, failed: { value: 0, reason: null } });
    expect(x.plan?.slots.map((s) => s.state)).toEqual(['posted', 'prepared']);
    expect(x.metrics.impressions).toEqual({ value: 1840, reason: null });
    expect(x.metrics.replies.value).toBeNull();
    expect(x.recent?.[0]).toMatchObject({ url: 'https://x.com/cblabx/status/2118950000000000001', impressions: 1840 });
    expect(x.tests).toEqual([{ name: '영어 인용', stage: 'testing', note: '11월 8일 검토' }, { name: '영어 원글', stage: 'live', note: null }]);
  });
  it('x_own without a count keeps the existing lane count; an {error} x_own falls back entirely', () => {
    const raw = summaryFixture(); raw.x_own = { stage: 'prepared' };
    let x = buildXOwn({ raw, now: AT_SUMMARY });
    expect(x.stage).toBe('prepared');
    expect(x.today.cap).toEqual({ value: 2, reason: null });
    expect(x.plan?.slots).toHaveLength(2);
    raw.x_own = { error: 'boom' };
    x = buildXOwn({ raw, now: AT_SUMMARY });
    expect(x.origin).toBe('derived');
    expect(x.stage).toBeNull();
  });
  it('stage mapping: anything unknown is 확인 불가, not live', () => {
    expect(['off', 'prepared', 'ready', 'testing', 'live', 'on', 'enabled', 'LIVE ', 'shipping', 3].map(xStage)).toEqual(['off', 'prepared', 'prepared', 'testing', 'live', 'unknown', 'unknown', 'live', 'unknown', 'unknown']);
  });
  it('stage goes no further than 준비 unless the bot says so: posted slots, counts and tests never raise it', () => {
    const raw = summaryFixture(); raw.x_own = { today: { posted: 2 }, plan: { day: '2026-11-06', slots: [{ at: '2026-11-06T22:50:00+09:00', state: 'done', tweet_id: '1' }] }, tests: [{ name: '영어 인용', stage: 'live' }] };
    expect(buildXOwn({ raw, now: AT_SUMMARY }).stage).toBeNull();
    raw.x_own.stage = 'prepared';
    expect(buildXOwn({ raw, now: AT_SUMMARY }).stage).toBe('prepared');
    raw.x_own.stage = 'on';
    expect(buildXOwn({ raw, now: AT_SUMMARY }).stage).toBe('unknown');
    raw.x_own.stage = 'live';
    expect(buildXOwn({ raw, now: AT_SUMMARY }).stage).toBe('live');
  });
  it('a count x_own sends as null reads 미수집 and does not fall back to the lane count', () => {
    const raw = summaryFixture(); raw.x_own = { today: { posted: null, cap: null, prepared: null, failed: null } };
    const x = buildXOwn({ raw, now: AT_SUMMARY });
    expect([x.today.posted, x.today.cap, x.today.prepared, x.today.failed].every((v) => v.value === null && !!v.reason)).toBe(true);
    expect(JSON.stringify(x.today)).not.toMatch(/"value":0/);
  });
  it('Telegram data is never an input: a summary with only telegram figures leaves every X figure 미수집', () => {
    const raw = { telegram: { today: { by_channel_lane: [{ channel: '@cblaboratory', lane: 'hot', attempts: 4, success: 4, failure: 0 }] }, today_by_lane: { hot: { ok: 4, fail: 0 } }, recent: [{ at: '2026-11-06T22:50:00+09:00', ok: true }] } };
    const x = buildXOwn({ raw, now: AT_SUMMARY });
    expect(x.origin).toBe('derived');
    expect(values(x).every((v) => v.value === null)).toBe(true);
    expect([x.stage, x.plan, x.recent, x.tests]).toEqual([null, null, null, null]);
  });
});
