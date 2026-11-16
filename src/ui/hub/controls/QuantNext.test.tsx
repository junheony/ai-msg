// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CtlProvider, type CtlContext } from './context';
import { QN_SLOW_MS, QuantNext } from './TabNext';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('QuantNext: 서버가 늦어도 「고르는 중…」에 멈춰 있지 않다', () => {
  it('15초가 지나면 늦다고 말하고 다시 불러오기 버튼을 준다', () => {
    vi.useFakeTimers();
    let calls = 0;
    const tab = () => { calls++; return new Promise<never>(() => undefined); };
    const ctx = { feed: { api: { tab } }, compose: () => undefined } as unknown as CtlContext;
    render(<CtlProvider value={ctx}><QuantNext mode="slowtab" /></CtlProvider>);
    expect(screen.getByTestId('tab-next').textContent).toBe('다음 할 일을 고르는 중…');
    act(() => { vi.advanceTimersByTime(QN_SLOW_MS); });
    expect(screen.getByTestId('tab-next').textContent).toContain('다음 할 일을 불러오는 데 오래 걸리고 있어요.');
    expect(screen.getByTestId('tab-next').getAttribute('aria-busy')).toBe('false');
    expect(screen.getByTestId('qn-retry').textContent).toBe('다시 불러오기');
    expect(calls).toBe(1);
    // 다시 불러오기를 누르면 실제로 서버를 다시 부른다 (눌러도 멈춰 있는 버튼이 아니다)
    fireEvent.click(screen.getByTestId('qn-retry'));
    expect(calls).toBe(2);
  });
  it('끝내 안 오는 요청이 자동 갱신(20초 간격)까지 막지 않는다 — 15초 넘으면 다음 호출이 새로 부른다', async () => {
    const { loadTab, LOAD_STALE_MS } = await import('./TabButtons');
    vi.useFakeTimers();
    let calls = 0;
    const api = { tab: () => { calls++; return new Promise<never>(() => undefined); } } as unknown as Parameters<typeof loadTab>[0];
    void loadTab(api, 'stuck-mode');
    void loadTab(api, 'stuck-mode');
    expect(calls).toBe(1); // 진행 중에는 합친다
    vi.advanceTimersByTime(LOAD_STALE_MS + 1);
    void loadTab(api, 'stuck-mode');
    expect(calls).toBe(2); // 멈춘 것으로 보고 새로
  });
});
