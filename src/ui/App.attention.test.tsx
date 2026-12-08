// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ServerMessage } from '../shared/protocol';
import { hubStatusFixture } from './hub/__fixtures__/status';

Element.prototype.scrollIntoView = () => {};

const sock = vi.hoisted(() => ({ frames: [] as { type: string }[], onMessage: null as ((m: unknown) => void) | null }));
vi.mock('./ws', () => ({
  createSocket: (onMessage: (m: unknown) => void, onStatus: (v: boolean) => void) => {
    sock.onMessage = onMessage;
    onStatus(true);
    return { send: (m: { type: string }) => { sock.frames.push(m); return true; }, close: () => {}, reconnect: () => {}, wake: () => {}, retry: () => {} };
  },
}));

import { App } from './App';

const usage = { generatedAt: 'x', deckReachable: true, accounts: { a: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: null, fable: null }, b: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: null, fable: null }, c: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: null, fable: null } } } as const;
const T = Date.now();
const entry = (sessionId: string, title: string, ago: number) => ({ sessionId, account: 'b' as const, cwd: '/w', projectDir: '/p', title, lastModified: T - ago, sizeBytes: 1 });
const STATUS = hubStatusFixture(T);

/** Boots the app against a server with the given features ('hub' = it pushes `hub_status`). */
async function boot(features: string[] = []) {
  render(<App />);
  await waitFor(() => expect(sock.onMessage).not.toBeNull());
  act(() => sock.onMessage!({ type: 'hello', features, usage, projects: [{ cwd: '/w', name: 'w', pinned: true, sessions: [entry('s1', 'one', 0)] }], running: [], codex: { available: false } } as unknown as ServerMessage));
}
const push = (status = STATUS) => act(() => sock.onMessage!({ type: 'hub_status', status } as unknown as ServerMessage));
/** jsdom has no Mac platform: the modifier is Ctrl. */
const press = (code: string) => fireEvent.keyDown(window, { code, key: '', ctrlKey: true });
const switcher = () => screen.getByRole('button', { name: /^모드: / });
const rail = () => screen.getByTestId('hub-rail');
const railButtons = () => Array.from(rail().querySelectorAll<HTMLButtonElement>('button[data-mode]'));
const hubFetches = () => fetchMock.mock.calls.filter((c) => String(c[0]) === '/api/hub/status').length;
let fetchMock: ReturnType<typeof vi.fn>;

describe("확인 필요 · 기능 플래그 (e)", () => {
  beforeEach(() => {
    localStorage.clear();
    sock.frames = [];
    sock.onMessage = null;
    fetchMock = vi.fn(async (url: string) => {
      if (String(url) === '/api/hub/status') return new Response(JSON.stringify(STATUS), { status: 200, headers: { 'content-type': 'application/json' } });
      if (String(url).startsWith('/api/search')) return new Response(JSON.stringify({ hits: [], truncated: false }), { status: 200 });
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });


  const BEFORE = ['home', 'msg', 'quant', 'nexus', 'ops', 'trading', 'video', 'game', 'products', 'updown', 'x', 'telegram', 'blog', 'artist', 'stable', 'payback', 'stock', 'research', 'design', 'wiki'];

  it('(e) 꺼짐일 때 기존 화면과 동일: no rail entry, no switcher item, no badge, and a kept or linked 확인 필요 opens the terminal', async () => {
    localStorage.setItem('deck.hubMode', 'attn');
    await boot(['hub']);
    push();
    expect(railButtons().map((b) => b.dataset.mode)).toEqual(BEFORE);
    expect(screen.queryByTestId('attn-badge')).toBeNull();
    expect(switcher().getAttribute('aria-label')).toBe('모드: MSG 터미널');
    fireEvent.click(switcher());
    expect(screen.getAllByRole('menuitemradio').map((i) => i.textContent)).not.toContain('확인 필요');
    // the digits are the ones they were
    expect(press('Digit2')).toBe(false);
    expect(localStorage.getItem('deck.hubMode')).toBe('msg');
    expect(screen.queryByTestId('hub-mode-attn')).toBeNull();
  });

  it('(e) 켜짐일 때만 나타남: the server says attention → the entry sits under 개요 and takes no digit', async () => {
    await boot(['hub', 'attention']);
    push();
    expect(railButtons().map((b) => b.dataset.mode)).toEqual(['home', 'attn', ...BEFORE.slice(1)]);
    fireEvent.click(railButtons()[1]!);
    expect(await screen.findByTestId('hub-mode-attn', {}, { timeout: 5000 })).toBeTruthy();
    expect(localStorage.getItem('deck.hubMode')).toBe('attn');
  });

  it('(e) the server turning it off again leaves 확인 필요 for the terminal', async () => {
    await boot(['hub', 'attention']);
    push();
    fireEvent.click(railButtons()[1]!);
    await screen.findByTestId('hub-mode-attn', {}, { timeout: 5000 });
    act(() => sock.onMessage!({ type: 'hello', features: ['hub'], usage, projects: [], running: [], codex: { available: false } } as unknown as ServerMessage));
    await waitFor(() => expect(screen.queryByTestId('hub-mode-attn')).toBeNull());
    expect(railButtons().map((b) => b.dataset.mode)).toEqual(BEFORE);
  });
});
