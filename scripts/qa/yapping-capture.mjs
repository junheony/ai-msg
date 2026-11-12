/** BRIEF_YAPPING capture: node scripts/qa/yapping-capture.mjs <outDir>  — full-page SNS 성과 tab at 1440/980/390, against yapping-preview.ts only. SCHEME=light for the light theme.
 *  Hides fixed/sticky headers before every cut, opens the 기록 연결 상태 panel, and exits 1 unless both a 1440 and a 390 cut were taken and verified (PNG size, no fixed header left, no overflow). */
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
const widths = (process.env.WIDTHS ?? '1440,980,390').split(',').map(Number);
for (const need of [1440, 390]) if (!widths.includes(need)) throw new Error(`WIDTHS must include ${need}: both 1440 and 390 cuts are verified`);
const problems = [];
const verified = new Set();
const pngSize = async (f) => { const b = await fs.readFile(f); return b.toString('ascii', 1, 4) === 'PNG' ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null; };
for (const width of widths) {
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
  // Fixed/sticky chrome (the page header) overlaps element and tall captures: hide it, then prove none is left.
  await page.addStyleTag({ content: '.ph, header { position: static !important; backdrop-filter: none !important; }' });
  const fixedLeft = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => { const p = getComputedStyle(e).position; const r = e.getBoundingClientRect(); return (p === 'fixed' || p === 'sticky') && r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && r.height < innerHeight / 2 && r.top <= 1; }).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 30)}`));
  await page.evaluate(() => { const d = document.querySelector('[data-testid="yapping-home"] details.yp-sources'); if (d) d.open = true; });
  const cuts = [['', 'fullPage'], ['-viewport', 'viewport']];
  for (const [kind, mode] of cuts) {
    const file = path.join(outDir, `yapping${suffix}-w${width}${kind}.png`);
    if (mode === 'viewport') { await page.setViewportSize({ width, height: mobile ? 844 : 900 }); await page.evaluate(() => { document.querySelector('[data-testid="yapping-home"] details.yp-sources')?.scrollIntoView({ block: 'center' }); }); await page.waitForTimeout(300); }
    await page.screenshot({ path: file, fullPage: mode === 'fullPage' });
    const size = await pngSize(file);
    const dsf = mobile ? 2 : 1;
    const bad = [];
    if (!size) bad.push('not a PNG');
    else { if (size.w !== width * dsf) bad.push(`width ${size.w} != ${width * dsf}`); if (mode === 'viewport' && size.h !== (mobile ? 844 : 900) * dsf) bad.push(`height ${size.h} != viewport`); }
    if (fixedLeft.length) bad.push(`fixed header still visible: ${fixedLeft.join(',')}`);
    if (audit.pageOverflow) bad.push('page-wide horizontal overflow');
    if (audit.stacked.length) bad.push(`stacked text: ${audit.stacked.join(',')}`);
    if (errors.length) bad.push(`page errors: ${errors.join(' | ').slice(0, 200)}`);
    if (bad.length) problems.push(`${path.basename(file)}: ${bad.join('; ')}`); else verified.add(`${width}${kind}`);
    console.log(file, size ? `${size.w}x${size.h}` : '?', bad.length ? `FAIL ${bad.join('; ')}` : 'ok', JSON.stringify(audit));
  }
  await ctx.close();
}
await browser.close();
for (const need of ['1440', '1440-viewport', '390', '390-viewport']) if (!verified.has(need)) problems.push(`missing verified cut: ${need}`);
if (problems.length) { console.error(`capture verification FAILED:\n${problems.join('\n')}`); process.exit(1); }
console.log('capture verification ok: 1440 + 390 cuts');
