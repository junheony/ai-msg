import { describe, expect, it } from 'vitest';
import type { BinanceFill } from '../../shared/binance-types';
import type { FcvBar, FcvZone } from '../../ui/hub/entry/entryModel';
import { collectOffline } from './collect';
import { dedupeFills, fillsToEvents, labelStep } from './fills';
import { atrOf, closedBefore, snapshotAt, vpDistances } from './features';
import { forwardOutcomes } from './outcomes';
import { CORE_SYMBOLS, FEATURE_SPEC, LOOP_SCHEMA, bookOf } from './types';
import { parseZoneRow, zonesToEvents } from './zonesFeed';

const fill = (symbol: string, at: string, side: 'BUY' | 'SELL', qty: number, price = 1): BinanceFill => ({ symbol, side, price, qty, realizedPnl: 0, fee: 0.0005 * price * qty, feeAsset: 'USDT', maker: false, at });

describe('fills → decision events', () => {
  it('replays a known-flat symbol into entry / add / reduce / exit / flip, oldest first, deduplicated', () => {
    const fills = [
      fill('ARIAUSDT', '2026-11-08T10:00:00.000Z', 'BUY', 100), fill('ARIAUSDT', '2026-11-08T11:00:00.000Z', 'BUY', 50),
      fill('ARIAUSDT', '2026-11-08T12:00:00.000Z', 'SELL', 50), fill('ARIAUSDT', '2026-11-08T13:00:00.000Z', 'SELL', 100),
      fill('ARIAUSDT', '2026-11-08T14:00:00.000Z', 'BUY', 20), fill('ARIAUSDT', '2026-11-08T15:00:00.000Z', 'SELL', 60),
      fill('ARIAUSDT', '2026-11-08T11:00:00.000Z', 'BUY', 50), // the client has no trade id → exact duplicate is dropped
    ];
    expect(dedupeFills(fills).length).toBe(6);
    const ev = fillsToEvents([...fills].reverse(), { startQty: { ARIAUSDT: 0 } });
    expect(ev.map((e) => e.action)).toEqual(['entry', 'add', 'reduce', 'exit', 'entry', 'flip']);
    expect(ev.map((e) => e.qtyAfter)).toEqual([100, 150, 100, 0, 20, -40]);
    expect(ev.map((e) => e.side)).toEqual(['long', 'long', 'long', 'long', 'long', 'short']);
    expect(ev[0]!.book).toBe('core'); expect(ev[0]!.schema).toBe(LOOP_SCHEMA); expect(ev[0]!.features).toBeNull(); expect(ev[0]!.stop).toBeNull();
    expect(new Set(ev.map((e) => e.id)).size).toBe(6);
  });
  it('an unknown starting position labels the first fill manual-reason-unknown (fills are only fetched for open positions)', () => {
    const ev = fillsToEvents([fill('LYNUSDT', '2026-11-08T10:00:00.000Z', 'SELL', 10), fill('LYNUSDT', '2026-11-08T11:00:00.000Z', 'SELL', 5)]);
    expect(ev.map((e) => e.action)).toEqual(['manual-reason-unknown', 'add']);
    expect(ev[0]!.qtyAfter).toBeNull(); expect(ev[0]!.book).toBe('tactical');
    expect(labelStep(0, 1, false)).toBe('manual-reason-unknown');
  });
  it('core book = ARIA / YGG / ELSA only', () => { expect(CORE_SYMBOLS).toEqual(['ARIA', 'YGG', 'ELSA']); expect(bookOf('YGGUSDT')).toBe('core'); expect(bookOf('JCT')).toBe('tactical'); });
});

const H = 3_600_000;
const T0 = Date.parse('2026-11-01T00:00:00Z');
const bars = (n: number, start = 100): FcvBar[] => Array.from({ length: n }, (_, i) => { const o = start + i * 0.5; return [T0 + i * H, o, o + 1, o - 1, o + 0.25, 1000 + (i === n - 1 ? 3000 : (i % 5) * 10)] as FcvBar; });

