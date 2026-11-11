import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HubSection } from '../../shared/hub-types';
import { collectNexus, hrefOf, kstIso, mapNexusHome, NEXUS_LIMITS, panelCoinSources } from './nexus';
import { HUB_TIMEOUTS, HUB_URLS, SECRET_FIELD_RE, SLOW_CACHE_MS, SLOW_ERROR_RETRY_MS, stripSecrets, type HubDeps } from './shared';

const NOW = Date.parse('2026-10-30T13:00:00Z'); // 22:00 KST
const S = NOW / 1000;
const DASH = 'http://dash.example:3005';

function deps(urls: Partial<Record<keyof typeof HUB_URLS, unknown>>, links?: HubDeps['links']): HubDeps {
  const byUrl = new Map<string, unknown>(Object.entries(HUB_URLS).map(([k, url]) => [url, urls[k as keyof typeof HUB_URLS]]));
  return {
    fetchJson: async (url) => { const a = byUrl.get(url); if (a instanceof Error) throw a; if (a === undefined) throw new Error('fetch failed: ECONNREFUSED'); return a; },
    latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null, readText: async () => null, readTail: async () => null, listDir: async () => null, fileMtime: async () => null, systemdShow: async () => null,
    now: () => NOW, self: () => ({ uptimeMs: 1000, sessions: 0, activeTurns: 0 }), host: 'h', home: '/home/max', ...(links ? { links } : {}),
  };
}

const ENGINE = {
  running: true, dry_run: true,
  strategies: { kr_gap: { enabled: true, running: true, scan_count: 100, signal_count: 5, execution_count: 1, last_scan: S - 30, scan_interval: 60, open_positions: 0 } },
  risk: { emergency_stop: false, cooldown_active: false, daily_pnl: 12.5, daily_pnl_pct: 0.1, open_positions: 0, total_exposure_usd: 0, current_capital: 10000, kill_switches: { daily_pnl_threshold_pct: -5, current_collateral_ratio: 2, min_collateral_ratio: 1.2, max_consecutive_fails: 5, consecutive_fails: {} } },
  exchanges: ['upbit', 'bithumb'], chains: ['ETH'],
};

