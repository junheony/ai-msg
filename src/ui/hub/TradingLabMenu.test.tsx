// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TradingLabMenu } from './TradingLabMenu';

afterEach(cleanup);

describe('TradingLabMenu — 닫기', () => {
  it('Esc 로 닫히고 포커스가 열기 버튼(summary)으로 돌아온다', () => {
    render(<TradingLabMenu seg={null} />);
    const d = screen.getByTestId('tr-lab-menu') as HTMLDetailsElement;
    d.open = true; fireEvent(d, new Event('toggle'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(d.open).toBe(false);
    expect(document.activeElement).toBe(d.querySelector('summary'));
  });
  it('바깥 클릭으로도 닫힌다', () => {
    render(<TradingLabMenu seg={null} />);
    const d = screen.getByTestId('tr-lab-menu') as HTMLDetailsElement;
    d.open = true; fireEvent(d, new Event('toggle'));
    fireEvent.pointerDown(document.body);
    expect(d.open).toBe(false);
  });
});
