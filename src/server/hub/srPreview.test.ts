import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SR_PREVIEW_VALIDATION, buildRefreshArgs, createSrPreviewReader, defaultSrPreviewDir, isProductionSrPath, newestPreviewFile, previewOf, previewTag, readSrPreview } from './srPreview';
import { createSrService, SR_STATUS_URL, SR_URL } from './sr';

const NOW = Date.parse('2026-11-09T03:00:00Z');
const range = (o: Record<string, unknown>) => ({
  range_id: 'r1', symbol: 'BTCUSDT', side: 'SUPPORT', low: 100, high: 110, timeframe: 'MTF(1m/5m/15m/1h/4h/1d)', source: 'vpvr_sr_mtf_v1:perp',
  created_at: '2026-11-09T11:30:00+09:00', expires_at: null, invalidate_below: 98, invalidate_above: null, schema_version: 'SRRange_v1', score: 2.1, confidence_tier: 2,
  tf_hits: { '1h': 1, '4h': 0.7 }, notes: ['tier=2', 'see /home/max/x.json'], ...o,
});
/** The writer's SRRangesFile_v1 as `vpvr_sr_mtf.py` writes it: no source / mtime fields (those come from the file itself). */
const DOC = {
  schema_version: 'SRRangesFile_v1', policy: 'paper_only; auto MTF VPVR+pivot zones; observe_only_until_absorption', created_at_kst: '2026-11-09T11:30:00+09:00',
  method: { tfs: [{ tf: '1h', profile_days: 30, pivot_days: 60, fractal_n: 3, weight: 1.0 }], tiers: 'raw>=4.2:5, else 1', unresolved: [] },
  ranges: [range({}), range({ range_id: 'r2', side: 'RESISTANCE', low: 130, high: 132 }), range({ range_id: 'r3', symbol: 'ETHUSDT', low: 10, high: 11 }), range({ range_id: 'bad', side: 'SIDEWAYS' })],
};

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'sr-preview-')); dirs.push(d); return d; };
const put = (dir: string, name: string, body: unknown, mtimeMs: number) => { const p = join(dir, name); writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body)); utimesSync(p, mtimeMs / 1000, mtimeMs / 1000); return p; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('srPreview · file discovery and mapping', () => {
  it('picks the newest sr_ranges_vpvr_mtf_<tag>.json by mtime and ignores everything else', () => {
    const d = tmp();
    put(d, 'sr_ranges_vpvr_mtf_preview_20261109_1130.json', DOC, NOW - 3_600_000);
    put(d, 'sr_ranges_vpvr_mtf_20261031b.json', DOC, NOW - 10 * 3_600_000);
    put(d, 'details_mtf_preview_20261109_1130.json', [], NOW);
    put(d, 'sr_ranges_vpvr_mtf_evil;rm.json', DOC, NOW);
    mkdirSync(join(d, 'sr_ranges_vpvr_mtf_dir.json'));
    const f = newestPreviewFile(d);
    expect(f?.name).toBe('sr_ranges_vpvr_mtf_preview_20261109_1130.json');
    expect(f?.tag).toBe('preview_20261109_1130');
    expect(newestPreviewFile(join(d, 'missing'))).toBeNull();
    expect(newestPreviewFile(tmp())).toBeNull();
  });
  it('maps the writer\'s raw file with the same rules as the live feed, taking freshness from the file time, labelled 미검증', () => {
    const d = tmp();
    put(d, 'sr_ranges_vpvr_mtf_preview_20261109_1130.json', DOC, NOW - 2 * 3_600_000);
    const p = readSrPreview(d, NOW)!;
    expect(p.validation).toBe(SR_PREVIEW_VALIDATION);
    expect(p.source).toBe('sr_ranges_vpvr_mtf_preview_20261109_1130.json');
    expect(p.snapshotAt).toBe(new Date(NOW - 2 * 3_600_000).toISOString());
    expect(p.ageHours).toBeCloseTo(2, 2);
    expect(p.createdAt).toBe('2026-11-09T02:30:00.000Z');
    expect(p.symbols).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(p.rangeCount).toBe(3);
    expect(p.ranges.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(p.ranges[0]!.notes.join(' ')).not.toContain('/home/max');
    expect(JSON.stringify(p)).not.toContain('/home/');
  });
  it('a malformed or non-SR file is null, never a throw', () => {
    const d = tmp();
    put(d, 'sr_ranges_vpvr_mtf_a.json', '{not json', NOW);
    expect(readSrPreview(d, NOW)).toBeNull();
    put(d, 'sr_ranges_vpvr_mtf_b.json', { schema_version: 'x', ranges: 'nope' }, NOW + 1000);
    expect(readSrPreview(d, NOW)).toBeNull();
    expect(previewOf([], { name: 'x.json', mtimeMs: NOW }, NOW)).toBeNull();
    expect(previewOf({ ranges: [] }, { name: 'x.json', mtimeMs: NOW + 5000 }, NOW)?.ageHours).toBe(0);
  });
});

describe('srPreview · guard rails', () => {
  const home = '/home/max';
  it('refuses the room\'s production snapshot tree and the writer\'s own out/ history, allows the preview dir', () => {
    expect(isProductionSrPath('/home/max/trading-status/snapshot/sr', home)).toBe(true);
    expect(isProductionSrPath('/home/max/trading-status/snapshot/sr/sr_ranges_vpvr_mtf_20261031b.json', home)).toBe(true);
    expect(isProductionSrPath('/home/max/trading-status/snapshot', home)).toBe(true);
    expect(isProductionSrPath('/home/max/tr_inputs/sr_vpvr/out', home)).toBe(true);
    expect(isProductionSrPath('/home/max/tr_inputs/sr_vpvr/out/x', home)).toBe(true);
    expect(isProductionSrPath('/home/max/trading-status/snapshots-other', home)).toBe(false);
    expect(isProductionSrPath(defaultSrPreviewDir(home), home)).toBe(false);
    expect(defaultSrPreviewDir(home)).toBe('/home/max/.local/state/ai-msg/sr-preview');
    expect(() => createSrPreviewReader({ dir: '/home/max/trading-status/snapshot/sr', home })).toThrow(/운영 경로/);
  });
  it('composes the writer argv: bases upper-cased without USDT, de-duplicated, preview tag, out dir absolute; bad input throws', () => {
    const args = buildRefreshArgs({ symbols: ['btc', 'ETHUSDT', ' aria ', 'BTC'], outDir: '/tmp/sr-prev', tag: 'preview_20261109_1200', workers: 2, no1m: true, home });
    expect(args).toEqual(['--symbols', 'BTC,ETH,ARIA', '--out', '/tmp/sr-prev', '--tag', 'preview_20261109_1200', '--workers', '2', '--no-1m']);
    expect(buildRefreshArgs({ symbols: ['SOL'], outDir: '/tmp/x', tag: 't1', home })).toEqual(['--symbols', 'SOL', '--out', '/tmp/x', '--tag', 't1']);
    expect(() => buildRefreshArgs({ symbols: [], outDir: '/tmp/x', home })).toThrow(/--symbols/);
    expect(() => buildRefreshArgs({ symbols: ['BTC;rm -rf'], outDir: '/tmp/x', home })).toThrow(/심볼 형식/);
    expect(() => buildRefreshArgs({ symbols: ['BTC'], outDir: '/home/max/trading-status/snapshot/sr', home })).toThrow(/운영 경로/);
    expect(() => buildRefreshArgs({ symbols: ['BTC'], outDir: '/home/max/tr_inputs/sr_vpvr/out', home })).toThrow(/운영 경로/);
    expect(() => buildRefreshArgs({ symbols: ['BTC'], outDir: '/tmp/x', tag: '20261109b', home })).toThrow(/운영 스냅샷 이름/);
    expect(() => buildRefreshArgs({ symbols: ['BTC'], outDir: '/tmp/x', tag: '../x', home })).toThrow(/--tag/);
    expect(() => buildRefreshArgs({ symbols: ['BTC'], outDir: '/tmp/x', workers: 0, home })).toThrow(/--workers/);
    expect(buildRefreshArgs({ symbols: ['BTC'], outDir: '/tmp/x', home })[5]).toMatch(/^preview_\d{8}_\d{4}$/);
  });
  it('previewTag is KST and never the production shape', () => {
    expect(previewTag(Date.parse('2026-11-09T16:59:00Z'))).toBe('preview_20261110_0159');
    expect(/^\d{8}[a-z]?$/.test(previewTag(NOW))).toBe(false);
  });
});

describe('srPreview · in the SR service', () => {
  const STATUS = { state: 'ok', stage: 'paper', generated_at: '2026-11-09T12:00:00+09:00', metrics: { adaptive_paper_only: true, adaptive_live: false } };
  const BODY = { source: 'sr_ranges_vpvr_mtf_20261031b.json', snapshot_mtime_kst: '2026-10-31T19:58:00+09:00', snapshot_age_h: 195.2, ranges: [range({ range_id: 'live1' }), range({ range_id: 'live2', symbol: 'SOLUSDT' })], symbols: ['BTCUSDT', 'SOLUSDT'] };
  const fetchJson = async (url: string) => (url === SR_URL ? BODY : url === SR_STATUS_URL ? STATUS : null);

  it('the reader is cached, null for an empty dir, and the service carries the preview beside the live snapshot, narrowed per symbol', async () => {
    const d = tmp();
    put(d, 'sr_ranges_vpvr_mtf_preview_20261109_1130.json', DOC, NOW - 3_600_000);
    let t = NOW;
    const svc = createSrService({ fetchJson, now: () => t, preview: createSrPreviewReader({ dir: d, home: '/home/max', now: () => t }) });
    const all = await svc.get(null);
    expect(all.ranges.map((r) => r.id)).toEqual(['live1', 'live2']);
    expect(all.preview?.rangeCount).toBe(3);
    expect(all.preview?.validation).toBe(SR_PREVIEW_VALIDATION);
    const btc = await svc.get('BTCUSDT');
    expect(btc.ranges.map((r) => r.id)).toEqual(['live1']);
    expect(btc.preview?.ranges.map((r) => r.id)).toEqual(['r1', 'r2']);
    // SOL is in the live file but not the preview: the preview stays (its meta says when it was built), zones empty.
    const sol = await svc.get('SOLUSDT');
    expect(sol.preview?.ranges).toEqual([]);
    expect(sol.preview?.source).toBe('sr_ranges_vpvr_mtf_preview_20261109_1130.json');
    // a new file within the cache window is not seen yet; after it, it is
    put(d, 'sr_ranges_vpvr_mtf_preview_20261109_1230.json', { ...DOC, ranges: [range({ range_id: 'n1' })] }, NOW);
    expect((await svc.get(null)).preview?.rangeCount).toBe(3);
    t += 61_000;
    expect((await svc.get(null)).preview?.ranges.map((r) => r.id)).toEqual(['n1']);
  });
  it('no reader, an empty dir, or a throwing reader → preview null, the live answer untouched', async () => {
    expect((await createSrService({ fetchJson }).get(null)).preview).toBeNull();
    expect((await createSrService({ fetchJson, preview: createSrPreviewReader({ dir: join(tmp(), 'none'), home: '/home/max' }) }).get(null)).preview).toBeNull();
    const svc = createSrService({ fetchJson, preview: async () => { throw new Error('disk'); } });
    const s = await svc.get('BTCUSDT');
    expect(s.preview).toBeNull();
    expect(s.ranges.length).toBe(1);
  });
});
