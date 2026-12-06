import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HubFriendCards, HubCardItem, HubSection } from '../../shared/hub-types';
import { ACCOUNT_METADATA_PY, collectQuant, fmtVal, fmtWon, fmtWonExact, friendTable, parseFriends, sumCheck } from './quant';
import { HUB_URLS, type HubDeps } from './shared';

const NOW = Date.parse('2026-10-30T13:00:00Z'); // 10-30 22:00 KST → 어제 = 10-29, 7일 = 10-23~10-29
const HOME = '/Users/alice';
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString();

interface Fx { urls?: Partial<Record<keyof typeof HUB_URLS, unknown>>; files?: Record<string, string>; dirs?: Record<string, string[]>; mtimes?: Record<string, number>; units?: Record<string, Record<string, string>> }
interface Spy { reads: string[] }

/** Deps over an in-memory filesystem (paths relative to HOME), canned URLs and canned systemd units; `spy` counts reads. */
function deps(fx: Fx, spy: Spy = { reads: [] }): HubDeps {
  const byUrl = new Map<string, unknown>(Object.entries(HUB_URLS).map(([k, url]) => [url, fx.urls?.[k as keyof typeof HUB_URLS]]));
  const rel = (p: string): string => (p.startsWith(HOME + '/') ? p.slice(HOME.length + 1) : p);
  return {
    fetchJson: async (url) => { const a = byUrl.get(url); if (a instanceof Error) throw a; if (a === undefined) throw new Error('fetch failed: ECONNREFUSED'); return a; },
    latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null,
    readText: async (f) => { spy.reads.push(rel(f)); return fx.files?.[rel(f)] ?? null; },
    readTail: async (f, max) => { const t = fx.files?.[rel(f)]; return t === undefined ? null : t.slice(-max); },
    listDir: async (d) => fx.dirs?.[rel(d)] ?? null,
    fileMtime: async (f) => fx.mtimes?.[rel(f)] ?? null,
    systemdShow: async (u) => fx.units?.[u] ?? (fx.units ? { LoadState: 'not-found', ActiveState: 'inactive' } : null),
    now: () => NOW, self: () => ({ uptimeMs: 1000, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME,
  };
}
// 지난 자료는 접힌 묶음 하나 안에 있다: 찾을 때는 묶음 안까지 본다.
const flat = (secs: HubSection[]): HubSection[] => secs.flatMap((s) => (s.kind === 'group' ? [s, ...flat(s.sections)] : [s]));
const section = (secs: HubSection[], title: RegExp): HubSection | undefined => flat(secs).find((s) => title.test(s.title));
const cards = (secs: HubSection[], title: RegExp): HubCardItem[] => (section(secs, title) as { items: HubCardItem[] }).items;
const row = (c: HubCardItem, label: RegExp) => c.rows.find((r) => label.test(r.label));
const noHome = (v: unknown): void => { const j = JSON.stringify(v); expect(j).not.toContain(HOME); expect(j).not.toMatch(/\/home\/[a-z]/); expect(j).not.toContain('~/'); expect(j).not.toContain('_src'); };

/* ───────── fixtures ───────── */

const DAYS = ['2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30'];
const day = (net: number, top: [string, number][], extra: Record<string, unknown> = {}) => ({ turn: 2_000_000_000, real: net + 100_000, fee: 100_000, net, fills: 1_000, gross_bp: 5, fee_bp: 4, net_bp: (net / 2_000_000_000) * 1e4, mk_med: 1, ioc_med: -1, top, ...extra });
const equity = (totals: (number | null)[]) => DAYS.slice(2).map((d, i) => (totals[i] === null ? null : { d, krw: totals[i]! * 0.6, coin: totals[i]! * 0.4, otc: 0, total: totals[i] })).filter(Boolean);
const FRIENDS = {
  ok: true, ts: (NOW - 20 * 60_000) / 1000, fee_switch: '2026-09-06',
  accts: ['빗썸1', '빗썸2', '범수3', 'WILL'],
  equity: {
    '빗썸1': [{ d: '2026-03-13', krw: 1, coin: 1, otc: 1, total: 1_550_776_466 }, ...equity([2_000_000_000, 2_050_000_000, 2_100_000_000, 2_120_000_000, 2_146_118_587, 2_150_000_000])],
    '빗썸2': equity([1_800_000_000, 1_810_000_000, 1_820_000_000, 1_830_000_000, 1_864_222_154, 1_870_000_000]),
    '범수3': equity([1_800_000_000, 1_820_000_000, null, 1_850_000_000, 1_860_322_893, 1_865_000_000]), // 10-27 missing → null in the chart
    'WILL': equity([100_000_000, 100_000_000, 100_000_000, 100_000_000, 100_000_000, 100_000_000]),
  },
  daily: {
    '빗썸1': Object.fromEntries(DAYS.map((d, i) => [d, day(i === 0 ? 9_000_000 : 1_000_000, i === 6 ? [['BTC', 700_000], ['ETH', 300_000]] : [['BTC', 500_000], ['SOL', 200_000], ['XRP', 100_000]])])),
    '빗썸2': Object.fromEntries(DAYS.map((d) => [d, day(900_000, [['ETH', 400_000]])])),
    '범수3': Object.fromEntries(DAYS.map((d) => [d, day(d === '2026-10-29' ? -250_000 : 800_000, [['DOGE', -200_000]])])),
    'WILL': Object.fromEntries(DAYS.map((d) => [d, day(100_000, [['PEPE', 50_000]])])),
  },
  gauge: { '빗썸1': { turn: 17_808_629_690, net: 6_160_354, gross_bp: 7.46, fee_bp: 4, net_bp: 3.46, days: 7 }, '빗썸2': { turn: 15_578_386_086, net: 6_342_199, net_bp: 4.07, days: 7 }, '범수3': { turn: 16_909_109_197, net: 5_333_235, net_bp: 3.15, days: 7 }, 'WILL': { turn: 1_000_000_000, net: 700_000, net_bp: 7, days: 7 } },
  market: {}, now_px: {}, p0: { err: 'x' }, verdicts: [], findings: [], episodes: {},
};
const FRIENDS_FILE = '.local/state/friends_snapshot.json';
const INFRA = ['infra watch 2026-10-30 09:00 KST — 🟡 일부 지연', '[linux] ws(best) 🟢 lag 1초', '[aws] 빗썸1 🟢 수집 9초전 · 디스크 60%(잔여 20G) | 빗썸2 🔴 수집 3시간전 · 디스크 57%(잔여 21G) | 범수3 🟢 수집 12초전 · 디스크 49%(잔여 26G)', '[disk] linux 77% 사용'].join('\n');
const FILLS_SH = ['{"ts": 1791691200.1, "symbol": "ONDO", "side": "ask", "krw": 5500, "dry_run": true}', '{"ts": 1791691303.998, "observed_ms": 1791691303736, "symbol": "ONDO", "side": "ask", "krw": 5500, "dry_run": true}', ''].join('\n'); // last fill 2026-10-11 04:01:43Z = 13:01 KST

const tile = (label: string, value: unknown, fmt: string, extra: Record<string, unknown> = {}) => ({ label, value, fmt, src: { path: '/home/max/quant_analyzer/results/v9t/sg_24h.txt' }, ...extra });
const sgTiles = (id: string, fills: number, krw: number, touch: number) => ({ id: `sg_${id}`, title: `채점 24h · ${id}`, kind: 'tiles', asof: '2026-10-10T11:57:28+09:00', note: '10-09 11:52 ~ 11:52 KST', items: [tile('체결N', fills, 'int'), tile('체결대금', krw, 'krw', { unit: 'KRW' }), tile('crossed-at-fill', 22.2, 'pct'), tile('markout5s 중앙', 0, 'bp'), tile('가드취소 touch', touch, 'int'), tile('가드취소 approach', 0, 'int')] });
const liveTiles = (id: string, unit: string) => ({ id: `live_${id}`, title: `라이브 1h · ${id}`, kind: 'tiles', asof: iso(-300_000), note: `${unit}.service · 스냅샷 시각 기준 직전 1시간`, items: [tile('유닛', 'inactive', 'str', { status: 'bad' }), tile('체결 1h', 0, 'int'), tile('tel 마지막 기록', 1674061, 'int', { unit: 's 전', status: 'warn' })] });
const SNAPSHOT = {
  generated_at: iso(-300_000), errors: [],
  tabs: [
    { tab: 'sguard', title: '카피 엔진 S 가드', sections: [
      sgTiles('sh', 2524, 277_458_242, 0), sgTiles('a1', 1496, 190_179_455, 1461),
      { id: 'sg_table', title: '창 × 유닛 비교', kind: 'table', asof: '2026-10-10T11:57:28+09:00', columns: [{ key: 'win', label: '창', fmt: 'str' }, { key: 'unit', label: '유닛', fmt: 'str' }, { key: 'fills', label: '체결N', fmt: 'int' }, { key: 'krw', label: '체결대금', fmt: 'krw' }], rows: [{ win: '1h', unit: 'wf', fills: 53, krw: 2068042, _src: { path: '/home/max/quant_analyzer/results/v9t/sg_1h.txt' } }, { win: '24h', unit: 'sh', fills: 2524, krw: 277_458_242 }] },
      liveTiles('sh', 'v9flws-sh'), liveTiles('a1', 'v9flws-a1'),
      { id: 'summary', title: '요약', kind: 'text', asof: '2026-10-10T12:08:58+09:00', note: '/home/max/quant_analyzer/results/v9t/summary.txt 첫 줄부터', body: '요약' },
    ] },
    { tab: 'choi', title: '최O용 계정 · 선물 헷지', sections: [
      { id: 'hedge_tiles', title: '무헷지 vs 헷지 — 아카이브', kind: 'tiles', asof: '2026-10-09T11:50:00+09:00', note: '아카이브 분석', items: [tile('누적손익 헷지', 1_220_000_000, 'krw', { status: 'ok' }), tile('최대낙폭 무헷지', -1_248_000_000, 'krw', { status: 'bad' }), tile('펀딩 순', -328_000_000, 'krw', { status: 'bad' }), tile('P2 헷지', 826_000_000, 'krw', { status: 'warn' })] },
    ] },
    { tab: 're', title: '빗썸 RE 3계정 봇', sections: [
      { id: 'tiles_빗썸1', title: '빗썸1 — 7일(2026-07-07~07-13)', kind: 'tiles', asof: '2026-07-13T15:48:00+00:00', note: '라이브 아님(아카이브)', items: [tile('주문 수', 515346, 'int'), tile('메이커 회전 순익', -1.39, 'bp', { status: 'bad' })] },
      { id: 'audit_tiles', title: '최종 감사(07-14)', kind: 'tiles', asof: '2026-07-14T12:38:00+09:00', note: '라이브 아님(아카이브)', items: [tile('실자본 판정', 'NO-GO', 'str', { status: 'bad' })] },
    ] },
    { tab: 'misc', title: '기타', sections: [{ id: 'm', title: '미분류', kind: 'tiles', items: [tile('디스크', 97, 'pct', { status: 'warn' })] }] },
  ],
};
const UNITS: Record<string, Record<string, string>> = {
  'v9flws-sh': { Id: 'v9flws-sh.service', LoadState: 'loaded', ActiveState: 'inactive', SubState: 'dead', Result: 'success', NRestarts: '0', Description: 'v9flws_sh paper = S stale 가드 A/B (config/v9flws_sh.json), ~/qa_v9flws' },
  'v9mk4-m3': { Id: 'v9mk4-m3.service', LoadState: 'loaded', ActiveState: 'active', SubState: 'running', Result: 'success', NRestarts: '0', ActiveEnterTimestamp: 'Wed 2026-10-21 18:40:59 UTC', Description: 'v9mk4 paper arm M3 (maker_v2 perp_pull 실험, ~/qa_v9mk4, config/v9mk4_M3.json)' },
  'v9pp-ex': { Id: 'v9pp-ex.service', LoadState: 'loaded', ActiveState: 'failed', SubState: 'failed', Result: 'exit-code', NRestarts: '0', ActiveEnterTimestamp: 'Tue 2026-10-13 16:40:15 UTC', InactiveEnterTimestamp: 'Wed 2026-10-14 15:43:32 UTC', ExecMainExitTimestamp: 'Wed 2026-10-14 15:43:32 UTC', Description: 'v9pp paper = pilot_v5k_ex config 24h trial (~/qa_v9pp, config/v9pp_ex.json)' },
};
const FULL: Fx = {
  urls: { quant: SNAPSHOT },
  files: { [FRIENDS_FILE]: JSON.stringify(FRIENDS), 'quant_analyzer/results/daily/infra_2026-10-30.txt': INFRA, 'quant_analyzer/results/daily/infra_2026-10-29.txt': 'infra watch 2026-10-29 09:00 KST — 🟢 전체 정상\n[aws] 빗썸1 🟢 수집 1초전', 'qa_v9flws/logs/v9flws_sh_fills.jsonl': FILLS_SH },
  dirs: { 'quant_analyzer/results/daily': ['infra_2026-10-29.txt', 'infra_2026-10-30.txt', 'other.txt'] },
  mtimes: { 'qa_v9flws/logs/v9flws_sh_fills.jsonl': Date.parse('2026-10-11T04:03:00Z') },
  units: UNITS,
};

/* ───────── tests ───────── */

describe('QUANT collector (work environment)', () => {
  it('builds all discovered account cards as 친구 계정 관측, kept apart from our paper results', async () => {
    const m = await collectQuant(deps(FULL));
    expect(m).toMatchObject({ id: 'quant', state: 'warn', lastActivity: iso(-20 * 60_000), tag: 'PAPER', metrics: { '친구 계정': 4, '생성': '20분 전' } });
    expect(m.sources.slice(0, 2)).toEqual([{ name: 'snapshot.json', ok: true, ms: 0 }, { name: 'friends_snapshot.json', ok: true, ms: 0 }]);
    expect(m.sources[2]).toMatchObject({ name: 'G1 · IOC 연구 파일', ok: false });
    // the headline is the real Han account's sentence; mock event numbers and friends never enter it, and the tab no longer has a KPI tile wall
    expect(m.page!.headline).toBe('계정 상태 확인 불가 · 상태 자료를 읽지 못했습니다');
    expect(m.page!.headline).not.toMatch(/만원|억/);
    expect(m.page!.kpis).toEqual([]);
    const secs = m.page!.sections;
    const bots = section(secs, /^친구 봇 /) as { kind: 'table'; title: string; columns: string[]; rows: string[][]; sum: number[]; open: boolean };
    expect(bots).toMatchObject({ open: true, columns: ['봇', '거래소', '어제 순익', '7일 순익', '상위 종목', '마지막 관측'], lead: '순익은 수수료 뺀 뒤 · OTC·입금 제외, 계좌 전체' });
    expect(bots).not.toHaveProperty('subs'); // 머리글은 한 줄 — 같은 기준 문구를 칸마다 두 번 쓰지 않는다
    expect(bots.rows.map((r) => r[0])).toEqual(['빗썸1', '빗썸2', '범수3', 'WILL', '합계']);
    expect(bots.sum).toEqual([4]);
    expect(bots.rows[4]![3]).toBe('+18,535,788원'); // the old 친구 계정 7일 tile (+1,854만원), now to the last 원 like the rows
    expect(bots.rows[0]![3]).toBe('+6,160,354원');
    expect(Number(/^친구 봇 (\d+)개/.exec(bots.title)![1])).toBe(bots.rows.length - 1); // title count = rows shown
    expect(bots.rows[4]![1]).toBe('');
    // 카드 재료 (오너 2026-11-16): 주인 칩 · 오늘/7일/30일 · 굴리는 돈 · 많이 번 종목 · 날짜별. 합계 = 카드 값의 합
    const b = (bots as unknown as { bots: HubFriendCards }).bots;
    expect(b.rows.map((r) => r.tag)).toEqual(['bomb', '보섭이', null, null]);
    expect(b.todayAt).toBe('21:40');
    expect(b.rows.map((r) => r.today)).toEqual([1_000_000, 900_000, 800_000, 100_000]);
    expect(b.rows.map((r) => [r.n30, r.n30Days])).toEqual([[15_000_000, 7], [6_300_000, 7], [4_550_000, 7], [700_000, 7]]); // 자료가 7일치뿐 → 「7일치」
    expect(b.n30Days).toBe(7);
    expect(b.totals).toEqual({ today: 2_800_000, n7: 18_535_788, n30: 26_550_000 });
    expect(b.totals!.today).toBe(b.rows.reduce((a, r) => a + r.today!, 0));
    expect(b.totals!.n30).toBe(b.rows.reduce((a, r) => a + r.n30!, 0));
    expect(b.checks).toMatchObject({ today: { ok: true }, n30: { ok: true } });
    expect(b.rows[0]!.capital).toBeCloseTo(2_150_000_000, 0); // 10-30 원화 + 코인
    expect(b.rows[0]!.ret30).toBe(0.7); // 15,000,000 ÷ 21.5억
    expect(b.rows[0]!.symbols).toEqual(['BTC', 'SOL', 'XRP']);
    expect(b.rows[0]!.daily!.map((x) => x.d)).toEqual(['10-23', '10-24', '10-25', '10-26', '10-27', '10-28', '10-29']);
    expect(b.rows[2]!.daily![6]).toEqual({ d: '10-29', net: -250_000 });
    const acct = section(secs, /^친구 계정 관측/) as { kind: 'cards'; items: HubCardItem[]; cols: number; open: boolean; note: string };
    expect(acct).toMatchObject({ cols: 3, open: false, note: expect.stringContaining('우리 PAPER 결과와 합산하지 않음') });
    expect(acct.note).toContain('7일 = 10-23~10-29');
    expect(acct.items.map((c) => [c.title, c.badge, c.state])).toEqual([['빗썸1', '빗썸', 'ok'], ['빗썸2', '빗썸', 'warn'], ['범수3', '거래소 미보고', 'warn'], ['WILL', '거래소 미보고', 'ok']]);
    const b1 = acct.items[0]!;
    expect(b1.sub).toBe('SEED 15.51억 → 21.5억 (+39%) · 원가 기준 · 03-13~10-30');
    expect(b1.rows).toEqual([
      { label: '7일 순익', value: '+616만원 (+3.46bp)', status: 'ok' },
      { label: '어제 순익 (10-29)', value: '+100만원 (+5bp)', status: 'ok' },
      { label: '어제 회전', value: '20억' },
      { label: '어제 체결', value: '1,000건' },
      { label: '어제 수수료', value: '100,000원' },
      { label: '상위 심볼 7일', value: 'BTC +370만원 · SOL +120만원 · XRP +60만원' },
      { label: '수집 상태', value: '🟢 수집 9초전 · 디스크 60%(잔여 20G)', status: 'ok' },
    ]);
    expect(b1.spark).toEqual({ values: [15.51, 20, 20.5, 21, 21.2, 21.46, 21.5], label: '자본(원가) 60일', unit: '억' });
    expect(row(acct.items[1]!, /수집 상태/)).toEqual({ label: '수집 상태', value: '🔴 수집 3시간전 · 디스크 57%(잔여 21G)', status: 'warn' });
    expect(row(acct.items[2]!, /어제 순익/)).toEqual({ label: '어제 순익 (10-29)', value: '-25만원 (-1.25bp)', status: 'bad' });
    noHome(m);
  });

  it('keeps the friend charts (collapsed) aligned on the union of dates', async () => {
    const secs = (await collectQuant(deps(FULL))).page!.sections;
    const eq = section(secs, /자본 추이/) as { kind: 'chart'; title: string; x: string[]; series: { name: string; values: (number | null)[] }[]; unit: string; open: boolean };
    expect(eq.title).toBe('친구 계정 자본 추이 (원가 기준, 억)');
    expect(eq.x).toEqual(['03-13', '10-25', '10-26', '10-27', '10-28', '10-29', '10-30']);
    expect(eq.series[2]!.values).toEqual([null, 18, 18.2, null, 18.5, 18.6, 18.65]);
    expect(eq).toMatchObject({ unit: '억', open: false });
    const daily = section(secs, /일별 순익/) as { kind: 'chart'; x: string[]; zero?: boolean; series: { values: (number | null)[]; style?: string }[] };
    expect(daily.x).toEqual(['10-23', '10-24', '10-25', '10-26', '10-27', '10-28', '10-29']);
    expect(daily.zero).toBe(true);
    expect(daily.series[2]!.values).toEqual([800_000, 800_000, 800_000, 800_000, 800_000, 800_000, -250_000]);
  });

  it('groups the source dashboard red tiles by reason; old experiments read as archive, not as today', async () => {
    const secs = (await collectQuant(deps(FULL))).page!.sections;
    const red = section(secs, /붉은 타일 — 이유별/) as { kind: 'list'; items: { text: string; level: string; hint?: string }[]; open: boolean; note: string };
    expect(red.items.map((i) => [i.level, i.text])).toEqual([
      ['info', '옛 PAPER 실험 2개 — 보관 종료 (10월 A/B)'],
      ['info', '최O용 헷지 분석 3 — 음수/양수에 색만 붙음'],
      ['info', '7월 빗썸 RE 3계정 판정 2 — 실자본 NO-GO'],
      ['warn', '붉은 타일 1 — 디스크'],
    ]);
    expect(red.items[3]!.hint).toBe('미분류: 디스크 = 97%');
    expect(red).toMatchObject({ open: true, note: '10개 · 지금 장애 1' });
    const withoutMisc = { ...SNAPSHOT, tabs: SNAPSHOT.tabs.filter((t) => t.tab !== 'misc') };
    const red2 = section((await collectQuant(deps({ ...FULL, urls: { quant: withoutMisc } }))).page!.sections, /붉은 타일/) as { items: unknown[]; open: boolean; note: string };
    expect(red2.items).toHaveLength(3);
    expect(red2).toMatchObject({ open: false, note: '10개 · 지금 장애 0'.replace('10', '9') });
  });

  it('puts all nine legacy units in a collapsed archive table and keeps them out of today\'s alerts', async () => {
    const m = await collectQuant(deps(FULL));
    expect(section(m.page!.sections, /라이브 페이퍼 유닛/)).toBeUndefined();
    const arch = section(m.page!.sections, /아카이브 — 옛 PAPER 실험 9개/) as { kind: 'table'; open: boolean; rows: string[][] };
    expect(arch.open).toBe(false);
    expect(arch.rows.map((r) => r[0])).toEqual(['v9flws-sh', 'v9flws-a1', 'v9flws-a2', 'v9flwf-ex', 'v9mk4-m0r', 'v9mk4-m3', 'v9mk4-pc', 'v9pp2-ex', 'v9pp-ex']);
    expect(arch.rows[8]).toEqual(['v9pp-ex', '앞선 시범', '실패', '이미 failed · disabled (이력 보존)']);
    expect(arch.rows[1]![2]).toBe('유닛 없음');
    // a failed or stopped legacy unit is history, not a 장애
    expect(m.alerts.some((a) => /v9pp|v9flws|페이퍼 A\/B/.test(a.text))).toBe(false);
    expect(m.page!.decision).not.toMatch(/v9pp|v9flws/);
    expect(m.alerts.map((a) => a.text).join('|')).not.toContain('어제 순익'); // 표가 이미 보여 준다 (같은 항목 두 번 안 보임)
    expect(section(m.page!.sections, /10월 A\/B 24h/)).toMatchObject({ kind: 'table', open: false, columns: ['창', '유닛', '체결N', '체결대금'], rows: [['1h', 'wf', '53', '2,068,042원'], ['24h', 'sh', '2,524', '2.77억']] });
    const older = m.page!.sections[m.page!.sections.length - 1] as Extract<HubSection, { kind: 'group' }>;
    expect(older).toMatchObject({ kind: 'group', open: false, title: `지난 자료 · 기록 ${older.sections.length}개` }); // 지난 자료는 맨 아래 접힌 묶음 하나
    const last = older.sections[older.sections.length - 1] as { kind: 'table'; title: string; open: boolean; rows: string[][] };
    expect(last).toMatchObject({ kind: 'table', title: '보관 — 지난 실험', open: false });
    expect(last.rows.map((r) => r[0])).toEqual(['G1 페이퍼', 'G2', 'OKX 메이킹', '퍼프 아비트라지']);
    expect(flat(m.page!.sections).find((x) => x.kind === 'raw')).toMatchObject({ href: '/hub/p/quant/', embed: true });
    const fresh = section(m.page!.sections, /^자료 신선도/) as { kind: 'table'; rows: string[][] };
    expect(fresh.rows.find((r) => r[0] === '친구 계정 스냅샷')).toEqual(['친구 계정 스냅샷', '실계좌 관측', '10-30 21:40', '20분 전', '최신 (30분 주기)']);
    expect(fresh.rows.find((r) => r[0] === '옛 A/B 24h 스코어')).toEqual(['옛 A/B 24h 스코어', '아카이브', '10-09 11:52 ~ 10-10 11:52', '10-10 11:57', '보관']);
    expect(fresh.rows.find((r) => r[0] === 'MacBook 연구 원천')![4]).toBe('이 서버에서 읽을 수 없음');
    noHome(m);
  });

  it('without the friends file the page degrades to a text section; with nothing at all it is down', async () => {
    const m = await collectQuant(deps({ ...FULL, files: { 'quant_analyzer/results/daily/infra_2026-10-30.txt': INFRA } }));
    expect(m.alerts.map((a) => a.text)).toContain('친구 계정 스냅샷 없음 — 계정 수치는 원본 대시보드 기준');
    expect(m.sources[1]).toEqual({ name: 'friends_snapshot.json', ok: false, ms: 0, error: '파일 없음' });
    expect(section(m.page!.sections, /^디떱봇$/)).toMatchObject({ kind: 'text', body: '확인 불가', open: true });
    expect(section(m.page!.sections, /자본 추이/)).toBeUndefined();
    const m2 = await collectQuant(deps({ ...FULL, urls: {} }));
    expect(section(m2.page!.sections, /붉은 타일/)).toMatchObject({ items: [{ level: 'ok', text: '원본 대시보드 응답 없음 — 타일 확인 불가' }] });
    const m3 = await collectQuant(deps({ units: UNITS }));
    expect(m3).toMatchObject({ state: 'down', sources: [{ name: 'snapshot.json', ok: false }, { name: 'friends_snapshot.json', ok: false }] });
    noHome(m);
    noHome(m2);
  });

  it('flags a stale friends snapshot as information about the friend accounts; a broken friends file is reported, not thrown', async () => {
    const stale = { ...FRIENDS, ts: (NOW - 3 * 3_600_000) / 1000 };
    const m = await collectQuant(deps({ ...FULL, files: { ...FULL.files, [FRIENDS_FILE]: JSON.stringify(stale), 'quant_analyzer/results/daily/infra_2026-10-27.txt': INFRA }, dirs: { 'quant_analyzer/results/daily': ['infra_2026-10-27.txt'] } }));
    expect(m.alerts.find((a) => a.text === '친구 계정 스냅샷 3시간 0분 전 — 30분 주기보다 늦음')).toMatchObject({ level: 'info' });
    expect(row(cards(m.page!.sections, /^친구 계정 관측/)[0]!, /수집 상태/)).toEqual({ label: '수집 상태', value: '🟢 수집 9초전 · 디스크 60%(잔여 20G) (10-27 보고)', status: 'warn' });
    const broken = await collectQuant(deps({ ...FULL, files: { ...FULL.files, [FRIENDS_FILE]: '{not json' } }));
    expect(broken.sources[1]).toMatchObject({ name: 'friends_snapshot.json', ok: false, error: '응답 형식 오류' });
    expect(section(broken.page!.sections, /^디떱봇$/)).toMatchObject({ kind: 'text', body: '확인 불가' });
  });

  it('reads the friends file once per deps within the slow cache window and never leaks the home path', async () => {
    const spy: Spy = { reads: [] };
    const d = deps(FULL, spy);
    const a = await collectQuant(d);
    const b = await collectQuant(d);
    expect(spy.reads.filter((f) => f === FRIENDS_FILE)).toHaveLength(1);
    expect(b.page!.headline).toBe(a.page!.headline);
    const spy2: Spy = { reads: [] };
    await collectQuant(deps(FULL, spy2)); // a different deps object → its own cache
    expect(spy2.reads.filter((f) => f === FRIENDS_FILE)).toHaveLength(1);
    noHome(a);
  });

  it('friendTable: 굴리는 돈이 0 이거나 없으면 수익률은 비우고(0% 아님), 없는 오늘·30일은 합계에서 빠진다', () => {
    const base = { exchange: '빗썸', y: null, syms: '—', seen: '—' };
    const t = friendTable([
      { ...base, label: 'a', n7: 100, today: 10, n30: 300, n30Days: 12, capital: 0 },
      { ...base, label: 'b', n7: 50, today: null, n30: null, n30Days: 0, capital: null },
      { ...base, label: 'c', n7: -20, n30: 60, n30Days: 5, capital: 6000 },
    ], 'n') as { bots: HubFriendCards };
    expect(t.bots.rows.map((r) => r.ret30)).toEqual([null, null, 1]);
    expect(t.bots.totals).toEqual({ today: 10, n7: 130, n30: 360 });
    expect(t.bots.n30Days).toBe(12);
    expect(t.bots.checks).toMatchObject({ today: { ok: true }, n30: { ok: true } });
    expect(t.bots.rows.map((r) => r.tag)).toEqual([null, null, null]);
    expect(t.bots).not.toHaveProperty('todayAt');
  });

  it('parseFriends is defensive and fmtVal/fmtWon format as documented', () => {
    expect(parseFriends(null)).toBeNull();
    expect(parseFriends([])).toBeNull();
    expect(parseFriends({})).toEqual({ ts: null, ok: true, accts: [] });
    const f = parseFriends({ ok: false, ts: 'nope', accts: ['x', 7], equity: { x: [{ d: '2026-01-02', total: 2 }, { d: 'bad', total: 1 }, { d: '2026-01-01', total: 'z' }, { d: '2026-01-01', total: 1 }] }, daily: { x: { '2026-01-01': { net: 1, top: [['A', 1], ['B', 'q'], 'junk'] }, junk: {} } }, gauge: { x: 'no' } })!;
    expect(f.ok).toBe(false);
    expect(f.ts).toBeNull();
    expect(f.accts).toEqual([{ name: 'x', equity: [{ d: '2026-01-01', total: 1, krw: null, coin: null }, { d: '2026-01-02', total: 2, krw: null, coin: null }], daily: [{ d: '2026-01-01', turn: null, fee: null, net: 1, fills: null, netBp: null, top: [['A', 1]] }], gauge: null }]);
    expect(fmtVal(8377335079, 'krw')).toBe('83.77억');
    expect(fmtVal(-1.39, 'bp')).toBe('-1.39 bp');
    expect(fmtVal(null, 'bp')).toBe('—');
    expect(fmtVal('NO-GO', 'str')).toBe('NO-GO');
    expect(fmtWon(17_836_000)).toBe('+1,784만원');
    expect(fmtWon(-244_492)).toBe('-24만원');
    expect(fmtWon(215_000_000)).toBe('+2.15억');
    expect(fmtWon(900)).toBe('+900원');
  });
});

const upbitSnapshot = {
  generated_at: iso(-1000), tabs: [{ tab: 'upbit', title: '업비트', exchange: 'upbit', accounts: [
    { key: 'live-key', snapshot_name: 'new-user', label: '새 계정', has_data: true, collector_state: 'active' },
    { key: 'empty-key', snapshot_name: 'missing-user', label: '미수집 계정', has_data: false, reason: 'collector inactive, 401 IP not registered', collector_state: 'inactive' },
  ], sections: [
    { id: 'live', account: 'live-key', kind: 'tiles', items: [tile('현재 자본 (원가)', 120000, 'krw'), tile('7일 순익 (수수료 후)', 900, 'krw'), tile('7일 회전', 10000, 'krw')] },
    { id: 'empty', account: 'empty-key', kind: 'tiles', items: [tile('현재 자본 (원가)', null, 'krw', { reason: '401 IP not registered' }), tile('7일 순익', null, 'krw')] },
  ] }],
};

describe('dynamic QUANT accounts', () => {
  it('unions arbitrary friend names, gauge-only names and snapshot accounts, deduplicating snapshot_name aliases', async () => {
    const m = await collectQuant(deps({ urls: { quant: upbitSnapshot }, files: { [FRIENDS_FILE]: JSON.stringify({ accts: ['new-user', 'live-key', '다른 거래소 새 이름'], gauge: { 'gauge only': { net: 10 } } }) } }));
    const accounts = cards(m.page!.sections, /^친구 계정 관측/);
    expect(accounts.map((a) => a.title)).toEqual(['새 계정', '다른 거래소 새 이름', 'gauge only', '미수집 계정']);
    expect(accounts[0]!.badge).toBe('업비트');
    expect(m.metrics['친구 계정']).toBe(4);
    expect(accounts.some((a) => /빗썸1|빗썸2|범수3/.test(a.title))).toBe(false);
    noHome(m);
  });

  it('renders snapshot values without a friends file and keeps no-data accounts with their reason', async () => {
    const m = await collectQuant(deps({ urls: { quant: upbitSnapshot } }));
    const accounts = cards(m.page!.sections, /^친구 계정 관측/);
    expect(accounts).toHaveLength(2);
    expect(row(accounts[0]!, /^현재 자본/)).toMatchObject({ value: '120,000원' });
    expect(accounts[1]).toMatchObject({ title: '미수집 계정', badge: '업비트', state: 'unknown', sub: '데이터 없음', note: expect.stringContaining('401 IP not registered') });
    expect(accounts[1]!.rows.every((r) => r.value === '—' && r.status === 'info')).toBe(true);
    expect(m.metrics).toMatchObject({ '친구 계정': 2 });
    expect((section(m.page!.sections, /^친구 봇 /) as { rows: string[][] }).rows.at(-1)).toEqual(['합계', '', '—', '+900원', '', '']);
    expect(section(m.page!.sections, /^친구 계정 관측/)!.title).toBe('친구 계정 관측 상세');
  });

  it('keeps the last valid snapshot through timeouts, coalesces refresh and exposes stale freshness', async () => {
    const d = deps({});
    let now = NOW;
    let calls = 0;
    d.now = () => now;
    d.fetchJson = async () => { calls++; if (calls > 1) throw new DOMException('Timed out', 'TimeoutError'); return upbitSnapshot; };
    const initial = await collectQuant(d);
    await Promise.all([collectQuant(d), collectQuant(d)]);
    expect(calls).toBe(1);
    now += 61000;
    const [failed, concurrent] = await Promise.all([collectQuant(d), collectQuant(d)]);
    expect(calls).toBe(2);
    expect(failed.sources[0]).toMatchObject({ ok: false, error: '시간 초과' });
    expect(cards(failed.page!.sections, /^친구 계정 관측/)).toEqual(cards(initial.page!.sections, /^친구 계정 관측/));
    expect(concurrent.metrics['친구 계정']).toBe(2);
    expect(failed.alerts.some((a) => a.text.includes('이전 값'))).toBe(true);
    expect(JSON.stringify(section(failed.page!.sections, /^자료 신선도/))).toContain('이전 값');
    await collectQuant(d);
    expect(calls).toBe(2);
  });

  it('rejects malformed successful transport responses instead of replacing a valid snapshot', async () => {
    const d = deps({});
    let now = NOW;
    d.now = () => now;
    d.fetchJson = async () => upbitSnapshot;
    await collectQuant(d);
    now += 61000;
    d.fetchJson = async () => ({ error: 'not a snapshot' });
    const m = await collectQuant(d);
    expect(m.sources[0]).toMatchObject({ ok: false, error: '응답 형식 오류' });
    expect(m.metrics['친구 계정']).toBe(2);
  });
});


it('has_data=false overrides contradictory stale tiles and friend figures, never turning null into zero', async () => {
  const snapshot = { generated_at: iso(-1000), tabs: [{ tab: 'exchange', accounts: [{ key: 'x', snapshot_name: 'stale', label: '중지 계정', has_data: false, reason: 'collector inactive' }], sections: [{ id: 'x', account: 'x', kind: 'tiles', items: [tile('7일 순익', 1000000, 'krw')] }] }] };
  const m = await collectQuant(deps({ urls: { quant: snapshot }, files: { [FRIENDS_FILE]: JSON.stringify({ accts: ['stale'], gauge: { stale: { net: 1000000 } } }) } }));
  expect(cards(m.page!.sections, /^친구 계정 관측/)[0]).toMatchObject({ note: '수집이 멈춤', rows: [{ label: '7일 순익', value: '—', status: 'info' }] });
  expect(m.metrics).toMatchObject({ '친구 계정': 1 });
  expect(section(m.page!.sections, /^디떱봇$/)).toMatchObject({ kind: 'text', body: '확인 불가' }); // the no-data account is not a bot row
  const empty = await collectQuant(deps({ urls: { quant: { tabs: [] } }, files: { [FRIENDS_FILE]: JSON.stringify({ accts: ['nulls'], daily: { nulls: { '2026-10-29': { net: null, turn: null } } } }) } }));
  expect((section(empty.page!.sections, /^친구 봇 /) as { rows: string[][] }).rows[0]!.slice(2, 4)).toEqual(['—', '—']); // null stays a dash, never 0
});


it('reads exchange/label metadata once and only enriches dynamically present accounts', async () => {
  const d = deps({ files: { [FRIENDS_FILE]: JSON.stringify({ accts: ['any-name'] }) } });
  const calls: string[][] = [];
  d.exec = async (cmd, args) => { expect(cmd).toBe('python3'); calls.push(args); return JSON.stringify([{ name: 'any-name', label: '메타데이터 이름', exchange: 'bithumb' }, { name: 'not-present', label: '추가하지 않음', exchange: 'upbit' }]); };
  const m = await collectQuant(d);
  await collectQuant(d);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toEqual(['-I', '-c', ACCOUNT_METADATA_PY, HOME + '/arbitrage-nexus/scripts/friends_snapshot.py']);
  expect(cards(m.page!.sections, /^친구 계정 관측/)).toMatchObject([{ title: '메타데이터 이름', badge: '빗썸' }]);
  expect(m.metrics['친구 계정']).toBe(1);
});


it('metadata parser reads only ACCTS literals without running Python source or exposing archive paths', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'quant-registry-'));
  const source = path.join(dir, 'source.py');
  const sideEffect = path.join(dir, 'must-not-exist');
  try {
    writeFileSync(source, `open(${JSON.stringify(sideEffect)}, "w").write("executed")\nACCTS = [("dynamic", "/private/archive", "표시명", "bithumb")]\nraise RuntimeError("must not execute")\n`);
    const result = spawnSync('python3', ['-I', '-c', ACCOUNT_METADATA_PY, source], { encoding: 'utf8', timeout: 3000 });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([{ name: 'dynamic', label: '표시명', exchange: 'bithumb' }]);
    expect(existsSync(sideEffect)).toBe(false);
    expect(result.stdout).not.toContain('/private/archive');
    writeFileSync(source, 'ACCTS = make_accounts()');
    expect(spawnSync('python3', ['-I', '-c', ACCOUNT_METADATA_PY, source], { timeout: 3000 }).status).not.toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ───────── current research: G0b V4 · G1 PAPER, IOC jobs, HS_N4 (spec MSG_QUANT_UPGRADE_20261108) ───────── */

const G1 = '/mnt/data/re_g1/g0b_v4_g1';
const IOC = '/mnt/data/re_live_ioc/ioc_next_20261108';
const HS = '/mnt/data/re_live_ioc/long_horizon_plan_20261106/fire_val2/cycle_bn/out';
const NOW_G1 = Date.parse('2026-11-08T14:51:30Z'); // 11-08 23:51:30 KST
const LATEST_MD = ['# G1 LATEST', 'G1 기간 2026-11-03 ~ 2026-11-10', '## 누적',
  '- mid: N=1072 days=5 mean=+26.89bp CI[+9.9,+37.8] p50=+5.71 timeout=13.9% KRW/day=17,286',
  '- pess: N=1325 days=5 mean=+12.10bp CI[+1.2,+20.0] p50=+2.00 timeout=20.1% KRW/day=7,000',
  '- opt: N=2461 days=5 mean=+36.43bp CI[+20.0,+50.0] p50=+9.00 timeout=9.0% KRW/day=40,000', ''].join('\n');
const CRITERIA = { '1 N>=1000 & days>=7': false, '2 mean>+3': true, '3 CI lo>0': true, '4 p50>0': true, '5 symday>=60%': true, '6 halves>0': true, '7 timeout<=15% & DD>=-50만': true, '8 pess mean>0': true };
const v4 = (n: number, mean: number) => ({ N: n, days: 5, mean, ci_lo: 9.9, ci_hi: 37.8, p50: 5.71, timeout: 0.139, krw_day: 17286 });
const DAILY = JSON.stringify({ day: '2026-11-07', criteria: CRITERIA, v4_mid: v4(1072, 26.89), v4_pess: v4(1325, 12.1), worst_dd_krw: -11903.8 });
const hold = (day: string, cycle: string) => JSON.stringify({ day, role: 'HOLD', cycle, verdict: 'FOUND', hypotheses: { HS_N4: { COMB: { precision: 0.15, recall: 0.4, n_pos: 120, placebo_P: 0.03 }, NONBN_COMB: { precision: 0.205, recall: 0.31, n_pos: 88, placebo_P: 0.02 } } } });
const RESEARCH: Record<string, string> = {
  [`${G1}/heartbeat.json`]: JSON.stringify({ ts: '2026-11-08 23:51:10 KST', pid: 678488, state: { done_until: 1794063600000, end: 1794236400000 } }),
  [`${G1}/out/LATEST.md`]: LATEST_MD,
  [`${G1}/out/daily/G1_daily_2026-11-07.json`]: DAILY,
  [`${G1}/out/daily/G1_daily_2026-11-06.json`]: DAILY,
  '/proc/678488/cmdline': 'python3\0g1_runner.py\0--daemon\0',
  '/proc/1901163/cmdline': 'claude\0-p\0',
  [`${IOC}/launched_at.txt`]: '2026-11-08 21:22:46 KST', [`${IOC}/account.txt`]: 'c\n', [`${IOC}/worker.pid`]: '1287613\n',
  [`${IOC}/PROGRESS.md`]: '- [x] a\n- [x] b\n', [`${IOC}/REPORT.md`]: '# R\n\nSTATUS: BLOCKED: independent tape missing\n',
  [`${IOC}/trigger_next_2345/launched2_at.txt`]: '2026-11-08 23:44:37 KST', [`${IOC}/trigger_next_2345/worker2.pid`]: '1901163',
  [`${IOC}/trigger_next_2345/PROGRESS.md`]: '- [x] a\n- [x] b\n- [x] c\n- [ ] d\n- [ ] e\n- [ ] f\n- [ ] g\n',
  [`${HS}/HOLD_2026-10-31_c6.json`]: hold('2026-10-31', '6'), [`${HS}/HOLD_2026-11-01_c6b.json`]: hold('2026-11-01', '6b'), [`${HS}/HOLD_2026-11-02_c6c.json`]: hold('2026-11-02', '6c'),
};
function rdeps(over: { files?: Record<string, string | undefined>; size?: Record<string, number>; now?: number } = {}): HubDeps {
  const files: Record<string, string> = Object.fromEntries(Object.entries({ ...FULL.files, ...RESEARCH, ...over.files }).filter((e): e is [string, string] => e[1] !== undefined));
  const base = deps({ ...FULL, files, dirs: { ...FULL.dirs, [`${G1}/out/daily`]: Object.keys(files).filter((f) => f.startsWith(`${G1}/out/daily/`)).map((f) => f.split('/').pop()!) }, mtimes: { [`${G1}/G1_PREREG.md`]: NOW_G1 - 6 * 86_400_000, '/proc/self': NOW_G1, [`${G1}/out/daily/G1_daily_2026-11-07.json`]: Date.parse('2026-11-08T00:51:00+09:00') } });
  return { ...base, now: () => over.now ?? NOW_G1, fileSize: async (f) => over.size?.[f] ?? (files[f] === undefined ? null : Buffer.byteLength(files[f]!)) };
}

describe('QUANT current research', () => {
  it('a verdict file leads even when the daily tallies are gone (verdict is checked before 자료 없음)', async () => {
    const m = await collectQuant(deps({ ...FULL, files: { ...FULL.files, [`${G1}/out/G1_verdict.json`]: JSON.stringify({ verdict: 'FAIL' }) } }));
    expect(m.metrics['G1']).toContain('최종 불통과 — 결과 파일에 기준별 값이 없음');
  });
  // The real runner file (g1_runner.py write_summary): `final: true` + boolean `PASS`, no verdict/status string.
  const FINAL_CRIT = { ...CRITERIA, '1 N>=1000 & days>=7': true, '7 timeout<=15% & DD>=-50만': false };
  const finalFile = (over: Record<string, unknown> = {}) => JSON.stringify({ day: '2026-11-09', criteria: FINAL_CRIT, v4_mid: { ...v4(1458, 24.9), days: 7, timeout: 0.1701, symday_pos: 0.744, h1: 35.3, h2: 14.0 }, v4_pess: v4(1758, 11.19), worst_dd_krw: -11903.8, smoke: false, final: true, PASS: false, ...over });
  const NOW_END = Date.parse('2026-11-10T03:00:00Z'); // 11-10 12:00 KST, after the 7-day window
  it('reads the runner\'s boolean PASS: 불통과 with the missed criterion as numbers, never "판정 값 없음"', async () => {
    const m = await collectQuant(rdeps({ now: NOW_END, files: { [`${G1}/out/G1_verdict.json`]: finalFile() } }));
    expect(m.metrics['G1']).toContain('최종 불통과 — 7번 미달: 시간초과 청산 17.0% (기준 15% 이하)');
    expect(JSON.stringify(m)).not.toMatch(/판정 판정|판정 값 없음/);
    expect(m.page!.decision).not.toMatch(/판정/); // fixture HS hash item only; the verdict asks nothing of the owner here
    expect(section(m.page!.sections, /^전략 현황판/)).toMatchObject({ kind: 'board', open: false });
    expect(section(m.page!.sections, /^G1 최종 판정/)).toMatchObject({ kind: 'cards' });
    const [v] = cards(m.page!.sections, /^G1 최종 판정/);
    expect(v).toMatchObject({ badge: '불통과', badgeTone: 'bad', stack: true, note: expect.stringContaining('QUANT 채팅에서 승인') });
    expect(row(v!, /이유/)!.value).toBe('8개 기준 중 7개 충족 · 1개 미달\n7번 미달: 시간초과 청산 17.0% (기준 15% 이하)');
    expect(row(v!, /다음에 할 일/)!.value).toMatch(/시간초과를 줄이는 조건.*7일 모의 거래를 다시/);
    // shown once: the run card and the model card no longer repeat the verdict / the interim tally
    const [g1, model] = cards(m.page!.sections, /^지금 검증 중/);
    expect(row(g1!, /최종 판정/)).toBeUndefined();
    expect(row(model!, /8개 기준/)).toBeUndefined();
    const crit = section(m.page!.sections, /^8개 기준/) as { title: string; open: boolean; items: { text: string; level: string }[] };
    expect(crit).toMatchObject({ title: '8개 기준 — 최종 · 실제값 / 기준값', open: false });
    expect(crit.items[0]).toMatchObject({ level: 'ok', text: expect.stringContaining('현재 1,458건 · 7일') });
    expect(crit.items[6]).toMatchObject({ level: 'warn', text: expect.stringContaining('시간초과 17%') });
    expect(m.page!.kpis).toEqual([]);
  });
  it('PASS: true → 통과, and the next step still waits for the QUANT chat (no automatic live)', async () => {
    const m = await collectQuant(rdeps({ now: NOW_END, files: { [`${G1}/out/G1_verdict.json`]: finalFile({ PASS: true, criteria: { ...FINAL_CRIT, '7 timeout<=15% & DD>=-50만': true } }) } }));
    expect(m.metrics['G1']).toContain('최종 통과');
    const [v] = cards(m.page!.sections, /^G1 최종 판정/);
    expect(v).toMatchObject({ badge: '통과', badgeTone: 'ok', note: expect.stringContaining('QUANT 채팅에서 승인') });
    expect(row(v!, /다음에 할 일/)!.value).toMatch(/오너 승인이 있어야/);
  });
  it('a smoke-run or non-final file is not a verdict', async () => {
    for (const over of [{ smoke: true }, { final: false }]) {
      const m = await collectQuant(rdeps({ files: { [`${G1}/out/G1_verdict.json`]: finalFile(over) } }));
      expect(m.metrics['G1']).toBe('5/7일 진행 중 · 아직 판정 전');
      expect(section(m.page!.sections, /^G1 최종 판정/)).toBeUndefined();
    }
  });
  it('leads with G1 PAPER 5/7 as pending — a verdict needs its own file, never an automatic PASS', async () => {
    const m = await collectQuant(rdeps());
    expect(m.metrics['G1']).toBe('5/7일 진행 중 · 아직 판정 전');
    expect(m.page!.decision).toBe('정하실 일 없음'); // the live start is decided; HS_N4 / G1 checks moved to the folded 보관 area
    expect(section(m.page!.sections, /^전략 현황판/)).toMatchObject({ kind: 'board', open: false });
    const steps = (section(m.page!.sections, /^G1 PAPER 7일/) as { items: { label: string; state: string }[] }).items;
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done', 'done', 'active', 'todo']);
    const [g1, model] = cards(m.page!.sections, /^지금 검증 중/);
    expect(g1).toMatchObject({ title: 'G0b V4 · G1 PAPER', badge: 'PAPER ONLY', state: 'ok' });
    expect(row(g1!, /최종 판정/)).toMatchObject({ value: '아직 없음 · 11/10 00:45 이후 결과 파일로', status: 'info' });
    expect(row(g1!, /프로세스/)!.value).toBe('실행 중 (PID 확인)');
    expect(row(model!, /비관/)!.value).toContain('+12.1bp');
    expect(row(model!, /8개 기준/)!.value).toMatch(/^7\/8 충족 · 미충족: 1번/);
    const crit = section(m.page!.sections, /^8개 기준/) as { title: string; note: string; items: { text: string; hint: string; level: string }[] };
    expect(crit.title).toContain('G0b V4');
    expect(crit.note).toContain('bp');
    expect(crit.items).toHaveLength(8);
    expect(crit.items[0]).toMatchObject({ level: 'warn', text: expect.stringContaining('현재 1,072건 · 5일 / 목표 1,000건 이상 · 7일 이상'), hint: '미달' });
    expect(crit.items[1]).toMatchObject({ level: 'ok', text: expect.stringContaining('현재 +26.89bp / 목표 +3bp 초과'), hint: expect.stringMatching(/^통과/) });
    expect(crit.items[6]!.text).toContain('최대낙폭 −11,904원');
    expect(JSON.stringify(m)).not.toMatch(/최종 PASS|"PASS"/);
    expect(m.alerts.some((a) => /G1/.test(a.text))).toBe(false);
  });

  it('keeps the old 11/05 IOC probe "G1" in the archive under its own name (name collision)', async () => {
    const m = await collectQuant(rdeps());
    const red = section(m.page!.sections, /붉은 타일/) as { items: { text: string; hint?: string }[] };
    const probe = red.items.find((i) => /IOC probe G1/.test(i.text));
    if (probe) expect(probe.hint).toMatch(/G1 PAPER 와 다른 실험/);
    const fresh = section(m.page!.sections, /^자료 신선도/) as { rows: string[][] };
    expect(fresh.rows.find((r) => r[0] === 'IOC probe 상태판')![4]).toBe('보관 · 수동 값');
    expect(fresh.rows.find((r) => r[0] === 'G1 일일 보고')![4]).toBe('최신');
  });

  it('has no card grid of 11/08 diagnosis jobs any more — the board and the log table replace it, and no path or process id shows', async () => {
    const feed = { as_of: new Date(NOW_G1 - 60_000).toISOString(), groups: [{ key: 'claude', title: 'Claude', note: '', items: [{ name: '작업', status: '진행중', agent: 'Claude Code', account: 'b', start_kst: '2026-11-08 23:00', what: '한 일', result: '진행 중', evidence: '~/jobs/x' }] }] };
    const m = await collectQuant(rdeps({ files: { '.local/state/quant_agent_cards.json': JSON.stringify(feed) } }));
    expect(m.page!.sections.map((x) => x.title)).not.toContain('IOC 진단 작업 — 11/08 묶음');
    expect(m.page!.sections.slice(0, 4).map((x) => x.kind)).toEqual(['cards', 'table', 'cards', 'group']); // Quant 피드 없음 · 친구 봇 표 · 접힌 모의 묶음(이벤트 자료 대기)
    // bots = 원 단위 금액(8자리)이라 PID 검사에서 뺀다
    expect(JSON.stringify(m.page!.sections, (k, v) => (k === 'bots' ? undefined : v))).not.toMatch(/independent tape missing|worker\.pid|\/mnt\/|\/home\/|\d{8}/);
  });

  it('puts the 빗썸 수수료 이벤트 board, table and folded log right under the board, and its owner decision in the page decision', async () => {
    const dash = { generated_at: new Date(NOW_G1 - 30_000).toISOString(), strategy: { stage: '모의 운용', headline: '진행 중', key_numbers: [], next_step: '점검', owner_decisions: ['계정 추가 여부'] }, accounts: [{ name: '계정 1', week_volume_krw: 1e9, status: '정상' }, { name: '계정 2', week_volume_krw: 2e9, status: '정상' }], log: [{ ts: new Date(NOW_G1 - 60_000).toISOString(), text: '시작' }] };
    const m = await collectQuant(rdeps({ files: { 'jobs/bithumb-volmax-20261112/out/dashboard_v2.json': JSON.stringify({ ...dash, schema_version: 2 }) } }));
    const secs = m.page!.sections;
    expect(secs.slice(0, 4).map((x) => x.kind)).toEqual(['cards', 'table', 'cards', 'group']); // Quant 피드(이 픽스처엔 없음) · 친구 봇 표 · 접힌 모의 묶음
    expect(secs[0]).toMatchObject({ kind: 'cards', title: '우리 계정 3개', open: true, note: expect.stringContaining('확인 불가') });
    expect(secs.some((x) => x.kind === 'live')).toBe(false); // 옛 Han 카드(dashboard_v2 의 han)는 더 그리지 않는다
    const sim = section(secs, /^빗썸 수수료 이벤트$/) as Extract<HubSection, { kind: 'group' }>;
    expect(sim).toMatchObject({ title: '빗썸 수수료 이벤트', badge: '모의 · 실돈 아님', sim: true, open: false, lead: expect.stringMatching(/오늘 모의/) });
    expect(sim.sections.map((x) => x.title)).toEqual(['갈래별 요약', '계정별 상세 · 손익 (계정 2개)', '계정별 상세 · 주 거래대금']); // both per-account detail tables live inside the mock box
    expect((sim.sections[0] as { rows: string[][] }).rows).toHaveLength(1 + 1); // 갈래 없음 한 줄 + 전체 합계
    expect((sim.sections[0] as { columns: string[] }).columns).not.toContain('목표(100억) 대비');
    expect(secs.filter((x) => /^계정별 상세/.test(x.title))).toEqual([]);
    expect(secs.some((x) => x.title === '빗썸 IOC')).toBe(false); // 11/14 고정 문구 대신 피드의 잡 표
    expect(m.page!.decision).toBe('정하실 일 없음');
    expect(m.page!.decision).not.toContain('계정 추가 여부'); // the data file's own owner_decisions no longer drive the screen
    expect(m.page!.headline).not.toMatch(/모의/); // mock numbers stay in the mock box
    expect(m.page!.headline).toBe('계정 상태 확인 불가 · 상태 자료를 읽지 못했습니다');
    expect(JSON.stringify(secs.at(-1))).toContain('G1 페이퍼');
    noHome(m.page);
  });

  it('shows HS_N4 as stored FOUND with KST windows, and a hash mismatch as pending verification, never re-scored', async () => {
    const m = await collectQuant(rdeps());
    const t = section(m.page!.sections, /^HS_N4 저장 결과/) as { rows: string[][]; note: string };
    expect(t.rows[0]!.slice(0, 6)).toEqual(['10/31 09:00 – 11/01 09:00', 'c6', '저장된 FOUND', '.2050 / .3100 / 88', '.1500 / .4000 / 120', '.0200']);
    expect(t.rows.every((r) => r[6] === '불일치 · 검증 대기')).toBe(true); // fixture bytes ≠ the frozen md5
    expect(t.note).toMatch(/독립성 미검증/);
    expect(m.alerts.find((a) => /HS_N4/.test(a.text))).toMatchObject({ level: 'warn', hint: '자동 재채점 안 함' });
  });

  it('fails closed on oversized or missing files: null + reason, never 0', async () => {
    const big = await collectQuant(rdeps({ size: { [`${G1}/out/LATEST.md`]: 10_000_000 }, files: { [`${G1}/out/daily/G1_daily_2026-11-07.json`]: undefined, [`${G1}/out/daily/G1_daily_2026-11-06.json`]: undefined } }));
    expect(big.alerts.find((a) => /G1 자료 일부/.test(a.text))!.text).toContain('파일이 너무 큼');
    expect(big.metrics['G1']).toBe('—');
    expect(big.metrics['mid']).toBe('—');
    const dead = await collectQuant(rdeps({ files: { '/proc/678488/cmdline': undefined } }));
    expect(dead.alerts.find((a) => a.level === 'bad')!.text).toBe('G1 PAPER 프로세스가 기간 중에 멈춤');
    expect(dead.state).toBe('down');
    const late = await collectQuant(rdeps({ now: Date.parse('2026-11-09T18:00:00Z'), files: { [`${G1}/out/daily/G1_daily_2026-11-07.json`]: DAILY } }));
    expect(late.alerts.find((a) => /늦음/.test(a.text))).toMatchObject({ level: 'warn', text: 'G1 일일 보고가 늦음 — 마지막 11-07' });
  });

  it('헤더 태그: Quant 피드의 Han 이 실주문이면 「Han 실계좌 LIVE」, 모의·자료 없음이면 PAPER (isRealMode 판정)', async () => {
    const feed = (han: Record<string, unknown> | undefined) => ({ schema_version: 1, generated_at: new Date(NOW_G1 - 60_000).toISOString(), engines: han ? { han: { id: 'han', name: 'Han', currency: 'KRW', ...han } } : {}, jobs: [], issues: [], work_log: { recent: [] } });
    const tagOf = async (han: Record<string, unknown> | undefined) => (await collectQuant(rdeps({ files: { 'quant-status/status.json': JSON.stringify(feed(han)) } }))).tag;
    expect(await tagOf({ mode: '실주문 LIVE (real money)' })).toBe('Han 실계좌 LIVE');
    expect(await tagOf({ mode: '모의 실주문(전송 안 함)' })).toBe('PAPER');
    expect(await tagOf(undefined)).toBe('PAPER');
  });

  it('puts the board and the log table first; without the feed the log says so and keeps no home path', async () => {
    const feed = { as_of: new Date(NOW_G1 - 60_000).toISOString(), groups: [{ key: 'claude', title: 'Claude', note: '', items: [{ name: '작업', status: '진행중', agent: 'Claude Code', account: 'b', start_kst: '2026-11-08 23:00', what: '한 일', result: '진행 중', evidence: '~/jobs/x' }] }] };
    const m = await collectQuant(rdeps({ files: { '.local/state/quant_agent_cards.json': JSON.stringify(feed) } }));
    const titles = flat(m.page!.sections).map((x) => x.title);
    // Live facts remain first; event, research and logs share the folded history.
    expect(m.page!.sections.map((x) => x.title)).toEqual(['우리 계정 3개', expect.stringMatching(/^친구 봇 4개 · 7일 합계 \+[\d,]+원$/), 'AWS 수집 상태', expect.stringMatching(/^지난 자료 · 기록 \d+개$/)]);
    expect(titles.indexOf('전략 현황판')).toBeGreaterThan(2); // the board and the log sit below the two lead blocks, folded
    const log = section(m.page!.sections, /^진행 기록$/) as Extract<HubSection, { kind: 'log' }>;
    expect(log.open).toBe(false);
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ running: true, result: '진행 중' });
    expect(m.sources!.find((x) => x.name === 'quant_agent_cards.json')!.ok).toBe(true);
    noHome(m.page);
    const none = await collectQuant(rdeps());
    expect(section(none.page!.sections, /^진행 기록$/)!.kind).toBe('text');
    expect(none.sources!.find((x) => x.name === 'quant_agent_cards.json')).toMatchObject({ ok: false, error: '파일 없음' });
    expect(none.state).toBe((await collectQuant(rdeps({ files: { '.local/state/quant_agent_cards.json': JSON.stringify(feed) } }))).state); // a missing feed is not a QUANT incident
  });

  // 2026-11-11: the tab-top recommendation read `G1: 7/7일` as 통과 and `IOC 연구: —` as 시작 전 (only the 11/08 job list fed it).
  it('gives the facts the verdict and the IOC study from the job feed: G1 불통과 with why, IOC 찾음 with its scores and what runs now', async () => {
    const report = '# 친구 빗썸 IOC(테이커) 발사 규칙 — ioc-trigger-20261110\n\n## 1. 요약\n\n- **결론: 사전 기준으로는 FOUND입니다.**\n- **규칙의 모양:** 괴리가 100ms 안에 X bp 이상 뛰면 IOC를 쏩니다.\n  - **매도** `PS_ALL_ASK`: P **.185** (발사 11,926 중 적중 2,203), R **.310** (IOC 11,919 중 잡힘 3,700) → FOUND.\n  - **매수** `PS_ANY_BID`: P **.186** (10,273 중 1,913), R **.333** (11,323 중 3,767) → FOUND.\n';
    const item = (o: Record<string, unknown>) => ({ agent: 'Claude Code', account: 'b', start_kst: '2026-11-10 15:00', stream: '인접 연구', what: '한 일', ...o });
    const feed = { as_of: new Date(NOW_END - 60_000).toISOString(), groups: [{ key: 'claude', title: 'Claude', note: '', items: [
      item({ id: 'home-max-jobs-ioc-trigger-20261110', name: 'ioc-trigger-20261110', status: '완료', end_kst: '2026-11-10 15:59', status_basis: 'STATUS: DONE', result: 'REPORT 첫 문장 인용 — 결론: 사전 기준으로는 FOUND입니다.', evidence: '~/jobs/ioc-trigger-20261110/REPORT.md' }),
      item({ id: 'home-max-jobs-ioc-trigger-bt-20261111', name: 'ioc-trigger-bt-20261111', status: '진행중', start_kst: '2026-11-11 00:26', result: '진행 중 · 결과 미정', evidence: '~/jobs/ioc-trigger-bt-20261111' }),
    ] }] };
    const m = await collectQuant(rdeps({ now: NOW_END, files: { [`${G1}/out/G1_verdict.json`]: finalFile(), '.local/state/quant_agent_cards.json': JSON.stringify(feed), 'jobs/ioc-trigger-20261110/REPORT.md': report } }));
    expect(m.metrics['G1']).toBe('최종 불통과 — 7번 미달: 시간초과 청산 17.0% (기준 15% 이하) · 기간 7/7일 끝남');
    expect(m.metrics['IOC 연구']).toBe('11/10 빗썸 IOC 발사 규칙 찾음 (매도: P .185, R .310 → 찾음. / 매수: P .186, R .333 → 찾음.) · 지금 진행 중: 빗썸 IOC 발사 규칙 백테스트, 발화 규칙 진단 (23:45)');
    expect(section(m.page!.sections, /^빗썸 IOC$/)).toBeUndefined(); // 11/14 고정 문구는 걷었다 — IOC 는 Quant 피드의 잡 표
    expect(JSON.stringify(m.page)).not.toContain('역설계는 중단');
    const log = section(m.page!.sections, /^진행 기록$/) as Extract<HubSection, { kind: 'log' }>;
    const found = log.rows.find((r) => r.title === '빗썸 IOC 발사 규칙')!;
    expect(found).toMatchObject({ result: '찾음', tone: 'ok' });
    expect(found.detail.find((d) => d.label === '핵심 숫자')!.value).toBe('매도: P .185, R .310 → 찾음.\n매수: P .186, R .333 → 찾음.\n규칙의 모양: 괴리가 100ms 안에 X bp 이상 뛰면 IOC를 쏩니다.');
    const firstDone = log.rows.findIndex((r) => !r.running);
    expect(log.rows.slice(firstDone).some((r) => r.running)).toBe(false); // running group first
    expect(JSON.stringify(log.rows.map((r) => r.title))).not.toMatch(/\d{8}/);
  });

  it('once the backtest ends, the IOC fact shows both steps: the trigger found, then its backtest verdict', async () => {
    const found = '# 발사 규칙\n\n## 요약\n\n- **결론: 사전 기준으로는 FOUND입니다.**\n';
    const bt = '# REPORT — 백테스트\n\n## 요약\n\n- **결론: 하지 말 것(no-go).**\n  - **Q 포함(U8): −251,723원**(비관 마크 −254,575원).\n';
    const item = (o: Record<string, unknown>) => ({ agent: 'Claude Code', account: 'b', stream: '인접 연구', what: '한 일', status: '완료', status_basis: 'STATUS: DONE', ...o });
    const feed = { as_of: new Date(NOW_END - 60_000).toISOString(), groups: [{ key: 'claude', title: 'Claude', note: '', items: [
      item({ id: 'home-max-jobs-ioc-trigger-20261110', name: 'ioc-trigger-20261110', start_kst: '2026-11-10 15:00', end_kst: '2026-11-10 15:59', result: '결론: FOUND', evidence: '~/jobs/t/REPORT.md' }),
      item({ id: 'home-max-jobs-ioc-trigger-bt-20261111', name: 'ioc-trigger-bt-20261111', start_kst: '2026-11-11 00:26', end_kst: '2026-11-11 00:58', result: '결론: 하지 말 것(no-go).', evidence: '~/jobs/bt/REPORT.md' }),
    ] }] };
    const m = await collectQuant(rdeps({ now: NOW_END, files: { '.local/state/quant_agent_cards.json': JSON.stringify(feed), 'jobs/t/REPORT.md': found, 'jobs/bt/REPORT.md': bt } }));
    expect(String(m.metrics['IOC 연구'])).toMatch(/^11\/10 빗썸 IOC 발사 규칙 찾음 → 11\/11 빗썸 IOC 발사 규칙 백테스트 실패/);
  });

  it('never sums friend accounts into our paper numbers', async () => {
    const m = await collectQuant(rdeps());
    expect(String(m.metrics['G1'])).not.toMatch(/만원|억/);
    expect(String(m.page!.headline)).not.toMatch(/만원|억/);
    expect((section(m.page!.sections, /^친구 봇 /) as { note: string }).note).toContain('합산하지 않음');
    noHome(m);
  });
});

