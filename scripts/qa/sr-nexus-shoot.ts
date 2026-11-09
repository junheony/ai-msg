/**
 * 예시 screenshots for the SR/DCA panel (Trading room) and the NEXUS 코인 관측 view: a vite build served through Playwright
 * routes (no server, no network). The hub socket is mocked; /api/hub/sr and /api/replay/klines answer synthetic fixtures.
 *   node --import tsx scripts/qa/sr-nexus-shoot.ts <distDir> <outDir>
 * Two SR scenarios: `fresh` (a 2.5 h old snapshot → current levels + chart) and `stale` (the real 2026-10-31 file name,
 * 8 days old → one-line state, archive fold). Every figure is synthetic.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hubStatusFixture } from '../../src/ui/hub/__fixtures__/status';
import { BOT_NOW, LEDGER_HEALTH, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY, PAPER_EQUITY, PAPER_EVENTS, PAPER_STATE, PAPER_TRADES, STATUS_8830 } from '../../src/server/hub/__fixtures__/trading-bots';
import { buildLedger, buildPaper, parseEquity } from '../../src/server/hub/cblabx';
import { buildZones, readGate } from '../../src/server/hub/labDesk';
import { buildRoom } from '../../src/server/hub/tradingRoom';
import { filterSr, mapSr, mapSrStatus } from '../../src/server/hub/sr';
import type { HubDeps } from '../../src/server/hub/shared';
import type { SrSnapshot } from '../../src/shared/sr-types';
import { nexusHomeFixture, nexusPanelFixture } from './sr-nexus-fixtures';
import { entriesFixture, fcvFixture, wvpFixture, ENTRY_ROWS } from '../../src/test/entryFixture';

const require = createRequire(process.env.PLAYWRIGHT_FROM || '/home/max/projects/glf-film/package.json');
const { chromium } = require('playwright-core');
const [dist, outDir] = process.argv.slice(2);
if (!dist || !outDir) { console.error('usage: sr-nexus-shoot.ts <distDir> <outDir>'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const now = Date.now();
const H = 3_600_000;
const kstIso = (ms: number): string => new Date(ms + 9 * H).toISOString().replace('Z', '+09:00');

/* ── SR fixtures: raw :8830 bodies → the server's own mapping, so the panel sees exactly the production shape ── */
const PX = 77_180;
const zone = (symbol: string, id: string, side: 'SUPPORT' | 'RESISTANCE', low: number, high: number, tier: number, score: number, hits: Record<string, number>, createdMs: number) => ({
  range_id: id, symbol, side, low, high, timeframe: 'MTF(1m/5m/15m/1h/4h/1d)', source: 'vpvr_sr_mtf_v1:perp',
  created_at: kstIso(createdMs), expires_at: kstIso(createdMs + 48 * H), invalidate_below: side === 'SUPPORT' ? low * 0.995 : null, invalidate_above: side === 'RESISTANCE' ? high * 1.005 : null,
  schema_version: 'SRRange_v1', score, confidence_tier: tier, tf_hits: hits, notes: [`tier=${tier} raw=${score} · 예시`],
});
function srBody(ageH: number, file: string) {
  const snap = now - ageH * H;
  const z = (id: string, side: 'SUPPORT' | 'RESISTANCE', low: number, high: number, tier: number, score: number, hits: Record<string, number>) => zone('BTCUSDT', id, side, low, high, tier, score, hits, snap - H);
  return {
    source: `/x/${file}`, snapshot_mtime_kst: kstIso(snap), snapshot_age_h: ageH, created_at_kst: kstIso(snap - 15 * 60_000), schema_version: 'SRRangesFile_v1',
    policy: 'paper_only; auto MTF VPVR+pivot zones; observe_only_until_absorption',
    method: { tfs: [{ tf: '1h', profile_days: 14, pivot_days: 7, weight: 1 }, { tf: '4h', profile_days: 30, pivot_days: 14, weight: 1.5 }, { tf: '1d', profile_days: 120, pivot_days: 60, weight: 2 }], tiers: 'raw>=4.2:5, >=3.2:4, >=2.2:3, >=1.2:2, else 1' },
    symbol_count: 4, range_count: 16, symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'ARIAUSDT'],
    ranges: [
      z('b1', 'SUPPORT', 76_900, 77_050, 4, 3.9, { '1h': 1, '4h': 0.7, '1d': 0.2, sma200_4h: 1 }),
      z('b2', 'SUPPORT', 75_800, 76_100, 3, 2.6, { '1h': 0.5, '4h': 1, '1d': 0.4 }),
      z('b3', 'SUPPORT', 74_500, 74_900, 2, 1.8, { '4h': 0.6, '1d': 1 }),
      z('b4', 'RESISTANCE', 77_650, 77_800, 4, 3.5, { '1h': 1, '4h': 0.8, '1d': 0 }),
      z('b5', 'RESISTANCE', 78_900, 79_200, 5, 4.6, { '1h': 0.6, '4h': 1, '1d': 1 }),
      z('b6', 'RESISTANCE', 80_500, 80_800, 2, 1.5, { '1d': 0.9 }),
      zone('ETHUSDT', 'e1', 'SUPPORT', 2_410, 2_430, 3, 2.9, { '4h': 1 }, snap - H), zone('ETHUSDT', 'e2', 'RESISTANCE', 2_560, 2_585, 4, 3.3, { '1h': 1, '4h': 0.6 }, snap - H),
      zone('SOLUSDT', 's1', 'SUPPORT', 183.5, 184.8, 3, 2.4, { '1h': 0.8 }, snap - H), zone('SOLUSDT', 's2', 'RESISTANCE', 189.6, 190.4, 4, 3.1, { '4h': 1 }, snap - H),
      zone('ARIAUSDT', 'a1', 'SUPPORT', 0.1188, 0.1202, 4, 3.4, { '1h': 1, '4h': 0.8 }, snap - H), zone('ARIAUSDT', 'a2', 'SUPPORT', 0.1112, 0.1128, 3, 2.5, { '4h': 1 }, snap - H), zone('ARIAUSDT', 'a3', 'SUPPORT', 0.1040, 0.1055, 2, 1.6, { '1d': 0.7 }, snap - H),
      zone('ARIAUSDT', 'a4', 'RESISTANCE', 0.1328, 0.1342, 4, 3.2, { '1h': 0.9, '4h': 1 }, snap - H), zone('ARIAUSDT', 'a5', 'RESISTANCE', 0.1412, 0.1428, 3, 2.3, { '4h': 0.7 }, snap - H), zone('ARIAUSDT', 'a6', 'RESISTANCE', 0.1500, 0.1520, 2, 1.4, { '1d': 1 }, snap - H),
    ],
    generated_at: kstIso(snap + 5 * 60_000),
  };
}
function srStatus(ageH: number, file: string) {
  const snap = now - ageH * H;
  return {
    id: 'trading', state: ageH > 24 ? 'warn' : 'ok', stage: 'paper', lastActivity: kstIso(now - 60_000), generated_at: kstIso(now - 60_000),
    alerts: ageH > 24 ? [{ level: 'warn', msg: 'sr snapshot stale >24h · 예시', ts: kstIso(now - 60_000) }] : [],
    metrics: {
      adaptive_paper_only: true, adaptive_live: false, dwf_maker_paper_enabled: true, dwf_maker_paper_mode: 'paper', promotion_eligible: false, maker_graft_promotion_eligible: false,
      maker_universe_count: 8, maker_updated_at: kstIso(now - 3 * H), maker_graft_smoke_rows: 25, onchain_alerts_count: 2405, last_onchain_alert_ts: new Date(now - 5 * H).toISOString(), onchain_alerts_source: 'server',
      dwf_basket_count: 12, dwf_basket_coins: ['VELVET', 'BICO'], dwf_watch_total: 63, dwf_watch_mtime: kstIso(now - 20 * 24 * H), shadow_heartbeat_age_s: 5, ops_docs_count: 17,
      snapshot_age_h: ageH, snapshot_generated_at: kstIso(snap),
      sr_snapshot: { endpoint: '/api/sr', source: `/x/${file}`, mtime: kstIso(snap), age_h: ageH, range_count: 10, symbol_count: 3, created_at_kst: kstIso(snap - 15 * 60_000) },
    },
  };
}
function srSnapshot(ageH: number, file: string): SrSnapshot {
  const s = mapSr(srBody(ageH, file));
  s.room = mapSrStatus(srStatus(ageH, file));
  const t = new Date(now - 20_000).toISOString();
  s.feeds = { sr: { endpoint: '/api/sr', ok: true, stale: false, error: null, fetchedAt: t, lastGoodAt: t }, status: { endpoint: '/api/status', ok: true, stale: false, error: null, fetchedAt: t, lastGoodAt: t } };
  return s;
}
const SR: Record<string, SrSnapshot> = { fresh: srSnapshot(2.5, 'sr_ranges_vpvr_mtf_example_fresh.json'), stale: srSnapshot(8 * 24 + 10, 'sr_ranges_vpvr_mtf_20261031b.json') };
/** 240 deterministic 1h candles ending near PX (a seeded walk, nothing real). */
function candles(symbol: string) {
  const base = symbol === 'ETHUSDT' ? 2_490 : symbol === 'SOLUSDT' ? 187 : PX;
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  const out = []; let c = base * 0.985;
  for (let i = 239; i >= 0; i--) { const o = c; c = o * (1 + rnd() * 0.012); const h = Math.max(o, c) * (1 + Math.abs(rnd()) * 0.004); const l = Math.min(o, c) * (1 - Math.abs(rnd()) * 0.004); out.push({ t: Math.floor((now - i * H) / H) * H, o, h, l, c, v: 1000 + Math.abs(rnd()) * 4000, q: 0, tb: null }); }
  const last = out[out.length - 1]!; const k = base / last.c; for (const x of out) { x.o *= k; x.h *= k; x.l *= k; x.c *= k; }
  return { source: 'binance', market: 'futures', symbol, interval: '1h', candles: out };
}

