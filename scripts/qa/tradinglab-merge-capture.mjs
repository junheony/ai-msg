/** Shots of the merged Trading room against tradinglab-merge-preview.ts only (예시 fixtures). Usage: node scripts/qa/tradinglab-merge-capture.mjs <state-file> <out-dir> */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [stateFile, outDir = 'shots'] = process.argv.slice(2);
const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
if (!state.example || state.server !== 'http://127.0.0.1:9387') throw new Error('Refusing capture from an unrelated server');
const token = (await fs.readFile(state.tokenFile, 'utf8')).trim();
const cookieValue = createHash('sha256').update(`deck-cookie:${token}`).digest('hex');
const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const names = await fs.readdir(cache);
const shell = names.filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))[0];
const full = names.filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))[0];
const executablePath = shell ? path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell') : path.join(cache, full, 'chrome-linux/chrome');
const browser = await chromium.launch({ headless: true, executablePath });
await fs.mkdir(outDir, { recursive: true });
const SHOTS = [
  ['trading-summary', '/?hub=trading'],
  ['trading-summary-ledger', '/?hub=trading#hub-lab'],
  ['trading-lab-oi', '/?hub=trading#lab=oi'],
  ['trading-lab-coach', '/?hub=trading#lab=coach'],
  ['standalone-lab-coach', '/lab/coach'],
];
const SIZES = [['desktop-1440', 1440, 900, false], ['mobile-390', 390, 844, true]];
const posts = [];
for (const [sizeName, w, h, mobile] of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: 'dark', reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addCookies([{ name: 'deck_session', value: cookieValue, url: state.server }]);
  await ctx.route('**/*', (route, req) => { if (req.method() !== 'GET' && !req.url().endsWith('/api/diag')) { posts.push(`${req.method()} ${req.url()}`); return route.abort(); } return route.continue(); });
  for (const [name, url] of SHOTS) {
    const page = await ctx.newPage();
    await page.goto(`${state.server}${url}`, { waitUntil: 'load' });
    if (url.startsWith('/lab/')) {
      // the gateway page outside the frame: no skin, its own bar and title (through the relay; the real one at :8792 is not touched)
      await page.waitForSelector('.top .bar nav.tabs', { timeout: 15000 });
      const bare = await page.evaluate(() => ({ skin: !!document.getElementById('msg-hub-skin'), barVisible: getComputedStyle(document.querySelector('.top .bar')).display !== 'none', navLinks: document.querySelectorAll('.top .bar nav.tabs a').length, h1: document.querySelector('.head h1')?.textContent ?? null, h1Visible: (document.querySelector('.head h1')?.getBoundingClientRect().width ?? 0) > 10 }));
      await page.screenshot({ path: path.join(outDir, `${name}-${sizeName}.png`) });
      console.log(JSON.stringify({ shot: `${name}-${sizeName}`, ...bare }));
      await page.close();
      continue;
    }
    await page.waitForSelector('[data-testid="hub-mode-trading"]', { timeout: 15000 });
    await page.waitForTimeout(1800);
    // the 원장 · 연구 증빙 shot: the page scrolls inside the hub's main area, so the anchor is brought into view here
    if (url.endsWith('#hub-lab')) { await page.evaluate(() => document.getElementById('hub-lab')?.scrollIntoView({ block: 'start' })); await page.waitForTimeout(300); }
    const info = await page.evaluate(() => ({ hash: location.hash, rail: [...document.querySelectorAll('[data-testid="hub-rail"] .rail-btn')].map((b) => b.dataset.mode), tabs: [...document.querySelectorAll('[data-testid="hub-trading-tabs"] a')].map((a) => `${a.textContent}${a.getAttribute('aria-current') ? '*' : ''}`), tabsOverflow: (() => { const n = document.querySelector('[data-testid="hub-trading-tabs"]'); return n ? n.scrollWidth > n.clientWidth + 1 : null; })(), tabsRows: (() => { const tops = new Set([...document.querySelectorAll('[data-testid="hub-trading-tabs"] a')].map((a) => Math.round(a.getBoundingClientRect().top))); return tops.size; })(), tabsAllInView: [...document.querySelectorAll('[data-testid="hub-trading-tabs"] a')].every((a) => { const r = a.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5; }), ledgerHeadings: [...document.querySelectorAll('[data-testid="hub-ledger"] .sec-title, [data-testid="hub-ledger"] h2')].map((e) => e.textContent), ledgerParts: [...document.querySelectorAll('[data-testid="hub-ledger"] .tr-part')].map((e) => e.dataset.source), labView: document.querySelector('[data-testid="trading-lab-view"]')?.dataset.seg ?? null, frame: !!document.querySelector('[data-testid="trading-lab-view"] iframe'), frameChrome: (() => { try { const d = document.querySelector('[data-testid="trading-lab-view"] iframe')?.contentDocument; if (!d) return null; const bar = d.querySelector('.top .bar'); const h1 = d.querySelector('.head h1'); return { skin: !!d.getElementById('msg-hub-skin'), barDisplay: bar ? d.defaultView.getComputedStyle(bar).display : null, navLinks: d.querySelectorAll('.top .bar nav.tabs a').length, h1: h1?.textContent ?? null, h1Width: h1 ? Math.round(h1.getBoundingClientRect().width) : null, tape: !!d.querySelector('.tape') }; } catch { return 'unreadable'; } })(), firstBlocks: [...document.querySelector('[data-testid="hub-mode-trading"]').children].slice(0, 3).map((e) => e.dataset.testid ?? e.tagName.toLowerCase()) }));
    await page.screenshot({ path: path.join(outDir, `${name}-${sizeName}.png`) });
    if (name === 'trading-summary') await page.screenshot({ path: path.join(outDir, `${name}-${sizeName}-full.png`), fullPage: true });
    console.log(JSON.stringify({ shot: `${name}-${sizeName}`, ...info }));
    await page.close();
  }
  await ctx.close();
}
await browser.close();
if (posts.length) { console.error('non-GET requests seen:', posts); process.exit(1); }
console.log('done');
