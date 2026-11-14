import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkBundleFreshness, judgeBundle, staleMessage } from './bundleFreshness';

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-'));
  const g = (...a: string[]) => execFileSync('git', ['-C', d, ...a], { env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } });
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  fs.mkdirSync(path.join(d, 'src/server'), { recursive: true });
  fs.writeFileSync(path.join(d, 'src/server/a.ts'), '1');
  g('add', '.'); g('commit', '-qm', 'a');
  fs.mkdirSync(path.join(d, 'dist/server'), { recursive: true });
  return { d, bundle: path.join(d, 'dist/server/app.js') };
}

describe('bundle freshness', () => {
  it('judge: older bundle is stale, newer is not', () => {
    expect(judgeBundle(1, 2, 'x').stale).toBe(true);
    expect(judgeBundle(2, 2, 'x').stale).toBe(false);
  });
  it('rejects a bundle older than the last src/server commit and passes once rebuilt', async () => {
    const { d, bundle } = repo();
    fs.writeFileSync(bundle, 'x');
    fs.utimesSync(bundle, new Date('2025-12-31T00:00:00Z'), new Date('2025-12-31T00:00:00Z'));
    const r = await checkBundleFreshness(d, 'HEAD');
    expect(r.stale).toBe(true);
    if (r.stale) expect(staleMessage(r)).toContain('build:server');
    fs.utimesSync(bundle, new Date(), new Date());
    expect((await checkBundleFreshness(d, 'HEAD')).stale).toBe(false);
  });
  it('a missing bundle is stale', async () => {
    const { d } = repo();
    expect((await checkBundleFreshness(d, 'HEAD')).stale).toBe(true);
  });
});
