// @vitest-environment jsdom
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TimelineRow, groupTimeline } from './TabNext';
import { screenWords } from '../screenWords';
import { findDevText } from '../../../shared/devtext';
import type { TabTimelineItem } from '../../../server/hub/controls/tabnext.types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// 2026-11-19 오너 샷: 영상 탭 루프 기록의 실제 줄 (서버가 준 그대로)
const RAW = '작업 채점 — 알림 원인 근거가 어긋남: 보고서는 공장 루틴 last_run_at을 2026-11-17T17:07:16으로 적었지만 evidence/alert-cause.txt 원문에는 2026-11-17T19:06:28이 있고, 보고서가 인용한 scheduled.';
const item = (o: Partial<TabTimelineItem> = {}): TabTimelineItem => ({ at: '2026-11-18T08:10:00Z', kind: 'graded', text: screenWords(RAW), score: 58, delta: 20, pass: false, runId: null, ...o });

describe('루프 기록 한 줄 (TimelineRow)', () => {
  it('says 시각 · 종류 · 본문 · 점수 in four cells, the score last', () => {
    render(<ol><TimelineRow item={item()} /></ol>);
    const row = document.querySelector('.tn-tl-row')!;
    expect([...row.children].map((c) => c.className)).toEqual(['tn-when', 'tn-kind', 'tn-tl-body', 'tn-end']);
    expect(row.querySelector('.tn-end')!.textContent).toBe('58점 (+20)');
  });
  it('shows [더 보기] only when the text is cut at two lines, and opens / closes it', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40);
    render(<ol><TimelineRow item={item()} /></ol>);
    const more = screen.getByRole('button', { name: '더 보기' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(document.querySelector('.tn-tl-row')!.className).toContain('open');
    expect(screen.getByRole('button', { name: '접기' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(document.querySelector('.tn-text')!); // the text itself toggles too
    expect(document.querySelector('.tn-tl-row')!.className).not.toContain('open');
  });
  it('a short line has no toggle', () => {
    render(<ol><TimelineRow item={item({ text: '작업 돌려보냄 — 검증 38점' })} /></ol>);
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
  });
  it('a grouped row says how many times and from when to when', () => {
    const g = groupTimeline(['2026-11-14T19:59:16Z', '2026-11-10T19:28:19Z'].map((at) => ({ at, kind: 'launched' as const, text: '목표 점검 시작', runId: null })))[0]!;
    render(<ol><TimelineRow group={g} /></ol>);
    expect(document.querySelector('.tn-text')!.textContent).toBe('목표 점검 시작 · 2회 (11/11~11/15)');
  });
  it('the owner-shot line reaches the screen without developer words (no ISO time, path, alert, scheduled)', () => {
    const shown = screenWords(RAW);
    expect(shown).toBe('작업 채점 — 알림 원인 근거가 어긋남: 보고서는 공장 루틴 마지막 실행 시각을 11/17 17:07으로 적었지만 원문에는 11/17 19:06이 있고, 보고서가 인용한 예약 작업.');
    expect(findDevText(shown)).toEqual([]);
  });
});

describe('루프 기록 칸 나누기 (CSS)', () => {
  const css = fs.readFileSync('src/ui/hub/controls/tabnext.css', 'utf8');
  const focus = fs.readFileSync('src/ui/hub/controls/tabfocus.css', 'utf8');
  it('text takes the rest of the row (minmax(0, 1fr)), 시각 · 종류 fixed, the list is its own container and stacks under 520px', () => {
    expect(css).toMatch(/\.tn-tl-row \{[^}]*grid-template-columns: 6\.6em 4\.6em minmax\(0, 1fr\) auto/);
    expect(css).toMatch(/\.tn-tl-list \{[^}]*width: 100%[^}]*container-type: inline-size/);
    expect(css).toMatch(/@container \(max-width: 519px\) \{\s*\.tn-tl-row \{[^}]*"text text text"/);
    expect(css).toMatch(/\.tn-tl-row \.tn-text \{[^}]*-webkit-line-clamp: 2/);
  });
  it('390: 실패 상태 줄의 「결과 보기」 누르는 곳은 44×44 (tap-44)', () => {
    expect(css).toMatch(/@media \(max-width: 720px\) \{[^@]*\.tn-body \.cb-state \.ov-link \{[^}]*min-height: 44px[^}]*min-width: 44px/);
  });
  it('the folds of a two-column tab (영상) run under both columns, not in the 380px left one', () => {
    expect(focus).toMatch(/grid-template-areas: "main side" "after side" "rest rest"/);
    expect(focus).not.toMatch(/\.tf-fold \.tn-text \{[^}]*line-clamp: unset/);
  });
});