/** A home as :3005 answers it (the live shape), with a few secrets and odd values sprinkled in. */
function home(over: Record<string, unknown> = {}): Record<string, unknown> {
  const action = (i: number, extra: Record<string, unknown> = {}) => ({ id: `a:${i}`, kind: 'ops', source: 'ops', verdict: '고장', tone: 'bad', title: `고장 ${i} in /home/max/x.service`, action: '로그 보고 고친다', href: '/sys', nums: [{ k: '진짜', v: '13/29' }, { k: '채점', v: '29' }], detail: 'd', decide_title: 'dt', fold: true, ...extra });
  return {
    ok: true, ts: S - 20, late: [], prev_age: {},
    inbox: {
      ok: true, ts: S - 21,
      head: { armed_n: 0, kill: false, gap_age_s: 33.9, failed_nexus: 2, failed_all: 13 },
      actions: [
        action(1), action(2, { tone: 'warn', fold: null, source: 'crime_cex', kind: 'wallet', href: '/crime?sym=FET', api_key: 'SECRET1' }),
        action(3, { tone: 'info', fold: false, href: 'https://x.example/p', nums: ['plain'] }), action(4, { href: 'javascript:alert(1)' }), action(5, { href: '//evil.example/x' }),
        ...Array.from({ length: 30 }, (_, i) => action(10 + i)),
      ],
      near: [{ sym: 'ELF', buy: 'htx', sell: 'gate', gap_pct: 22.63, net_pct: null, depth_usd: 3.5, gate: 'route', why: '경로 막힘/미상', route_why: 'HTX 출금중지', suspect: true, since: S - 7200 }],
      funnel: { total: 197, route: 142, ident: 9, depth: 10, net: 36, pass: 0 },
      best_24h: { sym: 'PUNDIX', buy: 'kucoin', sell: 'upbit', net: 15.28, ts: S - 3600 },
      ops: [{ tone: 'bad', cat: '고장', title: 'x.service 실패', detail: 'why', ts: S - 300, href: '/sys', cmd: 'journalctl -u x', act: '고친다', yes: '고쳤음', no: '안 씀' }, { tone: 'q', cat: '키', title: '빗썸 키 점검', detail: 'd', href: '/exec', cmd: 'python3 go_live.py', act: 'a', yes: 'y', no: 'n', choices: ['a', 'b'] }],
      sources: { execgap: { ok: true } },
    },
    kr: { ok: true, age_s: 54, fresh: true, min_net: 5, best_net: 0.12, best_sym: 'CRO' },
    listing: { ok: true, age_s: 29.6, n_seen: 311, upcoming: [], pending: [{ sym: 'P' }], recent: [{ key: 'upbit:6714', ex: 'upbit', sym: 'NIL', kind: '마켓추가', network: 'Ethereum', notice_ts: S - 86400, open_ts: S - 86000, hedge_perp: true, m10: -0.08, m30: -0.09 }] },
    market: { btc: { v: -5, px: 77252.96 }, alt: { v: -6.479, n: 679 }, kimp: { v: 0.0008, n: 198 }, pulse_age_s: 30, blocked: { upbit: 42, bithumb: 57, why: {} } },
    peg: { bank: 1338.04, upbit_usdt: 1345, age_s: 10, tprem: 0.52 },
    halts: [{ ex: 'upbit', cur: 'XRP', state: 'paused', since: S - 600 }], halts_age_s: 246,
    wallet: {
      ok: true, kol_ok: true, kol_age_s: 41.9, persons24: 74, usd24: 49980429,
      feed: Array.from({ length: 40 }, (_, i) => ({ t: S - 60 * i, kind: i % 3 ? 'kol' : 'team', who: `who${i}`, sym: 'ONDO', usd: 1000 * i, venue: 'upbit', kr: true, wallet_address: '0xdead' })),
      coins: Array.from({ length: 20 }, (_, i) => ({ sym: `C${i}`, persons: i, usd: 100 * i })),
      deposits_hidden_n: 34, deposits_min_usd: 50000, deposit_residual: [{ store: 's' }],
    },
    score: { ok: true, age_s: 37, rows: Array.from({ length: 25 }, (_, i) => ({ key: `sig${i}`, name: `신호 ${i} (sig${i})`, hit: i, scored: 10, hit_pct: i * 10, med_usd_1k: i - 5, verdict: '된다', policy: 'send' })) },
    today: { real: [{ t: S - 1000, sym: 'KERNEL', route: 'kr_gap', net1k: 17.18, why: '이체 도착 후에도 순 +1.72%' }], armed_n: 0, day_start: S - 36000 },
    band: { t0: S - 36000, t1: S + 7200, now: S, bin_s: 600, bins: Array.from({ length: 300 }, (_, i) => ({ t: S - 36000 + 600 * i, max: 1 + (i % 5) / 10, sym: '0G', buy: 'bithumb', sell: 'upbit' })), bins_age_s: 54 },
    ...over,
  };
}
const section = (secs: HubSection[], title: RegExp): HubSection | undefined => secs.find((s) => title.test(s.title));

