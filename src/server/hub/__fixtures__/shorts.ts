/** Shared by the server tests (shorts.test.ts) and the UI tests (ShortsFactoryHome.test.tsx): the same payload shape the collector ships. */
import { parseClaudePick, parseCodex, parseDf } from '../shorts';

/** 2026-11-01 20:00 KST, a Sunday: tomorrow is Monday 11-02 and the calendar starts Monday 10-26. */
export const NOW = Date.parse('2026-11-01T11:00:00Z');
export const HOME = '/Users/alice';
export const CH1 = 'UC3rtb2M3lZoKIkIZWR4saYQ'; export const CH2 = 'UC6OpOfe_e7tS665qqZgmc8g'; export const CH3 = 'UCWVedICiqdbRhLVt6avZmQQ';

export const STATUS = {
  schema: 1, generated_at: '2026-11-01T19:55:00+09:00', placeholder: false,
  routine: { last_run_at: '2026-11-01T19:50:00+09:00', status: 'ok', log_tail: ['[19:50:01] render ep-041 ok', '[19:54:00] wrote /Users/alice/renders/ep-041.mp4', '[19:54:50] upload queued'] },
  last_render: { file: '/Users/alice/renders/ep-041.mp4', at: '2026-11-01T19:54:00+09:00' },
  gate_failures: [{ gate: 'caption-length', at: '2026-11-01T18:30:00+09:00', detail: 'ep-040 caption 2.1s over' }],
  queue_depth: 3,
  scheduled: [
    { channel_id: CH1, video_id: 'ep-042', title: '내일 18시', publish_at: '2026-11-02T18:00:00+09:00' },
    { channel_id: CH2, video_id: 'ep-043', title: 'tomorrow 9am', publish_at: '2026-11-02T09:00:00+09:00' },
    { channel_id: CH1, video_id: 'ep-050', title: '다음 주', publish_at: '2026-11-05T18:00:00+09:00' },
  ],
  published: [{ channel_id: CH1, video_id: 'zCpK0B_jnnw', title: '오늘 올라간 것', published_at: '2026-11-01T18:00:00+09:00' }],
  notes: ['TikTok 계정 신청 대기'],
};
export const PLACEHOLDER = { schema: 1, generated_at: '2026-11-01T19:30:00+09:00', placeholder: true, routine: { last_run_at: null, status: 'unknown', log_tail: [] }, last_render: { file: null, at: null }, gate_failures: [], queue_depth: null, scheduled: [], published: [], notes: [] };
export const CHANNELS = {
  schema: 1, generated_at: '2026-11-01T19:40:00+09:00', collector: 'collect_youtube.py', planned_total: 20,
  channels: [
    { id: CH1, name: '궁금한 1분', lang: 'ko', publish_kst: '18:00', platforms: { youtube: { status: 'live', url: 'https://www.youtube.com/channel/' + CH1 }, tiktok: { status: 'none' }, instagram: { status: 'none' }, x: { status: 'none' }, other: { status: 'none' } },
      subscribers: null, total_views: null, video_count: 12, videos: [{ id: 'zCpK0B_jnnw', title: '최신', views: 545, url: 'https://www.youtube.com/shorts/zCpK0B_jnnw' }, { id: 'h1yhOEI46fg', title: '그 전', views: 2300 }],
      last_attempt_at: '2026-11-01T19:40:00+09:00', last_success_at: '2026-11-01T19:40:05+09:00', error: null },
    { id: CH2, name: 'Curious Minute', lang: 'en', publish_kst: '09:00', platforms: { youtube: { status: 'live' }, tiktok: { status: 'none' }, instagram: { status: 'none' }, x: { status: 'none' }, other: { status: 'none' } },
      subscribers: 1200, total_views: null, video_count: 9, videos: [{ id: 'lp8Vay4jaoo', title: 'kept', views: 1157 }],
      last_attempt_at: '2026-11-01T19:41:00+09:00', last_success_at: '2026-10-30T19:41:00+09:00', error: 'yt-dlp timeout after 60s (/Users/alice/.local/bin/yt-dlp)' },
    { id: CH3, name: '썰 한 스푼', publish_kst: '20:00', subscribers: null, total_views: null, videos: [], last_attempt_at: null, last_success_at: null, error: null },
    { name: 'no id, skipped' },
  ],
};
export const HISTORY = [
  JSON.stringify({ at: '2026-10-31T20:00:00+09:00', channel_id: CH1, source: 'collector', videos: [{ id: 'zCpK0B_jnnw', views: 300 }, { id: 'h1yhOEI46fg', views: 2100 }] }),
  JSON.stringify({ at: '2026-11-01T00:00:00+09:00', channel_id: CH1, source: 'collector', videos: [{ id: 'zCpK0B_jnnw', views: 400 }, { id: 'h1yhOEI46fg', views: 2200 }] }),
  JSON.stringify({ at: '2026-11-01T19:40:05+09:00', channel_id: CH1, source: 'collector', videos: [{ id: 'zCpK0B_jnnw', views: 545 }, { id: 'h1yhOEI46fg', views: 2300 }] }),
  JSON.stringify({ at: '2026-11-01T19:00:00+09:00', channel_id: CH1, source: 'user_reference', videos: [{ id: 'h1yhOEI46fg', views: 2163 }], mapping: 'live_lookup' }),
  JSON.stringify({ at: '2026-11-01T19:00:00+09:00', channel_id: null, source: 'user_reference', videos: [{ id: 'VFfjBXHu6Oo', views: 431 }], mapping: 'unmapped' }),
  '{"at":"2026-11-01T19:00:00+09:00","channel_id":"UC', // cut line
  JSON.stringify({ at: '2026-11-01T19:00:00+09:00', channel_id: CH2, source: 'somewhere-else', videos: [] }),
].join('\n');
export const PROBES_OK = { disk: parseDf('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/nvme1n1p2 1920641288 1648242724 174761600 91% /\n'), claude: parseClaudePick('claude-pick: 제외 a: 보호 계정\nclaude-pick: 후보 b: 주간 31% · 리셋 52h · 점수 0.41\nclaude-pick: 후보 c: 주간 70% · 리셋 12h · 점수 0.83 · stale\nb\nclaude-pick-exit=0\n'), codex: parseCodex('codex-cli 0.159.2\n') };
export const NO_PROBES = { disk: { usedPct: null, note: '측정 불가 · exec 없음' }, claude: { state: 'unknown' as const, summary: '확인 불가 · exec 없음', picked: null, accounts: [] }, codex: { available: null, version: null, note: '확인 불가 · exec 없음' } };
/** reference_ledger.json: statuses with an en dash and with a plain hyphen, one unknown status, one non-http url, one entry without a title (skipped). */
export const LEDGER = {
  schema: 1, generated_at: '2026-11-01T19:30:00+09:00',
  items: [
    { id: 'ref-hook-3s', title: '첫 3초 훅 공식', url: 'https://www.youtube.com/watch?v=hook3s', type: 'video', what_we_took: '첫 컷에 결론 자막 · 0.8초 컷 전환', status: '적용됨 – 운영 중', status_reason: null, evidence: 'a1b2c3d · render/hook.py · HOOK_FIRST=1', next_action: null, added_at: '2026-10-20', updated_at: '2026-10-28' },
    { id: 'ref-caption-tool', title: '자막 자동 정렬 도구', url: 'https://github.com/example/caps', type: 'tool', what_we_took: 'whisper 타임스탬프 → srt 정렬', status: '구현됨 - 꺼짐', status_reason: '한국어 정확도 미달', evidence: 'd4e5f6a · gates/caption.py · CAPTION_ALIGN=0', next_action: '한국어 샘플 50개로 재측정', added_at: '2026-10-25', updated_at: '2026-10-30' },
    { id: 'ref-thumb-post', title: '썸네일 A/B 글', url: 'ftp://not-a-web-link', type: 'post', what_we_took: '썸네일 2종 교차 테스트 아이디어', status: '문서만', status_reason: null, evidence: 'docs/thumbs.md', next_action: '쇼츠는 썸네일 노출이 적어 보류', added_at: '2026-10-25', updated_at: null },
    { id: 'ref-sub4sub', title: '맞구독 팁', url: null, type: 'tip', what_we_took: '없음', status: '검토 후 제외', status_reason: '정책 위반 위험', evidence: '—', next_action: null, added_at: '2026-10-25', updated_at: '2026-10-26' },
    { id: 'ref-music', title: '트렌드 음원 자동 매칭', url: 'https://example.com/music', type: 'video', what_we_took: '음원 트렌드 목록 참고', status: '미착수', status_reason: null, evidence: 'token=sk-EXAMPLE12345678 in notes', next_action: '음원 라이선스 확인', added_at: '2026-11-01', updated_at: null },
    { id: 'ref-odd', title: '상태 모를 항목', url: null, type: 'rumor', what_we_took: null, status: '검토중', status_reason: null, evidence: '/Users/alice/notes/odd.md', next_action: null, added_at: '2026-10-01', updated_at: null },
    { id: 'ref-untitled', url: null, type: 'tip', status: '미착수', added_at: '2026-10-02' },
  ],
};

