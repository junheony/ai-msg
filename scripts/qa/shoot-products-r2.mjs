/**
 * 라이브 프로덕트 r2 shots + measurements at 1440, 1100, 1024, 390: collapsed and one product opened (default bbai).
 * Measures: smallest computed font size of visible text, the gap from the page header to the headline block,
 * the headline size, row column overlap / clipped text (ellipsis and line-clamp are fine), sideways scroll,
 * logo/thumb load, the 390 life marker sitting beside the title, and that the 「확인하는 중」 text is gone.
 * QA:   PLAYWRIGHT=<playwright/index.mjs> node scripts/qa/shoot-products-r2.mjs qa <state-file> <out-dir> [prefix] [slug]
 * Live: PLAYWRIGHT=<playwright/index.mjs> node scripts/qa/shoot-products-r2.mjs live <server-url> <out-dir> [prefix] [slug]
 *       (reads ~/.config/deck/token itself; the value and its hash never print)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const [mode, target, outDir, prefix = 'products', slug = 'bbai'] = process.argv.slice(2);
if (!['qa', 'live'].includes(mode) || !target || !outDir || !process.env.PLAYWRIGHT) throw new Error('see the usage at the top of this file');
let server, tokenFile;
if (mode === 'qa') {
  const state = JSON.parse(fs.readFileSync(target, 'utf8'));
  server = state.server; tokenFile = state.tokenFile;
  if (!/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(server) || /:(9377|9320)$/.test(server)) throw new Error('QA mode wants an isolated loopback server (not 9320 or 9377)');
} else {
  server = target; tokenFile = path.join(os.homedir(), '.config/deck/token');
  if (!/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(server)) throw new Error('live mode wants the loopback live server');
}
const { chromium } = await import(process.env.PLAYWRIGHT);
const cookie = createHash('sha256').update(`deck-cookie:${fs.readFileSync(tokenFile, 'utf8').trim()}`).digest('hex');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const problems = [];
// live mode must never write: block every non-GET the page tries (diagnostics included)
for (const [width, height, mobile] of [[1440, 900, false], [1100, 860, false], [1024, 768, false], [390, 844, true]]) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, colorScheme: 'dark' });
  await context.addCookies([{ name: 'deck_session', value: cookie, url: server }]);
  if (mode === 'live') await context.route('**/*', (r) => (r.request().method() === 'GET' ? r.continue() : r.abort()));
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource|ERR_FAILED/.test(m.text())) problems.push(`${width}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${width}: ${e.message}`));
  await page.goto(`${server}/?hub=products`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid^="product-row-"]', { timeout: 30_000 });
  await page.waitForFunction(() => !document.body.innerText.includes('확인하는 중'), null, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  for (const [name, open] of [['', false], ['-detail', true]]) {
    if (open) {
      await page.click(`[data-testid="product-toggle-${slug}"]`);
      await page.waitForSelector(`[data-testid="product-detail-${slug}"]`);
      await page.click(`[data-testid="product-sources-${slug}"] summary`);
      await page.waitForTimeout(300);
    }
    const out = await page.evaluate(() => {
      const root = document.querySelector('.hub-page[data-mode="products"]');
      const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      let minFont = 99; const small = [];
      for (const el of root.querySelectorAll('*')) {
        if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        if (!visible(el)) continue;
        const f = parseFloat(getComputedStyle(el).fontSize);
        if (f < minFont) minFont = f;
        if (f < 12) small.push(`${el.className || el.tagName}:${f}`);
      }
      const ph = root.querySelector('.ph')?.getBoundingClientRect();
      const tf = root.querySelector('.tf')?.getBoundingClientRect();
      const sayEl = root.querySelector('.tf-say');
      const say = sayEl ? { text: sayEl.textContent, size: getComputedStyle(sayEl).fontSize, weight: getComputedStyle(sayEl).fontWeight } : null;
      const metaEl = root.querySelector('.tf-meta');
      const meta = metaEl ? { size: getComputedStyle(metaEl).fontSize, color: getComputedStyle(metaEl).color } : null;
      const gold = root.querySelector('[data-testid="products-owner-open"]');
      const overlaps = [];
      for (const row of root.querySelectorAll('.pr-row')) {
        const cols = [...row.children].filter(visible).map((c) => c.getBoundingClientRect());
        for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) if (hit(cols[i], cols[j])) overlaps.push(`${row.dataset.testid} ${i}/${j}`);
        for (const el of row.querySelectorAll('*')) {
          const s = getComputedStyle(el);
          if (el.scrollWidth > el.clientWidth + 1 && s.overflowX === 'hidden' && s.textOverflow !== 'ellipsis' && s.webkitLineClamp === 'none') overlaps.push(`${row.dataset.testid} clipped ${el.className}`);
        }
      }
      const imgs = [...root.querySelectorAll('.pr-logo img, img.pr-logo, img.pr-thumb')].filter(visible).map((i) => `${i.className}:${i.naturalWidth > 0 ? 'ok' : 'broken'}`);
      const beside = [...root.querySelectorAll('.pr-row')].map((row) => {
        const h = row.querySelector('.pr-title h2')?.getBoundingClientRect();
        const l = row.querySelector('.pr-life')?.getBoundingClientRect();
        return h && l ? Math.abs((h.top + h.bottom) / 2 - (l.top + l.bottom) / 2) < h.height / 2 + 2 && l.left >= h.right - 1 : null;
      });
      return {
        over: document.documentElement.scrollWidth - window.innerWidth, minFont, small, gap: ph && tf ? Math.round(tf.top - ph.bottom) : null,
        say, meta, gold: gold ? getComputedStyle(gold).color : null, overlaps, imgs, beside, rows: root.querySelectorAll('.pr-row').length,
        scroller: [...document.querySelectorAll('*')].reduce((n, e) => Math.max(n, e.scrollHeight), 0),
      };
    });
    console.log(width, name || 'collapsed', JSON.stringify({ ...out, scroller: undefined }));
    if (out.over > 0) problems.push(`${width}${name}: scrolls sideways (${out.over})`);
    if (out.small.length) problems.push(`${width}${name}: under 12px ${out.small.join(', ')}`);
    if (out.overlaps.length) problems.push(`${width}${name}: ${out.overlaps.join(', ')}`);
    if (out.imgs.some((x) => x.endsWith('broken'))) problems.push(`${width}${name}: broken image ${out.imgs.join(', ')}`);
    await page.setViewportSize({ width, height: Math.min(out.scroller + 40, 7000) });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outDir, `${prefix}-${width}${name}.png`) });
    await page.setViewportSize({ width, height });
  }
  await context.close();
}
await browser.close();
if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
