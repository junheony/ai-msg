// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Sidebar } from './Sidebar';
import { needsYou } from '../needsYou';

const noop = () => {};
const s = (id: string, title: string, k: number) => ({ sessionId: id, account: 'b' as const, cwd: '/w', projectDir: '/p', file: '/f', title, lastModified: Date.now() - k * 60_000, sizeBytes: 1 });
const act = (sessionId: string, running: boolean, bg = 0) => ({ sessionId, cwd: '/w', turnId: `t-${sessionId}`, running, bg, forMs: 0 });

describe('Sidebar 확인할 세션 strip', () => {
  afterEach(cleanup);
  const projects = [{ cwd: '/w', name: 'w', pinned: false, sessions: [s('s0', 'zero', 1), s('s1', 'one', 2), s('s2', 'two', 3), s('s3', 'three', 4), s('s4', 'four', 5), s('s5', 'five', 6)] }];
  // s0 waits and runs, s1 runs, s2 has bg tasks and is unread, s3 and s5 are unread, s4 is quiet.
  const activity = [act('s0', true), act('s1', true), act('s2', false, 2)];
  const unread = ['s3', 's2', 's5'];
  const waiting = ['s0'];
  const view = (focused: string | null, onOpen = noop as (id: string, cwd: string, title: string) => void) => {
    const attention = needsYou({ waiting: waiting.map((id) => ({ sessionId: id, cwd: '/w' })), unread, projects, activity, focused });
    render(<Sidebar projects={projects} currentSessionId={focused} onOpen={onOpen} onNew={noop} onRefresh={noop}
      activity={activity} unread={unread} waiting={waiting} attention={attention} attentionKeys="⌘⇧." />);
    return attention;
  };

  it('its counts are the rows\' 승인 대기 and 안 읽음 marks, from the same list (count-mismatch guard)', () => {
    view(null);
    const marks = [...document.querySelectorAll('.sidebar .row-status')].map((m) => m.className);
    const strip = screen.getByTestId('attn-strip');
    expect(strip.textContent).toContain('승인 대기 1');
    expect(strip.textContent).toContain('끝남 2');
    expect(marks.filter((c) => c === 'row-status waiting')).toHaveLength(1);
    expect(marks.filter((c) => c === 'row-status unread')).toHaveLength(2);
    // R2 P1-2: each count carries its kind's dot (amber 승인 대기, blue 끝남 — terminalHerdrR2.test checks the colours).
    expect([...strip.querySelectorAll('.attn-strip-part')].map((p) => p.className)).toEqual(['attn-strip-part waiting', 'attn-strip-part done']);
    // The strip is one line, shown once: no second list of the same sessions.
    expect(document.querySelectorAll('.attn-strip')).toHaveLength(1);
    expect(strip.querySelectorAll('li')).toHaveLength(0);
  });

  it('a press opens the next one the way a row opens it; its label names it', () => {
    const onOpen = vi.fn();
    view(null, onOpen);
    const btn = screen.getByRole('button', { name: /확인할 세션 3개/ });
    expect(btn.getAttribute('aria-label')).toBe('확인할 세션 3개 (승인 대기 1 · 끝남 2). 다음: zero');
    // R2 P1-1: the shortcut is the tooltip's, not written on the line (it was cut to "Ctrl+Shift+…" at 1440).
    expect(btn.textContent).not.toContain('⌘');
    expect(btn.querySelector('kbd')).toBeNull();
    expect(btn.getAttribute('title')).toBe('확인할 세션 3개 (승인 대기 1 · 끝남 2). 다음: zero (⌘⇧.)');
    fireEvent.click(btn);
    expect(onOpen).toHaveBeenCalledWith('s0', '/w', 'zero');
  });

  it('skips the session already shown; when that is the only one, the strip stays but cannot jump', () => {
    const onOpen = vi.fn();
    view('s0', onOpen);
    fireEvent.click(screen.getByRole('button', { name: /다음: five/ }));
    expect(onOpen).toHaveBeenCalledWith('s5', '/w', 'five');
    cleanup();
    const attention = needsYou({ waiting: [{ sessionId: 's4', cwd: '/w' }], unread: [], projects, focused: 's4' });
    render(<Sidebar projects={projects} currentSessionId="s4" onOpen={noop} onNew={noop} onRefresh={noop} waiting={['s4']} attention={attention} />);
    const btn = screen.getByTestId('attn-strip').querySelector('button')!;
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).not.toContain('다음');
  });

  it('absent when nothing needs the user', () => {
    const attention = needsYou({ waiting: [], unread: [], projects, activity, focused: null });
    render(<Sidebar projects={projects} currentSessionId={null} onOpen={noop} onNew={noop} onRefresh={noop} activity={activity} attention={attention} />);
    expect(screen.queryByTestId('attn-strip')).toBeNull();
  });
});
