// Shared helpers for the repeat-mistake guards (see README.md in this folder). Dependency-free on purpose: the pre-commit
// hook runs this with plain `node`, before (and without) `npm ci`.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const git = (args, opts = {}) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });

const SKIP = new Set(['node_modules', '.git', 'dist', 'out', 'coverage', '.mac-build-state']);
function walkFs(dir, rel = '', out = []) {
  for (const name of readdirSync(join(dir, rel))) {
    if (SKIP.has(name) || (!rel && /^shots/.test(name))) continue;
    const p = rel ? `${rel}/${name}` : name;
    if (statSync(join(dir, p)).isDirectory()) walkFs(dir, p, out); else out.push(p);
  }
  return out;
}

/** Tracked files (all) or the files staged for this commit (added / copied / modified / renamed).
 *  Without git (the Mac build copy has no .git) `all` falls back to walking the folder. */
export function listFiles(mode) {
  if (mode !== 'staged' && !existsSync(join(ROOT, '.git'))) return walkFs(ROOT);
  try {
    const out = mode === 'staged' ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']) : git(['ls-files', '-z']);
    return out.split('\0').filter(Boolean);
  } catch (e) {
    if (mode === 'staged') throw e;
    return walkFs(ROOT);
  }
}

/** Content a guard judges: the staged blob in staged mode (what will be committed), else the working tree. null = unreadable/binary. */
export function readText(path, mode) {
  let buf;
  try {
    buf = mode === 'staged' ? git(['show', `:${path}`], { encoding: 'buffer' }) : readFileSync(join(ROOT, path));
  } catch { return null; }
  if (buf.length > 2 * 1024 * 1024 || buf.includes(0)) return null;
  return buf.toString('utf8');
}

/** Blank out /* … *\/ comments and whole-line // comments but keep every newline, so line numbers stay true. */
export function stripComments(text, path = '') {
  let t = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  if (/\.(tsx?|mjs|js)$/.test(path)) t = t.replace(/^[ \t]*\/\/.*$/gm, (m) => ' '.repeat(m.length));
  return t;
}

export const isTestFile = (p) => /(^|\/)(__fixtures__|__mocks__|fixtures)\//.test(p) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) || /(^|\/)tests?\//.test(p);
/** 화면에 나가는 모든 소스: UI 전체(css·tsx·ts·html·js·manifest·svg) + 서버가 내보내는 HTML 문자열이 있는 server/shared. 옛 테마 파일도 예외 없음. */
export const isSurfaceSource = (p) => /^src\/(ui|server|shared)\/.+\.(css|tsx?|html|js|mjs|webmanifest|svg)$/.test(p) && !isTestFile(p) && !p.endsWith('.d.ts');
export const isUiSource = (p) => /^src\/ui\/.+\.(css|tsx?|html)$/.test(p) && !isTestFile(p) && !p.endsWith('.d.ts');

/** [line number, line text] for every regex hit, one hit per match (regex must be global). */
export function* matchLines(text, re) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  for (const m of text.matchAll(re)) {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= m.index) lo = mid; else hi = mid - 1; }
    yield { line: lo + 1, m };
  }
}

export const rgbOfHex = (hex) => {
  let h = hex.replace('#', '');
  if (h.length <= 4) h = [...h].map((c) => c + c).join('');
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255 };
};
