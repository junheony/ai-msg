// 터미널 herdr·Orca R2 (2026-11-24, ~/jobs/msg-terminal-herdr-orca-r2-20261124): the designer's R1 P1/P2 as CSS rules.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { stripKeys } from './Sidebar';
import { inputLine } from './PermissionCard';

// comments stripped: a rule left inside a /* */ is text, not CSS
const r4 = fs.readFileSync(path.join(__dirname, '../hub/terminal-r4.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const base = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('R2 P1-1 · the strip\'s shortcut', () => {
  it('is the tooltip\'s ⌘⇧. / Ctrl⇧., and the line has no kbd rule left', () => {
    expect(stripKeys('⌘⇧.')).toBe('⌘⇧.');
    expect(stripKeys('Ctrl+Shift+.')).toBe('Ctrl⇧.');
    expect(r4).not.toMatch(/attn-strip[^{]*kbd/);
  });
});

describe('R2 P1-2 · 승인 대기 amber, 끝남 blue', () => {
  it('one amber token, used by the row dot, the strip\'s 승인 대기 dot and the permission card\'s band', () => {
    expect(r4).toContain('--r4-wait: #FFC247;');
    expect(r4).toContain(':root:root .app .sidebar .row-status.waiting::before { background: var(--r4-wait); }');
    expect(r4).toContain(':root:root .app .sidebar .attn-strip-part.waiting::before { background: var(--r4-wait); }');
    expect(r4).toContain('inset 3px 0 0 var(--r4-wait)');
    // 끝남 (안 읽음) keeps the accent blue
    expect(r4).toMatch(/\.attn-strip-part::before \{[^}]*background: var\(--r4-accent\);/);
    expect(r4).toContain('--r4-accent: #5B9DFF;');
  });
});

describe('R2 P1-4 · the ask as one mono line', () => {
  it('14px #C9D6F2 on #0A0F1C, r8', () => {
    expect(r4).toContain(':root:root .app .permission-card .permission-cmd { background: #0A0F1C; color: var(--r4-text); font-size: calc(14px * var(--r4-s)); border-radius: 8px; }');
    expect(r4).toContain('--r4-text: #C9D6F2;');
    expect(base).toMatch(/\.permission-cmd \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere;/);
  });
  it('picks the line', () => {
    expect(inputLine('Bash', { command: '  npm test ' })).toBe('$ npm test');
    expect(inputLine('Read', { file_path: '/a/b.ts' })).toBe('/a/b.ts');
    expect(inputLine('Bash', { description: 'x' })).toBeNull();
    expect(inputLine('mcp__x', null)).toBeNull();
  });
});

describe('R2 P1-3 / P2', () => {
  it('the session note is 13px meta; the head is cut at 760; the skeleton waits 300ms', () => {
    expect(r4).toContain(':root:root .app .permission-card .permission-session-note { font-size: calc(13px * var(--r4-s)); color: var(--r4-meta); }');
    expect(r4).toContain('--r4-meta: #8FAEF2;');
    expect(r4).toContain(':root:root .app .pane-head .head-chip-wrap { max-width: min(100%, 760px); }');
    expect(base).toContain('.chat-loading { animation: chat-loading-in .15s ease-out .3s both; }');
    expect(base).not.toContain('permission-session-rule');
  });
});
