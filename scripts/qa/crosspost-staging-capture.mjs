/**
 * Capture staging preview at 1440 only -> crosspost-staging-w1440.png
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [outDir = '/tmp/ai-msg-crosspost-shots'] = process.argv.slice(2);
const base = `http://127.0.0.1:${Number(process.env.XP_PORT ?? 9456)}`;
const head = await fetch(base + '/');
if (head.headers.get('x-preview') !== 'crosspost-staging') throw new Error('Refusing capture from an unrelated server');

const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const browser = await chromium.launch({ headless: true, executablePath: path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell') });
await fs.mkdir(outDir, { recursive: true });

const width = 1440;
const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
const errors = [], blocked = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
await page.route('**/*', (r) => (r.request().method() === 'GET' ? r.continue() : (blocked.push(`${r.request().method()} ${r.request().url()}`), r.abort())));
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(500);
const sec = page.locator('[data-testid="sf-crosspost"]');
await sec.waitFor({ state: 'visible', timeout: 10000 });
const box = await sec.boundingBox();
const other = await page.locator('[data-testid="sf-blockers"]').boundingBox().catch(() => null);
const bottom = other ? other.y + other.height : box.y + box.height;
await page.setViewportSize({ width, height: Math.ceil(bottom + 40) });
const file = path.join(outDir, 'crosspost-staging-w1440.png');
await page.screenshot({ path: file, clip: { x: 0, y: Math.max(0, box.y - 16), width, height: Math.ceil(bottom - box.y + 32) } });
const hscroll = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
console.log(JSON.stringify({ file, errors, blocked, hscroll, box }, null, 2));
await browser.close();
