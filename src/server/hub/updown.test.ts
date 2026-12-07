import { describe, expect, it } from 'vitest';
import type { HubSection } from '../../shared/hub-types';
import { HUB_URLS, type HubDeps } from './shared';
import { collectUpdown, parseDatabaseUrl, parsePsqlSections, splitDatabaseUrl } from './updown';

const NOW = Date.parse('2026-10-30T13:00:00Z'); // 22:00 KST → today 2026-10-30, yesterday 10-29
const HOME = '/Users/alice';
const DB_URL = 'postgres://labuser:s3cret@127.0.0.1:15432/bbai_updown_lab';
const LAB_ENV = `# lab\nexport DATABASE_URL="${DB_URL}"\nCRON_SECRET=zzz\n`;

const HEALTH = { ok: true, ts: NOW - 5000, db: true };
const BOARD = { success: true, board: { asset: 'ALL', window: '30d', fleet: [
  { id: 'momentum-5m', name: 'Momentum Scalper', rule: 'Rides the last five minutes.', control: false, n: 25913, wins: 12962, hitRate: 0.5002, edge: -0.0051, grade: 'UNPROVEN', streak: 1, bestStreak: 24, lastRoundNo: 5977927 },
  { id: 'rubber-band', name: 'Liquidation Hunter', rule: 'Fades a stretched move.', control: false, n: 5000, wins: 2600, hitRate: 0.52, edge: 0.015, grade: 'EDGE', streak: 7, bestStreak: 14, lastRoundNo: 5977927 },
  { id: 'always-up', name: 'Always Up', rule: 'Control: always up.', control: true, n: 25913, wins: 12400, hitRate: 0.478, edge: -0.027, grade: 'LOST', streak: 0, bestStreak: 21, lastRoundNo: 5977927 },
] } };

const T = (...c: (string | number)[]): string => c.join('\t');
const iso = (s: string): string => s; // psql rows carry ISO UTC already
/** Canned `psql -A -t -F \t` stdout in the collector's `__SEC_` layout. */
function psqlOut(o: { daily?: string[]; open?: string[]; rounds?: string[]; end?: boolean } = {}): string {
  const daily = o.daily ?? [
    T('BNB', '2026-10-17', '198.7'), T('BNB', '2026-10-29', '-156.6'), T('BNB', '2026-10-30', '-33.8'),
    T('BTC', '2026-10-29', '-1083.7'), T('BTC', '2026-10-30', '-26.5'),
    T('ETH', '2026-10-16', '999'), T('ETH', '2026-10-29', '-878.7'), T('ETH', '2026-10-30', '-3204.3'),
  ];
  const open = o.open ?? [T('BNB', 5977929, 'always-up', 'up', iso('2026-10-30T12:57:01Z'), 'open'), T('BTC', 5977929, 'rubber-band', 'down', iso('2026-10-30T12:57:01Z'), 'open')];
  const rounds = o.rounds ?? [T('BNB', 5977929, 'open', '2026-10-30T12:55:00Z', '2026-10-30T13:00:00Z', '2026-10-30T13:05:00Z', '', ''), T('BTC', 5977929, 'open', '2026-10-30T12:55:00Z', '2026-10-30T13:00:00Z', '2026-10-30T13:05:00Z', '', ''), T('BNB', 5977928, 'live', '2026-10-30T12:50:00Z', '2026-10-30T12:55:00Z', '2026-10-30T13:00:00Z', '', '')];
  return [
    '__SEC_daily', ...daily,
    '__SEC_ctrl_daily', T('2026-10-29', '-900.2'), T('2026-10-30', '-300.3'),
    '__SEC_asset7', T('BNB', 8890, 8847, 0, 14487, 0), T('BTC', 8837, 8910, 0, 14476, 0), T('ETH', 8783, 8846, 0, 14593, 0),
    '__SEC_brain7', T('always-up', 2916, 3126, 0), T('momentum-5m', 3041, 3001, 0), T('rubber-band', 825, 808, 4409),
    '__SEC_brainbp', T('always-up', '-1200.5'), T('momentum-5m', '2754.3'), T('rubber-band', '3906'),
    '__SEC_trades',
    T('BNB', 5977928, 'always-up', 'up', 'loss', 'down', '2026-10-30T12:52:02Z', ''),
    T('BTC', 5977928, 'momentum-5m', 'down', 'win', 'down', '2026-10-30T12:52:02Z', ''),
    T('ETH', 5977927, 'rubber-band', 'down', 'win', 'down', '2026-10-30T12:47:02Z', '85.5'),
    T('ETH', 5977927, 'always-up', 'up', 'loss', 'down', '2026-10-30T12:47:02Z', '-85.5'),
    T('BNB', 5977926, 'momentum-5m', 'up', 'void', '', '2026-10-30T12:42:02Z', '0'),
    '__SEC_open', ...open,
    '__SEC_rounds', ...rounds,
    '__SEC_heat', T('ETH', 498159, 'scored', '2026-10-30T12:06:29Z', 'momentum-5m', 0), T('BNB', 498158, 'void', '2026-10-30T11:05:30Z', '', 2),
    '__SEC_tick', T('worker', '2026-10-30T12:59:40Z', 282285), T('cron', '2026-09-26T17:07:07Z', 1),
    '__SEC_brains', '17',
    ...(o.end === false ? [] : ['__SEC_end']),
    '',
  ].join('\n');
}

