import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEventProposals } from './eventProposals';

describe('event proposals service', () => {
  it('reads events.json read-only; a missing or broken file is an empty list, never a throw', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'ev-'));
    const file = path.join(dir, 'events.json');
    const svc = createEventProposals({ file, now: () => 1_000 });
    expect((await svc.view()).state).toBe('missing');
    await writeFile(file, '{not json');
    expect((await svc.view()).rows).toEqual([]);
    await writeFile(file, JSON.stringify({ at: 1_000, rows: [{ sym: 'LDOUSDT', dir: 'LONG', family: 'liq_flush', score: { rr: 0.9 } }] }));
    const v = await svc.view();
    expect(v.state).toBe('ready'); expect(v.rows[0]!.score!.rr).toBe(0.9);
  });
});
