import { describe, expect, it } from 'vitest';
import { buildCalendar, buildShortsView, collectShorts, kstTomorrow, ledgerStatusOf, normalizeLedgerStatusLabel, parseChannels, parseClaudePick, parseCodex, parseDf, parseDistribution, parseHistory, parseLedger, parseStatus, redact, parseBlockers, parseCrosspostTodo, crosspostErrorKo, parseFactoryBlockers, parseViewsPlan, parseTrendRefs, parseUploadFlow, thumbPath, plainKo, trendErrorKo, SF_LIMITS } from './shorts';
import { stripSecrets, type HubDeps } from './shared';
import { CH1, CH2, CH3, CHANNELS, CROSSPOST, DIST, FACTORY, FACTORY_FAILED, TREND_FAILED, TREND_OK, HISTORY, HOME, LEDGER, NOW, NO_PROBES, PLACEHOLDER, PROBES_OK, STATUS, XP_BLOCKERS } from './__fixtures__/shorts';

const j = (v: unknown): string => JSON.stringify(v);
const view = (o: { status?: unknown; channels?: unknown; history?: string | null; probes?: typeof PROBES_OK | typeof NO_PROBES; now?: number } = {}) =>
  buildShortsView({ status: o.status === undefined ? null : typeof o.status === 'string' ? o.status : j(o.status), channels: o.channels === undefined ? null : typeof o.channels === 'string' ? o.channels : j(o.channels), history: o.history ?? null, probes: o.probes ?? PROBES_OK, probeNote: null }, o.now ?? NOW);
const texts = (v: { alerts: { text: string }[] }): string[] => v.alerts.map((a) => a.text);
const kpiOf = (v: { kpis: { label: string; value: string; unit?: string; status?: string; hint?: string }[] }, label: string) => v.kpis.find((k) => k.label === label)!;

describe('Shorts 공장 · files', () => {
  it('with nothing on disk says so everywhere: unknown state, no counts, no healthy tile, and no per-channel tomorrow alerts', () => {
    const v = view({ probes: NO_PROBES });
    expect(v.state).toBe('unknown');
    expect(v.files.status).toMatchObject({ state: 'missing', note: '파일 없음' });
    expect(v.files.channels.state).toBe('missing');
    expect(v.files.history).toMatchObject({ state: 'missing', rows: 0 });
    expect(v.channels).toEqual([]);
    expect(v.liveCount).toBe(0);
    expect(kpiOf(v, '개설 채널')).toMatchObject({ value: '—', unit: '/20', status: 'warn' });
    expect(kpiOf(v, '구독자 합').value).toBe('미공개');
    expect(kpiOf(v, '루틴')).toMatchObject({ value: '미보고', status: 'warn' });
    expect(kpiOf(v, '대기열')).toMatchObject({ value: '미보고', status: 'warn' });
    expect(kpiOf(v, '디스크 /')).toMatchObject({ value: '측정 불가', status: 'warn' });
    expect(kpiOf(v, 'Claude')).toMatchObject({ value: '확인 불가', status: 'warn' });
    expect(kpiOf(v, 'Codex')).toMatchObject({ value: '확인 불가', status: 'warn' });
    expect(v.kpis.every((k) => k.status !== 'ok')).toBe(true);
    expect(texts(v)).toEqual(expect.arrayContaining(['status.json 없음', 'channels.json 없음', '디스크 사용률 측정 불가 · exec 없음', 'Claude 확인 불가 · exec 없음', 'Codex 확인 불가 · exec 없음']));
    expect(texts(v).some((t) => t.includes('예약'))).toBe(false);
    expect(v.calendar.unavailable).toBe('status.json 없음');
    expect(v.calendar.days).toHaveLength(14);
    expect(v.calendar.days[0]).toMatchObject({ date: '2026-10-26', dow: '월' });
    expect(v.calendar.days.find((d) => d.today)?.date).toBe('2026-11-01');
    expect(v.calendar.days.find((d) => d.tomorrow)?.date).toBe('2026-11-02');
    expect(v.decision).toBe('루틴이 status.json 을 쓰게 한다');
  });
  it('the bootstrap placeholder is never healthy: 미보고 routine, one 확인 불가 alert for tomorrow (not one per channel)', () => {
    const v = view({ status: PLACEHOLDER, channels: CHANNELS });
    expect(v.files.status).toMatchObject({ state: 'placeholder', note: '자리표시자 · 루틴이 아직 쓰지 않음' });
    expect(v.state).toBe('warn');
    expect(texts(v)).toContain('루틴 상태 미보고 · status.json 자리표시자');
    expect(texts(v)).toContain('내일(11-02) 예약 확인 불가 · 자리표시자 · 예약 정보 없음');
    expect(texts(v).filter((t) => t.includes('예약'))).toHaveLength(1);
    expect(v.calendar.unavailable).toBe('자리표시자 · 예약 정보 없음');
    expect(kpiOf(v, '루틴')).toMatchObject({ value: '미보고', status: 'warn', hint: '실행 기록 없음' });
    expect(v.pipeline.routine.status).toBe('unknown');
  });
  it('reads a full status + channels + history: counts stay null when YouTube hides them, failures keep the previous data, sparklines come from history', () => {
    const v = view({ status: STATUS, channels: CHANNELS, history: HISTORY });
    expect(v.files.status.state).toBe('fresh');
    expect(v.files.channels.state).toBe('fresh');
    expect(v.files.history).toMatchObject({ rows: 5, skipped: 2 });
    expect(v.channels.map((c) => c.id)).toEqual([CH1, CH2, CH3]); // the id-less entry is dropped
    expect(v.liveCount).toBe(2); // 썰 한 스푼 has no platforms block → unknown, not live
    expect(v.channels[2]!.platforms).toEqual({ youtube: 'unknown', tiktok: 'unknown', instagram: 'unknown', x: 'unknown', other: 'unknown' });
    expect(v.channels[0]).toMatchObject({ name: '궁금한 1분', publishKst: '18:00', subscribers: null, totalViews: null, videoCount: 12, latestViews: 545, spark: { label: '최신 영상 조회', values: [300, 400, 545] }, collection: { error: null, stale: false } });
    expect(v.channels[1]).toMatchObject({ subscribers: 1200, latestViews: 1157, spark: null, collection: { stale: true, lastSuccessAt: '2026-10-30T10:41:00.000Z' } });
    expect(v.channels[1]!.collection.error).toBe('yt-dlp timeout after 60s (…)');
    expect(kpiOf(v, '개설 채널')).toMatchObject({ value: '2', unit: '/20', status: 'ok' });
    expect(kpiOf(v, '구독자 합')).toMatchObject({ value: '1,200', hint: '1/3 채널 공개' });
    // YouTube hides channel totals: the KPI is the honest sum of each collected video's latest observed views (545 + 2,300 + 1,157), never 미공개 or 0
    expect(v.kpis.some((k) => k.label === '총 조회 합')).toBe(false);
    expect(v.kpis.some((k) => k.label === '수집된 쇼츠 조회')).toBe(false); // the summed 10M tile is gone; YPP is per channel
    expect(kpiOf(v, '가장 가까운 채널').value).toBe('Curious Minute');
    expect(kpiOf(v, '최신 영상 조회 합')).toMatchObject({ value: '1,702', hint: '2/3 채널 · 채널당 최신 1편' });
    expect(kpiOf(v, '루틴')).toMatchObject({ value: '정상', status: 'ok', hint: '10분 전 실행' });
    expect(kpiOf(v, '대기열')).toMatchObject({ value: '3' });
    expect(kpiOf(v, '디스크 /')).toMatchObject({ value: '91', unit: '%', status: 'warn' });
    expect(kpiOf(v, 'Claude')).toMatchObject({ value: '계정 b', status: 'ok', hint: '계정 b 선택 · 후보 2/3' });
    expect(kpiOf(v, 'Codex')).toMatchObject({ value: 'codex-cli 0.159.2', status: 'ok' });
    expect(v.pipeline.lastRender).toEqual({ file: 'ep-041.mp4', at: '2026-11-01T10:54:00.000Z' });
    expect(v.pipeline.routine.logTail[1]).toBe('[19:54:00] wrote …');
    expect(v.pipeline.gateFailures).toEqual(['caption-length · ep-040 caption 2.1s over']);
    expect(v.notes).toEqual(['TikTok 계정 신청 대기']);
    expect(v.unmappedReference).toEqual([{ at: '2026-11-01T10:00:00.000Z', videoId: 'VFfjBXHu6Oo', views: 431 }]);
    expect(JSON.stringify(v)).not.toContain(HOME);
    expect(stripSecrets(v)).toEqual(v); // no field name the secret filter would drop
  });
  it('alerts: a channel with no scheduled upload tomorrow (KST), a failed collection, gate failures; the worst leads', () => {
    const v = view({ status: STATUS, channels: CHANNELS, history: HISTORY });
    expect(v.state).toBe('warn');
    expect(texts(v)).toContain('썰 한 스푼 내일(11-02) 예약 없음');
    expect(v.alerts.find((a) => a.text.includes('썰 한 스푼 내일'))?.hint).toBe('계획 20:00 KST');
    expect(texts(v).some((t) => t.startsWith('궁금한 1분 내일') || t.startsWith('Curious Minute 내일'))).toBe(false);
    expect(v.alerts.find((a) => a.text === 'Curious Minute 수집 실패 · 이전 값 유지')).toMatchObject({ level: 'warn', at: '2026-11-01T10:41:00.000Z' });
    expect(texts(v)).toContain('게이트 실패 1건 · 마지막 실행');
    expect(texts(v)).toContain('history.jsonl 깨진 줄 2개 건너뜀');
    expect(texts(v)).toContain('참고 관측 1건 채널 미지정');
    expect(v.alerts.map((a) => a.level)).toEqual([...v.alerts.map((a) => a.level)].sort((a, b) => ({ bad: 0, warn: 1, info: 2 })[a] - ({ bad: 0, warn: 1, info: 2 })[b]));
    expect(v.headline).toBe(v.alerts[0]!.text);
    const ok = view({ status: { ...STATUS, gate_failures: [], scheduled: [...STATUS.scheduled, { channel_id: CH3, video_id: 'x', title: 't', publish_at: '2026-11-02T20:00:00+09:00' }] }, channels: { ...CHANNELS, channels: CHANNELS.channels.slice(0, 1) }, history: HISTORY });
    expect(ok.state).toBe('ok');
    expect(ok.headline).toBe('채널 1/20 개설 · 내일 예약 1/1');
    expect(ok.decision).toBe('조치 없음');
  });
  it('a failed routine and a disk over 95% are bad; a stuck running routine, stale files and malformed input are warnings', () => {
    const failed = view({ status: { ...STATUS, routine: { ...STATUS.routine, status: 'failed' } }, channels: CHANNELS, probes: { ...PROBES_OK, disk: parseDf('x 1 1 1 97% /') } });
    expect(failed.state).toBe('down');
    expect(failed.alerts.slice(0, 2).map((a) => a.text)).toEqual(['루틴 실패', '디스크 97% · 95% 초과']);
    expect(failed.alerts[0]).toMatchObject({ at: '2026-11-01T10:50:00.000Z', hint: '[19:54:50] upload queued' });
    expect(kpiOf(failed, '루틴')).toMatchObject({ value: '실패', status: 'bad' });
    expect(kpiOf(failed, '디스크 /')).toMatchObject({ value: '97', status: 'bad' });
    const stuck = view({ status: { ...STATUS, routine: { ...STATUS.routine, status: 'running', last_run_at: '2026-11-01T10:00:00+09:00' } }, channels: CHANNELS });
    expect(texts(stuck)).toContain('루틴 실행 중 표시가 6시간 넘게 그대로');
    const fine = view({ status: { ...STATUS, routine: { ...STATUS.routine, status: 'running' } }, channels: CHANNELS });
    expect(texts(fine).some((t) => t.includes('실행 중'))).toBe(false);
    const stale = view({ status: { ...STATUS, generated_at: '2026-11-01T12:30:00+09:00' }, channels: { ...CHANNELS, generated_at: '2026-11-01T11:00:00+09:00' } });
    expect(stale.files.status).toMatchObject({ state: 'stale', note: '7시간 30분 전 기록' });
    expect(stale.files.channels.state).toBe('stale');
    expect(texts(stale)).toEqual(expect.arrayContaining(['status.json 오래됨', 'channels.json 오래됨']));
    expect(kpiOf(stale, '개설 채널')).toMatchObject({ status: 'warn', hint: 'channels.json 오래됨' });
    const bad = view({ status: '{nope', channels: '[1,2]' });
    expect(bad.files.status).toMatchObject({ state: 'malformed' });
    expect(bad.files.status.note).toMatch(/^JSON 해석 실패/);
    expect(bad.files.channels).toMatchObject({ state: 'malformed', note: '객체가 아님' });
    expect(texts(bad)).toEqual(expect.arrayContaining(['status.json 형식 오류', 'channels.json 형식 오류']));
    expect(bad.calendar.unavailable).toBe('status.json 형식 오류');
    const odd = view({ status: { routine: { status: 'weird' }, queue_depth: -1, scheduled: 'nope', gate_failures: ['plain text', 7] }, channels: CHANNELS });
    expect(odd.files.status).toMatchObject({ state: 'malformed', note: 'generated_at 없음 또는 형식 오류' });
    expect(odd.pipeline).toMatchObject({ routine: { status: 'invalid', logTail: [] }, queueDepth: null, gateFailures: ['plain text'] });
    expect(texts(odd)).toContain('routine.status 형식 오류');
  });
  it('parsers alone: status rows need a channel and a time, history keeps only known sources, channels bound their videos', () => {
    const st = parseStatus(j({ generated_at: '2026-11-01T19:55:00+09:00', scheduled: [{ channel_id: CH1 }, { video_id: 'v', publish_at: '2026-11-02T18:00:00+09:00' }, { channel_id: CH1, publish_at: 'not a time' }, { channel_id: CH1, publish_at: '2026-11-02T18:00:00+09:00' }] }), NOW);
    expect(st.raw?.scheduled).toHaveLength(1);
    expect(st.raw?.placeholder).toBe(true); // no routine.status at all → unknown → placeholder
    expect(st.file.state).toBe('placeholder');
    expect(parseHistory('').rows).toEqual([]);
    expect(parseHistory(null)).toEqual({ rows: [], skipped: 0 });
    const h = parseHistory(HISTORY);
    expect(h.rows.map((r) => r.source)).toEqual(['collector', 'collector', 'user_reference', 'user_reference', 'collector']); // sorted by time
    const ch = parseChannels(j({ generated_at: '2026-11-01T19:40:00+09:00', channels: [{ id: CH1, videos: Array.from({ length: 90 }, (_, i) => ({ id: `v${i}`, views: i })), platforms: { youtube: { status: 'LIVE' } } }] }), NOW);
    expect(ch.raw?.channels[0]?.videos).toHaveLength(SF_LIMITS.videos);
    // flop-audit-1118: the collector now writes 30 Shorts + 30 longform per row; a video past the old 10 cap was 조회 미수집
    const wide = parseHistory(JSON.stringify({ at: '2026-11-18T16:00:00+09:00', channel_id: CH1, source: 'collector', videos: Array.from({ length: 45 }, (_, i) => ({ id: `w${i}`, views: i })) }));
    expect(wide.rows[0]?.videos.find((v) => v.id === 'w44')?.views).toBe(44);
    expect(ch.raw?.channels[0]?.platforms.youtube).toBe('unknown'); // case matters: not a known status
    expect(ch.raw?.plannedTotal).toBe(20);
    expect(kstTomorrow(Date.parse('2026-11-01T14:59:00Z'))).toBe('2026-11-02'); // 23:59 KST
    expect(kstTomorrow(Date.parse('2026-11-01T15:00:00Z'))).toBe('2026-11-03'); // 00:00 KST next day
  });
  it('calendar: scheduled and published land on their KST day in time order; days outside the two weeks are ignored', () => {
    const st = parseStatus(j({ ...STATUS, scheduled: [...STATUS.scheduled, { channel_id: CH1, video_id: 'far', publish_at: '2026-12-01T18:00:00+09:00' }, { channel_id: CH2, video_id: 'late', publish_at: '2026-11-01T23:30:00+09:00' }, { channel_id: CH2, video_id: 'utc', publish_at: '2026-11-01T15:30:00Z' }] }), NOW);
    const cal = buildCalendar(st.raw, st.file, parseChannels(j(CHANNELS), NOW).raw!.channels, NOW);
    expect(cal.unavailable).toBeNull();
    const d = Object.fromEntries(cal.days.map((x) => [x.date, x.items.map((i) => `${i.kind} ${i.time} ${i.channelName}`)]));
    expect(d['2026-11-01']).toEqual(['published 18:00 궁금한 1분', 'scheduled 23:30 Curious Minute']);
    expect(d['2026-11-02']).toEqual(['scheduled 00:30 Curious Minute', 'scheduled 09:00 Curious Minute', 'scheduled 18:00 궁금한 1분']); // 15:30Z is 00:30 KST next day
    expect(d['2026-11-05']).toEqual(['scheduled 18:00 궁금한 1분']);
    expect(cal.days.flatMap((x) => x.items).some((i) => i.videoId === 'far')).toBe(false);
    expect(cal.days.map((x) => x.dow).join('')).toBe('월화수목금토일월화수목금토일');
  });
});

