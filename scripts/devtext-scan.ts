// devtext-scan — every tab of the running hub, at 1440 and 390, read the way the owner reads it (closed 자세히 folds and
// .agent-detail left out), each visible line run through findDevText (src/shared/devtext.ts).
//
//   npx tsx scripts/devtext-scan.ts --base http://127.0.0.1:9320 --out <folder> [--shots <prefix>] [--tabs home,quant]
//
// Writes <out>/devtext-scan.json (one row per hit: tab, viewport, where, line, hit, kind). The login cookie is derived from
// ~/.config/deck/token inside this process and never printed. Exit 0 = no hits, 1 = hits, 2 = could not run.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cookieValueFor, COOKIE_NAME } from '../src/server/auth';
import { findDevText } from '../src/shared/devtext';
import { COLLECT_LINES } from '../src/server/hub/controls/screen-check';

const args = process.argv.slice(2);
const val = (k: string): string | undefined => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const base = val('base') ?? 'http://127.0.0.1:9320';
const out = val('out');
const shots = val('shots');
if (!out) { console.error('usage: devtext-scan --base <url> --out <folder> [--shots <prefix>] [--tabs a,b]'); process.exit(2); }

/** [name, path+query, hash] — every tab the owner opens. */
const ALL_TABS: [string, string, string][] = [
  ['overview', '/?hub=home', ''], ['terminal', '/?hub=msg', ''], ['nexus', '/?hub=nexus', ''],
  ['trading', '/?hub=trading', ''], ['trading-entry', '/?hub=trading', '#entry'], ['trading-flow', '/?hub=trading', '#flow'],
  ['trading-teardown', '/?hub=trading', '#pump'], ['trading-lab', '/?hub=trading', '#lab=home'],
  ['quant', '/?hub=quant', ''], ['video', '/?hub=video', ''], ['game', '/?hub=game', ''], ['ops', '/?hub=ops', ''], ['updown', '/?hub=updown', ''],
  ['blog', '/?hub=blog', ''], ['artist', '/?hub=artist', ''], ['x', '/?hub=x', ''], ['telegram', '/?hub=telegram', ''], ['stable', '/?hub=stable', ''],
  ['research', '/?hub=research', ''], ['design', '/?hub=design', ''],
];
const only = val('tabs')?.split(',');
const TABS = only ? ALL_TABS.filter(([n]) => only.includes(n)) : ALL_TABS;

const require = createRequire(import.meta.url);
let pw = process.env.SCREEN_PLAYWRIGHT;
if (!pw) { try { pw = require.resolve('playwright'); } catch { pw = (await fs.readdir(path.join(os.homedir(), '.npm/_npx')).catch(() => [])).map((d) => path.join(os.homedir(), '.npm/_npx', d, 'node_modules/playwright/index.mjs')).find((f) => { try { return !!require('node:fs').statSync(f); } catch { return false; } }); } }
if (!pw) { console.error('playwright not found'); process.exit(2); }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const builds = (await fs.readdir(cache).catch(() => [])).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
let executablePath: string | undefined;
for (const b of builds) { const c = path.join(cache, b, 'chrome-headless-shell-linux64/chrome-headless-shell'); if (await fs.access(c).then(() => true, () => false)) { executablePath = c; break; } }

const token = (await fs.readFile(path.join(os.homedir(), '.config/deck/token'), 'utf8').catch(() => '')).trim();
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
type Row = { tab: string; viewport: string; where: string; line: string; hit: string; kind: string };
const rows: Row[] = [];
const lines: { tab: string; viewport: string; where: string; line: string }[] = [];
try {
  for (const vp of [{ name: '1440', width: 1440, height: 900 }, { name: '390', width: 390, height: 844 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
    if (token) await ctx.addCookies([{ name: COOKIE_NAME, value: cookieValueFor(token), url: base }]);
    const page = await ctx.newPage();
    for (const [tab, p, hash] of TABS) {
      // a dev server's reload socket never goes idle: wait for the page to load, then for its data (DEVTEXT_WAIT ms)
      await page.goto(base + p + hash, { waitUntil: process.env.DEVTEXT_WAIT ? 'load' : 'networkidle', timeout: 45_000 }).catch(() => {});
      await page.waitForTimeout(Number(process.env.DEVTEXT_WAIT) || 2500);
      if (shots) await page.screenshot({ path: `${shots}-${tab}-${vp.name}.png`, fullPage: true }).catch(() => {});
      // a tab that redirects or reloads while it settles destroys the page context: read it again once it is still
      const read = () => page.evaluate(COLLECT_LINES) as Promise<{ where: string; line: string }[]>;
      const got = await read().catch(async () => { await page.waitForTimeout(2500); return read().catch((e: unknown) => { console.error(`${tab} ${vp.name}: 못 읽음 — ${String(e).slice(0, 120)}`); return []; }); });
      for (const g of got) {
        lines.push({ tab, viewport: vp.name, ...g });
        for (const h of findDevText(g.line)) rows.push({ tab, viewport: vp.name, where: g.where, line: g.line.slice(0, 220), hit: h.text, kind: h.kind });
      }
    }
    await ctx.close();
  }
} finally { await browser.close(); }
await fs.writeFile(path.join(out, 'devtext-scan.json'), JSON.stringify(rows, null, 1) + '\n');
await fs.writeFile(path.join(out, 'devtext-lines.json'), JSON.stringify(lines, null, 1) + '\n');
const uniq = new Set(rows.map((r) => `${r.tab}\u0000${r.hit}`));
console.log(`개발자 글자 ${rows.length}건 (탭·글자 기준 ${uniq.size}종), 읽은 줄 ${lines.length}`);
process.exit(rows.length ? 1 : 0);