describe('친구 봇 표 — 제목 · 행 · 합계가 같은 집합 (오너 11-15: 합계 −6,014원 vs 행 합 약 −2만)', () => {
  // 11-14 실데이터 그대로: 만원 반올림 행(−37 · +199 · −65 · −46 · −53만원)은 더하면 −2만원이라 원 단위 합계와 어긋나 보였다.
  const rows = [
    { label: '빗썸1', exchange: '빗썸', y: -366_744, n7: 2_050_000, syms: 'XCN · ELF', seen: '11-15 06:37' },
    { label: '빗썸2', exchange: '빗썸', y: 1_992_896, n7: 4_940_000, syms: 'SOPH · ACX', seen: '11-15 06:37' },
    { label: '범수동생계정3', exchange: '빗썸', y: -647_144, n7: 1_470_000, syms: 'Q · CPOOL', seen: '11-15 06:37' },
    { label: 'WILL', exchange: '빗썸', y: -459_309, n7: 1_340_000, syms: 'AGI · ONDO', seen: '11-15 06:37' },
    { label: '업비트1 (계정1)', exchange: '업비트', y: -525_713, n7: null, syms: 'XRP · MPLX', seen: '11-15 06:50' },
  ];
  const won = (t: string): number => Number(t.replace('−', '-').replace(/[+,원]/g, ''));
  it('shows every row and the total to the last 원, so the rows add up to the total on screen', () => {
    const t = friendTable(rows, 'n') as Extract<HubSection, { kind: 'table' }>;
    const body = t.rows.slice(0, -1), total = t.rows.at(-1)!;
    expect(body.map((r) => r[2])).toEqual(['−366,744원', '+1,992,896원', '−647,144원', '−459,309원', '−525,713원']);
    expect(total[2]).toBe('−6,014원');
    for (const c of [2, 3]) expect(won(total[c]!)).toBe(body.reduce((a, r) => a + (r[c] === '—' ? 0 : won(r[c]!)), 0));
    expect(t.rows.flat().join(' ')).not.toMatch(/만원|억|(^|\s)-\d/); // one unit per column, true minus only
  });
  it('the title count and total come from the same rows; the sum row is not counted', () => {
    const t = friendTable(rows, 'n') as Extract<HubSection, { kind: 'table' }>;
    // 2026-11-16 P1-Q1: 제목 합계는 카드와 같은 7일 (예전엔 제목 「어제」, 카드 「7일」)
    expect(t.title).toBe('친구 봇 5개 · 7일 합계 +9,800,000원');
    expect(t.sum).toEqual([5]);
    expect(Number(/^친구 봇 (\d+)개/.exec(t.title)![1])).toBe(t.rows.length - t.sum!.length);
    expect(t.title).toContain(t.rows.at(-1)![3]);
    expect(t).not.toHaveProperty('subs');
  });
  it('a column with no figure at all stays a dash, never 0원', () => {
    const t = friendTable([{ ...rows[0]!, y: null }], 'n') as Extract<HubSection, { kind: 'table' }>;
    expect(t.title).toBe('친구 봇 1개 · 7일 합계 +2,050,000원');
    expect(t.rows.at(-1)!.slice(2, 4)).toEqual(['—', '+2,050,000원']);
    expect(friendTable([{ ...rows[0]!, n7: null }], 'n').title).toBe('친구 봇 1개');
    expect(fmtWonExact(0)).toBe('0원');
  });
});

