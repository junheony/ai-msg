/** Screenshots of the 개요 「탭마다 지금 하는 일」 from overview-tabs-preview.ts (snapshot data): 1440/390 top+board, 1024 board. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const port = Number(process.env.OTA_PORT ?? 51473);
const base = `http://127.0.0.1:${port}`;
const dir = path.resolve('shots-overview-tabs');
const marker = await fetch(`${base}/api/me`).then((r) => r.json());
if (marker.preview !== 'overview-tabs') throw new Error('Refusing capture from an unrelated server');
let pw = process.env.OTA_PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(pw).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const shell = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1);
const browser = await chromium.launch({ executablePath: path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell') });
const report = [];
for (const [w, h, shots] of [[1440, 900, ['top', 'board']], [390, 844, ['top', 'board']], [1024, 768, ['board']]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.addInitScript(() => { localStorage.setItem('deck.hubMode', 'home'); });
  await page.goto(base, { waitUntil: 'networkidle' });
  // a phone opens with the session drawer over the hub: Escape closes it, the bottom nav's 개요 brings the hub
  if (w < 720) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); await page.getByRole('button', { name: /^개요/ }).last().click(); }
  const board = page.getByTestId('ov-board');
  await board.waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  for (const s of shots) {
    const file = path.join(dir, `overview-${w}-${s}.png`);
    if (s === 'top') await page.screenshot({ path: file });
    else {
      // the 개요 scrolls inside its own pane: open the fold, make the viewport as tall as the board, bring it to the top
      await page.locator('[data-testid="ta-silent"] > summary').click();
      const tall = await board.evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
      await page.setViewportSize({ width: w, height: Math.max(h, tall + 160) });
      await board.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(400);
      await page.screenshot({ path: file });
    }
    report.push(`${path.basename(file)} ${(await fs.stat(file)).size}B`);
  }
  // overlap check: a cell's box must not run into its neighbour's (rows at this width)
  const clash = await page.evaluate(() => {
    const out = [];
    for (const b of document.querySelectorAll('.ta-btn')) {
      const cells = [...b.children].map((c) => ({ c: c.className, r: c.getBoundingClientRect() })).filter((x) => x.r.width > 0);
      for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i].r, z = cells[j].r;
        if (a.left < z.right - 1 && z.left < a.right - 1 && a.top < z.bottom - 1 && z.top < a.bottom - 1) out.push(`${b.closest('li').dataset.testid}: ${cells[i].c} × ${cells[j].c}`);
      }
      if (b.scrollWidth > b.clientWidth + 1) out.push(`${b.closest('li').dataset.testid}: overflows ${b.scrollWidth}>${b.clientWidth}`);
    }
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways ${document.documentElement.scrollWidth}`);
    const small = [...document.querySelectorAll('.ta-btn, .ta-silent > summary')].filter((e) => e.getBoundingClientRect().height < 44).length;
    if (small) out.push(`${small} targets under 44px`);
    return out;
  });
  report.push(`${w}: ${clash.length ? clash.join('; ') : 'no overlap, no sideways scroll, targets ≥44px'}`);
  await page.close();
}
await browser.close();
console.log(report.join('\n'));