describe('point-in-time features', () => {
  it('uses only bars closed at or before the cutoff and never the forming bar', () => {
    const b = bars(60);
    const at = T0 + 30 * H + 10 * 60_000; // ten minutes into bar 30 → bar 30 is forming
    const closed = closedBefore(b, at, H);
    expect(closed.length).toBe(30); expect(closed[29]![0]).toBe(T0 + 29 * H);
    const snap = snapshotAt({ atMs: at, barMs: H, bars: b, zones: [], va: null, vwma100: null, ma200d: null });
    expect(snap.spec).toBe(FEATURE_SPEC.version); expect(snap.cutoff).toBe(new Date(at).toISOString());
    expect(snap.price.value).toBe(closed[29]![4]); expect(snap.price.quality).toBe('closed-bar'); expect(snap.price.asOf).toBe(new Date(T0 + 30 * H).toISOString());
    expect(snap.atr.value).toBeCloseTo(atrOf(closed)!, 12);
    expect(snap.oiChangePct24h.quality).toBe('missing'); expect(snap.vp.poc.quality).toBe('missing');
  });
  it('VP distances are in ATR units with HVN / LVN nearest on each side', () => {
    const zones: FcvZone[] = [
      { row: 0, bot: 90, top: 92, side: 'sup', near: false, poc: false, share: 0.05 }, { row: 1, bot: 94, top: 96, side: 'sup', near: true, poc: true, share: 0.3 },
      { row: 2, bot: 104, top: 106, side: 'res', near: true, poc: false, share: 0.02 }, { row: 3, bot: 108, top: 110, side: 'res', near: false, poc: false, share: 0.25 },
    ];
    const d = vpDistances(zones, { vah: 108, val: 92 }, 100, 2, '2026-11-01T00:00:00Z');
    expect(d.poc.value).toBe(-2.5); expect(d.vah.value).toBe(4); expect(d.val.value).toBe(-4);
    expect(d.hvnBelow.value).toBe(-2.5); expect(d.hvnAbove.value).toBe(4.5); expect(d.lvnAbove.value).toBe(2.5); expect(d.lvnBelow.value).toBe(-4.5);
    expect(vpDistances(zones, null, 100, null, null).poc.quality).toBe('missing');
  });
  it('context inputs without their own as-of time are marked snapshot-stale', () => {
    const snap = snapshotAt({ atMs: T0 + 40 * H, barMs: H, bars: bars(60), zones: [], va: null, vwma100: 100, ma200d: null, oiChangePct24h: 6.5 });
    expect(snap.oiChangePct24h).toEqual({ value: 6.5, quality: 'snapshot-stale', asOf: null });
    expect(snap.vwma100.quality).toBe('closed-bar'); expect(snap.ma200d.quality).toBe('missing');
  });
});

describe('forward outcomes', () => {
  const b = bars(60);
  it('long that is stopped inside the horizon = −1R minus costs, MAE at the stop, later bars ignored', () => {
    const at = T0 + 10 * H; // decision at the open of bar 10; bar 10's low = o − 1 = 104 → a stop at 104.5 is hit at once
    const [h4] = forwardOutcomes({ side: 'long', entry: 105, stop: 104.5, atMs: at, barMs: H, bars: b, horizons: [4] });
    expect(h4!.stopped).toBe(true); expect(h4!.barsSeen).toBe(4);
    const feeIn = 105 * 8 / 10_000, feeOut = 104.5 * 5 / 10_000;
    expect(h4!.netR).toBeCloseTo((-0.5 - feeIn - feeOut) / 0.5, 10); expect(h4!.maeR).toBeCloseTo(-2, 10);
  });
  it('a horizon not yet elapsed reports barsSeen < horizon; no stop → null R', () => {
    const at = T0 + 58 * H;
    const [h4, h24] = forwardOutcomes({ side: 'short', entry: 130, stop: 140, atMs: at, barMs: H, bars: b, horizons: [4, 24] });
    expect(h4!.barsSeen).toBe(2); expect(h24!.barsSeen).toBe(2); expect(h4!.netR).not.toBeNull();
    expect(forwardOutcomes({ side: 'long', entry: 100, stop: null, atMs: at, barMs: H, bars: b, horizons: [4] })[0]!.netR).toBeNull();
  });
  it('funding is charged per 8 h of bars held and bars before the decision are never used', () => {
    const at = T0 + 20 * H;
    const noF = forwardOutcomes({ side: 'long', entry: 110, stop: 100, atMs: at, barMs: H, bars: b, horizons: [8], cost: { takerFeeBps: 0, slippageBps: 0, fundingBps8h: 0 } })[0]!;
    const withF = forwardOutcomes({ side: 'long', entry: 110, stop: 100, atMs: at, barMs: H, bars: b, horizons: [8], cost: { takerFeeBps: 0, slippageBps: 0, fundingBps8h: 10 } })[0]!;
    expect(noF.netR! - withF.netR!).toBeCloseTo(110 * 10 / 10_000 / 10, 10);
    expect(noF.netR).toBeCloseTo((b[27]![4] - 110) / 10, 10); // exit at the close of the 8th bar after the decision
  });
});

