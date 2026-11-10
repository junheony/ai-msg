import { describe, expect, it, vi } from 'vitest';
import { collectYapping } from './yapping';
import { HUB_TIMEOUTS, HUB_URLS, type HubDeps } from './shared';
import { YAPPING_READ_SCRIPT } from './yapping-read';
import { yappingSourceSummary } from '../../shared/yapping';
import { risingFixture } from '../../../tests/fixtures/yapping-rising';
import { dailyFixture } from '../../../tests/fixtures/yapping-daily';
import { summaryFixture } from '../../../tests/fixtures/yapping-hub-summary';
import { tgStatusFixture, tgSummaryFixture } from '../../../tests/fixtures/yapping-telegram';
import { xOwnFixture } from '../../../tests/fixtures/yapping-xown';

const NOW = Date.parse('2026-11-01T17:00:00Z'); // 02:00 KST, previous posting service day
function projection() {
  return { at: new Date(NOW).toISOString(), day: '2026-11-01', errors: [], caps: { breaking: 5, report: 2, total: 7, replies: 40 }, plan: { day: '2026-11-01', breaking: 5, report: 1, posted: 6, reserved: 1 }, replies: 11, followers: { at: new Date(NOW - 300_000).toISOString(), followers: 505, delta_since_last_run: 0 }, channel: 'blockschool', posts: [1, 2, 3, 4].map((n) => ({ tweet_id: String(n), posted_at: new Date(NOW - n * 60_000).toISOString(), text: `게시물 ${n}` })), mirrors: [1, 2, 3, 4].map((n) => ({ tg_message_id: String(n), tg_posted_at: new Date(NOW - n * 60_000).toISOString(), headline: `미러 ${n}` })) };
}
function deps(data: unknown = projection()) {
  let now = NOW;
  const exec = vi.fn(async () => data === null ? null : JSON.stringify(data));
  const fetchJson = vi.fn<(url: string, timeout: number) => Promise<unknown>>(async (url: string) => {
    if (url === HUB_URLS.yappingDaily) return dailyFixture();
    if (url === HUB_URLS.yappingRising) return risingFixture();
    if (url === HUB_URLS.yappingTgStatus) return tgStatusFixture();
    // Not live until the bot is reloaded: the legacy path is the default.
    if (url === HUB_URLS.yappingHubSummary) throw new Error('HTTP 404');
    throw new Error('Unexpected HTTP endpoint');
  });
  const d: HubDeps = { exec, fetchJson, latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null, readText: async () => null, readTail: async () => null, listDir: async () => null, fileMtime: async () => null, systemdShow: async () => ({ LoadState: 'loaded', ActiveState: 'active', SubState: 'running' }), now: () => now, self: () => ({ uptimeMs: 0, sessions: 0, activeTurns: 0 }), host: 'test', home: '/home/test' };
  return { d, exec, fetchJson, advance: (ms: number) => { now += ms; } };
}
const kpi = (m: Awaited<ReturnType<typeof collectYapping>>, label: string) => m.page!.kpis.find((k) => k.label === label)!;