describe('mapNexusHome', () => {
  const h = mapNexusHome(home(), DASH);
  it('keeps hrefs only when http(s) or site-relative, rewriting paths onto the dashboard', () => {
    expect(hrefOf('/sys', DASH)).toBe(`${DASH}/sys`);
    expect(hrefOf('https://x.example/p', DASH)).toBe('https://x.example/p');
    expect(hrefOf('javascript:alert(1)', DASH)).toBeNull();
    expect(hrefOf('//evil.example/x', DASH)).toBeNull();
    expect(hrefOf(42, DASH)).toBeNull();
    expect(h.actions[0]!.href).toBe(`${DASH}/sys`);
    expect(h.actions[1]!.href).toBe(`${DASH}/crime?sym=FET`);
    expect(h.actions[2]!.href).toBe('https://x.example/p');
    expect(h.actions[3]!.href).toBeNull();
    expect(h.actions[4]!.href).toBeNull();
    expect(h.ops[0]!.href).toBe(`${DASH}/sys`);
  });
  it('bounds every array and scrubs strings (home paths blanked)', () => {
    expect(h.actions.length).toBe(NEXUS_LIMITS.actions);
    expect(h.flows.feed.length).toBe(NEXUS_LIMITS.feed);
    expect(h.flows.coins.length).toBe(NEXUS_LIMITS.coins);
    expect(h.score.rows.length).toBe(NEXUS_LIMITS.score);
    expect(h.band.bins.length).toBe(NEXUS_LIMITS.bins);
    expect(JSON.stringify(h)).not.toContain('/home/max');
    expect(h.actions[0]!.title).toBe('고장 1 in …');
  });
  it("builds today summary + 24h activity feed with dash hrefs", () => {
    expect(h.summary).toMatchObject({ listings: expect.any(Number), alerts_important: expect.any(Number), system_issues: expect.any(Number) });
    expect(h.summary.ddari_pnl_usd === null || typeof h.summary.ddari_pnl_usd === "number").toBe(true);
    expect(Array.isArray(h.activity)).toBe(true);
    expect(h.activity.length).toBeGreaterThan(0);
    expect(h.activity.length).toBeLessThanOrEqual(NEXUS_LIMITS.feed);
    for (const it of h.activity) {
      expect(it).toEqual(expect.objectContaining({ cat: expect.any(String), title: expect.any(String), tone: expect.any(String) }));
      if (it.href) expect(it.href.startsWith(DASH) || it.href.startsWith("http")).toBe(true);
      expect(it.href ?? "").not.toMatch(/:3000|127\.0\.0\.1/);
    }
    expect(h.tabs.every((t) => t.href.startsWith(DASH))).toBe(true);
  });

  it('maps the live shapes: nums → strings, fold → fix, near rows and best_24h → text, epoch → ISO, arrays → counts', () => {
    expect(h.actions[0]!.nums).toEqual(['진짜 13/29', '채점 29']);
    expect(h.actions[2]!.nums).toEqual(['plain']);
    expect(h.actions[0]!.fold).toBe('fix');
    expect(h.actions[1]!.fold).toBeNull();
    expect(h.actions[2]!.fold).toBeNull();
    expect(h.near[0]).toMatchObject({ kind: 'near', title: 'ELF HTX→게이트', tone: 'warn', verdict: '경로 막힘/미상', action: 'HTX 출금중지', nums: ['갭 +2,263bp', '순 모름', '깊이 $3.50'] });
    expect(h.best_24h).toBe('PUNDIX 쿠코인→업비트 +1,528bp · 10-30 21:00');
    expect(h.ts).toBe(new Date((S - 20) * 1000).toISOString());
    expect(h.ops[0]!.ts).toBe(new Date((S - 300) * 1000).toISOString());
    expect(h.band.bins[0]!.t).toBe(new Date((S - 36000) * 1000).toISOString());
    expect(h.listing.upcoming).toBe(0);
    expect(h.listing.pending).toBe(1);
    expect(h.listing.recent[0]).toMatchObject({ ex: 'upbit', sym: 'NIL', hedge_perp: '가능', m10: -0.08 });
    expect(h.halts).toEqual(['업비트 XRP 입출금 중단 21:50~']);
    expect(h.market.blocked).toBeNull();
    expect(h.market.blocked_n).toEqual({ upbit: 42, bithumb: 57 });
    expect(h.late).toBe(false);
    expect(h.score.rows[3]).toMatchObject({ sig: 'sig3', name: '신호 3 (sig3)', hit: 3, scored: 10, hit_pct: 30, med_usd_1k: -2 });
    expect(h.flows).toMatchObject({ persons24: 74, usd24: 49980429, deposits_hidden_n: 34, deposits_min_usd: 50000 });
    expect(h.flows.feed[1]).toMatchObject({ kind: 'kol', who: 'who1', sym: 'ONDO', usd: 1000, venue: 'upbit', kr: true });
  });
  it('drops the dashboard\'s decision knobs (cmd/act/yes/no/choices) from ops and every secret-named field', () => {
    const json = JSON.stringify(h);
    for (const k of ['"cmd"', '"act"', '"yes"', '"no"', '"choices"', 'journalctl', 'go_live', 'SECRET1', '0xdead', 'api_key', 'wallet_address', 'decide_title']) expect(json).not.toContain(k);
    expect(Object.keys(h.ops[0]!).sort()).toEqual(['cat', 'detail', 'href', 'title', 'tone', 'ts']);
  });
  it('survives stripSecrets unchanged: no NexusHome field name matches SECRET_FIELD_RE', () => {
    expect(SECRET_FIELD_RE.test('wallet')).toBe(true);
    expect(SECRET_FIELD_RE.test('key')).toBe(true);
    const stripped = stripSecrets(h);
    expect(stripped).toEqual(h);
    expect(stripped.flows.feed.length).toBe(NEXUS_LIMITS.feed);
    expect(stripped.score.rows[0]!.sig).toBe('sig0');
    const names = new Set<string>();
    const walk = (v: unknown): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { names.add(k); walk(x); } };
    walk(h);
    expect([...names].filter((k) => SECRET_FIELD_RE.test(k))).toEqual([]);
  });
  it('sets the five tabs as outside links on the dashboard, 지금 first', () => {
    expect(h.tabs).toEqual([{ label: '지금', href: `${DASH}/` }, { label: '상장', href: `${DASH}/listing` }, { label: '갭', href: `${DASH}/arb` }, { label: '지갑', href: `${DASH}/coins` }, { label: '더보기', href: `${DASH}/alerts` }]);
  });
  it('tolerates an empty or odd home (nothing throws; arrays empty; late as a list)', () => {
    const e = mapNexusHome({}, DASH);
    expect(e.actions).toEqual([]); expect(e.band.bins).toEqual([]); expect(e.ts).toBeNull(); expect(e.late).toBe(false); expect(e.flows.feed).toEqual([]);
    const l = mapNexusHome({ late: ['inbox', 'market'], inbox: 'nope', band: { bins: [{ t: 'bad' }, { t: S }] } }, DASH);
    expect(l.late).toBe(true); expect(l.late_what).toEqual(['inbox', 'market']); expect(l.band.bins.length).toBe(1);
  });
});

