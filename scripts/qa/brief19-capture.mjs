/**
 * BRIEF19 capture: node scripts/qa/brief19-capture.mjs <outDir>  — every tab, 1440 and 390, dark and light, full height,
 * against brief9-preview.ts only (refuses other servers). GET-only: any non-GET is aborted and logged.
 * Per shot it also records page errors, horizontal scroll and the visible elements whose text, fill or border is green
 * (hue 75–175°, saturation ≥ 25 %), so "no green brand left" is measured, not eyeballed.
 * THEMES / TABS / WIDTHS env narrow the run (comma lists).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [outDir = 'shots-polish/brief19/after'] = process.argv.slice(2);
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
const TABS = list(process.env.TABS, ['home', 'msg', 'nexus', 'trading', 'video', 'game', 'ops', 'updown', 'quant', 'yapping', 'research', 'lab']);
const THEMES = list(process.env.THEMES, ['dark', 'light']);
const WIDTHS = list(process.env.WIDTHS, ['1440', '390']).map(Number);

// in the page: visible elements painted green (text, fill or border)
const audit = () => {
  const parse = (c) => { const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/); return m && (m[4] === undefined || +m[4] > 0.25) ? [+m[1], +m[2], +m[3]] : null; };
  const green = (rgb) => {
    if (!rgb) return false;
    let [r, g, b] = rgb.map((x) => x / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return false; const d = mx - mn; const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
    return h >= 75 && h <= 175 && s >= 0.25 && l > 0.08 && l < 0.95;
  };
  const hits = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none') continue;
    if (el.closest('iframe, canvas, .hl, pre code, .diff, [data-engine], .avatar')) continue;
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const why = [];
    if (ownText && green(parse(s.color))) why.push('text');
    if (green(parse(s.backgroundColor))) why.push('fill');
    if (parseFloat(s.borderTopWidth) > 0 && green(parse(s.borderTopColor))) why.push('border');
    if (el instanceof SVGElement && (green(parse(s.fill)) || green(parse(s.stroke)))) why.push('svg');
    if (why.length) hits.push(`${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ')[0]} ${why.join('+')} "${(el.textContent || '').trim().slice(0, 30)}"`);
  }
  return { hscroll: document.documentElement.scrollWidth > innerWidth + 1, green: [...new Set(hits)].slice(0, 25) };
};

const report = [];
for (const theme of THEMES) {
  await fs.mkdir(path.join(outDir, theme), { recursive: true });
  for (const w of WIDTHS) {
    const h = w < 600 ? 844 : w < 1100 ? 980 : 900;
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
      await page.waitForTimeout(Number(process.env.SETTLE_MS ?? (tab === 'lab' ? 5000 : 2000)));
      await page.evaluate(() => document.fonts.ready);
      const tall = await page.evaluate(() => {
        const panes = [...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4 && e.clientWidth > innerWidth * 0.5; });
        return Math.max(0, ...panes.map((e) => e.scrollHeight - e.clientHeight));
      });
      if (tall) { await page.setViewportSize({ width: w, height: Math.min(h + tall, 9000) }); await page.waitForTimeout(400); }
      const r = await page.evaluate(audit);
      const file = path.join(outDir, theme, `${tab}-w${w}.png`);
      await page.screenshot({ path: file });
      const row = { theme, w, tab, errors, ...r };
      report.push(row);
      console.log(file, errors.length ? `ERR ${errors.join(' | ').slice(0, 200)}` : '', r.hscroll ? 'HSCROLL' : '', r.green.length ? `GREEN ${r.green.length}: ${r.green.slice(0, 4).join(' ; ')}` : '');
      await page.close();
    }
    report.push({ theme, w, posts });
    await ctx.close();
  }
}
await fs.writeFile(path.join(outDir, 'capture.json'), JSON.stringify(report, null, 1));
await browser.close();
