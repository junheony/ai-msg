/** Screenshots of the 개요 인프라 상태판 on top of the 「탭마다 지금 하는 일」 board (infra-preview.ts): 1440/390 top + full strip. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const port = Number(process.env.OTA_PORT ?? 51473);
const base = `http://127.0.0.1:${port}`;
const dir = path.resolve('shots-infra');
const marker = await fetch(`${base}/api/me`).then((r) => r.json());
if (marker.preview !== 'infra') throw new Error('Refusing capture from an unrelated server');
let pw = process.env.OTA_PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(pw).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const shell = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1);
const browser = await chromium.launch({ executablePath: path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell') });
const report = [];
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.addInitScript(() => { localStorage.setItem('deck.hubMode', 'home'); });
  await page.goto(base, { waitUntil: 'networkidle' });
  if (w < 720) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); await page.getByRole('button', { name: /^개요/ }).last().click(); }
  const strip = page.getByTestId('infra-board');
  await strip.waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  const top = path.join(dir, `infra-${w}-top.png`);
  await page.screenshot({ path: top });
  report.push(`${path.basename(top)} ${(await fs.stat(top)).size}B`);
  // the 개요 scrolls inside its own pane: make the viewport as tall as strip + the board's first rows
  const tall = await strip.evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
  await page.setViewportSize({ width: w, height: Math.max(h, tall + 520) });
  await strip.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(400);
  const full = path.join(dir, `infra-${w}-full.png`);
  await page.screenshot({ path: full });
  report.push(`${path.basename(full)} ${(await fs.stat(full)).size}B strip ${tall}px`);
  // the ≤1 disclosure with the other tailnet devices, opened
  await page.locator('.ib-more > summary').click();
  await page.waitForTimeout(200);
  const more = path.join(dir, `infra-${w}-tailnet-open.png`);
  await strip.screenshot({ path: more });
  report.push(`${path.basename(more)} ${(await fs.stat(more)).size}B`);
  const bad = await page.evaluate(() => {
    const out = [];
    const root = document.querySelector('[data-testid="infra-board"]');
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways ${document.documentElement.scrollWidth}`);
    for (const el of root.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.right > window.innerWidth + 1) out.push(`${el.className || el.tagName} runs past the screen (${Math.round(r.right)})`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'visible' && el.children.length === 0 && el.clientWidth > 0) out.push(`${el.className || el.tagName} text clipped`);
    }
    const small = [...root.querySelectorAll('summary')].filter((e) => e.getBoundingClientRect().height < 32).length;
    if (small) out.push(`${small} summaries under 32px`);
    const firstUnder = root.compareDocumentPosition(document.querySelector('[data-testid="ov-board"]') ?? root);
    out.push(`strip above board: ${!!(firstUnder & Node.DOCUMENT_POSITION_FOLLOWING)}`);
    return out;
  });
  report.push(`${w}: ${bad.join('; ')}`);
  await page.close();
}
await browser.close();
console.log(report.join('\n'));
