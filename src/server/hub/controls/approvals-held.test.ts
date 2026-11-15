import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readHeld, setHeld } from './approvals-held';

describe('보류 on the server', () => {
  it('puts aside, takes back one or all, and survives concurrent writes', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'held-'));
    try {
      expect(await readHeld(root)).toEqual({});
      await Promise.all(['a', 'b', 'c'].map((id) => setHeld(root, [id], true, 'owner(hub)', new Date('2026-11-15T14:00:00Z'))));
      expect(Object.keys(await readHeld(root)).sort()).toEqual(['a', 'b', 'c']);
      await setHeld(root, ['b'], false, 'owner(hub)');
      expect(Object.keys(await readHeld(root)).sort()).toEqual(['a', 'c']);
      await setHeld(root, ['../x'], true, 'owner(hub)');
      expect(Object.keys(await readHeld(root)).sort()).toEqual(['a', 'c']);
      await setHeld(root, 'all', false, 'owner(hub)');
      expect(await readHeld(root)).toEqual({});
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
});
