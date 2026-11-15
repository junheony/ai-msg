// devtext-scan — every tab of the running hub, at 1440 and 390, read the way the owner reads it (closed 자세히 folds and
// .agent-detail left out), each visible line run through findDevText (src/shared/devtext.ts).
//
//   npx tsx scripts/devtext-scan.ts --base http://127.0.0.1:9320 --out <folder> [--shots <prefix>] [--tabs home,quant] [--open]
//
// Writes <out>/devtext-scan.json (one row per hit: tab, viewport, where, line, hit, kind). A broken sentence (findBrokenKo,
// kind "broken:…") and a tooltip count too. A line holding a key or its folder is written by kind only, never as it reads. The login cookie is derived from
// ~/.config/deck/token inside this process and never printed. Exit 0 = no hits, 1 = hits, 2 = could not run.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cookieValueFor, COOKIE_NAME } from '../src/server/auth';
import { findBrokenKo, findDevText, hasSecret } from '../src/shared/devtext';
import { COLLECT_LINES, type ScreenLine } from '../src/server/hub/controls/screen-check';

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
const lines: { tab: string; viewport: string; where: string; line: string; full?: string }[] = [];
const HIDDEN = '(키 경로가 든 줄 — 내용은 적지 않음)';
try {
  for (const vp of [{ name: '1440', width: 1440, height: 900 }, { name: '390', width: 390, height: 844 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
    if (token) await ctx.addCookies([{ name: COOKIE_NAME, value: cookieValueFor(token), url: base }]);
    const page = await ctx.newPage();
    for (const [tab, p, hash] of TABS) {
      // a dev server's reload socket never goes idle: wait for the page to load, then for its data (DEVTEXT_WAIT ms)
      await page.goto(base + p + hash, { waitUntil: process.env.DEVTEXT_WAIT ? 'load' : 'networkidle', timeout: 45_000 }).catch(() => {});
      await page.waitForTimeout(Number(process.env.DEVTEXT_WAIT) || 2500);
      // --open: every 자세히 fold opened too (the agents' own folds stay shut) — what the owner sees after a click
      if (args.includes('--open')) {
        await page.evaluate(`document.querySelectorAll('details:not(.agent-detail):not([data-devtext])').forEach((d) => { if (!d.closest('.agent-detail, [data-devtext]')) d.open = true; })`).catch(() => {});
        await page.waitForTimeout(400);
      }
      if (shots) await page.screenshot({ path: `${shots}-${tab}-${vp.name}.png`, fullPage: true }).catch(() => {});
      // a tab that redirects or reloads while it settles destroys the page context: read it again once it is still
      const read = () => page.evaluate(COLLECT_LINES) as Promise<ScreenLine[]>;
      const got = await read().catch(async () => { await page.waitForTimeout(2500); return read().catch((e: unknown) => { console.error(`${tab} ${vp.name}: 못 읽음 — ${String(e).slice(0, 120)}`); return []; }); });
      const fulls = new Set<string>();
      for (const g of got) {
        const secret = hasSecret(g.line) || hasSecret(g.full);
        const line = secret ? HIDDEN : g.line.slice(0, 220);
        lines.push({ tab, viewport: vp.name, where: g.where, line: secret ? HIDDEN : g.line, ...(g.full && g.full !== g.line ? { full: secret ? HIDDEN : g.full } : {}) });
        for (const h of findDevText(g.line)) rows.push({ tab, viewport: vp.name, where: g.where, line, hit: h.kind === 'secret' ? '(키 경로)' : h.text, kind: h.kind });
        const full = g.full ?? g.line;
        if (fulls.has(full)) continue;
        fulls.add(full);
        for (const b of findBrokenKo(full)) rows.push({ tab, viewport: vp.name, where: g.where, line: secret ? HIDDEN : full.slice(0, 220), hit: b.text, kind: `broken:${b.kind}` });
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
