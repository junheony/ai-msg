/** Screenshots of the QUANT tab with the 「오더북 수집」 block from quant-collect-preview.ts (1440 · 390). */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const port = Number(process.env.QC_PORT ?? 9396);
const base = `http://127.0.0.1:${port}`;
const dir = path.resolve(process.env.QC_OUT ?? 'shots-quant-collect');
await fs.mkdir(dir, { recursive: true });
const marker = await fetch(`${base}/api/me`).then((r) => r.json());
if (marker.preview !== 'quant-collect') throw new Error('Refusing capture from an unrelated server');
const pw = process.env.OTA_PLAYWRIGHT ?? '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(pw).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const shell = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1);
const browser = await chromium.launch({ executablePath: path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell') });
const out = [];
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: w < 500 ? 2 : 1 });
  await page.addInitScript(() => { try { localStorage.setItem('deck.hubMode', 'quant'); localStorage.setItem('deck.onboarded', '1'); } catch {} });
  await page.goto(`${base}/?hub=quant`, { waitUntil: 'domcontentloaded' });
  // Phone opens with the session drawer over the hub. Escape closes it; the bottom nav QUANT brings the hub to the front.
  if (w < 720) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: /^QUANT/ }).last().click().catch(() => {});
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  } else {
    const tab = page.getByRole('button', { name: /^QUANT/ }).last();
    if (await tab.count()) await tab.click().catch(() => {});
  }
  await page.getByTestId('quant-collect').waitFor({ state: 'visible', timeout: 30000 });
  await page.getByTestId('quant-research').waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(2500); // infra poll
  const top = path.join(dir, `quant-tab-top-${w}.png`);
  await page.screenshot({ path: top });
  // The hub scrolls inside its own panel: grow the viewport to the panel's content so one shot holds the whole tab.
  const tall = await page.evaluate(() => Math.max(...[...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)).map((e) => e.scrollHeight), document.documentElement.scrollHeight));
  await page.setViewportSize({ width: w, height: Math.min(16000, tall + 200) });
  await page.waitForTimeout(800);
  const full = path.join(dir, `quant-tab-full-${w}.png`);
  await page.screenshot({ path: full });
  const group = page.getByTestId('quant-collect-group');
  const blk = path.join(dir, `quant-collect-${w}.png`);
  await group.screenshot({ path: blk });
  const research = path.join(dir, `quant-research-${w}.png`);
  await page.getByTestId('quant-research').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await page.getByTestId('quant-research').screenshot({ path: research });
  await page.setViewportSize({ width: w, height: h });
  const side = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1 ? `sideways ${document.documentElement.scrollWidth}` : 'no sideways scroll');
  const leak = await page.evaluate(() => /\.json|\.md\b|collector_sys|open_issues|data_quality|disk_offload/.test(((document.querySelector('[data-testid="quant-collect-group"]')?.textContent ?? '') + (document.querySelector('[data-testid="quant-research"]')?.textContent ?? ''))) ? 'LEAK' : 'no file/field names');
  out.push(`${w}: ${side} · ${leak}`);
  await page.close();
}
await browser.close();
console.log(out.join('\n'));
