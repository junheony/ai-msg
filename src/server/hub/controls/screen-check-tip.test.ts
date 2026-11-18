// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { COLLECT_LINES, devTextIssues, type ScreenLine } from './screen-check';

const collect = (html: string): ScreenLine[] => {
  document.body.innerHTML = html;
  (HTMLElement.prototype as unknown as { checkVisibility: () => boolean }).checkVisibility = () => true;
  return (0, eval)(COLLECT_LINES) as ScreenLine[];
};

describe('tooltip: the owner\'s own conversation text is not checked as developer text', () => {
  it('data-tip-user text (OK) passes', () => {
    const lines = collect('<span title="다른 앱에서 만든 대화 — 메시지를 보내면 여기서 이어가요\n\nOK" data-tip-user="OK">x</span>');
    expect(devTextIssues(lines)).toEqual([]);
  });
  it('developer words outside the marked part are still caught', () => {
    const lines = collect('<span title="OK 에서 만든 대화\n\n안녕" data-tip-user="안녕">x</span>');
    expect(devTextIssues(lines).length).toBeGreaterThan(0);
  });
  it('without the mark the same preview is still checked', () => {
    const lines = collect('<span title="다른 앱에서 만든 대화\n\nOK">x</span>');
    expect(devTextIssues(lines).length).toBeGreaterThan(0);
  });
});