/** status.json `distribution` block as golf-shorts scripts/dist.py writes it (trimmed). */
export const DIST = {
  platforms: [{ id: 'youtube', label: 'YouTube Shorts', status: 'active' }, { id: 'tiktok', label: 'TikTok', status: 'active', note: '수동 업로드' }, { id: 'instagram', label: 'Instagram Reels', status: 'planned' }, { id: '../evil', label: 'x' }],
  channels: [
    { id: 'gunggeum-1min', name: '궁금한 1분', lang: 'ko', youtube_channel_id: CH1, publish_kst: '18:00', cells: {
      youtube: { account_state: 'ready', handle: '@gunggeum_1min', url: 'https://www.youtube.com/@gunggeum_1min', blockers: [], counts: { queued: 1, scheduled: 1, posted: 1, failed: 0 }, views: null },
      tiktok: { account_state: 'name_pending', handle: '@maxmaxmax858', url: 'javascript:alert(1)', blockers: ['닉네임 변경 잠금 2026-11-08까지', 'token=abc123secret'], counts: { queued: 0, scheduled: 0, posted: 0, failed: 1 }, views: null },
      instagram: { account_state: 'bogus' } } },
  ],
  totals: { youtube: { queued: 1, scheduled: 1, posted: 1, failed: 0 }, tiktok: { failed: 1 } },
  shorts: [
    { id: 'tk-snow', channel: 'gunggeum-1min', title: '눈송이', batch: 'd1104', platforms: { youtube: { state: 'queued', at: '2026-11-08T18:00:00+09:00' } } },
    { id: 'tears', channel: 'gunggeum-1min', title: null, platforms: { youtube: { state: 'scheduled', video_id: 'zCpK0B_jnnw', url: 'https://youtube.com/shorts/zCpK0B_jnnw', at: '2026-11-03T18:00:00+09:00' }, tiktok: { state: 'failed', error: '429 rate limit' } } },
    { id: 'boil', channel: 'gunggeum-1min', title: '끓는 물', platforms: { youtube: { state: 'posted', derived: true, video_id: 'h1yhOEI46fg', at: '2026-10-31T18:00:00+09:00' } } },
    { channel: 'gunggeum-1min' },
  ],
  shorts_total: 3,
  blockers: [{ channel: '궁금한 1분', platform: 'tiktok', text: '닉네임 변경 잠금 2026-11-08까지' }, { channel: '궁금한 1분', platform: 'instagram', text: '계정 없음' }],
  updated_at: '2026-11-02T00:30:00+09:00',
};

