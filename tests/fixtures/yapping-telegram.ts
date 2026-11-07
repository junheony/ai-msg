/**
 * Telegram fixtures for the @cblabx tab; tests and opt-in previews only, never a live fallback.
 * `tgStatusFixture` is the real /api/tg_status shape of 2026-11-07 15:05 KST (4 sends today, none failed) with the
 * private group's chat id replaced by a made-up one. `tgSummaryFixture` is the planned hub_summary.telegram for the same
 * moment: queue 0, candidates/rejections not recorded, both reviewed quality issues not applied yet.
 */
export const TG_NOW = Date.parse('2026-11-07T06:05:00Z');
export const FAKE_PRIVATE = '-1009999999999#12345';

const send = (at: string, lane: string, channel: string, message_id: string, url: string, headline = '', ok = true, via = 'photo') => ({ at, lane, channel, message_id, ok, via, url, headline, error: ok ? null : 'Bad Request: chat not found' });

export const tgStatusFixture = (): Record<string, any> => ({
  enabled: true,
  today_by_channel: { '@blockschool': ['data'], '@cblaboratory': ['storyline', 'hot'], [FAKE_PRIVATE]: ['hot'] },
  today_by_lane: { data: { ok: 1, fail: 0 }, storyline: { ok: 1, fail: 0 }, hot: { ok: 2, fail: 0 } },
  recent: [
    send('2026-11-07T14:42:53+09:00', 'hot', FAKE_PRIVATE, '45278', 'https://x.com/thsottiaux/status/2118938956301779171'),
    send('2026-11-07T14:42:52+09:00', 'hot', '@cblaboratory', '796', 'https://x.com/thsottiaux/status/2118938956301779171'),
    send('2026-11-07T12:01:04+09:00', 'storyline', '@cblaboratory', '795', 'https://x.com/Muse/status/2118411960337289583', 'Introducing Voice. Talk to your Muse and Muse talks back, so you can go from “what should I cook?” t'),
    send('2026-11-07T12:01:03+09:00', 'data', '@blockschool', '11776', 'https://x.com/cryptoquant_com/status/2118658850614292732'),
    send('2026-11-06T16:00:20+09:00', 'storyline', '@cblaboratory', '794', 'https://x.com/thinkymachines/status/2118489527362912566', 'Introducing Inkling 2 Small. Scoring 31 on the AA Intelligence Index, it\'s a big jump over its prede', true, 'text'),
    send('2026-11-06T12:25:16+09:00', 'weekly', '@blockschool', '11769', '', '온체인·해킹·매크로 위클리', true, 'text'),
    send('2026-11-06T08:28:25+09:00', 'breaking', FAKE_PRIVATE, '45173', 'https://x.com/WuBlockchain/status/2118464261232230434'),
    send('2026-11-06T08:28:24+09:00', 'breaking', '@blockschool', '11768', 'https://x.com/WuBlockchain/status/2118464261232230434'),
    send('2026-11-06T07:22:26+09:00', 'breaking', FAKE_PRIVATE, '45172', 'https://x.com/cursor_ai/status/2118458629091426304'),
    send('2026-11-06T07:22:25+09:00', 'breaking', '@cblaboratory', '793', 'https://x.com/cursor_ai/status/2118458629091426304'),
  ],
  binance_ann: { last_run: { started: '2026-11-07T15:03:01+09:00', ok: 1, summary: "{'ok': True, 'new': 0}" }, posted_today: 0, recent: [] },
});

export const tgSummaryFixture = (): Record<string, any> => ({
  as_of: '2026-11-07T15:04:30+09:00',
  timezone: 'Asia/Seoul',
  policy: '진짜 중요하고 흥미로운 소식만',
  policy_enforcement_status: 'not_applied',
  today: {
    by_channel_lane: [
      { channel: '@cblaboratory', lane: 'hot', attempts: 1, success: 1, failure: 0, last_success_at: '2026-11-07T14:42:52+09:00', last_failure_at: null },
      { channel: '@cblaboratory', lane: 'storyline', attempts: 1, success: 1, failure: 0, last_success_at: '2026-11-07T12:01:04+09:00', last_failure_at: null },
      { channel: '@blockschool', lane: 'data', attempts: 1, success: 1, failure: 0, last_success_at: '2026-11-07T12:01:03+09:00', last_failure_at: null },
      { channel: FAKE_PRIVATE, lane: 'hot', attempts: 1, success: 1, failure: 0, last_success_at: '2026-11-07T14:42:53+09:00', last_failure_at: null },
    ],
  },
  pending: { count: 0, source: 'tg_queue' },
  sourcing: { candidates: null, rejected: null, pass_rate: null, unavailable_reason: '봇이 아직 후보·탈락 수를 남기지 않음' },
  observed_rejections: [],
  recent: [
    { at: '2026-11-07T14:42:53+09:00', channel: FAKE_PRIVATE, lane: 'hot', ok: true, telegram_url: 'https://t.me/c/9999999999/45278', source_url: 'https://x.com/thsottiaux/status/2118938956301779171' },
    { at: '2026-11-07T14:42:52+09:00', channel: '@cblaboratory', lane: 'hot', ok: true, telegram_url: 'https://t.me/cblaboratory/796', source_url: 'https://x.com/thsottiaux/status/2118938956301779171' },
    { at: '2026-11-07T12:01:04+09:00', channel: '@cblaboratory', lane: 'storyline', ok: true, telegram_url: 'https://t.me/cblaboratory/795', source_url: 'https://x.com/Muse/status/2118411960337289583', headline: 'Introducing Voice. Talk to your Muse and Muse talks back' },
    { at: '2026-11-07T12:01:03+09:00', channel: '@blockschool', lane: 'data', ok: true, telegram_url: 'https://t.me/blockschool/11776', source_url: 'https://x.com/cryptoquant_com/status/2118658850614292732' },
  ],
  quality_issues: [
    { post_url: 'https://t.me/cblaboratory/795', lane: 'storyline', certainty: 'suspected', fix_status: 'not_applied', findings: ['사진이 본문과 맞는지 확인하지 않음 · 이미지 출처와 유입 경로가 아직 확정되지 않음', '‘~임’ ‘~함’ 말투를 걸러내지 않음'] },
    { post_url: 'https://t.me/cblaboratory/796', lane: 'hot', certainty: 'confirmed', fix_status: 'not_applied', findings: ['게임 농담을 OpenAI 중요 업데이트로 잘못 분류함'] },
  ],
  coverage: '오늘 발송 전체 · 탈락 사유는 일부만 기록',
});