describe('auto-growth yapping collector', () => {
  it('keeps local counters and mode health when Rising times out', async () => {
    const { d, fetchJson } = deps();
    fetchJson.mockRejectedValue(new DOMException('private timeout detail', 'TimeoutError'));
    const m = await collectYapping(d);
    expect(m.state).toBe('ok');
    expect(kpi(m, '전체 게시').value).toBe('7 / 7');
    expect(m.rising).toMatchObject({ items: [], reason: '시간 초과' });
    expect(m.alerts).toEqual([]);
    expect(m.sources.find(source => source.name === '/api/rising')).toMatchObject({ ok: false, error: '시간 초과' });
  });
  it('shows real lane cap usage and midnight replies with 3 independent public X/TG links', async () => {
    const { d, exec, fetchJson } = deps();
    const m = await collectYapping(d);
    expect(m.state).toBe('ok');
    expect(kpi(m, '속보').value).toBe('5 / 5');
    expect(kpi(m, '리포트').value).toBe('1 / 2');
    expect(kpi(m, '전체 게시')).toMatchObject({ value: '7 / 7', hint: '완료 6 · 예약 1 (일반 QT 포함)' });
    expect(kpi(m, '답글').value).toBe('11 / 40');
    expect(kpi(m, '팔로워 변화')).toMatchObject({ value: '+5' });
    expect(kpi(m, '팔로워 변화').hint).toContain('7일 전 대비 +29');
    expect(kpi(m, '조회수 변화')).toMatchObject({ value: '+892' });
    expect(kpi(m, '조회수 변화').hint).toContain('7일 전 대비 +262');
    expect(kpi(m, '조회수 변화').hint).toContain('날짜별 원글 조회수 차이');
    expect(m.daily?.rows).toHaveLength(30);
    const [x, tg] = m.page!.sections;
    if (x?.kind !== 'table' || tg?.kind !== 'table') throw Error('missing feeds');
    expect(x.rows).toHaveLength(3); expect(tg.rows).toHaveLength(3);
    expect(x.rows[0]![2]).toBe('https://x.com/cblabx/status/1');
    expect(tg.rows[0]![2]).toBe('https://t.me/blockschool/1');
    expect(m.page!.sections.some((s) => /로테이션|초안/.test(s.title))).toBe(false);
    expect(fetchJson).toHaveBeenCalledTimes(4);
    expect(fetchJson).toHaveBeenCalledWith(HUB_URLS.yappingTgStatus, HUB_TIMEOUTS.default);
    expect(m.telegram?.today.success).toBe(4);
    expect(fetchJson).toHaveBeenCalledWith(HUB_URLS.yappingHubSummary, HUB_TIMEOUTS.yappingSummary);
    expect(fetchJson).toHaveBeenCalledWith(HUB_URLS.yappingRising, HUB_TIMEOUTS.default);
    expect(fetchJson).toHaveBeenCalledWith(HUB_URLS.yappingDaily, HUB_TIMEOUTS.default);
    expect(exec).toHaveBeenCalledWith('python3', ['-c', YAPPING_READ_SCRIPT, '/home/test/yapping-bot', String(NOW)], { timeoutMs: 1800 });
    expect(JSON.stringify(m)).not.toContain('/home/test');
  });
  it('never conflates actual posted total with lane totals, flags cap overruns', async () => {
    const p = projection(); p.plan.posted = 8; p.plan.reserved = 0;
    const { d } = deps(p); const m = await collectYapping(d);
    expect(kpi(m, '전체 게시').value).toBe('8 / 7');
    expect(m.alerts).toContainEqual({ level: 'bad', text: '전체 게시 8건 · 현재 한도 7건 초과' });
  });
  it('missing projection is explicit and never throws or invents zero counts', async () => {
    const { d } = deps(null); const m = await collectYapping(d);
    expect(m.state).toBe('unknown');
    expect(m.page!.kpis.slice(0, 4).every((k) => k.value === '데이터 없음')).toBe(true);
    expect(kpi(m, '팔로워 변화').value).toBe('+5');
    expect(JSON.stringify(m)).not.toContain('—/—');
    expect(m.alerts).toEqual([]);
    expect(m.sources[0]!.ok).toBe(false);
  });
  it('caches for30s and keeps timestamped muted last-good values when transport fails', async () => {
    const { d, exec, advance } = deps();
    await collectYapping(d); await collectYapping(d);
    expect(exec).toHaveBeenCalledTimes(1);
    advance(31_000); exec.mockResolvedValueOnce(null);
    const m = await collectYapping(d);
    expect(kpi(m, '속보')).toMatchObject({ value: '5 / 5', status: 'info' });
    expect(kpi(m, '속보').hint).toContain('마지막 정상');
    expect(m.state).toBe('warn');
    expect(m.sources[0]!.ok).toBe(false);
  });
  it('does not reuse previous service day counts or previous calendar day reply counts', async () => {
    const { d, advance, exec } = deps(); await collectYapping(d);
    advance(26 * 3_600_000); exec.mockResolvedValueOnce(null);
    const m = await collectYapping(d);
    expect(kpi(m, '속보').value).toBe('데이터 없음');
    expect(kpi(m, '답글').value).toBe('데이터 없음');
  });
  it('uses daily follower observations instead of previous-run deltas and preserves real zeros', async () => {
    const { d, fetchJson } = deps();
    const rows = dailyFixture(); rows[29]!.followers = rows[28]!.followers; rows[29]!.views = 0;
    fetchJson.mockImplementation(async url => { if (url === HUB_URLS.yappingHubSummary) throw new Error('HTTP 404'); return url === HUB_URLS.yappingDaily ? rows : risingFixture(); });
    const m = await collectYapping(d);
    expect(kpi(m, '팔로워 변화').value).toBe('0');
    expect(kpi(m, '조회수 변화').value).toBe('0');
    expect(kpi(m, '팔로워 변화').hint).toContain('오늘 − 어제');
  });
  it('null daily followers never become zero while independent views remain available', async () => {
    const { d, fetchJson } = deps();
    const rows = dailyFixture(); rows[29]!.followers = null;
    fetchJson.mockImplementation(async url => { if (url === HUB_URLS.yappingHubSummary) throw new Error('HTTP 404'); return url === HUB_URLS.yappingDaily ? rows : risingFixture(); });
    const m = await collectYapping(d);
    expect(kpi(m, '팔로워 변화').value).toBe('데이터 없음');
    expect(kpi(m, '조회수 변화').value).toBe('+892');
  });
  it('daily timeout leaves local counters, Rising and mode health independent', async () => {
    const { d, fetchJson } = deps();
    fetchJson.mockImplementation(async url => {
      if (url === HUB_URLS.yappingDaily) throw new DOMException('private upstream', 'TimeoutError');
      if (url === HUB_URLS.yappingHubSummary) throw new Error('HTTP 404');
      return risingFixture();
    });
    const m = await collectYapping(d);
    expect(m.state).toBe('ok');
    expect(kpi(m, '전체 게시').value).toBe('7 / 7');
    expect(kpi(m, '팔로워 변화').value).toBe('데이터 없음');
    expect(kpi(m, '조회수 변화').value).toBe('데이터 없음');
    expect(m.rising?.items).toHaveLength(10);
    expect(m.daily).toEqual({ rows: [], reason: '시간 초과' });
    expect(m.sources.find(source => source.name === '/api/metrics/daily')).toMatchObject({ ok: false, error: '시간 초과' });
  });
  it('accepts numeric Telegram message ids without inventing links for malformed ids', async () => {
    const p = projection();
    const m = await collectYapping(deps({ ...p, mirrors: [{ tg_message_id: 123, tg_posted_at: p.at, headline: 'numeric mirror' }, { tg_message_id: 'not-an-id', tg_posted_at: p.at, headline: 'invalid' }] }).d);
    expect(m.page!.sections[1]).toMatchObject({ rows: [[p.at, 'numeric mirror', 'https://t.me/blockschool/123']] });
  });
  it('does not emit unsafe links or private Telegram destinations', async () => {
    const p = projection(); p.channel = '-100123'; p.posts[0]!.tweet_id = 'javascript:alert(1)';
    const m = await collectYapping(deps(p).d);
    expect(JSON.stringify(m)).not.toContain('javascript:');
    expect(JSON.stringify(m)).not.toContain('-100123');
    expect(m.page!.sections[1]).toMatchObject({ rows: [], note: '데이터 없음 · 공개 채널 또는 미러 게시 기록 없음' });
  });
  it('does not import bot code or use write-capable sqlite connection', () => {
    expect(YAPPING_READ_SCRIPT).toContain("+'?mode=ro'");
    expect(YAPPING_READ_SCRIPT).toContain('PRAGMA query_only=ON');
    expect(YAPPING_READ_SCRIPT).not.toMatch(/from app|import app|INSERT|UPDATE|DELETE|kv_set|autopilot/);
    expect(YAPPING_READ_SCRIPT).toContain("('qt_auto_plan',)");
  });
});