describe('collectNexus', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('E1: the 따리 DRY python read goes through deps.exec (async, cached a minute), not a synchronous child process', async () => {
    const calls: string[][] = [];
    const d = { ...deps({ nexus: ENGINE, nexusHome: home() }), exec: async (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return JSON.stringify({ realized: 3.5, unrealized: -1, total: 2.5, label: '따리 DRY' }); } };
    const m1 = await collectNexus(d);
    const m2 = await collectNexus(d);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('/usr/bin/python3');
    expect(m1.nexus!.summary).toMatchObject({ ddari_pnl_usd: 2.5, ddari_realized_usd: 3.5, ddari_unrealized_usd: -1, ddari_label: '따리 DRY' });
    expect(m2.nexus!.summary.ddari_pnl_usd).toBe(2.5);
    const failed = await collectNexus({ ...deps({ nexus: ENGINE, nexusHome: home() }), exec: async () => null });
    expect(failed.nexus!.summary.ddari_label).toBe('따리 DRY 집계 실패');
    // without exec (pure mapping) nothing is run at all
    expect(mapNexusHome(home(), DASH).summary.ddari_label).toBeNull();
  });

  it('puts the home on mode.nexus with both sources, no 요약 kv (the home says it) and the engine sections collapsed', async () => {
    const m = await collectNexus(deps({ nexus: ENGINE, nexusHome: home() }, { nexus: 'http://dash.example:3005/' }));
    expect(m.state).toBe('warn');
    expect(m.tag).toBe('DRY RUN');
    expect(m.nexus).toBeDefined();
    expect(m.nexus!.actions.length).toBe(NEXUS_LIMITS.actions);
    expect(m.nexus!.tabs[1]!.href).toBe('http://dash.example:3005/listing');
    expect(m.sources.map((s) => [s.name, s.ok])).toEqual([['engine /api/status', true], ['dashboard /api/v2/home', true]]);
    expect(m.page!.headline).toContain('할 일 20');
    expect(m.page!.decision).toContain('고장·알람');
    const secs = m.page!.sections;
    expect(section(secs, /^요약$/)).toBeUndefined();
    expect(m.page!.kpis.map((k) => k.label)).toEqual(['할 일', '국내갭 최고', '전략 실행', '신호 / 체결', '일간 손익', '열린 포지션']);
    expect(section(secs, /전략/)).toMatchObject({ kind: 'table' });
    expect(section(secs, /전략/)!.open).toBeFalsy();
    // no 원본 대시보드 frame section: NexusHome opens the dashboard's pages inside the tab; the mode link carries the base
    expect(secs.some((s) => s.kind === 'raw')).toBe(false);
    expect(m.links).toEqual([{ label: '대시보드', href: 'http://dash.example:3005/', embed: true }]);
    expect(m.alerts.some((a) => a.text.includes('유닛 실패 2'))).toBe(true);
    // '전체 N'(다른 서버 유닛)은 숫자 옆이 아니라 설명으로; 유닛 실패는 '고장·알람' 건수에 다시 세지 않는다
    expect(m.alerts.find((a) => a.text.includes('유닛 실패'))!.text).not.toContain('전체');
    const failedOps = m.nexus!.actions.filter((a) => a.tone === 'bad' && a.source === 'ops' && /실패/.test(a.title)).length;
    const badAll = m.nexus!.actions.filter((a) => a.tone === 'bad').length;
    const broken = m.alerts.find((a) => a.text.startsWith('할 일 고장·알람'));
    if (badAll - failedOps > 0) expect(broken!.text).toBe(`할 일 고장·알람 ${badAll - failedOps}건`); else expect(broken).toBeUndefined();
    expect(m.nexus!.look).toBeDefined();
    expect(m.page!.kpis.map((k) => k.label)).toContain('할 일');
    expect(m.metrics['할 일']).toBe(20);
    const stripped = stripSecrets(m);
    expect(stripped.nexus!.flows.feed.length).toBe(NEXUS_LIMITS.feed);
  });
  it(':3005 down → mode.nexus undefined, a warn alert, the engine page still works', async () => {
    const m = await collectNexus(deps({ nexus: ENGINE }));
    expect(m.nexus).toBeUndefined();
    expect(m.state).toBe('warn');
    expect(m.alerts.some((a) => a.level === 'warn' && a.text === '대시보드 응답 없음')).toBe(true);
    expect(m.sources[1]).toMatchObject({ name: 'dashboard /api/v2/home', ok: false, error: '연결 실패' });
    expect(m.page!.headline).toContain('DRY RUN');
    expect(section(m.page!.sections, /요약/)).toBeUndefined();
    expect(section(m.page!.sections, /전략/)).toBeDefined();
  });
  it(':8080 down but :3005 up → down state, 엔진 응답 없음 alert, the home still shown', async () => {
    const m = await collectNexus(deps({ nexusHome: home() }));
    expect(m.state).toBe('down');
    expect(m.nexus).toBeDefined();
    expect(m.alerts[0]).toMatchObject({ level: 'bad', text: '엔진 응답 없음 · 연결 실패' });
    expect(m.page!.headline).toContain('엔진 응답 없음');
    expect(section(m.page!.sections, /^요약$/)).toBeUndefined();
    expect(m.page!.kpis[0]!.label).toBe('할 일');
  });
  it('both down → downMode with both sources and the dashboard warn', async () => {
    const m = await collectNexus(deps({}));
    expect(m.state).toBe('down');
    expect(m.nexus).toBeUndefined();
    expect(m.sources.length).toBe(2);
    expect(m.alerts.map((a) => a.text)).toContain('대시보드 응답 없음');
  });
  it('gives both probes the nexus budget (the engine is a busy process: 0.4–2.4 s per answer, more under load), not the 3 s default', async () => {
    const d = deps({ nexus: ENGINE, nexusHome: home() });
    const budgets = new Map<string, number>();
    const inner = d.fetchJson;
    d.fetchJson = async (url, t) => { budgets.set(url, t); return inner(url, t); };
    await collectNexus(d);
    expect(HUB_TIMEOUTS.nexus).toBeGreaterThanOrEqual(8_000);
    expect(budgets.get(HUB_URLS.nexus)).toBe(HUB_TIMEOUTS.nexus);
    expect(budgets.get(HUB_URLS.nexusHome)).toBe(HUB_TIMEOUTS.nexus);
  });
  it('reads the engine\'s zone-less last_scan as UTC, so a running scanner on a KST server is not 9 hours stuck, and a short-interval one needs 5 minutes to count as stalled', async () => {
    const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 23); // the engine's format: UTC, no Z
    const alerts = async (strategies: Record<string, unknown>) => (await collectNexus(deps({ nexus: { ...ENGINE, strategies } }))).alerts.map((x) => x.text).filter((t) => t.includes('스캔 정체'));
    expect(await alerts({ a: { enabled: true, running: true, scan_interval: 60, last_scan: iso(NOW - 30_000) }, fast: { enabled: true, running: true, scan_interval: 0.05, last_scan: iso(NOW - 60_000) } })).toEqual([]);
    const stalled = await alerts({ a: { enabled: true, running: true, scan_interval: 60, last_scan: iso(NOW - 18 * 60_000) } });
    expect(stalled).toHaveLength(1);
    expect(stalled[0]).toContain('18분');
  });
  it('keeps the last good engine answer when a later probe times out: 주의 with 이전 값 사용, never 장애 while the value is fresh', async () => {
    let now = NOW; let fail = false;
    const d = deps({ nexus: ENGINE, nexusHome: home() });
    d.now = () => now;
    const inner = d.fetchJson;
    d.fetchJson = async (url, t) => { if (fail) throw new Error('시간 초과'); return inner(url, t); };
    const first = await collectNexus(d);
    expect(first.state).toBe('warn');
    now += SLOW_CACHE_MS.nexus + 1; fail = true;
    const m = await collectNexus(d);
    expect(m.state).toBe('warn');
    expect(m.tag).toBe('DRY RUN');
    expect(m.nexus).toBeDefined();
    expect(m.page!.headline).toContain('DRY RUN');
    expect(m.sources[0]).toMatchObject({ name: 'engine /api/status', ok: false, error: '시간 초과 · 이전 값 사용' });
    expect(m.sources[1]).toMatchObject({ name: 'dashboard /api/v2/home', ok: false, error: '시간 초과 · 이전 값 사용' });
    expect(m.alerts.some((a) => a.level === 'info' && /엔진 응답 지연/.test(a.text))).toBe(true); // a slow answer within the limit is a note, not a fault
    expect(m.alerts.some((a) => /대시보드 응답 지연/.test(a.text))).toBe(true);
    // A value older than the stale limit is no longer trusted: the engine counts as down again.
    now += 10 * 60_000;
    const old = await collectNexus(d);
    expect(old.state).toBe('down');
    expect(old.nexus).toBeUndefined();
    expect(old.alerts[0]).toMatchObject({ level: 'bad', text: '응답 없음 · 시간 초과' });
  });
  it('does not cache a failed dashboard probe as a good answer: once the failure backoff passes, the next collect asks again', async () => {
    let n = 0; let ok = false; let now = NOW;
    const d = { ...deps({ nexus: ENGINE, nexusHome: home() }), now: () => now };
    const inner = d.fetchJson;
    d.fetchJson = async (url, t) => { if (url === HUB_URLS.nexusHome) { n += 1; if (!ok) throw new Error('연결 실패'); } return inner(url, t); };
    const a = await collectNexus(d);
    expect(a.nexus).toBeUndefined();
    ok = true;
    const held = await collectNexus(d);
    expect(n).toBe(1); // within the failure backoff the down source is not re-probed
    expect(held.sources[1]).toMatchObject({ ok: false, error: '연결 실패' });
    now += Math.min(SLOW_CACHE_MS.nexus, SLOW_ERROR_RETRY_MS);
    const b = await collectNexus(d);
    expect(n).toBe(2); // asked again (the retry runs behind; this answer still says the failure)
    expect(b.nexus).toBeUndefined();
    expect(b.sources[1]).toMatchObject({ ok: false, error: '연결 실패' });
    await new Promise((r) => setTimeout(r, 0));
    const c = await collectNexus(d);
    expect(c.nexus).toBeDefined();
    expect(c.sources[1]).toMatchObject({ ok: true });
  });
  it('a first engine answer slower than firstWait → 불러오는 중 (미확인), not 장애; the load goes on and the next collect has it', async () => {
    vi.useFakeTimers();
    try {
      let release: (() => void) | null = null;
      const d = deps({ nexus: ENGINE, nexusHome: home() });
      const inner = d.fetchJson;
      d.fetchJson = (url, t) => (url === HUB_URLS.nexus ? new Promise<unknown>((r) => { release = () => r(inner(url, t)); }) : inner(url, t));
      const p = collectNexus(d);
      await vi.advanceTimersByTimeAsync(HUB_TIMEOUTS.firstWait + 1);
      const m = await p;
      expect(m.state).toBe('unknown');
      expect(m.nexus).toBeDefined();
      expect(m.sources[0]).toMatchObject({ name: 'engine /api/status', ok: false, error: '불러오는 중' });
      expect(m.page!.headline).toContain('엔진 불러오는 중');
      expect(m.alerts.some((a) => a.level === 'bad')).toBe(false);
      release!();
      await vi.advanceTimersByTimeAsync(1);
      const m2 = await collectNexus(d);
      expect(m2.state).toBe('warn');
      expect(m2.tag).toBe('DRY RUN');
    } finally { vi.useRealTimers(); }
  });
  it('caches the home per deps for 20 s (one fetch for two collects)', async () => {
    let n = 0;
    const d = deps({ nexus: ENGINE, nexusHome: home() });
    const inner = d.fetchJson;
    d.fetchJson = async (url, t) => { if (url === HUB_URLS.nexusHome) n += 1; return inner(url, t); };
    await collectNexus(d); await collectNexus(d);
    expect(n).toBe(1);
  });
});

