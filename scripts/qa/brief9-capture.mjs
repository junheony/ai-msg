/** BRIEF9 capture: node scripts/qa/brief9-capture.mjs <tag> [outDir]  — against brief9-preview.ts only (refuses other servers). */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [tag = 'after', outDir = 'shots-polish'] = process.argv.slice(2);
const port = Number(process.env.BRIEF9_PORT ?? 9391);
const base = `http://127.0.0.1:${port}`;
const me = await fetch(`${base}/api/me`).then((r) => r.json());
if (me.preview !== 'brief9-read-only') throw new Error('Refusing capture from an unrelated server');
const tokenFile = process.env.TOKEN_FILE;
if (!tokenFile) throw new Error('TOKEN_FILE (printed by brief9-preview.ts) is required');
const token = (await fs.readFile(tokenFile, 'utf8')).trim();
const cookieValue = createHash('sha256').update(`deck-cookie:${token}`).digest('hex');

const require = createRequire(import.meta.url);
let pw = process.env.PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = '/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'; } }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const executablePath = path.join(cache, builds[0], 'chrome-headless-shell-linux64/chrome-headless-shell');
const browser = await chromium.launch({ headless: true, executablePath });
await fs.mkdir(outDir, { recursive: true });

const SHOTS = (process.env.SHOTS ?? 'msg,nexus,video,lab,home,msg-mobile').split(',');
const theme = process.env.THEME ?? 'dark';
for (const shot of SHOTS) {
  const mobile = shot.endsWith('-mobile');
  const mode = shot.replace(/-mobile$/, '');
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addCookies([{ name: 'deck_session', value: cookieValue, url: base }]);
  await ctx.addInitScript(() => { try { localStorage.setItem('deck.onboarded', '1'); } catch {} });
  await ctx.route('**/*', (route) => (new URL(route.request().url()).origin === base ? route.continue() : route.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const q = mode === 'msg' ? `?hub=msg&session=${me.mainId ?? 'qa-brief9-terminal'}` : `?hub=${mode}`;
  await page.goto(`${base}/${q}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(Number(process.env.SETTLE_MS ?? (mode === 'lab' ? 6000 : 2500)));
  await page.evaluate(() => document.fonts.ready);
  if (process.env.EVAL) console.log(shot, await page.evaluate(process.env.EVAL));
  const file = path.join(outDir, `${tag}-${mode}-${mobile ? 'mobile' : 'desktop'}-${theme}.png`);
  await page.screenshot({ path: file });
  console.log(file, errors.length ? `errors: ${errors.join(' | ').slice(0, 300)}` : '');
  await ctx.close();
}
await browser.close();
