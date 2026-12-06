// design-lint — `npm run test:design`: the designer's nine repeat findings, measured on every hub tab at 360 · 390 · 980 · 1440 · 1920
// (src/server/hub/controls/design-lint.ts has the rules and why each one is there).
//
//   npm run build && npm run test:design -- [--widths 360,1440] [--out <folder>] [--shots] [--tabs overview,quant] [--url <address> …] [--base <hub url>] [--no-static] [--expand N] [--sections N]
//
// Without --base it serves this checkout's dist/ui itself on a free 127.0.0.1 port and passes GET/HEAD for /api and /lab to
// the live hub (DESIGN_API, default http://127.0.0.1:9320) — any other method gets 405 and the WebSocket is refused, so the
// run can only read. The server lives inside this process and stops with it. The login cookie is derived from
// ~/.config/deck/token inside this process and never printed.
// --url pages (a studio page, a preview) are checked instead of the hub tabs; --tabs picks hub tabs (names as devtext-scan).
// --expand N: before measuring, open the N-th (1-based) <details> on every page, so the unfolded state is linted (none there = 열지 못함).
// --sections N: look at the pane the page scrolls in N times from top to bottom and judge each look (tabs.json gets one row per look, with `section`); a violation seen in several looks is listed once.
// --widths also takes 1060 (the Mac app window, 1024–1100), which is not in the default five.
// The source font check (scripts/lint-font-size.mjs, `lint:font`) runs first and joins the same list as source "static".
//
// Writes <out>/violations.json ({ rule, tab, viewport, selector, measured, expected, message }[]), <out>/warnings.json
// (tabular-nums, not failing), <out>/design-lint.md (readable list) and <out>/tabs.json (which tabs opened, which did not and why).
// Exit 0 = no violations, 1 = violations (--sweep: only new ones outside the baseline; 0 with DESIGN_LINT_REPORT_ONLY=1), 2 = could not run.
//
// --sweep (`npm run test:design:sweep`, 2026-11-19): the 좁은 칸 전수 검사 — every tab at 390 / 1024 / 1280 / 1440 with every
// fold (<details>) open, judged by layout-sweep.ts (narrow-tall · short-lines · half-empty) plus sideways overflow and the 12px
// floor. Writes <out>/sweep.json and, for each screen with a finding, <out>/shots/<tab>-<width>.png with the hits outlined.
// A tab with almost no text is listed as 검사 못 함 (no data), never as a pass. Heavy: once a day and at a job's end.
// Baseline (2026-11-20): findings already known are frozen in scripts/design-sweep-baseline.json; the sweep exits 1 only on a
// finding outside it (sweepKey in layout-sweep.ts) and lists the frozen ones that went away. `--update-baseline` rewrites the
// file from this run (for the tabs × widths it ran — the others are kept). `--baseline <file>` points elsewhere.
import { findPlaywright } from './find-playwright.mjs';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cookieValueFor, COOKIE_NAME } from '../src/server/auth';
import { COLLECT_LINES, COLLECT_PAGE, COLLECT_SCROLLER, SCROLL_TO, scrollStops, WIDTH_1060, type PageSnapshot, type ScreenLine } from '../src/server/hub/controls/screen-check';
import { COLLECT_LAYOUT, SWEEP_RULES, againstBaseline, judgeLayout, marksOf, type LayoutSnapshot } from '../src/server/hub/controls/layout-sweep';
import { COLLECT_DESIGN, DESIGN_RULES, formatViolations, staticFontViolations, tabularWarnings, tally, judgeDesign, type DesignSnapshot, type Violation, type Warning } from '../src/server/hub/controls/design-lint';
// @ts-expect-error — plain .mjs, no types
import { lint as lintFont } from './lint-font-size.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const vals = (k: string): string[] => args.flatMap((a, i) => (a === `--${k}` && args[i + 1] ? [args[i + 1]!] : []));
const out = path.resolve(vals('out')[0] ?? path.join(repo, 'dist', 'design-lint'));
const urls = vals('url');
const only = vals('tabs')[0]?.split(',');
const expandRaw = vals('expand')[0];
const sectionsRaw = vals('sections')[0];
const sections = sectionsRaw === undefined ? 0 : Number(sectionsRaw);
const expand = expandRaw === undefined ? 0 : Number(expandRaw);
const api = process.env.DESIGN_API ?? 'http://127.0.0.1:9320';
const reportOnly = process.env.DESIGN_LINT_REPORT_ONLY === '1';
const wait = Number(process.env.DESIGN_LINT_WAIT) || 2500;