describe('Shorts 공장 · redaction', () => {
  it('credential-looking values inside log_tail, gate details and notes are blanked, the key names stay', () => {
    const v = view({ status: { ...STATUS, routine: { ...STATUS.routine, log_tail: ['curl -H "Authorization: Bearer abcDEF123456" api', 'token=t0k3n-EXAMPLE-value ok', 'api_key: "AIzaSyEXAMPLEEXAMPLEEXAMPLEEXAMPLE1234" loaded', 'YT_KEY=sk-EXAMPLE1234567890 cookie=abc123def; done'] }, gate_failures: [{ gate: 'auth', detail: 'password=hunter2 rejected' }], notes: ['secret: s3cr3t-EXAMPLE'] } });
    const dump = JSON.stringify(v);
    for (const leak of ['abcDEF123456', 't0k3n', 'AIzaSy', 'sk-EXAMPLE', 'abc123def', 'hunter2', 's3cr3t']) expect(dump).not.toContain(leak);
    expect(v.pipeline.routine.logTail).toEqual(['curl -H "Authorization: …" api', 'token=… ok', 'api_key: … loaded', 'YT_KEY=… cookie=… done']);
    expect(v.pipeline.gateFailures).toEqual(['auth · password=… rejected']);
    expect(v.notes).toEqual(['secret: …']);
  });
  it('a recognized claude-pick verdict carrying a token still comes out without it', () => {
    const c = parseClaudePick('claude-pick: 후보 b: 주간 31% token=sk-EXAMPLE-abcdefgh · 점수 0.4\nb\nclaude-pick-exit=0\n');
    expect(c.accounts[0]?.detail).toBe('주간 31% token=… · 점수 0.4');
    expect(JSON.stringify(c)).not.toContain('EXAMPLE');
    expect(redact('plain words with no secrets 12345')).toBe('plain words with no secrets 12345');
  });
  it('a malformed status.json gets a constant label, never the parser message with its source snippet', () => {
    const bad = view({ status: '{"routine": {"secret": "s3cr3t-EXAMPLE"} oops' });
    expect(bad.files.status.note).toBe('JSON 해석 실패');
    expect(JSON.stringify(bad)).not.toContain('s3cr3t');
  });
});

describe('Shorts 공장 · gate failures are a report, not an inference', () => {
  it('no gate_failures array → null + 미보고 alert; placeholder/missing status → null without the extra alert; [] → none', () => {
    const { gate_failures: _g, ...noGates } = STATUS;
    const v = view({ status: noGates, channels: CHANNELS });
    expect(v.pipeline.gateFailures).toBeNull();
    expect(texts(v)).toContain('게이트 실패 미보고');
    const ph = view({ status: PLACEHOLDER, channels: CHANNELS });
    expect(ph.pipeline.gateFailures).toBeNull();
    expect(texts(ph)).not.toContain('게이트 실패 미보고');
    expect(view({ probes: NO_PROBES }).pipeline.gateFailures).toBeNull();
    expect(view({ status: { ...STATUS, gate_failures: [] }, channels: CHANNELS }).pipeline.gateFailures).toEqual([]);
    expect(view({ status: { ...STATUS, gate_failures: 'none' }, channels: CHANNELS }).pipeline.gateFailures).toBeNull();
  });
});

