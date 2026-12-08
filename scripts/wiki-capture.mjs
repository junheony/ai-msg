/** Screenshots of the 위키 tab from scripts/wiki-preview.ts: 1440 / 1280 (and a phone width) — start, a folder, a page, a search. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const port = Number(process.env.OTA_PORT ?? 51611);
const base = `http://127.0.0.1:${port}`;
const dir = path.resolve(process.env.SHOTS_DIR ?? 'shots-wiki');
await fs.mkdir(dir, { recursive: true });
const marker = await fetch(`${base}/api/me`).then((r) => r.json());
if (marker.preview !== 'wiki') throw new Error('Refusing capture from an unrelated server');
let pw = process.env.OTA_PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(pw).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const shell = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1);
const browser = await chromium.launch({ executablePath: path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell') });
const report = [];
const DOC = process.env.WIKI_DOC ?? 'bots/ai-msg.md';
const FOLDER = process.env.WIKI_FOLDER ?? 'bots';
const QUERY = process.env.WIKI_QUERY ?? 'deploy';
for (const [w, h] of [[1440, 900], [1280, 800], [390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.addInitScript(() => { localStorage.setItem('deck.hubMode', 'wiki'); });
  const shots = [
    ['home', `${base}/#wiki`, '[data-testid="wiki-recent"]'],
    ['folder', `${base}/#wiki=dir:${FOLDER}`, '[data-testid="wiki-folder"]'],
    ['doc', `${base}/#wiki=doc:${DOC}`, '[data-testid="wiki-doc"] .wk-md'],
    ['search', `${base}/#wiki=q:${encodeURIComponent(QUERY)}`, '[data-testid="wiki-hits"]'],
  ];
  for (const [name, url, ready] of shots) {
    await page.goto('about:blank');
    if (w < 720) {
      // the phone opens on the terminal's session list: step to the 위키 tab, then go to the place
      await page.goto(base, { waitUntil: 'networkidle' });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      await page.getByRole('button', { name: /^위키/ }).last().click();
      await page.evaluate((u) => { location.hash = new URL(u).hash; }, url);
    } else await page.goto(url, { waitUntil: 'networkidle' });
    await page.locator(ready).first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(500);
    const file = path.join(dir, `wiki-${w}-${name}.png`);
    await page.screenshot({ path: file });
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    report.push(`${path.basename(file)} ${(await fs.stat(file)).size}B${sideways ? ' SIDEWAYS-SCROLL' : ''}`);
  }
  await page.close();
}
await browser.close();
console.log(report.join('\n'));