interface Fx { urls?: Partial<Record<keyof typeof HUB_URLS, unknown>>; env?: string | null; psql?: string | null | (() => string | null); noExec?: boolean; now?: () => number }
interface Call { cmd: string; args: string[]; o: { timeoutMs: number; env?: Record<string, string>; stdin?: string } }
function deps(fx: Fx = {}): HubDeps & { calls: Call[] } {
  const byUrl = new Map<string, unknown>(Object.entries(HUB_URLS).map(([k, url]) => [url, fx.urls?.[k as keyof typeof HUB_URLS]]));
  const calls: Call[] = [];
  const env = fx.env === undefined ? LAB_ENV : fx.env;
  const d: HubDeps & { calls: Call[] } = {
    calls,
    fetchJson: async (url) => { const a = byUrl.get(url); if (a instanceof Error) throw a; if (a === undefined) throw new Error('fetch failed: ECONNREFUSED'); return a; },
    latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null,
    readText: async (f) => (f === `${HOME}/bbai-updown-lab/lab.env` ? env : null),
    readTail: async () => null, listDir: async () => null, fileMtime: async () => null, systemdShow: async () => null,
    now: fx.now ?? (() => NOW), self: () => ({ uptimeMs: 1000, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME,
  };
  if (!fx.noExec) d.exec = async (cmd, args, o) => { calls.push({ cmd, args, o }); const v = fx.psql === undefined ? psqlOut() : fx.psql; return typeof v === 'function' ? v() : v; };
  return d;
}
const ALL_OK: Fx['urls'] = { updown: HEALTH, updownStaging: { ...HEALTH, ts: NOW }, updownBoard: BOARD };
const section = (secs: HubSection[], title: RegExp): HubSection | undefined => secs.find((s) => title.test(s.title));
const table = (secs: HubSection[], title: RegExp): Extract<HubSection, { kind: 'table' }> => { const s = section(secs, title); if (!s || s.kind !== 'table') throw new Error(`no table ${title}`); return s; };

describe('collectUpdown · paper record', () => {
  it('runs ONE read-only psql on stdin (fixed argv, read-only transaction, password only in env) and shows the trades table newest first', async () => {
    const d = deps({ urls: ALL_OK });
    const m = await collectUpdown(d);
    expect(d.calls).toHaveLength(1);
    const c = d.calls[0]!;
    expect(c.cmd).toBe('psql');
    expect(c.args).toEqual(['postgres://labuser@127.0.0.1:15432/bbai_updown_lab', '-X', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1']);
    expect(c.args.join(' ')).not.toContain('s3cret');
    expect(c.o.env).toEqual({ PGOPTIONS: '-c default_transaction_read_only=on', PGCONNECT_TIMEOUT: '4', PGPASSWORD: 's3cret' });
    expect(c.o.timeoutMs).toBe(8000);
    expect(c.o.stdin).toMatch(/__SEC_daily[\s\S]*__SEC_ctrl_daily[\s\S]*__SEC_trades[\s\S]*__SEC_end/);
    expect(c.o.stdin).not.toMatch(/\b(insert|update|delete|drop|alter|truncate|create)\b/i);
    expect(m.state).toBe('ok');
    expect(m.tag).toBe('PAPER');
    expect(m.page!.headline).toBe('7일 엣지 +1.7%p — 대조군보다 앞섬');
    expect(m.page!.decision).toContain('최악 Momentum Scalper 7일 +2,754.3 히트 점수'); // the control brain is not a candidate
    expect(m.page!.decision).toContain('최고 Liquidation Hunter +3,906 히트 점수');
    expect(m.page!.decision).toContain('Liquidation Hunter 7연승');
    const t = table(m.page!.sections, /최근 콜/);
    expect(t.columns).toEqual(['시각(KST)', '자산', '브레인', '방향', '결과', '히트 점수', '라운드']);
    expect(t.num).toEqual([5, 6]);
    expect(t.rows).toHaveLength(5);
    expect(t.rows[0]).toEqual(['10-30 21:52', 'BNB', 'Always Up', '상승', '패', '—', '#5977928']);
    expect(t.rows[2]).toEqual(['10-30 21:47', 'ETH', 'Liquidation Hunter', '하락', '승', '+85.5', '#5977927']);
    expect(t.rows[3]![5]).toBe('−85.5');
    expect(t.rows[4]![4]).toBe('무효');
    expect(m.sources.map((s) => [s.name, s.ok])).toEqual([['app :3090', true], ['staging :3198', true], ['board API', true], ['lab DB (psql)', true]]);
    expect(m.metrics).toMatchObject({ '앱': '정상', DB: '연결됨', '스테이징': '정상', '7일 승률': '49.9%', '7일 히트 점수': '−5,383.6 히트 점수', '열린 콜': 2 });
    expect(m.lastActivity).toBe('2026-10-30T13:00:00.000Z'); // newest of calls, ticks and health
  });

  it('daily chart: 14 KST day labels oldest → newest, one aligned series per asset plus a cumulative line, zero line, bp unit', async () => {
    const m = await collectUpdown(deps({ urls: ALL_OK }));
    const ch = section(m.page!.sections, /일별 히트 점수/);
    if (!ch || ch.kind !== 'chart') throw new Error('no chart');
    expect(section(m.page!.sections, /집계 기준/)).toMatchObject({ kind: 'text' });
    expect(section(m.page!.sections, /집계 기준/)!.kind === 'text' && (section(m.page!.sections, /집계 기준/) as { body: string }).body).toContain('대조군 (The Coin, Always Up)');
    expect(ch.x).toHaveLength(14);
    expect(ch.x[0]).toBe('10-17');
    expect(ch.x[13]).toBe('10-30');
    expect(ch.unit).toBe('히트 점수');
    expect(ch.zero).toBe(true);
    expect(ch.series.map((s) => s.name)).toEqual(['BNB', 'BTC', 'ETH', '누적(합계)']);
    for (const s of ch.series) expect(s.values).toHaveLength(14);
    const bnb = ch.series[0]!, eth = ch.series[2]!, cum = ch.series[3]!;
    expect(bnb.style).toBe('bar');
    expect(bnb.values[0]).toBe(198.7); // 10-17
    expect(bnb.values[1]).toBeNull(); // 10-18: no heat
    expect(bnb.values[12]).toBe(-156.6); // 10-29
    expect(bnb.values[13]).toBe(-33.8); // 10-30
    expect(eth.values).not.toContain(999); // 10-16 is outside the window
    expect(cum.style).toBe('line');
    expect(cum.values[0]).toBe(198.7);
    expect(cum.values[1]).toBe(198.7); // carried forward
    expect(cum.values[13]).toBeCloseTo(-5184.9, 1);
    const kpis = Object.fromEntries(m.page!.kpis.map((k) => [k.label, k]));
    expect(kpis['오늘']).toMatchObject({ value: '−3,264.6', unit: '히트 점수', status: 'bad', hint: '어제 −2,119 · 대조군 제외' });
    expect(kpis['7일 누적']).toMatchObject({ value: '−5,383.6', unit: '히트 점수' });
    expect(kpis['7일 승률']).toMatchObject({ value: '49.9%', hint: '승 26,510 · 패 26,603 · 기권 43,556 · 대조군 제외 · 대조군 48.3%' });
    expect(kpis['최근 히트']).toBeUndefined(); // an ID is not a figure: the round sits in 열린 콜's hint, the heat in 환경
    expect(kpis['열린 콜']!.hint).toMatch(/^라운드 #5977929 오픈 · 종료 /);
    const cards = section(m.page!.sections, /자산별/);
    if (!cards || cards.kind !== 'cards') throw new Error('no cards');
    expect(cards.items.map((c) => c.title)).toEqual(['BNB', 'BTC', 'ETH']);
    expect(cards.items[0]!.spark!.values).toEqual(bnb.values);
    expect(cards.items[0]!.rows.map((r) => [r.label, r.value])).toEqual([['7일 승률', '50.1%'], ['7일 누적', '−190.4 히트 점수'], ['오늘', '−33.8 히트 점수'], ['어제', '−156.6 히트 점수']]);
    expect(cards.items[2]!.rows[3]).toMatchObject({ label: '어제', value: '−878.7 히트 점수', status: 'bad' });
  });

  it('brain table joins the 30-day board with the 7-day DB record, sorted by 7-day bp, rule column stays one clipped line', async () => {
    const m = await collectUpdown(deps({ urls: ALL_OK }));
    const t = table(m.page!.sections, /브레인 성적/);
    expect(t.title).toBe('브레인 성적 (30일 보드 + 7일 DB)');
    expect(t.columns).toEqual(['이름', '규칙', 'n', '승률', '엣지', '등급', '연승', '7일 승/패', '7일 히트 점수']);
    expect(t.clip).toEqual([1]);
    expect(t.num).toEqual([2, 3, 4, 6, 7, 8]);
    expect(t.rows.map((r) => r[0])).toEqual(['Liquidation Hunter', 'Momentum Scalper', 'Always Up (대조군)']); // controls unranked at bottom
    expect(t.rows[0]).toEqual(['Liquidation Hunter', 'Fades a stretched move.', '5,000', '52%', '+1.5%p', '엣지', '7 / 최고 14', '825 / 808', '+3,906']);
    expect(t.rows[2]!.slice(3)).toEqual(['47.8%', '−2.7%p', '상실', '0 / 최고 21', '2,916 / 3,126', '−1,200.5']);
    expect(m.alerts.some((a) => /LOST/.test(a.text))).toBe(false); // the only LOST brain is the control
    expect(m.alerts).toContainEqual({ level: 'info', text: 'BNB 히트 #498158 무효', at: '2026-10-30T11:05:30.000Z' });
    const open = table(m.page!.sections, /열린 콜/);
    expect(open.rows).toEqual([['BNB', '#5977929', 'Always Up', '상승', '10-30 21:57', '오픈'], ['BTC', '#5977929', 'Liquidation Hunter', '하락', '10-30 21:57', '오픈']]);
    expect(open.note).toBe('상승 1 · 하락 1 · 기권 제외');
    const steps = section(m.page!.sections, /라운드 #5977929/);
    if (!steps || steps.kind !== 'steps') throw new Error('no steps');
    expect(steps.items.map((s) => [s.label, s.state])).toEqual([['오픈', 'done'], ['락', 'done'], ['종료', 'active'], ['정산', 'todo']]);
  });

  it('tunnel down (exec null): warn, DB sections replaced by the note, board sections still shown; no exec at all behaves the same', async () => {
    for (const d of [deps({ urls: ALL_OK, psql: null }), deps({ urls: ALL_OK, noExec: true })]) {
      const m = await collectUpdown(d);
      expect(m.state).toBe('warn');
      expect(m.alerts[0]).toMatchObject({ level: 'warn', text: 'DB 터널 끊김 · board API 만 표시' });
      expect(m.sources.find((s) => s.name === 'lab DB (psql)')).toMatchObject({ ok: false });
      expect(m.page!.headline).toBe('페이퍼 · DB 터널 끊김 · board API 만 표시 · 라운드 #5977927');
      expect(m.page!.decision).toContain('bbai-lab-tunnel.service 확인');
      const titles = m.page!.sections.map((s) => s.title);
      expect(titles).toEqual(['DB 기록', '브레인 성적 (30일 보드)', '환경']); // no 집계 기준 without rec
      expect(section(m.page!.sections, /DB 기록/)).toMatchObject({ kind: 'text', body: 'DB 터널 끊김 · board API 만 표시' });
      const t = table(m.page!.sections, /브레인 성적/);
      expect(t.rows).toHaveLength(3);
      expect(t.rows[0]![8]).toBe('—');
      expect(m.metrics).toMatchObject({ 'DB 터널': '끊김' });
      expect(Object.fromEntries(m.page!.kpis.map((k) => [k.label, k.value]))).toMatchObject({ '7일 승률': '—', '열린 콜': '—' });
      expect(m.page!.kpis.find((k) => k.label === '열린 콜')!.hint).toMatch(/^라운드 #5977927.* · 브레인 3$/);
    }
  });

  it('a stopped staging server reads as 꺼짐, quietly: it never moves the state', async () => {
    const { updownStaging: _, ...noStaging } = ALL_OK;
    const m = await collectUpdown(deps({ urls: noStaging }));
    const full = await collectUpdown(deps({ urls: ALL_OK }));
    expect(m.state).toBe(full.state);
    expect(m.alerts.find((a) => a.text === '스테이징 꺼짐')).toMatchObject({ level: 'info' });
    expect(m.sources.find((s) => s.off)).toMatchObject({ error: '꺼짐' });
  });
  it('prod health and board both dead → down mode (staging alone is not enough); health dead but board alive stays a page', async () => {
    const down = await collectUpdown(deps({ urls: { updownStaging: HEALTH } }));
    expect(down).toMatchObject({ state: 'down', tag: 'PAPER', alerts: [{ level: 'bad', text: '응답 없음 · 연결 실패' }] });
    expect(down.sources).toHaveLength(4);
    const half = await collectUpdown(deps({ urls: { updownBoard: BOARD, updownStaging: HEALTH } }));
    expect(half.state).toBe('down');
    expect(half.alerts[0]).toMatchObject({ level: 'bad', text: '프로덕션 응답 없음 · 연결 실패' });
    expect(half.page!.decision).toBe('프로덕션 :3090 응답 없음 — 서비스 가동 여부 확인');
    expect(table(half.page!.sections, /최근 콜/).rows).toHaveLength(5);
    const dbDown = await collectUpdown(deps({ urls: { ...ALL_OK, updown: { ok: true, db: false, ts: NOW } } }));
    expect(dbDown.state).toBe('down');
    expect(dbDown.alerts[0]).toMatchObject({ level: 'bad', text: '앱 DB 연결 끊김' });
  });

  it('never leaks the connection string: no host, port, user, password, db name or @ anywhere in the mode', async () => {
    for (const d of [deps({ urls: ALL_OK }), deps({ urls: ALL_OK, psql: null }), deps({ urls: ALL_OK, psql: 'garbage\nno markers' }), deps({ urls: ALL_OK, env: 'DATABASE_URL=\n' }), deps({ urls: {} })]) {
      const text = JSON.stringify(await collectUpdown(d));
      for (const bad of ['15432', 'postgres', 'bbai_updown_lab', 'labuser', 's3cret', '@', 'DATABASE_URL', 'CRON_SECRET', 'zzz', HOME]) expect(text).not.toContain(bad);
    }
    const bad = await collectUpdown(deps({ urls: ALL_OK, psql: 'garbage\nno markers' }));
    expect(bad.sources.find((s) => s.name === 'lab DB (psql)')).toMatchObject({ ok: false, error: '응답 형식 오류' });
    const noEnv = await collectUpdown(deps({ urls: ALL_OK, env: null }));
    expect(noEnv.sources.find((s) => s.name === 'lab DB (psql)')).toMatchObject({ ok: false, error: '설정 없음' });
    expect(noEnv.state).toBe('warn');
  });

  it('slowCache: a second collect within 60 s reuses the psql answer (one exec per deps); after the TTL it runs again; a failure keeps the stale answer', async () => {
    let t = NOW; let fail = false;
    const d = deps({ urls: ALL_OK, now: () => t, psql: () => (fail ? null : psqlOut()) });
    await collectUpdown(d);
    await collectUpdown(d);
    expect(d.calls).toHaveLength(1);
    t += 59_000;
    await collectUpdown(d);
    expect(d.calls).toHaveLength(1);
    t += 2_000; fail = true;
    const stale = await collectUpdown(d);
    expect(d.calls).toHaveLength(2);
    expect(stale.state).toBe('warn');
    expect(stale.alerts.some((a) => /DB 터널 불안정/.test(a.text))).toBe(true);
    expect(table(stale.page!.sections, /최근 콜/).rows).toHaveLength(5);
    expect(deps({ urls: ALL_OK }).calls).toHaveLength(0); // a fresh deps object gets its own cache
  });

  it('splitDatabaseUrl moves a (percent-decoded) password out of the URL and refuses non-URLs', () => {
    expect(splitDatabaseUrl(DB_URL)).toEqual({ url: 'postgres://labuser@127.0.0.1:15432/bbai_updown_lab', password: 's3cret' });
    expect(splitDatabaseUrl('postgresql://u:p%40ss%2Fx@h/db?sslmode=require')).toEqual({ url: 'postgresql://u@h/db?sslmode=require', password: 'p@ss/x' });
    expect(splitDatabaseUrl('postgres://u@h/db')).toEqual({ url: 'postgres://u@h/db', password: null });
    expect(splitDatabaseUrl('host=h password=x')).toBeNull();
    expect(splitDatabaseUrl('mysql://u:p@h/db')).toBeNull();
  });
  it('helpers: parseDatabaseUrl (export, quotes, empty) and parsePsqlSections', () => {
    expect(parseDatabaseUrl(LAB_ENV)).toBe(DB_URL);
    expect(parseDatabaseUrl("DATABASE_URL='x'\n")).toBe('x');
    expect(parseDatabaseUrl('DATABASE_URL=\n')).toBeNull();
    expect(parseDatabaseUrl('OTHER=1\n')).toBeNull();
    const s = parsePsqlSections('noise\n__SEC_a\n1\t2\n\n__SEC_b\n__SEC_end\n');
    expect([...s.keys()]).toEqual(['a', 'b', 'end']);
    expect(s.get('a')).toEqual([['1', '2']]);
    expect(s.get('b')).toEqual([]);
  });
});

/* ───────── 모의거래 기록 (forward paper) ───────── */

const FWD_NOW = Date.parse('2026-12-07T03:00:30Z'); // 12:00 KST
const fwdStrat = (job: string, sid: string, label: string, o: Record<string, unknown> = {}) => ({ job, sid, label, rule: '규칙', lane: 'ETH 30초', shadow: false, stop_n: 60, n: 0, W: 0, L: 0, win_rate: null, pnl: 0, pnl_kelly: 0, ev: null, candidates: 0, last_signal_kst: null, skips: {}, flags: {}, today_n: 0, today_w: 0, today_pnl: 0, ...o });
const fwdJob = (key: string, title: string, o: Record<string, unknown> = {}) => ({ key, title, runner_status: 'RUNNING', in_window: true, heartbeat_age_s: 1.2, pending: 0, units: { a: 'active', b: 'active' }, paper_only: true, orders_enabled: false, feed_age_s: { quotes: 0.5 }, ...o });
const FWD = (o: Record<string, unknown> = {}) => ({
  schema: 1, as_of: '2026-12-07T03:00:00Z', window: { start: '2026-12-07T09:00:00+09:00', end: '2027-03-07T09:00:00+09:00' },
  jobs: [fwdJob('c1t009', 'C1 · T009'), fwdJob('r4', 'N1 · N2 · A'), fwdJob('r5', '라운드 5')],
  strategies: [
    fwdStrat('c1t009', 'C1', 'C1', { n: 10, W: 7, L: 3, win_rate: 0.7, pnl: 312.5, pnl_kelly: 400, ev: 0.31, last_signal_kst: '12-07 11:55:00', today_n: 2, today_w: 1, today_pnl: 20 }),
    fwdStrat('c1t009', 'T009NF', 'T009NF', { shadow: true, n: 4, W: 1, L: 3, win_rate: 0.25, pnl: -150, ev: -0.5, stop_n: null }),
    fwdStrat('r4', 'N1', 'N1', { n: 60, W: 30, L: 30, win_rate: 0.5, pnl: -42.25, ev: -0.0042, flags: { STOP_RULE_FLAG: 60 } }),
    fwdStrat('r5', 'X1', 'X1', { n: 5, W: 3, L: 2, win_rate: 0.6, pnl: 100, ev: 0.2, today_n: 1, today_w: 1, today_pnl: 80 }),
  ],
  ...o,
});
function fwdDeps(feed: unknown, o: { text?: string | null; missing?: boolean } = {}): HubDeps {
  const d = deps({ urls: ALL_OK, now: () => FWD_NOW });
  const text = o.missing ? null : o.text !== undefined ? o.text : JSON.stringify(feed);
  d.readTail = async (f) => (f.endsWith('.local/state/updown_forward_paper.json') ? text : null);
  d.fileMtime = async (f) => (f.endsWith('.local/state/updown_forward_paper.json') && text !== null ? FWD_NOW : null);
  return d;
}

describe('collectUpdown · 모의거래 기록이 본문', () => {
  it('headline, KPIs and the strategy table come from the feed; 그림자 rows stay out of the totals', async () => {
    const m = await collectUpdown(fwdDeps(FWD()));
    expect(m.page!.headline).toBe('모의거래 4개 가동 중 — 거래 75건 · 승률 53.3% · +$370.25');
    expect(m.page!.kpis.map((k) => [k.label, k.value])).toEqual([['정산 거래', '75'], ['승률', '53.3%'], ['누적 손익', '+$370.25'], ['오늘', '+$100.00']]);
    const t = table(m.page!.sections, /전략별 기록/);
    expect(t.rows).toHaveLength(4);
    expect(t.rows[0]!.slice(0, 10)).toEqual(['C1', 'ETH 30초', '10', '7-3', '70.0%', '+$312.50', '+$400.00', '+31.0%', '+$20.00 (2건)', '12-07 11:55']);
    expect(t.rows[0]![10]).toBe('없음 (n 60부터 판단)');
    expect(t.rows[1]![0]).toBe('T009NF (그림자)');
    expect(t.rows[2]![10]).toBe('중지 규칙 도달 (알림만)');
    expect(m.metrics).toMatchObject({ '모의 전략': '4개 가동', '정산 거래': 75 });
    expect(m.metrics).not.toHaveProperty('7일 히트 점수');
  });

  it('a later-starting bundle: the card count follows the feed and the bundle shows its own period', async () => {
    const f = FWD({ jobs: [fwdJob('c1t009', 'C1 · T009'), fwdJob('r5', '라운드 5'), fwdJob('fr', '친구 규칙 (㉟ ㊵ ㉒)', { window: { start: '2026-12-07T14:30:00+09:00', end: '2027-03-07T14:30:00+09:00' } })],
      strategies: [fwdStrat('c1t009', 'C1', 'C1'), fwdStrat('r5', 'X1', 'X1'), fwdStrat('fr', 'FR35', 'FR35 ㉟ 10분', { lane: 'ETH 10분' }), fwdStrat('fr', 'FR40c', 'FR40c ㊵ 4시간', { shadow: true, lane: 'ETH 10분' })] });
    const m = await collectUpdown(fwdDeps(f));
    const cards = m.page!.sections.find((x) => x.kind === 'cards' && /가동 상태/.test(x.title));
    if (!cards || cards.kind !== 'cards') throw new Error('no cards');
    expect(cards.title).toBe('가동 상태 · 모의거래 3묶음');
    const fr = cards.items.find((c) => c.title.startsWith('친구 규칙'))!;
    expect(fr.rows!.map((r) => r.label)).toContain('기간 (KST)');
    expect(fr.rows!.find((r) => r.label === '기간 (KST)')!.value).toBe('12-07 14:30 ~ 03-07 14:30');
    expect(cards.items.find((c) => c.title === '라운드 5')!.rows!.map((r) => r.label)).not.toContain('기간 (KST)');
    const t = table(m.page!.sections, /전략별 기록/);
    expect(t.rows.map((r) => r[0])).toEqual(['C1', 'X1', 'FR35 ㉟ 10분', 'FR40c ㊵ 4시간 (그림자)']);
  });

  it('the old heat-score page is kept whole inside one collapsed group (nothing deleted) and its info notes move there', async () => {
    const m = await collectUpdown(fwdDeps(FWD()));
    const g = m.page!.sections[m.page!.sections.length - 1]!;
    if (g.kind !== 'group') throw new Error('no group');
    expect(g.open).toBe(false);
    expect(g.title).toContain('게임 히트 점수');
    expect(g.lead).toContain('7일 엣지 +1.7%p — 대조군보다 앞섬');
    expect(g.sections.length).toBeGreaterThan(1); // old heat-score sections kept (board/DB may be incomplete)
    expect(g.sections.some((s) => /브레인 성적/.test(s.title))).toBe(true);
    expect(g.sections.some((s) => /환경/.test(s.title))).toBe(true);
  });

  it('a stop flag is a note, not a stop; a late feed or a stopped runner warns', async () => {
    const m = await collectUpdown(fwdDeps(FWD()));
    expect(m.page!.decision).toContain('중지 규칙 도달: N1');
    // a stop flag is shown as a badge on the strategy's row, not as a top alert
    expect(m.alerts.some((a) => /중지 규칙/.test(a.text))).toBe(false);
    expect(m.updown!.active.find((r) => r.id === 'N1')!.stop).toBe(true);
    expect(m.updown!.active.find((r) => r.id === 'C1')!.stop).toBe(false);
    const late = await collectUpdown(fwdDeps(FWD({ as_of: '2026-12-07T02:50:00Z' })));
    expect(late.state).toBe('warn');
    expect(late.alerts.some((a) => /기록 갱신 멈춤/.test(a.text))).toBe(true);
    const dead = await collectUpdown(fwdDeps(FWD({ jobs: [fwdJob('r5', '라운드 5', { runner_status: 'CRASHED' })] })));
    expect(dead.alerts.some((a) => /러너 CRASHED/.test(a.text))).toBe(true);
    const live = await collectUpdown(fwdDeps(FWD({ jobs: [fwdJob('r5', '라운드 5', { orders_enabled: true })] })));
    expect(live.alerts.some((a) => /모의 전용 표시가 풀림/.test(a.text))).toBe(true);
  });

  it('the UPDOWN view: hero totals leave compare rows out, rows sorted by P&L, idle and compare rows folded, break-even and overlap-free numbers come through', async () => {
    const f = FWD({
      strategies: [
        fwdStrat('c1t009', 'C1', 'C1', { n: 10, W: 7, L: 3, win_rate: 0.7, avg_payout: 0.75, pnl: 312.5, ev: 0.31, recent: [{ t: 1, p: 75 }, { t: 2, p: -100 }], today_n: 2, today_w: 1, today_pnl: 20, blurb: 'ETH 5분 급등(+0.2%↑·거래량 급증) → ETH 30초 하락' }),
        fwdStrat('c1t009', 'T009NF', 'T009NF', { shadow: true, n: 4, W: 1, L: 3, win_rate: 0.25, pnl: -150, stop_n: null }),
        fwdStrat('r4', 'N1', 'N1', { n: 60, W: 30, L: 30, win_rate: 0.5, avg_payout: 0.75, pnl: -42.25, flags: { STOP_RULE_FLAG: 60 } }),
        fwdStrat('r4', 'A3', 'A3'),
        fwdStrat('r5', 'R5_2', 'R5_2'),
        fwdStrat('fr', 'FR35', 'FR35 \u325F 10분'),
        fwdStrat('r5', 'X1', 'X1', { n: 5, W: 3, L: 2, win_rate: 0.6, avg_payout: 0.75, pnl: 100, today_n: 1, today_w: 1, today_pnl: 80 }),
      ],
      series: [{ t: 1_796_600_000, cum: 75 }, { t: 1_796_600_600, cum: -25 }, { t: 1_796_601_000, cum: 370.25 }],
      unique: { n: 60, W: 33, pnl: 200 },
    });
    const v = (await collectUpdown(fwdDeps(f))).updown!;
    expect(v.phase).toBe('running');
    expect(v.hero).toMatchObject({ pnl: 370.25, n: 75, w: 40, l: 35, todayPnl: 100, todayN: 3, uniqueN: 60, uniqueW: 33, uniquePnl: 200 });
    expect(v.hero.winRate).toBeCloseTo(40 / 75, 6);
    expect(v.hero.breakEven).toBeCloseTo(1 / 1.75, 6);
    expect(v.active.map((r) => r.id)).toEqual(['C1', 'X1', 'N1']);
    expect(v.idle.map((r) => r.id)).toEqual(['A3', 'R5_2', 'FR35']);
    expect(v.idle.find((r) => r.id === 'R5_2')!.label).toBe('R5-2'); // no snake_case in the owner's words
    expect(v.idle.find((r) => r.id === 'FR35')!.label).toBe('FR35 · 10분'); // the circled-number glyph is dropped
    expect(v.compare.map((r) => [r.id, r.compare])).toEqual([['T009NF', true]]);
    expect(v.active[0]!.recent).toEqual([75, -100]);
    expect(v.active[0]!.blurb).toBe('ETH 5분 급등(+0.2%↑·거래량 급증) → ETH 30초 하락');
    expect(v.idle.find((r) => r.id === 'A3')!.blurb).toBe(''); // older feed without blurb stays blank
    expect(v.series.map((p) => p.v)).toEqual([75, -25, 370.25]);
    expect(v.series[0]!.t).toBe(1_796_600_000_000); // epoch ms
    expect(v.runner).toMatchObject({ ok: true, pending: 0 });
    expect(v.windowText).toBe('12-07 09:00 ~ 03-07 09:00');
  });

  it('the view tolerates an older feed (no series, no overlap numbers, no payouts) and says so with nulls', async () => {
    const v = (await collectUpdown(fwdDeps(FWD()))).updown!;
    expect(v.series).toEqual([]);
    expect(v.hero.uniqueN).toBeNull();
    expect(v.hero.breakEven).toBeNull();
    const dead = (await collectUpdown(fwdDeps(FWD({ jobs: [fwdJob('r5', '라운드 5', { runner_status: 'CRASHED' })] })))).updown!;
    expect(dead.runner.ok).toBe(false);
    const late = (await collectUpdown(fwdDeps(FWD({ as_of: '2026-12-07T02:50:00Z' })))).updown!;
    expect(late.runner).toMatchObject({ ok: false, text: '기록 갱신 멈춤' });
  });

  it('overlap-free numbers are hidden when they equal the summed ones', async () => {
    const f = FWD({ unique: { n: 75, W: 40, pnl: 370.25 } });
    expect((await collectUpdown(fwdDeps(f))).updown!.hero.uniqueN).toBeNull();
  });

  it('before the window opens the headline says so; with no trades yet it says 아직 정산된 거래 없음', async () => {
    const zero = FWD({ strategies: [fwdStrat('r5', 'X1', 'X1')] });
    const open = await collectUpdown(fwdDeps(zero));
    expect(open.page!.headline).toBe('모의거래 1개 가동 중 — 아직 정산된 거래 없음');
    const d = fwdDeps(zero); d.now = () => Date.parse('2026-12-06T10:00:00Z');
    expect((await collectUpdown(d)).page!.headline).toBe('모의거래 1개 대기 중 — 12-07 09:00에 시작');
  });

  it('no file → the page is exactly the old one (no extra alert); a broken file → old page + a warning', async () => {
    const none = await collectUpdown(fwdDeps(null, { missing: true }));
    expect(none.page!.headline).toBe('7일 엣지 +1.7%p — 대조군보다 앞섬');
    expect(none.alerts.some((a) => /모의거래/.test(a.text))).toBe(false);
    const broken = await collectUpdown(fwdDeps(null, { text: '{ not json' }));
    expect(broken.page!.headline).toBe('7일 엣지 +1.7%p — 대조군보다 앞섬');
    expect(broken.alerts.some((a) => /모의거래 기록 읽기 실패/.test(a.text))).toBe(true);
  });

  it('the paper record still shows when the game app (:3090) and the board are down', async () => {
    const d = fwdDeps(FWD());
    const down = deps({ urls: {}, now: () => FWD_NOW });
    down.readTail = d.readTail; down.fileMtime = d.fileMtime;
    const m = await collectUpdown(down);
    expect(m.state).toBe('ok');
    expect(m.page!.headline).toContain('모의거래 4개 가동 중');
    expect(m.metrics).toMatchObject({ '정산 거래': 75 });
    expect(m.alerts.some((a) => /응답 없음|앱 DB|board API|DB 터널/.test(a.text))).toBe(false);
    const g = m.page!.sections[m.page!.sections.length - 1]!;
    if (g.kind !== 'group') throw new Error('no group');
    expect(g.badge).toBe('주의');
    expect(g.lead).toMatch(/게임 레인/);
  });

  it('game-lane faults (앱 DB, board 503, DB tunnel) stay inside the collapsed heat-score group', async () => {
    const d = fwdDeps(FWD());
    const bad = deps({
      urls: { ...ALL_OK, updown: { ok: true, db: false, ts: FWD_NOW }, updownBoard: new Error('HTTP 503') },
      now: () => FWD_NOW, psql: null,
    });
    bad.readTail = d.readTail; bad.fileMtime = d.fileMtime;
    const m = await collectUpdown(bad);
    expect(m.state).toBe('ok');
    expect(m.page!.headline).toContain('모의거래 4개 가동 중');
    expect(m.alerts.some((a) => /앱 DB|board API|DB 터널|HTTP 503/.test(a.text))).toBe(false);
    const g = m.page!.sections[m.page!.sections.length - 1]!;
    if (g.kind !== 'group') throw new Error('no group');
    expect(g.open).toBe(false);
    expect(g.badge).toBe('주의');
    const st = g.sections.find((s) => s.kind === 'list' && /게임 레인 상태/.test(s.title));
    if (!st || st.kind !== 'list') throw new Error('no game status list');
    const texts = st.items.map((i) => i.text).join('\n');
    expect(texts).toMatch(/게임 히트 점수 · 앱 DB 연결 끊김/);
    expect(texts).toMatch(/게임 히트 점수 · board API 응답 없음 · HTTP 503/);
    expect(texts).toMatch(/게임 히트 점수 · DB 터널 끊김/);
    expect(g.sections.length).toBeGreaterThan(1); // heat-score sections kept even if board/DB are incomplete
  });
});
