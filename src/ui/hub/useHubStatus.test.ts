import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHubStatus } from './useHubStatus';
import { loadErrorText } from './plain';

describe('hub status load errors (I3)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('an HTTP 502 and a failed fetch reach the screen as plain Korean, never as "HTTP 502" or "Failed to fetch"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad gateway', { status: 502 })));
    const e1 = await fetchHubStatus().catch((e: unknown) => loadErrorText(e));
    expect(e1).toMatch(/[가-힣]/);
    expect(e1).not.toMatch(/HTTP|502/);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const e2 = await fetchHubStatus().catch((e: unknown) => loadErrorText(e));
    expect(e2).toMatch(/[가-힣]/);
    expect(e2).not.toMatch(/fetch|Failed/i);
  });
});
