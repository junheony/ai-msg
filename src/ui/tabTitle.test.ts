import { describe, expect, it } from 'vitest';
import { tabTitle } from './tabTitle';

describe('tabTitle', () => {
  it('shows the chat title before the app name, after the status mark', () => {
    expect(tabTitle(null, '버그 고치기')).toBe('버그 고치기 — MSG');
    expect(tabTitle('●', '버그 고치기')).toBe('● 버그 고치기 — MSG');
    expect(tabTitle('✓', '버그 고치기')).toBe('✓ 버그 고치기 — MSG');
  });
  it('just MSG without a chat', () => {
    expect(tabTitle(null, null)).toBe('MSG');
    expect(tabTitle('●', '  ')).toBe('● MSG');
  });
  it('leads with the 승인 대기 count, like a mail tab\'s unread', () => {
    expect(tabTitle('●', '버그 고치기', 2)).toBe('(2) ● 버그 고치기 — MSG');
    expect(tabTitle(null, null, 1)).toBe('(1) MSG');
    expect(tabTitle(null, 'x', 0)).toBe('x — MSG');
  });
});
