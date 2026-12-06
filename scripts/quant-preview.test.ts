import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { previewDeps, previewPort, requestPolicy, SNAPSHOT_URL, staticFile, STATUS_REL } from './quant-preview';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'quant-preview-test-'));
after(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

test('preview ports never overlap production or trading services', () => {
  assert.equal(previewPort(undefined), 9395);
  for (const n of [9391, 9395, 9399]) assert.equal(previewPort(String(n)), n);
  for (const n of ['9320', '8810', '9390', '9400', '9395.5', 'bad', '']) assert.throws(() => previewPort(n));
});

test('upstream allows only the exact snapshot URL, always GET and never redirects', async () => {
  const calls: { url: string; options: RequestInit | undefined }[] = [];
  const fetcher = (async (url: string, options?: RequestInit) => {
    calls.push({ url, options });
    return new Response('{"tabs":[]}', { status: 200 });
  }) as typeof fetch;
  const reads = new Set<string>();
  const deps = previewDeps(tmp, Date.now(), reads, fetcher);
  for (const url of ['http://127.0.0.1:9320/api/status', SNAPSHOT_URL + '?other=1', SNAPSHOT_URL.replace('127.0.0.1', 'localhost'), 'http://127.0.0.1:8810/']) {
    await assert.rejects(deps.fetchJson(url, 1000), /blocked/);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await deps.fetchJson(SNAPSHOT_URL, 1000), { tabs: [] });
  assert.equal(calls[0]?.options?.method, 'GET');
  assert.equal(calls[0]?.options?.redirect, 'error');
  assert.deepEqual([...reads], [SNAPSHOT_URL]);
});

test('upstream failure is unavailable, not empty success', async () => {
  const deps = previewDeps(tmp, Date.now(), new Set(), (async () => new Response('', { status: 503 })) as typeof fetch);
  await assert.rejects(deps.fetchJson(SNAPSHOT_URL, 1000), /503/);
});

test('local collector capability reads only status.json, without commands or service probes', async () => {
  await fs.mkdir(path.join(tmp, 'quant-status'), { recursive: true });
  await fs.writeFile(path.join(tmp, STATUS_REL), '{"schema_version":1}');
  await fs.writeFile(path.join(tmp, 'quant-status/collectors.json'), 'blocked');
  const deps = previewDeps(tmp, Date.now(), new Set());
  assert.equal(await deps.readText(path.join(tmp, STATUS_REL)), '{"schema_version":1}');
  assert.equal(await deps.readText(path.join(tmp, 'quant-status/collectors.json')), null);
  assert.equal(await deps.readTail(path.join(tmp, STATUS_REL), 100), null);
  assert.equal(await deps.systemdShow('anything'), null);
  assert.equal(await deps.listDir(tmp), null);
  assert.equal(await deps.fileMtime(path.join(tmp, STATUS_REL)), null);
  assert.equal(deps.exec, undefined);
});

test('status symlinks cannot escape the single permitted data file', async () => {
  const home = path.join(tmp, 'symlink-home');
  await fs.mkdir(path.join(home, 'quant-status'), { recursive: true });
  const outside = path.join(tmp, 'other.json');
  await fs.writeFile(outside, 'blocked');
  await fs.symlink(outside, path.join(home, STATUS_REL));
  assert.equal(await previewDeps(home, Date.now(), new Set()).readText(path.join(home, STATUS_REL)), null);
});

test('request policy rejects writes and other origins/hosts', () => {
  for (const method of ['GET', 'HEAD']) assert.equal(requestPolicy(method, '127.0.0.1:9395', undefined, 9395), 200);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(requestPolicy(method, '127.0.0.1:9395', undefined, 9395), 405);
  assert.equal(requestPolicy('GET', 'localhost:9395', undefined, 9395), 403);
  assert.equal(requestPolicy('GET', '127.0.0.1:9395', 'http://elsewhere', 9395), 403);
});

test('static files reject encoded traversal, outside symlinks and unsupported extensions', async () => {
  const ui = path.join(tmp, 'ui');
  await fs.mkdir(ui);
  await fs.writeFile(path.join(ui, 'index.html'), '<html></html>');
  await fs.writeFile(path.join(tmp, 'outside.json'), '{}');
  await fs.symlink(path.join(tmp, 'outside.json'), path.join(ui, 'outside.json'));
  assert.equal(await staticFile(ui, '/'), path.join(ui, 'index.html'));
  for (const name of ['/../outside.json', '/%2e%2e%2foutside.json', '/outside.json', '/.env', '/%zz']) assert.equal(await staticFile(ui, name), null);
});
