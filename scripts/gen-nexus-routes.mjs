#!/usr/bin/env node
/** app/**\/page.tsx → src/ui/nexus/routes.gen.ts (대시보드 화면 전부, api 제외). `npm run gen:nexus`. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.HOME ?? '/home/max';
const cands = [process.env.NEXUS_DASH_SRC, path.join(home, 'arbitrage-nexus/release/internal/current/dashboard'), path.join(home, 'arbitrage-nexus/dashboard')].filter(Boolean);
const dash = cands.map((c) => { try { return fs.realpathSync(c); } catch { return null; } }).find((c) => c && fs.existsSync(path.join(c, 'app')));
if (!dash) throw new Error('dashboard source not found');

const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!(dir === path.join(dash, 'app') && e.name === 'api')) walk(p); }
    else if (e.name === 'page.tsx') pages.push(p);
  }
})(path.join(dash, 'app'));

const rows = pages.map((file) => {
  const rel = path.relative(path.join(dash, 'app'), path.dirname(file));
  const route = '/' + rel.split(path.sep).filter(Boolean)
    .filter((s) => !/^\(.*\)$/.test(s))
    .map((s) => s.replace(/^\[\.\.\.(\w+)\]$/, '*$1').replace(/^\[(\w+)\]$/, ':$1')).join('/');
  const src = fs.readFileSync(file, 'utf8');
  const client = /^\s*["']use client["']/.test(src);
  const alias = /\b(aliasTo|redirect|permanentRedirect|notFound)\(/.test(src);
  const kind = client ? 'client' : alias ? 'alias' : 'server';
  const spec = '@nexus-dash/app/' + (rel ? rel.split(path.sep).join('/') + '/' : '') + 'page';
  return { route: route === '/' ? '/' : route.replace(/\/$/, ''), kind, spec, rel: path.relative(dash, file) };
}).sort((a, b) => a.route.localeCompare(b.route));

const out = `/* 생성 파일 — scripts/gen-nexus-routes.mjs (대시보드 ${path.basename(path.dirname(dash)) === 'current' ? 'release/internal/current' : dash}). 손으로 고치지 않는다. */
export type NxRouteKind = 'client' | 'server' | 'alias';
export interface NxRoute { path: string; kind: NxRouteKind; file: string; load: () => Promise<{ default: unknown }> }
export const ROUTES: NxRoute[] = [
${rows.map((r) => `  { path: ${JSON.stringify(r.route)}, kind: '${r.kind}', file: ${JSON.stringify(r.rel)}, load: () => import(${JSON.stringify(r.spec)}) },`).join('\n')}
];
`;
const dest = path.join(here, '../src/ui/nexus/routes.gen.ts');
fs.writeFileSync(dest, out);
console.log(`${rows.length} routes → ${path.relative(process.cwd(), dest)} (client ${rows.filter((r) => r.kind === 'client').length}, server ${rows.filter((r) => r.kind === 'server').length}, alias ${rows.filter((r) => r.kind === 'alias').length})`);
