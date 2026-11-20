/**
 * Screenshots of the isolated 라이브 프로덕트 host at 1440, 1100, 1024 and 390 wide: the board as it opens, and with
 * one product opened (default bbai). Also checks that no row's columns overlap and nothing scrolls sideways.
 * Usage: PLAYWRIGHT=<path to playwright/index.mjs> node scripts/qa/shoot-products.mjs <state-file> [out-dir] [slug]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const [stateFile, outDir = 'shots-products', slug = 'bbai'] = process.argv.slice(2);
if (!stateFile || !process.env.PLAYWRIGHT) throw new Error('Usage: PLAYWRIGHT=<playwright/index.mjs> node scripts/qa/shoot-products.mjs <state-file> [out-dir] [slug]');
const { chromium } = await import(process.env.PLAYWRIGHT);
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
if (!/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(state.server) || state.server.endsWith(':9377') || state.server.endsWith(':9320')) throw new Error('Expected an isolated loopback QA server (not the live 9320 or the demo on 9377)');
const token = fs.readFileSync(state.tokenFile, 'utf8').trim();
const cookie = createHash('sha256').update(`deck-cookie:${token}`).digest('hex');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const problems = [];
for (const [width, height, mobile] of [[1440, 900, false], [1100, 860, false], [1024, 768, false], [390, 844, true]]) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, colorScheme: 'dark' });
  await context.addCookies([{ name: 'deck_session', value: cookie, url: state.server }]);
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) problems.push(`${width}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${width}: ${e.message}`));
  await page.goto(`${state.server}/?hub=products`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid^="product-row-"], .pr-empty', { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900);
  for (const [name, open] of [['', false], ['-detail', true]]) {
    if (open) {
      await page.click(`[data-testid="product-toggle-${slug}"]`);
      await page.waitForSelector(`[data-testid="product-detail-${slug}"]`);
      await page.waitForTimeout(300);
    }
    const out = await page.evaluate(() => {
      const main = document.querySelector('.hub-main');
      const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      const overlaps = [];
      for (const row of document.querySelectorAll('.pr-row')) {
        const cols = [...row.children].map((c) => c.getBoundingClientRect());
        for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) if (hit(cols[i], cols[j])) overlaps.push(`${row.dataset.testid} ${i}/${j}`);
        for (const el of row.querySelectorAll('*')) if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'hidden' && !el.matches('.pr-note')) overlaps.push(`${row.dataset.testid} clipped ${el.className}`);
      }
      return { over: document.documentElement.scrollWidth - window.innerWidth, inner: main ? main.scrollWidth - main.clientWidth : 0, overlaps, scroller: [...document.querySelectorAll('*')].reduce((n, e) => Math.max(n, e.scrollHeight), 0), rows: document.querySelectorAll('.pr-row').length };
    });
    console.log(width, name || 'collapsed', JSON.stringify({ ...out, scroller: undefined }));
    if (out.over > 0 || out.inner > 0) problems.push(`${width}${name}: scrolls sideways (${out.over}/${out.inner})`);
    if (out.overlaps.length) problems.push(`${width}${name}: ${out.overlaps.join(', ')}`);
    await page.setViewportSize({ width, height: Math.min(out.scroller + 40, 7000) });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outDir, `products-${width}${name}.png`) });
    await page.setViewportSize({ width, height });
  }
  await context.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