describe('친구 봇 카드 — 제목 합계 = 카드 값의 합 (2026-11-16 P1-Q1)', () => {
  // 11-16 08:15 실데이터(friends_snapshot daily 11-09~11-15)
  const days: Record<string, number[]> = {
    빗썸1: [307691, 747277, 857657, -153748, 487562, -366744, 817034],
    빗썸2: [357426, 606068, 719258, -256036, 949096, 1992896, 2221375],
    범수동생계정3: [275086, 924789, 573425, -266733, 343681, -647144, 796832],
    WILL: [74974, 19628, 1492105, -620738, 571359, -459309, 370569],
    업비트1: [451, -117508, 456927, -644219, 501240, -525713, 521734],
  };
  const rows = Object.entries(days).map(([label, d]) => ({ label, exchange: label.startsWith('업') ? '업비트' : '빗썸', y: d[6]!, n7: d.reduce((a, v) => a + v, 0), syms: '', seen: '', days: d }));
  it('제목 · 카드 · 합계 줄이 같은 7일 값에서 나오고 검사가 통과한다', () => {
    const t = friendTable(rows, 'n', '11-09~11-15') as Extract<HubSection, { kind: 'table' }>;
    const b = t.bots!;
    expect(b.period).toBe('7일');
    expect(b.range).toBe('11-09~11-15');
    expect(b.rows.map((r) => r.n7)).toEqual([2_696_729, 6_590_083, 1_999_936, 1_448_588, 192_912]);
    expect(b.total).toBe(12_928_248);
    expect(b.check).toEqual({ ok: true, total: 12_928_248, rowSum: 12_928_248, diff: 0 });
    expect(t.title).toBe(`친구 봇 5개 · 7일 합계 ${fmtWonExact(b.total!)}`);
    expect(t.title).not.toContain('어제');
    expect(t.rows.at(-1)![3]).toBe('+12,928,248원');
    expect(b.rows.every((r) => r.days.length === 7)).toBe(true);
  });
  it('sumCheck: 정상 · 불일치 · 빈 행 · 값 없는 행', () => {
    expect(sumCheck([1, 2, 3], 6)).toEqual({ ok: true, total: 6, rowSum: 6, diff: 0 });
    expect(sumCheck([1, 2, 3], 7)).toEqual({ ok: false, total: 7, rowSum: 6, diff: 1 });
    expect(sumCheck([], null)).toEqual({ ok: true, total: null, rowSum: null, diff: 0 });
    expect(sumCheck([null, 5], 5)).toMatchObject({ ok: true, rowSum: 5 });
    expect(sumCheck([null, null], 0)).toMatchObject({ ok: false, rowSum: null });
    expect(sumCheck([4], null)).toMatchObject({ ok: false, rowSum: 4 });
  });
});


