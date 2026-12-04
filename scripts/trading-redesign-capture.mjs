/**
 * 타점 개편 before/after 캡처. 미리보기 서버(vite.trading-preview.config.ts)를 읽기만 한다.
 *   node scripts/trading-redesign-capture.mjs <base url> <out dir> <prefix>
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [base, out, prefix] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:51\d{3}\/?$/.test(base ?? '')) throw new Error('base must be the loopback preview');
await fs.mkdir(out, { recursive: true });
const pw = process.env.OTA_PLAYWRIGHT ?? '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(pw).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const shell = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1);
const browser = await chromium.launch({ executablePath: path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell') });
const url = (hash) => `${base.replace(/\/$/, '')}/trading-preview/index.html${hash}`;
// [width, height, name, hash, mobile?]
const shots = [
  [1440, 1000, 'desktop-selected', '#entry=SKYAIUSDT'],
  [1440, 1000, 'desktop-nexus', '#entry=BROCCOLIF3BUSDT'],
  [1440, 1000, 'desktop-event-slots', '#entry=LDOUSDT'],
  [390, 844, 'mobile-events', '#entry=LDOUSDT&m=list'],
  [1024, 900, 'window1024-selected', '#entry=SKYAIUSDT'],
  [390, 844, 'mobile-list', '#entry=SKYAIUSDT&m=list'],
  [390, 844, 'mobile-detail', '#entry=SKYAIUSDT&m=chart'],
];
const log = [];
for (const [w, h, name, hash] of shots) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(url(hash), { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="en-list"] li, [data-testid="en-sel"]', { state: 'attached', timeout: 20000 });
  await page.waitForTimeout(900);
  const file = path.join(out, `${prefix}-${w}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  const issues = await page.evaluate(() => {
    const o = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) o.push(`sideways scroll ${document.documentElement.scrollWidth}>${innerWidth}`);
    for (const el of document.querySelectorAll('.en-sec a, .en-sec summary')) { const r = el.getBoundingClientRect(); if (r.width > 0 && (r.right > innerWidth + 1)) o.push(`overflow ${el.className || el.tagName}`); }
    for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.right > innerWidth + 1 && !el.closest('details:not([open])')) { o.push(`wide ${el.tagName}.${String(el.className).slice(0, 30)} right=${Math.round(r.right)}`); if (o.length > 6) break; } }
    return o;
  });
  log.push(`${path.basename(file)} ${(await fs.stat(file)).size}B${errs.length ? ` ERR ${errs[0]}` : ''}${issues.length ? ` ISSUES ${issues.slice(0, 4).join('; ')}` : ''}`);
  await page.close();
}
await browser.close();
console.log(log.join('\n'));
