/**
 * Capture the factory staging preview (views plan + 공장 막힌 작업 + 참고 트렌드) at 1440 and 390, dark
 * → factory-w1440.png / factory-w390.png. Only talks to the preview (x-preview: factory-staging); every non-GET is aborted.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [outDir = '/tmp/ai-msg-factory-shots'] = process.argv.slice(2);
const base = `http://127.0.0.1:${Number(process.env.FB_PORT ?? 9457)}`;
const head = await fetch(base + '/');
if (head.headers.get('x-preview') !== 'factory-staging') throw new Error('Refusing capture from an unrelated server');

const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const browser = await chromium.launch({ headless: true, executablePath: path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell') });
await fs.mkdir(outDir, { recursive: true });

const out = [];
for (const width of [1440, 390]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
  const errors = [], blocked = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
  await page.route('**/*', (r) => (r.request().method() === 'GET' ? r.continue() : (blocked.push(`${r.request().method()} ${r.request().url()}`), r.abort())));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  const sec = page.locator('[data-testid="sf-factory"]');
  await sec.waitFor({ state: 'visible', timeout: 10000 });
  const box = await sec.boundingBox();
  const tr = await page.locator('[data-testid="sf-trend-refs"]').boundingBox().catch(() => null);
  const bottom = tr ? tr.y + tr.height : box.y + box.height;
  await page.setViewportSize({ width, height: Math.ceil(bottom + 40) });
  const file = path.join(outDir, `factory-w${width}.png`);
  await page.screenshot({ path: file, clip: { x: 0, y: Math.max(0, box.y - 16), width, height: Math.ceil(bottom - box.y + 32) } });
  // no horizontal page scroll; no element inside the panel narrower than two characters wrapping into a column
  const hscroll = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  const columns = await page.evaluate(() => [...document.querySelectorAll('[data-testid="sf-factory"] *, [data-testid="sf-trend-refs"] *')]
    .filter((el) => el.childElementCount === 0 && (el.textContent ?? '').trim().length > 3)
    .filter((el) => { const r = el.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(el).lineHeight) || 16; return r.width > 0 && r.width < 30 && r.height > lh * 2.5; })
    .map((el) => (el.textContent ?? '').trim().slice(0, 20)));
  out.push({ file, width, errors, blocked, hscroll, columns });
  await page.close();
}
console.log(JSON.stringify(out, null, 2));
await browser.close();
