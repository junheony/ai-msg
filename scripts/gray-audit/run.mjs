#!/usr/bin/env node
/**
 * 회색 감사 (렌더링 기준): 빌드된 dist/ui 를 읽기 전용 preview 로 띄우고 모든 탭 × 폭을 열어
 *   ① 화면 픽셀 — 면·선·막대·아이콘에 채도<0.12, 0.15<밝기<0.85 인 한 색이 10px 넘게 이어지면 회색 (글자는 제외)
 *   ② 계산된 색 — 글자·배경·테두리·그림자·svg fill/stroke 를 알파·opacity 까지 배경에 합성해 같은 기준으로 (모든 <details> 열고, 버튼은 hover 도)
 * 하나라도 있으면 exit 1 — 어느 요소(선택자·색·글자)인지 같이 찍는다. 사진·영상(img/video/canvas)은 내용이라 세지 않는다.
 *
 *   node scripts/gray-audit/run.mjs [--tabs home,quant] [--widths 1440,1280] [--out dir] [--no-hover] [--shots dir] [--hash '#wiki=doc:bots/ai-msg.md']
 *   --selftest: 회색 요소를 일부러 넣어 감사가 실제로 잡는지 확인 (잡으면 exit 1)
 * 필요: `npm run build` 의 dist/ui, playwright(chromium). 없으면 --if-possible 일 때만 조용히 통과.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findPlaywright } from '../find-playwright.mjs';
import { HOVER_SEL, analyse, hoverProbe, probe } from './lib.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(`--${n}`);
const repo = fileURLToPath(new URL('../../', import.meta.url));
const TABS = (opt('tabs', 'home,msg,quant,nexus,ops,trading,video,game,products,updown,x,telegram,blog,artist,stable,payback,stock,research,design,wiki')).split(',');
const WIDTHS = opt('widths', '1440').split(',').map(Number);
const outDir = opt('out', path.join(os.tmpdir(), 'msg-gray-audit'));
const shots = opt('shots', '');
const hash = opt('hash', '');
const soft = flag('if-possible');
const skip = (why) => { if (soft) { console.log(`gray-audit: 건너뜀 — ${why}`); process.exit(0); } console.error(`gray-audit: ${why}`); process.exit(2); };

try { await fs.access(path.join(repo, 'dist/ui/index.html')); } catch { skip('dist/ui 가 없음 (npm run build 먼저)'); }
const pwPath = findPlaywright();
if (!pwPath) skip('playwright 를 찾지 못함');
const { chromium } = await import(pathToFileURL(pwPath).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
let exe;
try { const shell = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1); if (shell) exe = path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell'); } catch { /* use the default */ }
let browser;
try { browser = await chromium.launch(exe ? { executablePath: exe } : {}); } catch (e) { skip(`chromium 을 못 띄움 (${String(e).split('\n')[0]})`); }

await fs.mkdir(outDir, { recursive: true });
const snap = path.join(outDir, 'snapshot.json');
const gen = spawnSync('npx', ['tsx', 'scripts/overview-tabs-snapshot.ts', snap], { cwd: repo, encoding: 'utf8' });
if (gen.status !== 0) skip(`스냅샷을 못 만듦: ${(gen.stderr || gen.stdout).slice(-200)}`);
const port = 51600 + Math.floor(Math.random() * 300);
const server = spawn('npx', ['tsx', 'scripts/gray-audit/preview.ts', snap], { cwd: repo, env: { ...process.env, OTA_PORT: String(port) }, stdio: 'ignore' });
const stop = () => { try { server.kill('SIGTERM'); } catch { /* gone */ } };
process.on('exit', stop);
let up = false;
for (let i = 0; i < 80 && !up; i++) { await new Promise((r) => setTimeout(r, 500)); up = await fetch(`http://127.0.0.1:${port}/api/me`).then((r) => r.ok, () => false); }
if (!up) { stop(); skip('preview 가 안 뜸'); }