describe('hub_summary in the collector', () => {
  const withSummary = (raw: unknown) => {
    const t = deps();
    t.fetchJson.mockImplementation(async (url) => url === HUB_URLS.yappingHubSummary ? raw : url === HUB_URLS.yappingDaily ? dailyFixture() : risingFixture());
    return t;
  };
  it('404 keeps the whole legacy path: local caps, /api/rising, daily, and an honest pending summary', async () => {
    const { d } = deps();
    const m = await collectYapping(d);
    expect(m.state).toBe('ok');
    expect(kpi(m, '답글').value).toBe('11 / 40');
    expect(m.rising?.items[0]?.author).toBe('@fixture_1');
    expect(m.summary?.reason).toBe('채널 성장 요약 API 대기 중');
    expect(m.summary?.actions).toEqual({ ok: false, reason: '채널 성장 요약 API 대기 중' });
    expect(m.sources.find((s) => s.name === '/api/hub_summary')).toMatchObject({ ok: false, error: '채널 성장 요약 API 대기 중 · HTTP 404' });
    expect(yappingSourceSummary(m.sources)).toBe('채널 성장 요약 API 대기 중 · 나머지 소스 연결됨');
    expect(JSON.stringify(m.summary)).not.toMatch(/: 0[,}]/);
  });
  it('happy path: summary numbers win for 속보/답글, its Rising list replaces /api/rising, local lanes stay', async () => {
    const raw = summaryFixture();
    const m = await collectYapping(withSummary(raw).d);
    expect(kpi(m, '답글').value).toBe(`${raw.replies.done_today} / ${raw.replies.daily_cap}`);
    expect(kpi(m, '속보').value).toBe(`${raw.posts.breaking.today} / ${raw.posts.breaking.cap}`);
    expect(kpi(m, '리포트').value).toBe('1 / 2');
    expect(m.metrics['답글']).toBe(kpi(m, '답글').value);
    expect(m.rising?.items[0]?.author).toBe(raw.rising.items.find((i: { rank: number }) => i.rank === 1).author);
    expect(m.summary?.replies.ok && m.summary.posts.ok && m.summary.actions.ok && m.summary.sourcing.ok && m.summary.health.ok).toBe(true);
    expect(m.sources.find((s) => s.name === '/api/hub_summary')?.ok).toBe(true);
    expect(m.page!.kpis.filter((k) => k.label === '답글')).toHaveLength(1);
  });
  it('a broken section stays scoped and falls back to the local counter for that cap', async () => {
    const raw = summaryFixture(); raw.replies = { error: 'Traceback (most recent call last)' };
    const m = await collectYapping(withSummary(raw).d);
    expect(m.summary?.replies).toEqual({ ok: false, reason: '데이터 없음 · 채널 성장이 이 항목을 계산하지 못함' });
    expect(kpi(m, '답글').value).toBe('11 / 40');
    expect(m.summary?.posts.ok).toBe(true);
    expect(JSON.stringify(m)).not.toContain('Traceback');
  });
  it('a disconnected writing engine is one calm warning', async () => {
    const raw = summaryFixture(); raw.health.llm = false;
    const m = await collectYapping(withSummary(raw).d);
    expect(m.alerts).toContainEqual({ level: 'warn', text: '글쓰기 엔진 연결 끊김 · 새 게시·답글 작성이 멈출 수 있음' });
    expect(m.state).toBe('warn');
  });
});