/** [name, path+query, hash] — the tabs of scripts/devtext-scan.ts, plus 라이브 프로덕트 · Payback · Stock Terminal. */
const ALL_TABS: [string, string, string][] = [
  ['overview', '/?hub=home', ''], ['terminal', '/?hub=msg', ''], ['nexus', '/?hub=nexus', ''],
  ['trading', '/?hub=trading', ''], ['trading-entry', '/?hub=trading', '#entry'], ['trading-flow', '/?hub=trading', '#flow'],
  ['trading-teardown', '/?hub=trading', '#pump'], ['trading-lab', '/?hub=trading', '#lab=home'],
  ['quant', '/?hub=quant', ''], ['video', '/?hub=video', ''], ['game', '/?hub=game', ''], ['products', '/?hub=products', ''], ['ops', '/?hub=ops', ''], ['updown', '/?hub=updown', ''],
  ['blog', '/?hub=blog', ''], ['artist', '/?hub=artist', ''], ['x', '/?hub=x', ''], ['telegram', '/?hub=telegram', ''], ['stable', '/?hub=stable', ''],
  ['payback', '/?hub=payback', ''], ['stock', '/?hub=stock', ''],
  ['research', '/?hub=research', ''], ['design', '/?hub=design', ''],
];
const sweep = args.includes('--sweep');
const baselineFile = path.resolve(vals('baseline')[0] ?? path.join(repo, 'scripts', 'design-sweep-baseline.json'));
// 1100 (2026-11-20 디자이너 검수): the Mac app window the owner uses sits around 1000~1100. `--widths 1100,1440` runs only those.
const onlyWidths = new Set(vals('widths').flatMap((v) => v.split(',')).filter(Boolean));
const DEFAULT_VPS = [{ name: '360', width: 360, height: 780 }, { name: '390', width: 390, height: 844 }, { name: '980', width: 980, height: 800 }, { name: '1440', width: 1440, height: 900 }, { name: '1920', width: 1920, height: 1080 }];
const VPS = (sweep
  ? [{ name: '390', width: 390, height: 844 }, { name: '1024', width: 1024, height: 800 }, { name: '1100', width: 1100, height: 800 }, { name: '1280', width: 1280, height: 800 }, { name: '1440', width: 1440, height: 900 }]
  // 병목 개편(2026-11-22): 기본 검사 폭은 360 · 390 · 980 · 1440 · 1920 다섯 개
  : [...DEFAULT_VPS, ...(onlyWidths.has('1060') ? [WIDTH_1060] : [])]).filter((vp) => onlyWidths.size === 0 || onlyWidths.has(vp.name));
/** sweep: what each screen showed — opened, how much text (too little = 검사 못 함), its findings */
const screens: { tab: string; viewport: string; opened: boolean; chars: number; checked: boolean; why?: string; findings: number; shot?: string }[] = [];
const sweepFound: Violation[] = [];

const fail = (why: string): never => { console.error(`디자인 린트를 돌리지 못했어요: ${why}`); process.exit(2); };
if (expandRaw !== undefined && !(Number.isInteger(expand) && expand >= 1)) fail('--expand 는 1 이상의 정수');
if (sectionsRaw !== undefined && !(Number.isInteger(sections) && sections >= 2)) fail('--sections 는 2 이상의 정수');

// ── playwright + chromium, found the way screen-verify finds them (no install into the shared node_modules)
const pw = findPlaywright();
if (!pw) fail('playwright 를 찾지 못함 (SCREEN_PLAYWRIGHT=<playwright/index.mjs 경로>)');
const { chromium } = await import(pathToFileURL(path.resolve(pw!)).href);
let executablePath = process.env.SCREEN_CHROMIUM;
if (!executablePath) {
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(os.homedir(), '.cache/ms-playwright');
  const builds = (await fs.readdir(cache).catch(() => [])).filter((n) => /^chromium(?:_headless_shell)?-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]) || Number(b.includes('headless')) - Number(a.includes('headless')));
  for (const b of builds) {
    const c = path.join(cache, b, b.includes('headless') ? 'chrome-headless-shell-linux64/chrome-headless-shell' : 'chrome-linux64/chrome');
    if (await fs.access(c).then(() => true, () => false)) { executablePath = c; break; }
  }
}