describe('panelCoinSources (coin view sources)', () => {
  it('kstIso: Seoul wall-clock strings and epoch seconds → ISO; junk → null', () => {
    expect(kstIso('2026-11-09 06:00')).toBe('2026-11-08T21:00:00.000Z');
    expect(kstIso('2026-11-09 05:56:06')).toBe('2026-11-08T20:56:06.000Z');
    expect(kstIso(1794171600.418664)).toBe('2026-11-08T21:00:00.418Z');
    expect(kstIso('어제')).toBeNull();
    expect(kstIso(null)).toBeNull();
    expect(kstIso(12)).toBeNull();
  });
  it('maps the three files with their own times, keeps only t.me post links, folds the 기록장 stage onto the coin, and survives missing files', () => {
    const sf = {
      ts: 1794171600.4, ts_kst: '2026-11-09 06:00', board_kst: '2026-11-09 05:56:06',
      driving: [{ sym: 'JCT', px_now: 0.011873, ret_1h: -10.13, ret_24h: 313.26, target1: 0.01282, target2: 0.0149, invalid_below: 0.00246, why: ['4시간 +9.3%', '하루 +313.3%'], reason: '지금 움직이는 중', channel_kst: '2026-10-25 06:00', channel_url: 'https://t.me/easychartgo/21590', channel_n: 4 }],
      standby: [{ sym: 'MPLX', px_now: 0.0744, ret_24h: 1.96, reason: '아직 대기', channel_kst: '2026-11-06 08:37', channel_url: 'javascript:alert(1)', channel_n: 12 }],
      candidates: [{ sym: 'MERL', first_on_kst: '2026-11-09 03:00', act_label: '활동증가', kind_labels: ['거래량 증가', '미결제약정 급증'], px_now: 0.0318, ret_1h: 1.05, ret_24h: 7.49, reasons: ['거래대금 평소의 6.0배'] }],
    };
    const top = { ts_kst: '2026-11-09 06:01:06', strong: [{ sym: 'JCT', stage: '매매 금지', score: 60, band: 'ge50M', px: 0.011783, ret_1h: -13.2, ret_24h: 310.56, card: 'JCT · ge50M\n뜻: 과열', last_signal: { ts: 1794171366.12, stage: '매매 금지' } }] };
    const rev = { asof_kst: '2026-11-06 17:34', coins: [{ symbol: 'BIRB', drive_direction: '올리기', phases: [{ label: '①출발', found: true }, { label: '⑤조정', found: true }, { label: '⑥재시동', found: false }] }, { symbol: 'JCT', drive_direction: '', phases: [] }] };
    const c = panelCoinSources(sf, top, rev);
    expect(c.asof).toEqual({ signalFirst: '2026-11-08T21:00:00.000Z', board: '2026-11-08T20:56:06.000Z', small: '2026-11-08T21:01:06.000Z', book: '2026-11-06T08:34:00.000Z' });
    expect(c.crimeDriving).toEqual([{ sym: 'JCT', px: 0.011873, ret1h: -10.13, ret24h: 313.26, stage: '운전 중', target1: 0.01282, target2: 0.0149, invalid: 0.00246, why: '지금 움직이는 중', channelAt: '2026-10-24T21:00:00.000Z', channelUrl: 'https://t.me/easychartgo/21590', channelN: 4 }]);
    expect(c.crimeWaiting[0]).toMatchObject({ sym: 'MPLX', stage: '대기', channelUrl: null, channelN: 12, channelAt: '2026-11-05T23:37:00.000Z' });
    expect(c.signalFirst).toEqual([{ sym: 'MERL', label: '활동증가', ret1h: 1.05, ret24h: 7.49, why: '거래대금 평소의 6.0배', firstOnAt: '2026-11-08T18:00:00.000Z', kinds: ['거래량 증가', '미결제약정 급증'] }]);
    expect(c.small).toEqual([{ sym: 'JCT', stage: '매매 금지', card: 'JCT · ge50M\n뜻: 과열', ret1h: -13.2, ret24h: 310.56, px: 0.011783, score: 60, band: 'ge50M', lastSignalAt: '2026-11-08T20:56:06.120Z' }]);
    expect(c.book).toEqual([{ sym: 'BIRB', stage: '⑤조정', direction: '올리기' }, { sym: 'JCT', stage: '', direction: '' }]);
    // a coin in the 기록장 with a found phase takes that stage even on the live list
    const c2 = panelCoinSources({ driving: [{ sym: 'BIRB', px_now: 0.11 }] }, {}, rev);
    expect(c2.crimeDriving[0]!.stage).toBe('⑤조정');
    // nothing read → every list empty, every time null
    const none = panelCoinSources(null, undefined, 'x');
    expect(none).toEqual({ crimeDriving: [], crimeWaiting: [], signalFirst: [], small: [], book: [], asof: { signalFirst: null, board: null, small: null, book: null } });
  });
});
