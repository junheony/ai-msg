/** Screenshots of the QUANT tab 「수집 품질」 card from infra-preview.ts (snapshot-quality.json). */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const port = Number(process.env.OTA_PORT ?? 51478);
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
  await page.addInitScript(() => { localStorage.setItem('deck.hubMode', 'quant'); });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  if (w < 720) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
  const tab = page.getByRole('button', { name: /^QUANT/ }).last();
  await tab.click();
  const head = page.getByText('수집 품질 (오더북 판매용)', { exact: false }).first();
  await head.waitFor({ timeout: 20000 });
  await page.waitForTimeout(600);
  // open the four quality folds if they are details
  for (const title of ['수집 품질', '열린 문제', '시장 커버리지', '수집 프로세스']) {
    const el = page.locator('details, section').filter({ hasText: title }).first();
    const tag = await el.evaluate((n) => n.tagName).catch(() => '');
    if (tag === 'DETAILS') {
      const open = await el.evaluate((n) => n.open);
      if (!open) await el.locator('summary').first().click();
    }
  }
  await page.waitForTimeout(300);
  const box = await page.evaluate(() => {
    const titles = ['수집 품질 (오더북 판매용)', '열린 문제', '시장 커버리지', '수집 프로세스'];
    const els = titles.map((t) => [...document.querySelectorAll('details, section, h2, h3, summary')].find((e) => (e.textContent || '').includes(t))).filter(Boolean);
    if (!els.length) return null;
    const a = els[0].getBoundingClientRect();
    const last = els[els.length - 1];
    const b = last.getBoundingClientRect();
    const top = a.top + window.scrollY;
    const bottom = b.bottom + window.scrollY;
    return { top, height: Math.ceil(bottom - a.top) + 24, y: a.top };
  });
  if (!box) throw new Error('quality block not found at ' + w);
  await page.setViewportSize({ width: w, height: Math.max(h, box.height + 120) });
  await head.evaluate((el) => el.closest('details, section')?.scrollIntoView({ block: 'start' }) || el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(400);
  const full = path.join(dir, `quant-quality-${w}.png`);
  await page.screenshot({ path: full });
  report.push(`${path.basename(full)} ${(await fs.stat(full)).size}B height ${box.height}`);
  // tight crop of the quality block
  const clip = await page.evaluate(() => {
    const titles = ['수집 품질 (오더북 판매용)', '열린 문제', '시장 커버리지', '수집 프로세스'];
    const wrap = (t) => [...document.querySelectorAll('details.sec, section.sec')].find((e) => (e.querySelector('summary, .sh, h2')?.textContent || e.textContent || '').includes(t.split(' ')[0] === '수집' && t.includes('품질') ? '수집 품질' : t));
    const first = wrap('수집 품질 (오더북 판매용)') || document.querySelector('[data-testid="hub-sec-kv"]');
    const last = [...document.querySelectorAll('details.sec, section.sec')].reverse().find((e) => (e.textContent || '').includes('수집 프로세스'));
    if (!first) return null;
    const a = first.getBoundingClientRect();
    const b = (last || first).getBoundingClientRect();
    return { x: Math.max(0, Math.floor(a.left) - 8), y: Math.max(0, Math.floor(a.top) - 8), width: Math.ceil(Math.min(window.innerWidth, a.width + 16)), height: Math.ceil(b.bottom - a.top + 16) };
  });
  if (clip && clip.height > 40) {
    const crop = path.join(dir, `quant-quality-${w}-card.png`);
    await page.screenshot({ path: crop, clip });
    report.push(`${path.basename(crop)} ${(await fs.stat(crop)).size}B clip ${clip.width}x${clip.height}`);
  } else report.push(`${w}: clip missed`);
  const side = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1 ? `sideways ${document.documentElement.scrollWidth}` : 'no sideways scroll');
  report.push(`${w}: ${side}`);
  await page.close();
}
await browser.close();
console.log(report.join('\n'));
