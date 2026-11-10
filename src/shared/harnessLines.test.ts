import { describe, expect, it } from 'vitest';
import { isInterruptLine, stripInterruptPrefix } from './harnessLines';

describe('harness interrupt lines', () => {
  it('knows the CLI markers', () => {
    expect(isInterruptLine('[Request interrupted by user]')).toBe(true);
    expect(isInterruptLine(' [Request interrupted by user for tool use]\n')).toBe(true);
    expect(isInterruptLine('[Request interrupted by user] 이건 왜자꾸 뜨지')).toBe(false);
    expect(isInterruptLine('hello')).toBe(false);
  });
  it('strips the prefix a recalled bubble leaves in front of the owner\'s own words', () => {
    expect(stripInterruptPrefix('[Request interrupted by user] 이건 왜자꾸 뜨지…')).toBe('이건 왜자꾸 뜨지…');
    expect(stripInterruptPrefix('[Request interrupted by user][Request interrupted by user for tool use]\n다시')).toBe('다시');
    expect(stripInterruptPrefix('[Request interrupted by user]')).toBe('');
    expect(stripInterruptPrefix('말하다가 [Request interrupted by user] 인용')).toBe('말하다가 [Request interrupted by user] 인용');
  });
});
