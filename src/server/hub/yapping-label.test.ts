import { describe, expect, it, vi } from 'vitest';
import type { HubDeps } from './shared';

// Renaming the tab is one constant: swap it here and every display name must follow.
vi.mock('../../shared/yapping', async (orig) => ({ ...(await orig<typeof import('../../shared/yapping')>()), YAPPING_TAB_LABEL: '라벨시험' }));
const failing = vi.hoisted(() => ({ on: false }));
vi.mock('./yapping', async (orig) => {
  const real = await orig<typeof import('./yapping')>();
  return { ...real, collectYapping: (d: HubDeps) => (failing.on ? Promise.reject(new Error('boom')) : real.collectYapping(d)) };
});

const { HUB_MODES } = await import('../../ui/hub/modes');
const { collectYapping } = await import('./yapping');
const { collectHubStatus } = await import('./status');

const NOW = Date.parse('2026-11-06T15:00:00Z');
const deps = (): HubDeps => ({
  exec: async () => null, fetchJson: async () => { throw new Error('fetch failed: ECONNREFUSED'); },
  latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null, readText: async () => null, readTail: async () => null,
  listDir: async () => null, fileMtime: async () => null, systemdShow: async () => null, now: () => NOW,
  self: () => ({ uptimeMs: 1, sessions: 0, activeTurns: 0 }), host: 'deck-host.example.ts.net', home: '/Users/alice',
} as HubDeps);

describe('YAPPING_TAB_LABEL drives the tab name', () => {
  it('the rail shows X and Telegram instead; the server name is the only place the constant lands', () => {
    expect(HUB_MODES.find((m) => m.id === 'x')).toMatchObject({ label: 'X' });
    expect(HUB_MODES.find((m) => m.id === 'telegram')).toMatchObject({ label: 'Telegram' });
    expect(HUB_MODES.some((m) => (m.id as string) === 'yapping')).toBe(false);
  });
  it('collector mode name; id stays yapping', async () => {
    const m = await collectYapping(deps());
    expect(m).toMatchObject({ id: 'yapping', name: '라벨시험' });
  });
  it('the fallback card when the collector throws', async () => {
    failing.on = true;
    try {
      const s = await collectHubStatus(deps());
      expect(s.modes.find((m) => m.id === 'yapping')).toMatchObject({ name: '라벨시험', state: 'unknown' });
    } finally { failing.on = false; }
  });
});
