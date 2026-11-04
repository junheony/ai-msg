// 허브 테마 screenshots from fixtures only: serves a vite build through Playwright routes (no server, no network — every
// other origin is aborted), mocks /api and the socket (hub feature + a hub_status push with a `game` block), and sets
// the per-device prefs { theme: 'dark', hubTheme }. Modelled on the hub QA harness (/tmp/msg-qa-shots/shoot-hub.mjs).
//   npx vite build --outDir "$(mktemp -d)"
//   node scripts/qa/shoot-themes.mjs <distDir> <outDir> [fixtures.json]     (fixtures: { status } as in /tmp/msg-qa-shots)
// Writes <theme>-<mode>-<width>.png (first screen) and …-full.png (the whole page), and report.json (layout probe:
// page/overlay overflow, elements past the viewport, text under 12px).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(process.env.PLAYWRIGHT_FROM || '/home/max/projects/glf-film/package.json');
const { chromium } = require('playwright-core');
const [dist, outDir, fxPath = '/tmp/msg-qa-shots/fixtures.json'] = process.argv.slice(2);
if (!dist || !outDir) { console.error('usage: shoot-themes.mjs <distDir> <outDir> [fixtures.json]'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const FX = JSON.parse(fs.readFileSync(fxPath, 'utf8'));

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const H = 3_600_000;
const D = 24 * H;
const kst = (ms) => new Date(ms + 9 * H).toISOString().slice(0, 10);

// Alerts and timestamps relative to now, so "N분 전" reads the same on every run.
const status = { ...FX.status, generated_at: iso(now - 20_000), modes: FX.status.modes.map((m) => ({ ...m, lastActivity: m.lastActivity ? iso(now - 7 * 60_000) : null })) };
const last7 = Array.from({ length: 7 }, (_, i) => ({ day: kst(now - (6 - i) * D), state: 'ok' }));
status.game = {
  streak: 12, best: 19, since: kst(now - 40 * D), last7, resolvedToday: 2,
  resolved: [
    { mode: 'updown', modeName: 'UPDOWN', text: '시세 피드 끊김 · 3회 재시도 실패', level: 'bad', since: iso(now - 52 * 60_000), resolvedAt: iso(now - 6 * 60_000), tookMs: 46 * 60_000 },
    { mode: 'video', modeName: 'VIDEO', text: '렌더 대기열 정지 · 2건', level: 'warn', since: iso(now - 5 * H), resolvedAt: iso(now - 2 * H), tookMs: 3 * H },
  ],
  achievements: [
    { id: 'streak7', label: '7일 무장애', earned: true, progress: 1, detail: '최장 19일' },
    { id: 'streak30', label: '30일 무장애', earned: false, progress: 19 / 30, detail: '12 / 30일' },
    { id: 'quietDay', label: '주의 0인 하루', earned: true, progress: 1, detail: '3일 달성' },
    { id: 'resolved3', label: '오늘 해결 3건', earned: false, progress: 2 / 3, detail: '2 / 3건' },
    { id: 'limits80', label: '한도 80% 미만', earned: false, progress: 0.75, detail: 'Claude C 86%' },
  ],
  limits: [
    { id: 'a', label: 'Claude A', weekly: 30, resetsAt: iso(now + 80 * H) },
    { id: 'b', label: 'Claude B', weekly: 54, resetsAt: iso(now + 3 * D) },
    { id: 'c', label: 'Claude C', weekly: 86, resetsAt: iso(now + 26 * H) },
    { id: 'gpt', label: 'GPT', weekly: 40, resetsAt: iso(now + 5 * D) },
    { id: 'g1', label: 'Gemini', weekly: null, resetsAt: null },
  ],
};

const acct = (used5, usedW, resetH) => ({ status: 'ok', fetchedAt: iso(now - 60_000), fiveHour: { usedPct: used5, resetsAt: iso(now + resetH * H) }, weekly: { usedPct: usedW, resetsAt: iso(now + 80 * H) }, fable: null });
const usage = { generatedAt: iso(now), deckReachable: true, accounts: { a: acct(42, 30, 2), b: acct(18, 54, 4), c: acct(81, 86, 1.2) }, gpt: acct(35, 40, 1), geminiSeats: {}, grokSeats: {} };
const cwd = '/home/demo/project';
const hello = { type: 'hello', usage, projects: [{ cwd, name: 'project', pinned: true, sessions: [] }], pins: [], running: [], codex: { available: true }, gemini: { available: true, loggedIn: {} }, grok: { bin: true, version: '1.0' },
  features: ['sessionModel', 'accounts', 'routePreview', 'tasks', 'hub'],
  accounts: [{ id: 'a', label: 'A', home: true, retired: false }, { id: 'b', label: 'B', home: false, retired: false }, { id: 'c', label: 'C', home: false, retired: false }],
  settings: { defaultPermissionMode: 'default' }, build: null };
const setup = { engines: [], claudeProfiles: [], geminiSeats: [], addresses: [], needed: false, supervised: false, restartNeeded: false, accountsFile: true, checkedAt: iso(now) };
const apiBody = (u) => (u.pathname === '/api/setup' ? setup : u.pathname === '/api/build' ? { build: null } : u.pathname === '/api/hub/status' ? status : {});

const THEMES = ['glass', 'arcade', 'pastel', 'classic'];
const jobs = THEMES.flatMap((hubTheme) => ['home', 'ops'].flatMap((mode) => [1440, 390].map((width) => ({ hubTheme, mode, width }))));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

/** In-page probe: horizontal overflow, elements past the viewport, the smallest rendered text in the hub. */
function probe() {
  const vw = document.documentElement.clientWidth;
  const desc = (el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`;
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (/auto|scroll|hidden|clip/.test(o) && !p.classList.contains('hub-main') && !p.classList.contains('hub-overlay')) return true; } return false; };
  const wide = [];
  let minFont = 99;
  let minAt = '';
  for (const el of document.querySelectorAll('.hub-overlay *, .rail *, .topbar *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrolls(el)) wide.push(`${desc(el)} [${Math.round(r.left)},${Math.round(r.right)}]`);
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < minFont) { minFont = fs; minAt = `${desc(el)} "${el.textContent.trim().slice(0, 30)}"`; }
    }
  }
  const main = document.querySelector('.hub-main');
  return { doc: [document.documentElement.scrollWidth, vw], main: main ? [main.scrollWidth, main.clientWidth] : null, wide: wide.slice(0, 12), minFont, minAt, theme: document.documentElement.getAttribute('data-hub-theme') };
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || path.join(os.homedir(), '.cache/ms-playwright/chromium-1234/chrome-linux64/chrome') });
const report = [];
const blocked = new Set();
for (const { hubTheme, mode, width } of jobs) {
  const phone = width <= 720;
  const height = phone ? 844 : 900;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 2 : 1, colorScheme: 'dark', hasTouch: phone, serviceWorkers: 'block' });
  await ctx.addInitScript(({ hello, status, hubTheme }) => {
    localStorage.setItem('deck.prefs.v1', JSON.stringify({ theme: 'dark', hubTheme }));
    class FakeWS {
      constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.({}); this.emit(hello); }, 30); }
      emit(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
      send(raw) { const m = JSON.parse(raw); if (m.type === 'hub_watch' && m.on) setTimeout(() => this.emit({ type: 'hub_status', status }), 20); }
      close() {}
    }
    FakeWS.OPEN = 1; FakeWS.CONNECTING = 0;
    window.WebSocket = FakeWS;
  }, { hello, status, hubTheme });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== 'msg.test') { blocked.add(u.origin); return route.abort('blockedbyclient'); }
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(apiBody(u)) });
    let p = path.join(dist, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
    return route.fulfill({ status: 200, contentType: mime[path.extname(p)] || 'application/octet-stream', body: fs.readFileSync(p) });
  });
  await page.goto(`http://msg.test/?hub=${mode}`);
  await page.waitForSelector('.hub-page', { timeout: 15000 }).catch(() => errors.push('no hub page'));
  await page.waitForTimeout(1600); // the one-off reveal, ring fill and 해결 burst
  await page.evaluate(() => document.fonts?.ready);
  const base = path.join(outDir, `${hubTheme}-${mode}-${width}`);
  await page.screenshot({ path: `${base}.png` });
  const pr = await page.evaluate(probe);
  // full length: grow the viewport to the scrolling area's height
  const extra = await page.evaluate(() => { const m = document.querySelector('.hub-main'); return m ? m.scrollHeight - m.clientHeight : 0; });
  if (extra > 0) {
    await page.setViewportSize({ width, height: Math.min(height + extra, 9000) });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${base}-full.png` });
  }
  report.push({ shot: `${base}.png`, probe: pr, errors });
  console.log(`${base}.png  doc ${pr.doc.join('/')}  main ${pr.main?.join('/')}  min ${pr.minFont}px  wide ${pr.wide.length}  theme ${pr.theme}${errors.length ? `  errors ${errors.length}` : ''}`);
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ blocked: [...blocked], report }, null, 1));
console.log('blocked origins:', [...blocked].join(' ') || 'none');
