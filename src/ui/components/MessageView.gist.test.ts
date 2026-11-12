import { describe, expect, it } from 'vitest';
import { thinkingGist } from './MessageView';

describe('thinkingGist', () => {
  it('takes the first sentence as plain text and clips it', () => {
    expect(thinkingGist('**Plan** the fix. Then test it.')).toBe('Plan the fix.');
    expect(thinkingGist('')).toBe('');
    expect(thinkingGist('a'.repeat(200)).length).toBe(80);
  });
});
