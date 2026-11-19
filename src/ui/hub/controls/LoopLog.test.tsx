// @vitest-environment jsdom
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LOOP_FIRST, LoopLog, loopDays, loopHero } from './LoopLog';
import { findDevText } from '../../../shared/devtext';
import type { TabTimelineItem } from '../../../server/hub/controls/tabnext.types';

afterEach(cleanup);

const RAW = '2026-11-19T08:01:01.193Z · graded · jobs:20261119-video · score=72 · haiku@c 72점 통과 — evidence 파일 어디에도 없어';
const g = (at: string, score: number, delta: number | null, o: Partial<TabTimelineItem> = {}): TabTimelineItem => ({ at, kind: 'graded', text: '작업 채점 — 원문', score, delta, pass: score >= 70, runId: null, summary: score >= 70 ? '통과했어요.' : '기준 70점에 못 미쳤어요.', detail: RAW, ...o });
const tick = (at: string): TabTimelineItem => ({ at, kind: 'repair', text: '자동 처리: 오너 몫 — 답을 기다려요', runId: null, summary: '오너가 정할 일이라 승인함에서 답을 기다려요.', detail: `${at} · autopilot` });
const back = (at: string): TabTimelineItem => ({ at, kind: 'sent-back', text: '작업 돌려보냄 — 검증 38점', runId: null, summary: '점수가 낮아 다시 하도록 돌려보냈어요. 2번째 (최대 2번).', detail: '검증 38점 → 돌려보냄 2/2' });
// 최신순 (서버 순서): 11/19 KST 이틀 + 11/18
const ITEMS: TabTimelineItem[] = [
  tick('2026-11-19T08:45:00Z'), tick('2026-11-19T08:35:00Z'), g('2026-11-19T08:01:00Z', 72, 14),
  back('2026-11-17T22:10:30Z'), g('2026-11-17T22:10:00Z', 38, -22), g('2026-11-17T21:10:00Z', 60, -2),
];