/** status.json `crosspost_todo` (crosspost_todo/1) in the live 15-item shape: bot 6 · owner 7 · decision 2, plus a few rows the parser must drop. */
const xpItem = (group: 'bot' | 'owner' | 'decision', pattern: string, ch: [string, string] | null, o: Record<string, unknown> = {}) => ({
  id: ch ? `${pattern}:${ch[0]}` : pattern, group, pattern, title: o.title ?? pattern, channel_id: ch?.[0] ?? null, channel: ch?.[1] ?? null,
  platform: group === 'owner' ? (pattern === 'archi-thumb-verify' ? 'youtube' : 'instagram') : 'tiktok', how: null, youtube_url: null, blocked_until: null, attempts: 0, last_error: null, done: false,
  actions: [{ id: group === 'bot' ? 'retry' : group === 'owner' ? 'done' : 'decide', label: '-' }], merge_key: pattern, options: null, ...o,
});
const KR: [string, string, string][] = [['gunggeum-1min', '궁금한 1분', '@gunggeum_1min'], ['sseol', '썰 한 스푼', '@sseol_hanspoon'], ['dongmul-sajeon', '동물 의외사전', '@dongmul.sajeon'], ['yeoksa-banjeon', '역사 반전', '@yeoksa.banjeon'], ['alba-theater', '알바 반전극장', '@alba.bbanjeon'], ['junggo-sseol', '중고거래 썰방', '@junggosseol77']];
const yt = (h: string) => `https://www.youtube.com/${h}`;
const LOCK = '2026-11-08T00:00:00+09:00';
export const CROSSPOST = {
  schema: 'crosspost_todo/1', updated_at: '2026-11-01T19:39:44+09:00',
  counts: { bot: 99, owner: 7, decision: 2, total: 15 }, // the file's own counts are not trusted
  bot: [
    xpItem('bot', 'tiktok-name-save', ['gunggeum-1min', '궁금한 1분'], { title: '틱톡 이름·소개 저장 재시도', youtube_url: yt('@gunggeum_1min'), attempts: 2, last_error: 'Traceback (most recent call last): File "/home/alice/x.py" token=sk-EXAMPLE12345678' }),
    xpItem('bot', 'tiktok-name-save', ['yeoksa-banjeon', '역사 반전'], { title: '틱톡 이름·소개 저장 재시도', last_error: 'locked until 2026-11-08T00:00:00+09:00' }),
    ...KR.filter(([id]) => ['gunggeum-1min', 'sseol', 'dongmul-sajeon', 'yeoksa-banjeon'].includes(id)).map(([id, name]) => xpItem('bot', 'tiktok-name-lock', [id, name], { title: '틱톡 닉네임 변경 잠금 대기', blocked_until: LOCK })),
    { id: 'bad id with spaces', group: 'bot', title: 'x', actions: [] },
    xpItem('bot', 'tiktok-name-save', ['sseol', '썰 한 스푼'], { done: true }),
  ],
  owner: [
    ...KR.map(([id, name, h]) => xpItem('owner', 'ig-youtube-link', [id, name], { title: '인스타에 유튜브 링크 넣기', how: `인스타 앱 > 프로필 편집 > 링크 추가 > ${yt(h)}`, youtube_url: yt(h) })),
    xpItem('owner', 'archi-thumb-verify', ['archi-ddeudeo', '건축 뜯어보기'], { title: '유튜브 휴대폰 인증', how: '휴대폰으로 YouTube Studio 로그인 > 설정 > 채널 > 기능 사용 자격요건 > 휴대폰 인증 > https://www.youtube.com/@archi.ddeudeo 맞춤 썸네일 확인', youtube_url: 'https://www.youtube.com/@archi.ddeudeo' }),
    xpItem('bot', 'misfiled', ['x', 'y']), // group says bot inside the owner list: dropped
  ],
  decision: [
    xpItem('decision', 'en-google-account', null, { title: 'EN 채널 틱톡·인스타용 구글 계정 결정', platform: 'tiktok/instagram', channel: 'Curious Minute · Animal Oddities · History Flipped', options: ['새 계정 만들기', '보류'], channel_ids: ['curious-minute', 'animal-oddities', 'history-flipped'], channels: ['Curious Minute', 'Animal Oddities', 'History Flipped'], choice: null, decided_at: null, deferred: false }),
    xpItem('decision', 'x-fb-accounts', null, { title: 'X·페이스북 계정 개설 여부 결정', platform: 'x/facebook', options: ['개설 진행', '보류'], channels: ['궁금한 1분', 'Curious Minute', '썰 한 스푼', '동물 의외사전', 'Animal Oddities', '역사 반전', 'History Flipped', '알바 반전극장', '중고거래 썰방', '건축 뜯어보기'], choice: '보류', decided_at: '2026-11-01T18:30:00+09:00', deferred: true }),
  ],
  cards: [
    { merge_key: 'tiktok-name-save', group: 'bot', title: '틱톡 이름 저장 재시도', summary: '2개 채널', item_ids: ['tiktok-name-save:gunggeum-1min', 'tiktok-name-save:yeoksa-banjeon', 'tiktok-name-save:sseol'] },
    { merge_key: 'tiktok-name-lock', group: 'bot', title: '틱톡 닉네임 잠금', summary: '4개 채널', item_ids: ['tiktok-name-lock:gunggeum-1min', 'tiktok-name-lock:sseol', 'tiktok-name-lock:dongmul-sajeon', 'tiktok-name-lock:yeoksa-banjeon'] },
    { merge_key: 'ig-youtube-link', group: 'owner', title: '인스타 유튜브 링크', summary: '6개 채널', item_ids: KR.map(([id]) => `ig-youtube-link:${id}`) },
    // archi-thumb-verify has no card: it gets one of its own
    { merge_key: 'en-google-account', group: 'decision', title: 'EN 채널 구글 계정', summary: '3개 채널', item_ids: ['en-google-account'] },
    { merge_key: 'x-fb-accounts', group: 'decision', title: 'X·페이스북 계정', summary: '10개 채널', item_ids: ['x-fb-accounts', 'unknown-id'] },
  ],
  decisions: {},
};
/** The curated blocker rows the todo already covers, plus one it does not. */
export const XP_BLOCKERS = [
  { id: 'archi-thumb-verify', text: '건축 뜯어보기 맞춤 썸네일: YouTube 휴대폰 인증 필요', owner: 'user', since: '2026-10-30' },
  { id: 'ig-youtube-link', text: '인스타 6개 계정 프로필에 YouTube 링크 추가', owner: 'user', since: '2026-10-30' },
  { id: 'tiktok-name-lock', text: 'TikTok 닉네임 변경 잠금 2026-11-08까지', owner: 'wait', since: '2026-10-30' },
  { id: 'music-license', text: '음원 라이선스 확인 필요', owner: 'user', since: '2026-10-30' },
];
