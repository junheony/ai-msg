#!/usr/bin/env node
// Font floor lint: no font size under 12px anywhere in the app source (owner 2026-11-15 "텍스트가 너무 작아졌다").
// Scans src/ (CSS, TS/TSX, HTML; tests excluded) for font-size declarations, the `font:` shorthand, React
// `fontSize`, SVG `font-size=`, canvas `.font =` strings and font-size custom properties (--fs-*, --*-fs-*, --cv-f).
// A value's size is the smallest length in it: `calc(13px * var(--font-scale, 1))` → 13, `var(--fs-xs, 11px)` → 11,
// `clamp(10px, 2vw, 14px)` → 10. rem = 16px; em/% are read against a 14px body. xx-small/x-small/smaller fail.
// A line that must stay small says why with `font-floor-ok: <reason>`. Exit 1 on any hit.
// The NEXUS dashboard source is not here: nexus-native.vite.ts floors its font sizes at 14px when it bundles them.
//
//   node scripts/lint-font-size.mjs          # lint src/
//   node scripts/lint-font-size.mjs <dir>…   # lint other roots (the test feeds it a fixture)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FLOOR = 12;
const BODY = 14;
const EXT = /\.(css|tsx?|html)$/;
const SKIP_DIR = new Set(['node_modules', 'dist', '.git', 'coverage']);

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (EXT.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) yield p;
  }
}

/** Smallest size (px) a value can give, or null when it names no size (inherit, a bare var()). */
export function sizeOf(value, unitlessPx = false) {
  const v = value.replace(/var\(\s*--[\w-]+\s*(?=[,)])/g, 'var(').toLowerCase();
  if (/\b(xx-small|x-small|smaller)\b/.test(v)) return 0;
  let min = null;
  const re = unitlessPx ? /(-?\d*\.?\d+)(px|rem|em|%)?(?![\w.])/g : /(-?\d*\.?\d+)(px|rem|em|%)(?![\w])/g;
  for (const m of v.matchAll(re)) {
    // the font-weight and the unitless line-height in a `font:` shorthand are not sizes
    if (!m[2] && unitlessPx && (Number(m[1]) >= 100 || v[m.index + m[0].length] === '/' || v[m.index - 1] === '/')) continue;
    if (/[*/]\s*$/.test(v.slice(0, m.index))) continue; // a calc factor (`* 1.1`), not a size
    const n = Number(m[1]);
    const px = m[2] === 'rem' ? n * 16 : m[2] === 'em' ? n * BODY : m[2] === '%' ? (n * BODY) / 100 : n;
    min = min === null ? px : Math.min(min, px);
  }
  return min;
}

/** The size-bearing pieces of one source line: [what, value, unitlessIsPx]. */
function pieces(line, isCss) {
  const out = [];
  for (const m of line.matchAll(/font-size\s*:\s*([^;}"'`\n]+)/gi)) out.push(['font-size', m[1], false]);
  for (const m of line.matchAll(/(?<![\w-])font\s*:\s*([^;}"'`\n]+)/g)) if (isCss) out.push(['font', m[1].replace(/\/[^\s]+/, ''), false]);
  for (const m of line.matchAll(/(--(?:[\w-]*-)?(?:fs|font-size)(?:-[\w-]*)?|--cv-f)\s*:\s*([^;}"'`\n]+)/g)) out.push([m[1], m[2], false]);
  if (!isCss) {
    for (const m of line.matchAll(/fontSize\s*[:=]\s*\{?\s*(['"`]?)([^'"`,}\s)]+)\1/g)) out.push(['fontSize', m[2], true]);
    for (const m of line.matchAll(/font-size\s*=\s*\{?\s*(['"])([^'"]+)\1/g)) out.push(['font-size=', m[2], true]);
    for (const m of line.matchAll(/(?:\.font\s*=|\bfont\s*:)\s*(['"`])([^'"`]*\d(?:px|rem|em)[^'"`]*)\1/g)) out.push(['font', m[2].replace(/\/\S+/, ''), false]);
  }
  return out;
}

export function lintFile(file, text) {
  const isCss = file.endsWith('.css');
  const src = isCss ? text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')) : text;
  const hits = [];
  src.split('\n').forEach((line, i) => {
    if (/font-floor-ok:/.test(text.split('\n')[i] ?? '')) return;
    if (!isCss && /^\s*(\/\/|\*)/.test(line)) return;
    for (const [what, value, unitless] of pieces(line, isCss)) {
      const px = sizeOf(value, unitless);
      if (px !== null && px < FLOOR) hits.push({ file, line: i + 1, what, value: value.trim(), px });
    }
  });
  return hits;
}

export function lint(roots) {
  const hits = [];
  for (const root of roots) for (const f of walk(root)) hits.push(...lintFile(f, readFileSync(f, 'utf8')));
  return hits;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const repo = fileURLToPath(new URL('..', import.meta.url));
  const roots = process.argv.length > 2 ? process.argv.slice(2) : [join(repo, 'src')];
  const hits = lint(roots);
  for (const h of hits) console.error(`${relative(repo, h.file)}:${h.line}  ${h.what}: ${h.value}  → ${+h.px.toFixed(2)}px < ${FLOOR}px`);
  if (hits.length) {
    console.error(`\nfont-size lint: ${hits.length}건이 ${FLOOR}px 미만이에요 (지켜야 하면 그 줄에 font-floor-ok: <이유>)`);
    process.exit(1);
  }
  console.log(`font-size lint: ${FLOOR}px 미만 0건`);
}