// DESIGN_LINT_TOKEN_FILE: a preview's own throwaway token (a separate QA host), so the owner's login token is never read for it
const token = (await fs.readFile(process.env.DESIGN_LINT_TOKEN_FILE || path.join(os.homedir(), '.config/deck/token'), 'utf8').catch(() => '')).trim();
const cookie = token ? `${COOKIE_NAME}=${cookieValueFor(token)}` : '';

// ── the read-only preview: dist/ui as files, GET/HEAD /api and /lab passed to the hub, nothing else
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function previewServer(uiDir: string, upstream: string, upstreamCookie: string): http.Server {
  const up = new URL(upstream);
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    if (u.pathname.startsWith('/api/') || /^\/lab(\/|$)/.test(u.pathname)) {
      const p = http.request({ host: up.hostname, port: up.port, path: u.pathname + u.search, method: req.method, headers: { accept: req.headers.accept ?? '*/*', host: up.host, ...(upstreamCookie ? { cookie: upstreamCookie } : {}) } }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
      p.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      p.setTimeout(30_000, () => p.destroy());
      p.end();
      return;
    }
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    let file = path.resolve(uiDir, rel || 'index.html');
    if (!file.startsWith(uiDir + path.sep)) { res.writeHead(403).end(); return; }
    const st = await fs.stat(file).catch(() => null);
    if (!st?.isFile()) file = path.join(uiDir, 'index.html'); // client routes
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).pipe(res);
  });
  server.on('upgrade', (_req, socket) => socket.destroy()); // no WebSocket: it could send, not just read
  return server;
}

let base = vals('base')[0];
let server: http.Server | null = null;
if (!base && !urls.length) {
  const uiDir = path.join(repo, 'dist', 'ui');
  if (!(await fs.access(path.join(uiDir, 'index.html')).then(() => true, () => false))) fail('dist/ui 가 없음 — 먼저 npm run build');
  server = previewServer(uiDir, api, cookie);
  await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  console.log(`미리보기: ${base} (dist/ui, 허브 읽기 전용 GET)`);
}

// ── 1. the source check (lint:font), joined as "static"
const violations: Violation[] = [];
const warnings: Warning[] = [];
if (!args.includes('--no-static')) {
  const hits = lintFont([path.join(repo, 'src')]) as { file: string; line: number; what: string; value: string; px: number }[];
  violations.push(...staticFontViolations(hits, (f) => path.relative(repo, f)));
  console.log(`정적 글자 크기 검사(lint:font): ${hits.length}건`);
}

// ── 2. every tab at every width (360 · 390 · 980 · 1440 · 1920 by default)
type Target = { tab: string; url: string };
const targets: Target[] = urls.length
  ? urls.map((u, i) => ({ tab: urls.length > 1 ? `화면 ${i + 1}` : '화면', url: u }))
  : ALL_TABS.filter(([n]) => !only || only.includes(n)).map(([tab, p, h]) => ({ tab, url: base + p + h }));
const tabs: { tab: string; viewport: string; opened: boolean; why?: string; apiErrors: number; violations: number; section?: string; details?: number }[] = [];

