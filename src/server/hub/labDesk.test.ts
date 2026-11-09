import { describe, expect, it } from 'vitest';
import type { Ver2Book } from '../../shared/hub-types';
import { HYP_DIR, MAX_ZONES, PASS_MIN_N, ZONES_FILE, ZONES_MIRROR, buildZones, collectLabDesk, joinBooks, kstStamp, parseBacktest, parseJsonl, preregState, readGate, readZones } from './labDesk';
import type { HubDeps } from './shared';

const NOW = Date.parse('2026-11-06T12:00:00Z'); // 21:00 KST
const HOME = '/Users/alice';

/** Fake read-only deps: paths are relative to HOME. Nothing here can write. */
function deps(files: Record<string, string>, now = NOW): HubDeps {
  const rel = (p: string): string => (p.startsWith(HOME + '/') ? p.slice(HOME.length + 1) : p);
  return {
    fetchJson: async () => { throw new Error('no network in labDesk'); },
    latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null,
    readText: async (f) => files[rel(f)] ?? null,
    readTail: async (f) => files[rel(f)] ?? null,
    listDir: async () => null, fileMtime: async () => null, systemdShow: async () => null,
    now: () => now, self: () => ({ uptimeMs: 1000, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME,
  };
}
const hyp = (id: string, f: string) => `${HYP_DIR}/${id}/${f}`;
const REG = '# H1\n\n**STATUS: PREREGISTERED** (frozen 2026-10-20)\n';
const STUB = '# H3\n\n**STATUS: PREREG_STUB** — 확정 전\n';
const variant = (n: number, ci: [number, number], meanR = 0.1) => ({ windows: { ALL: { n, mean_R: meanR, mean_R_ci95: ci, win_rate: 0.5 } } });
const run = (variants: Record<string, unknown>, at = '2026-11-06 15:59:50 UTC+09:00') => JSON.stringify({ generated_kst: at, results: { variants } });
const book = (id: string) => ({ id }) as unknown as Ver2Book;

describe('preregState / kstStamp', () => {
  it('reads the registration state from the PREREG head', () => {
    expect(preregState(null)).toBe('missing');
    expect(preregState(REG)).toBe('registered');
    expect(preregState(STUB)).toBe('stub');
    expect(preregState('# no status line')).toBe('stub');
  });
  it('turns every KST writer format into ISO', () => {
    expect(Date.parse(kstStamp('2026-11-06 15:59:50 UTC+09:00')!)).toBe(Date.parse('2026-11-06T06:59:50Z'));
    expect(Date.parse(kstStamp('2026-11-06 21:18:01 KST')!)).toBe(Date.parse('2026-11-06T12:18:01Z'));
    expect(Date.parse(kstStamp('2026-11-06 21:18')!)).toBe(Date.parse('2026-11-06T12:18:00Z'));
    expect(Date.parse(kstStamp('2026-11-06T12:18:01Z')!)).toBe(Date.parse('2026-11-06T12:18:01Z'));
    expect(kstStamp('어제')).toBeNull(); expect(kstStamp(42)).toBeNull();
  });
});

describe('parseBacktest', () => {
  it(`counts PASS only when ALL n ≥ ${PASS_MIN_N} and the CI lower bound is above zero`, () => {
    const b = parseBacktest(JSON.parse(run({
      'h1.base': variant(40, [-0.05, 0.3]),
      'h1.wide': variant(31, [0.01, 0.4]),
      'h1.thin': variant(29, [0.2, 0.9]),
      'h1.zero': variant(50, [0, 0.2]),
    })), false)!;
    expect(b.variants).toBe(4); expect(b.pass).toBe(1);
    expect(b.base).toMatchObject({ variant: 'h1.base', n: 40, ci: [-0.05, 0.3] });
    expect(Date.parse(b.at!)).toBe(Date.parse('2026-11-06T06:59:50Z'));
  });
  it('is null for anything that is not a run report', () => {
    expect(parseBacktest(null, false)).toBeNull();
    expect(parseBacktest({ results: {} }, false)).toBeNull();
  });
});

describe('readGate', () => {
  it('keeps a stub PREREG off the ladder, shows the proxy row without counting it, and reads the shadow scan', async () => {
    const g = await readGate(deps({
      [hyp('H1_crime_fade', 'PREREG.md')]: REG,
      [hyp('H1_crime_fade', 'backtest/metrics.json')]: run({ 'h1.base': variant(40, [-0.1, 0.2]), 'h1.b': variant(35, [-0.2, 0.1]) }),
      [hyp('H1_crime_fade', 'paper_shadow/last_scan.json')]: JSON.stringify({ status: 'OK', ts_kst: '2026-11-06 20:50:00 KST', open_positions: 2, triggers_entries: 5 }),
      [hyp('H3_smallcap_squeeze_long', 'PREREG.md')]: STUB,
      // a run next to a stub is not the gate's result, and the liq-proxy run is a proxy even when it would pass
      [hyp('H3_smallcap_squeeze_long', 'backtest/metrics.json')]: run({ 'h3.base': variant(90, [0.3, 0.8]) }),
      [hyp('H3_smallcap_squeeze_long', 'backtest_liqproxy/metrics.json')]: run({ 'h3p.base': variant(80, [0.1, 0.5]) }),
    }));
    expect(g.families.map((f) => f.id)).toEqual(['H1_crime_fade', 'H1b_crime_fade_intraday', 'H2_norm_gap', 'H3_smallcap_squeeze_long']);
    const [h1, h1b, , h3] = g.families;
    expect(h1!.prereg).toBe('registered'); expect(h1!.backtest?.variants).toBe(2); expect(h1!.backtest?.pass).toBe(0);
    expect(h1!.steps.map((s) => s.state)).toEqual(['done', 'done', 'blocked', 'active', 'todo']);
    expect(h1!.shadow).toMatchObject({ ok: true, open: 2, entries: 5 });
    expect(h1b!.prereg).toBe('missing'); expect(h1b!.steps[0]!.state).toBe('todo');
    expect(h3!.prereg).toBe('stub'); expect(h3!.backtest).toBeNull();
    expect(h3!.proxy).toMatchObject({ proxy: true, pass: 1 });
    expect(h3!.steps[0]).toMatchObject({ state: 'blocked', hint: '초안 · 확정 전' });
    expect(g.pass).toBe(0); expect(g.variants).toBe(2);
    expect(JSON.stringify(g)).not.toContain(HOME);
  });
});

describe('joinBooks', () => {
  it('joins hyp_<folder> only; legacy kpb_/fcv_/zoo3_ books never map', async () => {
    const g = await readGate(deps({ [hyp('H1_crime_fade', 'PREREG.md')]: REG }));
    const j = joinBooks(g, [book('kpb_h1_crime'), book('fcv_crime_fade'), book('zoo3_H2_norm_gap'), book('HYP_H2_norm_gap')]);
    expect(j.families.map((f) => f.book)).toEqual([null, null, 'HYP_H2_norm_gap', null]);
    expect(j.families[2]!.steps[4]).toMatchObject({ state: 'active', hint: '연결됨' });
    expect(j.families[0]!.steps[4]!.state).toBe('todo');
  });
});

const zone = (o: Record<string, unknown> = {}) => ({ id: 'z1', mode: 'paper', symbol: 'SOLUSDT', side: 'long', entry_zone: [150, 148], stop: 145, tp1: 156, tp2: 160, valid_until_kst: '2026-11-06 23:00:00 KST', ts_kst: '2026-11-06 20:00:00 KST', source: 'h1_shadow', rationale: '지지 재시험', ...o });

describe('zones', () => {
  it('hides expired rows, keeps the newest per id, drops non-paper and malformed rows', () => {
    const z = buildZones([
      zone(),
      zone({ ts_kst: '2026-11-06 20:30:00 KST', stop: 146 }),
      zone({ id: 'old', valid_until_kst: '2026-11-06 20:59:00 KST' }),
      zone({ id: 'live', mode: 'live' }),
      zone({ id: 'bad', side: 'up' }),
    ], 'state', NOW);
    expect(z.raw).toHaveLength(1);
    expect(z.raw[0]).toMatchObject({ id: 'z1', entryLo: 148, entryHi: 150, stop: 146, sourceLabel: 'H1 섀도우', family: 'H1_crime_fade' });
    expect({ read: z.read, expired: z.expired, dupes: z.dupes, dropped: z.dropped, valid: z.valid }).toEqual({ read: 5, expired: 1, dupes: 1, dropped: 2, valid: 1 });
  });
  it(`caps the list at ${MAX_ZONES} newest but counts every valid zone and finds the soonest expiry among all`, () => {
    const rows = Array.from({ length: MAX_ZONES + 10 }, (_, i) => zone({ id: `z${i}`, ts_kst: `2026-11-06 ${String(10 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00 KST`, valid_until_kst: i === 0 ? '2026-11-06 21:30:00 KST' : '2026-11-07 09:00:00 KST' }));
    const z = buildZones(rows, 'state', NOW);
    expect(z.raw).toHaveLength(MAX_ZONES); expect(z.valid).toBe(MAX_ZONES + 10);
    expect(z.raw.some((x) => x.id === 'z0')).toBe(false); // the oldest row falls off the list…
    expect(Date.parse(z.soonest!)).toBe(Date.parse('2026-11-06T12:30:00Z')); // …but its expiry is still the soonest
  });
  it('skips the torn first line of a tail read and broken lines', () => {
    expect(parseJsonl('{"a":1}\n{broken\n\n{"b":2}', false)).toEqual([{ a: 1 }, { b: 2 }]);
    expect(parseJsonl(null, true)).toEqual([]);
  });
  it('reads the state file first and the feed mirror only when the state file is empty', async () => {
    const mirror = JSON.stringify({ cards: [zone({ id: 'm1', source: 'lab_v5_sr' })] });
    const fromState = await readZones(deps({ [ZONES_FILE]: JSON.stringify(zone()) + '\n', [ZONES_MIRROR]: mirror }));
    expect(fromState.via).toBe('state'); expect(fromState.raw[0]!.id).toBe('z1');
    const fromMirror = await readZones(deps({ [ZONES_MIRROR]: mirror }));
    expect(fromMirror.via).toBe('mirror'); expect(fromMirror.raw[0]).toMatchObject({ id: 'm1', sourceLabel: 'SR v5 연구', family: null });
    expect((await readZones(deps({}))).via).toBe('none');
  });
  it('collects gate and zones together without touching the network', async () => {
    const desk = await collectLabDesk(deps({ [ZONES_FILE]: JSON.stringify(zone()) }), []);
    expect(desk.gate.families).toHaveLength(4); expect(desk.zones.raw).toHaveLength(1);
  });
  it('fail-closed: the legacy feed yields zero recommendations and names the absent registry', async () => {
    const z = await readZones(deps({ [ZONES_FILE]: [zone(), zone({ id: 'z2', pass: true, grade: 'A', verified: true, accounting_valid: true })].map((r) => JSON.stringify(r)).join('\n') }));
    expect(z.raw).toHaveLength(2); expect(z.recommended).toEqual([]);
    expect(z.denied).toEqual({ 'evidence-unavailable': 2 }); expect(z.evidence).toEqual({ status: 'absent', records: 0 });
    // the row's own reference fields are carried as a reference only
    expect(z.raw.find((x) => x.id === 'z2')).toMatchObject({ evidenceId: null, strategyId: null, configHash: null });
  });
});
