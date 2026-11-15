import { describe, expect, it } from 'vitest';
import { ENTRY_ROWS, fcvFixture, LYN, wvpFixture } from '../../../test/entryFixture';
import { baseSymbolOf, bestNetR, buildEntryHash, DEFAULT_LAYERS, egressHostLine, ema, entryCards, entryCounts, entryScanState, grossR, isEntryHash, LAYER_KO, mergeBands, nearestVpZones, netR, noSetupReason, passesMinR, parseEntryHash, pickEntrySymbol, resolveLabels, riskPct, rowStaleNote, stopPct, srSymbolOf, withLayer, wvBandsInRange, type PriceBand } from './entryModel';

describe('R and the cost model', () => {
  it('gross R is target distance over stop distance; net R subtracts fee + slippage on both legs (no funding)', () => {
    expect(grossR('LONG', 0.1195, 0.113, 0.1335)!).toBeCloseTo(2.1538, 3);
    // (entry + target) × (0.0005 + 0.0003) / 0.0065 = 0.03114 R of drag (exit slippage too, 2026-11-15)
    expect(netR('LONG', 0.1195, 0.113, 0.1335)!).toBeCloseTo(2.1538 - 0.03114, 3);
    expect(grossR('SHORT', 0.1335, 0.14, 0.1195)!).toBeCloseTo(2.1538, 3);
    expect(netR('SHORT', 0.1335, 0.14, 0.1195)!).toBeLessThan(grossR('SHORT', 0.1335, 0.14, 0.1195)!);
  });
  it('a stop on the entry has no R (never Infinity)', () => {
    expect(grossR('LONG', 1, 1, 2)).toBeNull();
    expect(netR('LONG', 1, 1, 2)).toBeNull();
    expect(bestNetR(LYN)).toBeNull();
    expect(bestNetR({ sym: 'X', error: 'e' })).toBeNull();
  });
  it('risk % is the stop distance over the entry', () => { expect(riskPct(100, 95)!).toBeCloseTo(5); expect(riskPct(0, 1)).toBeNull(); });
  it('the card\'s stop % is from the real fill once there is one (close-type: the 4H close), else the planned entry', () => {
    expect(stopPct({ entry: 100, sl: 95, frozen: null } as never)!).toBeCloseTo(5);
    expect(stopPct({ entry: 100, sl: 95, frozen: { audit: { fillPx: 110 } } } as never)!).toBeCloseTo(100 * 15 / 110);
    expect(stopPct({ entry: 100, sl: 95, frozen: { audit: { fillPx: 100 } } } as never)!).toBeCloseTo(5);
  });
});

describe('cards', () => {
  it('plans first by net R descending, then no-setup coins, then errors; filters keep only what they name', () => {
    expect(entryCards(ENTRY_ROWS, 'all').map((r) => r.sym)).toEqual(['ARIA', 'PROM', 'AKE', 'LYN', 'XAN']);
    expect(entryCards(ENTRY_ROWS, 'ok').map((r) => r.sym)).toEqual(['ARIA', 'PROM']);
    expect(entryCards(ENTRY_ROWS, 'long').map((r) => r.sym)).toEqual(['ARIA', 'PROM', 'AKE']);
    expect(entryCards(ENTRY_ROWS, 'short')).toEqual([]);
    expect(entryCounts(ENTRY_ROWS)).toEqual({ all: 5, ok: 2, long: 3, short: 0 });
  });
  it('the shown symbol is the wanted one when present, else the first with a plan', () => {
    expect(pickEntrySymbol(ENTRY_ROWS, 'PROM')).toBe('PROM');
    expect(pickEntrySymbol(ENTRY_ROWS, 'JCT')).toBe('AKE');
    expect(pickEntrySymbol([LYN], null)).toBe('LYN');
    expect(pickEntrySymbol([], 'X')).toBeNull();
  });
  it('base ↔ futures pair', () => { expect(srSymbolOf('aria')).toBe('ARIAUSDT'); expect(srSymbolOf('BTCUSDT')).toBe('BTCUSDT'); expect(baseSymbolOf('JCTUSDT')).toBe('JCT'); });
});