describe('owner snapshot compatibility', () => {
  const liveEngine = (key: string, extra: Record<string, unknown> = {}) => ({ key, state: '돌아가는 중', state_ok: true, today: 321, total: 654, inventory: '1종', error: '없음', ...extra });
  const nowSnapshot = (extra: Record<string, unknown>[] = [], engineItems = [liveEngine('han'), liveEngine('cheon'), liveEngine('okx')]) => ({
    generated_at: iso(0), tabs: [{ tab: 'now', sections: [
      { id: 'engines', kind: 'engine_cards', asof: iso(0), items: engineItems },
      { id: 'friends', kind: 'friends', asof: iso(0), rows: Array.from({ length: 5 }, (_, i) => ({ label: `디떱${i}`, exchange: '빗썸', today: i, n7: 10 * i })) },
      { id: 'aws', kind: 'table', asof: iso(0), rows: [{ exchange: '빗썸', state: '정상', status: 'ok', last: '22:00' }] },
      ...extra,
    ] }],
  });
  const status = JSON.stringify({ schema_version: 1, generated_at: iso(0), engines: { han: { alive: true, mode: '실주문', today: { pnl: 123 }, ioc_test: { today_flow: -7 } } } });

  it('integrates v2 tab metadata and live mode without a local status file, and removes legacy trial on refresh failure', async () => {
    const snap = nowSnapshot([], [liveEngine('han', {
      mode: 'live', source_ok: true, state_observed_at: iso(0), last_heartbeat_at: iso(0),
      today_date_kst: '2026-10-29', today_observed_at: iso(0), pnl_basis: 'maker_only',
      trial: { today_pnl: -947, historical_pnl: -6521, currency: 'KRW', from: '2026-10-28T01:12:00+09:00', to: '2026-10-28T21:37:00+09:00' },
    })]);
    Object.assign(snap.tabs[0]!, { schema_version: 2, source_observed_at: iso(0) });
    const fresh = await collectQuant(deps({ urls: { quant: snap } }));
    const han = cards(fresh.page!.sections, /^우리 계정/)[0]!;
    expect(han.sub).toBe('실계좌 · 읽기 전용');
    expect(fresh.tag).not.toBe('PAPER');
    expect(han.rows[0]).toMatchObject({ label: '마지막 기록 2026-10-29', value: '+321원' });
    expect(row(han, /^시험 구간/)).toMatchObject({ value: '−947원' });
    const d = deps({ urls: { quant: snap }, files: { 'quant-status/status.json': status } });
    let clock = NOW;
    d.now = () => clock;
    await collectQuant(d);
    clock += 61_000;
    d.fetchJson = async () => { throw new Error('unavailable'); };
    const failed = await collectQuant(d);
    expect(row(cards(failed.page!.sections, /^우리 계정/)[0]!, /^오늘 시험 손익/)).toBeUndefined();
    expect(row(cards(failed.page!.sections, /^우리 계정/)[0]!, /^오늘 손익/)).toMatchObject({ value: '+123원' });
    const okxLive = { ...snap, tabs: [{ ...snap.tabs[0], sections: [{ id: 'engines', kind: 'engine_cards', items: [
      liveEngine('han', { mode: 'paper' }), liveEngine('okx', { mode: 'live' }),
    ] }] }] };
    expect((await collectQuant(deps({ urls: { quant: okxLive } }))).tag).toBe('실계좌 LIVE');
  });

  it('renders the now array before recent, with one closed history containing nested groups and old tables', async () => {
    const snap = nowSnapshot([
      { id: 'archive_nodes', title: '아카이브 노드', kind: 'table', asof: iso(0), rows: [{ chain: '이더리움', state: '정상', lag: '2초', disk: '60%', status: 'ok' }] },
      { id: 'today_results', title: '우리 결과', kind: 'tiles', items: [{ label: '시험 손익', value: -6521, fmt: 'krw', note: '첫 줄\n길게 쓴 상세', src: { path: '/home/max/private' } }] },
      { id: 'pending_decisions', title: '남은 결정', kind: 'table', columns: [{ key: 'item', label: '무엇' }], rows: [{ item: '검토 대기' }] },
      { id: 'history', title: '긴 기록', kind: 'group', open: false, sections: [{ kind: 'group', title: 'G1-G2', sections: [{ kind: 'text', title: '과거 설명', body: 'C3 내용' }] }] },
      { id: 'c3_table', title: 'C3 표', kind: 'table', columns: ['value'], rows: [{ value: 1 }] },
    ]);
    snap.tabs.push({ tab: 'recent', sections: [
      { id: 'dwf_overview_short', title: '최근 요약', kind: 'tiles', items: [{ label: '후보', value: 5, fmt: 'int' }] },
      { id: 'history_research', title: '이전 연구', kind: 'group', open: false, sections: [{ id: 'dwf_overview_tiles', title: '옛 긴 표', kind: 'tiles', items: [{ label: 'C3', value: 'G1' }] }] },
    ] } as typeof snap.tabs[number]);
    const m = await collectQuant(deps({ urls: { quant: snap }, files: { 'quant-status/status.json': status, [FRIENDS_FILE]: JSON.stringify(FRIENDS) } }));
    const secs = m.page!.sections;
    expect(secs.map(s => s.title)).toEqual(['우리 계정 3개', expect.stringMatching(/^친구 봇 5개/), 'AWS 수집 상태', '아카이브 노드', '우리 결과', '남은 결정', '최근 요약', expect.stringMatching(/^지난 자료/)]);
    expect(secs.slice(0, -1).every(s => s.open === true)).toBe(true);
    expect(secs.filter(s => s.kind === 'table' && s.bots)).toHaveLength(1);
    expect((secs[1] as Extract<HubSection, { kind: 'table' }>).bots?.rows[0]?.label).toBe('디떱0'); // now wins over local friends data
    expect(secs[4]).toMatchObject({ kind: 'kvgrid', rows: [{ value: '−6,521원', sub: '첫 줄' }] });
    expect(secs.at(-1)).toMatchObject({ kind: 'group', open: false });
    expect(JSON.stringify(secs.slice(0, -1))).not.toMatch(/G1-G2|C3|옛 긴 표/);
    expect(section([secs.at(-1)!], /^과거 설명$/)).toMatchObject({ body: 'C3 내용' });
    expect(section([secs.at(-1)!], /^옛 긴 표$/)).toBeDefined();
    expect(section([secs.at(-1)!], /^계정 손익 상세$/)).toBeDefined();
    expect(m.page!.headline).toBe('우리 계정 · 디떱봇 · 수집 상태');
    const accounts = cards(secs, /^우리 계정/);
    expect(row(accounts[0]!, /^오늘 손익/)).toMatchObject({ value: '+321원' });
    expect(row(accounts[0]!, /^오늘 시험 손익/)).toMatchObject({ value: '−7원' });
    expect(accounts[0]?.sub).toContain('실계좌 · 읽기 전용');
    expect(accounts[1]?.sub).toContain('PAPER ONLY');
    noHome(m);
  });

  it('keeps source order even when it changes and moves closed groups to the bottom', async () => {
    const snap = nowSnapshot([{ id: 'history', title: '과거', kind: 'group', open: false, sections: [] }]);
    const sections = snap.tabs[0]!.sections;
    [sections[1], sections[2]] = [sections[2]!, sections[1]!];
    sections.splice(1, 0, sections.pop()!);
    const m = await collectQuant(deps({ urls: { quant: snap } }));
    expect(m.page!.sections.slice(0, 3).map(s => s.title)).toEqual(['우리 계정 3개', 'AWS 수집 상태', expect.stringMatching(/^친구 봇 5개/)]);
    expect(m.page!.sections.at(-1)).toMatchObject({ kind: 'group', open: false });
  });

  it('does not mark intentional stop, contradictory state or collection error as running', async () => {
    const snap = nowSnapshot([], [liveEngine('han', { intentional_stop: true }), liveEngine('cheon', { state_ok: false }), liveEngine('okx', { error: '있음' })]);
    const m = await collectQuant(deps({ urls: { quant: snap } }));
    const accounts = cards(m.page!.sections, /^우리 계정/);
    expect(accounts.map(c => c.badge)).toEqual(['의도적 정지', '확인 불가', '확인 불가']);
    expect(accounts.every(c => c.badgeTone !== 'ok')).toBe(true);
    expect(accounts.every(c => c.sub?.includes('PAPER ONLY'))).toBe(true);
  });

  it('keeps old/future engine readings from appearing current and never calls yesterday today', async () => {
    for (const offset of [-24 * 3600_000, 24 * 3600_000]) {
      const snap = nowSnapshot();
      snap.tabs[0]!.sections[0]!.asof = iso(offset);
      const m = await collectQuant(deps({ urls: { quant: snap } }));
      const accounts = cards(m.page!.sections, /^우리 계정/);
      expect(accounts[0]).toMatchObject({ badge: '이전 상태 · 돌아가는 중', badgeTone: 'warn' });
      expect(row(accounts[0]!, /^오늘 손익/)).toMatchObject({ value: '확인 불가' });
    }
  });

  it('retains individual-engine stale/error evidence and uses status cards for missing engines', async () => {
    const file = JSON.stringify({ schema_version: 1, generated_at: iso(0), engines: {
      han: { alive: true, mode: '실주문', kpi_age_s: 2000, today: { pnl: 123 } },
      cheon: { alive: true, ok: false }, okx: { alive: false, today: { pnl: -2 } },
    } });
    const m = await collectQuant(deps({ urls: { quant: nowSnapshot([], [liveEngine('han'), liveEngine('cheon')]) }, files: { 'quant-status/status.json': file } }));
    const accounts = cards(m.page!.sections, /^우리 계정/);
    expect(accounts[0]).toMatchObject({ badge: '이전 상태 · 돌아가는 중', badgeTone: 'warn' });
    expect(accounts[1]).toMatchObject({ badge: '확인 불가', badgeTone: 'warn' });
    expect(accounts[2]?.badge).toBe('멈춤');
    expect(row(accounts[2]!, /^오늘 손익/)).toMatchObject({ value: '−$2.00' });
  });

  it('falls back after a refresh error instead of keeping cached now cards as current', async () => {
    const d = deps({ urls: { quant: nowSnapshot() }, files: { 'quant-status/status.json': status } });
    let clock = NOW;
    d.now = () => clock;
    const initial = await collectQuant(d);
    expect(row(cards(initial.page!.sections, /^우리 계정/)[0]!, /^오늘 손익/)).toMatchObject({ value: '+321원' });
    clock += 61_000;
    d.fetchJson = async () => { throw new Error('unavailable'); };
    const fallback = await collectQuant(d);
    expect(row(cards(fallback.page!.sections, /^우리 계정/)[0]!, /^오늘 손익/)).toMatchObject({ value: '+123원' });
    expect(fallback.page!.headline).toMatch(/^계정 상태/);
    expect(fallback.page!.sections.slice(0, 3).map(s => s.title)).toEqual(['우리 계정 3개', '디떱봇', 'AWS 수집 상태']);
    expect(fallback.page!.sections[1]).toMatchObject({ kind: 'text', body: '확인 불가' });
  });

  it('keeps an unknown-value fallback even when both sources fail', async () => {
    const m = await collectQuant(deps({}));
    expect(m.state).toBe('down');
    expect(m.page!.sections.map(s => s.title)).toEqual(['우리 계정 3개', '디떱봇', 'AWS 수집 상태']);
    expect(row(cards(m.page!.sections, /^우리 계정/)[0]!, /^오늘 손익/)).toMatchObject({ value: '확인 불가' });
  });

  it('keeps status-only accounts visible when the snapshot and local friends data are unavailable', async () => {
    const m = await collectQuant(deps({ files: { 'quant-status/status.json': JSON.stringify({ schema_version: 1, generated_at: iso(0), engines: { han: { alive: true, mode: '실주문', today: { pnl: 123 } } } }) } }));
    const accounts = cards(m.page!.sections, /^우리 계정/);
    expect(accounts).toHaveLength(3);
    expect(row(accounts[0]!, /^오늘 손익/)).toMatchObject({ value: '+123원' });
    expect(m.page!.sections[1]).toMatchObject({ title: '디떱봇', kind: 'text', body: '확인 불가' });
    expect(JSON.stringify(m.page!.sections.slice(0, 3))).not.toContain('봇 0개');
  });

  it('uses owner snapshot after an empty local file and does not label yesterday as today', async () => {
    const m = await collectQuant(deps({ files: { [FRIENDS_FILE]: '{}' }, urls: { quant: { tabs: [{ tab: 'now', sections: [
      { id: 'friends', kind: 'friends', asof: iso(-24 * 3600_000), rows: [{ label: '빗썸1', today: 999, n7: 700, days: [100], dates: ['10-29'] }] },
      { id: 'aws', kind: 'table', asof: 'not-a-date', rows: [{ exchange: '빗썸', state: '정상', status: 'ok', last: '22:00' }] },
    ] }] } } }));
    const friends = m.page!.sections.find(s => s.kind === 'table' && s.bots);
    if (!friends || friends.kind !== 'table' || !friends.bots) throw new Error('friends');
    expect(friends.bots.rows).toHaveLength(1);
    expect(friends.bots.rows[0]!.today).toBeNull();
    expect(friends.bots.totals?.today).toBeNull();
    expect(friends.bots.rows[0]!.n7).toBe(700);
    expect(friends.note).toContain('관측 10-29 22:00 · 이전 자료');
    expect(cards(m.page!.sections, /^AWS 수집 상태/)[0]).toMatchObject({ badge: '이전 자료', badgeTone: 'warn' });
  });

  it('reads five friend rows and AWS cards from the owner snapshot without extra files', async () => {
    const m = await collectQuant(deps({ urls: { quant: { tabs: [{ tab: 'now', sections: [
      { id: 'friends', kind: 'friends', asof: iso(0), rows: Array.from({ length: 5 }, (_, i) => ({ label: `봇${i + 1}`, exchange: '빗썸', today: i, n7: i * 10, days: [i], dates: ['10-30'] })) },
      { id: 'aws', kind: 'table', asof: iso(0), rows: [{ exchange: '빗썸', state: '정상', status: 'ok', last: '22:00', gap: '확인 불가' }] },
    ] }] } } }));
    const friends = m.page!.sections.find(s => s.kind === 'table' && s.bots);
    if (!friends || friends.kind !== 'table' || !friends.bots) throw new Error('friends');
    expect(friends.bots.rows).toHaveLength(5);
    expect(friends.bots.total).toBe(100);
    expect(friends.bots.totals?.today).toBe(10);
    expect(friends.bots.rows[0]?.daily?.[0]?.d).toBe('10-30');
    expect(cards(m.page!.sections, /^AWS 수집 상태/)[0]).toMatchObject({ title: '빗썸', badge: '정상' });
  });
});