await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
try {
  for (const vp of VPS) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    // an outside page (--base / --url) gets the cookie in the browser; the own preview adds it on the server side
    if (cookie && !server) for (const t of targets) await ctx.addCookies([{ name: COOKIE_NAME, value: cookie.split('=').slice(1).join('='), url: new URL(t.url).origin }]).catch(() => {});
    const page = await ctx.newPage();
    for (const t of targets) {
      let apiErrors = 0;
      const onResp = (r: { status(): number; url(): string }) => { if (r.status() >= 400 && /\/api\//.test(r.url())) apiErrors++; };
      page.on('response', onResp);
      let why = '';
      const resp = await page.goto(t.url, { waitUntil: 'load', timeout: 45_000 }).catch((e: Error) => { why = `불러오기 실패: ${e.message.split('\n')[0]}`; return null; });
      if (resp && resp.status() >= 400) why = `HTTP ${resp.status()}`;
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(wait);
      page.off('response', onResp);
      if (!why && await page.locator('input[type=password]').count().catch(() => 0)) why = '로그인 화면이 나옴(로그인 쿠키 없음 또는 만료)';
      if (why) { tabs.push({ tab: t.tab, viewport: vp.name, opened: false, why, apiErrors, violations: 0 }); console.log(`  ${t.tab} ${vp.name}: 열지 못함 — ${why}`); continue; }
      if (expand) {
        const opened = await page.evaluate((n: number) => { const d = document.querySelectorAll('details')[n - 1] as HTMLDetailsElement | undefined; if (!d) return false; d.open = true; return true; }, expand).catch(() => false);
        if (!opened) { why = `펼칠 ${expand}번째 항목이 없어요`; tabs.push({ tab: t.tab, viewport: vp.name, opened: false, why, apiErrors, violations: 0 }); console.log(`  ${t.tab} ${vp.name}: 열지 못함 — ${why}`); continue; }
        await page.waitForTimeout(700);
      }
      // a tab that redirects while it settles destroys the context: read again once it is still
      const read = async () => ({ d: await page.evaluate(COLLECT_DESIGN) as DesignSnapshot, p: await page.evaluate(COLLECT_PAGE) as PageSnapshot, l: await page.evaluate(COLLECT_LINES) as ScreenLine[] });
      const got = await read().catch(async () => { await page.waitForTimeout(2500); return read().catch((e: unknown) => { why = `읽지 못함: ${String(e).split('\n')[0]!.slice(0, 120)}`; return null; }); });
      if (!got) { tabs.push({ tab: t.tab, viewport: vp.name, opened: false, why, apiErrors, violations: 0 }); console.log(`  ${t.tab} ${vp.name}: 열지 못함 — ${why}`); continue; }
      if (sweep) {
        // every fold open, then the layout rules; overflow and the 12px floor from the design judge
        await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; }).catch(() => {});
        await page.waitForTimeout(700);
        const lay = await page.evaluate(COLLECT_LAYOUT).catch(() => null) as LayoutSnapshot | null;
        const again = await read().catch(() => got);
        const chars = await page.evaluate(() => (document.querySelector('.hub-page, main, [role=main]') ?? document.body).textContent?.replace(/\s/g, '').length ?? 0).catch(() => 0);
        const found = [
          ...(lay ? judgeLayout(lay, t.tab, vp.name) : []),
          ...judgeDesign(again.d, again.p, again.l, t.tab, vp.name).filter((v) => v.rule === 'no-overflow' || v.rule === 'font-min-12'),
        ];
        sweepFound.push(...found);
        let shot: string | undefined;
        if (found.length) {
          await fs.mkdir(path.join(out, 'shots'), { recursive: true });
          const marks = lay ? marksOf(lay) : [];
          await page.evaluate((ms: string[]) => {
            const st = document.createElement('style');
            st.textContent = ms.map((m) => `[data-sweep="${m}"]`).join(',') + '{outline:2px solid #ff4d4f !important;outline-offset:1px}';
            document.head.appendChild(st);
            document.querySelector(ms.map((m) => `[data-sweep="${m}"]`).join(',') || 'body')?.scrollIntoView({ block: 'center' });
          }, marks).catch(() => {});
          await page.waitForTimeout(300);
          shot = path.join('shots', `${t.tab}-${vp.name}.png`);
          await page.screenshot({ path: path.join(out, shot) }).catch(() => { shot = undefined; });
        }
        const checked = chars >= 200;
        screens.push({ tab: t.tab, viewport: vp.name, opened: true, chars, checked, ...(checked ? {} : { why: '화면에 글자가 거의 없음(자료 없음) — 통과로 치지 않음' }), findings: found.length, ...(shot ? { shot } : {}) });
        console.log(`  ${t.tab} ${vp.name}: 좁은 칸 검사 ${found.length}건${checked ? '' : ' (검사 못 함: 자료 없음)'}`);
        continue;
      }
      if (sections) {
        const pane = await page.evaluate(COLLECT_SCROLLER) as { inPane: boolean; maxScroll: number; details: number };
        const stops = scrollStops(pane.maxScroll, sections);
        for (const [k, y] of stops.entries()) {
          await page.evaluate(`(${SCROLL_TO})(${y}, ${pane.inPane})`);
          await page.waitForTimeout(300);
          const look = await read().catch(() => got);
          const seenKeys = new Set(violations.map((v) => `${v.rule}|${v.tab}|${v.viewport}|${v.selector}|${v.measured}`));
          const vs = judgeDesign(look.d, look.p, look.l, t.tab, vp.name);
          violations.push(...vs.filter((v) => !seenKeys.has(`${v.rule}|${v.tab}|${v.viewport}|${v.selector}|${v.measured}`)));
          if (k === 0) warnings.push(...tabularWarnings(look.d, t.tab, vp.name));
          tabs.push({ tab: t.tab, viewport: vp.name, opened: true, apiErrors, violations: vs.length, section: `${k + 1}/${stops.length}`, details: pane.details });
          console.log(`  ${t.tab} ${vp.name} 구간 ${k + 1}/${stops.length}: ${vs.length}건`);
        }
        await page.evaluate(`(${SCROLL_TO})(0, ${pane.inPane})`);
      } else {
        const vs = judgeDesign(got.d, got.p, got.l, t.tab, vp.name);
        violations.push(...vs);
        warnings.push(...tabularWarnings(got.d, t.tab, vp.name));
        tabs.push({ tab: t.tab, viewport: vp.name, opened: true, apiErrors, violations: vs.length });
        console.log(`  ${t.tab} ${vp.name}: ${vs.length}건${apiErrors ? ` (자료 요청 실패 ${apiErrors}번)` : ''}`);
      }
      if (args.includes('--shots')) {
        // the hub fills the window and scrolls inside its own pane, so a full-page shot stops at the first screen: grow the
        // window to the tallest inner scroller (after judging, so the measurements above are of the real window), shoot, put it back
        const extraOf = () => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll<HTMLElement>('.hub-main, body *')]
          .filter((el) => !el.closest('.sidebar, nav, aside') && /(auto|scroll)/.test(getComputedStyle(el).overflowY)).map((el) => el.scrollHeight - el.clientHeight))).catch(() => 0);
        let h = vp.height;
        for (let i = 0, extra = await extraOf(); i < 3 && extra > 0 && h < 12_000; i++, extra = await extraOf()) {
          h = Math.min(h + extra, 12_000);
          await page.setViewportSize({ width: vp.width, height: h });
          await page.waitForTimeout(800);
        }
        await page.screenshot({ path: path.join(out, `${t.tab}-${vp.name}.png`), fullPage: true }).catch(() => {});
        if (h !== vp.height) await page.setViewportSize({ width: vp.width, height: vp.height });
      }
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  server?.close();
}

