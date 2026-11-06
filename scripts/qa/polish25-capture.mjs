/**
 * BRIEF25: rotation / width audit + screenshots + mobile perf, against the read-only yapping-preview.ts (brief9 host) only.
 *   node scripts/qa/polish25-capture.mjs <outDir> [shots|perf|all]
 * shots: every tab (개요·NEXUS·터미널·야핑) at each viewport — page-wide horizontal overflow, elements past the right edge,
 *   Korean stacked one glyph per line — then rotation without reload (portrait → landscape and back) on the same page.
 * perf: a 390×844 phone, 4× CPU: cold load of 개요, then NEXUS, 터미널, 야핑, a rotation and back. Records CLS, long tasks
 *   (count, total, total blocking over 50 ms), JS bytes over the wire and time to each tab's first paint of content.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [outDir = 'shots-polish25/run', what = 'all'] = process.argv.slice(2);
const port = Number(process.env.BRIEF9_PORT ?? 9394);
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

const TABS = { home: '[data-testid="hub-lead"]', nexus: '[data-testid="nx-market"]', msg: '.composer, textarea', yapping: '[data-testid="yapping-home"]' };
const urlOf = (tab) => `${base}/${tab === 'msg' ? `?hub=msg&session=${me.mainId ?? 'qa-brief9-terminal'}` : `?hub=${tab}`}`;
const SIZES = (process.env.SIZES ?? '360x780,390x844,720x1024,1024x720,980x700,1180x820,1440x900').split(',').map((s) => s.split('x').map(Number));
const THEMES = (process.env.THEMES ?? 'dark').split(',');

const audit = () => {
  const vw = document.documentElement.clientWidth;
  const clipped = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return p.getBoundingClientRect().right <= vw + 1; } return false; };
  // On screen only: sr-only boxes (≤1px), off-canvas drawers (wholly outside the viewport) and SVG innards are not a layout break.
  const all = [...document.querySelectorAll('body *')].filter((e) => { if (e.closest('svg') && e.tagName.toLowerCase() !== 'svg') return false; const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.left < vw - 1 && r.right > 1 && getComputedStyle(e).visibility !== 'hidden'; });
  const name = (e) => `${e.tagName.toLowerCase()}.${(e.getAttribute('class') ?? '').split(' ')[0]}@${Math.round(e.getBoundingClientRect().right)}`;
  const past = all.filter((e) => e.getBoundingClientRect().right > vw + 1 && !clipped(e)).map(name);
  const stacked = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2)).filter((e) => { const r = e.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(e).lineHeight) || 16; return r.height > lh * 2.4 && r.width < lh * 1.6; }).map((e) => e.textContent.trim().slice(0, 16));
  // Text cut by its own box: ellipsis is fine, a hard cut (overflow hidden, no ellipsis, content wider) is not.
  const cut = all.filter((e) => { const s = getComputedStyle(e); return s.overflowX === 'hidden' && s.position !== 'absolute' && s.textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 2 && e.children.length === 0 && e.textContent.trim().length > 0; }).map((e) => e.textContent.trim().slice(0, 16));
  const nav = document.querySelector('.hub-rail, .hub-tabbar, nav[aria-label]');
  return { vw, vh: innerHeight, docOverflow: document.documentElement.scrollWidth > vw + 1, past: [...new Set(past)].slice(0, 8), stacked: stacked.slice(0, 6), cut: [...new Set(cut)].slice(0, 6), nav: nav ? nav.className.split(' ')[0] : null };
};

const newCtx = async (w, h, theme, extra = {}) => {
  const mobile = Math.min(w, h) < 720 || w < 1024 && h > w;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block', ...extra });
  await ctx.addCookies([{ name: 'deck_session', value: cookieValue, url: base }]);
  await ctx.addInitScript(() => { try { localStorage.setItem('deck.onboarded', '1'); } catch {} });
  return ctx;
};
const open = async (page, tab) => {
  await page.goto(urlOf(tab), { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(TABS[tab], { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(900);
  await page.evaluate(() => document.fonts.ready);
};

const report = { shots: {}, rotate: {}, perf: null };
if (what !== 'perf') {
  for (const theme of THEMES) for (const [w, h] of SIZES) {
    const ctx = await newCtx(w, h, theme);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const tab of (process.env.TABS ?? 'home,nexus,msg,yapping').split(',')) {
      await open(page, tab);
      const a = await page.evaluate(audit);
      const file = path.join(outDir, `${theme}-${tab}-${w}x${h}.png`);
      await page.screenshot({ path: file });
      report.shots[`${theme}-${tab}-${w}x${h}`] = { ...a, errors: errors.splice(0) };
    }
    await ctx.close();
  }
    // NEXUS whole sheet at the owner's portrait width (the hub scrolls an inner sheet: grow the viewport to it).
  for (const [w, h] of [[720, 1024], [390, 844]]) {
    const ctx = await newCtx(w, h, THEMES[0]);
    const page = await ctx.newPage();
    await open(page, 'nexus');
    const extra = await page.evaluate(() => { let e = document.querySelector('[data-testid="nx-market"]'); while (e && e !== document.body) { const o = getComputedStyle(e).overflowY; if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e.scrollHeight - e.clientHeight; e = e.parentElement; } return 0; });
    if (extra > 0) { await page.setViewportSize({ width: w, height: Math.min(12000, h + extra) }); await page.waitForTimeout(600); }
    await page.screenshot({ path: path.join(outDir, `nexus-full-${w}.png`) });
    await ctx.close();
  }
  // Rotation on one live page, no reload: a duo / foldable turned sideways and back.
  for (const [w, h, tab] of [[720, 1024, 'nexus'], [390, 844, 'home'], [720, 1024, 'msg'], [1024, 720, 'yapping'], [844, 390, 'msg']]) {
    const theme = THEMES[0];
    const ctx = await newCtx(w, h, theme);
    const page = await ctx.newPage();
    await open(page, tab);
    const key = `${tab}-${w}x${h}`;
    report.rotate[key] = { before: await page.evaluate(audit) };
    await page.screenshot({ path: path.join(outDir, `rotate-${key}-a.png`) });
    await page.setViewportSize({ width: h, height: w });
    await page.waitForTimeout(700);
    report.rotate[key].turned = await page.evaluate(audit);
    await page.screenshot({ path: path.join(outDir, `rotate-${key}-b.png`) });
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(700);
    report.rotate[key].back = await page.evaluate(audit);
    await page.screenshot({ path: path.join(outDir, `rotate-${key}-c.png`) });
    await ctx.close();
  }
}

if (what !== 'shots') {
  const RUNS = Number(process.env.RUNS ?? 3);
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const ctx = await newCtx(390, 844, 'dark', { reducedMotion: 'no-preference' });
    await ctx.addInitScript(() => {
      window.__perf = { cls: 0, lt: [], marks: {} };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.lt.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true });
    });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let js = 0, css = 0; const types = new Map();
    cdp.on('Network.responseReceived', (e) => types.set(e.requestId, e.type));
    cdp.on('Network.loadingFinished', (e) => { const t = types.get(e.requestId); if (t === 'Script') js += e.encodedDataLength; if (t === 'Stylesheet') css += e.encodedDataLength; });
    const t0 = Date.now();
    await page.goto(urlOf('home'), { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(TABS.home, { timeout: 60000 });
    const lead = await page.evaluate(() => Math.round(performance.now()));
    await page.waitForTimeout(2500);
    const loadCls = await page.evaluate(() => window.__perf.cls);
    const switches = {};
    // In-app switching (no reload): click the rail / tab bar link for each mode, as a person would.
    for (const tab of ['nexus', 'msg', 'yapping', 'home']) {
      const s = Date.now();
      const ok = await page.evaluate((t) => { const a = [...document.querySelectorAll('a[href], button')].find((e) => (e.getAttribute('href') ?? '').includes(`hub=${t}`) || e.dataset?.mode === t); if (a) { a.click(); return true; } location.hash = ''; return false; }, tab);
      if (!ok) await page.goto(urlOf(tab), { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(TABS[tab], { timeout: 60000 }).catch(() => {});
      switches[tab] = Date.now() - s;
      await page.waitForTimeout(1200);
    }
    await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(800);
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(800);
    const p = await page.evaluate(() => ({ cls: window.__perf.cls, lt: window.__perf.lt, nodes: document.querySelectorAll('*').length }));
    runs.push({ firstOverviewMs: lead, loadCls: +loadCls.toFixed(4), totalCls: +p.cls.toFixed(4), longTasks: p.lt.length, longTaskMs: p.lt.reduce((a, b) => a + b, 0), tbtMs: p.lt.reduce((a, b) => a + Math.max(0, b - 50), 0), jsKB: Math.round(js / 1024), cssKB: Math.round(css / 1024), domNodes: p.nodes, switchMs: switches, wallMs: Date.now() - t0 });
    await ctx.close();
  }
  const med = (k) => { const s = runs.map((r) => r[k]).sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  report.perf = { cpu: 4, viewport: '390x844', runs: RUNS, median: Object.fromEntries(['firstOverviewMs', 'loadCls', 'totalCls', 'longTasks', 'longTaskMs', 'tbtMs', 'jsKB', 'cssKB', 'domNodes'].map((k) => [k, med(k)])), raw: runs };
  console.log(JSON.stringify(report.perf.median));
}
await fs.writeFile(path.join(outDir, `report-${what}.json`), JSON.stringify(report, null, 1));
const bad = Object.entries({ ...report.shots, ...Object.fromEntries(Object.entries(report.rotate).flatMap(([k, v]) => Object.entries(v).map(([s, a]) => [`rotate:${k}:${s}`, a]))) }).filter(([, a]) => a.docOverflow || a.past?.length || a.stacked?.length || a.cut?.length || a.errors?.length);
for (const [k, a] of bad) console.log('ISSUE', k, JSON.stringify({ o: a.docOverflow, past: a.past, stacked: a.stacked, cut: a.cut, err: a.errors }));
console.log('issues', bad.length, 'of', Object.keys(report.shots).length + Object.keys(report.rotate).length * 3);
await browser.close();