describe('Shorts 공장 · host probes', () => {
  it('claude-pick: only verdict lines and the picked account survive; URLs, deck JSON and anything else are dropped', () => {
    const ok = parseClaudePick('{"accounts":{"a":{"token":"sk-EXAMPLE"}}}\nclaude-pick: 제외 a: 보호 계정\nclaude-pick: 후보 b: 주간 31% · 리셋 52h · 점수 0.41\nb\nclaude-pick-exit=0\n');
    expect(ok).toEqual({ state: 'ok', summary: '계정 b 선택 · 후보 1/2', picked: 'b', accounts: [{ id: 'a', verdict: 'excluded', detail: '보호 계정' }, { id: 'b', verdict: 'candidate', detail: '주간 31% · 리셋 52h · 점수 0.41' }] });
    expect(JSON.stringify(ok)).not.toMatch(/token|sk-/);
    expect(parseClaudePick('claude-pick: 제외 a: 주간 97%\nclaude-pick: 제외 b: stale 20분\nclaude-pick: 자격 있는 계정 없음 → 최소 사용 b\nb\nclaude-pick-exit=3\n')).toMatchObject({ state: 'warn', summary: '자격 있는 계정 없음 · 최소 사용 b · 후보 0/2', picked: null });
    const down = parseClaudePick('claude-pick: 대시보드 조회 실패(http://127.0.0.1:9310/api/state) → 대체 계정 b\nb\nclaude-pick-exit=4\n');
    expect(down).toMatchObject({ state: 'warn', summary: '대시보드 조회 실패 · 대체 b', picked: null, accounts: [] });
    expect(JSON.stringify(down)).not.toContain('127.0.0.1');
    expect(parseClaudePick('claude-pick: 알 수 없는 옵션 --x\nclaude-pick-exit=2\n')).toMatchObject({ state: 'warn', summary: '알 수 없는 옵션 --x' });
    expect(parseClaudePick('garbage only\n')).toMatchObject({ state: 'unknown', summary: '응답 해석 불가', picked: null });
    expect(parseClaudePick(null)).toMatchObject({ state: 'unknown', summary: 'claude-pick 실행 불가' });
  });
  it('df and codex', () => {
    expect(parseDf('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/nvme1n1p2 1920641288 1648242724 174761600 91% /\n')).toEqual({ usedPct: 91, note: null });
    expect(parseDf('nothing useful')).toEqual({ usedPct: null, note: 'df 출력 해석 실패' });
    expect(parseDf(null)).toEqual({ usedPct: null, note: 'df 실행 실패' });
    expect(parseCodex('codex-cli 0.159.2\n')).toEqual({ available: true, version: 'codex-cli 0.159.2', note: null });
    expect(parseCodex(null)).toMatchObject({ available: false, version: null });
    expect(parseCodex('')).toMatchObject({ available: true, version: null });
  });
  it('collectShorts reads the files under ~/shorts_status (and the loop files), runs the probes with fixed argv once a minute, and ships no home path', async () => {
    const calls: string[][] = []; let clock = NOW;
    const files: Record<string, string> = { 'shorts_status/status.json': j(STATUS), 'shorts_status/channels.json': j(CHANNELS), 'shorts_status/history.jsonl': HISTORY, 'shorts_status/reference_ledger.json': j(LEDGER), 'golf-shorts-automation/data/viral/loop/snapshots/20261101.json': j(LOOP_SNAPSHOT) };
    const reads: string[] = [];
    const rel = (p: string) => (p.startsWith(HOME + '/') ? p.slice(HOME.length + 1) : p);
    const deps: HubDeps = {
      fetchJson: async () => { throw new Error('offline'); }, latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null,
      readText: async (f) => { reads.push(rel(f)); return files[rel(f)] ?? null; }, readTail: async (f, max) => { expect(max).toBe(f.endsWith('changelog.jsonl') ? 64 * 1024 : 2 * 1024 * 1024); return files[rel(f)] ?? null; }, listDir: async (d) => (rel(d) === 'golf-shorts-automation/data/viral/loop/snapshots' ? ['20261031.json', 'README.md', '20261101.json'] : null), fileMtime: async () => null, systemdShow: async () => null,
      exec: async (cmd, args) => { calls.push([cmd, ...args]); return cmd === 'df' ? '/dev/x 1 1 1 91% /\n' : cmd === 'bash' ? 'claude-pick: 후보 b: 주간 31% · 리셋 52h · 점수 0.41\nb\nclaude-pick-exit=0\n' : 'codex-cli 0.159.2\n'; },
      now: () => clock, self: () => ({ uptimeMs: 1000, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME,
    };
    const v = await collectShorts(deps);
    expect(calls).toEqual([['df', '-P', '/'], ['bash', '-c', 'claude-pick --verbose 2>&1; echo "claude-pick-exit=$?"'], ['codex', '--version']]);
    expect(v.pipeline.disk.usedPct).toBe(91);
    expect(v.pipeline.claude.picked).toBe('b');
    expect(v.pipeline.codex.version).toBe('codex-cli 0.159.2');
    expect(v.channels).toHaveLength(3);
    expect(reads).toContain('golf-shorts-automation/data/viral/loop/snapshots/20261101.json'); // the newest snapshot only
    expect(reads).not.toContain('golf-shorts-automation/data/viral/loop/snapshots/20261031.json');
    expect(v.ledger.file.state).toBe('fresh');
    expect(v.ledger.total).toBe(6);
    expect(v.alerts.some((a) => a.text.includes('호스트 점검'))).toBe(false);
    expect(JSON.stringify(v)).not.toContain(HOME);
    clock += 30_000;
    await collectShorts(deps);
    expect(calls).toHaveLength(3); // cached
    clock += 60_000;
    await collectShorts(deps);
    expect(calls).toHaveLength(6);
  });
  it('a hub without exec still answers, with every probe marked 확인 불가 rather than healthy', async () => {
    const deps: HubDeps = { fetchJson: async () => { throw new Error('offline'); }, latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null, readText: async () => null, readTail: async () => null, listDir: async () => null, fileMtime: async () => null, systemdShow: async () => null, now: () => NOW, self: () => ({ uptimeMs: 1000, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME };
    const v = await collectShorts(deps);
    expect(v.pipeline.disk).toEqual({ usedPct: null, note: '측정 불가 · exec 없음' });
    expect(v.pipeline.claude.state).toBe('unknown');
    expect(v.pipeline.codex.available).toBeNull();
    expect(v.state).toBe('unknown');
  });
});

describe('Shorts 공장 · 적용 현황 (reference_ledger.json)', () => {
  it('normalizes the status label: en dash, hyphen and stray spaces all land in the same bucket; anything else is 미분류', () => {
    expect(normalizeLedgerStatusLabel('적용됨 – 운영 중')).toBe('적용됨-운영 중');
    expect(normalizeLedgerStatusLabel('적용됨 - 운영 중')).toBe('적용됨-운영 중');
    expect(normalizeLedgerStatusLabel('  적용됨–운영  중 ')).toBe('적용됨-운영 중');
    for (const v of ['적용됨 – 운영 중', '적용됨 - 운영 중', '적용됨-운영 중', '적용됨 — 운영 중']) expect(ledgerStatusOf(v)).toBe('applied');
    for (const v of ['구현됨 – 꺼짐', '구현됨 - 꺼짐']) expect(ledgerStatusOf(v)).toBe('built_off');
    expect(ledgerStatusOf('문서만')).toBe('docs_only');
    expect(ledgerStatusOf('검토 후 제외')).toBe('rejected');
    expect(ledgerStatusOf('미착수')).toBe('todo');
    for (const v of ['검토중', '적용됨', '', null, undefined, 3, 'applied']) expect(ledgerStatusOf(v)).toBe('unknown');
  });
  it('missing and malformed files are said so, with no items and zero counts', () => {
    const missing = parseLedger(null);
    expect(missing.file).toMatchObject({ name: 'reference_ledger.json', state: 'missing', note: '파일 없음' });
    expect(missing).toMatchObject({ items: [], total: 0, truncated: 0, skipped: 0 });
    expect(Object.values(missing.counts).every((n) => n === 0)).toBe(true);
    expect(parseLedger('{ not json').file).toMatchObject({ state: 'malformed', note: 'JSON 해석 실패' });
    expect(parseLedger('[1,2]').file).toMatchObject({ state: 'malformed', note: '객체가 아님' });
    expect(parseLedger(j({ generated_at: '2026-11-01T19:30:00+09:00' })).file).toMatchObject({ state: 'malformed', note: 'items 배열 없음' });
    expect(parseLedger(j({ generated_at: '2026-11-01T19:30:00+09:00', items: [] }))).toMatchObject({ file: { state: 'fresh', at: '2026-11-01T10:30:00.000Z' }, items: [], total: 0 });
  });
  it('reads the fixture: newest added first then newest updated, urls only when http(s), unknown type → other, id/title-less entries skipped, secrets and home paths scrubbed', () => {
    const l = parseLedger(j(LEDGER));
    expect(l.file).toMatchObject({ state: 'fresh', at: '2026-11-01T10:30:00.000Z' });
    expect(l.total).toBe(6); expect(l.skipped).toBe(1); expect(l.truncated).toBe(0);
    expect(l.items.map((i) => i.id)).toEqual(['ref-music', 'ref-caption-tool', 'ref-sub4sub', 'ref-thumb-post', 'ref-hook-3s', 'ref-odd']); // 11-01; then the three 10-25 by updated_at desc (null last); 10-20; 10-01
    expect(l.counts).toEqual({ applied: 1, built_off: 1, docs_only: 1, rejected: 1, todo: 1, unknown: 1 });
    expect(l.items[0]).toMatchObject({ title: '트렌드 음원 자동 매칭', url: 'https://example.com/music', type: 'video', status: 'todo', statusText: null, evidence: 'token=… in notes', nextAction: '음원 라이선스 확인', addedAt: '2026-11-01', updatedAt: null });
    expect(l.items[1]).toMatchObject({ status: 'built_off', statusReason: '한국어 정확도 미달', evidence: 'd4e5f6a · gates/caption.py · CAPTION_ALIGN=0', url: 'https://github.com/example/caps', type: 'tool' });
    expect(l.items[2]).toMatchObject({ status: 'rejected', statusReason: '정책 위반 위험', url: null, type: 'tip' });
    expect(l.items[3]).toMatchObject({ status: 'docs_only', url: null, type: 'post' }); // ftp:// is not a web link
    expect(l.items[5]).toMatchObject({ status: 'unknown', statusText: '검토중', type: 'other', whatWeTook: null, evidence: '…' }); // the whole home-rooted path is blanked, as elsewhere
    const dump = JSON.stringify(l);
    expect(dump).not.toContain('sk-EXAMPLE'); expect(dump).not.toContain(HOME);
    expect(stripSecrets(l)).toEqual(l);
  });
  it('caps the table at 400 newest items while the counts cover the whole file; malformed dates sort last', () => {
    const many = Array.from({ length: 405 }, (_, i) => ({ id: `r${i}`, title: `t${i}`, type: 'tip', status: '미착수', added_at: `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}` }));
    const l = parseLedger(j({ generated_at: '2026-11-01T19:30:00+09:00', items: [...many, { id: 'nodate', title: 'x', status: '문서만', added_at: '2026/10/01' }] }));
    expect(l.total).toBe(406); expect(l.items).toHaveLength(400); expect(l.truncated).toBe(6);
    expect(l.counts.todo).toBe(405); expect(l.counts.docs_only).toBe(1);
    expect(l.items.map((i) => i.addedAt ?? 'null').slice(0, 2).every((d) => d >= '2026-12')).toBe(true);
    const full = parseLedger(j({ generated_at: '2026-11-01T19:30:00+09:00', items: [{ id: 'nodate', title: 'x', status: '문서만', added_at: '2026/10/01' }, { id: 'dated', title: 'y', status: '문서만', added_at: '2020-01-01' }] }));
    expect(full.items.map((i) => i.id)).toEqual(['dated', 'nodate']);
    expect(full.items[1]!.addedAt).toBeNull();
  });
  it('the view carries the ledger and alerts only on a malformed file, skipped entries or 미분류 (a missing ledger is not an alert)', () => {
    const none = view({ status: STATUS, channels: CHANNELS });
    expect(none.ledger.file.state).toBe('missing');
    expect(texts(none).some((t) => t.includes('reference_ledger'))).toBe(false);
    const v = buildShortsView({ status: j(STATUS), channels: j(CHANNELS), history: null, ledger: j(LEDGER), probes: PROBES_OK, probeNote: null }, NOW);
    expect(v.ledger.total).toBe(6);
    expect(v.alerts.find((a) => a.text === 'reference_ledger.json 항목 1개 건너뜀')?.level).toBe('info');
    expect(v.alerts.find((a) => a.text === '적용 현황 미분류 1건')?.level).toBe('info');
    const bad = buildShortsView({ status: j(STATUS), channels: j(CHANNELS), history: null, ledger: '{', probes: PROBES_OK, probeNote: null }, NOW);
    expect(bad.alerts.find((a) => a.text === 'reference_ledger.json 형식 오류')).toMatchObject({ level: 'warn', hint: 'JSON 해석 실패' });
    expect(JSON.stringify(v)).not.toContain(HOME);
    expect(stripSecrets(v)).toEqual(v);
  });
});

describe('distribution (status.json distribution block)', () => {
  const withDist = (d: unknown) => buildShortsView({ status: j({ ...STATUS, distribution: d }), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);
  it('is null when status.json carries no block or a broken one', () => {
    expect(view().distribution).toBeNull();
    expect(parseDistribution('x')).toBeNull();
    expect(parseDistribution({ platforms: [] })).toBeNull();
  });
  it('keeps slug platforms, sanitizes states, urls and secrets', () => {
    const d = parseDistribution(DIST)!;
    expect(d.platforms.map((p) => p.id)).toEqual(['youtube', 'tiktok', 'instagram']);
    const c = d.channels[0]!;
    expect(c.cells.tiktok!.url).toBeNull();
    expect(c.cells.tiktok!.accountState).toBe('name_pending');
    expect(c.cells.instagram!.accountState).toBe('none');
    expect(c.cells.tiktok!.blockers.join(' ')).not.toContain('abc123secret');
    expect(d.totals.tiktok).toEqual({ queued: 0, scheduled: 0, posted: 0, failed: 1 });
    expect(d.shorts.map((s) => s.id)).toEqual(['tk-snow', 'tears', 'boil']);
    expect(d.shorts[1]!.platforms.tiktok).toMatchObject({ state: 'failed', error: '429 rate limit' });
  });
  it('fills YouTube views from channels.json videos by video id', () => {
    const d = withDist(DIST).distribution!;
    expect(d.shorts.find((s) => s.id === 'tears')!.platforms.youtube!.views).toBe(545);
    expect(d.shorts.find((s) => s.id === 'boil')!.platforms.youtube!.views).toBe(2300);
    expect(d.channels[0]!.cells.youtube!.views).toBe(2845);
    expect(d.channels[0]!.youtubeChannelId).toBe(CH1);
  });
});

describe("routines · longform · blockers (status.json, push_dashboard_status.py)", () => {
  const extra = {
    routines: [
      { id: "shorts", name: "Shorts 공장", schedule: "매일 22:00 KST", last_run_at: "2026-11-01T22:00:00+09:00", status: "failed", note: "메모리 부족 → 수정 완료" },
      { id: "longform", name: "롱폼 공장", schedule: "매일 14:00 KST", last_run_at: null, status: "unknown", note: "신규" },
      { id: "weekly", name: "주간 리뷰", schedule: "매주 월 10:00", last_run_at: "2026-11-02T10:00:00+09:00", status: "failed", note: null },
      { id: "", name: "", status: "ok" },
      "junk",
    ],
    longform: {
      target_per_day: 5, done_today: 1,
      published: [{ id: "yeoksa-01", channel_name: "역사 반전", title: "t", url: "https://www.youtube.com/watch?v=kQuNYRKfTVg", state: "posted", published_at: "2026-11-02T12:00:00+09:00", duration_s: 300.4 }, { id: "x", url: "javascript:alert(1)" }],
      pending: [{ id: "archi-02", state: "packaged", plan: "오늘 밤 업로드 예정" }],
      queue: [{ text: "yeoksa-03", done: false }, { "#": "1", 상태: "완료", 제목: "archi-01" }],
      progress: { file: "/home/x/PROGRESS_ep2.md", updated_at: "2026-11-02T21:00:00+09:00", lines: ["- a", "- b"] },
    },
    blockers: [{ id: "thumb", text: "휴대폰 인증 필요", owner: "user", scope: "archi", since: "2026-11-02" }, { id: "old", text: "done", resolved_at: "2026-11-01" }, { text: "" }],
  };
  it("parses all three, keeps http(s) urls only, drops resolved blockers, and raises alerts for every failed routine", () => {
    const v = view({ status: { ...STATUS, ...extra }, channels: CHANNELS });
    expect(v.routines!.map((r) => [r.id, r.status])).toEqual([["shorts", "failed"], ["longform", "unknown"], ["weekly", "failed"]]);
    expect(v.longform!.targetPerDay).toBe(5);
    expect(v.longform!.published.map((p) => p.url)).toEqual(["https://www.youtube.com/watch?v=kQuNYRKfTVg", null]);
    expect(v.longform!.published[0]!.durationS).toBe(300);
    expect(v.longform!.pending[0]!.plan).toBe("오늘 밤 업로드 예정");
    expect(v.longform!.queue.map((q) => q.done)).toEqual([false, true]);
    expect(v.longform!.progress!.file).toBe("PROGRESS_ep2.md");
    expect(v.blockers!.map((b) => b.id)).toEqual(["thumb"]);
    expect(texts(v)).toContain("주간 리뷰 루틴 실패");
    expect(texts(v)).toContain("사람 손이 필요한 막힘 1건");
    expect(kpiOf(v, "롱폼 오늘")).toMatchObject({ value: "1", unit: "/5" });
  });
  it("is empty / null when status.json carries none of them", () => {
    const v = view({ status: STATUS, channels: CHANNELS });
    expect(v.routines).toEqual([]);
    expect(v.longform).toBeNull();
    expect(v.blockers).toEqual([]);
    expect(v.kpis.find((k) => k.label === "롱폼 오늘")).toBeUndefined();
  });
});

describe('stale blockers', () => {
  it('drops a blocker raised more than 30 days ago; keeps recent ones and those without since', () => {
    const now = Date.parse('2026-11-02T12:00:00Z');
    const out = parseBlockers([
      { id: 'old', text: '오래된 막힘', since: '2026-09-20T00:00:00+09:00' },
      { id: 'new', text: '최근 막힘', since: '2026-10-30T00:00:00+09:00' },
      { id: 'nodate', text: '날짜 없음' },
    ], now);
    expect(out.map((b) => b.id)).toEqual(['new', 'nodate']);
    expect(parseBlockers([{ id: 'old', text: 'x', since: '2026-01-01' }]).map((b) => b.id)).toEqual(['old']); // no clock: kept
  });
});

describe('crosspost_todo (status.json, scripts/crosspost_todo.py)', () => {
  const view = (todo: unknown, extra: Record<string, unknown> = {}) => buildShortsView({ status: JSON.stringify({ ...STATUS, ...extra, crosspost_todo: todo }), channels: JSON.stringify(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);

  it('keeps the 15 live items in three groups, recounts them, and drops bad ids, done and misfiled rows', () => {
    const t = parseCrosspostTodo(CROSSPOST)!;
    expect(t.error).toBeNull();
    expect(t.counts).toEqual({ bot: 6, owner: 7, decision: 2, total: 15 });
    expect(t.items.map((i) => i.id)).not.toContain('tiktok-name-save:sseol');
    expect(t.items.map((i) => i.id)).not.toContain('misfiled:x');
    expect(t.items.every((i) => /^[a-z0-9:._-]+$/i.test(i.id))).toBe(true);
    expect(t.items.find((i) => i.id === 'ig-youtube-link:sseol')).toMatchObject({ group: 'owner', ops: ['done'], youtubeUrl: 'https://www.youtube.com/@sseol_hanspoon', options: null, choice: null });
    expect(t.items.find((i) => i.id === 'tiktok-name-lock:sseol')).toMatchObject({ ops: ['retry'], blockedUntil: '2026-11-07T15:00:00.000Z', how: null });
    expect(t.items.find((i) => i.id === 'x-fb-accounts')).toMatchObject({ ops: ['decide'], options: ['개설 진행', '보류'], choice: '보류', deferred: true, channels: expect.arrayContaining(['건축 뜯어보기']) });
  });

  it('groups cards by merge_key, keeps only known ids, and gives an uncarded item a card of its own', () => {
    const t = parseCrosspostTodo(CROSSPOST)!;
    expect(t.cards.map((c) => [c.mergeKey, c.group, c.itemIds.length])).toEqual([
      ['tiktok-name-save', 'bot', 2], ['tiktok-name-lock', 'bot', 4], ['ig-youtube-link', 'owner', 6], ['en-google-account', 'decision', 1], ['x-fb-accounts', 'decision', 1], ['archi-thumb-verify', 'owner', 1],
    ]);
    expect(t.cards.flatMap((c) => c.itemIds).sort()).toEqual(t.items.map((i) => i.id).sort());
  });

  it('turns last_error into plain Korean: never a traceback, path or secret', () => {
    const t = parseCrosspostTodo(CROSSPOST)!;
    const save = t.items.find((i) => i.id === 'tiktok-name-save:gunggeum-1min')!;
    expect(save.lastError).toBe('다시 시도가 필요해요');
    expect(save.attempts).toBe(2);
    expect(t.items.find((i) => i.id === 'tiktok-name-save:yeoksa-banjeon')!.lastError).toBe('아직 잠금 중이에요 · 풀리면 다시 시도해요');
    expect(crosspostErrorKo('HTTP 429 Too Many Requests')).toBe('요청이 많아 잠시 막혔어요');
    expect(crosspostErrorKo('navigation timeout of 30000 ms exceeded')).toBe('응답이 늦어 중간에 멈췄어요');
    expect(crosspostErrorKo('저장 버튼이 안 보여요')).toBe('저장 버튼이 안 보여요');
    expect(crosspostErrorKo('/home/alice/.config 저장 실패')).toBe('다시 시도가 필요해요');
    expect(crosspostErrorKo(null)).toBeNull();
    expect(JSON.stringify(t)).not.toMatch(/Traceback|sk-EXAMPLE|\/home\/alice/);
  });

  it('refuses another schema or a generator error with a Korean reason, and is absent when the key is', () => {
    expect(parseCrosspostTodo({ ...CROSSPOST, schema: 'crosspost_todo/2' })).toMatchObject({ items: [], cards: [], error: expect.stringContaining('형식') });
    const e = parseCrosspostTodo({ schema: 'crosspost_todo/1', error: 'KeyError: /home/alice/data/x.json', bot: [], owner: [], decision: [] })!;
    expect(e.error).toMatch(/만들지 못했어요/);
    expect(JSON.stringify(e)).not.toContain('KeyError');
    expect(parseCrosspostTodo('nope')).toBeNull();
    expect(buildShortsView({ status: JSON.stringify(STATUS), channels: JSON.stringify(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW)).not.toHaveProperty('crosspostTodo');
  });

  it('ships the todo on the view and says the owner count in 주의 instead of the flat blocker count', () => {
    const v = view(CROSSPOST, { blockers: XP_BLOCKERS });
    expect(v.crosspostTodo?.counts.total).toBe(15);
    expect(v.alerts.map((a) => a.text)).toContain('오너가 할 일 7건 · 결정 대기 2건');
    expect(v.alerts.map((a) => a.text).join(' ')).not.toContain('사람 손이 필요한 막힘');
    expect(v.blockers!.map((b) => b.id)).toEqual(['archi-thumb-verify', 'ig-youtube-link', 'tiktok-name-lock', 'music-license']);
  });
});

describe('factory_blockers (status.json, scripts/factory_blockers.py)', () => {
  it('keeps internal names out of the owner-facing text', () => {
    expect(plainKo('Ai-MSG는 factory_blockers·views_plan과 선택 trend_refs 표시')).toBe('Ai-MSG는 막힌 작업·조회수 개선 계획과 선택 참고 트렌드 표시');
    expect(plainKo('a·some_internal_key·b 정리, status.json 갱신')).toBe('a·b 정리, 상태 기록 갱신');
    const vp = parseViewsPlan({ headline: 'views_plan 갱신', changes: [{ id: 'c1', title: '반영', status: 'applied', why: '읽기 전용 trend_refs 패턴만' }, { id: 'c2', title: 'raw_key', status: 'pending' }] })!;
    expect(vp.headline).toBe('조회수 개선 계획 갱신');
    expect(vp.changes.map((c) => [c.id, c.why])).toEqual([['c1', '읽기 전용 참고 트렌드 패턴만']]);
  });
  const fview = (extra: Record<string, unknown>) => buildShortsView({ status: j({ ...STATUS, ...extra }), channels: j(CHANNELS), history: HISTORY, probes: PROBES_OK, probeNote: null }, NOW);

  it('keeps the open items in three groups, recounts them, maps actions to ops, and drops bad ids, done and misfiled rows', () => {
    const f = parseFactoryBlockers(FACTORY)!;
    expect(f.error).toBeNull();
    expect(f.counts).toEqual({ bot: 3, owner: 3, decision: 3, total: 9 });
    const ids = f.items.map((i) => i.id);
    expect(ids).not.toContain('Bad Id; rm -rf');
    expect(ids).not.toContain('owner-in-bot');
    expect(ids).not.toContain('already-done');
    expect(f.items.find((i) => i.id === 'mystery-test-package')).toMatchObject({ group: 'bot', ops: ['retry'], options: null, scope: 'vflf-mystery-20261106-1', blockedBy: [], waitFor: null });
    expect(f.items.find((i) => i.id === 'mystery-cron-split')).toMatchObject({ blockedBy: ['mystery-test-review'], waitFor: '시험편 오너 검토 완료' });
    expect(f.items.find((i) => i.id === 'sat-nov7-upload')).toMatchObject({ waitingCount: 23, lastError: '다시 시도가 필요해요' });
    expect(f.items.find((i) => i.id === 'mystery-test-review')).toMatchObject({ ops: ['done'], reviewReady: false, blockedBy: ['mystery-test-package', 'mystery-test-render', 'mystery-test-contact-sheet'] });
    expect(f.items.find((i) => i.id === 'crosspost-setup')).toMatchObject({ targetKey: 'crosspost_todo', ops: ['done'] });
    expect(f.items.find((i) => i.id === 'paid-gen')).toMatchObject({ ops: ['decide'], options: ['진행', '보류'], choice: null });
    expect(f.items.find((i) => i.id === 'blender-vs-higgsfield')!.options).toEqual(['Blender(무료, 직접 제작)', 'Higgsfield(유료, AI 생성)']);
    // no options / choices: the buttons' own choices stand in
    expect(f.items.find((i) => i.id === 'motion-test')!.options).toEqual(['합격', '불합격']);
    expect(JSON.stringify(f)).not.toMatch(/Traceback|\/home\/alice/);
  });

  it('cards keep only known ids; an uncarded item gets its own card with its why', () => {
    const f = parseFactoryBlockers(FACTORY)!;
    expect(f.cards.find((c) => c.mergeKey === 'sat-nov7-upload')!.itemIds).toEqual(['sat-nov7-upload']);
    expect(f.cards.flatMap((c) => c.itemIds).sort()).toEqual(f.items.map((i) => i.id).sort());
    expect(f.cards.find((c) => c.mergeKey === 'mystery-cron-split')).toMatchObject({ group: 'bot', summary: '시험편 확인 후 롱폼 요일 분리 — 이유' });
  });

  it('views_plan: top five valid changes in order with 적용/대기 states, and null numbers stay null', () => {
    const p = parseFactoryBlockers(FACTORY)!.viewsPlan!;
    expect(p.headline).toContain('반전 소재');
    expect(p.changes.map((c) => [c.id, c.status])).toEqual([
      ['topic-feedback', 'applied'], ['sourced-hook-title', 'applied'], ['short-longform-link', 'applied'], ['dashboard-cards', 'applied'], ['mystery-review', 'pending'],
    ]);
    expect(p).toMatchObject({ videos: 50, totalViews: 48082, maxViews: 1600, topVideo: { channel: '동물 의외사전', views: 1600 } });
    const empty = parseViewsPlan({ headline: '수집 전', videos: null, total_views: null, max_views: null, top_video: null, changes: [] })!;
    expect(empty).toMatchObject({ videos: null, totalViews: null, maxViews: null, topVideo: null, changes: [] });
    expect(parseViewsPlan('x')).toBeNull();
  });

  it('counts:null / a generator error / another schema → no items, counts null and a Korean error (never 0건)', () => {
    const failed = parseFactoryBlockers(FACTORY_FAILED)!;
    expect(failed).toMatchObject({ counts: null, items: [], cards: [], error: '막힌 작업을 불러오지 못했어요 · 다음 갱신 때 다시 시도해요' });
    expect(JSON.stringify(failed)).not.toContain('factory_blockers_unavailable');
    expect(parseFactoryBlockers({ ...FACTORY, counts: null })).toMatchObject({ counts: null, items: [], error: expect.stringContaining('불러오지 못했어요') });
    // with counts null the plan is still shown (it is computed separately), but the items are not
    expect(parseFactoryBlockers({ ...FACTORY, counts: null })!.viewsPlan?.changes).toHaveLength(5);
    expect(parseFactoryBlockers({ ...FACTORY, schema: 'factory_blockers/2' })).toMatchObject({ counts: null, viewsPlan: null, error: expect.stringContaining('형식') });
    expect(parseFactoryBlockers(null)).toBeNull();
  });

  it('ships factoryBlockers / trendRefs on the view only when status.json has the keys', () => {
    const v = fview({ factory_blockers: FACTORY, trend_refs: TREND_FAILED });
    expect(v.factoryBlockers?.counts?.total).toBe(9);
    expect(v.trendRefs?.error).toBeTruthy();
    const none = fview({});
    expect(none).not.toHaveProperty('factoryBlockers');
    expect(none).not.toHaveProperty('trendRefs');
    expect(fview({ factory_blockers: 'broken' }).factoryBlockers).toBeNull();
  });
});

describe('trend_refs (status.json, reference only)', () => {
  it('an error is a failed collection: Korean reason, no refs, never a count of 0', () => {
    const t = parseTrendRefs(TREND_FAILED)!;
    expect(t).toMatchObject({ error: '공개 영상 정보를 가져오지 못했어요', refs: [] });
    expect(JSON.stringify(t)).not.toContain('ytdlp');
    // a per-topic error alone also counts as failed
    expect(parseTrendRefs({ ...TREND_OK, errors: [{ topic: 'x', code: 'partial_topics' }] })!.error).toBeTruthy();
    expect(trendErrorKo('cache_stale')).toContain('7일');
    expect(trendErrorKo('???')).toBe('다음 수집 때 다시 시도해요');
  });
  it('keeps only eligible refs and counts the withheld ones', () => {
    const t = parseTrendRefs(TREND_OK)!;
    expect(t.error).toBeNull();
    expect(t.refs.map((r) => r.id)).toEqual(['abcDEF12345']);
    expect(t.withheld).toBe(1);
    expect(parseTrendRefs([])).toBeNull();
  });
});

describe('Shorts 공장 · 예약표 data (2026-11-10)', () => {
  it('a booking whose time passed and whose video the channel collector lists is 게시됨 (confirmed by channel); a future one stays 예약', () => {
    const st = { ...STATUS, scheduled: [...STATUS.scheduled, { channel_id: CH1, video_id: 'h1yhOEI46fg', title: '지난 예약', publish_at: '2026-11-01T18:00:00+09:00' }, { channel_id: CH2, video_id: 'not-public', title: '아직', publish_at: '2026-11-01T09:00:00+09:00' }] };
    const today = view({ status: st, channels: CHANNELS }).calendar.days.find((d) => d.today)!;
    const seen = today.items.find((i) => i.videoId === 'h1yhOEI46fg')!;
    expect(seen.kind).toBe('published');
    expect(seen.confirmed).toBe('channel');
    expect(today.items.find((i) => i.videoId === 'not-public')!.kind).toBe('scheduled');
    expect(view({ status: STATUS, channels: CHANNELS }).calendar.days.find((d) => d.tomorrow)!.items.every((i) => i.kind === 'scheduled' && !i.confirmed)).toBe(true);
  });
  it('failed rows become 실패 items; thumbnails only as same-origin paths', () => {
    const st = { ...STATUS, failed: [{ channel_id: CH3, video_id: 'f1', title: '실패한 것', publish_at: '2026-11-02T20:00:00+09:00', thumb: '/shorts/thumbs/f1.jpg' }],
      scheduled: [{ ...STATUS.scheduled[0], thumb: 'https://evil.example/x.jpg' }] };
    const tm = view({ status: st, channels: CHANNELS }).calendar.days.find((d) => d.tomorrow)!;
    const f = tm.items.find((i) => i.kind === 'failed')!;
    expect(f.channelId).toBe(CH3);
    expect(f.thumb).toBe('/shorts/thumbs/f1.jpg');
    expect(tm.items.find((i) => i.videoId === 'ep-042')!.thumb).toBeUndefined();
    expect([thumbPath('/a/b.png'), thumbPath('//evil/x'), thumbPath('/a/../b'), thumbPath('javascript:x'), thumbPath(3)]).toEqual(['/a/b.png', null, null, null, null]);
  });
  it('upload flow: made today, waiting, and how many channels the server can upload by itself', () => {
    expect(parseUploadFlow({ generated_today: 25, upload_waiting: 80 }, { channels: { a: { token: false }, b: { token: true }, c: { token: 'yes' } } })).toMatchObject({ generatedToday: 25, uploadWaiting: 80, autoReady: 1, channels: 3 });
    expect(parseUploadFlow(null, null)).toBeNull();
    expect(view({ status: { ...STATUS, pipeline_summary: { generated_today: 2 } }, channels: CHANNELS }).uploadFlow).toMatchObject({ generatedToday: 2, autoReady: null });
    expect(view({ status: PLACEHOLDER, channels: CHANNELS }).uploadFlow).toBeNull();
  });
});

/* ───────── 홈 개편: goal · channel table · breakouts · loop · owner queue ───────── */
import { accountOf, buildGoal, buildYpp, kstMidnight, latestViewsByVideo, newestSnapshot, ownerQueueOf, parseHitsTop, parseLoopChangelog, parseSnapshotTitles, parseViralLoop, subscribersSince, viewsSince, SF_ACCOUNT_OF } from './shorts';
import { HISTORY_8D, HITS_TOP, LOOP_CHANGELOG, LOOP_SNAPSHOT, VIRAL_LOOP } from './__fixtures__/shorts';

const full = (extra: Record<string, unknown> = {}, o: { history?: string; loopStatus?: string | null; loopChangelog?: string | null; loopSnapshot?: string | null; channels?: unknown; now?: number } = {}) =>
  buildShortsView({ status: j({ ...STATUS, ...extra }), channels: j(o.channels ?? CHANNELS), history: o.history ?? HISTORY_8D, loopStatus: o.loopStatus ?? null, loopChangelog: o.loopChangelog ?? null, loopSnapshot: o.loopSnapshot ?? null, probes: PROBES_OK, probeNote: null }, o.now ?? NOW);

describe('홈 개편 · history helpers (pure)', () => {
  const rows = parseHistory(HISTORY_8D).rows;
  const chans = parseChannels(j(CHANNELS), NOW).raw!.channels;
  it('latestViewsByVideo keeps the newest observation per video, fills from channels.json, and ignores channel-less reference rows', () => {
    const m = latestViewsByVideo(rows, chans);
    expect([...m.entries()].map(([id, o]) => [id, o.channelId, o.views])).toEqual([['h1yhOEI46fg', CH1, 2300], ['lp8Vay4jaoo', CH2, 1157], ['zCpK0B_jnnw', CH1, 545]]);
    expect(m.has('VFfjBXHu6Oo')).toBe(false);
    // no history at all: channels.json's own videos are the observations
    const only = latestViewsByVideo([], chans);
    expect([...only.values()].map((o) => o.views)).toEqual([545, 2300, 1157]);
    expect(latestViewsByVideo([], []).size).toBe(0);
  });
  it('viewsSince: latest minus the last observation at or before the cutoff; a video first seen after the cutoff counts from 0; partial when the history starts later', () => {
    const m = latestViewsByVideo(rows, chans);
    // 7 days before NOW (10-25 20:00 KST): baselines 1000 + 500, zCpK0B_jnnw is new → (2300-1000) + (1157-500) + 545
    expect(viewsSince(rows, m, NOW - 7 * 86_400_000)).toEqual({ views: 1300 + 657 + 545, since: '2026-10-25T11:00:00.000Z', partial: false });
    // today (KST midnight 11-01): baselines are the 10-31 rows → (2300-2100) + (1157-1100) + 545
    expect(viewsSince(rows, m, kstMidnight(NOW))).toMatchObject({ views: 200 + 57 + 545, partial: false });
    expect(viewsSince(rows, m, NOW - 7 * 86_400_000, CH2)).toMatchObject({ views: 657 });
    // the history starts after the cutoff: the delta runs from the first observation and says so
    expect(viewsSince(rows, m, Date.parse('2026-10-01T00:00:00Z'))).toMatchObject({ views: 2300 + 1157 + 545, since: '2026-10-25T11:00:00.000Z', partial: true });
    expect(viewsSince([], new Map(), 0)).toEqual({ views: null, since: null, partial: false });
  });
  it('subscribersSince sums only channels with a count now and at the cutoff (hidden counts never become 0)', () => {
    expect(subscribersSince(rows, chans, NOW - 7 * 86_400_000)).toBe(200); // CH2 1000 → 1200; CH1 hidden
    expect(subscribersSince(rows, chans, kstMidnight(NOW))).toBe(50);
    expect(subscribersSince([], chans, NOW)).toBeNull();
  });
  it('buildGoal: 90-day target from collected views, days from the first collector row, projection at this pace, no fake zero', () => {
    const g = buildGoal(rows, chans, latestViewsByVideo(rows, chans), NOW);
    expect(g).toMatchObject({ target: 10_000_000, windowDays: 90, label: '수집된 쇼츠 조회', collectedViews: 4002, collectedVideos: 3, channelsObserved: 2, channelsTotal: 3, channelTotalViews: null, subscribers: 1200, subscribersPublic: 1, startAt: '2026-10-25T11:00:00.000Z', daysElapsed: 8, daysLeft: 83, pct: 0.04, remaining: 9_995_998 });
    expect(g.projected).toBe(Math.round((4002 / 7) * 90));
    expect(g.today).toEqual({ views: 802, subscribers: 50, since: '2026-10-31T15:00:00.000Z', partial: false });
    expect(g.week.views).toBe(2502);
    expect(g.note).toContain('총조회를 숨겨');
    const empty = buildGoal([], [], new Map(), NOW);
    expect(empty).toMatchObject({ collectedViews: null, collectedVideos: 0, pct: null, remaining: null, projected: null, daysElapsed: null, daysLeft: null, today: { views: null, subscribers: null } });
    expect(empty.note).toContain('channels.json 없음');
  });
  it('accountOf: the owner map by channel id, by name as a fallback, never a guess; only the six logins appear', () => {
    expect(accountOf(CH1, '궁금한 1분')).toBe('max190927@gmail.com');
    expect(accountOf('UCunknown', '썰 한 스푼')).toBe('hwangmc88@gmail.com');
    expect(accountOf('UCunknown', '모르는 채널')).toBeNull();
    const emails = new Set(Object.values(SF_ACCOUNT_OF));
    expect([...emails].sort()).toEqual(['cbmax1909@gmail.com', 'hwangmc88@gmail.com', 'max190927@gmail.com', 'maxstand4444@gmail.com', 'maxstandx89@gmail.com', 'miixxx467@gmail.com']);
    expect(JSON.stringify(SF_ACCOUNT_OF)).not.toMatch(/creditscend/);
  });
});

describe('홈 개편 · the view', () => {
  it('each channel carries its login, collected views, 7-day views, best video, tomorrow count and one honest status', () => {
    const v = full({ hits_top: HITS_TOP, viral_loop: VIRAL_LOOP }, { loopChangelog: LOOP_CHANGELOG });
    const [c1, c2, c3] = v.channels;
    expect(c1).toMatchObject({ name: '궁금한 1분', lang: 'ko', accountEmail: 'max190927@gmail.com', collectedViews: 2845, collectedVideos: 2, views7d: 1845, tomorrowScheduled: 1, status: { level: 'ok', reason: null } });
    expect(c1!.bestVideo).toEqual({ id: 'h1yhOEI46fg', title: '그 전', views: 2300, url: 'https://www.youtube.com/shorts/h1yhOEI46fg', thumbnailUrl: 'https://i.ytimg.com/vi/h1yhOEI46fg/hqdefault.jpg' });
    expect(c2).toMatchObject({ accountEmail: 'max190927@gmail.com', collectedViews: 1157, views7d: 657, tomorrowScheduled: 1, status: { level: 'warn', reason: '수집 실패 · 이전 값 유지' } });
    expect(c3).toMatchObject({ accountEmail: 'hwangmc88@gmail.com', collectedViews: null, collectedVideos: 0, views7d: null, bestVideo: null, tomorrowScheduled: 0, status: { level: 'warn', reason: '내일(11-02) 예약 없음' } });
    // the placeholder status cannot say what tomorrow holds: null, not 0
    const p = buildShortsView({ status: j(PLACEHOLDER), channels: j(CHANNELS), history: HISTORY_8D, probes: PROBES_OK, probeNote: null }, NOW);
    expect(p.channels.map((c) => c.tomorrowScheduled)).toEqual([null, null, null]);
    expect(p.channels[0]!.status).toEqual({ level: 'ok', reason: null });
    expect(stripSecrets(v)).toEqual(v);
    expect(JSON.stringify(v)).not.toContain(HOME);
  });
  it('goal and the KPI agree; the goal survives an empty history by falling back to channels.json videos', () => {
    const v = full();
    expect(v.goal).toMatchObject({ collectedViews: 4002, daysElapsed: 8 });
    // no tile presents the summed 10M race: YPP is per channel
    expect(v.kpis.map((k) => k.label)).not.toContain('수집된 쇼츠 조회');
    expect(kpiOf(v, '가장 가까운 채널').value).toBe(v.ypp![0]!.name);
    const noHist = buildShortsView({ status: j(STATUS), channels: j(CHANNELS), history: null, probes: PROBES_OK, probeNote: null }, NOW);
    expect(noHist.goal).toMatchObject({ collectedViews: 4002, startAt: null, daysElapsed: null, projected: null, today: { views: null, partial: false } });
    expect(noHist.channels[0]!.collectedViews).toBe(2845);
  });
  it('breakouts: ours from hits_top with views ÷ channel median, competitors from the loop, and an honest 돌파 0 note', () => {
    const v = full({ hits_top: HITS_TOP, viral_loop: VIRAL_LOOP });
    expect(v.breakouts!.ours.map((b) => [b.videoId, b.channel, b.views, b.ratio])).toEqual([['h1yhOEI46fg', '궁금한 1분', 2300, 1.6], ['lp8Vay4jaoo', 'Curious Minute', 1157, 1], ['zCpK0B_jnnw', '궁금한 1분', 545, 0.4]]);
    expect(v.breakouts!.ours[0]!.thumbnailUrl).toBe('https://i.ytimg.com/vi/h1yhOEI46fg/hqdefault.jpg');
    expect(v.breakouts!.ourBreakoutCount).toBe(0);
    expect(v.breakouts!.note).toBe('우리 돌파 0 · 성숙 영상 34편 중');
    expect(v.breakouts!.competitors.map((b) => [b.channel, b.views, b.ratio])).toEqual([['Zack D. Films', 72343066, null], ['Zack D. Films', 60355326, 2.4]]);
    expect(v.breakouts!.competitors.every((b) => b.channelId === null)).toBe(true);
    // without hits_top the history's best stand in; without a loop block the count is unknown, not 0
    const h = full();
    expect(h.breakouts!.ours.map((b) => b.videoId)).toEqual(['h1yhOEI46fg', 'lp8Vay4jaoo', 'zCpK0B_jnnw']);
    expect(h.breakouts).toMatchObject({ ourBreakoutCount: null, competitors: [], note: '루프가 돌파를 아직 세지 않았어요' });
    expect(parseHitsTop(HITS_TOP).map((b) => b.videoId)).toEqual(['h1yhOEI46fg', 'lp8Vay4jaoo', 'zCpK0B_jnnw']);
    expect(parseHitsTop('nope')).toEqual([]);
  });
  it('viral loop: counts, rules by weight, next scoring 72 h / 7 d after the run, the changelog of the same run; a missing block is absent, a failed one keeps its errors', () => {
    const v = full({ viral_loop: VIRAL_LOOP }, { loopChangelog: LOOP_CHANGELOG });
    const l = v.viralLoop!;
    expect(l).toMatchObject({ updatedAt: '2026-10-31T21:30:01.000Z', status: 'ok', explorePct: 20, counts: { scored: 40, mature: 34, breakouts: 0, flops: 3, competitorBreakouts: 120, rules: 40, hypotheses: 60, tagged: 2 }, errors: [], error: null });
    expect(l.summary).toContain('우리 돌파 0');
    expect(l.topRules.map((r) => [r.id, r.action, r.weightDelta])).toEqual([['R-hook_shape-all_en-statement', 'boost', 0.4], ['R-hook_shape-all_ko-question', 'demote', -0.3], ['R-topic-animal-odd', 'boost', 0.1]]);
    expect(l.topRules[2]!.rationale).toBe('상태 기록 참고');
    expect(l.experiments).toEqual({ testing: 2, winning: [], losing: [], nextScore72h: '2026-11-03T21:30:01.000Z', nextScore7d: '2026-11-07T21:30:01.000Z' });
    expect(l.changes).toEqual(['훅 가중치 4건 변경 (gunggeum claim_q 0.67→0.76, curious claim_q 0.66→0.67, animal but_not 1.0→1.1 …)', '주제 백로그 2줄 재정렬 · 탐색 슬롯 8', '가설 60개 갱신', '돌파 게이트 55 보류 · 점수-조회수 근거 부족(채점된 성숙 영상 <8) — 기존 게이트 KR 55 / EN 45 유지']);
    expect(full().viralLoop).toBeUndefined();
    expect(full({ viral_loop: 'x' }).viralLoop).toBeNull();
    // status.json without the block but the loop's own file present: read from there; a changelog from another run is not attached
    const fb = full({}, { loopStatus: j(VIRAL_LOOP), loopChangelog: LOOP_CHANGELOG.replace(/2026-11-01T06:30:01/g, '2026-10-30T06:30:01') });
    expect(fb.viralLoop).toMatchObject({ counts: { breakouts: 0 }, changes: [] });
    expect(fb.breakouts!.competitors).toHaveLength(2);
    const failed = parseViralLoop({ ...VIRAL_LOOP, status: 'failed', errors: ['score step crashed: token=sk-EXAMPLE12345678'] })!;
    expect(failed.errors).toEqual(['score step crashed: token=…']);
    expect(parseViralLoop({ ...VIRAL_LOOP, status: 'failed', errors: [] })!.error).toBe('루프 상태 failed');
    expect(parseLoopChangelog(null)).toEqual({ at: null, changes: [] });
    expect(parseLoopChangelog('garbage\n')).toEqual({ at: null, changes: [] });
  });
  it('owner queue: only owner-only tasks count; paused IG chores, agent chores and answered decisions are set aside; open decisions sit second-tier', () => {
    const q = ownerQueueOf(parseFactoryBlockers(FACTORY), parseCrosspostTodo(CROSSPOST), parseBlockers(XP_BLOCKERS));
    expect(q.items.map((i) => [i.id, i.source])).toEqual([['archi-thumb-verify:archi-ddeudeo', 'crosspost'], ['music-license', 'blocker']]);
    expect(q.items[0]).toMatchObject({ title: '건축 뜯어보기 · 유튜브 휴대폰 인증', kind: 'task', channel: '건축 뜯어보기', url: 'https://www.youtube.com/@archi.ddeudeo' });
    expect(q.decisions.map((i) => i.id)).toEqual(['paid-gen', 'blender-vs-higgsfield', 'motion-test', 'en-google-account']);
    // set aside: unpushed-commits · mystery-test-review · crosspost-setup, six ig-youtube-link rows, x-fb-accounts (answered 보류); the ig-youtube-link blocker is the same chore already counted
    expect(q.excluded).toBe(3 + 6 + 1);
    expect(q.note).toBeNull();
    const v = full({ crosspost_todo: CROSSPOST, factory_blockers: FACTORY, blockers: XP_BLOCKERS });
    expect(v.ownerQueue!.items).toHaveLength(2);
    expect(v.channels.find((c) => c.name === '건축 뜯어보기')).toBeUndefined(); // fixture has no such channel row; the auth reason is tested below
    const withArchi = buildShortsView({ status: j({ ...STATUS, crosspost_todo: CROSSPOST }), channels: j({ ...CHANNELS, channels: [{ ...CHANNELS.channels[0], id: 'UCarchi00000000000000000', name: '건축 뜯어보기' }] }), history: null, probes: PROBES_OK, probeNote: null }, NOW);
    expect(withArchi.channels[0]!.status).toEqual({ level: 'warn', reason: '유튜브 휴대폰 인증' });
    const broken = ownerQueueOf(parseFactoryBlockers(FACTORY_FAILED), null, []);
    expect(broken).toMatchObject({ items: [], decisions: [], note: '막힌 작업 목록을 읽지 못해 빠졌을 수 있어요' });
    expect(ownerQueueOf(undefined, undefined, [])).toEqual({ items: [], decisions: [], excluded: 0, note: null });
  });
});

describe('홈 개편 · video titles from the loop snapshot', () => {
  const untitled = { ...CHANNELS, channels: CHANNELS.channels.map((c) => ('videos' in c ? { ...c, videos: (c.videos as { id: string }[]).map((v) => ({ id: v.id })) } : c)) };
  it('parseSnapshotTitles keeps id → title for well-formed video ids only; newestSnapshot picks the latest day file', () => {
    expect([...parseSnapshotTitles(j(LOOP_SNAPSHOT))]).toEqual([['h1yhOEI46fg', '물이 펄펄 끓는데 라면이 안 익는다? #shorts'], ['lp8Vay4jaoo', 'kept (snapshot)']]);
    expect(parseSnapshotTitles(null).size).toBe(0);
    expect(parseSnapshotTitles('{').size).toBe(0);
    expect(parseSnapshotTitles('[]').size).toBe(0);
    expect(newestSnapshot(['20261031.json', 'README.md', '20261101.json', '2026110.json'])).toBe('20261101.json');
    expect(newestSnapshot([])).toBeNull();
    expect(newestSnapshot(null)).toBeNull();
  });
  it('a best video older than channels.json keeps gets its title from the snapshot; channels.json and hits_top win where they overlap; nothing known → null, never the id', () => {
    const bare = full({}, { channels: untitled });
    expect(bare.channels[0]!.bestVideo).toMatchObject({ id: 'h1yhOEI46fg', title: null, views: 2300 });
    const snap = full({}, { channels: untitled, loopSnapshot: j(LOOP_SNAPSHOT) });
    expect(snap.channels[0]!.bestVideo).toMatchObject({ id: 'h1yhOEI46fg', title: '물이 펄펄 끓는데 라면이 안 익는다? #shorts' });
    expect(snap.breakouts!.ours.map((b) => b.title)).toEqual(['물이 펄펄 끓는데 라면이 안 익는다? #shorts', 'kept (snapshot)', null]);
    const both = full({}, { loopSnapshot: j(LOOP_SNAPSHOT) });
    expect(both.channels[0]!.bestVideo!.title).toBe('그 전');
    expect(both.channels[1]!.bestVideo!.title).toBe('kept');
    const hits = full({ hits_top: HITS_TOP }, { channels: untitled, loopSnapshot: j(LOOP_SNAPSHOT) });
    expect(hits.channels[0]!.bestVideo!.title).toBe(HITS_TOP[0]!.title);
  });
});

describe('buildYpp · 채널별 수익화 진행', () => {
  const rows = parseHistory(HISTORY_8D).rows;
  const chans = parseChannels(j(CHANNELS), NOW).raw!.channels;
  const obs = latestViewsByVideo(rows, chans);
  it('one row per channel with the three metrics; unknown stays null, never 0', () => {
    const y = buildYpp(chans, obs, null, NOW);
    expect(y).toHaveLength(3);
    const c2 = y.find((r) => r.channelId === CH2)!;
    expect(c2.subscribers).toMatchObject({ value: 1200, target: 1000, pct: 100, note: null });
    expect(c2.shorts).toMatchObject({ value: 1157, target: 10_000_000, pct: 0.01 });
    const c1 = y.find((r) => r.channelId === CH1)!;
    expect(c1.subscribers).toMatchObject({ value: null, pct: null, note: '미공개' });
    const c3 = y.find((r) => r.channelId === CH3)!;
    expect(c3.shorts).toMatchObject({ value: null, pct: null, note: '미수집' });
    // no longform block at all: unknown, not 0 hours
    expect(c3.longform).toMatchObject({ value: null, pct: null, note: '추정치 미수집' });
  });
  it('sorts by min(subPct, max(shortsPct, hoursPct)) with unknown as 0, then subscribers, then name', () => {
    const y = buildYpp(chans, obs, null, NOW);
    expect(y[0]).toMatchObject({ channelId: CH2, score: 0.01, bottleneck: 'watch', bottleneckText: '쇼츠·롱폼 시청이 남음' });
    // channels with an unknown sub count score 0 and do not outrank anyone with a known one
    expect(y.slice(1).every((r) => r.score === 0)).toBe(true);
    const mk = (id: string, name: string, subs: number | null) => ({ ...chans[0]!, id, name, subscribers: subs, videos: [] });
    const tie = buildYpp([mk('a', '나', 5), mk('b', '가', 5), mk('c', '다', 9), mk('d', '라', null)], new Map(), null, NOW);
    expect(tie.map((r) => r.name)).toEqual(['다', '가', '나', '라']);
    // enough subscribers but no watching scores 0; a little of both beats it
    const hi = { ...mk('h', '시청', 10), videos: [] };
    const big = new Map([['v1', { channelId: 'h', views: 9_000_000, atMs: NOW }]]);
    const sub = { ...mk('s', '구독', 1000), videos: [] };
    const r = buildYpp([hi, sub], big, null, NOW);
    expect(r.map((x) => x.name)).toEqual(['시청', '구독']); // 시청: min(1%, 90%) = 1; 구독: min(100%, 0) = 0
  });
  it('쇼츠: dated videos use the 90-day window; undated ones are kept but marked as a partial window', () => {
    const ch = { ...chans[0]!, id: 'x', name: 'X', videos: [{ id: 'old00000', title: null, views: 5, uploadedAt: new Date(NOW - 200 * 86_400_000).toISOString() }, { id: 'new00000', title: null, views: 5, uploadedAt: new Date(NOW - 10 * 86_400_000).toISOString() }] };
    const o = new Map([['old00000', { channelId: 'x', views: 700, atMs: NOW }], ['new00000', { channelId: 'x', views: 300, atMs: NOW }]]);
    const dated = buildYpp([ch], o, null, NOW)[0]!;
    expect(dated.shorts).toMatchObject({ value: 300, partial: false });
    const withUndated = buildYpp([ch], new Map([...o, ['und00000', { channelId: 'x', views: 50, atMs: NOW }]]), null, NOW)[0]!;
    expect(withUndated.shorts).toMatchObject({ value: 350, partial: true });
    expect(withUndated.shorts.note).toContain('업로드일 없는 영상 포함');
    expect(withUndated.shorts.note).toContain('부분적');
  });
  it('롱폼: Σ views × duration ÷ 3600 is labelled 추정치; missing views is 미수집, no published longform is an honest 0', () => {
    const lf = (published: { id: string; channelName: string; durationS: number | null; at?: string | null }[]) => ({ targetPerDay: null, doneToday: null, pending: [], queue: [], progress: null, published: published.map((p) => ({ title: null, url: null, state: null, plan: null, at: null, ...p })) });
    const ch = { ...chans[1]!, videos: [] };
    const o = new Map([['LF000001', { channelId: ch.id, views: 3600, atMs: NOW }]]);
    const y = buildYpp([ch], o, lf([{ id: 'LF000001', channelName: ch.name, durationS: 600 }]), NOW)[0]!;
    expect(y.longform).toMatchObject({ value: 600, target: 4000, pct: 15, partial: true });
    expect(y.longform.note).toContain('추정치');
    expect(y.shorts.value).toBeNull(); // the longform view is not counted as a Short
    const noViews = buildYpp([ch], new Map(), lf([{ id: 'LF000002', channelName: ch.name, durationS: 600 }]), NOW)[0]!;
    expect(noViews.longform).toMatchObject({ value: null, pct: null });
    expect(noViews.longform.note).toContain('추정치 미수집');
    const none = buildYpp([ch], new Map(), lf([]), NOW)[0]!;
    expect(none.longform).toMatchObject({ value: 0, pct: 0 });
    const old = buildYpp([ch], o, lf([{ id: 'LF000001', channelName: ch.name, durationS: 600, at: new Date(NOW - 400 * 86_400_000).toISOString() }]), NOW)[0]!;
    expect(old.longform.value).toBe(0); // outside the 365 days
  });
  it('never includes 한강펜트뷰, and the view carries the list', () => {
    const y = buildYpp([{ ...chans[0]!, name: '한강펜트뷰' }, chans[1]!], obs, null, NOW);
    expect(y.map((r) => r.name)).toEqual(['Curious Minute']);
    const v = full();
    expect(v.ypp!.map((r) => r.channelId)).toEqual([CH2, expect.any(String), expect.any(String)]);
    expect(JSON.stringify(v.ypp)).not.toContain('한강');
  });
});

describe('영상 벽 · recent and scheduled uploads with thumbnails (2026-11-17)', () => {
  it('recent is newest first with the latest views; scheduled is soonest first; ids give a link and a thumbnail', () => {
    const v = full();
    expect(v.wall!.recent.map((x) => [x.videoId, x.channel, x.kind, x.views])).toEqual([['zCpK0B_jnnw', '궁금한 1분', 'published', 545]]);
    expect(v.wall!.recent[0]).toMatchObject({ title: '오늘 올라간 것', url: 'https://www.youtube.com/shorts/zCpK0B_jnnw', thumbnailUrl: 'https://i.ytimg.com/vi/zCpK0B_jnnw/hqdefault.jpg', at: '2026-11-01T09:00:00.000Z' });
    expect(v.wall!.scheduled.map((x) => [x.videoId, x.channel, x.kind])).toEqual([['ep-043', 'Curious Minute', 'scheduled'], ['ep-042', '궁금한 1분', 'scheduled'], ['ep-050', '궁금한 1분', 'scheduled']]);
    // not collected yet: null, never 0
    expect(v.wall!.scheduled.every((x) => x.views === null)).toBe(true);
    expect(v.wall).toMatchObject({ publishedTotal: 1, viewsAt: '2026-11-01T10:40:00.000Z' });
  });
  it('a scheduled row whose time has passed is published; the same id is shown once; a row without an id has no link or thumbnail', () => {
    const v = full({
      scheduled: [{ channel_id: CH1, video_id: 'h1yhOEI46fg', title: '지난 예약', publish_at: '2026-11-01T12:00:00+09:00' }, { channel_id: CH3, video_id: null, title: '아이디 없음', publish_at: '2026-11-03T20:00:00+09:00' }],
      published: [{ channel_id: CH1, video_id: 'zCpK0B_jnnw', title: '오늘 올라간 것', published_at: '2026-11-01T18:00:00+09:00' }, { channel_id: CH1, video_id: 'h1yhOEI46fg', title: '중복', published_at: '2026-11-01T12:00:00+09:00' }],
    });
    expect(v.wall!.recent.map((x) => [x.videoId, x.title, x.views])).toEqual([['zCpK0B_jnnw', '오늘 올라간 것', 545], ['h1yhOEI46fg', '지난 예약', 2300]]);
    expect(v.wall!.publishedTotal).toBe(2);
    expect(v.wall!.scheduled).toEqual([{ videoId: null, channelId: CH3, channel: '썰 한 스푼', title: '아이디 없음', kind: 'scheduled', at: '2026-11-03T11:00:00.000Z', views: null, url: null, thumbnailUrl: null }]);
  });
  it('no status.json: an empty wall, not invented cards', () => {
    const v = buildShortsView({ status: null, channels: j(CHANNELS), history: null, probes: PROBES_OK, probeNote: null }, NOW);
    expect(v.wall).toEqual({ recent: [], scheduled: [], publishedTotal: 0, viewsAt: '2026-11-01T10:40:00.000Z' });
  });
});