// ── 3. the lists
if (sweep) {
  for (const x of tabs) if (!x.opened) screens.push({ tab: x.tab, viewport: x.viewport, opened: false, chars: 0, checked: false, why: x.why, findings: 0 });
  const byRule = Object.fromEntries(Object.keys({ ...SWEEP_RULES, 'no-overflow': 0, 'font-min-12': 0 }).map((k) => [k, sweepFound.filter((v) => v.rule === k).length]));
  const notChecked = screens.filter((x) => !x.checked);
  await fs.writeFile(path.join(out, 'sweep.json'), JSON.stringify({ at: new Date().toISOString(), base, viewports: VPS.map((v) => v.name), total: sweepFound.length, byRule, screens, notChecked: notChecked.map((x) => `${x.tab} ${x.viewport}`), violations: sweepFound.map(({ source: _s, ...v }) => v) }, null, 1) + '\n');
  const label = (r: string) => (SWEEP_RULES as Record<string, { label: string }>)[r]?.label ?? DESIGN_RULES[r as keyof typeof DESIGN_RULES]?.label ?? r;
  await fs.writeFile(path.join(out, 'sweep.md'), [
    `# 좁은 칸 전수 검사 — ${sweepFound.length}건`, '',
    `규칙별: ${Object.entries(byRule).map(([k, n]) => `${label(k)} ${n}`).join(' · ')}`,
    `검사 못 함: ${notChecked.map((x) => `${x.tab} ${x.viewport}(${x.why})`).join(', ') || '없음'}`, '',
    ...sweepFound.map((v) => `- [${v.tab} ${v.viewport}] ${label(v.rule)} — ${v.message} · ${v.measured} · \`${v.selector}\`${v.count ? ` ×${v.count}` : ''}`),
  ].join('\n') + '\n');
  console.log(`\n좁은 칸 전수 검사: ${sweepFound.length}건 (${Object.entries(byRule).map(([k, n]) => `${k} ${n}`).join(', ')}) · 검사 못 함 ${notChecked.length} · 결과 ${path.join(out, 'sweep.json')}`);
  // the baseline, for the tabs this run covered (a --tabs run neither fails nor forgets the others)
  const ran = new Set(screens.map((x) => `${x.tab} | ${x.viewport}`));
  const ofRan = (k: string) => ran.has(k.split(' | ').slice(1, 3).join(' | '));
  const frozen: string[] = await fs.readFile(baselineFile, 'utf8').then((t) => (JSON.parse(t) as { keys: string[] }).keys, () => []);
  const cmp = againstBaseline(sweepFound, frozen.filter(ofRan));
  if (args.includes('--update-baseline')) {
    const keys = [...new Set([...frozen.filter((k) => !ofRan(k)), ...cmp.keys])].sort();
    await fs.writeFile(baselineFile, JSON.stringify({ at: new Date().toISOString(), note: '좁은 칸 전수 검사 기준선 — 이미 아는 건. 새 건만 실패. 고치면 --update-baseline 으로 줄일 것', total: keys.length, keys }, null, 1) + '\n');
    console.log(`기준선을 다시 썼어요: ${keys.length}건 → ${baselineFile}`);
    process.exit(0);
  }
  await fs.writeFile(path.join(out, 'sweep-baseline.json'), JSON.stringify({ baseline: baselineFile, fresh: cmp.fresh.map(({ source: _s, ...v }) => v), gone: cmp.gone }, null, 1) + '\n');
  console.log(`기준선 대비: 새 건 ${cmp.fresh.length} · 사라진 건 ${cmp.gone.length} (기준선 ${frozen.length}건)`);
  for (const v of cmp.fresh) console.log(`  새 건 [${v.tab} ${v.viewport}] ${label(v.rule)} — ${v.measured} · ${v.selector}`);
  if (cmp.gone.length) console.log(`  사라진 건은 고쳐진 것 — --update-baseline 으로 기준선을 줄여 주세요`);
  process.exit(cmp.fresh.length && !reportOnly ? 1 : 0);
}
const strip = ({ source: _s, ...v }: Violation) => v;
await fs.writeFile(path.join(out, 'violations.json'), JSON.stringify(violations.map((v) => ({ ...strip(v), source: v.source })), null, 1) + '\n');
await fs.writeFile(path.join(out, 'warnings.json'), JSON.stringify(warnings, null, 1) + '\n');
await fs.writeFile(path.join(out, 'tabs.json'), JSON.stringify(tabs, null, 1) + '\n');
const t = tally(violations);
const md = [
  `# 디자인 린트 결과 — 위반 ${t.total}건`,
  '',
  `규칙별: ${Object.entries(DESIGN_RULES).map(([k, r]) => `${r.label} ${t.byRule[k] ?? 0}`).join(' · ')}`,
  `뷰포트별: ${Object.entries(t.byViewport).map(([k, n]) => `${k === '-' ? '소스' : k} ${n}`).join(' · ')}`,
  `탭별: ${Object.entries(t.byTab).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ')}`,
  `열지 못한 탭: ${tabs.filter((x) => !x.opened).map((x) => `${x.tab} ${x.viewport}(${x.why})`).join(', ') || '없음'}`,
  `참고(실패 아님) tabular-nums: ${warnings.length}건`,
  '',
  ...formatViolations(violations),
];
await fs.writeFile(path.join(out, 'design-lint.md'), md.join('\n') + '\n');
console.log(`\n디자인 린트: 위반 ${t.total}건 (${Object.entries(t.byRule).map(([k, n]) => `${k} ${n}`).join(', ') || '없음'}) · 열지 못함 ${tabs.filter((x) => !x.opened).length} · 결과 ${path.join(out, 'violations.json')}`);
process.exit(t.total && !reportOnly ? 1 : 0);
