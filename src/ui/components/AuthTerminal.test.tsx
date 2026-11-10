// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthTerminal, linkify } from './AuthTerminal';

afterEach(cleanup);

describe('linkify', () => {
  it('turns an http URL into a link and leaves the sentence around it', () => {
    const { container } = render(<p>{linkify('열기: https://claude.ai/login?x=1. 끝')}</p>);
    const a = container.querySelector('a');
    expect(a?.getAttribute('href')).toBe('https://claude.ai/login?x=1');
    expect(a?.getAttribute('target')).toBe('_blank');
    expect(container.textContent).toContain('열기:');
    expect(container.textContent).toContain('. 끝');
  });
});

describe('AuthTerminal', () => {
  it('starts the seat, shows the URL as a link, and posts only the pasted code', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    let streamRead = false;
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url === '/api/auth-login' && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', label: 'claude auth login', seat: 'b' }), { status: 200 });
      }
      if (String(url).endsWith('/stream')) {
        const enc = new TextEncoder();
        const body = new ReadableStream({
          pull(controller) {
            if (streamRead) return;
            streamRead = true;
            controller.enqueue(enc.encode('event: out\ndata: {"text":"https://claude.ai/login\\n"}\n\n'));
          },
        });
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      if (String(url).endsWith('/input')) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      if (String(url).endsWith('/cancel')) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      return new Response('no', { status: 404 });
    });
    const { unmount } = render(<AuthTerminal seat="b" title="B" onClose={() => {}} fetchFn={fetchFn as unknown as typeof fetch} />);
    expect(await screen.findByText('https://claude.ai/login')).toBeTruthy();
    expect(screen.getByText('https://claude.ai/login').closest('a')?.getAttribute('href')).toBe('https://claude.ai/login');
    expect(screen.getByText('claude auth login')).toBeTruthy();
    fireEvent.change(screen.getByTestId('auth-code'), { target: { value: 'AB-CD' } });
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(calls.some((c) => c.body === '{"text":"AB-CD"}')).toBe(true));
    unmount();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/cancel'))).toBe(true));
  });

  it('agy: shows the sign-in link with a copy button, folds the raw screen, and sends arrows and the code', async () => {
    const URL = 'https://accounts.google.com/o/oauth2/auth?client_id=c&state=s';
    const calls: string[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (typeof init?.body === 'string') calls.push(init.body);
      if (url === '/api/auth-login' && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: '22222222-2222-4222-8222-222222222222', label: 'HOME=~/.agy-g2 agy', seat: 'g2' }), { status: 200 });
      }
      if (String(url).endsWith('/stream')) {
        const enc = new TextEncoder();
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(enc.encode('event: out\ndata: {"text":"Select login method:\\n> 1. Google OAuth\\n"}\n\n'));
            controller.enqueue(enc.encode(`event: link\ndata: ${JSON.stringify({ url: URL })}\n\n`));
          },
        }), { status: 200 });
      }
      if (String(url).endsWith('/input')) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      if (String(url).endsWith('/cancel')) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      return new Response('no', { status: 404 });
    });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { unmount } = render(<AuthTerminal seat="g2" title="Gemini 2" onClose={() => {}} fetchFn={fetchFn as unknown as typeof fetch} />);
    const open = await screen.findByRole('link', { name: 'Google 로그인 열기' });
    expect(open.getAttribute('href')).toBe(URL);
    expect(open.getAttribute('target')).toBe('_blank');
    expect(screen.getByTestId('auth-out').closest('details')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '주소 복사' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(URL));
    expect(await screen.findByRole('button', { name: '복사됨' })).toBeTruthy();
    // The server picks the menu item; the window itself sends nothing until the owner does.
    expect(calls.filter((b) => b.includes('enter') || b.includes('key'))).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '아래' }));
    await waitFor(() => expect(calls).toContain('{"key":"down"}'));
    fireEvent.change(screen.getByTestId('auth-code'), { target: { value: '4/abc' } });
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(calls).toContain('{"text":"4/abc"}'));
    expect(await screen.findByText(/확인 중/)).toBeTruthy();
    unmount();
  });

  it('a Claude seat has no arrow keys', async () => {
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth-login' && init?.method === 'POST') return new Response(JSON.stringify({ id: '33333333-3333-4333-8333-333333333333', label: 'claude auth login', seat: 'a' }), { status: 200 });
      if (String(url).endsWith('/stream')) return new Response(new ReadableStream({ start() {} }), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const { unmount } = render(<AuthTerminal seat="a" title="A" onClose={() => {}} fetchFn={fetchFn as unknown as typeof fetch} />);
    expect(await screen.findByRole('button', { name: 'Enter' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '아래' })).toBeNull();
    unmount();
  });

  it('shows a status line with seconds instead of an empty box while nothing has printed', async () => {
    const enc = new TextEncoder();
    let push: ((s: string) => void) | null = null;
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth-login' && init?.method === 'POST') return new Response(JSON.stringify({ id: '44444444-4444-4444-8444-444444444444', label: 'agy', seat: 'g1' }), { status: 200 });
      if (String(url).endsWith('/stream')) return new Response(new ReadableStream({ start(c) { push = (s) => c.enqueue(enc.encode(s)); c.enqueue(enc.encode(':\n\n')); } }), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const { unmount } = render(<AuthTerminal seat="g1" title="Gemini" onClose={() => {}} fetchFn={fetchFn as unknown as typeof fetch} />);
    expect((await screen.findByTestId('auth-status')).textContent).toMatch(/서버의 첫 화면을 기다리는 중… · \d+초/);
    expect(screen.queryByTestId('auth-out')).toBeNull();
    await waitFor(() => expect(push).not.toBeNull());
    push!('event: status\ndata: {"text":"agy를 켜는 중입니다…"}\n\n');
    await waitFor(() => expect(screen.getByTestId('auth-status').textContent).toMatch(/^agy를 켜는 중입니다…/));
    unmount();
  });

  it('opens the stream again when it ends without an exit, and the replayed screen is not doubled', async () => {
    const URL = 'https://accounts.google.com/o/oauth2/auth?client_id=c&state=s';
    const enc = new TextEncoder();
    let streams = 0;
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth-login' && init?.method === 'POST') return new Response(JSON.stringify({ id: '55555555-5555-4555-8555-555555555555', label: 'agy', seat: 'g1' }), { status: 200 });
      if (String(url).endsWith('/stream')) {
        streams += 1;
        const first = streams === 1;
        return new Response(new ReadableStream({
          start(c) {
            c.enqueue(enc.encode('event: out\ndata: {"text":"Welcome\\n"}\n\n'));
            if (first) c.close();
            else c.enqueue(enc.encode(`event: link\ndata: ${JSON.stringify({ url: URL })}\n\n`));
          },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const { unmount } = render(<AuthTerminal seat="g1" title="Gemini" onClose={() => {}} fetchFn={fetchFn as unknown as typeof fetch} />);
    const open = await screen.findByRole('link', { name: 'Google 로그인 열기' }, { timeout: 3000 });
    expect(open.getAttribute('href')).toBe(URL);
    expect(streams).toBe(2);
    expect(screen.getByTestId('auth-out').textContent).toBe('Welcome\n');
    unmount();
  });

  it('a window the server already closed says so instead of staying blank', async () => {
    let streams = 0;
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth-login' && init?.method === 'POST') return new Response(JSON.stringify({ id: '66666666-6666-4666-8666-666666666666', label: 'agy', seat: 'g1' }), { status: 200 });
      if (String(url).endsWith('/stream')) {
        streams += 1;
        if (streams === 1) return new Response(new ReadableStream({ start(c) { c.close(); } }), { status: 200 });
        return new Response(JSON.stringify({ error: '로그인 창이 없습니다' }), { status: 404 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const { unmount } = render(<AuthTerminal seat="g1" title="Gemini" onClose={() => {}} fetchFn={fetchFn as unknown as typeof fetch} />);
    expect((await screen.findByRole('alert', {}, { timeout: 3000 })).textContent).toMatch(/이미 닫혔습니다/);
    expect(screen.queryByTestId('auth-code')).toBeNull();
    unmount();
  });
});