describe('Telegram and X own content in the collector', () => {
  const live = (raw: unknown) => {
    const t = deps();
    t.fetchJson.mockImplementation(async (url) => url === HUB_URLS.yappingHubSummary ? raw : url === HUB_URLS.yappingTgStatus ? tgStatusFixture() : url === HUB_URLS.yappingDaily ? dailyFixture() : risingFixture());
    return t;
  };
  it('hub_summary.telegram present: the section comes from the summary, tg_status is only the backup', async () => {
    const raw = summaryFixture(); raw.telegram = tgSummaryFixture();
    const m = await collectYapping(live(raw).d);
    expect(m.telegram?.origin).toBe('summary');
    expect(m.telegram?.pending.value).toBe(0);
    expect(m.telegram?.issues.origin).toBe('summary');
  });
  it('hub_summary without telegram: the section falls back to tg_status', async () => {
    const m = await collectYapping(live(summaryFixture()).d);
    expect(m.telegram?.origin).toBe('derived');
    expect(m.telegram?.today.success).toBe(4);
    expect(m.telegram?.pending.value).toBeNull();
    expect(m.telegram?.issues.origin).toBe('review');
  });
  it('hub_summary down: Telegram still from tg_status, X own content says why and invents nothing', async () => {
    const { d } = deps();
    const m = await collectYapping(d);
    expect(m.telegram?.origin).toBe('derived');
    expect(m.xOwn?.origin).toBe('none');
    expect(m.xOwn?.reason).toBe('채널 성장 요약 API 대기 중');
    expect(m.xOwn?.today.posted.value).toBeNull();
  });
  it('X own content never reads /api/tg_status: summary down + Telegram up leaves every X figure 미수집', async () => {
    const t = deps();
    t.fetchJson.mockImplementation(async (url) => { if (url === HUB_URLS.yappingHubSummary) throw new Error('timeout'); return url === HUB_URLS.yappingTgStatus ? tgStatusFixture() : url === HUB_URLS.yappingDaily ? dailyFixture() : risingFixture(); });
    const m = await collectYapping(t.d);
    expect(m.telegram?.today.success).toBe(4);
    const x = m.xOwn!;
    expect(x.origin).toBe('none');
    expect([x.today.posted, x.today.cap, x.today.prepared, x.today.failed, ...Object.values(x.metrics)].every((v) => v.value === null)).toBe(true);
    expect([x.stage, x.plan, x.recent, x.tests]).toEqual([null, null, null, null]);
  });
  it('X own content: counts 미수집 without x_own (no lane fallback), the planned section when it is sent', async () => {
    let m = await collectYapping(live(summaryFixture()).d);
    expect(m.xOwn).toMatchObject({ origin: 'derived', stage: null, today: { posted: { value: null }, cap: { value: null }, prepared: { value: null }, failed: { value: null } } });
    const raw = summaryFixture(); raw.x_own = xOwnFixture();
    m = await collectYapping(live(raw).d);
    expect(m.xOwn).toMatchObject({ origin: 'summary', stage: 'testing', today: { posted: { value: 1 } } });
  });
});

