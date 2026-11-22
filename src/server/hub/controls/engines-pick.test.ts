import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pickArgv, retiredClaude, usableAccount } from './engines';
import { reportPathOf } from './jobs';

describe('claude-pick never hands out a retired account', () => {
  it('retires c unless MSG_CLAUDE_RETIRED says otherwise', () => {
    expect(retiredClaude({})).toEqual(['c']);
    expect(retiredClaude({ MSG_CLAUDE_RETIRED: '' })).toEqual([]);
    expect(retiredClaude({ MSG_CLAUDE_RETIRED: 'c, a' })).toEqual(['c', 'a']);
  });
  it('always passes --exclude with the retired account and the asked ones', () => {
    expect(pickArgv({ env: {} })).toEqual(['--allow-protected-last', '--exclude', 'c']);
    expect(pickArgv({ env: {}, exclude: ['a'], verbose: true })).toEqual(['--allow-protected-last', '--exclude', 'a,c', '--verbose']);
    expect(pickArgv({ env: {}, exclude: ['zz; rm'] })).toEqual(['--allow-protected-last', '--exclude', 'c']);
  });
  it('replaces a retired or excluded pick (claude-pick prints one anyway on exit 3)', () => {
    expect(usableAccount('b', { env: {} })).toBe('b');
    expect(usableAccount('c', { env: {} })).toBe('b');
    expect(usableAccount('b', { env: {}, exclude: ['b'] })).toBe('a');
    expect(usableAccount('a', { env: {}, exclude: ['a', 'b'] })).toBeNull();
  });
});

describe('reportPathOf', () => {
  it('reads REPORT.md, else out/REPORT.md', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rp-'));
    expect(await reportPathOf(dir)).toBe(path.join(dir, 'REPORT.md'));
    await fs.mkdir(path.join(dir, 'out'));
    await fs.writeFile(path.join(dir, 'out', 'REPORT.md'), 'STATUS: DONE');
    expect(await reportPathOf(dir)).toBe(path.join(dir, 'out', 'REPORT.md'));
    await fs.writeFile(path.join(dir, 'REPORT.md'), 'STATUS: DONE');
    expect(await reportPathOf(dir)).toBe(path.join(dir, 'REPORT.md'));
  });
});
