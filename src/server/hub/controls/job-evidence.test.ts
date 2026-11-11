import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { importJobEvidence } from './job-evidence';

it('copies nested evidence without exposing symlinks or mutating originals, preserving screenshot age', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-import-'));
  const source = path.join(root, 'source');
  const dest = path.join(root, 'dest');
  await fs.mkdir(path.join(source, 'evidence/nested'), { recursive: true });
  await fs.mkdir(dest);
  await fs.mkdir(path.join(source, 'logs/nested'), { recursive: true });
  await fs.writeFile(path.join(source, 'logs/nested/gate-full-tests.log'), 'Tests 7 passed\n');
  await fs.symlink(path.join(root, 'private'), path.join(source, 'logs/private-link'));
  await fs.writeFile(path.join(source, 'evidence/nested/test.txt'), 'Tests 2 passed\n');
  await fs.writeFile(path.join(root, 'private'), 'outside');
  await fs.symlink(path.join(root, 'private'), path.join(source, 'evidence/link'));
  await fs.writeFile(path.join(source, 'shot.png'), 'pixels');
  await fs.utimes(path.join(source, 'shot.png'), 1, 1);
  await fs.writeFile(path.join(source, 'run.log'), 'old run');
  await fs.writeFile(path.join(source, 'previous-run.log'), 'older run');
  await importJobEvidence(source, dest);
  expect(await fs.readFile(path.join(dest, 'logs/nested/gate-full-tests.log'), 'utf8')).toBe('Tests 7 passed\n');
  expect(await fs.lstat(path.join(dest, 'logs/private-link')).catch(() => null)).toBeNull();
  expect(JSON.parse(await fs.readFile(path.join(dest, 'evidence-import.json'), 'utf8'))).toMatchObject({
    source, copied: expect.arrayContaining(['logs/nested/gate-full-tests.log']),
  });
  await fs.writeFile(path.join(dest, 'logs/nested/gate-full-tests.log'), 'changed log');
  expect(await fs.readFile(path.join(source, 'logs/nested/gate-full-tests.log'), 'utf8')).toBe('Tests 7 passed\n');
  expect(await fs.readFile(path.join(dest, 'evidence/nested/test.txt'), 'utf8')).toBe('Tests 2 passed\n');
  expect(await fs.lstat(path.join(dest, 'evidence/link')).catch(() => null)).toBeNull();
  expect((await fs.stat(path.join(dest, 'shot.png'))).mtimeMs).toBe(1000);
  expect(await fs.readFile(path.join(dest, 'previous-run.log'), 'utf8')).toBe('old run');
  expect(await fs.lstat(path.join(dest, 'run.log')).catch(() => null)).toBeNull();
  await fs.writeFile(path.join(dest, 'evidence/nested/test.txt'), 'changed');
  expect(await fs.readFile(path.join(source, 'evidence/nested/test.txt'), 'utf8')).toBe('Tests 2 passed\n');
  const next = path.join(root, 'next');
  await fs.mkdir(next);
  await importJobEvidence(dest, next);
  expect(await fs.readFile(path.join(next, 'evidence/nested/test.txt'), 'utf8')).toBe('changed');
});
