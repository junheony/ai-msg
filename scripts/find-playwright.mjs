import { createRequire } from 'node:module';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const subdirs = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => path.join(dir, n)) : [];

export function findPlaywright() {
  if (process.env.SCREEN_PLAYWRIGHT) return process.env.SCREEN_PLAYWRIGHT;
  try { return createRequire(import.meta.url).resolve('playwright'); } catch {}
  const home = os.homedir();
  const roots = [...subdirs(path.join(home, '.npm/_npx')), ...subdirs(path.join(home, 'projects')), ...subdirs(path.join(home, 'bbai-codex')), path.join(home, 'ai-msg')];
  for (const root of roots) for (const pkg of ['playwright', 'playwright-core']) {
    const p = path.join(root, 'node_modules', pkg, 'index.mjs');
    if (fs.existsSync(p)) return p;
  }
}
