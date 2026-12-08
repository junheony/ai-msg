// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { HubKpi } from '../../shared/hub-types';
import { UnreadFold, isUnreadKpi, splitKpis } from './unreadKpis';
afterEach(cleanup);

const k = (label: string, value: string, hint?: string): HubKpi => ({ label, value, ...(hint ? { hint } : {}) } as HubKpi);

describe('unread KPI fold', () => {
  it('splits by the same rule the tile uses: empty, a dash, or 못 읽음 is unread', () => {
    expect(isUnreadKpi(k('a', '—'))).toBe(true);
    expect(isUnreadKpi(k('a', ''))).toBe(true);
    expect(isUnreadKpi(k('a', '못 읽음'))).toBe(true);
    expect(isUnreadKpi(k('a', '$1'))).toBe(false);
    const { read, unread } = splitKpis([k('담보 합', '—', '0계정'), k('오늘 거래량', '$124,865')]);
    expect(read.map((x) => x.label)).toEqual(['오늘 거래량']);
    expect(unread.map((x) => x.label)).toEqual(['담보 합']);
  });
  it('shows one 「못 읽은 지표 N개」 line, not boxes, and nothing when all were read', () => {
    const { rerender } = render(<UnreadFold unread={[k('담보 합', '—'), k('HALT', '—', '저널 읽기 실패')]} />);
    expect(screen.getByText('못 읽은 지표 2개')).toBeTruthy();
    rerender(<UnreadFold unread={[]} />);
    expect(screen.queryByTestId('unread-kpis')).toBeNull();
  });
});
