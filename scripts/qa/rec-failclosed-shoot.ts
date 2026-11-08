/**
 * 예시 screenshot of the fail-closed 좋은자리 후보 panel: a vite build served through Playwright routes (no server, no
 * network), the hub socket mocked with a `trading` mode whose lab zones are the test fixtures. Every figure is synthetic.
 *   node --import tsx scripts/qa/rec-failclosed-shoot.ts <distDir> <outDir>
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
import type { HubDeps } from '../../src/server/hub/shared';

const require = createRequire(process.env.PLAYWRIGHT_FROM || '/home/max/projects/glf-film/package.json');
const { chromium } = require('playwright-core');
const [dist, outDir] = process.argv.slice(2);
if (!dist || !outDir) { console.error('usage: rec-failclosed-shoot.ts <distDir> <outDir>'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const now = Date.now();
const H = 3_600_000;
const kst = (ms: number): string => new Date(ms + 9 * H).toISOString().slice(0, 19).replace('T', ' ') + ' KST';
const zone = (id: string, o: Record<string, unknown> = {}) => ({ id, mode: 'paper', symbol: `${id.toUpperCase()}USDT`, side: 'long', entry_zone: [100, 98], stop: 95, tp1: 106, tp2: 110, valid_until_kst: kst(now + 5 * H), ts_kst: kst(now - H), source: 'h1_shadow', rationale: '예시 · 지지 재시험', ...o });
const rows = [
  zone('sol', { ts_kst: kst(now - 40 * 60_000) }),
  zone('eth', { side: 'short', entry_zone: [2000, 2010], stop: 2050, tp1: 1950, tp2: null, valid_until_kst: kst(now + 50 * 60_000), source: 'lab_v5_sr', rationale: '예시 · 저항 재시험' }),
  zone('btc', { entry_zone: [77000, 77400], stop: 76300, tp1: 78200, tp2: 79000, source: 'lab_v5_sr', rationale: '예시 · 지지 재시험 · PASS 표기는 무시됨', pass: true, grade: 'A' }),
  zone('link', { entry_zone: [12.1, 12.4], stop: 11.7, tp1: 13.0, tp2: 13.6, ts_kst: kst(now - 3 * H) }),
];
const deps = { readText: async () => null, now: () => now, home: '/tmp/none' } as unknown as HubDeps;
const gate = await readGate(deps);
const paper = buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS);
const trading = {
  room: buildRoom({ status: STATUS_8830, snapshot: null, statusError: null }, BOT_NOW),
  ver2: { paper, ledger: buildLedger(LEDGER_HEALTH, null, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY) },
  lab: { gate, zones: buildZones(rows, 'state', now) }, // no registry → fail-closed: 0 recommended, 4 raw
};
const status = hubStatusFixture(now);
for (const m of status.modes) if (m.id === 'trading') { (m as Record<string, unknown>).trading = trading; m.tag = 'PAPER ONLY · 예시'; }

const hello = { type: 'hello', usage: { generatedAt: new Date(now).toISOString(), deckReachable: false, accounts: {}, geminiSeats: {}, grokSeats: {} }, projects: [], pins: [], running: [], codex: { available: false }, gemini: { available: false, loggedIn: {} }, grok: { bin: false, version: null },
  features: ['sessionModel', 'accounts', 'routePreview', 'tasks', 'hub'], accounts: [{ id: 'a', label: 'A', home: true, retired: false }], settings: { defaultPermissionMode: 'default' }, build: null };
const setup = { engines: [], claudeProfiles: [], geminiSeats: [], addresses: [], needed: false, supervised: false, restartNeeded: false, accountsFile: true, checkedAt: new Date(now).toISOString() };
const mime: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

const browser = await chromium.launch({ executablePath: process.env.CHROME || path.join(os.homedir(), '.cache/ms-playwright/chromium-1234/chrome-linux64/chrome') });
const errors: string[] = [];
for (const width of [1440, 390]) {
  const phone = width <= 720;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, colorScheme: 'dark', hasTouch: phone, serviceWorkers: 'block' });
  // a string, not a function: tsx/esbuild would otherwise inject a `__name` helper the page never gets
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
  page.on('pageerror', (e: unknown) => errors.push(`${width}: ${String(e).slice(0, 200)}`));
  await page.route('**/*', async (route: { request: () => { url: () => string }; abort: (r: string) => Promise<void>; fulfill: (o: Record<string, unknown>) => Promise<void> }) => {
    const u = new URL(route.request().url());
    if (u.hostname !== 'msg.test') return route.abort('blockedbyclient');
    if (u.pathname.startsWith('/api/')) {
      const body = u.pathname === '/api/hub/status' ? status : u.pathname === '/api/setup' ? setup : u.pathname === '/api/build' ? { build: null } : u.pathname === '/api/me' ? { ok: true, example: true } : null;
      // the SR / binance feeds are not served: the page shows them as 응답 없음, which is honest for a fixture
      return body ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }) : route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"preview: not served"}' });
    }
    let p = path.join(dist, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
    return route.fulfill({ status: 200, contentType: mime[path.extname(p)] || 'application/octet-stream', body: fs.readFileSync(p) });
  });
  await page.goto('http://msg.test/?hub=trading');
  await page.waitForSelector('#hub-zones', { timeout: 20000 }).catch(async () => {
    const dbg = await page.evaluate(() => ({ page: !!document.querySelector('.hub-page'), mode: document.querySelector('.hub-page')?.getAttribute('data-mode'), secs: [...document.querySelectorAll('section')].map((e) => e.id).slice(0, 12), text: (document.body.textContent ?? '').slice(0, 300) }));
    errors.push(`${width}: no #hub-zones ${JSON.stringify(dbg)}`);
  });
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(600);
  const sec = await page.$('#hub-zones');
  if (sec) {
    await sec.scrollIntoViewIfNeeded();
    await sec.screenshot({ path: path.join(outDir, `rec-failclosed-default-${width}.png`) });
    await page.evaluate(() => { const d = document.querySelector('details.tl-raw') as HTMLDetailsElement | null; if (d) d.open = true; });
    await page.waitForTimeout(300);
    await sec.screenshot({ path: path.join(outDir, `rec-failclosed-raw-open-${width}.png`) });
    const text = await sec.evaluate((el: Element) => el.textContent ?? '');
    console.log(`${width}: ${text.slice(0, 260)}`);
  }
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ at: new Date(now).toISOString(), example: true, errors }, null, 2));
console.log(errors.length ? `errors: ${errors.join(' | ')}` : 'no page errors');
