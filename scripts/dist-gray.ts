#!/usr/bin/env tsx
/**
 * 빌드 결과(dist/ui/assets)의 회색 검사·정리. 오너가 12/8 에 배포된 CSS 를 직접 훑어 회색 값 20여 개를 찾았다 —
 * 소스 규칙(no-gray)이 0 이어도 번들에는 대시보드 소스·라이브러리·7일 남긴 옛 chunk 의 회색이 들어갈 수 있다.
 *
 *   tsx scripts/dist-gray.ts --check [dir]   css/js 에서 회색 hex·rgb 를 찾는다 (오너 기준: 채도<0.12, 0.15<밝기<0.85). 있으면 exit 1
 *   tsx scripts/dist-gray.ts --fix   [dir]   같은 규칙으로 파일을 고쳐 쓴다 (src/build/noGray.ts) — 배포 때 라이브 dist/ui/assets 에 돌린다
 *   --if-built                               dir 이 없으면 조용히 통과 (pre-push)
 */
import fs from 'node:fs';
import path from 'node:path';
import { isGray, rewriteKeptAsset, type Rgb } from '../src/build/noGray';

const args = process.argv.slice(2);
const fix = args.includes('--fix');
const ifBuilt = args.includes('--if-built');
const dir = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'dist/ui');
const assets = fs.existsSync(path.join(dir, 'assets')) ? path.join(dir, 'assets') : dir;
if (!fs.existsSync(assets)) {
  if (ifBuilt) process.exit(0);
  console.error(`dist-gray: ${assets} 없음`);
  process.exit(2);
}

const HEX = /(?<![\w&#-])(?<!url\()#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
const RGB = /rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/g;
const hexRgb = (h: string): Rgb => { const f = h.length <= 4 ? [...h].map((c) => c + c).join('') : h; return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)]; };

const hits = new Map<string, Set<string>>();
let changed = 0;
for (const f of fs.readdirSync(assets).filter((n) => /\.(?:css|js)$/.test(n))) {
  const file = path.join(assets, f);
  let text = fs.readFileSync(file, 'utf8');
  if (fix) {
    const next = rewriteKeptAsset(f, text);
    if (next !== text) { fs.writeFileSync(file, next); text = next; changed++; }
  }
  const add = (k: string) => { (hits.get(k) ?? hits.set(k, new Set()).get(k)!).add(f); };
  for (const m of text.matchAll(HEX)) if (isGray(hexRgb(m[1]!))) add(`#${m[1]!.toLowerCase()}`);
  for (const m of text.matchAll(RGB)) if (isGray([Number(m[1]), Number(m[2]), Number(m[3])])) add(`rgb(${m[1]},${m[2]},${m[3]})`);
}
if (fix) console.log(`dist-gray: ${changed}개 파일을 고쳤다`);
if (hits.size) {
  console.error(`dist-gray: 빌드 결과에 회색 값 ${hits.size}종 — ${[...hits].slice(0, 12).map(([k, v]) => `${k} (${[...v][0]}${v.size > 1 ? ` 외 ${v.size - 1}` : ''})`).join(', ')}`);
  console.error('  원인: 대시보드 소스·라이브러리·옛 chunk. 규칙은 src/build/noGray.ts (빌드 플러그인 noGrayPlugin · nexusCssPlugin · keepOldAssets). 배포 중이면 `tsx scripts/dist-gray.ts --fix <라이브 dist/ui>`.');
  process.exit(1);
}
console.log(`dist-gray: 회색 없음 (${assets})`);
