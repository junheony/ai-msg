/**
 * BRIEF_CROSSPOST capture: node scripts/qa/crosspost-capture.mjs [outDir]  — the 크로스포스팅 할 일 section at 1440 and 390, dark,
 * against crosspost-preview.mjs only (refuses other servers). Any non-GET request is aborted and logged. Per shot it records page
 * errors, horizontal scroll, and text boxes squeezed into a vertical stack (taller than wide with ≥ 3 lines of 1–2 glyphs each).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [outDir = '/tmp/ai-msg-crosspost-shots'] = process.argv.slice(2);
const base = `http://127.0.0.1:${Number(process.env.XP_PORT ?? 9455)}`;
const head = await fetch(base + '/');
if (head.headers.get('x-preview') !== 'crosspost') throw new Error('Refusing capture from an unrelated server');

const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const browser = await chromium.launch({ headless: true, executablePath: path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell') });
await fs.mkdir(outDir, { recursive: true });

const audit = () => {
  const stacked = [];
  for (const el of document.querySelectorAll('[data-testid="sf-crosspost"] *, [data-testid="sf-blockers"] *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length >= 3)) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.4;
    const lines = Math.round(r.height / lh);
    if (lines >= 3 && r.width < parseFloat(getComputedStyle(el).fontSize) * 2.6) stacked.push(`${el.tagName.toLowerCase()}.${el.className} "${el.textContent.trim().slice(0, 20)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  return { hscroll: document.documentElement.scrollWidth > innerWidth + 1, scrollWidth: document.documentElement.scrollWidth, stacked };
};

const report = [];
for (const width of [1440, 390]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: width === 390 ? 2 : 1, colorScheme: 'dark' });
  const errors = [], blocked = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
  await page.route('**/*', (r) => (r.request().method() === 'GET' ? r.continue() : (blocked.push(`${r.request().method()} ${r.request().url()}`), r.abort())));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('[data-testid="sf-blockers"]').evaluate((d) => { d.open = true; }).catch(() => undefined);
  await page.waitForTimeout(400);
  const a = await page.evaluate(audit);
  const file = path.join(outDir, `crosspost-w${width}-dark.png`);
  const sec = page.locator('[data-testid="sf-crosspost"]');
  const box = await sec.boundingBox();
  const other = await page.locator('[data-testid="sf-blockers"]').boundingBox();
  const bottom = other ? other.y + other.height : box.y + box.height;
  await page.setViewportSize({ width, height: Math.ceil(bottom + 40) });
  await page.screenshot({ path: file, clip: { x: 0, y: Math.max(0, box.y - 16), width, height: Math.ceil(bottom - box.y + 32) } });
  report.push({ width, file, ...a, errors, blocked });
  await page.close();
}
await browser.close();
console.log(JSON.stringify(report, null, 2));
