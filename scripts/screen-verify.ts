// screen-verify — the 화면 자가검증 루프's one command (src/server/hub/controls/screen-check.ts).
//
//   npm run screen:verify -- --url <address> [--url …] --out <shots folder> [--tag <short commit>] [--cookie name=value] [--no-live-socket] [--expand N] [--widths 1440,1060,390] [--sections N] [--expect-visible <css>]
//
// Opens each address at 1440, 1024 and 390, waits for the page to settle, saves a full-page PNG, and checks sideways overflow, text
// laid over text, console errors and developer text the owner would read (src/shared/devtext.ts). Writes <out>/screen-check.json (the grader reads it); exit 0 = pass, 1 = something to fix,
// 2 = could not run. The round number counts up while the stored result keeps failing (first run + 2 fixes, then `exhausted`).
// --no-live-socket: the host is a read-only preview with no /ws, so a refused socket handshake is not counted (never use it against the live hub).
// --expand N: before the snapshot, open the N-th (1-based) <details> on the page so the unfolded state is checked and shot (file name gets -openN).
// --widths: which of 1440, 1060, 1024, 390 to open (default 1440, 1024, 390).
// --sections N: instead of one full-page shot, look at the pane the page scrolls in N times from top to bottom (a window-sized shot and the same checks for each look, file name gets -sK-of-N);
//   each result also records how many folds (<details>) the page has, so "nothing to unfold" is a number, not a silence.
// --expect-visible <css> (repeatable, needs --sections): that element must be on screen in at least one look per width, else the width fails (the lower tables really show).
// The login cookie can also come from SCREEN_COOKIE ("name=value") so it never lands in a shell history or a report.
import { findPlaywright } from './find-playwright.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { COLLECT_LINES, COLLECT_PAGE, isSettled, judgeSnapshot, MAX_LOAD_TRIES, nextRound, onlyTransientErrors, RESULT_FILE, COLLECT_SCROLLER, IS_ON_SCREEN, pickViewports, SCROLL_TO, scrollStops, SETTLE_MAX_MS, SETTLE_POLL_MS, summarize, type PageSnapshot, type ScreenCheck } from '../src/server/hub/controls/screen-check';

const args = process.argv.slice(2);
const val = (k: string): string[] => args.flatMap((a, i) => (a === `--${k}` && args[i + 1] ? [args[i + 1]!] : []));
const urls = val('url');
const out = val('out')[0];
const tag = (val('tag')[0] ?? '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 20);
const noLiveSocket = args.includes('--no-live-socket');
const expandRaw = val('expand')[0];
const expand = expandRaw === undefined ? 0 : Number(expandRaw);
if (expandRaw !== undefined && !(Number.isInteger(expand) && expand >= 1)) { console.error('--expand needs a whole number from 1'); process.exit(2); }
const widths = val('widths').flatMap((v) => v.split(',')).filter(Boolean);
const viewports = pickViewports(widths);
if (widths.length && viewports.length !== widths.length) { console.error('--widths: 1440, 1060, 1024, 390 only'); process.exit(2); }
const sectionsRaw = val('sections')[0];
const sections = sectionsRaw === undefined ? 0 : Number(sectionsRaw);
if (sectionsRaw !== undefined && !(Number.isInteger(sections) && sections >= 2)) { console.error('--sections needs a whole number from 2'); process.exit(2); }
const expectVisible = val('expect-visible');
if (expectVisible.length && !sections) { console.error('--expect-visible needs --sections'); process.exit(2); }
const cookie = val('cookie')[0] ?? process.env.SCREEN_COOKIE ?? '';
if (!urls.length || !out) { console.error('usage: screen-verify --url <address> [--url …] --out <folder> [--tag <short commit>] [--cookie name=value]'); process.exit(2); }

const pw = findPlaywright();
if (!pw) { console.error('playwright not found (set SCREEN_PLAYWRIGHT=<path to playwright/index.mjs>)'); process.exit(2); }
const { chromium } = await import(pathToFileURL(path.resolve(pw)).href);
let executablePath = process.env.SCREEN_CHROMIUM;
if (!executablePath) {
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(os.homedir(), '.cache/ms-playwright');
  const builds = (await fs.readdir(cache).catch(() => [])).filter((n) => /^chromium(?:_headless_shell)?-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]) || Number(b.includes('headless')) - Number(a.includes('headless')));
  for (const b of builds) {
    const c = path.join(cache, b, b.includes('headless') ? 'chrome-headless-shell-linux64/chrome-headless-shell' : 'chrome-linux64/chrome');
    if (await fs.access(c).then(() => true, () => false)) { executablePath = c; break; }
  }
}

