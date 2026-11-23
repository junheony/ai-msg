// @vitest-environment jsdom
// 터미널 R4 (2026-11-23): the draft card's label, who answers, the typing dots.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MessageView, ReplyIdentityContext, draftLabel, modelEngineOf } from './MessageView';

afterEach(cleanup);

describe('R4 draft card', () => {
  it('names the draft by its language, and 답장 when it opens like a letter', () => {
    expect(draftLabel('Thanks for both reports, Tim. Both were real bugs.')).toBe('영어 답장 초안');
    expect(draftLabel('Tim, 두 개 다 제보 고마워요. 둘 다 실제 버그였고 다음 배포에 들어갑니다.')).toBe('한국어 답장 초안');
    expect(draftLabel('The release ships on Friday with both fixes.')).toBe('영어 초안');
    expect(draftLabel('다음 주 배포에 두 수정이 같이 나갑니다.')).toBe('한국어 초안');
  });

  it('a fence with no language is one card: a label and 복사 on its top line, the text below', () => {
    const text = '보내시면 됩니다:\n\n```\nThanks for both reports, Tim.\n```';
    const { container } = render(<MessageView item={{ kind: 'assistant', turnId: 't', text, toolCalls: [], badge: null, streaming: false, error: null, notes: [], attempts: [] }} />);
    const card = container.querySelector('.prose-block')!;
    expect(card.querySelector('.prose-head > .prose-label')?.textContent).toBe('영어 답장 초안');
    expect(card.querySelector('.prose-head > button')).not.toBeNull();
    expect(card.querySelector('.prose-text')?.textContent).toContain('Thanks for both reports');
  });
});

describe('R4 who answers', () => {
  it('maps a model id to its engine', () => {
    expect(modelEngineOf('claude-fable-5-1')).toBe('claude');
    expect(modelEngineOf('gpt-6-sol')).toBe('codex');
    expect(modelEngineOf('o4-mini')).toBe('codex');
    expect(modelEngineOf('gemini-2.5-pro')).toBe('gemini');
    expect(modelEngineOf('grok-4')).toBe('grok');
  });

  it('a writing answer: the session engine\'s mark and name, and three dots', () => {
    const { container } = render(
      <ReplyIdentityContext.Provider value={{ sessionKey: 's', title: 'Agentic Harness', engine: 'claude' }}>
        <MessageView item={{ kind: 'assistant', turnId: 't', text: '네, 지금 상태부터', toolCalls: [], badge: null, streaming: true, error: null, notes: [], attempts: [] }} run={{ lead: true, end: true, at: null, model: null, status: null, ms: null, live: true }} />
      </ReplyIdentityContext.Provider>,
    );
    const head = container.querySelector('[data-testid=reply-head]')!;
    expect(head.querySelector('.reply-engine')?.textContent).toBe('Claude');
    expect(head.querySelector('.reply-avatar .engine-mark')).not.toBeNull();
    // the session name, model and time are the hover line, not the head's words
    expect(head.querySelector('.reply-meta .reply-name')?.textContent).toBe('Agentic Harness');
    const dots = container.querySelector('.typing-dots');
    expect(dots?.getAttribute('aria-label')).toBe('응답 작성 중');
    expect(dots?.querySelectorAll('i')).toHaveLength(3);
  });
});
