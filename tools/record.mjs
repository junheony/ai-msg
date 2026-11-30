import { execFileSync } from 'node:child_process';
import { chromium } from '/home/max/bbai-codex/neon-apex-wt-merge-main/node_modules/playwright/index.mjs';
const [,, html, dir, shortOut, evidenceFile] = process.argv;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 540, height: 960 }, recordVideo: { dir, size: { width: 540, height: 960 } } });
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', e => errs.push(String(e)));
await p.goto('file://' + html); await p.waitForTimeout(3000);
await p.screenshot({ path: `${dir}/menu.png` });
await p.keyboard.press('Enter'); await p.keyboard.press('Space'); await p.waitForTimeout(3000);
await p.keyboard.down('ArrowUp');
const t0 = Date.now();
for (let i = 0; i < 6; i++) {
  await p.keyboard.down('ArrowLeft'); await p.waitForTimeout(500); await p.keyboard.up('ArrowLeft');
  await p.waitForTimeout(900);
  await p.keyboard.down('ArrowRight'); await p.waitForTimeout(500); await p.keyboard.up('ArrowRight');
  if (i === 2) { await p.keyboard.down('Shift'); await p.keyboard.press('Space'); }
  await p.waitForTimeout(900);
}
await p.screenshot({ path: `${dir}/run.png` });
console.log('playMs', Date.now() - t0, 'pageerrors', errs.length);
const webm = await p.video().path();
await ctx.close(); await b.close();
if (shortOut) execFileSync('bash', [new URL('./make_short.sh', import.meta.url).pathname, webm, shortOut, evidenceFile ?? ''], { stdio: 'inherit' });