/* ── hub status: Trading room (same construction as rec-failclosed-shoot) + NEXUS home with the coin view panel ── */
const deps = { readText: async () => null, now: () => now, home: '/tmp/none' } as unknown as HubDeps;
const gate = await readGate(deps);
const paper = buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS);
const trading = { room: buildRoom({ status: STATUS_8830, snapshot: null, statusError: null }, BOT_NOW), ver2: { paper, ledger: buildLedger(LEDGER_HEALTH, null, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY) }, lab: { gate, zones: buildZones([], 'state', now) } };
const status = hubStatusFixture(now);
for (const m of status.modes) {
  if (m.id === 'trading') { (m as Record<string, unknown>).trading = trading; m.tag = 'PAPER ONLY · 예시'; }
  if (m.id === 'nexus') { m.state = 'ok'; m.alerts = []; m.sources = [{ name: 'nexus', ok: true, ms: 40 }]; m.lastActivity = new Date(now - 60_000).toISOString(); m.nexus = nexusHomeFixture(now, { panel: nexusPanelFixture(now) }); m.tag = '예시'; }
}
const hello = { type: 'hello', usage: { generatedAt: new Date(now).toISOString(), deckReachable: false, accounts: {}, geminiSeats: {}, grokSeats: {} }, projects: [], pins: [], running: [], codex: { available: false }, gemini: { available: false, loggedIn: {} }, grok: { bin: false, version: null },
  features: ['sessionModel', 'accounts', 'routePreview', 'tasks', 'hub'], accounts: [{ id: 'a', label: 'A', home: true, retired: false }], settings: { defaultPermissionMode: 'default' }, build: null };
