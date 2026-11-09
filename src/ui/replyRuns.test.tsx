// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { presentTranscript, replyRuns, type AssistantItem } from './terminalPresentation';
import { MessageView, ReplyIdentityContext, spanLabel } from './components/MessageView';
import type { ChatItem } from './state';

const a = (text = '', extra: Partial<AssistantItem> = {}): AssistantItem => ({ kind: 'assistant', turnId: null, text, toolCalls: [], badge: null, streaming: false, error: null, notes: [], attempts: [], model: 'opus', ...extra });
const ctxAt = (at: number) => ({ ctx: { usage: { inputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }, window: 1_000_000, at, model: 'opus', account: 'a' } }) as Partial<AssistantItem>;
const tool = (id: string, isError = false) => ({ toolUseId: id, name: 'Bash', input: { command: id }, result: 'ok', isError });
const T0 = Date.UTC(2026, 10, 9, 14, 0, 0);

afterEach(cleanup);

describe('reply runs (the chat card)', () => {
  it('marks each assistant run between owner messages: lead, end, model, time, final state', () => {
    const items: ChatItem[] = [
      { kind: 'user', text: '확인해 줘', at: T0 },
      a('먼저 볼게요', { toolCalls: [tool('one')], ...ctxAt(T0 + 30_000) }),
      a('PARTIAL — 반만 됐어요', { toolCalls: [tool('two')], ...ctxAt(T0 + 150_000) }),
      { kind: 'user', text: '다음', at: T0 + 200_000 },
      a('BLOCKED: 키가 없어요'),
    ];
    const runs = replyRuns(presentTranscript(items));
    expect(runs[0]).toBeUndefined();
    expect(runs[1]).toMatchObject({ lead: true, end: false, at: T0 + 150_000, model: 'opus', status: 'PARTIAL', ms: 30_000 });
    expect(runs[2]).toMatchObject({ lead: false, end: true, status: null, ms: 120_000 });
    expect(runs[3]).toBeUndefined();
    // No call time: the head falls back to when the owner sent it; the duration stays unknown.
    expect(runs[4]).toMatchObject({ lead: true, end: true, at: T0 + 200_000, status: 'BLOCKED', ms: null });
  });
  it('shows no state while the run is still streaming', () => {
    const runs = replyRuns(presentTranscript([{ kind: 'user', text: 'x' }, a('SUCCESS 끝', { streaming: true })], true, null));
    expect(runs[1]!.status).toBeNull();
  });
  it('labels a step run coarsely', () => {
    expect(spanLabel(400)).toBe('1초');
    expect(spanLabel(45_000)).toBe('45초');
    expect(spanLabel(125_000)).toBe('2분');
    expect(spanLabel(63 * 60_000)).toBe('1시간 3분');
  });
  it('draws the head once per run with the session name, and the state as a pill there instead of in the answer', () => {
    const item = a('PARTIAL — 일부만 됐어요\n\n**결론**', { toolCalls: [tool('one')] });
    const { getByTestId, container } = render(
      <ReplyIdentityContext.Provider value={{ sessionKey: 's1', title: '$BBAI' }}>
        <MessageView item={item} steps={[item]} run={{ lead: true, end: true, at: T0, model: 'opus', status: 'PARTIAL', ms: 120_000 }} />
      </ReplyIdentityContext.Provider>,
    );
    const head = getByTestId('reply-head');
    expect(head.textContent).toContain('$BBAI');
    expect(head.querySelector('.reply-status')?.textContent).toBe('일부 완료');
    expect(container.querySelectorAll('.reply-status')).toHaveLength(1);
    expect(container.querySelector('.msg.assistant')?.className).toContain('run-lead');
    expect(getByTestId('activity-steps').textContent).toContain('도구 1회 · 2분');
    expect(container.querySelector('[data-testid="msg-model"]')).toBeNull();
  });
  it('a continuation row has no head', () => {
    const item = a('이어서');
    const { container } = render(<MessageView item={item} run={{ lead: false, end: true, at: null, model: 'opus', status: null, ms: null }} />);
    expect(container.querySelector('[data-testid="reply-head"]')).toBeNull();
    expect(container.querySelector('.msg.assistant')?.className).toContain('run-end');
  });
});
