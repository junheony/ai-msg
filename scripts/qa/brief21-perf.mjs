/**
 * BRIEF21 load measurement: node scripts/qa/brief21-perf.mjs <label>  — against the read-only brief9-preview.ts only.
 * Opens the 개요 RUNS times cold (empty cache) and RUNS times as a reload (warm HTTP cache), each on a throttled link
 * (NET: down Mbps / up Mbps / RTT ms, default 20/5/40 — a phone on LTE through Tailscale) and a 4× slower CPU.
 * Records, per run: requests, bytes over the wire (encoded), DOMContentLoaded, and "first 개요": when the 개요's lead
 * ([data-testid="hub-lead"]) first exists in the DOM, measured in the page from navigation start. Medians are printed
 * and written to shots-polish/brief21/perf-<label>.json. Also records one /api/hub/status poll's wire size.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [label = 'run'] = process.argv.slice(2);
const port = Number(process.env.BRIEF9_PORT ?? 9391);
const base = `http://127.0.0.1:${port}`;
const me = await fetch(`${base}/api/me`).then((r) => r.json());
if (me.preview !== 'brief9-read-only') throw new Error('Refusing to measure an unrelated server');
const token = (await fs.readFile(process.env.TOKEN_FILE, 'utf8')).trim();
const cookieValue = createHash('sha256').update(`deck-cookie:${token}`).digest('hex');
const RUNS = Number(process.env.RUNS ?? 5);
const [down, up, rtt] = (process.env.NET ?? '20/5/40').split('/').map(Number);

const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const browser = await chromium.launch({ headless: true, executablePath: path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell') });

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const runs = { cold: [], warm: [] };
let poll = null;
for (let i = 0; i < RUNS; i++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: 'dark', serviceWorkers: 'block' });
  await ctx.addCookies([{ name: 'deck_session', value: cookieValue, url: base }]);
  await ctx.addInitScript(() => {
    try { localStorage.setItem('deck.onboarded', '1'); } catch {}
    const mark = () => { if (!window.__lead && document.querySelector('[data-testid="hub-lead"]')) window.__lead = performance.now(); };
    new MutationObserver(mark).observe(document, { childList: true, subtree: true });
  });
  // No ctx.route here: Playwright turns the HTTP cache off while routing, which would make every reload cold. The preview
  // itself answers no write (brief9-preview.ts: 405 for non-GET; its one fake launch starts nothing).
  const writes = [];

  const page = await ctx.newPage();
  page.on('request', (r) => { if (r.method() !== 'GET') writes.push(r.url()); });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: rtt, downloadThroughput: (down * 1e6) / 8, uploadThroughput: (up * 1e6) / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let bytes = 0, reqs = 0; const urls = new Map(); const per = [];
  cdp.on('Network.requestWillBeSent', (e) => { urls.set(e.requestId, e.request.url); });
  cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; reqs++; const u = urls.get(e.requestId) ?? ''; per.push([u.replace(base, ''), e.encodedDataLength]); if (u.endsWith('/api/hub/status')) poll = e.encodedDataLength; });
  for (const kind of ['cold', 'warm']) {
    per.length = 0; bytes = 0; reqs = 0; const start = Date.now();
    if (kind === 'cold') await page.goto(`${base}/?hub=home`, { waitUntil: 'domcontentloaded' }); else await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__lead, null, { timeout: 60_000, polling: 50 });
    // settle: no request finished for 1.5 s (the page keeps a socket and a 15 s poll, so never "networkidle")
    let last = Date.now(), seen = reqs;
    while (Date.now() - last < 1500 && Date.now() - start < 30_000) { await page.waitForTimeout(250); if (reqs !== seen) { seen = reqs; last = Date.now(); } }
    const t = await page.evaluate(() => ({ lead: Math.round(window.__lead), dcl: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd) }));
    runs[kind].push({ ...t, writes: writes.length, bytes, reqs, top: per.sort((a, b) => b[1] - a[1]).slice(0, 12).map(([u, b]) => `${Math.round(b / 1024)}K ${u}`) });
  }
  await ctx.close();
}
const sum = (k) => ({ firstOverviewMs: median(runs[k].map((r) => r.lead)), dclMs: median(runs[k].map((r) => r.dcl)), kB: Math.round(median(runs[k].map((r) => r.bytes)) / 1024), requests: median(runs[k].map((r) => r.reqs)) });
const out = { label, net: { down, up, rtt, cpu: 4 }, runs: RUNS, cold: sum('cold'), warm: sum('warm'), statusPollKB: poll === null ? null : Math.round(poll / 1024), raw: runs };
await fs.mkdir('shots-polish/brief21', { recursive: true });
await fs.writeFile(`shots-polish/brief21/perf-${label}.json`, JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ...out, raw: undefined }, null, 1));
await browser.close();
