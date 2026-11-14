// A deploy request restarts the service onto whatever is in dist/. If dist/server/app.js is older than the last
// src/server change of the requested commit, the restart would load a server without that change (the Han LIVE card, 2026-11-14).
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export type BundleFreshness = { stale: false } | { stale: true; bundleAt: number; srcAt: number; srcCommit: string };

/** Pure check: stale when the bundle was written before the newest server-source commit. Times in ms. */
export function judgeBundle(bundleAt: number, srcAt: number, srcCommit: string): BundleFreshness {
  return bundleAt < srcAt ? { stale: true, bundleAt, srcAt, srcCommit } : { stale: false };
}

/** Compares `<repo>/dist/server/app.js` mtime with the latest commit ≤ `ref` that touched src/server (or package.json). Unknown ref or missing bundle → stale only if the bundle is missing. */
export async function checkBundleFreshness(repo: string, ref: string): Promise<BundleFreshness> {
  const bundle = path.join(repo, 'dist', 'server', 'app.js');
  const st = await fs.stat(bundle).catch(() => null);
  if (!st) return { stale: true, bundleAt: 0, srcAt: 0, srcCommit: '(dist/server/app.js 없음)' };
  const { stdout } = await run('git', ['-C', repo, 'log', '-1', '--format=%ct %h', ref, '--', 'src/server', 'package.json']);
  const [ct, h] = stdout.trim().split(' ');
  if (!ct) return { stale: false };
  return judgeBundle(st.mtimeMs, Number(ct) * 1000, h ?? '');
}

export function staleMessage(f: Extract<BundleFreshness, { stale: true }>): string {
  const t = (ms: number) => (ms ? new Date(ms).toISOString() : '-');
  return `거절: dist/server/app.js(${t(f.bundleAt)})가 src/server 마지막 변경 ${f.srcCommit}(${t(f.srcAt)})보다 오래됨. 먼저 'npm run build:server && npm run build' 를 하고 다시 요청하세요. (정말 필요하면 MSG_DEPLOY_SKIP_FRESH=1)`;
}
