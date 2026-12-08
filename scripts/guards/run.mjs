#!/usr/bin/env node
// `npm run guard` — 같은 실수가 두 번 나온 것을 자동 검사로 잡는다 (오너 규칙 2026-12-08). 자세한 설명: scripts/guards/README.md
//
//   node scripts/guards/run.mjs                    # 추적 중인 전체 파일 (느린 검사 포함)
//   node scripts/guards/run.mjs --staged           # 커밋될 파일만 · 느린 검사 제외 (.githooks/pre-commit)
//   node scripts/guards/run.mjs --only no-gray     # 한 규칙만
//   node scripts/guards/run.mjs --list             # 규칙과 근거
//   node scripts/guards/run.mjs --update-baseline  # 기준치를 "낮추기만" (줄인 만큼 반영, 늘리지 않음)
//   node scripts/guards/run.mjs --init-baseline    # 기준치를 현재 값으로 새로 씀 (늘릴 수 있음: 오너 OK 후에만)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOT, listFiles, readText } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BASELINE = join(HERE, 'baseline.json');

export async function loadRules() {
  const names = readdirSync(join(HERE, 'rules')).filter((f) => f.endsWith('.mjs')).sort();
  return Promise.all(names.map(async (f) => (await import(pathToFileURL(join(HERE, 'rules', f)).href)).default));
}

/** 같은/바로 윗 줄의 `guard-ok(<id>): 이유` 로 면제. 이유가 없으면 면제가 아니라 별도 위반. */
export function waiver(lines, line, id) {
  for (const l of [lines[line - 1], lines[line - 2]]) {
    const m = l && new RegExp(`guard-ok\\(${id}\\)\\s*(?::\\s*(\\S.*))?`).exec(l);
    if (m) return m[1] ? 'ok' : 'no-reason';
  }
  return null;
}

/** 규칙 하나를 파일 목록에 돌려 위반 목록 [{file,line,found,fix}] 을 돌려준다 (면제 반영 · 기준치 비교 전). */
export function runRule(rule, files, read, allFiles) {
  const out = [];
  if (rule.scan) {
    for (const p of files) {
      if (!rule.appliesTo(p)) continue;
      const text = read(p);
      if (text === null) continue;
      const lines = text.split('\n');
      for (const v of rule.scan(p, text)) {
        const w = waiver(lines, v.line, rule.id);
        if (w === 'ok') continue;
        out.push(w === 'no-reason' ? { ...v, file: p, found: `guard-ok(${rule.id}) 에 이유가 없음`, fix: '`guard-ok(' + rule.id + '): 왜 괜찮은지` 처럼 이유를 적어라.' } : { ...v, file: p });
      }
    }
  }
  if (rule.scanRepo) out.push(...rule.scanRepo(allFiles, read));
  return out;
}

/** 래칫 규칙: 파일(키)별 개수가 baseline 을 넘으면 그 파일의 위반 전부를 돌려준다. */
export function applyBaseline(rule, violations, base) {
  if (!rule.ratchet) return { failing: violations, counts: null };
  const counts = {};
  for (const v of violations) counts[v.file] = (counts[v.file] ?? 0) + 1;
  const allowed = base[rule.id] ?? {};
  const failing = [];
  for (const v of violations) {
    const n = counts[v.file], a = allowed[v.file] ?? 0;
    if (n > a) failing.push({ ...v, found: `${v.found}  [이 파일 ${n}건 > 기준치 ${a}]` });
  }
  return { failing, counts };
}

async function main() {
  const args = process.argv.slice(2);
  const staged = args.includes('--staged');
  const onlyIdx = args.indexOf('--only');
  const only = onlyIdx >= 0 ? args[onlyIdx + 1] : null;
  const rules = (await loadRules()).filter((r) => !only || r.id === only);
  if (args.includes('--list')) {
    for (const r of rules) console.log(`${r.id}${r.ratchet ? ' (래칫)' : ''}${r.slow ? ' (느림)' : ''}\n  ${r.title}\n  근거: ${r.evidence.join(' · ')}`);
    return 0;
  }
  const mode = staged ? 'staged' : 'all';
  const files = listFiles(mode);
  const allFiles = listFiles('all'); // 인덱스 기준 전체 (스테이지된 새 파일 포함) — 저장소 단위 규칙용
  const cache = new Map();
  const read = (p) => (cache.has(p) ? cache.get(p) : (cache.set(p, readText(p, mode)), cache.get(p)));
  let base = {};
  try { base = JSON.parse(readFileSync(BASELINE, 'utf8')); } catch { /* 처음 */ }

  const update = args.includes('--update-baseline'), init = args.includes('--init-baseline');
  const nextBase = JSON.parse(JSON.stringify(base));
  let bad = 0;
  const t0 = Date.now();
  for (const rule of rules) {
    if (staged && rule.slow) continue;
    const viol = runRule(rule, files, read, staged && !rule.scan ? allFiles : allFiles);
    if (update || init) {
      if (rule.ratchet) {
        const { counts } = applyBaseline(rule, viol, {});
        const cur = base[rule.id] ?? {};
        const next = {};
        for (const [f, n] of Object.entries(counts)) next[f] = init ? n : Math.min(n, cur[f] ?? n);
        if (init || !staged) nextBase[rule.id] = next;
      }
      continue;
    }
    const { failing } = applyBaseline(rule, viol, base);
    if (!failing.length) continue;
    bad += failing.length;
    console.error(`\n✗ [${rule.id}] ${rule.title}`);
    console.error(`  같은 실수 근거: ${rule.evidence.slice(0, 2).join(' · ')}`);
    const shown = failing.slice(0, 25);
    for (const v of shown) console.error(`  ${v.file}${v.line ? `:${v.line}` : ''}  ${v.found}`);
    if (failing.length > shown.length) console.error(`  … 외 ${failing.length - shown.length}건`);
    console.error(`  고치는 법: ${failing[0].fix}`);
  }
  if (update || init) {
    writeFileSync(BASELINE, `${JSON.stringify(nextBase, null, 2)}\n`);
    console.log(`baseline.json ${init ? '새로 씀' : '낮춤'}`);
    return 0;
  }
  const ms = Date.now() - t0;
  if (bad) {
    console.error(`\nguard: ${bad}건 실패 (${ms}ms). 위 "고치는 법"대로 코드를 고친 뒤 \`npm run guard\` 가 통과할 때까지 반복하세요. (같은 실수를 새로 막으려면 scripts/guards/README.md)`);
    return 1;
  }
  console.log(`guard: 통과 — ${staged ? `스테이지 ${files.length}개 파일` : `전체 ${files.length}개 파일`}, 규칙 ${rules.filter((r) => !(staged && r.slow)).length}개, ${ms}ms`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(await main());
