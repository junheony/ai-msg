// @vitest-environment jsdom
// 터미널 R4 P2 (2026-11-23): the designer's five P2s — new-session screen, draft card rhythm, phone table, ↓ ground, list dates.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MessageView, proseItems } from './MessageView';
import { NewChat } from './NewChat';
import type { ProjectEntry } from '../../shared/session-types';

afterEach(cleanup);
// comments stripped: a rule left inside a /* */ is text, not CSS
const css = fs.readFileSync(path.join(__dirname, '../hub/terminal-r4.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const reply = (text: string) => ({ kind: 'assistant' as const, turnId: 't', text, toolCalls: [], badge: null, streaming: false, error: null, notes: [], attempts: [] });

describe('R4 P2 · draft card', () => {
  it('a numbered or bulleted line starts its own block; other lines stay with the one above', () => {
    expect(proseItems('Thanks, Tim.\n1. Streak: a\nwraps here\n2. Credits: b')).toEqual(['Thanks, Tim.', '1. Streak: a\nwraps here', '2. Credits: b']);
    expect(proseItems('- one\n- two')).toEqual(['- one', '- two']);
    expect(proseItems('one line\nanother')).toEqual(['one line\nanother']);
  });

  it('numbered paragraphs are marked (6px apart); the text and its line breaks are kept', () => {
    const { container } = render(<MessageView item={reply('```\nThanks for both reports, Tim.\n\n1. Streak: fixed.\n\n2. Credits: fixed.\n```')} />);
    const ps = [...container.querySelectorAll('.prose-text > p')];
    expect(ps.map((p) => p.className)).toEqual(['', 'prose-item', 'prose-item']);
    const one = render(<MessageView item={reply('```\nLead\n1. a\n2. b\n```')} />).container.querySelector('.prose-text > p')!;
    expect(one.querySelectorAll('.prose-line')).toHaveLength(3);
    expect(one.textContent).toBe('Lead\n1. a\n2. b');
  });

  it('the card is 15/1.6, paragraphs 8 apart, items 6 — on selectors that outrank the answer\'s margin-block: 0', () => {
    expect(css).toMatch(/\.code-block\.prose-block > \.prose-text \{ font-size\x3a calc\(15px \* var\(--r4-s\)\); line-height: 1\.6; \}/);
    expect(css).toContain(':root:root .app .chat .msg .code-block.prose-block > .prose-text > p + p { margin-top: 8px; }');
    expect(css).toContain(':root:root .app .chat .msg .code-block.prose-block > .prose-text > p.prose-item + p.prose-item { margin-top: 6px; }');
  });
});

describe('R4 P2 · new session', () => {
  const projects = [{ cwd: '/w', name: 'ai-msg', pinned: true, sessions: [{ sessionId: 's', account: 'a', cwd: '/w', projectDir: '/p', file: '/f', title: 'old', lastModified: 1, sizeBytes: 1 }] }] as unknown as ProjectEntry[];
  it('one short heading and input invitation, with folder settings and three suggestion chips', () => {
    const { container } = render(<NewChat projects={projects} onStart={vi.fn()} onOpenSession={vi.fn()} now={10} />);
    expect(container.querySelector('.newchat-greeting-text')?.textContent).toBe('새 대화');
    expect(container.querySelector('textarea')?.getAttribute('placeholder')).toBe('할 일을 적어 주세요');
    expect(container.querySelector('.sc-folder')?.textContent).toBe('ai-msg');
    expect(container.querySelectorAll('.newchat-quick-btn')).toHaveLength(3);
  });
  it('in the terminal: 20/600 greeting, 36px chips, no invitation line or recent cards (the list beside it has them)', () => {
    expect(css).toMatch(/\.newchat \.newchat-greeting \{[^}]*font-size\x3a calc\(20px \* var\(--r4-s\)\); font-weight: 600;/);
    expect(css).toMatch(/\.newchat \.newchat-quick-btn \{[^}]*height: 36px; min-height: 36px;/);
    expect(css).toContain('.newchat :is(.newchat-invitation, .newchat-recent) { display: none; }');
  });
});

describe('R4 P2 · phone table, ↓ ground, list dates', () => {
  it('the phone page margin is 16; a wide table scrolls under a 24px right fade', () => {
    expect(css).toContain('@media (max-width: 720px) { :root:root .app .chat .chat-body { padding-left: 16px; padding-right: 16px; } }');
    expect(css).toMatch(/@keyframes r4p2-table-fade \{ from \{ --edge-l: 0px; --edge-r: 24px; \}/);
    expect(css).toMatch(/\.markdown \.md-table \{[^}]*overflow-x: auto;[^}]*animation-timeline: scroll\(self inline\);/);
  });
  it('↓ has a page-colour ground under it', () => {
    expect(css).toMatch(/\.jump-anchor:has\(> \.jump-bottom\)::before \{[^}]*radial-gradient\(closest-side, var\(--bg\)/);
  });
  it('the date sits on the preview line, 12px from the right; the title line has no reserve for it', () => {
    expect(css).toContain(':root:root .app .sidebar .session-title { padding-right: 0; }');
    expect(css).toContain(':root:root .app .sidebar li.session-item .row-side { top: auto; bottom: 9px; right: 12px; }');
  });
});
