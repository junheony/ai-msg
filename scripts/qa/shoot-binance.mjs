// 내 바이낸스 screenshots from fixtures only (modelled on shoot-themes.mjs): a vite build served through Playwright routes
// (every other origin aborted), the socket faked (hub_watch → hub_status), /api/hub/binance answered with one of the four
// states from binance-fixtures.ts. Glass theme, ?hub=trading, 1440 and 390; the shot is the #hub-binance section.
//   npx vite build --outDir <distDir>
//   node --import tsx scripts/qa/binance-fixtures.ts <fixtures.json>
//   node scripts/qa/shoot-binance.mjs <distDir> <outDir> <fixtures.json>
// Writes binance-<state>-<width>.png and report.json (page/section overflow, elements past the viewport, smallest text).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(process.env.PLAYWRIGHT_FROM || '/home/max/projects/glf-film/package.json');
const { chromium } = require('playwright-core');
const [dist, outDir, fxPath] = process.argv.slice(2);
if (!dist || !outDir || !fxPath) { console.error('usage: shoot-binance.mjs <distDir> <outDir> <fixtures.json>'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const FX = JSON.parse(fs.readFileSync(fxPath, 'utf8'));

// Every timestamp moved by (now − fixture now), so "7분 전" and KST times read as they did in the tests.
const now = Date.now();
const shift = now - FX.now;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const move = (v) => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(move) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, move(x)])) : v);
const status = move(FX.status);
const states = move(FX.states);

const iso = (ms) => new Date(ms).toISOString();
const hello = { type: 'hello', usage: null, projects: [], pins: [], running: [], codex: { available: false }, gemini: { available: false, loggedIn: {} }, grok: { bin: false, version: null },
  features: ['sessionModel', 'accounts', 'routePreview', 'tasks', 'hub'], accounts: [{ id: 'a', label: 'A', home: true, retired: false }],
  settings: { defaultPermissionMode: 'default' }, build: null };
const setup = { engines: [], claudeProfiles: [], geminiSeats: [], addresses: [], needed: false, supervised: false, restartNeeded: false, accountsFile: true, checkedAt: iso(now) };
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

function probe() {
  const vw = document.documentElement.clientWidth;
  const desc = (el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`;
  const sec = document.querySelector('#hub-binance');
  const wide = [];
  let minFont = 99;
  let minAt = '';
  for (const el of sec ? sec.querySelectorAll('*') : []) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.right > vw + 1 || r.left < -1) wide.push(`${desc(el)} [${Math.round(r.left)},${Math.round(r.right)}]`);
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < minFont) { minFont = fs; minAt = `${desc(el)} "${el.textContent.trim().slice(0, 30)}"`; }
    }
  }
  const main = document.querySelector('.hub-main');
  return { found: !!sec, state: sec?.dataset.state ?? null, doc: [document.documentElement.scrollWidth, vw], main: main ? [main.scrollWidth, main.clientWidth] : null, sec: sec ? [sec.scrollWidth, sec.clientWidth] : null, wide: wide.slice(0, 12), minFont, minAt };
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || path.join(os.homedir(), '.cache/ms-playwright/chromium-1234/chrome-linux64/chrome') });
const report = [];
const blocked = new Set();
for (const state of ['ok', 'nokey', 'notro', 'blocked']) for (const width of [1440, 390]) {
  const phone = width <= 720;
  const height = phone ? 844 : 900;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 2 : 1, colorScheme: 'dark', hasTouch: phone, serviceWorkers: 'block' });
  await ctx.addInitScript(({ hello, status }) => {
    localStorage.setItem('deck.prefs.v1', JSON.stringify({ theme: 'dark', hubTheme: 'glass' }));
    class FakeWS {
      constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.({}); this.emit(hello); }, 30); }
      emit(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
      send(raw) { const m = JSON.parse(raw); if (m.type === 'hub_watch' && m.on) setTimeout(() => this.emit({ type: 'hub_status', status }), 20); }
      close() {}
    }
    FakeWS.OPEN = 1; FakeWS.CONNECTING = 0;
    window.WebSocket = FakeWS;
  }, { hello, status });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== 'msg.test') { blocked.add(u.origin); return route.abort('blockedbyclient'); }
    if (u.pathname.startsWith('/api/')) {
      // the other hub feeds (lab, SR) answer 404, so those panels show their own offline state
      const body = u.pathname === '/api/hub/binance' ? states[state] : u.pathname === '/api/setup' ? setup : u.pathname === '/api/build' ? { build: null } : u.pathname === '/api/hub/status' ? status : u.pathname.startsWith('/api/hub/') ? null : {};
      return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'not in fixture' }) });
    }
    let p = path.join(dist, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
    return route.fulfill({ status: 200, contentType: mime[path.extname(p)] || 'application/octet-stream', body: fs.readFileSync(p) });
  });
  await page.goto('http://msg.test/?hub=trading');
  await page.waitForSelector('#hub-binance[data-state]:not([data-state="loading"])', { timeout: 15000 }).catch(() => errors.push('no binance panel'));
  await page.waitForTimeout(900);
  await page.evaluate(() => document.fonts?.ready);
  const pr = await page.evaluate(probe);
  const shot = path.join(outDir, `binance-${state}-${width}.png`);
  // grow the viewport so the whole section is on screen, then clip to it
  const h = await page.evaluate(() => { const m = document.querySelector('.hub-main'); return m ? m.scrollHeight : 0; });
  if (h > height) { await page.setViewportSize({ width, height: Math.min(h + 40, 9000) }); await page.waitForTimeout(300); }
  const el = await page.$('#hub-binance');
  if (el) await el.screenshot({ path: shot }); else await page.screenshot({ path: shot });
  report.push({ shot, probe: pr, errors });
  console.log(`${shot}  state ${pr.state}  doc ${pr.doc.join('/')}  sec ${pr.sec?.join('/')}  min ${pr.minFont}px  wide ${pr.wide.length}${errors.length ? `  errors ${errors.join(' | ')}` : ''}`);
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ blocked: [...blocked], report }, null, 1));
console.log('blocked origins:', [...blocked].join(' ') || 'none');
