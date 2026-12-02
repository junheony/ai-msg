// Usage panel shots (job 20261202-usage-panel): the header usage popover open, dark, 1440 and 390, from the
// loopback preview (usage-panel-preview.ts). Headless; the browser is closed at the end.
//   node scripts/qa/usage-panel-shot.mjs <outDir> [http://127.0.0.1:9477]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findPlaywright } from '../find-playwright.mjs';

const outDir = path.resolve(process.argv[2] ?? 'out');
const base = process.argv[3] ?? 'http://127.0.0.1:9477';
const pw = findPlaywright();
if (!pw) throw new Error('playwright not found');
const { chromium } = await import(pathToFileURL(pw).href);
fs.mkdirSync(outDir, { recursive: true });
// The browser build this playwright wants may not be downloaded: then any installed headless shell / Chrome.
const shells = [process.env.SHOT_CHROME, ...fs.readdirSync(path.join(os.homedir(), '.cache/ms-playwright')).filter((n) => n.startsWith('chromium_headless_shell-')).map((n) => path.join(os.homedir(), '.cache/ms-playwright', n, 'chrome-headless-shell-linux64/chrome-headless-shell')), '/usr/bin/google-chrome'].filter((p) => p && fs.existsSync(p));
const browser = await chromium.launch({ headless: true }).catch(() => chromium.launch({ headless: true, executablePath: shells[0] }));
const report = {};
try {
  for (const [name, vp] of [['w1440', { width: 1440, height: 900 }], ['w390', { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport: vp, colorScheme: 'dark', deviceScaleFactor: 1, isMobile: vp.width < 500, hasTouch: vp.width < 500 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}/?hub=home`, { waitUntil: 'networkidle' });
    await page.waitForSelector('button.usage-strip', { timeout: 15000 });
    await page.click('button.usage-strip');
    await page.waitForSelector('.usage-strip-pop', { timeout: 5000 });
    await page.waitForTimeout(400);
    const info = await page.evaluate(() => {
      const pop = document.querySelector('.usage-strip-pop');
      const r = pop.getBoundingClientRect();
      return {
        pill: document.querySelector('button.usage-strip')?.innerText.replace(/\s+/g, ' ').trim(),
        say: document.querySelector('[data-testid="usage-pop-say"]')?.innerText,
        rows: [...pop.querySelectorAll('[data-testid^="pop-"]')].map((e) => ({ seat: e.dataset.testid.slice(4), text: e.innerText.replace(/\s+/g, ' ').trim() })),
        inside: r.left >= 0 && r.right <= innerWidth + 1,
        hOverflow: pop.scrollWidth > pop.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth,
      };
    });
    await page.screenshot({ path: path.join(outDir, `${name}-open.png`) });
    report[name] = { ...info, errors };
    await ctx.close();
  }
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(outDir, 'measure.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
