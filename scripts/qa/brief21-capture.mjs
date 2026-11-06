/**
 * BRIEF21 capture: node scripts/qa/brief21-capture.mjs <outDir>  — 개요 (and any TABS) at WIDTHS × THEMES, against the
 * read-only brief9-preview.ts only (refuses other servers). GET-only to /api/hub/: any other method is aborted and logged.
 * Two files per shot: `<tab>-w<W>.png` (the whole page) and `<tab>-w<W>-fold.png` (what the first screen shows).
 * Per shot it also records page errors, horizontal scroll, "stacked" text (a visible text box narrower than two Hangul
 * glyphs that wraps onto 3+ lines — the 980px failure) and developer strings on the 개요 (paths, unit/service names, JSON).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [outDir = 'shots-polish/brief21/after'] = process.argv.slice(2);
const port = Number(process.env.BRIEF9_PORT ?? 9391);
const base = `http://127.0.0.1:${port}`;
const me = await fetch(`${base}/api/me`).then((r) => r.json());
if (me.preview !== 'brief9-read-only') throw new Error('Refusing capture from an unrelated server');
const token = (await fs.readFile(process.env.TOKEN_FILE, 'utf8')).trim();
const cookieValue = createHash('sha256').update(`deck-cookie:${token}`).digest('hex');
const NOW = Date.parse(process.env.CLOCK ?? '2026-11-01T11:00:00Z');

const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const browser = await chromium.launch({ headless: true, executablePath: path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell') });

const list = (v, d) => (v ? v.split(',') : d);
const TABS = list(process.env.TABS, ['home']);
const THEMES = list(process.env.THEMES, ['dark']);
const WIDTHS = list(process.env.WIDTHS, ['390', '980', '1440']).map(Number);

const audit = () => {
  const stacked = [];
  const dev = [];
  const DEV = /(?:~\/|\/home\/|\.service\b|\.timer\b|\.json\b|\{"|\b[a-z]+_[a-z_]+\b|\bexit-code\b|\b[a-z][a-z0-9]*(?:-[a-z0-9]+){1,}\b)/;
  const root = document.querySelector('[data-testid="hub-overview"]');
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none') continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join('');
    if (!own) continue;
    const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.4;
    if (/[가-힣]/.test(own) && own.length >= 4 && r.width < parseFloat(s.fontSize) * 2.6 && r.height > lh * 2.5) stacked.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} ${Math.round(r.width)}px "${own.slice(0, 20)}"`);
    if (root && root.contains(el) && !el.closest('details:not([open])') && DEV.test(own)) dev.push(`"${own.slice(0, 60)}"`);
  }
  return { hscroll: document.documentElement.scrollWidth > innerWidth + 1, stacked: [...new Set(stacked)].slice(0, 20), dev: [...new Set(dev)].slice(0, 30) };
};

const report = [];
for (const theme of THEMES) {
  await fs.mkdir(path.join(outDir, theme), { recursive: true });
  for (const w of WIDTHS) {
    const h = w < 600 ? 844 : w < 1100 ? 760 : 900;
    const mobile = w < 600;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await ctx.addCookies([{ name: 'deck_session', value: cookieValue, url: base }]);
    await ctx.addInitScript(() => { try { localStorage.setItem('deck.onboarded', '1'); } catch {} });
    const posts = [];
    await ctx.route('**/*', (route) => {
      const req = route.request();
      if (new URL(req.url()).origin !== base) return route.abort();
      if (req.method() !== 'GET' && req.url().includes('/api/hub/')) { posts.push(req.url()); return route.abort(); }
      return route.continue();
    });
    for (const tab of TABS) {
      const page = await ctx.newPage();
      await page.clock.setFixedTime(NOW);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${base}/${tab === 'msg' ? `?hub=msg&session=${me.mainId}` : `?hub=${tab}`}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(Number(process.env.SETTLE_MS ?? 2200));
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(outDir, theme, `${tab}-w${w}-fold.png`) });
      const tall = await page.evaluate(() => {
        const panes = [...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4 && e.clientWidth > innerWidth * 0.5; });
        return Math.max(0, ...panes.map((e) => e.scrollHeight - e.clientHeight));
      });
      if (tall) { await page.setViewportSize({ width: w, height: Math.min(h + tall, 9000) }); await page.waitForTimeout(400); }
      const r = await page.evaluate(audit);
      const file = path.join(outDir, theme, `${tab}-w${w}.png`);
      await page.screenshot({ path: file });
      await page.setViewportSize({ width: w, height: h });
      report.push({ theme, w, tab, errors, ...r });
      console.log(file, errors.length ? `ERR ${errors.join(' | ').slice(0, 200)}` : '', r.hscroll ? 'HSCROLL' : '', r.stacked.length ? `STACKED ${r.stacked.length}: ${r.stacked.slice(0, 3).join(' ; ')}` : '', r.dev.length ? `DEV ${r.dev.length}: ${r.dev.slice(0, 6).join(' ; ')}` : '');
      await page.close();
    }
    report.push({ theme, w, posts });
    await ctx.close();
  }
}
await fs.writeFile(path.join(outDir, 'capture.json'), JSON.stringify(report, null, 1));
await browser.close();
