/**
 * Planned hub_summary.x_own for the @cblabx tab; tests and opt-in previews only, never a live fallback.
 * Made-up figures and post ids: the bot does not send this section yet.
 */
export const XOWN_NOW = Date.parse('2026-11-07T15:30:00Z');

export const xOwnFixture = (): Record<string, any> => ({
  as_of: '2026-11-08T00:29:00+09:00',
  language: 'en',
  stage: 'testing',
  stage_note: '하루 2건 · 반응 확인 중',
  today: { posted: 1, cap: 2, prepared: 1, failed: 0 },
  plan: {
    day: '2026-11-07',
    slots: [
      { at: '2026-11-07T22:44:00+09:00', state: 'posted', headline: 'Agent benchmarks should report output length', tweet_id: '2118950000000000001' },
      { at: '2026-11-08T00:58:00+09:00', state: 'prepared', headline: 'Why exchange proof-of-reserves still needs liabilities' },
    ],
  },
  metrics: { impressions: 1840, likes: 12, replies: null, reposts: 1 },
  recent: [{ tweet_id: '2118950000000000001', at: '2026-11-07T22:44:00+09:00', text: 'Agent benchmarks should report output length, not just scores.', impressions: 1840, likes: 12 }],
  tests: [{ name: '영어 인용', stage: 'testing', note: '11월 8일 검토' }, { name: '영어 원글', stage: 'live' }],
});
