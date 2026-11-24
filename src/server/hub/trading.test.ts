import { describe, expect, it } from 'vitest';
import { NEXUS_DESK_SECTIONS, handOffNexusSections } from './trading';
import type { HubSection } from '../../shared/hub-types';
import { botUrls } from './__fixtures__/trading-bots';
import { HUB_URLS, stripSecrets, type HubDeps } from './shared';
import { SNAPSHOT_FILE } from './tradingRoom';
import { LANE_DOC, TRADING_DIR, TRADING_STATE_DIR, TRADING_TIMERS, collectTrading, laneRows, parseChecks, parseDbOut, parseGitLog, parseLaneDoc, paperRows, text } from './trading';

const NOW = Date.parse('2026-10-30T13:00:00Z'); // 22:00 KST
const HOME = '/Users/alice';
const epoch = (offsetMs: number): number => Math.floor((NOW + offsetMs) / 1000);

interface Fx { health?: unknown; /** Other bot endpoints (URL → JSON); a missing URL is a refused connection. */ urls?: Record<string, unknown>; files?: Record<string, string>; mtimes?: Record<string, number>; units?: Record<string, Record<string, string>>; exec?: Record<string, string | null> | null; now?: number }

/** Fake deps: paths are relative to HOME; `exec` is keyed by argv[0] (python3 / git) with canned stdout, null = failure, absent = no exec at all. */
function deps(fx: Fx): HubDeps & { calls: string[][] } {
  const calls: string[][] = [];
  const rel = (p: string): string => (p.startsWith(HOME + '/') ? p.slice(HOME.length + 1) : p);
  const base: HubDeps & { calls: string[][] } = {
    calls,
    fetchJson: async (url) => {
      if (url === HUB_URLS.trading) { if (fx.health instanceof Error) throw fx.health; if (fx.health === undefined) throw new Error('fetch failed: ECONNREFUSED'); return fx.health; }
      if (fx.urls && url in fx.urls) return fx.urls[url];
      throw new Error('fetch failed: ECONNREFUSED');
    },
    latestRender: async () => null,
    countEntries: async () => null,
    gitLastCommit: async () => null,
    readText: async (f) => fx.files?.[rel(f)] ?? null,
    readTail: async (f) => fx.files?.[rel(f)] ?? null,
    listDir: async () => null,
    fileMtime: async (f) => fx.mtimes?.[rel(f)] ?? null,
    systemdShow: async (u) => fx.units?.[u] ?? (fx.units ? { LoadState: 'not-found', ActiveState: 'inactive' } : null),
    now: () => fx.now ?? NOW, self: () => ({ uptimeMs: 1000, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME,
  };
  if (fx.exec !== undefined) base.exec = async (cmd, args) => { calls.push([cmd, ...args]); return fx.exec?.[cmd] ?? null; };
  return base;
}
const section = (secs: HubSection[], title: RegExp): HubSection | undefined => secs.find((s) => title.test(s.title));
const noHome = (v: unknown): void => { const s = JSON.stringify(v); expect(s).not.toContain(HOME); expect(s).not.toMatch(/\/home\/[a-z]/); };
const stateFile = (name: string): string => `${TRADING_STATE_DIR}/${name}`;

/* ───────── fixtures (shapes verified against the live state files) ───────── */

const CHECKS = [
  { id: 'trade_keys.upbit', group: 'keys', ok: true, label: '업비트 키', detail: '채움', next: '' },
  { id: 'trade_keys.bybit', group: 'keys', ok: false, label: '바이빗 키', detail: `${HOME}/.config/nexus/trade.env 비어 있음`, next: '~/.config/nexus/trade.env 에 키 입력' },
  { id: 'key_check.upbit', group: 'keys', ok: false, label: '업비트 키 점검', detail: '미실행', next: 'python3 scripts/go_live.py keys-check' },
  { id: 'smoke.t1', group: 'smoke', ok: false, label: '소액 실측', detail: '전', next: 'go_live.py smoke' },
  { id: 'engine.wave', group: 'engine', ok: true, label: '웨이브 엔진', detail: '가동', next: '' },
  { id: 'config.fx', group: 'config', ok: true, label: '환율', detail: '1,420', next: '' },
];
const GL = {
  schema: 2, generated_at: epoch(-30_000), generated_at_kst: '2026-10-30 21:59:30',
  ready: { smoke: false, t1: false, p1: false, lane_first: false, lane_setup: false, t2_abroad: [], t2: false, auto: false },
  next_command: `~/.config/nexus/trade.env 에 세 거래소 키 입력(값은 대화에 붙이지 말 것) → python3 scripts/go_live.py keys-check (${HOME}/arbitrage-nexus)`,
  checks: CHECKS,
  t2_shadow_gate: { cycles: 107, median_pnl_usd: -1.2, median_net_pct: -0.3, collapsed_frac: 0.4, passed: false },
  t2v3_shadow_gate: { passed: false, n: 50, items: { median_net: { value: -0.3, ok: false }, cycles: { value: 50, ok: true } } },
  transfer_isolation: { deployed: true, why: '격리 OK' }, unknown_orders: 0, pauses: [],
};
const MAKER = {
  ts: epoch(-40_000), size_usd: 200, wait_min: 5, hold_min: 10, counts: { both: 100 },
  by_mode: { '양메이커': { n: 120, n_settled: 100, ev_strict_med: 0.1, strict_fill_rate: 60.5, '미체결_pct': 39.5, med: 0.2, vs_taker_med: 0.3 } },
  by_slice: { '매도메이커|역프': { n: 59239, strict_med: 0.28, strict_win: 59.35, strict_fill_pct: 70, opt_med: 0.4, opt_win: 65 }, '매수메이커|김프': { n: 10, strict_med: -0.5, strict_win: 20, strict_fill_pct: 50, opt_med: 0, opt_win: 30 } },
  fill_rate_pct: 61, unfilled_pct: 39, oneleg_pct: 12, both_med: 0.15, n_both: 100, vs_taker_med: 0.3, caveats: [`페이퍼는 호가만 봄 (${HOME}/arbitrage-nexus/notes.md)`],
};
const DESK = {
  ts: epoch(-50_000), fx: 1420, size_usd: 300, hold_min: 20, n_rows: 500, n_table_exec: 40, n_probed: 12, n_live: 0,
  why_dropped: { '경로막힘': 300, '크기미달': 100, '순음수': 50, '값의심': 10 }, live: [],
  probed: [{ sym: 'BTC', kind: '이송', buy: 'upbit', sell: 'bybit', table_net_pct: 0.5, table_size_usd: 300, grade: 'B', ok: false, why: `호가 얇음 ${HOME}/x` }],
  paper: { open: 2, n: 11694, median: -0.7, mean: -0.4, win: 41, worst: -5.1, best: 3.2, reached_tp: 900, by_mode: { '재고': { n: 5000, median: -1.1, mean: -0.9, win: 30, reached_tp: 100 }, '이송': { n: 6000, median: 0.78, mean: 0.6, win: 88, reached_tp: 800 }, '동시': { n: 694, median: 0.1, mean: 0.05, win: 50, reached_tp: 0 } }, by_reason: {} },
  not_modeled: [], now_modeled: [],
};
const LANE_MD = `# 레인 성적표 — 2026-10-30 21:50

살았다 2 · 죽었다 1 · 수집중 1

- 돈 판정표(수기) 적은 날 2026-10-20T10:00:00+09:00
- 원장 30일 매도 120 · 순 +1,234 (${HOME}/arbitrage-nexus/ledger.db)

| 레인 | 가설 | 30일 n | 비용 뒤(주 시평) | 적중률 | 플라시보 | 자동 | 사람 | 다음 판정 조건 |
|---|---|---|---|---|---|---|---|---|
| L1 | **빠른 이송** | 40 | +0.5% | 60% | 0.1% | 수집중 | ⚠ 보류 | n 100 |
| L2 | 역프 | 300 | +0.9% | 70% | 0.2% | 살았다 | 유지 | 계속 |
| L3 | 김프 | 20 | -1.0% | 30% | 0.3% | 죽었다 | 종료 | — |
| L4 | 동시 | 500 | +0.3% | 55% | 0.1% | 살았다 | 유지 | 계속 |

| 다른 표 | x |
|---|---|
| a | b |
`;
const DB_OUT = JSON.stringify({
  wave: { actions: { sell: [20, 1664.4], refill: [5, 0] }, sells: [{ ts: epoch(-3_600_000), sym: 'BTC', gap: 0.55, size: 150, pnl: 12.3, venue: 'upbit', note: `ok ${HOME}/w` }, { ts: epoch(-7_200_000), sym: 'ETH', gap: 0.2, size: 100, pnl: -3, venue: 'bybit', note: '' }], pos_n: 3, pos_inv: 500, last_ts: epoch(-3_600_000) },
  mmp: { n: 10, rows: [{ det: 'vol', variant: 'v1', n: 5, done: 4, hit: 2, last: epoch(-600_000) }] },
});
const GIT_LOG = `2026-10-30T21:00:00+09:00\tfeat: 레인 성적표 갱신 (${HOME}/arbitrage-nexus)\n2026-10-29T10:00:00+09:00\tfix: 웨이브 보충\n`;
const HEALTH = { id: 'trading', state: 'ok', stage: 'paper', lastActivity: '2026-10-30T21:43:01+09:00', metrics: { shadow_heartbeat_age_s: 1 }, alerts: [] };
const timerUnits = (result = 'success'): Record<string, Record<string, string>> => Object.fromEntries(TRADING_TIMERS.flatMap((t) => [
  [t.timer, { LoadState: 'loaded', ActiveState: 'active', SubState: 'waiting', LastTriggerUSec: 'Fri 2026-10-30 12:59:00 UTC', NextElapseUSecRealtime: '' }],
  [t.service, { LoadState: 'loaded', ActiveState: 'inactive', SubState: 'dead', Result: result, ExecMainExitTimestamp: 'Fri 2026-10-30 12:59:05 UTC' }],
]));
const BOTS = botUrls({ trading: undefined });
const full = (over: Partial<Fx> = {}): Fx => ({
  health: HEALTH, urls: BOTS,
  files: { [stateFile('go_live_status.json')]: JSON.stringify(GL), [stateFile('maker_paper.json')]: JSON.stringify(MAKER), [stateFile('live_desk.json')]: JSON.stringify(DESK), [`${TRADING_DIR}/${LANE_DOC}`]: LANE_MD },
  mtimes: { [stateFile('wave_paper.db')]: NOW - 20_000 },
  units: timerUnits(),
  exec: { python3: DB_OUT, git: GIT_LOG },
  ...over,
});

/* ───────── pure helpers ───────── */

describe('trading helpers', () => {
  it('text() blanks absolute home paths but keeps ~/ paths (they name no user)', () => {
    expect(text(`~/.config/nexus/trade.env 와 ${HOME}/x`)).toBe('~/.config/nexus/trade.env 와 …');
    expect(text(42)).toBe('');
  });
  it('paperRows lists live-desk overall + modes sorted by median desc, then maker overall/modes and top-3 slices', () => {
    const rows = paperRows(MAKER, DESK);
    expect(rows[0]!.slice(0, 5)).toEqual(['라이브 데스크', '전체', '11,694', '-0.70%', '41%']);
    expect(rows.slice(1, 4).map((r) => r[1])).toEqual(['이송', '동시', '재고']);
    expect(rows[1]!.slice(2, 5)).toEqual(['6,000', '+0.78%', '88%']);
    expect(rows[4]!.slice(0, 2)).toEqual(['메이커', '전체(양다리)']);
    expect(rows[5]!.slice(0, 3)).toEqual(['메이커', '양메이커', '100']);
    expect(rows[6]!.slice(0, 3)).toEqual(['메이커 슬라이스', '매도메이커|역프', '59,239']);
    expect(rows[6]![3]).toBe('+0.28%');
    expect(paperRows(null, null)).toEqual([]);
  });
  it('parseLaneDoc reads date, counts, verdict date, ledger and only the first table; laneRows orders 살았다 → 죽었다 → 수집중 by n', () => {
    const doc = parseLaneDoc(LANE_MD)!;
    expect(doc).toMatchObject({ date: '2026-10-30 21:50', alive: 2, dead: 1, collecting: 1, verdictAt: '2026-10-20T01:00:00.000Z' });
    expect(doc.ledger).toBe('원장 30일 매도 120 · 순 +1,234 (…)');
    expect(doc.columns).toHaveLength(9);
    expect(doc.rows).toHaveLength(4);
    expect(doc.rows[0]![1]).toBe('빠른 이송');
    const rows = laneRows(doc);
    expect(rows.map((r) => r[0])).toEqual(['L4', 'L2', 'L3', 'L1']);
    expect(rows[3]![7]).toBe('보류');
    expect(parseLaneDoc(null)).toBeNull();
    expect(laneRows(null)).toEqual([]);
  });
  it('parseDbOut / parseGitLog handle the canned python line and git format, and reject garbage', () => {
    const db = parseDbOut(`warning line\n${DB_OUT}`)!;
    expect(db.wave).toMatchObject({ error: null, refills: 5, sells: 20, pnl: 1664.4, posN: 3, posInv: 500 });
    expect(db.wave!.recent[0]).toMatchObject({ sym: 'BTC', pnl: 12.3, venue: 'upbit', note: 'ok …' });
    expect(db.mmp!.rows[0]).toMatchObject({ det: 'vol', n: 5, done: 4, hit: 2 });
    expect(parseDbOut(JSON.stringify({ wave: { error: 'OperationalError' }, mmp: { error: 'OperationalError' } }))!.wave!.error).toBe('OperationalError');
    expect(parseDbOut('not json')).toBeNull();
    expect(parseDbOut(null)).toBeNull();
    const log = parseGitLog(GIT_LOG);
    expect(log).toHaveLength(2);
    expect(log[0]).toEqual({ at: '2026-10-30T12:00:00.000Z', subject: 'feat: 레인 성적표 갱신 (…)' });
    expect(parseGitLog(null)).toEqual([]);
  });
});

/* ───────── collector ───────── */

describe('collectTrading', () => {
  it('builds the go-live work page from the state files, sqlite summary, lane doc and git log', async () => {
    const d = deps(full());
    const m = await collectTrading(d);
    expect(m.state).toBe('ok');
    expect(m.tag).toBe('PAPER ONLY');
    expect(m.page!.headline).toMatch(/^ver2 페이퍼 \+\$239\.02 · 승률 73% \(11건\) · 열린 2 · 원장 검증 ✓ · 트레이딩룸 /);
    expect(m.page!.decision).toBe('조치 없음');
    expect(`${m.page!.headline} ${m.page!.decision} ${JSON.stringify(m.page!.sections.map((x) => x.title))}`).not.toMatch(/라이브 전환|체크리스트|keys-check|trade\.env|go_live/);
    expect(m.sourceNote).toBe('라이브 전환 체크 3/6 · 참고용, 페이퍼 전용 운영');
    expect(m.page!.kpis.map((k) => k.label)).toEqual(['ver2 페이퍼 손익', 'ver2 승률', 'ver2 열린 포지션', 'ver2 원장 검증', '트레이딩룸', '페이퍼 승률 · 중앙값', '이송 모드', '웨이브 누적 PnL', '레인 살았다/죽었다/수집중']);
    expect(m.page!.kpis.slice(0, 5).map((k) => k.value)).toEqual(['+$239.02', '73%', '2', '통과', '정상']);
    expect(m.page!.kpis[7]!.value).toBe('+1,664');
    expect(m.page!.kpis[8]!.value).toContain('2');
    expect(m.trading!.scoreboard!.map((r) => [r.id, r.pnl === null, r.win === null, r.open === null, r.updated === null])).toEqual([['room', true, true, true, true], ['ver2', false, false, false, false], ['desk', false, false, false, false], ['wave', false, true, false, false]]);
    expect(m.page!.sections.map((s) => s.title)).toEqual(['페이퍼 성적 (모드별)', '드롭 사유 (라이브 데스크)', '호가 탐침 후보', '웨이브 페이퍼 (최근 매도)', '레인 성적표', '최근 커밋', '타이머 · 신선도', '트레이딩룸 헬스', '펌프 섀도 감지기', '메이커 페이퍼 주의']);
    const wave = section(m.page!.sections, /^웨이브 페이퍼/)!;
    if (wave.kind === 'table') { expect(wave.rows).toHaveLength(2); expect(wave.rows[0]![1]).toBe('BTC'); expect(wave.note).toContain('누적 +1,664'); expect(wave.note).toContain('매도 20'); expect(wave.note).toContain('포지션 3'); }
    const lanes = section(m.page!.sections, /^레인 성적표$/)!;
    if (lanes.kind === 'table') { expect(lanes.rows).toHaveLength(4); expect(lanes.rows[0]![0]).toBe('L4'); expect(lanes.note).toContain('살았다 2'); }
    const commits = section(m.page!.sections, /^최근 커밋$/)!;
    if (commits.kind === 'table') { expect(commits.rows).toHaveLength(2); expect(commits.rows[0]![1]).toBe('feat: 레인 성적표 갱신 (…)'); }
    const drop = section(m.page!.sections, /^드롭 사유/)!;
    if (drop.kind === 'kv') expect(drop.rows.some(([k, v]) => k.includes('경로막힘') && v.includes('300'))).toBe(true);
    const fresh = section(m.page!.sections, /^타이머 · 신선도$/)!;
    if (fresh.kind === 'kv') { expect(fresh.rows.length).toBeGreaterThanOrEqual(4); expect(JSON.stringify(fresh.rows)).toContain('+2분'); }
    expect(m.alerts.map((a) => a.text).join(' ')).not.toMatch(/라이브 전환|섀도 게이트/);
    expect(m.alerts.every((a) => a.level === 'info')).toBe(true);
    expect(m.sources.map((s) => s.name)).toEqual(['trading /api/status', 'trading /api/health', 'trading snapshot', 'ver2 paper /api/paper/state', 'ver2 paper /api/health', 'ver2 paper equity/trades', 'ver2 ledger /health', 'ver2 ledger /ledger/stats', 'ver2 ledger /ledger/verify', 'go_live_status.json', 'maker_paper.json', 'live_desk.json', 'wave_paper.db', 'sqlite', 'git log', '레인 성적표', 'systemd']);
    expect(m.sources.filter((s) => !s.ok).map((s) => s.name)).toEqual([]); // no snapshot file in this fixture; :8830 answered, so it is not needed
    // read-only: python runs isolated against the two db paths, git only logs; nothing else is executed
    expect(d.calls.map((c) => c[0]).sort()).toEqual(['git', 'python3']);
    expect(d.calls.find((c) => c[0] === 'python3')!.slice(1, 3)).toEqual(['-I', '-c']);
    expect(d.calls.find((c) => c[0] === 'git')).toEqual(['git', '-C', `${HOME}/${TRADING_DIR}`, 'log', '-15', '--format=%cI%x09%s']);
    noHome(m);
    expect(JSON.stringify(m)).not.toContain('api_key');
  });
  it('falls back to "sqlite 조회 불가" when exec is absent or fails, without losing the rest of the page', async () => {
    for (const exec of [undefined, null, { python3: null, git: null }]) {
      const m = await collectTrading(deps(full({ exec: exec as Fx['exec'] })));
      expect(m.state).toBe('ok');
      expect(m.page!.headline).toMatch(/^ver2 페이퍼 \+\$239\.02/);
      const wave = section(m.page!.sections, /^웨이브 페이퍼/)!;
      if (wave.kind === 'table') { expect(wave.rows).toEqual([]); expect(wave.note).not.toContain('sqlite'); }
      expect(m.page!.kpis[7]).toMatchObject({ value: '데이터 없음', status: 'info' });
      expect(m.alerts.some((a) => a.level === 'info' && a.text.startsWith('웨이브·펌프 기록'))).toBe(true);
      expect(m.sources.find((s) => s.name === 'sqlite')).toMatchObject({ ok: false });
      expect(m.sources.find((s) => s.name === 'git log')).toMatchObject({ ok: false });
      const commits = section(m.page!.sections, /^최근 커밋$/)!;
      if (commits.kind === 'table') expect(commits.rows).toEqual([]);
      noHome(m);
    }
  });
  it('reports a db-side error (locked / missing file) as sqlite 조회 불가 with the python error type', async () => {
    const out = JSON.stringify({ wave: { error: 'OperationalError' }, mmp: { error: 'OperationalError' } });
    const m = await collectTrading(deps(full({ exec: { python3: out, git: GIT_LOG } })));
    const wave = section(m.page!.sections, /^웨이브 페이퍼/)!;
    if (wave.kind === 'table') expect(wave.note).toBe('기록을 지금 읽지 못함');
    expect(m.page!.headline).not.toContain('웨이브');
  });
  it('warns when a state file is older than twice its timer period or missing, and when a timer run failed', async () => {
    const stale = { ...GL, generated_at: epoch(-5 * 60_000) };
    const files = { ...full().files!, [stateFile('go_live_status.json')]: JSON.stringify(stale) };
    delete files[stateFile('maker_paper.json')];
    const m = await collectTrading(deps(full({ files, units: timerUnits('exit-code') })));
    expect(m.state).toBe('warn');
    const texts = m.alerts.map((a) => a.text);
    expect(texts).toEqual(expect.arrayContaining(['메이커 페이퍼 기록 없음', expect.stringMatching(/^라이브 데스크 마지막 실행 exit-code/)]));
    expect(m.alerts[0]!.level).toBe('warn');
    expect(m.sources.find((s) => s.name === 'maker_paper.json')).toMatchObject({ ok: false, error: '파일 없음' });
    expect(texts.some((t) => t.includes('출격 준비'))).toBe(false); // the go-live job raises nothing
  });
  it('warns on unknown orders / pauses from go_live_status and passes :8830 alerts through', async () => {
    const gl = { ...GL, unknown_orders: 2, pauses: [{ why: 'x' }] };
    const health = { ...HEALTH, stage: 'live', alerts: [`스냅샷 오래됨 ${HOME}/snap`, { level: 'bad', text: '하트비트 없음' }, { level: 'error', msg: `온체인 피드 끊김 ${HOME}/feed`, ts: '2026-10-30T21:00:00+09:00' }] };
    const m = await collectTrading(deps(full({ health, files: { ...full().files!, [stateFile('go_live_status.json')]: JSON.stringify(gl) } })));
    expect(m.tag).toBe('LIVE');
    expect(m.state).toBe('warn');
    expect(m.alerts.map((a) => a.text)).toEqual(expect.arrayContaining(['모르는 주문 2건', '라이브 멈춤 1건', '스냅샷 오래됨 …', '하트비트 없음', '온체인 피드 끊김 …']));
    expect(m.alerts[0]!.level).toBe('bad');
    expect(m.alerts.find((a) => a.text === '온체인 피드 끊김 …')).toMatchObject({ level: 'bad', at: '2026-10-30T12:00:00.000Z' });
  });
  it('is unknown when nothing is readable, and stays calm when only go_live_status is missing', async () => {
    const empty = await collectTrading(deps({ exec: null }));
    expect(empty.state).toBe('unknown');
    expect(empty.page!.headline).toBe('ver2 페이퍼 데이터 없음 · 트레이딩룸 데이터 없음');
    expect(empty.trading!.room.via).toBe('none');
    expect(empty.trading!.ver2.paper.ok).toBe(false);
    expect(empty.trading!.ver2.ledger.ok).toBe(false);
    expect(empty.alerts.map((a) => a.text)).toEqual(expect.arrayContaining([expect.stringContaining('ver2 페이퍼 엔진 응답 없음'), expect.stringContaining('ver2 원장 응답 없음'), expect.stringContaining('트레이딩룸 봇 응답 없음')]));
    expect(empty.page!.decision).not.toMatch(/go-live|타이머/);
    expect(empty.alerts.some((a) => a.text.includes('go_live_status'))).toBe(false);
    noHome(empty);
    const files = { ...full().files! };
    delete files[stateFile('go_live_status.json')];
    const m = await collectTrading(deps(full({ files })));
    expect(m.state).toBe('ok');
    expect(m.sources.find((s) => s.name === 'go_live_status.json')).toMatchObject({ off: true });
    expect(m.sourceNote).toBeUndefined();
  });
  it('caches the sqlite and git results per deps instance for a minute', async () => {
    const d = deps(full());
    await collectTrading(d);
    await collectTrading(d);
    expect(d.calls.filter((c) => c[0] === 'python3')).toHaveLength(1);
    expect(d.calls.filter((c) => c[0] === 'git')).toHaveLength(1);
  });
  /* ───────── the merged two-bot view ───────── */
  it('carries the merged read-only view of both bots, survives stripSecrets unchanged, and never sums workstream PnL', async () => {
    const m = await collectTrading(deps(full()));
    const t = m.trading!;
    expect(t.room.via).toBe('live');
    expect(t.room.workstreams.map((w) => [w.id, w.label])).toEqual([['taker', '테이커'], ['maker', '메이커'], ['adaptive', '어댑티브']]);
    expect(t.room.workstreams.every((w) => w.pnl === null && w.pnlNote.includes('합산 안 함'))).toBe(true);
    expect(t.ver2.paper.books.map((b) => b.id)).toEqual(['kpb_15m', 'kpb_1h', 'fcv_1h', 'fcv_4h']);
    expect(t.ver2.paper.open).toHaveLength(2);
    expect(t.ver2.paper.equity!.series).toHaveLength(4);
    expect(t.ver2.ledger.verify).toMatchObject({ ok: true, n: 26 });
    expect(JSON.stringify(stripSecrets(m))).toBe(JSON.stringify(m)); // no field name the secret filter would drop
    expect(JSON.stringify(m)).not.toContain('7e06f40d'); // the chain head hash stays upstream
    expect(m.metrics['ver2 북 · 열린']).toBe('4 · 2');
    expect(m.lastActivity).toBe('2026-10-31T06:16:10.000Z'); // the ledger's last poll is the newest stamp (the legacy HEALTH fixture has no generated_at)
    noHome(m);
  });
  it('falls back to the snapshot when :8830 is silent (fresh → info, >24h → warn) and marks ver2 down without losing the page', async () => {
    const files = { ...full().files!, [SNAPSHOT_FILE]: JSON.stringify((await import('./__fixtures__/trading-bots')).SNAPSHOT_8830) };
    const fresh = await collectTrading(deps(full({ health: undefined, urls: botUrls({ trading: undefined, paperState: undefined, paperHealth: undefined, paperTrades: undefined, paperEquity: undefined, paperEvents: undefined }), files, now: Date.parse('2026-10-30T08:00:00Z') })));
    expect(fresh.trading!.room.via).toBe('snapshot');
    expect(fresh.trading!.room.stale).toBe(false);
    expect(fresh.trading!.room.workstreams.find((w) => w.id === 'maker')!.rows.map((r) => r.value)).toContain('3 종목');
    expect(fresh.alerts.find((a) => a.text.startsWith('트레이딩룸 봇 응답 없음 — 스냅샷'))).toMatchObject({ level: 'info' });
    expect(fresh.alerts.find((a) => a.text.startsWith('ver2 페이퍼 엔진 응답 없음'))).toMatchObject({ level: 'warn' });
    expect(fresh.trading!.ver2.ledger.ok).toBe(true);
    expect(fresh.page!.kpis[0]).toMatchObject({ value: '데이터 없음', status: 'info' });
    expect(fresh.trading!.scoreboard!.find((r) => r.id === 'ver2')).toMatchObject({ pnl: null, win: null, open: null });
    const stale = await collectTrading(deps(full({ health: undefined, files, now: Date.parse('2026-11-01T00:00:00Z') })));
    expect(stale.trading!.room.stale).toBe(true);
    expect(stale.state).toBe('warn');
    expect(stale.alerts.find((a) => a.text.includes('오래된 스냅샷'))).toMatchObject({ level: 'warn' });
    expect(stale.sources.find((s) => s.name === 'trading snapshot')).toMatchObject({ ok: false, error: '24h 초과' });
    noHome(stale);
  });
  it('flags a LIVE paper engine and a failed ledger verify as bad', async () => {
    const urls = botUrls({ trading: undefined, paperState: { ...((await import('./__fixtures__/trading-bots')).PAPER_STATE), live: true }, ledgerVerify: { ok: false, msg: 'hash mismatch at seq 7', n: 26, warnings: ['seq 7 prev 미일치'] } });
    const m = await collectTrading(deps(full({ urls })));
    expect(m.state).toBe('warn');
    expect(m.alerts.filter((a) => a.level === 'bad').map((a) => a.text)).toEqual(['ver2 페이퍼 엔진이 LIVE=true 로 응답 — 모의 전용이어야 함', 'ver2 원장 해시 체인 검증 실패 · hash mismatch at seq 7']);
    expect(m.page!.kpis[3]).toMatchObject({ value: '실패', status: 'bad' });
    expect(m.tag).toBe('LIVE');
    expect(m.sources.find((s) => s.name === 'ver2 ledger /ledger/verify')).toMatchObject({ ok: false, error: '검증 실패' });
  });
});

describe('handOffNexusSections (트레이딩 → NEXUS)', () => {
  const sec = (title: string) => ({ kind: 'kv', title, open: false, rows: [] }) as never;
  const mode = (id: string, titles: string[] | null) => ({ id, name: id, page: titles ? { sections: titles.map(sec) } : undefined }) as never;
  const titles = (m: unknown) => ((m as { page?: { sections: Array<{ title: string }> } }).page?.sections ?? []).map((x) => x.title);
  it('moves the four desk sections out of trading into the NEXUS page; the rest stays', () => {
    const out = handOffNexusSections([mode('trading', ['요약', ...NEXUS_DESK_SECTIONS, '봇']), mode('nexus', ['홈'])]);
    expect(titles(out[0])).toEqual(['요약', '봇']);
    expect(titles(out[1])).toEqual(['홈', ...NEXUS_DESK_SECTIONS]);
  });
  it('keeps them in trading when NEXUS has no page, and never duplicates an existing title', () => {
    const noPage = handOffNexusSections([mode('trading', ['타이머 · 신선도']), mode('nexus', null)]);
    expect(titles(noPage[0])).toEqual(['타이머 · 신선도']);
    const dup = handOffNexusSections([mode('trading', ['최근 커밋']), mode('nexus', ['최근 커밋'])]);
    expect(titles(dup[1])).toEqual(['최근 커밋']);
    expect(titles(dup[0])).toEqual([]);
  });
});