describe('indicators and zones', () => {
  it('EMA is null until the seed SMA, then follows a constant series exactly', () => {
    const v = ema([5, 5, 5, 5, 5, 5], 3);
    expect(v.slice(0, 2)).toEqual([null, null]);
    expect(v.slice(2).every((x) => x !== null && Math.abs(x - 5) < 1e-12)).toBe(true);
    expect(ema([1, 2], 3)).toEqual([null, null]);
  });
  it('nearest volume-profile zones: at most two per side, nearest first, touching rows merged, a zone around the price skipped', () => {
    const f = fcvFixture('ARIA', '4h', 0.1234);
    const near = nearestVpZones(f.zones, 0.1234);
    expect(near.support.length).toBe(2); expect(near.resistance.length).toBe(2);
    expect(near.support[0]!.poc).toBe(true);
    expect(near.support[0]!.top).toBeGreaterThan(near.support[1]!.top);
    expect(near.resistance[0]!.bot).toBeLessThan(near.resistance[1]!.bot);
    const touching = nearestVpZones([{ row: 0, bot: 90, top: 95, side: 'sup', near: true, poc: false, share: 0.04 }, { row: 1, bot: 95, top: 99, side: 'sup', near: true, poc: true, share: 0.06 }, { row: 2, bot: 99.5, top: 100.5, side: 'sup', near: true, poc: false, share: 0.02 }], 100);
    expect(touching.support).toEqual([expect.objectContaining({ bot: 90, top: 99, poc: true })]);
  });
  it('weekly bands: only those near the candles\' range, strongest first, capped', () => {
    const wv = wvpFixture('ARIA', 0.1234);
    const bands = wvBandsInRange(wv, 0.1234 * 0.9, 0.1234 * 1.1);
    expect(bands.map((b) => b.pct)).toEqual([99, 95]);
    expect(wvBandsInRange(null, 0, 1)).toEqual([]);
  });
});

describe('label collision resolution', () => {
  it('stacks overlapping labels apart, keeps their order and keeps every label inside the plot', () => {
    const out = resolveLabels([{ id: 'entry', y: 100, h: 16 }, { id: 'sl', y: 104, h: 16 }, { id: 't1', y: 98, h: 16 }], 300);
    const by = Object.fromEntries(out.map((o) => [o.id, o.y]));
    expect(by.t1).toBeLessThan(by.entry!); expect(by.entry).toBeLessThan(by.sl!);
    expect(by.entry! - by.t1!).toBeGreaterThanOrEqual(18); expect(by.sl! - by.entry!).toBeGreaterThanOrEqual(18);
    expect(out.every((o) => o.y >= 0 && o.y + 16 <= 300 && o.pinned === null)).toBe(true);
  });
  it('a level above or below the plot pins its label to that edge and says so', () => {
    const out = resolveLabels([{ id: 'up', y: -40, h: 16 }, { id: 'in', y: 150, h: 16 }, { id: 'down', y: 400, h: 16 }], 300);
    expect(out.find((o) => o.id === 'up')).toEqual({ id: 'up', y: 0, pinned: 'up' });
    expect(out.find((o) => o.id === 'down')).toEqual({ id: 'down', y: 284, pinned: 'down' });
    expect(out.find((o) => o.id === 'in')!.pinned).toBeNull();
  });
  it('a stack too tall for the plot is pushed back up from the bottom, never below it', () => {
    const out = resolveLabels(Array.from({ length: 4 }, (_, i) => ({ id: `l${i}`, y: 60 + i, h: 16 })), 70);
    expect(Math.max(...out.map((o) => o.y + 16))).toBeLessThanOrEqual(70);
    expect(Math.min(...out.map((o) => o.y))).toBeGreaterThanOrEqual(0);
  });
});

