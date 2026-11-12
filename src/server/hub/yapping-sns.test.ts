import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectSns, refreshSubscribers } from './yapping-sns';
import type { HubDeps } from './shared';

let home: string;
beforeEach(async () => { home = await fs.mkdtemp(path.join(os.tmpdir(), 'sns-')); });
afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

const NOW = Date.parse('2026-11-13T04:00:00Z');
function deps(exec: HubDeps['exec']): HubDeps {
  return { home, now: () => NOW, exec, readText: async (p: string) => fs.readFile(p, 'utf8').catch(() => null) } as unknown as HubDeps;
}
const file = () => path.join(home, '.config', 'deck', 'sns-subscribers.json');

describe('Telegram subscriber collection', () => {
  it('stores the counts the script prints, owner-only, and never anything else', async () => {
    const exec = vi.fn(async () => JSON.stringify({ '@cblaboratory': 768, '@blockschool': 471, token: 'SECRET' }));
    const got = await refreshSubscribers(deps(exec as HubDeps['exec']));
    expect(got.map((s) => [s.channel, s.count])).toEqual([['@cblaboratory', 768], ['@blockschool', 471]]);
    const saved = await fs.readFile(file(), 'utf8');
    expect(saved).not.toContain('SECRET');
    expect((await fs.stat(file())).mode & 0o777).toBe(0o600);
    // the key is read inside the script; it never travels through argv
    const argv = (exec.mock.calls[0] as unknown[])[1] as string[];
    expect(argv.join(' ')).not.toMatch(/\d{6,}:[A-Za-z0-9_-]{20,}/);
  });
  it('keeps the old history when Telegram does not answer', async () => {
    await fs.mkdir(path.dirname(file()), { recursive: true });
    await fs.writeFile(file(), JSON.stringify([{ at: '2026-11-12T01:00:00.000Z', channel: '@cblaboratory', count: 760 }]));
    const got = await refreshSubscribers(deps((async () => null) as HubDeps['exec']));
    expect(got).toEqual([{ at: '2026-11-12T01:00:00.000Z', channel: '@cblaboratory', count: 760 }]);
  });
  it('collectSns never throws and marks X cells as an error when the post records cannot be read', async () => {
    const sns = await collectSns(deps((async () => null) as HubDeps['exec']), { rows: [], reason: null });
    expect(sns.ok).toBe(false);
    expect(sns.channels[0]!.periods['7d'].total.empty).toBe('error');
  });
});