await fs.mkdir(out, { recursive: true });
const round = await nextRound(out);
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
const pages: ScreenCheck['pages'] = [];
try {
  for (const [n, url] of urls.entries()) {
    const u = new URL(url);
    for (const vp of viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
      if (cookie.includes('=')) { const [name, ...rest] = cookie.split('='); await ctx.addCookies([{ name: name!, value: rest.join('='), url: u.origin }]); }
      const page = await ctx.newPage();
      let errors: string[] = [];
      page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e: Error) => errors.push(e.message));
      page.on('response', (r: { status(): number; url(): string }) => { if (r.status() >= 500 && r.url().startsWith(u.origin)) errors.push(`서버 오류 ${r.status()}`); });
      let snap = {} as PageSnapshot;
      let tries = 0;
      do {
        tries++;
        errors = [];
        await page.goto(url, { waitUntil: 'load', timeout: 45_000 }).catch((e: Error) => errors.push(`불러오기 실패: ${e.message.split('\n')[0]}`));
        await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
        const lens: number[] = [];
        for (let t = 0; t <= SETTLE_MAX_MS && !isSettled(lens); t += SETTLE_POLL_MS) { await page.waitForTimeout(SETTLE_POLL_MS); lens.push(await page.evaluate(() => document.body.innerText.length).catch(() => 0) as number); }
        if (expand) {
          const opened = await page.evaluate((n: number) => { const d = document.querySelectorAll('details')[n - 1] as HTMLDetailsElement | undefined; if (!d) return false; d.open = true; return true; }, expand).catch(() => false);
          if (!opened) errors.push(`펼칠 ${expand}번째 항목이 없어요`);
          await page.waitForTimeout(SETTLE_POLL_MS);
        }
        const lines = await page.evaluate(COLLECT_LINES).catch(() => []) as PageSnapshot['lines'];
        snap = { ...(await page.evaluate(COLLECT_PAGE) as Omit<PageSnapshot, 'errors'>), errors: [...errors], lines } as PageSnapshot;
        if (onlyTransientErrors(errors) && tries < MAX_LOAD_TRIES) await page.waitForTimeout(3_000 * tries);
      } while (onlyTransientErrors(errors) && tries < MAX_LOAD_TRIES);
      if (tries > 1) console.log(`  ${vp.name}: 서버가 일시적으로 오류를 내서 ${tries}번 불러왔어요${onlyTransientErrors(errors) ? ' (끝까지 서버 오류 — 화면 문제가 아니라 허브 상태)' : ''}`);
      const prefix = `${tag ? `${tag}-` : ''}${urls.length > 1 ? `p${n + 1}-` : ''}${vp.name}`;
      const pageLabel = urls.length > 1 ? `화면 ${n + 1}` : '';
      if (sections) {
        const pane = await page.evaluate(COLLECT_SCROLLER) as { inPane: boolean; maxScroll: number; details: number };
        const stops = scrollStops(pane.maxScroll, sections);
        const seen = new Set<string>();
        for (const [k, y] of stops.entries()) {
          await page.evaluate(`(${SCROLL_TO})(${y}, ${pane.inPane})`);
          await page.waitForTimeout(SETTLE_POLL_MS);
          for (const sel of expectVisible) if (await page.evaluate(`(${IS_ON_SCREEN})(${JSON.stringify(sel)})`)) seen.add(sel);
          const lines = await page.evaluate(COLLECT_LINES).catch(() => []) as PageSnapshot['lines'];
          const look = { ...(await page.evaluate(COLLECT_PAGE) as Omit<PageSnapshot, 'errors'>), errors: [...snap.errors], lines } as PageSnapshot;
          const shot = `${prefix}-s${k + 1}-of-${stops.length}.png`;
          await page.screenshot({ path: path.join(out, shot) });
          const issues = judgeSnapshot(look, vp.name, { noLiveSocket });
          if (k === stops.length - 1) for (const sel of expectVisible) if (!seen.has(sel)) issues.push({ kind: 'empty', text: `${vp.name}: 위에서 아래까지 훑어도 ${sel} 가 화면에 한 번도 안 보여요` });
          pages.push({ page: pageLabel, viewport: vp.name, shot, issues, section: `${k + 1}/${stops.length}`, details: pane.details });
        }
      } else {
        const name = `${prefix}${expand ? `-open${expand}` : ''}.png`;
        await page.screenshot({ path: path.join(out, name), fullPage: true });
        pages.push({ page: pageLabel, viewport: vp.name, shot: name, issues: judgeSnapshot(snap, vp.name, { noLiveSocket }) });
      }
      await ctx.close();
    }
  }
} finally { await browser.close(); }

const result = summarize(pages, round, new Date().toISOString());
await fs.writeFile(path.join(out, RESULT_FILE), JSON.stringify(result, null, 2) + '\n');
console.log(`화면 검증 ${result.pass ? '통과' : '실패'} (${round}번째 실행) — 샷 ${pages.map((p) => p.shot).join(', ')}`);
if (sections) console.log(`  구간 ${pages.length}개 (폭 ${viewports.length} × 구간 ${sections}) · 펼침 항목 ${Math.max(0, ...pages.map((p) => p.details ?? 0))}개`);
for (const f of result.failed) console.log(`  - ${f}`);
if (result.exhausted) console.log('  고칠 기회를 다 썼어요: 더 고치지 말고 REPORT 에 위 줄을 적고 STATUS: PARTIAL 로 닫으세요.');
process.exit(result.pass ? 0 : 1);