const report = { at: new Date().toISOString(), widths: WIDTHS, tabs: {}, computed: 0, pixels: 0, media: 0 };
for (const W of WIDTHS) for (const mode of TABS) {
  const page = await browser.newPage({ viewport: { width: W, height: 900 }, deviceScaleFactor: 1 });
  await page.addInitScript((m) => { localStorage.setItem('deck.hubMode', m); }, mode);
  await page.goto(`http://127.0.0.1:${port}/${hash}`, { waitUntil: 'load', timeout: 90_000 }).catch(() => {});
  await page.waitForTimeout(3500);
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  await page.waitForTimeout(400);
  if (flag('selftest')) await page.evaluate(() => { document.body.insertAdjacentHTML('afterbegin', '<div style="position:fixed;left:20px;top:20px;z-index:99999;width:60px;height:40px;background:#777;border:2px solid #999"></div><span style="position:fixed;left:100px;top:20px;z-index:99999;color:rgba(244,247,255,.45)">selftest</span>'); });
  let rows = await page.evaluate(probe);
  if (!flag('no-hover')) {
    const n = await page.evaluate((s) => document.querySelectorAll(s).length, HOVER_SEL);
    for (let i = 0; i < Math.min(n, 120); i++) {
      const h = await page.evaluateHandle(([s, i]) => document.querySelectorAll(s)[i], [HOVER_SEL, i]);
      const el = h.asElement(); if (!el) continue;
      const box = await el.boundingBox().catch(() => null); if (!box || box.width < 2 || box.height < 2) continue;
      await el.hover({ timeout: 800 }).catch(() => {});
      rows = rows.concat(await page.evaluate(hoverProbe, el).catch(() => []));
    }
    await page.mouse.move(0, 0);
  }
  // animations frozen at frame 0 (a pop-in check mark at opacity 0) are not text that stays dimmed
  rows = rows.filter((r) => !(r.kind === 'text-opacity' && r.color === 'rgba(0,0,0,0)'));
  const uniq = [...new Map(rows.map((r) => [`${r.sel}|${r.kind}|${r.color}`, r])).values()];
  const tall = await page.evaluate(() => { let m = 0; for (const el of document.querySelectorAll('main, .hub-main, .hub-page, .hub-body, .hub-shell')) m = Math.max(m, el.scrollHeight); return Math.max(m, document.documentElement.scrollHeight); });
  await page.setViewportSize({ width: W, height: Math.max(900, Math.min(3600, tall + 40)) });
  await page.waitForTimeout(400);
  const buf = await page.screenshot();
  if (shots) { await fs.mkdir(shots, { recursive: true }); await fs.writeFile(path.join(shots, `${mode}-${W}.png`), buf); }
  const px = await page.evaluate(`(${analyse.toString()})(${JSON.stringify(buf.toString('base64'))})`);
  const flat = px.groups.filter((g) => !g.media);
  const key = `${mode}@${W}`;
  report.tabs[key] = { computed: uniq, pixels: flat.slice(0, 30), mediaPx: px.groups.filter((g) => g.media).reduce((s, g) => s + g.n, 0) };
  report.computed += uniq.length; report.pixels += flat.reduce((s, g) => s + g.n, 0); report.media += report.tabs[key].mediaPx;
  console.log(`${key.padEnd(14)} 계산된 색 ${String(uniq.length).padStart(3)} · 화면 픽셀 ${String(flat.reduce((s, g) => s + g.n, 0)).padStart(5)}${report.tabs[key].mediaPx ? ` (사진·영상 ${report.tabs[key].mediaPx}px 제외)` : ''}`);
  await page.close();
}
await browser.close();
stop();
await fs.writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
const bad = report.computed + report.pixels;
if (bad) {
  console.error(`\ngray-audit: 회색 ${report.computed}곳(계산된 색) · ${report.pixels}px(화면) — 자세히: ${path.join(outDir, 'report.json')}`);
  for (const [k, t] of Object.entries(report.tabs)) {
    for (const r of t.computed.slice(0, 4)) console.error(`  ${k} ${r.kind} ${r.sel} ${r.color} "${r.text}" ${r.extra ?? ''}`);
    for (const g of t.pixels.slice(0, 4)) console.error(`  ${k} 픽셀 ${g.sel} rgb(${g.px}) ${g.n}px 글자색 ${g.color} 배경 ${g.bg} 테두리 ${g.border}`);
  }
  console.error('  고치는 법: 남색 잉크 토큰(--muted/--line/--track/--accent-soft …). 겹친 반투명은 불투명한 색(color-mix(in srgb, var(--accent) 24%, var(--panel)))으로.');
  process.exit(1);
}
console.log('gray-audit: 회색 없음 (계산된 색 0 · 화면 픽셀 0)');
