import { findPlaywright } from './find-playwright.mjs';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const [url, out, tag] = process.argv.slice(2);
if (!url || !out || !tag) { console.error('usage: shot-adpost.mjs <url> <out folder> <commit tag>'); process.exit(2); }

const home = os.homedir();
const subdirs = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => path.join(dir, n)) : [];
const pw = findPlaywright();
if (!pw) { console.error('playwright not found (set SCREEN_PLAYWRIGHT=<path to playwright/index.mjs>)'); process.exit(2); }
console.log('playwright', pw);
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);

const cache = path.join(home, '.cache/ms-playwright');
let exe;
for (const n of subdirs(cache).filter((d) => /\/chromium(_headless_shell)?-\d+$/.test(d)))
  for (const sub of ['chrome-linux/chrome', 'chrome-linux/headless_shell', 'chrome-headless-shell-linux64/chrome-headless-shell'])
    if (fs.existsSync(path.join(n, sub))) exe = path.join(n, sub);

fs.mkdirSync(out, { recursive: true });
const br = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });
for (const [name, w] of [['1440', 1440], ['1060', 1060], ['390', 390]]) {
  const pg = await br.newPage({ viewport: { width: w, height: 900 } });
  await pg.goto(url); await pg.waitForLoadState('networkidle');
  await pg.screenshot({ path: `${out}/adpost-${name}-${tag}.png`, fullPage: true });
  console.log(name, 'overflowX', await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  if (w === 1440) {
    await pg.evaluate(() => { const ds = [...document.querySelectorAll('details')]; ds.sort((a, b) => b.textContent.length - a.textContent.length); ds.slice(0, 3).forEach((d) => { d.open = true; }); ds[0].scrollIntoView(); });
    await pg.screenshot({ path: `${out}/adpost-detail-1440-${tag}.png`, fullPage: true });
  }
  await pg.close();
}
await br.close();
