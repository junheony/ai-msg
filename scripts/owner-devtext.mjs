#!/usr/bin/env node
/**
 * 오너 규칙 (2026-12-08 "뭔 함수 이름같은거 보이게 하지 말라니깐? 그건 너나봐"): 허브 탭의 화면에 개발자 문자열(경로 /…/ · ~/, 파일 확장자 .md .sh .ts .json,
 * snake_case · camelCase 이름, 커밋 접두어 "digest:" "docs:", 보고 낱말 STATUS: REPORT BRIEF)이 보이면 실패한다.
 *
 *   node scripts/owner-devtext.mjs [--tabs wiki,home] [--widths 1440] [--hashes '#wiki=dir:bots,#wiki=doc:bots/ai-msg.md'] [--json out.json]
 *
 * 빌드된 dist/ui 를 읽기 전용 미리보기(scripts/gray-audit/preview.ts, 실제 위키를 읽기만 함)로 띄워 본다. 로그인·토큰은 쓰지 않는다.
 * 모든 탭이 실패 조건(exit 1)이다 (12/9: 위키만이던 것을 전 탭으로 올림). --report-only 를 주면 목록만 보여 준다. 열어 본 위키 문서의 본문([data-wiki-body])은 위키에 적힌 그대로라 검사하지 않는다.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findPlaywright } from './find-playwright.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const repo = fileURLToPath(new URL('../', import.meta.url));
const TABS = opt('tabs', 'wiki,home,msg,quant,nexus,ops,trading,video,game,products,updown,x,telegram,blog,artist,stable,payback,stock,research,design').split(',');
const WIDTHS = opt('widths', '1440').split(',').map(Number);
const HASHES = (opt('hashes', '') || '').split(',').filter(Boolean);
const reportOnly = argv.includes('--report-only');
const jsonOut = opt('json', '');

const EXT = 'md|sh|tsx|ts|mjs|cjs|jsx|js|jsonl|json|ya?ml|toml|py|log|csv|env|bak|txt|html|css';
const RULES = [
  // 물결표는 경로일 때만: "~/x", 낱말 앞의 "~/". "7~8배", "12/06 22:20~12/07" 같은 범위 표시는 경로가 아니다.
  ['경로', /~\/|(?:^|\s)~(?=[\w.])/],
  ['경로', /(?:^|[\s(\[「'"])\/[\w.@-]+(?:\/[\w.@-]+)*/],
  // 날짜·비율·단계("11/2,", "1/12회", "31/24시간")는 경로가 아니다: 빗금 앞뒤가 모두 숫자면 뺀다.
  ['경로', /(?:^|[\s(\[「'"])(?![\d.]+\/[\d.]+(?!\/[\w.-]*[A-Za-z]))[\w.-]+\/[\w.@-]+(?:\/[\w.@-]+)*/],
  ['파일 확장자', new RegExp(`\\.(?:${EXT})\\b`, 'i')],
  ['snake_case 이름', /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/],
  ['camelCase 이름', /\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/],
  ['커밋 접두어', /(?:^|[\s(])(?:digest|docs|wiki|quant|quant-tuning-log|handoff|bots?|rules|tools|design|bbai|stable|research|goals|log|assign|feat|fix|chore|products|handover|ai-msg|creditscend|x-bot):\s/i],
  ['보고 낱말', /\bSTATUS:\s*\w+|\b(?:REPORT|BRIEF)\b/],
  // 영어 낱말을 하이픈으로 이은 이름("led-units", "jobs-fix-2", "trading-room")과 영어 항목 이름("source:", "owner words")
  ['하이픈 이름', /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)+\b/],
  ['영어 항목 이름', /(?:^|\s)(?:source|owner words|answered)(?:\s*\/\s*log)?\s*[:：]/i],
  // 터미널 명령("git log", "ls ~")
  ['명령', /\b(?:git|ls|cd|cat|grep|rg|npm|npx|ssh|curl|systemctl|docker|tmux)\s+(?:-{1,2}[\w-]+|[a-z][\w:-]*|~)/],
];

const findHits = (line) => RULES.flatMap(([kind, re]) => { const m = re.exec(line); return m ? [{ kind, text: m[0].trim() }] : []; });

const pwPath = findPlaywright();
if (!pwPath) { console.error('owner-devtext: playwright 를 찾지 못함'); process.exit(2); }
const { chromium } = await import(pathToFileURL(pwPath).href);
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const shell = (await fs.readdir(cache).catch(() => [])).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort().at(-1);
const port = 51700 + Math.floor(Math.random() * 250);
const server = spawn('npx', ['tsx', 'scripts/gray-audit/preview.ts'], { cwd: repo, env: { ...process.env, OTA_PORT: String(port) }, stdio: 'ignore' });
const stop = () => { try { server.kill('SIGTERM'); } catch { /* gone */ } };
process.on('exit', stop);
let up = false;
for (let i = 0; i < 80 && !up; i++) { await new Promise((r) => setTimeout(r, 500)); up = await fetch(`http://127.0.0.1:${port}/api/me`).then((r) => r.ok, () => false); }
if (!up) { console.error('owner-devtext: preview 가 안 뜸'); process.exit(2); }

const browser = await chromium.launch(shell ? { executablePath: path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell') } : {});
const collect = () => {
  const out = [];
  const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
  const walk = (n) => {
    if (n.nodeType === 3) { const t = (n.textContent || '').replace(/\s+/g, ' ').trim(); if (t) out.push(t); return; }
    if (n.nodeType !== 1) return;
    if (skip.has(n.tagName) || n.hasAttribute('data-wiki-body') || n.hasAttribute('hidden') || n.getAttribute('aria-hidden') === 'true') return;
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    if (n.tagName === 'DETAILS' && !n.open) { const s = n.querySelector(':scope > summary'); if (s) walk(s); return; }
    for (const c of n.childNodes) walk(c);
  };
  walk(document.body);
  return out;
};

const report = {};
for (const W of WIDTHS) for (const tab of TABS) {
  const hashes = tab === 'wiki' && HASHES.length ? HASHES : [''];
  for (const hash of hashes) {
    const page = await browser.newPage({ viewport: { width: W, height: 900 } });
    await page.addInitScript((m) => { localStorage.setItem('deck.hubMode', m); }, tab);
    await page.goto(`http://127.0.0.1:${port}/${hash}`, { waitUntil: 'load', timeout: 90_000 }).catch(() => {});
    await page.waitForTimeout(3500);
    const lines = await page.evaluate(collect);
    const hits = [];
    for (const line of lines) for (const h of findHits(line)) hits.push({ ...h, line: line.slice(0, 160) });
    const key = `${tab}${hash ? ' ' + hash : ''}@${W}`;
    report[key] = { lines: lines.length, hits };
    const uniq = [...new Map(hits.map((h) => [`${h.kind}|${h.text}`, h])).values()];
    console.log(`${key.padEnd(40)} 줄 ${String(lines.length).padStart(4)} · 개발자 문자열 ${String(uniq.length).padStart(3)}${uniq.length ? ' — ' + uniq.slice(0, 6).map((h) => `${h.kind} "${h.text}"`).join(', ') + (uniq.length > 6 ? ' …' : '') : ''}`);
    await page.close();
  }
}
await browser.close();
stop();
if (jsonOut) await fs.writeFile(jsonOut, JSON.stringify(report, null, 1));
const wikiBad = Object.entries(report).filter(([k]) => k.startsWith('wiki')).reduce((n, [, v]) => n + v.hits.length, 0);
const otherBad = Object.entries(report).filter(([k]) => !k.startsWith('wiki')).reduce((n, [, v]) => n + v.hits.length, 0);
console.log(`owner-devtext: 위키 탭 ${wikiBad}건 · 다른 탭 ${otherBad}건${reportOnly ? ' (--report-only: 목록만)' : ''}`);
process.exit(!reportOnly && (wikiBad || otherBad) ? 1 : 0);
