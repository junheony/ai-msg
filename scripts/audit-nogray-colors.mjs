#!/usr/bin/env node
/**
 * MSG no-gray audit: at 1440, walk every hub tab and list elements whose
 * computed color / background / border (or screenshot pixels) have HSL
 * saturation under 15% and lightness between 12% and 85%.
 *
 *   node scripts/audit-nogray-colors.mjs http://127.0.0.1:51xxx [out-dir]
 *
 * Writes audit-nogray-report.json and optional r3-<tab>-1440.png shots.
 * GET-only loopback preview. Re-run after CSS/UI changes.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [base, outDir = 'design-review/msg-nogrey'] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:51\d{3}\/?$/.test(base ?? '')) throw new Error('loopback preview only (http://127.0.0.1:51xxx)');
await fs.mkdir(outDir, { recursive: true });

const TABS = [
  'home', 'msg', 'quant', 'nexus', 'ops', 'trading', 'video', 'game', 'products',
  'updown', 'x', 'telegram', 'blog', 'artist', 'stable', 'payback', 'stock', 'research', 'design',
];

const pw = process.env.OTA_PLAYWRIGHT ?? '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(pw).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const shell = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1);
if (!shell) throw new Error('no chromium headless shell in ~/.cache/ms-playwright');
const browser = await chromium.launch({ executablePath: path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell') });

const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const skipShot = process.env.SKIP_SHOT === '1';
const report = { generatedAt: new Date().toISOString(), base, viewport: { width: 1440, height: 900 }, tabs: {} };

for (const mode of TABS) {
  if (only && !only.test(mode)) continue;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript((m) => { localStorage.setItem('deck.hubMode', m); }, mode);
  await page.goto(base, { waitUntil: 'load', timeout: 90_000 });
  await page.waitForTimeout(3500);
  const tall = await page.evaluate(() => {
    let m = 0;
    for (const el of document.querySelectorAll('main, .hub-main, .hub-page, .hub-body, .hub-shell')) m = Math.max(m, el.scrollHeight);
    return Math.max(m, document.documentElement.scrollHeight);
  });
  if (tall > 900) await page.setViewportSize({ width: 1440, height: Math.min(2600, tall + 40) });
  await page.waitForTimeout(400);

  const computed = await page.evaluate(() => {
    const props = ['color', 'backgroundColor', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'outlineColor', 'fill', 'stroke', 'caretColor'];
    const seen = new Map();
    const parse = (raw) => {
      if (!raw || raw === 'transparent' || raw === 'none' || raw === 'currentcolor') return null;
      const m = raw.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i)
        || raw.match(/^rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i);
      if (!m) return null;
      const r = +m[1], g = +m[2], b = +m[3];
      let a = m[4] == null ? 1 : String(m[4]).endsWith('%') ? parseFloat(m[4]) / 100 : +m[4];
      if (a <= 0.08) return null;
      const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
      const l = (max + min) / 2;
      const d = max - min;
      const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
      const hex = '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
      return { hex, s: +(s * 100).toFixed(1), l: +(l * 100).toFixed(1), a: +a.toFixed(2) };
    };
    const pathOf = (el) => {
      const bits = [];
      let n = el, i = 0;
      while (n && n.nodeType === 1 && i++ < 8) {
        const id = n.id ? `#${n.id}` : '';
        const cls = (n.className && typeof n.className === 'string') ? '.' + n.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
        bits.unshift(`${n.tagName.toLowerCase()}${id}${cls}`);
        n = n.parentElement;
      }
      return bits.join(' > ');
    };
    for (const el of document.querySelectorAll('body *')) {
      if (!(el instanceof Element)) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      for (const prop of props) {
        const parsed = parse(st[prop]);
        if (!parsed || parsed.s >= 15 || parsed.l < 12 || parsed.l > 85) continue;
        const text = (el.innerText || el.getAttribute('aria-label') || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 80);
        const key = `${pathOf(el)}|${prop}|${parsed.hex}`;
        if (seen.has(key)) continue;
        seen.set(key, { selector: pathOf(el), prop, ...parsed, text });
      }
    }
    return [...seen.values()];
  });

  // pixel scan of the viewport screenshot
  const shotPath = path.join(outDir, `r3-${mode}-1440.png`);
  const buf = await page.screenshot({ type: 'png' });
  if (!skipShot) await fs.writeFile(shotPath, buf);
  const pixels = await page.evaluate(async (b64) => {
    const img = new Image();
    const done = new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    img.src = 'data:image/png;base64,' + b64;
    await done;
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    const counts = new Map();
    let flagged = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 20) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
      const l = (max + min) / 2;
      const d = max - min;
      const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
      if (s * 100 >= 15 || l * 100 < 12 || l * 100 > 85) continue;
      flagged++;
      const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
      counts.set(hex, (counts.get(hex) || 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([hex, n]) => ({ hex, px: n }));
    return { flagged, total: data.length / 4, top };
  }, buf.toString('base64'));

  report.tabs[mode] = {
    computed: computed.length,
    computedHits: computed,
    pixelsFlagged: pixels.flagged,
    pixelsTotal: pixels.total,
    pixelTop: pixels.top,
    shot: skipShot ? null : shotPath,
    pageErrors: errs,
  };
  console.log(`${mode}: computed=${computed.length} pixel=${pixels.flagged}/${pixels.total}${errs.length ? ' ERR ' + errs[0] : ''}`);
  await page.close();
}

await browser.close();
const reportPath = path.join(outDir, 'audit-nogray-report.json');
await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
const computedTotal = Object.values(report.tabs).reduce((n, t) => n + t.computed, 0);
console.log(`report ${reportPath} computed-hits=${computedTotal}`);
if (computedTotal > 0) process.exitCode = 2;
