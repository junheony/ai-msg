// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HeadChipView, chipText } from './HeadChip';
import { Spark, TabHero, signText, sparkPoints } from './TabHero';
import { unreadLabels } from './game/TabGameHead';
import type { HubMode } from '../../shared/hub-types';

const yap = { id: 'yapping', name: 'X', state: 'ok', metrics: {}, alerts: [], links: [], sources: [] } as unknown as HubMode;

describe('헤더 칩 하나 (못 읽음 + 다시 읽기)', () => {
  it('못 읽은 것이 없으면 칩이 없다', () => {
    const { container } = render(<HeadChipView labels={[]} onRetry={() => {}} />);
    expect(container.firstChild).toBeNull();
  });
  it('이름과 다시 읽기가 한 버튼, 둘 이상이면 「외 N」', () => {
    const retry = vi.fn();
    render(<HeadChipView labels={['오늘 답글 못 읽음', '오늘 게시 못 읽음']} onRetry={retry} />);
    const b = screen.getByTestId('head-chip');
    expect(b.textContent).toContain('오늘 답글 못 읽음 외 1');
    expect(b.textContent).toContain('다시 읽기');
    fireEvent.click(b);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(chipText(['a'])).toBe('a');
  });
  it('r12: 390 아이콘 버튼을 누르면 시트에 문구가 뜨고, 시트의 다시 읽기가 같은 일을 한다', () => {
    cleanup();
    const retry = vi.fn();
    render(<HeadChipView labels={['오늘 답글 못 읽음', '오늘 게시 못 읽음']} onRetry={retry} />);
    expect(screen.queryByTestId('head-chip-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('head-chip-ico'));
    const sheet = screen.getByTestId('head-chip-sheet');
    expect(sheet.textContent).toContain('오늘 답글 못 읽음 · 오늘 게시 못 읽음');
    fireEvent.click(sheet.querySelector('.th-retry')!);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('head-chip-sheet')).toBeNull();
  });
  it('X 탭 값이 없으면 라벨은 TabGameHead 와 같은 한 줄', () => {
    expect(unreadLabels(yap, 'x')).toEqual(['오늘 답글·게시 못 읽음']);
    expect(unreadLabels(yap, 'telegram')).toEqual(['오늘 전송 성공 못 읽음']);
  });
});

describe('TabHero', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  it('값이 있으면 큰 숫자 + 「N시간 전 값」, 증감은 부호', () => {
    render(<TabHero testId="h" label="구독자" value={763} asOf="2026-12-08T02:00:00Z" now={now} delta={{ value: -4 }} />);
    expect(screen.getByText('763').className).toContain('th-val');
    expect(screen.getByText('10시간 전 값')).toBeTruthy();
    expect(screen.getByText(/−4/).closest('.th-chg')?.getAttribute('data-dir')).toBe('down');
  });
  it('값이 없을 때만 빈 상태: 설명 한 줄 + 다시 읽기 하나', () => {
    const retry = vi.fn();
    render(<TabHero testId="h" label="팔로워" value={null} asOf={null} now={now} empty={{ icon: <i />, text: '팔로워를 아직 못 읽었어요', onRetry: retry }} />);
    fireEvent.click(screen.getByRole('button', { name: '다시 읽기' }));
    expect(retry).toHaveBeenCalled();
    expect(screen.queryByTestId('hero-spark')).toBeNull();
  });
  it('스파크라인은 실제 점이 둘 이상일 때만', () => {
    expect(sparkPoints([null, 5, null])).toBeNull();
    expect(sparkPoints([1, null, 3])?.length).toBe(2);
    const { container } = render(<Spark values={[null, null]} label="x" />);
    expect(container.firstChild).toBeNull();
    expect(signText(0)).toBe('±0');
  });
});
