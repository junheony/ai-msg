// r11: fold shots + detail parts (crops past 6000px). usage: node scripts/_r11-capture.mjs <base> <out> <set>
//   set = fold | detail | all
import fs from "node:fs/promises"; import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url";
const [base, out, setArg = "all"] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:51\d{3}\/?$/.test(base ?? "")) throw new Error("loopback preview only");
await fs.mkdir(out, { recursive: true });
const pw = process.env.OTA_PLAYWRIGHT ?? "/home/max/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs";
const { chromium } = await import(pathToFileURL(pw).href);
const cache = path.join(os.homedir(), ".cache/ms-playwright");
const shell = (await fs.readdir(cache)).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1);
const browser = await chromium.launch({ executablePath: path.join(cache, shell, "chrome-headless-shell-linux64/chrome-headless-shell") });
const H = { 390: 844, 1100: 800, 1440: 900 };
const FOLD = [["x", [1440, 390, 1100]], ["telegram", [1440, 390, 1100]], ["ops", [1440, 390, 1100]], ["nexus", [1440, 390, 1100]], ["attn", [1440]], ["quant", [390]]];
const DETAIL = ["quant", "ops", "video"];
async function open(t, w) {
  const page = await browser.newPage({ viewport: { width: w, height: H[w] ?? 900 }, deviceScaleFactor: 1 });
  const errs = []; page.on("pageerror", (e) => errs.push(e.message));
  await page.addInitScript((m) => { localStorage.setItem("deck.hubMode", m === "attn" ? "home" : m); }, t);
  await page.goto(base, { waitUntil: "load", timeout: 90000 });
  if (w < 720) { await page.waitForTimeout(1200); await page.keyboard.press("Escape"); await page.waitForTimeout(400); }
  await page.waitForTimeout(3500);
  if (t === "attn") {
    if (w < 720) await page.getByRole("button", { name: /확인 필요/ }).first().click().catch(() => {});
    else await page.locator("text=확인 필요").first().click().catch(() => {});
    await page.waitForTimeout(2500);
  }
  return { page, errs };
}
if (setArg !== "detail") for (const [t, ws] of FOLD) for (const w of ws) {
  const { page, errs } = await open(t, w);
  const f = `${t}-${w}-fold.png`;
  await page.screenshot({ path: path.join(out, f) });
  console.log(f, errs.length ? "ERR " + errs[0] : "ok");
  await page.close();
}
if (setArg !== "fold") for (const t of DETAIL) {
  const w = 1440;
  const { page } = await open(t, w);
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
  await page.waitForTimeout(600);
  const tall = await page.evaluate(() => { let m = document.documentElement.scrollHeight; for (const el of document.querySelectorAll("main, .hub-main, .hub-page, .hub-body, #root, .app, [class*=scroll]")) m = Math.max(m, el.scrollHeight); return m; });
  const full = Math.min(tall + 20, 24000);
  await page.setViewportSize({ width: w, height: full }); await page.waitForTimeout(600);
  const PART = 2400; let n = 1;
  for (let y = 0; y < full; y += PART, n++) {
    const f = `${t}-detail-part${n}.png`;
    await page.screenshot({ path: path.join(out, f), clip: { x: 0, y, width: w, height: Math.min(PART, full - y) } });
    console.log(f, "y", y, "of", full);
  }
  await page.close();
}
await browser.close();