describe('the #entry hash', () => {
  it('parses the view state with defaults, rejects unknown values, and builds the shortest hash back', () => {
    expect(isEntryHash('#entry')).toBe(true); expect(isEntryHash('#entry=ARIA&tf=1h')).toBe(true); expect(isEntryHash('#sr=BTCUSDT')).toBe(false); expect(isEntryHash('#lab=entry')).toBe(false);
    expect(parseEntryHash('#sr=X')).toBeNull();
    expect(parseEntryHash('#entry')).toEqual({ sym: null, tf: '4h', filter: 'all', layers: [...DEFAULT_LAYERS], mobile: 'list' });
    const st = parseEntryHash('#entry=aria&tf=1h&f=ok&l=plan,sr&m=chart')!;
    expect(st).toEqual({ sym: 'ARIA', tf: '1h', filter: 'ok', layers: ['plan', 'sr'], mobile: 'chart' });
    expect(buildEntryHash(st)).toBe('#entry=ARIA&tf=1h&f=ok&l=sr,plan&m=chart');
    expect(buildEntryHash(parseEntryHash('#entry=ARIA')!)).toBe('#entry=ARIA');
    expect(parseEntryHash('#entry=https://evil&tf=2h&f=zzz&m=x')).toEqual({ sym: null, tf: '4h', filter: 'all', layers: [...DEFAULT_LAYERS], mobile: 'list' });
    expect(parseEntryHash('#entry=ARIA&l=-')!.layers).toEqual([]);
    expect(buildEntryHash({ ...parseEntryHash('#entry=ARIA')!, layers: [] })).toBe('#entry=ARIA&l=-');
  });
  it('toggling a layer adds or removes it', () => {
    const st = parseEntryHash('#entry=ARIA')!;
    expect(withLayer(st, 'wv').layers).toContain('wv');
    expect(withLayer(st, 'plan').layers).not.toContain('plan');
    expect(buildEntryHash(withLayer(st, 'wv'))).toBe('#entry=ARIA&l=ema,vwma,sr,vp,plan,wv,pc');
  });
  it('mergeBands: overlapping SR + 매물대 become one band with both labels; ≤ 2 nearest per side; the band holding the price counts as nearest; no price → none', () => {
    const b = (lo: number, hi: number, kind: PriceBand['kind'], label: string = kind) => ({ lo, hi, kind, label, title: `${label} ${lo}–${hi}` });
    const out = mergeBands([b(0.95, 0.97, 'sr-support'), b(0.96, 0.98, 'vp-support', '매물대'), b(0.90, 0.91, 'sr-support'), b(0.80, 0.82, 'poc'), b(1.04, 1.06, 'sr-resistance'), b(1.10, 1.12, 'vp-resistance'), b(1.20, 1.22, 'wv'), b(0.99, 1.005, 'poc', 'POC')], 1);
    expect(out.map((x) => [x.side, x.lo, x.hi])).toEqual([['above', 1.10, 1.12], ['above', 1.04, 1.06], ['below', 0.99, 1.005], ['below', 0.95, 0.98]]);
    expect(out[3]).toMatchObject({ label: 'sr-support + 매물대', kinds: ['sr-support', 'vp-support'] });
    expect(out[3]!.title.split('\n')).toHaveLength(2);
    expect(mergeBands([b(1, 2, 'poc')], null)).toEqual([]);
  });
});

