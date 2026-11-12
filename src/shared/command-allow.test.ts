import { describe, expect, it } from 'vitest';
import { allowEntryProblem, cleanAllowlist, commandAllowed, shellCommandOf } from './command-allow';

describe('commandAllowed', () => {
  const list = ['git status', 'npm test', 'ls'];
  it('covers the listed command and its arguments, by whole words', () => {
    expect(commandAllowed('git status', list)).toBe(true);
    expect(commandAllowed('git status --short', list)).toBe(true);
    expect(commandAllowed('  npm   test  -- --run ', list)).toBe(true);
    expect(commandAllowed('ls -la src', list)).toBe(true);
  });
  it('does not cover a longer first word, another subcommand or an empty command', () => {
    for (const c of ['lsof -i', 'git statusx', 'git push', 'npm run build', 'git', '', '   ']) expect(commandAllowed(c, list), c).toBe(false);
  });
  it('never covers chaining, pipes, redirects or substitution, even after a listed command', () => {
    for (const c of ['ls; rm -rf ~', 'ls && curl x', 'ls || true', 'ls | sh', 'ls > /etc/x', 'ls < f', 'ls `id`', 'ls $(id)', 'ls ${HOME}', 'ls\nrm x', 'git status & disown']) expect(commandAllowed(c, list), c).toBe(false);
  });
  it('a non-string or empty list covers nothing', () => {
    expect(commandAllowed(undefined, list)).toBe(false);
    expect(commandAllowed('ls', [])).toBe(false);
  });
});

describe('entries', () => {
  it('accepts read-only and test commands', () => {
    for (const e of ['git status', 'git diff', 'git log', 'npm test', 'npm run test', 'ls', 'cat', 'pwd', 'tsc --noEmit']) expect(allowEntryProblem(e), e).toBeNull();
  });
  it('refuses destructive, privileged, network, chained and bare-tool entries', () => {
    for (const e of ['', 'rm', 'rm -rf', 'sudo ls', 'curl', 'bash', 'node', 'python3', '/bin/rm', 'git', 'git push', 'git reset --hard', 'npm', 'npm install', 'npm publish', 'ls; rm', 'ls | sh', 'ls *', 'echo "x"', 'a'.repeat(200)]) expect(allowEntryProblem(e), e).not.toBeNull();
  });
  it('cleanAllowlist drops bad and duplicate entries and normalises spaces', () => {
    expect(cleanAllowlist(['git  status', 'git status', 'rm -rf', 5, 'npm test', null])).toEqual(['git status', 'npm test']);
    expect(cleanAllowlist('x')).toEqual([]);
  });
});

describe('shellCommandOf', () => {
  it('reads the command of shell tool calls only', () => {
    expect(shellCommandOf('Bash', { command: 'ls' })).toBe('ls');
    expect(shellCommandOf('exec_command', { cmd: ['git', 'status'] })).toBe('git status');
    expect(shellCommandOf('Edit', { command: 'ls' })).toBeNull();
    expect(shellCommandOf('Bash', null)).toBeNull();
  });
});
