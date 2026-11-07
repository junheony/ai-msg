/** BRIEF_YAPPING capture: node scripts/qa/yapping-capture.mjs <outDir>  — full-page 야핑봇 tab at 1440/980/390, against yapping-preview.ts only. SCHEME=light for the light theme. */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [outDir = 'shots'] = process.argv.slice(2);
const port = Number(process.env.BRIEF9_PORT ?? 9393);
if (port === 9320) throw new Error('never the live hub');
const base = `http://127.0.0.1:${port}`;
const me = await fetch(`${base}/api/me`).then((r) => r.json());
if (me.preview !== 'brief9-read-only') throw new Error('Refusing capture from an unrelated server');
const token = (await fs.readFile(process.env.TOKEN_FILE, 'utf8')).trim();
const cookieValue = createHash('sha256').update(`deck-cookie:${token}`).digest('hex');
const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const browser = await chromium.launch({ headless: true, executablePath: path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell') });
await fs.mkdir(outDir, { recursive: true });
const suffix = process.env.SUFFIX ?? '';
for (const width of (process.env.WIDTHS ?? '1440,980,390').split(',').map(Number)) {
  const mobile = width < 720;
  const ctx = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: process.env.SCHEME ?? 'dark', reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addCookies([{ name: 'deck_session', value: cookieValue, url: base }]);
  await ctx.addInitScript(() => { try { localStorage.setItem('deck.onboarded', '1'); } catch {} });
  await ctx.route('**/*', (route) => (new URL(route.request().url()).origin === base ? route.continue() : route.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/?hub=yapping`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="yapping-home"]', { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.fonts.ready);
  // Layout checks: no page-wide horizontal scroll, no Korean text stacked one glyph per line.
  const audit = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="yapping-home"]');
    const stacked = [...root.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1)).filter((e) => { const r = e.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(e).lineHeight) || 16; return r.width > 0 && r.height > lh * 2.2 && r.width < lh * 2.5; }).map((e) => e.textContent.trim().slice(0, 20));
    const wide = [...root.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('[style*="overflow"]')).map((e) => e.className).slice(0, 5);
    return { pageOverflow: document.documentElement.scrollWidth > innerWidth, stacked, wide };
  });
  // The hub scrolls an inner sheet, not the document: grow the viewport to the sheet's full height for one tall shot.
  const extra = await page.evaluate(() => { let e = document.querySelector('[data-testid="yapping-home"]'); while (e && e !== document.body) { const o = getComputedStyle(e).overflowY; if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e.scrollHeight - e.clientHeight; e = e.parentElement; } return 0; });
  if (extra > 0) { await page.setViewportSize({ width, height: Math.min(9000, (mobile ? 844 : 900) + extra) }); await page.waitForTimeout(600); }
  const file = path.join(outDir, `yapping${suffix}-w${width}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log(file, JSON.stringify(audit), errors.length ? `errors: ${errors.join(' | ').slice(0, 300)}` : '');
  await ctx.close();
}
await browser.close();