describe('honest gate and no-setup reasons (audit X3/X4/X9)', () => {
  const S = { dir: 'LONG' as const, entry: 0.1, sl: 0.09, t1: 0.11, t2: 0.149, R1: 1, R2: 4.9, warn: [], Rbest: 4.9, ok: true };
  it('조건 충족 is the card\'s own number: 1차 순 R ≥ min_R', () => {
    expect(passesMinR(S)).toBe(false);
    expect(passesMinR({ ...S, t1: 0.13 })).toBe(true);
  });
  it('says which case it is: R gate fail, one side missing, nothing near', () => {
    const base = { price: 0.52, atr: 0.03, sup: [0.47], res: [0.56], scenarios: [] };
    expect(noSetupReason({ ...base, scenarios: [S] })).toMatch(/^1차 순 R 0\.9\d < 2 · 조건 미충족$/);
    expect(noSetupReason({ ...base, res: [] })).toContain('지지만 있음');
    expect(noSetupReason({ ...base, sup: [] })).toContain('저항만 있음');
    expect(noSetupReason({ ...base, sup: [], res: [] })).toBe('위·아래 모두 레벨 없음');
    expect(noSetupReason(LYN)).toBe('현재가 1 ATR 안에 레벨 없음 (지지 1.7 · 저항 1.3 ATR)');
  });
  it('the MA layer names what is drawn: client EMA50 + the feed\'s 4H SMA200', () => {
    expect(LAYER_KO.ema).toBe('EMA50 · SMA200(4H)');
  });
});

describe('scan state (2026-11-10 empty list)', () => {
  const base = { ts_kst: 'x', paper_only: true, note: '', cfg: {}, data: [] };
  const NOW = Date.UTC(2026, 10, 10, 1, 50);
  it('"첫 스캔 중…" only on a true first boot', () => {
    expect(entryScanState({ ...base, scanned: 0 }, NOW).empty).toBe('첫 스캔 중…');
  });
  it('a ban says so with the cache age and the retry time instead of spinning', () => {
    const s = entryScanState({ ...base, scanned: 0, lastError: '연구소 스캔: HTTP 418 -1003 banned until 1', cacheAt: NOW - 30 * 60_000, backoffUntil: Date.UTC(2026, 10, 10, 1, 58) }, NOW);
    expect(s.down).toBe(true); expect(s.empty).toBe('시세 일시 차단 (요청 과다) · 마지막 캐시 30분 전 · 10:58 재시도');
  });
  it('egress hosts: 정상 with the minute weight, 백오프/연결 안 됨 with the retry time (KST)', () => {
    const h = { id: 'aws', label: 'AWS', via: 'socks' as const, state: 'ok' as const, used: 120, cap: 1500, backoffUntil: null, lastError: null, lastOkAt: NOW, requests: 4 };
    expect(egressHostLine(h)).toEqual({ text: 'AWS 정상 · 120/1500', bad: false });
    expect(egressHostLine({ ...h, id: 'linux', label: '리눅스', state: 'backoff', backoffUntil: Date.UTC(2026, 10, 10, 1, 58) })).toEqual({ text: '리눅스 백오프 · 10:58 재시도', bad: true });
    expect(egressHostLine({ ...h, id: 'macmini', label: '맥미니', state: 'down', backoffUntil: Date.UTC(2026, 10, 10, 1, 51) })).toEqual({ text: '맥미니 연결 안 됨 · 10:51 재시도', bad: true });
    expect(egressHostLine({ ...h, state: 'idle', used: 0 }).text).toBe('AWS 대기');
  });
  it('scan progress names the priority queue only when there is one', () => {
    const pass = { cursor: 20, total: 328, perTick: 10, tickMs: 60_000 };
    expect(entryScanState({ ...base, scanned: 40, pass, prio: { positions: 2, setups: 3, lastTick: [], lastRotation: 5, lastAt: NOW } }, NOW).line).toBe('스캔 40/328 · 분당 10종목 순환 · 우선 포지션 2 · 자리 3');
    expect(entryScanState({ ...base, scanned: 40, pass, prio: { positions: 0, setups: 0, lastTick: [], lastRotation: 10, lastAt: NOW } }, NOW).line).toBe('스캔 40/328 · 분당 10종목 순환');
  });
  it('cards say when their row is old or frozen-only', () => {
    expect(rowStaleNote({ scannedAt: NOW - 5 * 60_000 }, NOW)).toBeNull();
    expect(rowStaleNote({ scannedAt: NOW - 2 * 3_600_000 }, NOW)).toBe('스캔 2.0시간 전');
    expect(rowStaleNote({ frozenOnly: true }, NOW)).toBe('고정 자리만 · 스캔 대기');
  });
});
