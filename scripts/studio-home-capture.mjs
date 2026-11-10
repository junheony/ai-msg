/**
 * Shorts 공장 home capture: full-page 1440 and 390 shots of /?hub=video from a studio-home preview, plus an overlap /
 * overflow check over the real data. STUDIO_PORT (94xx), STUDIO_TAG (before|after), STUDIO_OUT (folder).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const port = Number(process.env.STUDIO_PORT ?? 9431);
if (!Number.isInteger(port) || port < 9400 || port > 9499) throw new Error('STUDIO_PORT must be in 9400–9499');
const tag = process.env.STUDIO_TAG ?? 'after';
if (!/^[a-z0-9-]+$/.test(tag)) throw new Error('STUDIO_TAG: lowercase letters, digits, dashes');
const out = path.resolve(process.env.STUDIO_OUT ?? 'shots');
const base = `http://127.0.0.1:${port}`;
const marker = await fetch(`${base}/api/me`).then((r) => r.json());
if (marker.preview !== 'studio-home-live-read-only') throw new Error('Refusing capture from an unrelated server');
let playwrightPath = process.env.STUDIO_PLAYWRIGHT;
if (!playwrightPath) { try { playwrightPath = require.resolve('playwright'); } catch { playwrightPath = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(playwrightPath)).href);
await fs.mkdir(out, { recursive: true });
let executablePath = process.env.STUDIO_CHROMIUM;
if (!executablePath) {
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(os.homedir(), '.cache/ms-playwright');
  const builds = (await fs.readdir(cache).catch(() => [])).filter((n) => /^chromium(?:_headless_shell)?-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]) || Number(b.includes('headless')) - Number(a.includes('headless')));
  for (const b of builds) {
    const c = path.join(cache, b, b.includes('headless') ? 'chrome-headless-shell-linux64/chrome-headless-shell' : 'chrome-linux64/chrome');
    if (await fs.access(c).then(() => true, () => false)) { executablePath = c; break; }
  }
}
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
const results = [];
try {
  for (const [size, viewport] of [['1440', { width: 1440, height: 1000 }], ['390', { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', colorScheme: 'dark', isMobile: size === '390', hasTouch: size === '390', serviceWorkers: 'block' });
    await context.addInitScript(() => { try { localStorage.setItem('deck.hubVideoProject.v2', JSON.stringify('factory')); } catch {} });
    const page = await context.newPage();
    const errors = [], consoleErrors = [], blocked = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    await context.route('**/*', (route) => {
      const r = route.request();
      const u = new URL(r.url());
      // thumbnails come from i.ytimg.com; everything else stays on the preview
      if (u.origin === base && r.method() === 'GET') return route.continue();
      if (u.hostname === 'i.ytimg.com' && r.method() === 'GET') return route.continue();
      blocked.push(`${r.method()} ${r.url()}`); return route.abort();
    });
    await page.goto(`${base}/?hub=video`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const root = page.locator('[data-testid="sf-root"]');
    await root.waitFor({ state: 'visible', timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500); // thumbnails
    // The shell is a fixed-position app whose .hub-main scrolls: a full-page shot would stop at the viewport. Grow the
    // viewport to the home's full height instead, so one shot shows the whole scroll.
    const fit = async () => {
      for (let i = 0; i < 3; i++) {
        const want = await page.evaluate(() => { const m = document.querySelector('.hub-main'); return m.scrollHeight + (innerHeight - m.clientHeight) + 8; });
        if (Math.abs(want - page.viewportSize().height) < 4) break;
        await page.setViewportSize({ width: viewport.width, height: Math.min(16_000, want) });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      }
    };
    await fit();
    const audit = async () => page.evaluate(() => {
      const root = document.querySelector('[data-testid="sf-root"]');
      const sel = (el) => { const id = el.getAttribute('data-testid'); return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`; };
      const overflowing = [];
      for (const el of root.querySelectorAll('*')) {
        if (!(el instanceof HTMLElement)) continue;
        const cs = getComputedStyle(el);
        if (el.clientWidth === 0 || el.closest('details:not([open])') && el.tagName !== 'SUMMARY' && !el.closest('summary')) continue;
        if (el.scrollWidth > el.clientWidth + 1 && !/auto|scroll|hidden/.test(cs.overflowX)) overflowing.push({ el: sel(el), text: (el.textContent ?? '').trim().slice(0, 60), scroll: el.scrollWidth, client: el.clientWidth });
      }
      const text = root.innerText;
      return {
        overflowing: overflowing.slice(0, 40),
        doc: { viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth, height: innerHeight, mainScroll: document.querySelector('.hub-main').scrollHeight, mainClient: document.querySelector('.hub-main').clientHeight },
        order: Array.from(root.children).map((c) => c.getAttribute('data-testid')),
        forbidden: /creditscend|한강/.test(document.body.innerHTML),
        goalN: root.querySelector('[data-testid="sf-goal-n"]')?.textContent ?? null,
        channels: root.querySelectorAll('tr[data-testid^="sf-ch-"]').length,
        accounts: Array.from(root.querySelectorAll('tr.sf-acct .sf-acct-mail')).map((e) => e.textContent),
        owner: root.querySelector('[data-testid="sf-owner-queue"] summary')?.textContent ?? null,
        textLen: text.length,
      };
    });
    const closedFacts = await audit();
    await page.screenshot({ path: path.join(out, `${tag}-${size}.png`) });
    // the folded sections opened, so the review sees every row the home can show
    const openCount = await page.evaluate(() => { const d = Array.from(document.querySelectorAll('[data-testid="sf-root"] details')); d.forEach((x) => { x.open = true; }); return d.length; });
    let openFacts = null;
    if (openCount) {
      await fit();
      openFacts = await audit();
      await page.screenshot({ path: path.join(out, `${tag}-${size}-open.png`) });
    }
    results.push({ size, viewport, errors, consoleErrors, blocked, closed: closedFacts, open: openFacts, openCount });
    await context.close();
  }
} finally { await browser.close(); }
await fs.writeFile(path.join(out, `${tag}-facts.json`), JSON.stringify({ capturedAt: new Date().toISOString(), base, ui: marker.ui, results }, null, 2) + '\n');
console.log(JSON.stringify(results.map((r) => ({ size: r.size, errors: r.errors.length, consoleErrors: r.consoleErrors.length, blocked: r.blocked.length, forbidden: r.closed.forbidden, doc: r.closed.doc, overflowing: r.closed.overflowing.length, overflowingOpen: r.open?.overflowing.length ?? null, goalN: r.closed.goalN, channels: r.closed.channels, owner: r.closed.owner })), null, 2));