const setup = { engines: [], claudeProfiles: [], geminiSeats: [], addresses: [], needed: false, supervised: false, restartNeeded: false, accountsFile: true, checkedAt: new Date(now).toISOString() };
const mime: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

type Route = { request: () => { url: () => string }; abort: (r: string) => Promise<void>; fulfill: (o: Record<string, unknown>) => Promise<void> };
const json = (route: Route, body: unknown, statusCode = 200) => route.fulfill({ status: statusCode, contentType: 'application/json', body: JSON.stringify(body) });

const browser = await chromium.launch({ executablePath: process.env.CHROME || path.join(os.homedir(), '.cache/ms-playwright/chromium-1234/chrome-linux64/chrome') });
const errors: string[] = [];
const texts: Record<string, string> = {};
type Scenario = 'sr-fresh' | 'sr-stale' | 'nexus' | 'entry' | 'entry-chart';
const shots: { scenario: Scenario; width: number }[] = [];
for (const scenario of ['sr-fresh', 'sr-stale', 'nexus', 'entry'] as const) for (const width of [1440, 390]) shots.push({ scenario, width });
shots.push({ scenario: 'entry-chart', width: 390 }); // the phone's 차트 tab of the 타점 view
for (const { scenario, width } of shots) {
  const phone = width <= 720;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, colorScheme: 'dark', hasTouch: phone, serviceWorkers: 'block' });
  await ctx.addInitScript(`
    localStorage.setItem('deck.prefs.v1', JSON.stringify({ theme: 'dark' }));
    const hello = ${JSON.stringify(hello)}; const status = ${JSON.stringify(status)};
    class FakeWS {
      constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.({}); this.emit(hello); }, 30); }
      emit(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
      send(raw) { const m = JSON.parse(raw); if (m.type === 'hub_watch' && m.on) setTimeout(() => this.emit({ type: 'hub_status', status }), 20); }
      close() {}
    }
    FakeWS.OPEN = 1; FakeWS.CONNECTING = 0;
    window.WebSocket = FakeWS;
  `);
  const page = await ctx.newPage();
  const tag = `${scenario}-${width}`;
  page.on('pageerror', (e: unknown) => errors.push(`${tag}: ${String(e).slice(0, 200)}`));
  const sr = SR[scenario === 'sr-stale' ? 'stale' : 'fresh']!;
  await page.route('**/*', async (route: Route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== 'msg.test') return route.abort('blockedbyclient');
    if (u.pathname.startsWith('/api/')) {
      if (u.pathname === '/api/hub/status') return json(route, status);
      if (u.pathname === '/api/setup') return json(route, setup);
      if (u.pathname === '/api/build') return json(route, { build: null });
      if (u.pathname === '/api/me') return json(route, { ok: true, example: true });
      if (u.pathname === '/api/hub/sr') { const sym = u.searchParams.get('symbol'); const body = sym ? filterSr(sr, sym) : sr; return body ? json(route, body) : json(route, { error: `${sym}: 구간 없음` }, 404); }
      if (u.pathname === '/api/replay/klines') return json(route, candles(u.searchParams.get('symbol') ?? 'BTCUSDT'));
      return json(route, { error: 'preview: not served' }, 503);
    }
    if (u.pathname.startsWith('/lab/api/')) {
      const sym = (u.searchParams.get('symbol') ?? 'ARIA').toUpperCase();
      const price = ENTRY_ROWS.find((r) => r.sym === sym && !('error' in r))?.price ?? 1;
      if (u.pathname === '/lab/api/entries') return json(route, entriesFixture());
      if (u.pathname === '/lab/api/fcv') return json(route, fcvFixture(sym, (u.searchParams.get('tf') === '1h' ? '1h' : '4h'), price));
      if (u.pathname === '/lab/api/wvp') return json(route, wvpFixture(sym, price));
      return json(route, { error: 'preview: not served' }, 503);
    }
    let p = path.join(dist, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
    return route.fulfill({ status: 200, contentType: mime[path.extname(p)] || 'application/octet-stream', body: fs.readFileSync(p) });
  });
  const isNexus = scenario === 'nexus';
  const isEntry = scenario.startsWith('entry');
  await page.goto(isNexus ? 'http://msg.test/?hub=nexus' : isEntry ? `http://msg.test/?hub=trading#entry=ARIA${scenario === 'entry-chart' ? '&m=chart' : ''}` : 'http://msg.test/?hub=trading#sr=BTCUSDT');
  const target = isNexus ? '[data-testid="nx-coins"]' : isEntry ? '[data-testid="hub-entry"]' : '#hub-sr';
  await page.waitForSelector(target, { timeout: 20000 }).catch(async () => {
    const dbg = await page.evaluate(() => ({ page: !!document.querySelector('.hub-page'), mode: document.querySelector('.hub-page')?.getAttribute('data-mode'), secs: [...document.querySelectorAll('section')].map((e) => e.id || e.getAttribute('data-testid')).slice(0, 14), text: (document.body.textContent ?? '').slice(0, 300) }));
    errors.push(`${tag}: no ${target} ${JSON.stringify(dbg)}`);
  });
  await page.evaluate(() => document.fonts?.ready);
  if (isEntry) await page.waitForSelector(scenario === 'entry-chart' ? '[data-testid="en-chart"]' : '[data-testid="en-card-ARIA"]', { timeout: 15000 }).catch(() => errors.push(`${tag}: 타점 body never settled`));
  else if (!isNexus) await page.waitForSelector('[data-testid="sr-chart"], [data-testid="sr-no-fresh"], [data-testid="sr-stale-line"]', { timeout: 15000 }).catch(() => errors.push(`${tag}: SR body never settled`));
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(outDir, `${tag}-page.png`), fullPage: false });
  // The hub page scrolls inside its own container under a sticky header, so an element taller than the viewport would be
  // clipped: grow the viewport to the scroll container's full height first (the page has nothing to scroll then).
  const need = await page.evaluate((sel: string) => {
    let el = document.querySelector(sel)?.parentElement ?? null;
    while (el && el !== document.body) { const o = getComputedStyle(el).overflowY; if ((o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight) break; el = el.parentElement; }
    const box = el && el !== document.body ? el : document.documentElement;
    return Math.min(12_000, box.scrollHeight + (window.innerHeight - box.clientHeight) + 40);
  }, target);
  if (need > (phone ? 844 : 900)) { await page.setViewportSize({ width, height: Math.ceil(need) }); await page.waitForTimeout(500); }
  const sec = await page.$(target);
  if (sec) {
    await sec.scrollIntoViewIfNeeded();
    await sec.screenshot({ path: path.join(outDir, `${tag}.png`) });
    // the one click: open the first coin (NEXUS) / the archive + tech folds (SR)
    if (isNexus) await page.evaluate(() => { const d = document.querySelector('details.nx-cv') as HTMLDetailsElement | null; if (d) d.open = true; });
    else if (isEntry) await page.evaluate(() => { for (const d of document.querySelectorAll<HTMLDetailsElement>('[data-testid="hub-entry"] details.sr-fold')) d.open = true; });
    else await page.evaluate(() => { for (const d of document.querySelectorAll<HTMLDetailsElement>('#hub-sr details.sr-fold')) d.open = true; });
    await page.waitForTimeout(300);
    await sec.screenshot({ path: path.join(outDir, `${tag}-open.png`) });
    texts[tag] = (await sec.evaluate((el: Element) => el.textContent ?? '')).slice(0, 400);
  }
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ at: new Date(now).toISOString(), example: true, errors, texts }, null, 2));
for (const [k, v] of Object.entries(texts)) console.log(`${k}: ${v.slice(0, 220)}`);
console.log(errors.length ? `errors: ${errors.join(' | ')}` : 'no page errors');
