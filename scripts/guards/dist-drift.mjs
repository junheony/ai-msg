#!/usr/bin/env node
// 배포 직전 검사: 라이브 dist 가 "소스에서 빌드한 dist" 와 같은지 본다. 다르면 누군가 라이브 dist 를 손으로 고친 것(소스에 없는 변경) —
// b21f375c(11/26 라이브 dist 패치를 소스로 이식)·1b325eb4(12/7 dist 에만 있던 QUANT 카드) 같은 일을 배포 전에 잡는다.
//
//   node scripts/guards/dist-drift.mjs <라이브 dist> <새 빌드 dist>   (예: ~/ai-msg/dist  ~/msg-build-out/dist)
// 종료코드 1 = 차이 있음. 해시가 박힌 파일명(assets/index-abc123.js)은 이름이 달라도 "내용이 다르다"고 보지 않고, 같은 접두사끼리 짝지어 비교한다.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
function walk(dir, rel = '', out = {}) {
  for (const n of readdirSync(join(dir, rel))) {
    const p = rel ? `${rel}/${n}` : n;
    if (statSync(join(dir, p)).isDirectory()) walk(dir, p, out);
    else if (!/\.map$|\.DS_Store$|ROLLBACK\.txt$/.test(n)) out[p] = join(dir, p);
  }
  return out;
}
const stem = (p) => p.replace(/-[A-Za-z0-9_]{8,}(?=\.[a-z]+$)/, '-*'); // assets/index-DxY12345.js → assets/index-*.js

export function drift(liveDir, builtDir) {
  const live = walk(liveDir), built = walk(builtDir);
  const group = (o) => { const g = {}; for (const [p, full] of Object.entries(o)) (g[stem(p)] ??= []).push({ p, full }); return g; };
  const L = group(live), B = group(built);
  const out = [];
  for (const k of new Set([...Object.keys(L), ...Object.keys(B)])) {
    const l = L[k] ?? [], b = B[k] ?? [];
    const lh = new Set(l.map((x) => sha(x.full))), bh = new Set(b.map((x) => sha(x.full)));
    if (!b.length) out.push({ file: k, why: '라이브에만 있음 (소스 빌드에 없음 — 손으로 넣은 파일?)' });
    else if (!l.length) out.push({ file: k, why: '새 빌드에만 있음 (이번 배포로 추가됨 — 정상일 수 있음)', benign: true });
    else if (![...lh].every((h) => bh.has(h)) ) out.push({ file: k, why: '라이브 내용이 소스 빌드와 다름 (라이브 dist 를 손으로 고쳤거나, 소스가 다른 커밋에서 빌드됨)' });
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [liveDir, builtDir] = process.argv.slice(2);
  if (!liveDir || !builtDir) { console.error('사용법: dist-drift.mjs <라이브 dist> <새 빌드 dist>'); process.exit(2); }
  const d = drift(liveDir, builtDir);
  // 새 빌드가 해시 이름만 바꾼 정상 배포(같은 소스 → 다른 커밋)는 "내용이 다름" 으로 나온다: 배포 대상 커밋 == 라이브가 빌드된 커밋일 때만 의미가 있다.
  for (const x of d) console.error(`${x.benign ? '·' : '✗'} ${x.file}  ${x.why}`);
  const bad = d.filter((x) => !x.benign);
  if (bad.length) { console.error(`\ndist-drift: ${bad.length}건. 라이브를 직접 고친 변경이면 같은 변경을 소스에 먼저 커밋하고(워크트리) 다시 빌드해서 비교하세요.`); process.exit(1); }
  console.log('dist-drift: 라이브 dist 와 새 빌드가 같음');
}
