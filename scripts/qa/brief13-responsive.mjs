/**
 * BRIEF13: responsive sweep against brief9-preview.ts only (refuses other servers).
 *   TOKEN_FILE=… node scripts/qa/brief13-responsive.mjs [outDir]
 * Every tab × every width (WIDTHS), plus browser zoom (ZOOM: a 1280 window at 125/150/200% = a narrower CSS viewport at
 * a higher device scale) and large text (the app's 아주 크게 plus Android's 130% font scale, applied as page zoom). For each capture it
 * runs the layout audit in responsive-audit.js and prints a JSON line; shots go to outDir/<tab>-<case>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [outDir = 'shots-polish/responsive'] = process.argv.slice(2);
const port = Number(process.env.BRIEF9_PORT ?? 9393);
const base = `http://127.0.0.1:${port}`;
const me = await fetch(`${base}/api/me`).then((r) => r.json());
if (me.preview !== 'brief9-read-only') throw new Error('Refusing capture from an unrelated server');
const token = (await fs.readFile(process.env.TOKEN_FILE, 'utf8')).trim();
const cookieValue = createHash('sha256').update(`deck-cookie:${token}`).digest('hex');
const audit = await fs.readFile(fileURLToPath(new URL('./responsive-audit.js', import.meta.url)), 'utf8');

const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const browser = await chromium.launch({ headless: true, executablePath: path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell') });
await fs.mkdir(outDir, { recursive: true });

const TABS = (process.env.TABS ?? 'home,msg,nexus,trading,video,game,ops,updown,quant,yapping,research,lab').split(',');
const H = { 360: 780, 390: 844, 412: 915, 600: 900, 720: 860, 900: 840, 1024: 768, 1280: 800 };
const cases = [];
for (const w of (process.env.WIDTHS ?? '360,390,412,600,720,900,1024,1280').split(',').map(Number)) cases.push({ id: `w${w}`, width: w, height: H[w] ?? 800, dpr: w < 900 ? 2 : 1, touch: w < 1024 });
if (process.env.EXTRA !== '0') {
  for (const z of [125, 150, 200]) cases.push({ id: `zoom${z}`, width: Math.round(1280 / (z / 100)), height: Math.round(800 / (z / 100)), dpr: z / 100, touch: false });
  // large text: the app's own 아주 크게 (×1.35) on top of an Android font scale of 130%, which Chrome applies as page zoom
  cases.push({ id: 'bigtext-390', width: 300, height: 650, dpr: 2.6, touch: true, font: 22 });
  cases.push({ id: 'bigtext-720', width: 554, height: 660, dpr: 2.6, touch: true, font: 22 });
  cases.push({ id: 'duo-320', width: 320, height: 700, dpr: 2, touch: true });
}
const only = process.env.CASES?.split(',');
const results = [];
for (const c of cases.filter((c) => !only || only.includes(c.id))) {
  const ctx = await browser.newContext({ viewport: { width: c.width, height: c.height }, deviceScaleFactor: c.dpr, isMobile: c.touch, hasTouch: c.touch, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: process.env.THEME ?? 'dark', reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addCookies([{ name: 'deck_session', value: cookieValue, url: base }]);
  await ctx.addInitScript((big) => { try { localStorage.setItem('deck.onboarded', '1'); if (big) localStorage.setItem('deck.prefs.v1', JSON.stringify({ fontSize: 'xlarge' })); } catch {} }, !!c.font);
  await ctx.route('**/*', (route) => (new URL(route.request().url()).origin === base ? route.continue() : route.abort()));
  for (const tab of TABS) {
    const page = await ctx.newPage();
    if (c.font) { const s = await ctx.newCDPSession(page); await s.send('Page.enable'); await s.send('Page.setFontSizes', { fontSizes: { standard: c.font, fixed: c.font - 3 } }); }
    const q = tab === 'msg' ? `?hub=msg&session=${me.mainId}` : `?hub=${tab}`;
    await page.goto(`${base}/${q}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(Number(process.env.SETTLE_MS ?? (tab === 'lab' ? 4000 : 1800)));
    await page.evaluate(() => document.fonts.ready);
    // The hub scrolls inside its main pane, so a full-page shot is one screen. Grow the window to the pane's content so
    // the audit and the shot see the whole tab (a tall window, the same width), then restore it for the next tab.
    const tall = process.env.FULL === '0' ? 0 : await page.evaluate(() => {
      const panes = [...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4 && e.clientWidth > innerWidth * 0.5; });
      return Math.max(0, ...panes.map((e) => e.scrollHeight - e.clientHeight));
    });
    if (tall) { await page.setViewportSize({ width: c.width, height: Math.min(c.height + tall, 24000) }); await page.waitForTimeout(400); }
    const r = await page.evaluate(audit);
    const file = path.join(outDir, `${tab}-${c.id}.png`);
    if (process.env.NOSHOT !== '1') await page.screenshot({ path: file });
    if (tall) await page.setViewportSize({ width: c.width, height: c.height });
    const row = { tab, case: c.id, ...r };
    results.push(row);
    console.log(JSON.stringify(row));
    await page.close();
  }
  await ctx.close();
}
await browser.close();
if (process.env.JSON_OUT) await fs.writeFile(process.env.JSON_OUT, JSON.stringify(results, null, 1));