describe('collapsed source summary', () => {
  it('groups6/7 API timeouts once and keeps genuine data sources separate', () => {
    const sources = Array.from({ length: 7 }, (_, i) => ({ name: `/api/${i}`, ok: i === 6, ms: 3000, ...(i === 6 ? {} : { error: '시간 초과' }) }));
    expect(yappingSourceSummary([...sources, { name: 'systemd', ok: true, ms: 0 }])).toBe('채널 성장 API 응답 느림 (6/7)');
    expect(yappingSourceSummary([{ name: '기록', ok: false, ms: 0, error: '없음' }])).toBe('소스 확인 필요 (1/1)');
  });
  it('names the hub summary when it is the missing or slow piece', () => {
    const ok = { name: '/api/rising', ok: true, ms: 1 };
    expect(yappingSourceSummary([{ name: '/api/hub_summary', ok: false, ms: 4000, error: '채널 성장 요약 API 응답 느림 · 시간 초과' }, ok])).toBe('채널 성장 요약 API 응답 느림 · 나머지 소스 연결됨');
    expect(yappingSourceSummary([{ name: '/api/hub_summary', ok: false, ms: 0, error: '채널 성장 요약 API 대기 중 · HTTP 404' }, { name: 'systemd', ok: false, ms: 0, error: '서비스 정지' }, ok])).toBe('채널 성장 요약 API 대기 중 · 그 외 소스 확인 필요 (1/2)');
    expect(yappingSourceSummary([{ name: '/api/hub_summary', ok: true, ms: 3 }, ok])).toBe('채널 성장 요약 API · 로컬 운영 기록 연결됨');
  });
});