describe('raw zone feed → signal events', () => {
  const row = (id: string, extra = '') => `{"id": "${id}", "symbol": "SONICUSDT", "venue": "binance_usdm", "side": "short", "entry_zone": [0.2, 0.21], "stop": 0.23, "tp1": 0.18, "tp2": 0.17, "invalid_below_or_above": "x", "valid_until_kst": "2026-11-07T04:36:58+09:00", "rationale": "가상", "source": "h1_shadow", "mode": "paper", "ts_kst": "2026-11-06T15:10:02+09:00"${extra}}`;
  it('parses rows, keeps the newest per id, counts malformed lines, never throws', () => {
    const r = zonesToEvents([row('a'), 'not json', '{"id":"b"}', row('a', ', "tp1": 0.19'), row('c'), ''].join('\n'));
    expect(r).toMatchObject({ read: 5, bad: 2, dupes: 1 }); expect(r.events.length).toBe(2);
    const a = r.events.find((e) => e.id === 'signal:h1_shadow:a')!;
    expect(a.origin).toBe('signal'); expect(a.action).toBe('entry'); expect(a.side).toBe('short'); expect(a.target1).toBe(0.19);
    expect(a.price).toBeCloseTo(0.205, 12); expect(a.riskPct).toBeCloseTo(0.025 / 0.205, 12); expect(a.at).toBe('2026-11-06T06:10:02.000Z');
    expect(a.extra).toMatchObject({ mode: 'paper', entryZone: [0.2, 0.21] });
    expect(parseZoneRow('{"id":"x","symbol":"S","side":"up","entry_zone":[1,2],"source":"s","ts_kst":"t"}')).toBeNull();
  });
});

describe('offline collector', () => {
  const mem = () => { const files = new Map<string, string>(); return { files, fs: { readText: (p: string) => files.get(p) ?? null, writeText: (p: string, t: string) => { files.set(p, t); }, exists: (p: string) => files.has(p) } }; };
  it('writes events.jsonl + manifest.json into outDir from the zone feed and a fills export only', () => {
    const { files, fs } = mem();
    files.set('/in/zones.jsonl', `{"id": "z1", "symbol": "ARIAUSDT", "side": "long", "entry_zone": [0.1, 0.11], "stop": 0.09, "tp1": 0.13, "tp2": null, "source": "lab_v5_sr", "mode": "paper", "ts_kst": "2026-11-08T10:00:00+09:00"}\n`);
    files.set('/in/fills.json', JSON.stringify([fill('ELSAUSDT', '2026-11-08T02:00:00.000Z', 'BUY', 10, 0.5)]));
    const { manifest, events } = collectOffline({ zonesPath: '/in/zones.jsonl', fillsJsonPath: '/in/fills.json', outDir: '/out', now: () => Date.parse('2026-11-09T00:00:00Z') }, fs);
    expect(manifest).toMatchObject({ schema: LOOP_SCHEMA, events: 2, byOrigin: { signal: 1, live: 1 }, byAction: { entry: 1, 'manual-reason-unknown': 1 }, inputs: { zones: { read: 1, bad: 0, dupes: 0 }, fills: { read: 1, events: 1 } } });
    expect(events.map((e) => e.origin)).toEqual(['signal', 'live']);
    expect([...files.keys()].filter((k) => k.startsWith('/out/'))).toEqual(['/out/events.jsonl', '/out/manifest.json']);
    expect(files.get('/out/events.jsonl')!.trim().split('\n').length).toBe(2);
    expect(JSON.parse(files.get('/out/manifest.json')!).at).toBe('2026-11-09T00:00:00.000Z');
  });
  it('refuses a ledger output path and tolerates missing inputs', () => {
    const { fs } = mem();
    expect(() => collectOffline({ zonesPath: '/in/none', outDir: '/x/ledger' }, fs)).toThrow(/ledger/);
    expect(() => collectOffline({ outDir: '/x/ledger.jsonl' }, fs)).toThrow(/ledger/);
    const { manifest } = collectOffline({ zonesPath: '/in/none', outDir: '/out' }, fs);
    expect(manifest.events).toBe(0); expect(manifest.inputs.zones).toMatchObject({ read: 0 });
  });
});