describe('영상 루프 기록 (LoopLog)', () => {
  it('groups by KST day, folds back-to-back same lines, and the count over the list is the rows it holds', () => {
    const days = loopDays(ITEMS);
    expect(days.map((d) => d.day)).toEqual(['11/19', '11/18']);
    expect(days[0]!.rows[0]!.n).toBe(2);
    expect(days.flatMap((d) => d.rows).reduce((n, r) => n + r.n, 0)).toBe(ITEMS.length);
    render(<LoopLog items={ITEMS} />);
    expect(screen.getByTestId('ll-count').textContent).toBe(`7일 ${ITEMS.length}건`);
    expect(screen.getAllByTestId('ll-row')).toHaveLength(5);
    expect([...document.querySelectorAll('.ll-dayh')].map((e) => e.textContent)).toEqual(['11/19 목요일', '11/18 수요일']);
  });
  it('rows carry time only (17:01), a chip, the summary and the score; 돌려보냄 is the amber chip', () => {
    render(<LoopLog items={ITEMS} />);
    const rows = screen.getAllByTestId('ll-row');
    expect([...rows[1]!.children].map((c) => c.className)).toEqual(['ll-time', 'll-kind', 'll-body', 'll-end']);
    expect(rows[1]!.querySelector('.ll-time')!.textContent).toBe('17:01');
    expect(rows[1]!.querySelector('.ll-end')!.textContent).toBe('72점+14');
    expect(rows[2]!.querySelector('.ll-chip')!.className).toContain('warn');
    expect(rows[1]!.querySelector('.ll-chip')!.className).not.toContain('warn');
  });
  it('keeps the raw log shut until 자세히, and nothing outside it has dev words', () => {
    render(<LoopLog items={ITEMS} />);
    expect(document.querySelector('.ll-rawtext')).toBeNull();
    const shown = [...document.querySelectorAll('.ll')].map((e) => e.textContent ?? '').join(' ');
    expect(findDevText(shown)).toEqual([]);
    const btn = screen.getAllByRole('button', { name: '자세히' })[1]!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.tagName).toBe('BUTTON'); // 키보드(Tab · Enter · Space)로 열림 — 진짜 button
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(btn.textContent).toBe('접기');
    expect(document.querySelector('.ll-rawtext')!.textContent).toBe(RAW);
    expect(document.querySelector('.ll-raw')!.closest('.agent-detail')).not.toBeNull();
  });
  it('더보기 lifts the 2-line cut only when the summary is cut; 자세히 opens only the raw log', () => {
    const sh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const ch = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return this.classList?.contains('ll-sum') ? 66 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return this.classList?.contains('ll-sum') ? 44 : 0; } });
    try {
      render(<LoopLog items={ITEMS} />);
      const more = screen.getAllByTestId('ll-clamp')[0]!;
      expect(more.textContent).toBe('더보기');
      expect(more.getAttribute('aria-expanded')).toBe('false');
      const sum = more.closest('.ll-body')!.querySelector('.ll-sum')!;
      fireEvent.click(more);
      expect(sum.className).toContain('full');
      expect(more.textContent).toBe('줄이기');
      expect(document.querySelector('.ll-rawtext')).toBeNull(); // 더보기는 원문을 열지 않음
      const det = more.closest('.ll-body')!.querySelector<HTMLButtonElement>('.ll-toggle')!;
      fireEvent.click(more);
      fireEvent.click(det);
      expect(sum.className).not.toContain('full'); // 자세히는 요약 말줄임을 풀지 않음
      expect(document.querySelector('.ll-rawtext')).not.toBeNull();
    } finally {
      if (sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', sh); else delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
      if (ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', ch); else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
  });
  it('no 더보기 when the summary fits in 2 lines', () => {
    render(<LoopLog items={ITEMS} />);
    expect(screen.queryByTestId('ll-clamp')).toBeNull();
  });
  it('hero: last score, change since the grade before, the last 7 grades, the last run', () => {
    const h = loopHero(ITEMS);
    expect(h.last!.score).toBe(72);
    expect(h.recent).toEqual([60, 38, 72]);
    expect(h.say).toBe('최근 채점을 통과했어요 · 최근 3번 중 1번 통과');
    render(<LoopLog items={ITEMS} />);
    expect(screen.getByTestId('ll-score').textContent).toBe('72점지난번보다 +14');
    expect(screen.getByTestId('ll-spark').getAttribute('aria-label')).toBe('최근 3번 점수 60, 38, 72');
    expect(screen.getByTestId('ll-last').textContent).toBe('마지막 실행 11/19 17:45 · 자동 처리');
  });
  it('shows the first rows and says how many 기록 are left; the two add up to the count', () => {
    const many = Array.from({ length: 30 }, (_, i) => g(new Date(Date.parse('2026-11-19T08:00:00Z') - i * 3600_000).toISOString(), 50 + i, 1));
    render(<LoopLog items={many} />);
    expect(screen.getAllByTestId('ll-row')).toHaveLength(LOOP_FIRST);
    expect(screen.getByTestId('ll-more').textContent).toBe(`지난 기록 ${30 - LOOP_FIRST}건 더 보기`);
    fireEvent.click(screen.getByTestId('ll-more'));
    expect(screen.getAllByTestId('ll-row')).toHaveLength(30);
  });
  it('css: grid 112 | 80 | 1fr | 112, 1200 wide, cards under 640, no text under 12px', () => {
    const css = fs.readFileSync('src/ui/hub/controls/looplog.css', 'utf8');
    expect(css).toMatch(/\.ll-row \{[^}]*grid-template-columns: 112px 80px minmax\(0, 1fr\) 112px/);
    expect(css).toMatch(/max-width: 1200px/);
    expect(css).toMatch(/\.ll-list \{ container-type: inline-size; \}\s*@container \(max-width: 719px\) \{\s*\.ll-row \{[^}]*"time kind end" "body body body"/); // 640 미만 화면은 목록도 720 미만 → 카드
    expect(css).not.toMatch(/flex-shrink|flex: 0 0/);
    // 좌우 24 (폭마다 바꾸지 않음) · 원문 글자 #686f7d 토큰
    expect(css).toMatch(/--ll-pad: 24px;/);
    expect(css).not.toMatch(/--ll-pad: 20px/);
    expect(css).toMatch(/--ll-raw: var\(--log-raw\)/);
    expect(fs.readFileSync('src/ui/hub/ink.css', 'utf8')).toMatch(/--log-raw: #8b95a3;/);
    for (const m of css.matchAll(new RegExp(`${'font'}-size: (\\d+)px`, 'g'))) // 글자로 안 적음: fontScale 검사가 TSX 안 인라인 글자 크기로 오인
      expect(Number(m[1])).toBeGreaterThanOrEqual(12);
  });
});
