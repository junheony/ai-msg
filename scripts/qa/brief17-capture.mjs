/**
 * BRIEF17 capture: node scripts/qa/brief17-capture.mjs [outDir] — 추천 다음 작업 on the 개요, against brief9-preview.ts (CTL=1) only.
 * The browser clock is pinned to the preview's frozen snapshot time, so run-based cards (결과 확인, 막힌 이유) are as
 * fresh as the data says. Nothing is pressed except 보류 (local only) and the 직접 입력 fold; no write reaches the server.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [outDir = 'shots-polish/brief17'] = process.argv.slice(2);
const port = Number(process.env.BRIEF9_PORT ?? 9391);
const base = `http://127.0.0.1:${port}`;
const me = await fetch(`${base}/api/me`).then((r) => r.json());
if (me.preview !== 'brief9-read-only') throw new Error('Refusing capture from an unrelated server');
const token = (await fs.readFile(process.env.TOKEN_FILE, 'utf8')).trim();
const cookieValue = createHash('sha256').update(`deck-cookie:${token}`).digest('hex');
const NOW = Date.parse(process.env.CLOCK ?? '2026-11-01T11:00:00Z');

const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const browser = await chromium.launch({ headless: true, executablePath: path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell') });
await fs.mkdir(outDir, { recursive: true });

const CASES = [
  { name: 'home-recs-w1440-dark', w: 1440, h: 900, theme: 'dark' },
  { name: 'home-recs-w1440-light', w: 1440, h: 900, theme: 'light' },
  { name: 'home-recs-w390-dark', w: 390, h: 844, theme: 'dark' },
  { name: 'home-recs-w390-light', w: 390, h: 844, theme: 'light' },
  { name: 'home-held-and-manual-w1440-dark', w: 1440, h: 900, theme: 'dark', act: 'hold-manual' },
  { name: 'composer-direct-w1440-dark', w: 1440, h: 900, theme: 'dark', act: 'composer' },
];
const report = [];
for (const c of CASES) {
  const mobile = c.w < 600;
  const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: c.theme, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addCookies([{ name: 'deck_session', value: cookieValue, url: base }]);
  await ctx.addInitScript(() => { try { localStorage.setItem('deck.onboarded', '1'); } catch {} });
  const posts = [];
  await ctx.route('**/*', (route) => {
    const req = route.request();
    if (new URL(req.url()).origin !== base) return route.abort();
    if (req.method() !== 'GET' && req.url().includes('/api/hub/ctl/')) { posts.push(req.url()); return route.abort(); }
    return route.continue();
  });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/?hub=home`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="recommendations"]', { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.fonts.ready);
  if (c.act === 'hold-manual') {
    await page.locator('[data-rec] button', { hasText: '보류' }).first().click();
    await page.locator('details.rec-held > summary').click();
    await page.locator('details.rec-manual > summary').click();
  }
  if (c.act === 'composer') {
    await page.locator('details.rec-manual > summary').click();
    await page.locator('.rec-manual-modes button', { hasText: '영상 스튜디오' }).click();
    await page.waitForSelector('[data-testid="composer"]');
  }
  const facts = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="recommendations"]');
    const cards = [...document.querySelectorAll('[data-rec]')].map((a) => ({ id: a.getAttribute('data-rec'), lane: a.getAttribute('data-lane'), title: a.querySelector('.rec-title')?.textContent, why: [...a.querySelectorAll('.rec-why li')].map((l) => l.textContent) }));
    return { cards, hscroll: document.documentElement.scrollWidth > window.innerWidth, devWords: /엔진|~\/|BRIEF\.md|STATUS 규칙|Claude|Codex/.test([...box.children].filter((x) => !x.matches('details')).map((x) => x.textContent).join(' ')) };
  });
  const file = path.join(outDir, `${c.name}.png`);
  if (c.act === 'composer') await page.screenshot({ path: file });
  else {
    // the section alone, scrolled to sit under the sticky title band
    await page.evaluate((sel) => { const el = document.querySelector(sel); const band = document.querySelector('.hub-page .ph')?.getBoundingClientRect().bottom ?? 0; const sc = el.closest('.hub-main') ?? document.scrollingElement; sc.scrollTop += el.getBoundingClientRect().top - band - 8; }, c.act === 'hold-manual' ? '[data-testid="rec-lane-go"]' : '[data-testid="recommendations"]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: file });
  }
  report.push({ case: c.name, errors, posts, ...facts });
  console.log(file, errors.length ? `errors: ${errors.join(' | ').slice(0, 300)}` : '', posts.length ? `POSTS: ${posts}` : '', facts.hscroll ? 'HSCROLL' : '', facts.devWords ? 'DEVWORDS' : '');
  await ctx.close();
}
await fs.writeFile(path.join(outDir, 'capture.json'), JSON.stringify(report, null, 2));
await browser.close();
